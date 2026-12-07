// The notes beside the text in the open book: the scene header's buttons, the margin and its
// layout rule (F8), the narrow panel, the remembered preference (F7), adding, jumping, `Go to text`,
// `?note=`, and the same for note pages and story bible entries (F36). Through the real app.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref } from './router';
import { NOTES_MARGIN_KEY, marginFits, MARGIN_FITS_PROSE, MARGIN_FITS_SCRIPT } from './NotesMargin';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { makeAnchor } from '../notes/anchor';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget } from '../notes/types';

const BODY = 'The lighthouse was dark when Mara reached the gallery.\n\nShe counted the boats.';
const PLAIN = 'The lighthouse was dark when Mara reached the gallery.\nShe counted the boats.';

let store: ProjectStore;
let pid: string;
let sceneId: string;
let width = 0;
let observers: (() => void)[] = [];

class FakeResizeObserver {
  constructor(private readonly cb: () => void) {}
  observe() {
    observers.push(this.cb);
  }
  disconnect() {
    observers = observers.filter((c) => c !== this.cb);
  }
  unobserve() {}
}

/** The editor pane's width, as the ResizeObserver sees it. */
function paneWidth(w: number) {
  width = w;
  act(() => observers.forEach((cb) => cb()));
}

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Night ferry', BODY);
  width = 0;
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('editor-pane') ? width : 0;
  });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const anchorOn = (quote: string) => {
  const at = PLAIN.indexOf(quote);
  return makeAnchor(PLAIN, at, at + quote.length);
};

let t = 0;
/** A note written straight into the book (as if made earlier, or pulled from another device). */
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  t++;
  await store.addNoteEvent(pid, { source: 'writer', at: `2026-12-06T10:00:${String(t).padStart(2, '0')}Z`, text: '', ...e });
  if (useNotes.getState().projectId === pid) await act(() => useNotes.getState().load(pid));
}
const noteOn = (id: string, target: NoteTarget, text: string) => put({ id, kind: 'note', note: id, target, on: 'Night ferry', text });

async function events(): Promise<NoteEvent[]> {
  return (await store.listNoteFiles(pid)).map((f) => parseNoteFile(f.path, f.text)!);
}

async function openScene(hash = bookHref(pid, sceneId), name = 'Scene text') {
  openApp(hash);
  return findEditor(name);
}

/** The margin, shown or not (a hidden element has no accessible name to find it by). */
const margin = (what = 'scene') => {
  const el = document.querySelector<HTMLElement>(`aside[aria-label="Notes on this ${what}"]`);
  if (!el) throw new Error(`No margin for the ${what}`);
  return el;
};
const notesButton = () => screen.getByRole('button', { name: /^Notes, / });
const live = () => screen.getByRole('status', { name: 'Note changes' });

function select(editor: Editor, quote: string) {
  act(() => {
    const at = PLAIN.indexOf(quote);
    // Plain offsets to positions: paragraph 1 starts at 1, paragraph 2 after "\n" at +2.
    const pos = (o: number) => (o <= PLAIN.indexOf('\n') ? o + 1 : o + 2);
    editor.commands.setTextSelection({ from: pos(at), to: pos(at + quote.length) });
  });
}

function chord(box: HTMLElement, code: 'KeyM' | 'KeyN') {
  fireEvent.keyDown(box, { code, key: code === 'KeyM' ? 'µ' : '˜', ctrlKey: true, altKey: true });
}

describe('the layout rule (F8)', () => {
  it('fits beside the text from 736 px of pane content in prose and 816 px in a script', () => {
    expect(MARGIN_FITS_PROSE).toBe(736);
    expect(MARGIN_FITS_SCRIPT).toBe(816);
    expect(marginFits(736)).toBe(true);
    expect(marginFits(735)).toBe(false);
    expect(marginFits(816, true)).toBe(true);
    expect(marginFits(815, true)).toBe(false);
  });
});

