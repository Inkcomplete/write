// The writer's notes in the editor (Task 6a): highlights only, followed live, refreshed on leave.
// Constraint 6 above all: with notes present the document, the undo history and every onChange are
// exactly what they are without notes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, getSchema } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import { TextSelection } from '@tiptap/pm/state';
import { closeHistory, redo, redoDepth, undo, undoDepth } from '@tiptap/pm/history';
import { Fragment, Node as PMNode, Slice } from '@tiptap/pm/model';
import { docToMd, mdToDoc } from './markdown';
import { Notes, notesKey } from './notesPlugin';
import { ListNodes } from './lists';
import { NoteMarks, noteMarkRanges, noteMarksKey, pendingAnchorChanges, redrawNoteMarks, type NoteMarksOptions } from './noteMarksPlugin';
import { findAnchor, makeAnchor, plainTextOfDoc, type Placement } from '../notes/anchor';
import { resetNotes, useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { setStore } from '../app/store';
import { ProjectStore } from '../store/projectStore';
import { rng } from '../screenplay/testing/generate';
import type { Note } from '../notes/fold';
import type { TextAnchor } from '../notes/types';

// findAnchor, watched: typing must never search (6a review I3).
vi.mock('../notes/anchor', async (importOriginal) => {
  const real = await importOriginal<typeof import('../notes/anchor')>();
  return { ...real, findAnchor: vi.fn(real.findAnchor) };
});

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
}));

const BODY =
  'The lamp at the top of the lighthouse was dark when Mara reached the gallery.\n\n' +
  'The wind had found the broken pane again, and the cold came in with it.\n\n' +
  'She set down the can of oil and looked out at the black water.';

const realRefresh = useNotes.getState().refreshAnchors;
// jsdom has no ClipboardEvent; ProseMirror's pasteText makes one.
if (typeof globalThis.ClipboardEvent === 'undefined') {
  (globalThis as { ClipboardEvent?: unknown }).ClipboardEvent = class extends Event {
    clipboardData = null;
  };
}
let refresh: ReturnType<typeof vi.fn>;
let editors: Editor[] = [];

beforeEach(() => {
  resetNotes();
  refresh = vi.fn().mockResolvedValue(undefined);
  useNotes.setState({ refreshAnchors: refresh as never });
});
afterEach(() => {
  for (const e of editors) if (!e.isDestroyed) e.destroy();
  editors = [];
  useNotes.setState({ refreshAnchors: realRefresh });
  vi.restoreAllMocks();
});

const schema = getSchema([Document, Paragraph, Text, Bold, Italic, ...ListNodes]);
const plainOf = (body: string) => plainTextOfDoc(PMNode.fromJSON(schema, mdToDoc(body))).text;

/** A note on `quote` (the nth copy) in `body`, as `useNotes` would give it. */
function noteOn(id: string, body: string, quote: string, nth = 0, kind: 'scene' | 'entry' = 'scene'): Note {
  const plain = plainOf(body);
  let at = -1;
  for (let k = 0; k <= nth; k++) at = plain.indexOf(quote, at + 1);
  if (at < 0) throw new Error(`no “${quote}”`);
  return {
    id,
    text: `note ${id}`,
    source: 'writer',
    at: '2026-12-06T10:00:00Z',
    leaves: [id],
    others: [],
    trashed: false,
    target: { kind, id: 'scene1', anchor: makeAnchor(plain, at, at + quote.length) },
    on: 'Scene',
    colour: 'yellow',
    status: 'open',
    replies: [],
    updated: '2026-12-06T10:00:00Z',
  };
}

interface Mounted {
  editor: Editor;
  opts: NoteMarksOptions & { notesNow: Note[]; active: string | null };
  updates: string[];
  placements: Map<string, Placement>[];
}

function mount(body: string, notes: Note[] | null, more: Partial<NoteMarksOptions> = {}): Mounted {
  const placements: Map<string, Placement>[] = [];
  const opts: Mounted['opts'] = {
    notesNow: notes ?? [],
    active: null as string | null,
    notes: () => opts.notesNow,
    onPlacements: (p: Map<string, Placement>) => placements.push(p),
    activeId: () => opts.active,
    onActivate: vi.fn(),
    onAdd: vi.fn(),
    onJump: vi.fn(),
    ...more,
  };
  const updates: string[] = [];
  const extensions = [Document, Paragraph, Text, Bold, Italic, ...ListNodes, History];
  const editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: notes ? [...extensions, NoteMarks.configure(opts)] : extensions,
    content: mdToDoc(body),
    onUpdate: ({ editor: e }) => updates.push(docToMd(e.getJSON())),
  });
  editors.push(editor);
  return { editor, opts, updates, placements };
}

/** Plain-text offsets → document positions in this editor. */
const posOf = (editor: Editor, quote: string, offset = 0) => {
  const plain = plainTextOfDoc(editor.state.doc);
  const at = plain.text.indexOf(quote);
  if (at < 0) throw new Error(`no “${quote}”`);
  return plain.toPos(at + offset);
};
const insert = (editor: Editor, pos: number, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, pos));
const del = (editor: Editor, from: number, to: number) => editor.view.dispatch(editor.state.tr.delete(from, to));
const marks = (editor: Editor) => [...editor.view.dom.querySelectorAll<HTMLElement>('.postit-mark')];
/** The highlighted words of a note, as the reader sees them. */
const shown = (editor: Editor, id: string) =>
  marks(editor)
    .filter((m) => m.dataset.noteIds!.split(' ').includes(id))
    .map((m) => m.textContent)
    .join('');
