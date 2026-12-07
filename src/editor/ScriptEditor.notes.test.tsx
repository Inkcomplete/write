// The writer's notes in the script editor (step 5b, Task 11b): the same NoteMarks plugin as the
// prose editor, on script lines. Decorations only: with notes present the saved Fountain, the undo
// history and every onChange are what they are without notes (P1 to P7, constraint 6). The rules
// the two review rounds settled for the plugin (6a review, re-reviews) are tested here again on the
// script editor's own schema, keys (Tab, Enter, Escape then Tab, the Line type picker) and the
// transactions it makes itself (retyping, settling, forcing marks).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { undoDepth } from '@tiptap/pm/history';
import { clipboard, drop, press, scriptNote, setup, typeIn } from './testing/scriptHarness';
import { noteMarkRanges, pendingAnchorChanges, redrawNoteMarks, type NoteMarksOptions } from './noteMarksPlugin';
import { docText } from './scriptLines';
import { findAnchor, plainTextOfDoc, plainTextOfFountain, type Placement } from '../notes/anchor';
import { resetNotes, useNotes } from '../notes/useNotes';
import type { Note } from '../notes/fold';
import type { TextAnchor } from '../notes/types';

// findAnchor, watched: typing must never search (6a review I3).
vi.mock('../notes/anchor', async (importOriginal) => {
  const real = await importOriginal<typeof import('../notes/anchor')>();
  return { ...real, findAnchor: vi.fn(real.findAnchor) };
});

const BODY = 'INT. DOCK - NIGHT\n\nRain hammers the boards.\n\nMARA\nLate again, and the tide is turning.\n\nTOM\n(quietly)\nGo home.\n\nCUT TO:\n';
const PLAIN = plainTextOfFountain(BODY);

const realRefresh = useNotes.getState().refreshAnchors;
let refresh: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetNotes();
  refresh = vi.fn().mockResolvedValue(undefined);
  useNotes.setState({ refreshAnchors: refresh as never });
});
/** Unmounts the editor; TipTap destroys it a moment later (which is when a refresh is written). */
async function leave(): Promise<void> {
  cleanup();
  await act(() => new Promise((r) => setTimeout(r)));
}

afterEach(async () => {
  await leave();
  useNotes.setState({ refreshAnchors: realRefresh });
  vi.restoreAllMocks();
});

/** A note on the nth copy of `quote` in the body's plain text. */
function noteOn(id: string, quote: string, nth = 0, plain = PLAIN): Note {
  let at = -1;
  for (let k = 0; k <= nth; k++) at = plain.indexOf(quote, at + 1);
  if (at < 0) throw new Error(`no “${quote}”`);
  return scriptNote(id, plain, at, at + quote.length);
}

interface Mounted {
  editor: Editor;
  box: HTMLElement;
  onChange: ReturnType<typeof vi.fn>;
  control: Awaited<ReturnType<typeof setup>>['control'];
  opts: NoteMarksOptions & { notesNow: Note[] };
  last: () => Map<string, Placement>;
}

async function mount(notes: Note[], body = BODY): Promise<Mounted> {
  let placements = new Map<string, Placement>();
  const opts: Mounted['opts'] = {
    notesNow: notes,
    notes: () => opts.notesNow,
    onPlacements: (p) => (placements = p),
    activeId: () => null,
    onActivate: vi.fn(),
    onAdd: vi.fn(),
    onJump: vi.fn(),
  };
  const m = await setup(body, { noteMarks: opts });
  await act(async () => {}); // the first placements come a microtask after mount
  return { ...m, onChange: m.onChange as ReturnType<typeof vi.fn>, opts, last: () => placements };
}