describe('the scene header and the margin', () => {
  it('a scene without notes shows the two buttons, and no margin', async () => {
    await openScene();
    expect(screen.getByRole('button', { name: 'Add a note (Ctrl+Alt+M)' })).toHaveTextContent('Add a note');
    expect(notesButton()).toHaveAccessibleName('Notes, none open');
    expect(notesButton()).toHaveTextContent('Notes · 0');
    expect(notesButton()).toHaveAttribute('aria-expanded', 'false');
    expect(margin()).not.toBeVisible();
    expect(screen.queryByRole('complementary', { name: 'Notes on this scene' })).toBeNull();
    // Wide, still nothing beside the text: the column only comes with notes.
    paneWidth(900);
    expect(margin()).not.toBeVisible();
    expect(document.querySelector('.scene')).not.toHaveClass('with-margin');
  });

  it('on a Mac the shortcut is named with Cmd and Option', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    await openScene();
    expect(screen.getByRole('button', { name: 'Add a note (Cmd+Option+M)' })).toBeInTheDocument();
    act(() => notesButton().click());
    expect(within(margin()).getByText('No notes on this scene. Select some words and choose Add a note, or press Cmd+Option+M.')).toBeInTheDocument();
  });

  it('wide, a scene with open notes opens with the margin beside the text, and the count says how many', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the gallery') }, 'Which gallery?');
    await noteOn('aaaaaaaaaaa2', { kind: 'scene', id: sceneId }, 'Too slow.');
    width = 900;
    await openScene();
    await waitFor(() => expect(notesButton()).toHaveAccessibleName('Notes, 2 open'));
    expect(notesButton()).toHaveTextContent('Notes · 2');
    expect(notesButton()).toHaveAttribute('aria-expanded', 'true');
    expect(notesButton()).toHaveAttribute('aria-controls', margin().id);
    expect(margin()).toBeVisible();
    expect(document.querySelector('.scene')).toHaveClass('with-margin');
    // Whole and unplaced notes first, then the placed ones.
    const names = within(margin()).getAllByRole('article').map((a) => a.getAttribute('aria-label'));
    expect(names).toEqual(['Note on the whole scene', 'Note on “the gallery”']);
    // The margin comes after the text in the DOM, so Tab from the text reaches it.
    const box = screen.getByRole('textbox', { name: 'Scene text' });
    expect(box.compareDocumentPosition(margin()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.postit-mark')).toHaveTextContent('the gallery'));
  });

  it('the 760 px rule both ways: narrow, the same notes sit behind Notes as a panel', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId }, 'Too slow.');
    width = 700;
    await openScene();
    await waitFor(() => expect(notesButton()).toHaveAccessibleName('Notes, 1 open'));
    expect(margin()).not.toBeVisible();
    paneWidth(800);
    expect(margin()).toBeVisible();
    paneWidth(735);
    expect(margin()).not.toBeVisible();
    // Opened, the panel is closed by Close notes or Escape, focus back on the button.
    act(() => notesButton().click());
    expect(margin()).toBeVisible();
    expect(margin()).toHaveClass('notes-panel');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close notes' })).toHaveFocus());
    act(() => screen.getByRole('button', { name: 'Close notes' }).click());
    expect(margin()).not.toBeVisible();
    await waitFor(() => expect(notesButton()).toHaveFocus());
    act(() => notesButton().click());
    fireEvent.keyDown(within(margin()).getByRole('article'), { key: 'Escape' });
    expect(margin()).not.toBeVisible();
    await waitFor(() => expect(notesButton()).toHaveFocus());
  });

  it('hiding the margin is remembered on this device; showing it again too', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId }, 'Too slow.');
    width = 900;
    await openScene();
    await waitFor(() => expect(margin()).toBeVisible());
    act(() => notesButton().click());
    expect(margin()).not.toBeVisible();
    expect(localStorage.getItem(NOTES_MARGIN_KEY)).toBe('hidden');
    cleanup();
    await openScene();
    await waitFor(() => expect(notesButton()).toHaveAccessibleName('Notes, 1 open'));
    expect(margin()).not.toBeVisible();
    act(() => notesButton().click());
    expect(margin()).toBeVisible();
    expect(localStorage.getItem(NOTES_MARGIN_KEY)).toBe('shown');
  });

  it('a narrow panel is not remembered: it is closed again when the scene opens', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId }, 'Too slow.');
    await openScene();
    act(() => notesButton().click());
    expect(margin()).toBeVisible();
    expect(localStorage.getItem(NOTES_MARGIN_KEY)).toBeNull();
    cleanup();
    await openScene();
    expect(margin()).not.toBeVisible();
  });

  it('resolved notes are not highlighted and sit behind Show resolved', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the gallery') }, 'Which gallery?');
    await put({ id: 'rrrrrrrrrrr1', kind: 'resolve', note: 'aaaaaaaaaaa1' });
    width = 900;
    await openScene();
    await waitFor(() => expect(notesButton()).toHaveAccessibleName('Notes, none open'));
    act(() => notesButton().click());
    expect(document.querySelector('.postit-mark')).toBeNull();
    expect(within(margin()).queryByRole('article')).toBeNull();
    act(() => within(margin()).getByRole('button', { name: 'Show resolved (1)' }).click());
    expect(within(margin()).getByRole('article', { name: 'Note on “the gallery”' })).toBeInTheDocument();
    act(() => within(margin()).getByRole('button', { name: 'Hide resolved' }).click());
    expect(within(margin()).queryByRole('article')).toBeNull();
  });
});