const lastPlacement = (m: Mounted, id: string) => m.placements.at(-1)!.get(id);
/** The first placements are reported just after the editor is built (never during a render, M1). */
const settle = () => new Promise<void>((r) => queueMicrotask(r));

describe('highlights', () => {
  it('are inline decorations with class postit-mark and the note id; the active one adds postit-mark-active', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'broken pane again')]);
    const [span] = marks(m.editor);
    expect(span!.tagName).toBe('SPAN');
    expect(span!.textContent).toBe('broken pane again');
    expect(span!.className).toBe('postit-mark');
    expect(span!.dataset.noteIds).toBe('n1');
    m.opts.active = 'n1';
    redrawNoteMarks(m.editor.view);
    expect(marks(m.editor)[0]!.className).toBe('postit-mark postit-mark-active');
    // Nothing of it is in the text: the stored Markdown has no trace.
    expect(docToMd(m.editor.getJSON())).toBe(BODY);
  });

  it('overlapping notes stack: both classes, both ids', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again'), noteOn('b', BODY, 'pane again, and the cold')]);
    m.opts.active = 'b';
    redrawNoteMarks(m.editor.view);
    const spans = marks(m.editor).map((s) => [s.textContent, s.dataset.noteIds, s.className]);
    expect(spans).toEqual([
      ['broken ', 'a', 'postit-mark'],
      ['pane again', 'a b', 'postit-mark postit-mark-active'],
      [', and the cold', 'b', 'postit-mark postit-mark-active'],
    ]);
  });

  it('a note whose words are not found is not highlighted and is reported unplaced', async () => {
    const other = noteOn('x', 'Words that are nowhere in the scene at all.', 'nowhere in the scene');
    const m = mount(BODY, [noteOn('n1', BODY, 'black water'), other]);
    expect(m.placements).toHaveLength(0); // not while the editor is being built
    await settle();
    expect(marks(m.editor).map((s) => s.textContent)).toEqual(['black water']);
    expect(lastPlacement(m, 'x')).toBeNull();
    expect(lastPlacement(m, 'n1')).toMatchObject({ exact: true, match: 'exact' });
  });

  it('only notes with an anchor are drawn; a whole-scene note is not', async () => {
    const whole = { ...noteOn('w', BODY, 'black water'), target: { kind: 'scene' as const, id: 'scene1' } };
    const m = mount(BODY, [whole]);
    await settle();
    expect(marks(m.editor)).toHaveLength(0);
    expect(m.placements.at(-1)!.size).toBe(0);
  });
});