/** The document position of plain-text offset `offset` into `quote`. */
const posOf = (editor: Editor, quote: string, offset = 0) => {
  const plain = plainTextOfDoc(editor.state.doc);
  const at = plain.text.indexOf(quote);
  if (at < 0) throw new Error(`no “${quote}” in ${JSON.stringify(plain.text)}`);
  return plain.toPos(at + offset);
};
const caret = (editor: Editor, pos: number, to = pos) =>
  act(() => {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos, to)));
  });
/** The highlighted words of a note, as the reader sees them. */
const shown = (editor: Editor, id: string) =>
  [...editor.view.dom.querySelectorAll<HTMLElement>('.postit-mark')]
    .filter((m) => m.dataset.noteIds!.split(' ').includes(id))
    .map((m) => m.textContent)
    .join('');
const words = (m: Mounted, id: string) => {
  const p = m.last().get(id);
  return p ? { text: plainTextOfDoc(m.editor.state.doc).text.slice(p.from, p.to), match: p.match } : null;
};
const key = (editor: Editor, init: KeyboardEventInit) => {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void editor.view.dom.dispatchEvent(ev));
  return ev;
};

describe('highlights on script lines', () => {
  it('a note on words in a dialogue line is drawn on those words, and nothing is saved', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    expect(shown(m.editor, 'a')).toBe('the tide is turning');
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
    expect(m.onChange).not.toHaveBeenCalled();
    expect(undoDepth(m.editor.state)).toBe(0);
    expect(docText(m.editor.state.doc)).toBe(BODY);
  });

  it('a note across two lines, its words deleted line by line, is unplaced; never an empty place', async () => {
    const m = await mount([noteOn('a', 'TOM\n(quietly)')]);
    expect(shown(m.editor, 'a')).toBe('TOM(quietly)');
    const del = (quote: string) =>
      act(() => {
        const from = posOf(m.editor, quote);
        m.editor.view.dispatch(m.editor.state.tr.delete(from, from + quote.length));
      });
    del('(quietly)');
    expect(words(m, 'a')).toEqual({ text: 'TOM\n', match: 'changed' });
    del('TOM');
    expect(m.last().get('a')).toBeNull();
    expect(noteMarkRanges(m.editor.state).has('a')).toBe(false);
    expect(shown(m.editor, 'a')).toBe('');
  });
});