describe('adding a note', () => {
  it('with words selected, Add a note opens a box at the top of the margin and saves a note on those words', async () => {
    const { editor } = await openScene();
    select(editor, 'the gallery');
    act(() => screen.getByRole('button', { name: 'Add a note (Ctrl+Alt+M)' }).click());
    expect(margin()).toBeVisible(); // the narrow panel opens for it
    const field = within(margin()).getByLabelText('Note on the selected words');
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'Which gallery?' } });
    await act(async () => within(margin()).getByRole('button', { name: 'Add note' }).click());
    await waitFor(() => expect(live()).toHaveTextContent('Note added.'));
    const [e] = await events();
    expect(e).toMatchObject({ kind: 'note', text: 'Which gallery?', on: '1 Night ferry', target: { kind: 'scene', id: sceneId, anchor: { quote: 'the gallery' } } });
    // The panel opened only to add: it closes again, and focus goes back to the button.
    await waitFor(() => expect(margin()).not.toBeVisible());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a note (Ctrl+Alt+M)' })).toHaveFocus());
    await waitFor(() => expect(document.querySelector('.postit-mark')).toHaveTextContent('the gallery'));
  });

  it('Ctrl+Alt+M with nothing selected adds a note on the whole scene, and focus goes back to the text', async () => {
    width = 900;
    const { box } = await openScene();
    act(() => box.focus());
    chord(box, 'KeyM');
    const field = within(margin()).getByLabelText('Note on the whole scene');
    fireEvent.change(field, { target: { value: 'Too slow.' } });
    await act(async () => within(margin()).getByRole('button', { name: 'Add note' }).click());
    await waitFor(() => expect(within(margin()).getByRole('article', { name: 'Note on the whole scene' })).toBeInTheDocument());
    const [e] = await events();
    expect(e!.target).toEqual({ kind: 'scene', id: sceneId });
    await waitFor(() => expect(box).toHaveFocus());
  });

  it('Cancel on an empty box closes it and writes nothing', async () => {
    width = 900;
    const { box } = await openScene();
    chord(box, 'KeyM');
    act(() => within(margin()).getByRole('button', { name: 'Cancel' }).click());
    expect(within(margin()).queryByLabelText('Note on the whole scene')).toBeNull();
    expect(await events()).toEqual([]);
  });
});