describe('following the words as the writer types', () => {
  it('typing before, after and inside a highlight', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'broken pane')]);
    insert(m.editor, posOf(m.editor, 'broken pane'), 'old '); // just before
    expect(shown(m.editor, 'n1')).toBe('broken pane');
    insert(m.editor, posOf(m.editor, 'broken pane', 11), ' glass'); // just after
    expect(shown(m.editor, 'n1')).toBe('broken pane');
    insert(m.editor, posOf(m.editor, 'broken pane', 6), ', cracked'); // inside
    expect(shown(m.editor, 'n1')).toBe('broken, cracked pane');
    insert(m.editor, 1, 'First. '); // far before
    expect(shown(m.editor, 'n1')).toBe('broken, cracked pane');
    expect(lastPlacement(m, 'n1')).toMatchObject({ exact: false, match: 'changed' });
  });

  it('words found with other quote marks or spacing stay “near” after typing elsewhere (6a review M2)', async () => {
    const body = 'She said “stay here” twice.\n\nThen rain.';
    const note = noteOn('n1', body, '“stay here”');
    // The note was made when the words had straight quote marks and a doubled space.
    const target = note.target as { kind: 'scene'; id: string; anchor: NonNullable<ReturnType<typeof makeAnchor>> };
    note.target = { ...target, anchor: { ...target.anchor, quote: '"stay  here"' } };
    const m = mount(body, [note]);
    await settle();
    expect(lastPlacement(m, 'n1')).toMatchObject({ exact: false, match: 'near' });
    insert(m.editor, m.editor.state.doc.content.size - 1, ' Then more.');
    expect(lastPlacement(m, 'n1')).toMatchObject({ exact: false, match: 'near' });
  });

  it('deleting all its words reports null; undo brings the highlight back', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'broken pane')]);
    const from = posOf(m.editor, 'broken pane');
    del(m.editor, from, from + 11);
    expect(marks(m.editor)).toHaveLength(0);
    expect(lastPlacement(m, 'n1')).toBeNull();
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('broken pane');
    expect(lastPlacement(m, 'n1')).toMatchObject({ exact: true, match: 'exact' });
  });

  it('a whole new document from outside (setContent) places every note afresh from its anchor', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'broken pane again')]);
    m.editor.commands.setContent(mdToDoc('A first line from elsewhere.\n\n' + BODY));
    expect(shown(m.editor, 'n1')).toBe('broken pane again');
  });

  it('words replaced by others in one step are lost: not put on the new words, nor on anything else', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'broken pane again')]);
    const at = posOf(m.editor, 'broken pane again');
    m.editor.view.dispatch(m.editor.state.tr.replaceWith(at, at + 17, m.editor.schema.text('open window')));
    expect(marks(m.editor)).toHaveLength(0);
    expect(lastPlacement(m, 'n1')).toBeNull();
  });

  it('typing over the selected words loses them (not put on the new words); undo brings them back', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'black water')]);
    const at = posOf(m.editor, 'black water');
    m.editor.view.dispatch(m.editor.state.tr.setSelection(TextSelection.create(m.editor.state.doc, at, at + 11)));
    m.editor.view.dispatch(m.editor.state.tr.insertText('sea'));
    expect(marks(m.editor)).toHaveLength(0);
    expect(lastPlacement(m, 'n1')).toBeNull();
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('black water');
  });

  it('words deleted in this visit stay unplaced, even when typed again: only undo brings them back (C2)', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'black water')]);
    const at = posOf(m.editor, 'black water');
    del(m.editor, at, at + 11);
    expect(lastPlacement(m, 'n1')).toBeNull();
    // (Typed back into a text otherwise as loaded would make the text as loaded again: see I1 below.)
    insert(m.editor, 1, 'Dawn. ');
    insert(m.editor, at + 6, 'black water');
    expect(marks(m.editor)).toHaveLength(0);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
  });

  it('a deleted copy of repeated words never moves the note to the other copy (C2, R1)', () => {
    const body = 'Mara looked at the black water.\n\nLater the black water rose.';
    const m = mount(body, [noteOn('n1', body, 'the black water', 1)]);
    const at = posOf(m.editor, 'Later the black water rose.');
    del(m.editor, at + 6, at + 21); // “the black water” of the second paragraph
    expect(marks(m.editor)).toHaveLength(0);
    insert(m.editor, posOf(m.editor, 'black water'), 'cold ');
    expect(marks(m.editor)).toHaveLength(0);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a deleted sentence never moves the note to the same word in another case (C2, R13)', () => {
    const body = 'Hope was all he had.\n\nHe did not hope for much.';
    const m = mount(body, [noteOn('n1', body, 'Hope')]);
    del(m.editor, 1, 1 + 'Hope was all he had.'.length);
    expect(marks(m.editor)).toHaveLength(0);
    expect(lastPlacement(m, 'n1')).toBeNull();
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('Hope');
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('delete a word at the edge of a highlight, undo: the highlight is as before and leaving writes nothing (I1, R11)', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'broken pane again')]);
    const at = posOf(m.editor, 'broken pane again');
    del(m.editor, at, at + 7); // “broken ”
    expect(shown(m.editor, 'n1')).toBe('pane again');
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('broken pane again');
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('the same with two overlapping notes, and with redo after undo (I1, R3)', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again'), noteOn('b', BODY, 'pane again, and the cold')]);
    const at = posOf(m.editor, 'pane again');
    del(m.editor, at, at + 10);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'a')).toBe('broken pane again');
    expect(shown(m.editor, 'b')).toBe('pane again, and the cold');
    redo(m.editor.state, m.editor.view.dispatch);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'a')).toBe('broken pane again');
    expect(shown(m.editor, 'b')).toBe('pane again, and the cold');
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('typing with an unplaced note searches nothing (I3)', () => {
    const gone = noteOn('x', 'Words that are nowhere in the scene at all.', 'nowhere in the scene');
    const m = mount(BODY, [noteOn('n1', BODY, 'black water'), gone]);
    const search = vi.mocked(findAnchor);
    search.mockClear();
    for (const ch of 'a few more words') insert(m.editor, 1, ch);
    const at = posOf(m.editor, 'black water');
    del(m.editor, at, at + 11); // n1 lost too
    for (const ch of 'and more') insert(m.editor, 1, ch);
    expect(search).not.toHaveBeenCalled();
  });

  it('notesAt and ranges stay inside the document; noteMarkRanges gives document positions', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'black water')]);
    const r = noteMarkRanges(m.editor.state).get('n1')!;
    expect(m.editor.state.doc.textBetween(r.from, r.to)).toBe('black water');
  });
});

describe('constraint 6: the text is never touched', () => {
  /** The same session of edits on two editors: one with notes, one without. */
  function session(e: Editor) {
    insert(e, posOf(e, 'broken pane', 7), 'old ');
    e.view.dispatch(closeHistory(e.state.tr));
    const at = posOf(e, 'black water');
    del(e, at, at + 6);
    e.view.dispatch(closeHistory(e.state.tr));
    e.view.dispatch(e.state.tr.split(posOf(e, 'and the cold')));
    e.commands.setTextSelection({ from: posOf(e, 'lighthouse'), to: posOf(e, 'lighthouse', 10) });
    e.commands.toggleBold();
    undo(e.state, e.view.dispatch);
    redo(e.state, e.view.dispatch);
    e.view.pasteText('Pasted words. ');
    undo(e.state, e.view.dispatch);
  }

  it('the document, the undo depth and every onChange match the same session without notes', () => {
    const notes = [noteOn('a', BODY, 'broken pane again'), noteOn('b', BODY, 'black water'), noteOn('c', BODY, 'lighthouse was dark')];
    const withNotes = mount(BODY, notes);
    const without = mount(BODY, null);
    session(withNotes.editor);
    session(without.editor);
    expect(withNotes.editor.getJSON()).toEqual(without.editor.getJSON());
    expect(undoDepth(withNotes.editor.state)).toBe(undoDepth(without.editor.state));
    expect(redoDepth(withNotes.editor.state)).toBe(redoDepth(without.editor.state));
    expect(withNotes.updates).toEqual(without.updates);
    expect(withNotes.editor.state.selection.eq(without.editor.state.selection)).toBe(true);
  });

  it('opening a scene with notes and leaving without typing changes and writes nothing', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again')]);
    // Redraws from the notes store and from the margin are meta-only.
    useNotes.setState({ notes: [] });
    m.opts.active = 'a';
    redrawNoteMarks(m.editor.view);
    expect(undoDepth(m.editor.state)).toBe(0);
    m.editor.destroy();
    expect(m.updates).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a redraw never adds an undo step nor changes the selection', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again')]);
    insert(m.editor, 1, 'X');
    const sel = m.editor.state.selection;
    const depth = undoDepth(m.editor.state);
    redrawNoteMarks(m.editor.view);
    useNotes.setState({ notes: [] });
    expect(undoDepth(m.editor.state)).toBe(depth);
    expect(m.editor.state.selection.eq(sel)).toBe(true);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(docToMd(m.editor.getJSON())).toBe(BODY);
  });

  it('a redraw asked for during an IME composition waits for it to end', async () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again')]);
    const dispatch = vi.spyOn(m.editor.view, 'dispatch');
    Object.defineProperty(m.editor.view, 'composing', { configurable: true, get: () => true });
    useNotes.setState({ notes: [] }); // the store changed: a redraw is wanted
    expect(dispatch).not.toHaveBeenCalled();
    Object.defineProperty(m.editor.view, 'composing', { configurable: true, get: () => false });
    m.editor.view.dom.dispatchEvent(new CompositionEvent('compositionend'));
    await new Promise((r) => setTimeout(r));
    expect(dispatch).toHaveBeenCalledTimes(1);
    const tr = dispatch.mock.calls[0]![0];
    expect(tr.steps).toHaveLength(0);
    expect(tr.getMeta('addToHistory')).toBe(false);
  });
});