describe('the script editor’s own changes keep the note on its words', () => {
  it('typing elsewhere: the highlight follows, and the saved text is what it is without notes', async () => {
    const edit = (e: Editor) => {
      caret(e, posOf(e, 'Late again'));
      typeIn(e.view, 'Too ');
      caret(e, posOf(e, 'boards', 6));
      typeIn(e.view, ' and the deck');
    };
    const plain = await setup(BODY);
    edit(plain.editor);
    const calls = plain.onChange.mock.calls.map((c) => c[0] as string);
    const depth = undoDepth(plain.editor.state);
    await leave();
    const m = await mount([noteOn('a', 'the tide is turning'), noteOn('b', 'Rain hammers')]);
    edit(m.editor);
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
    expect(words(m, 'b')).toEqual({ text: 'Rain hammers', match: 'exact' });
    expect(m.onChange.mock.calls.map((c) => c[0] as string)).toEqual(calls);
    expect(undoDepth(m.editor.state)).toBe(depth);
  });

  it('Tab retypes a dialogue line to a parenthetical and back: the brackets come and go, the note stays exact, nothing to refresh', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'Late again', 2));
    expect(press(m.box, 'Tab')).toBe(false);
    expect(m.editor.state.doc.child(3).attrs.lineType).toBe('parenthetical');
    expect(m.editor.state.doc.child(3).textContent).toBe('(Late again, and the tide is turning.)');
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
    press(m.box, 'Tab', { shiftKey: true });
    expect(m.editor.state.doc.child(3).attrs.lineType).toBe('dialogue');
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    await leave();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('retyping a line to a character capitalises it: the note stays on its words as “near”; leaving writes the capitals as one refresh', async () => {
    const m = await mount([noteOn('a', 'hammers the boards'), noteOn('w', 'Rain hammers the boards.')]);
    caret(m.editor, posOf(m.editor, 'Rain', 1));
    act(() => m.control.current!.setType('character'));
    expect(m.editor.state.doc.child(1).textContent).toBe('RAIN HAMMERS THE BOARDS.');
    expect(words(m, 'a')).toEqual({ text: 'HAMMERS THE BOARDS', match: 'near' });
    expect(words(m, 'w')).toEqual({ text: 'RAIN HAMMERS THE BOARDS.', match: 'near' });
    // Without a refresh, a note on a whole line would not be found again in its new case after a
    // reload (a case-different match needs a word of context, 6a ruling), so leaving refreshes it.
    const after = plainTextOfFountain(docText(m.editor.state.doc));
    const stored = (noteOn('w', 'Rain hammers the boards.').target as { anchor: TextAnchor }).anchor;
    expect(findAnchor(after, stored)).toBeNull();
    await leave();
    expect(refresh).toHaveBeenCalledTimes(1);
    const [changes] = refresh.mock.calls[0]! as [{ noteId: string; target: { anchor: TextAnchor } }[]];
    expect(changes.map((c) => [c.noteId, c.target.anchor.quote])).toEqual([
      ['a', 'HAMMERS THE BOARDS'],
      ['w', 'RAIN HAMMERS THE BOARDS.'],
    ]);
    // Opened again with the refreshed anchors: exact.
    for (const c of changes) expect(findAnchor(after, c.target.anchor)).toMatchObject({ match: 'exact' });
  });

  it('a note the writer’s edit lost stays lost when the line is then retyped (only the retype’s own loss is looked for again)', async () => {
    const m = await mount([noteOn('a', 'the tide is turning'), noteOn('b', 'Late again')]);
    const from = posOf(m.editor, 'the tide is turning');
    caret(m.editor, from, from + 'the tide is turning'.length);
    act(() => m.editor.view.dispatch(m.editor.state.tr.deleteSelection()));
    const back = m.editor.state.selection.from;
    caret(m.editor, posOf(m.editor, 'Rain'));
    typeIn(m.editor.view, 'Dawn. ');
    caret(m.editor, back + 'Dawn. '.length);
    typeIn(m.editor.view, 'the tide is turning');
    expect(m.last().get('a')).toBeNull();
    caret(m.editor, posOf(m.editor, 'Late', 2));
    expect(press(m.box, 'Tab')).toBe(false);
    expect(m.editor.state.doc.child(3).textContent).toBe('(Late again, and the tide is turning.)');
    expect(m.last().get('a')).toBeNull();
    expect(words(m, 'b')).toEqual({ text: 'Late again', match: 'exact' });
  });

  it('a line break dropped into a noted line splits it (settling): the note stays on its words where they went', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'and the'));
    drop(m.editor.view, 'Wait.\n');
    expect(plainTextOfDoc(m.editor.state.doc).text).toContain('Late again, Wait.\nand the tide is turning.');
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
  });

  it('a forcing mark the saved line gains is not in the text: the note stays exact', async () => {
    const m = await mount([noteOn('a', 'MARA')]);
    caret(m.editor, posOf(m.editor, 'MARA', 2));
    act(() => m.control.current!.setType('action'));
    expect(docText(m.editor.state.doc)).toContain('\n!MARA\n');
    expect(words(m, 'a')).toEqual({ text: 'MARA', match: 'exact' });
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
  });

  it('a construct opened above (/*) turns the lines raw and closing it gives them back: the note is never put on other words', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'Rain'));
    typeIn(m.editor.view, '/*');
    const during = m.last().get('a');
    if (during) expect(plainTextOfDoc(m.editor.state.doc).text.slice(during.from, during.to).toLowerCase()).toContain('the tide is turning'.toLowerCase());
    act(() => void m.editor.commands.undo());
    expect(docText(m.editor.state.doc)).toBe(BODY);
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
    await leave();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('keys: Tab, Escape then Tab, and the two shortcuts', () => {
  it('with notes present, Tab still changes the line type and Escape then Tab still leaves the script', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'Rain', 1));
    expect(press(m.box, 'Tab')).toBe(false);
    expect(m.editor.state.doc.child(1).attrs.lineType).not.toBe('action');
    const before = docText(m.editor.state.doc);
    expect(press(m.box, 'Escape')).toBe(true);
    expect(press(m.box, 'Tab')).toBe(true); // left to the browser: focus moves on
    expect(docText(m.editor.state.doc)).toBe(before);
  });

  it('Ctrl+Alt+M adds on the selected words; Ctrl+Alt+N finds the note at the caret; neither changes the text or ends the Escape way out', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    const from = posOf(m.editor, 'Rain hammers');
    caret(m.editor, from, from + 'Rain hammers'.length);
    expect(key(m.editor, { code: 'KeyM', key: 'µ', ctrlKey: true, altKey: true }).defaultPrevented).toBe(true);
    const at = PLAIN.indexOf('Rain hammers');
    expect(m.opts.onAdd).toHaveBeenLastCalledWith({ from: at, to: at + 12, anchor: expect.objectContaining({ quote: 'Rain hammers', start: at }) });
    caret(m.editor, posOf(m.editor, 'the tide', 3));
    expect(key(m.editor, { code: 'KeyN', key: '˜', ctrlKey: true, altKey: true }).defaultPrevented).toBe(true);
    expect(m.opts.onJump).toHaveBeenLastCalledWith('a');
    caret(m.editor, posOf(m.editor, 'CUT'));
    key(m.editor, { code: 'KeyN', key: 'n', metaKey: true, altKey: true });
    expect(m.opts.onJump).toHaveBeenLastCalledWith(null);
    expect(docText(m.editor.state.doc)).toBe(BODY);
    expect(m.onChange).not.toHaveBeenCalled();
  });

  it('AltGr is never a shortcut here either (C1)', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'the tide', 3));
    for (const [code, k] of [['KeyM', 'µ'], ['KeyN', 'ń']] as const) {
      const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key: k, ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit);
      act(() => void m.editor.view.dom.dispatchEvent(ev));
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(m.opts.onAdd).not.toHaveBeenCalled();
    expect(m.opts.onJump).not.toHaveBeenCalled();
  });
});