describe('moving between the text and the notes', () => {
  beforeEach(async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the gallery') }, 'Which gallery?');
    width = 900;
  });

  it('Ctrl+Alt+N at noted words focuses their post-it; elsewhere the live region says No note here.', async () => {
    const { box, editor } = await openScene();
    await waitFor(() => expect(document.querySelector('.postit-mark')).not.toBeNull());
    act(() => {
      editor.commands.setTextSelection(3);
    });
    chord(box, 'KeyN');
    expect(live()).toHaveTextContent('No note here.');
    select(editor, 'gallery');
    chord(box, 'KeyN');
    await waitFor(() => expect(within(margin()).getByRole('article', { name: 'Note on “the gallery”' })).toHaveFocus());
  });

  it('the caret in noted words (or a click on them) opens their post-it and draws them active; focus stays in the text', async () => {
    const { box, editor } = await openScene();
    const postit = await within(margin()).findByRole('article', { name: 'Note on “the gallery”' });
    act(() => box.focus());
    expect(postit).not.toHaveClass('postit-open');
    select(editor, 'gallery');
    await waitFor(() => expect(postit).toHaveClass('postit-open'));
    await waitFor(() => expect(document.querySelector('.postit-mark')).toHaveClass('postit-mark-active'));
    expect(box).toHaveFocus();
    act(() => {
      editor.commands.setTextSelection(3);
    });
    await waitFor(() => expect(postit).not.toHaveClass('postit-open'));
    expect(document.querySelector('.postit-mark')).not.toHaveClass('postit-mark-active');
  });

  it('Go to text and Escape on a post-it select its words in the editor and focus it', async () => {
    const { box, editor } = await openScene();
    const postit = await within(margin()).findByRole('article', { name: 'Note on “the gallery”' });
    act(() => postit.focus());
    act(() => within(postit).getByRole('button', { name: 'Go to text: note on “the gallery”' }).click());
    expect(box).toHaveFocus();
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('the gallery');
    act(() => editor.commands.setTextSelection(1));
    act(() => postit.focus());
    fireEvent.keyDown(postit, { key: 'Escape' });
    expect(box).toHaveFocus();
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe('the gallery');
  });

  it('a note whose words are gone is shown without a highlight, and can be put on the selected words', async () => {
    await noteOn('aaaaaaaaaaa2', { kind: 'scene', id: sceneId, anchor: { quote: 'a harbour full of gulls', prefix: '', suffix: '', start: 0 } }, 'Gulls?');
    const { editor } = await openScene();
    const postit = await within(margin()).findByRole('article', { name: 'Note on “a harbour full of gulls”' });
    act(() => postit.focus());
    expect(within(postit).getByText('The words this note was on have changed or gone.')).toBeInTheDocument();
    expect(within(postit).queryByText('The words have changed since this note was made.')).toBeNull();
    const attach = within(postit).getByRole('button', { name: /^Attach to the selected words/ });
    expect(attach).toHaveAttribute('aria-disabled', 'true');
    select(editor, 'the boats');
    await waitFor(() => expect(attach).not.toHaveAttribute('aria-disabled'));
    await act(async () => attach.click());
    await waitFor(() => expect(live()).toHaveTextContent('Note attached.'));
    const last = (await events()).find((e) => e.kind === 'attach');
    expect(last).toMatchObject({ note: 'aaaaaaaaaaa2', target: { kind: 'scene', id: sceneId, anchor: { quote: 'the boats' } } });
  });

  it('?note=<id> opens the scene with the words selected and the post-it open and focused', async () => {
    const { box, editor } = await openScene(`${bookHref(pid, sceneId)}?note=aaaaaaaaaaa1`);
    const postit = await within(margin()).findByRole('article', { name: 'Note on “the gallery”' });
    await waitFor(() => expect(postit).toHaveFocus());
    expect(postit).toHaveClass('postit-open');
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to)).toBe('the gallery');
    expect(box).not.toHaveFocus();
  });

  it('?note= also opens the margin on a narrow pane, and when the margin was hidden', async () => {
    localStorage.setItem(NOTES_MARGIN_KEY, 'hidden');
    width = 400;
    await openScene(`${bookHref(pid, sceneId)}?note=aaaaaaaaaaa1`);
    const postit = await within(margin()).findByRole('article', { name: 'Note on “the gallery”' });
    await waitFor(() => expect(postit).toHaveFocus());
    expect(margin()).toBeVisible();
  });

  it('opening a scene with notes and leaving it without typing saves nothing and writes no note', async () => {
    await openScene();
    await waitFor(() => expect(document.querySelector('.postit-mark')).not.toBeNull());
    const before = (await store.listFiles(pid)).map((f) => f.path + f.text).sort();
    cleanup();
    await flushPendingSave();
    expect((await store.listFiles(pid)).map((f) => f.path + f.text).sort()).toEqual(before);
  });

  it('typing in a scene with notes saves the same text as in the same scene without notes', async () => {
    const other = await addScene(store, pid, null, 'Plain', BODY);
    const type = async (id: string) => {
      const { editor } = await openScene(bookHref(pid, id));
      act(() => {
        editor.commands.setTextSelection(5);
        editor.commands.insertContent('old ');
      });
      await flushPendingSave();
      cleanup();
      return (await store.readScene(pid, id)).body;
    };
    expect(await type(sceneId)).toBe(await type(other));
  });
});

describe('note pages and story bible entries', () => {
  it('a note page’s margin and box say note page', async () => {
    await store.setPageKind(pid, sceneId, 'note');
    width = 900;
    const { box } = await openScene(bookHref(pid, sceneId), 'Note page text');
    act(() => notesButton().click());
    expect(margin('note page')).toBeVisible();
    expect(within(margin('note page')).getByText(/^No notes on this note page\. /)).toBeInTheDocument();
    chord(box, 'KeyM');
    expect(within(margin('note page')).getByLabelText('Note on the whole note page')).toBeInTheDocument();
  });

  it('an entry has the buttons above its text and notes on the entry', async () => {
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, entry, 'Keeper of the light.');
    width = 900;
    openApp(bookHref(pid, { bibleId: entry.id }));
    const box = await screen.findByRole('textbox', { name: 'Entry text' });
    const bar = document.querySelector('.entry-notes-bar')!;
    expect(bar.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText('Also called').compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => notesButton().click());
    expect(within(margin('entry')).getByText(/^No notes on this entry\. /)).toBeInTheDocument();
    chord(box, 'KeyM');
    fireEvent.change(within(margin('entry')).getByLabelText('Note on the whole entry'), { target: { value: 'Older?' } });
    await act(async () => within(margin('entry')).getByRole('button', { name: 'Add note' }).click());
    await waitFor(async () => expect(await events()).toHaveLength(1));
    expect((await events())[0]).toMatchObject({ target: { kind: 'entry', id: entry.id }, on: 'Mara' });
  });
});