describe('IME composition (I4)', () => {
  const composing = (m: Mounted, on: boolean) => Object.defineProperty(m.editor.view, 'composing', { configurable: true, get: () => on });

  it('redrawNoteMarks during a composition dispatches nothing until it ends', async () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again')]);
    const dispatch = vi.spyOn(m.editor.view, 'dispatch');
    composing(m, true);
    redrawNoteMarks(m.editor.view);
    redrawNoteMarks(m.editor.view);
    expect(dispatch).not.toHaveBeenCalled();
    composing(m, false);
    m.editor.view.dom.dispatchEvent(new CompositionEvent('compositionend'));
    await new Promise((r) => setTimeout(r));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]![0].steps).toHaveLength(0);
  });

  it('the caret moving through noted words during a composition activates nothing until it ends', async () => {
    const m = mount(BODY, [noteOn('a', BODY, 'black water')]);
    composing(m, true);
    m.editor.commands.setTextSelection(posOf(m.editor, 'black water', 3));
    expect(m.opts.onActivate).not.toHaveBeenCalled();
    composing(m, false);
    m.editor.view.dom.dispatchEvent(new CompositionEvent('compositionend'));
    await new Promise((r) => setTimeout(r));
    expect(m.opts.onActivate).toHaveBeenLastCalledWith('a');
  });
});

describe('Claude’s notes and the writer’s notes together', () => {
  it('the assistant’s note-anchor and postit-mark are both on overlapping text (F46)', () => {
    const editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [
        Document,
        Paragraph,
        Text,
        History,
        Notes.configure({
          projectId: 'p',
          sceneId: 's',
          loadContext: () => Promise.reject(new Error('none')),
          facts: () => ({ facts: [], factsEdited: [] }),
          onFacts: () => undefined,
          revision: () => Promise.resolve(null),
        }),
        NoteMarks.configure({ ...mount(BODY, []).opts, notes: () => [noteOn('n1', BODY, 'broken pane again')] }),
      ],
      content: mdToDoc(BODY),
    });
    editors.push(editor);
    const from = posOf(editor, 'broken pane again');
    editor.view.dispatch(
      editor.state.tr
        .setMeta(notesKey, { set: [{ id: 'c1', number: 1, from, to: from + 17, quote: 'broken pane again', live: true }] })
        .setMeta('addToHistory', false),
    );
    const ours = editor.view.dom.querySelector<HTMLElement>('.postit-mark')!;
    expect(ours.textContent).toBe('broken pane again');
    const both = ours.classList.contains('note-anchor') ? ours : ours.closest('.note-anchor') ?? ours.querySelector('.note-anchor');
    expect(both).not.toBeNull();
    expect(editor.view.dom.querySelector('.note-anchor')!.textContent).toBe('broken pane again');
    expect(docToMd(editor.getJSON())).toBe(BODY);
  });
});

describe('the notes store (F38)', () => {
  it('a note arriving, changing or leaving is drawn without reopening the scene', () => {
    const m = mount(BODY, []);
    expect(marks(m.editor)).toHaveLength(0);
    m.opts.notesNow = [noteOn('n1', BODY, 'black water')];
    useNotes.setState({ notes: [] });
    expect(shown(m.editor, 'n1')).toBe('black water');
    // Moved to other words (an attach from another device).
    m.opts.notesNow = [noteOn('n1', BODY, 'broken pane')];
    useNotes.setState({ notes: [] });
    expect(shown(m.editor, 'n1')).toBe('broken pane');
    m.opts.notesNow = [];
    useNotes.setState({ notes: [] });
    expect(marks(m.editor)).toHaveLength(0);
  });

  it('a pulled change to the scene re-places every highlight with findAnchor', async () => {
    const notes = [noteOn('a', BODY, 'broken pane again'), noteOn('b', BODY, 'black water')];
    const pulled = 'A new first paragraph from the other device.\n\n' + BODY.replace('black water', 'dark water');
    // A pull reopens the editor with the new text (a new key).
    const m = mount(pulled, notes);
    await settle();
    expect(shown(m.editor, 'a')).toBe('broken pane again');
    expect(lastPlacement(m, 'b')).toBeNull();
  });
});