describe('the rules the reviews settled, on the script editor', () => {
  it('words deleted stay unplaced for the visit, even typed again; undo brings them back; no search while typing (C2, I3)', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    const search = vi.mocked(findAnchor);
    const from = posOf(m.editor, 'the tide is turning');
    caret(m.editor, from, from + 'the tide is turning'.length);
    act(() => m.editor.view.dispatch(m.editor.state.tr.deleteSelection()));
    expect(m.last().get('a')).toBeNull();
    search.mockClear();
    const back = m.editor.state.selection.from;
    caret(m.editor, posOf(m.editor, 'Rain'));
    typeIn(m.editor.view, 'Dawn. '); // so the text is not as loaded (that restores the loaded places, re-review I1)
    caret(m.editor, back + 'Dawn. '.length);
    typeIn(m.editor.view, 'the tide is turning');
    expect(plainTextOfDoc(m.editor.state.doc).text).toContain('Late again, and the tide is turning.');
    expect(m.last().get('a')).toBeNull();
    expect(search).not.toHaveBeenCalled();
    expect(m.last().get('a')).toBeNull();
    expect(search).not.toHaveBeenCalled();
    while (undoDepth(m.editor.state) > 0) act(() => void m.editor.commands.undo());
    expect(docText(m.editor.state.doc)).toBe(BODY);
    expect(words(m, 'a')).toEqual({ text: 'the tide is turning', match: 'exact' });
    await leave();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('an unrelated undo keeps an edited highlight and its refresh; leaving writes it once (N1)', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'tide', 4));
    typeIn(m.editor.view, 's');
    caret(m.editor, posOf(m.editor, 'boards', 6));
    act(() => void m.editor.commands.undo()); // the "s" is one step, so first type something elsewhere
    caret(m.editor, posOf(m.editor, 'tide', 4));
    typeIn(m.editor.view, 's');
    act(() => m.editor.view.dispatch(m.editor.state.tr.insertText(' Wet.', posOf(m.editor, 'boards.', 7))));
    act(() => void m.editor.commands.undo());
    expect(words(m, 'a')).toEqual({ text: 'the tides is turning', match: 'changed' });
    expect(pendingAnchorChanges(m.editor.state).map((c) => c.anchor.quote)).toEqual(['the tides is turning']);
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    vis.mockReturnValue('visible');
    await leave();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('text back to exactly what was loaded writes no refresh', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    caret(m.editor, posOf(m.editor, 'tide', 4));
    typeIn(m.editor.view, 's');
    press(m.box, 'Enter');
    while (undoDepth(m.editor.state) > 0) act(() => void m.editor.commands.undo());
    expect(docText(m.editor.state.doc)).toBe(BODY);
    expect(pendingAnchorChanges(m.editor.state)).toEqual([]);
    await leave();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('nothing is dispatched during an IME composition; the redraw waits for it to end (I4)', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    const dispatch = vi.spyOn(m.editor.view, 'dispatch');
    Object.defineProperty(m.editor.view, 'composing', { configurable: true, get: () => true });
    redrawNoteMarks(m.editor.view);
    useNotes.setState({ notes: [] });
    expect(dispatch).not.toHaveBeenCalled();
    Object.defineProperty(m.editor.view, 'composing', { configurable: true, get: () => false });
    m.editor.view.dom.dispatchEvent(new CompositionEvent('compositionend'));
    await act(() => new Promise((r) => setTimeout(r)));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]![0].steps).toHaveLength(0);
    expect(dispatch.mock.calls[0]![0].getMeta('addToHistory')).toBe(false);
  });

  it('opening a scene with notes and leaving it untouched calls nothing and writes nothing', async () => {
    const m = await mount([noteOn('a', 'the tide is turning'), noteOn('b', 'not in the scene at all', 0, 'not in the scene at all')]);
    redrawNoteMarks(m.editor.view);
    expect(m.last().get('b')).toBeNull();
    expect(undoDepth(m.editor.state)).toBe(0);
    await leave();
    expect(m.onChange).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('Fountain’s own notes and boneyard are the writer’s text, not post-its', () => {
  const WITH = 'INT. DOCK - NIGHT\n\nMARA\nLate [[check the tide table]] again.\n\n/*\nAn older ending.\n*/\n\nShe goes.\n';

  it('are kept byte for byte, never drawn as post-its, and a post-it beside them changes nothing', async () => {
    const plain = plainTextOfFountain(WITH);
    const m = await mount([noteOn('a', 'She goes', 0, plain)], WITH);
    expect(shown(m.editor, 'a')).toBe('She goes');
    expect([...m.editor.view.dom.querySelectorAll('.postit-mark')].map((e) => e.textContent)).toEqual(['She goes']);
    await leave();
    expect(m.onChange).not.toHaveBeenCalled();
  });

  it('a copy of noted words carries no trace of the note', async () => {
    const m = await mount([noteOn('a', 'the tide is turning')]);
    const from = posOf(m.editor, 'Late');
    caret(m.editor, from, posOf(m.editor, 'turning.', 8));
    const clip = clipboard(m.editor.view, 'copy');
    expect(clip['text/plain']).toBe('Late again, and the tide is turning.');
    expect(clip['text/html']).not.toContain('postit');
    expect(clip['text/html']).not.toContain('data-note-ids');
    fireEvent.blur(m.box);
  });
});