describe('pendingAnchorChanges (D5, F17)', () => {
  it('lists only notes whose quoted words changed, and never an empty range', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane'), noteOn('b', BODY, 'black water'), noteOn('c', BODY, 'lighthouse')]);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    insert(m.editor, 1, 'Before. '); // moves every note, changes none
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    insert(m.editor, posOf(m.editor, 'broken pane', 6), ', cracked');
    const at = posOf(m.editor, 'black water');
    del(m.editor, at, at + 11); // b is gone: unplaced, never refreshed
    const changes = pendingAnchorChanges(m.editor.state);
    expect(changes.map((c) => c.noteId)).toEqual(['a']);
    expect(changes[0]!.anchor.quote).toBe('broken, cracked pane');
    const plain = plainTextOfDoc(m.editor.state.doc).text;
    expect(plain.slice(changes[0]!.anchor.start, changes[0]!.anchor.start + changes[0]!.anchor.quote.length)).toBe('broken, cracked pane');
  });

  it('is empty when the words were found changed on opening but this editor changed nothing', async () => {
    const note = noteOn('a', BODY, 'the broken pane again, and the cold came');
    const m = mount(BODY.replace('broken pane', 'shattered pane'), [note]);
    await settle();
    expect(lastPlacement(m, 'a')).toMatchObject({ match: 'changed' });
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
  });

  it('is empty for an editor without the plugin', () => {
    const m = mount(BODY, null);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    expect(noteMarksKey.getState(m.editor.state)).toBeUndefined();
  });
});

describe('refresh when the writer leaves (F37)', () => {
  it('closing the editor writes one refresh per changed note, only then', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane'), noteOn('b', BODY, 'black water')]);
    insert(m.editor, posOf(m.editor, 'broken pane', 7), 'old ');
    expect(refresh).not.toHaveBeenCalled();
    m.editor.destroy();
    expect(refresh).toHaveBeenCalledTimes(1);
    const [changes] = refresh.mock.calls[0]! as [{ noteId: string; target: { kind: string; id: string; anchor: TextAnchor } }[]];
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ noteId: 'a', target: { kind: 'scene', id: 'scene1', anchor: { quote: 'broken old pane' } } });
  });

  it('the tab hidden writes the refresh once; a second hide with no new change writes nothing', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane')]);
    insert(m.editor, posOf(m.editor, 'broken pane', 7), 'old ');
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(1);
    vis.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(1);
    m.editor.destroy(); // nothing new since
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('an entry note keeps its kind', () => {
    const m = mount(BODY, [noteOn('e', BODY, 'black water', 0, 'entry')]);
    insert(m.editor, posOf(m.editor, 'black water', 6), 'cold ');
    m.editor.destroy();
    expect(refresh.mock.calls[0]![0]).toEqual([
      { noteId: 'e', target: { kind: 'entry', id: 'scene1', anchor: expect.objectContaining({ quote: 'black cold water' }) } },
    ]);
  });

  it('never fires for a document without notes, however much is typed', () => {
    const m = mount(BODY, []);
    insert(m.editor, 1, 'Lots of new words. ');
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    vis.mockRestore();
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('refresh writes only new note files', () => {
  let n = 0;
  it('one new attach event with refresh: true; no other file touched', async () => {
    useNotes.setState({ refreshAnchors: realRefresh });
    const store = new ProjectStore(`marks-test-${Date.now()}-${n++}`);
    await store.open();
    setStore(store);
    const pid = (await store.createProject('P', 'novel')).id;
    const scene = await store.createScene(pid, null, 'One');
    await store.writeScene(pid, scene, BODY);
    await useNotes.getState().load(pid);
    const plain = plainOf(BODY);
    const at = plain.indexOf('broken pane');
    const note = await useNotes
      .getState()
      .add({ target: { kind: 'scene', id: scene.id, anchor: makeAnchor(plain, at, at + 11) }, on: 'One', text: 'Fix this' });
    const filesBefore = await store.listNoteFiles(pid);
    const sceneBefore = await store.readScene(pid, scene.id);

    const m = mount(BODY, useNotes.getState().notes);
    m.opts.notesNow = useNotes.getState().notes;
    insert(m.editor, posOf(m.editor, 'broken pane', 7), 'old ');
    m.editor.destroy();
    await vi.waitFor(async () => expect((await store.listNoteFiles(pid)).length).toBe(filesBefore.length + 1));

    const after = await store.listNoteFiles(pid);
    // Every earlier note file is unchanged, byte for byte.
    for (const f of filesBefore) expect(after.find((x) => x.path === f.path)!.text).toBe(f.text);
    const added = after.find((f) => !filesBefore.some((b) => b.path === f.path))!;
    const event = parseNoteFile(added.path, added.text)!;
    expect(event).toMatchObject({ kind: 'attach', note: note.id, target: { kind: 'scene', id: scene.id, anchor: { quote: 'broken old pane' } } });
    expect(event.extra).toEqual({ refresh: true });
    // The scene is not saved by any of this.
    expect(await store.readScene(pid, scene.id)).toEqual(sceneBefore);
    setStore(null);
  });
});

describe('keys and clicks', () => {
  const key = (e: Editor, init: KeyboardEventInit) => {
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    e.view.dom.dispatchEvent(ev);
    return ev;
  };

  it('Ctrl+Alt+M with a selection adds on those words; without, on the whole document', () => {
    const m = mount(BODY, []);
    const from = posOf(m.editor, 'black water');
    m.editor.view.dispatch(m.editor.state.tr.setSelection(TextSelection.create(m.editor.state.doc, from, from + 11)));
    const ev = key(m.editor, { code: 'KeyM', key: 'µ', ctrlKey: true, altKey: true });
    expect(ev.defaultPrevented).toBe(true);
    const plain = plainTextOfDoc(m.editor.state.doc).text;
    const at = plain.indexOf('black water');
    expect(m.opts.onAdd).toHaveBeenLastCalledWith({ from: at, to: at + 11, anchor: makeAnchor(plain, at, at + 11) });
    m.editor.commands.setTextSelection(from);
    key(m.editor, { code: 'KeyM', key: 'm', metaKey: true, altKey: true }); // Cmd+Option+M
    expect(m.opts.onAdd).toHaveBeenLastCalledWith(null);
    // Only blank space selected: the whole document.
    m.editor.commands.setTextSelection({ from: from - 1, to: from });
    key(m.editor, { code: 'KeyM', key: 'm', ctrlKey: true, altKey: true });
    expect(m.opts.onAdd).toHaveBeenLastCalledWith(null);
    // Not with Shift, nor without Alt.
    key(m.editor, { code: 'KeyM', key: 'M', ctrlKey: true, altKey: true, shiftKey: true });
    key(m.editor, { code: 'KeyM', key: 'm', ctrlKey: true });
    expect(m.opts.onAdd).toHaveBeenCalledTimes(3);
    expect(docToMd(m.editor.getJSON())).toBe(BODY);
  });

  it('AltGr is never a shortcut: AltGr+N types ń, AltGr+M types µ (C1)', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'black water')]);
    const altGr = (code: string, k: string) => {
      const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key: k, ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit);
      m.editor.view.dom.dispatchEvent(ev);
      return ev;
    };
    expect(altGr('KeyN', 'ń').defaultPrevented).toBe(false);
    expect(altGr('KeyM', 'µ').defaultPrevented).toBe(false);
    expect(m.opts.onJump).not.toHaveBeenCalled();
    expect(m.opts.onAdd).not.toHaveBeenCalled();
    // The letter goes in as typed text would.
    m.editor.commands.setTextSelection(2);
    const handled = m.editor.view.someProp('handleTextInput', (f) => f(m.editor.view, 2, 2, 'ń', () => m.editor.state.tr.insertText('ń', 2)));
    if (!handled) m.editor.view.dispatch(m.editor.state.tr.insertText('ń', 2));
    expect(m.editor.state.doc.textContent.startsWith('Tńhe')).toBe(true);
  });

  it('Ctrl+Alt+N reports the note at the caret, or none', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'broken pane again'), noteOn('b', BODY, 'pane')]);
    m.editor.commands.setTextSelection(posOf(m.editor, 'broken pane', 8));
    const ev = key(m.editor, { code: 'KeyN', key: '˜', ctrlKey: true, altKey: true });
    expect(ev.defaultPrevented).toBe(true);
    expect(m.opts.onJump).toHaveBeenLastCalledWith('b'); // the shorter passage under the caret
    m.editor.commands.setTextSelection(posOf(m.editor, 'broken pane', 2));
    key(m.editor, { code: 'KeyN', key: 'n', metaKey: true, altKey: true });
    expect(m.opts.onJump).toHaveBeenLastCalledWith('a');
    m.editor.commands.setTextSelection(2);
    key(m.editor, { code: 'KeyN', key: 'n', ctrlKey: true, altKey: true });
    expect(m.opts.onJump).toHaveBeenLastCalledWith(null);
  });

  it('the caret entering and leaving a noted passage, and a click on a highlight, activate the note', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'black water')]);
    m.editor.commands.setTextSelection(posOf(m.editor, 'black water', 3));
    expect(m.opts.onActivate).toHaveBeenLastCalledWith('a');
    m.editor.commands.setTextSelection(posOf(m.editor, 'black water', 5));
    expect(m.opts.onActivate).toHaveBeenCalledTimes(1); // still inside: not again
    m.editor.commands.setTextSelection(2);
    expect(m.opts.onActivate).toHaveBeenLastCalledWith(null);
    const pos = posOf(m.editor, 'black water', 4);
    const handled = m.editor.view.someProp('handleClick', (f) => f(m.editor.view, pos, new MouseEvent('click')));
    expect(handled).toBeFalsy(); // the caret still goes where clicked
    expect(m.opts.onActivate).toHaveBeenLastCalledWith('a');
  });
});

describe('the edge just after a passage (6a M4)', () => {
  it('a caret or a click just after the last noted word is not in the note; words selected up to it are', () => {
    const m = mount(BODY, [noteOn('a', BODY, 'black water')]);
    const end = posOf(m.editor, 'black water', 'black water'.length);
    m.editor.commands.setTextSelection(posOf(m.editor, 'black water', 2));
    expect(m.opts.onActivate).toHaveBeenLastCalledWith('a');
    m.editor.commands.setTextSelection(end);
    expect(m.opts.onActivate).toHaveBeenLastCalledWith(null);
    const before = vi.mocked(m.opts.onActivate).mock.calls.length;
    m.editor.view.someProp('handleClick', (f) => f(m.editor.view, end, new MouseEvent('click')));
    expect(vi.mocked(m.opts.onActivate).mock.calls.length).toBe(before);
    // The words selected (Go to text does this): the note stays the active one.
    m.editor.commands.setTextSelection({ from: posOf(m.editor, 'black water'), to: end });
    expect(m.opts.onActivate).toHaveBeenLastCalledWith('a');
  });
});

describe('property: random edits with notes present', () => {
  const WORDS = ['the', 'lamp', 'wind', 'pane', 'cold', 'black', 'water', 'Mara', '“dark”', 'oil', 'é'];

  function randomBody(r: () => number): string {
    const paras: string[] = [];
    for (let p = 0, np = 1 + Math.floor(r() * 4); p < np; p++) {
      const ws: string[] = [];
      for (let w = 0, nw = 3 + Math.floor(r() * 14); w < nw; w++) ws.push(WORDS[Math.floor(r() * WORDS.length)]!);
      paras.push(ws.join(' ') + '.');
    }
    return paras.join('\n\n');
  }

  type Op = (e: Editor) => void;
  function randomOps(r: () => number, n: number): Op[] {
    const ops: Op[] = [];
    for (let i = 0; i < n; i++) {
      const kind = Math.floor(r() * 10);
      const a = r();
      const b = r();
      const word = WORDS[Math.floor(r() * WORDS.length)]!;
      const close = r() < 0.3;
      const inDoc = (e: Editor, x: number) => {
        const size = e.state.doc.content.size;
        return Math.min(size - 1, Math.max(1, Math.floor(x * size)));
      };
      const textPos = (e: Editor, x: number) => {
        const p = inDoc(e, x);
        return TextSelection.near(e.state.doc.resolve(p)).from;
      };
      ops.push((e) => {
        if (close) e.view.dispatch(closeHistory(e.state.tr));
        switch (kind) {
          case 0:
          case 1:
          case 2:
            insert(e, textPos(e, a), kind === 2 ? ` ${word}` : word);
            break;
          case 3: {
            const x = textPos(e, Math.min(a, b));
            const y = textPos(e, Math.max(a, b));
            if (y > x) del(e, x, y);
            break;
          }
          case 4:
            e.view.dispatch(e.state.tr.split(textPos(e, a)));
            break;
          case 5:
            undo(e.state, e.view.dispatch);
            break;
          case 6:
            redo(e.state, e.view.dispatch);
            break;
          case 7: {
            const x = textPos(e, Math.min(a, b));
            const y = textPos(e, Math.max(a, b));
            e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, x, y)));
            e.commands.toggleBold();
            break;
          }
          case 8: {
            const x = textPos(e, a);
            e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, x)));
            e.view.pasteText(`${word} and ${word}`);
            break;
          }
          default: {
            // Replace a stretch in one step (as a paste over a selection does).
            const x = textPos(e, Math.min(a, b));
            const y = textPos(e, Math.max(a, b));
            if (y > x) e.view.dispatch(e.state.tr.replace(x, y, new Slice(Fragment.from(e.schema.text(word)), 0, 0)));
            break;
          }
        }
      });
    }
    return ops;
  }

  it('document, history and onChange are identical to the same edits without notes; placements stay in the document', () => {
    const r = rng(6161);
    for (let run = 0; run < 150; run++) {
      const body = randomBody(r);
      const plain = plainOf(body);
      const notes: Note[] = [];
      for (let k = 0, nk = 3 + Math.floor(r() * 6); k < nk; k++) {
        const from = Math.floor(r() * Math.max(1, plain.length - 2));
        const to = Math.min(plain.length, from + 1 + Math.floor(r() * 25));
        if (!plain.slice(from, to).trim()) continue;
        const base = noteOn(`n${k}`, body, plain.slice(from, to));
        notes.push({ ...base, target: { kind: 'scene', id: 'scene1', anchor: makeAnchor(plain, from, to) } });
      }
      const ops = randomOps(r, 25);
      const withNotes = mount(body, notes);
      const without = mount(body, null);
      const initial = noteMarkRanges(withNotes.editor.state);
      for (const [i, op] of ops.entries()) {
        expect(() => op(withNotes.editor), `run ${run} op ${i}`).not.toThrow();
        op(without.editor);
        if (i % 5 === 0) {
          // Notes changing under the writer (a sync pass) at random moments.
          withNotes.opts.active = notes[i % notes.length]?.id ?? null;
          redrawNoteMarks(withNotes.editor.view);
        }
        const size = withNotes.editor.state.doc.content.size;
        for (const [, range] of noteMarkRanges(withNotes.editor.state)) {
          expect(range.from, `run ${run} op ${i}`).toBeGreaterThanOrEqual(0);
          expect(range.to).toBeLessThanOrEqual(size);
          expect(range.to).toBeGreaterThan(range.from);
        }
        const textLength = plainTextOfDoc(withNotes.editor.state.doc).text.length;
        for (const [, p] of withNotes.placements.at(-1) ?? []) {
          if (!p) continue;
          expect(p.from).toBeGreaterThanOrEqual(0);
          expect(p.to).toBeLessThanOrEqual(textLength);
        }
      }
      expect(withNotes.editor.getJSON(), `run ${run}`).toEqual(without.editor.getJSON());
      expect(undoDepth(withNotes.editor.state)).toBe(undoDepth(without.editor.state));
      expect(redoDepth(withNotes.editor.state)).toBe(redoDepth(without.editor.state));
      expect(withNotes.updates).toEqual(without.updates);
      // Undo all the way: both back at the start.
      while (undo(withNotes.editor.state, withNotes.editor.view.dispatch));
      while (undo(without.editor.state, without.editor.view.dispatch));
      expect(docToMd(withNotes.editor.getJSON())).toBe(docToMd(without.editor.getJSON()));
      // Back at the start by undo: every highlight is where it was, and nothing is to be refreshed (I1).
      if (docToMd(withNotes.editor.getJSON()) === body && undoDepth(withNotes.editor.state) === 0) {
        expect(noteMarkRanges(withNotes.editor.state), `run ${run}`).toEqual(initial);
        expect(pendingAnchorChanges(withNotes.editor.state), `run ${run}`).toEqual([]);
      }
      withNotes.editor.destroy();
      without.editor.destroy();
      editors = [];
    }
  });
});

// Fix round 2 (6a re-review): an undo or redo re-places only the notes whose words it touched, and
// only where they were; text back as loaded is not edited; select-all and paste is the writer's edit.
describe('undo and redo touch only the notes they change (6a re-review)', () => {
  const close = (e: Editor) => e.view.dispatch(closeHistory(e.state.tr));
  const COPIES = 'Mara looked at the black water.\n\nLater the black water rose.';
  /** A note made when the words were `the shattered pane again`; this scene has `the broken pane again`. */
  const changedNote = () => {
    const was = BODY.replace('broken pane again', 'shattered pane again');
    return noteOn('c', was, 'the shattered pane again, and the cold came');
  };

  it('an unrelated undo keeps an edited highlight and its pending refresh (N1, E1)', () => {
    const m = mount(COPIES, [noteOn('n1', COPIES, 'the black water', 1)]);
    insert(m.editor, posOf(m.editor, 'Later the black water') + 10, 'cold ');
    close(m.editor);
    expect(shown(m.editor, 'n1')).toBe('the cold black water');
    expect(pendingAnchorChanges(m.editor.state).map((c) => c.anchor.quote)).toEqual(['the cold black water']);
    insert(m.editor, 1, 'Dawn. ');
    close(m.editor);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('the cold black water');
    expect(pendingAnchorChanges(m.editor.state).map((c) => c.anchor.quote)).toEqual(['the cold black water']);
    m.editor.destroy();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('an undo touching an edited note keeps it where it is: a place found again elsewhere is not taken (the overlap check)', () => {
    const m = mount(COPIES, [noteOn('n1', COPIES, 'the black water', 1)]);
    insert(m.editor, 1, 'Dawn. ');
    close(m.editor);
    insert(m.editor, posOf(m.editor, 'Later the black water') + 10, 'cold ');
    close(m.editor);
    insert(m.editor, posOf(m.editor, 'Later the cold black water') + 26, 'y');
    close(m.editor);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('the cold black water');
    expect(noteMarkRanges(m.editor.state).get('n1')!.from).toBe(posOf(m.editor, 'Later the cold black water') + 6);
    expect(pendingAnchorChanges(m.editor.state).map((c) => c.anchor.quote)).toEqual(['the cold black water']);
  });

  it('an unrelated undo leaves a lost note lost: never put on the other copy (C2, E2)', () => {
    const m = mount(COPIES, [noteOn('n1', COPIES, 'the black water', 1)]);
    const at = posOf(m.editor, 'Later the black water') + 6;
    del(m.editor, at, at + 15);
    close(m.editor);
    insert(m.editor, 1, 'Dawn. ');
    close(m.editor);
    undo(m.editor.state, m.editor.view.dispatch);
    expect(marks(m.editor)).toHaveLength(0);
    expect(lastPlacement(m, 'n1')).toBeNull();
    // Undoing the deletion itself brings it back where it was.
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'n1')).toBe('the black water');
    expect(noteMarkRanges(m.editor.state).get('n1')!.from).toBe(posOf(m.editor, 'Later the black water') + 6);
  });

  it('text byte-identical to the text loaded is not edited: placements as loaded, nothing written, also for a note opened `changed` (I1, E3)', async () => {
    const m = mount(BODY, [changedNote()]);
    await settle();
    expect(lastPlacement(m, 'c')).toMatchObject({ match: 'changed' });
    const loaded = noteMarkRanges(m.editor.state).get('c');
    insert(m.editor, 1, 'x');
    undo(m.editor.state, m.editor.view.dispatch);
    expect(docToMd(m.editor.getJSON())).toBe(BODY);
    expect(noteMarkRanges(m.editor.state).get('c')).toEqual(loaded);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('a note lost in this visit and brought back by undo is never refreshed (the lost check)', () => {
    const m = mount(BODY, [changedNote()]);
    insert(m.editor, 1, 'Dawn. ');
    close(m.editor);
    const at = posOf(m.editor, 'the broken pane again, and the cold came');
    del(m.editor, at, at + 'the broken pane again, and the cold came'.length);
    close(m.editor);
    expect(lastPlacement(m, 'c')).toBeNull();
    undo(m.editor.state, m.editor.view.dispatch);
    expect(shown(m.editor, 'c')).toBe('the broken pane again, and the cold came');
    // The text is not as loaded (Dawn.), and the words differ from the stored quote: only `lost` keeps it out.
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('select-all then paste is the writer’s edit: a lost note is not found on the pasted text (N3)', () => {
    const m = mount(BODY, [noteOn('n1', BODY, 'black water')]);
    const at = posOf(m.editor, 'black water');
    del(m.editor, at, at + 11);
    m.editor.commands.selectAll();
    m.editor.view.pasteText(plainOf(BODY).replace('The wind', 'Then the wind'));
    expect(m.editor.state.doc.textContent).toContain('black water');
    expect(marks(m.editor)).toHaveLength(0);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    m.editor.destroy();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('notes inside list items (text formatting)', () => {
  const LIST = 'Before the list.\n\n<!-- list -->\n\n- Aldar, the smith\n\n    1. his hammer, **Dawn**\n\n    2. his debts\n\n- Brea\n\nAfter the list.';

  it('a note on words inside an item is highlighted there, and one across two items covers both', async () => {
    const m = mount(LIST, [noteOn('in', LIST, 'hammer, Dawn'), noteOn('across', LIST, 'Dawn\nhis debts')]);
    await settle();
    expect(shown(m.editor, 'in')).toBe('hammer, Dawn');
    expect(shown(m.editor, 'across')).toBe('Dawnhis debts');
    const items = [...m.editor.view.dom.querySelectorAll('ol > li')];
    expect(items[0]!.querySelector('.postit-mark')!.textContent).toBe('hammer, ');
    expect([...items[1]!.querySelectorAll('.postit-mark')].map((s) => s.textContent)).toEqual(['his debts']);
    expect(lastPlacement(m, 'in')).toMatchObject({ exact: true });
    expect(lastPlacement(m, 'across')).toMatchObject({ exact: true });
    // Highlights only: the stored text has no trace.
    expect(docToMd(m.editor.getJSON())).toBe(LIST);
  });
});
