// A screenplay in the book view (Task 4A): a .fountain file opens in the script editor, chosen by
// its extension (preflight F6), with the prose editor's journal, autosave and one-tab rule; the
// assistant offers nothing in a screenplay yet (F14).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { SCREENPLAY_ASSISTANT_TEXT, flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, memoryLocks, openApp } from './testing';
import { bookHref } from './router';
import { setBookLocks } from './bookLock';
import { resetProject } from './useProject';
import { resetAutosave } from './autosave';
import { JOURNAL_PREFIX, SCRIPT_JOURNAL_PREFIX } from './unsavedJournal';
import { serializeSceneFile } from '../project/sceneFile';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
const SCRIPT = 'INT. DOCK - NIGHT\r\n\r\n**MARA**\r\n_Late_ again.\r\n\r\n> CUT TO:\r\n';

beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  setBookLocks(undefined);
  vi.restoreAllMocks();
  localStorage.clear();
});

const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }));
const lines = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('p.line')].map((p) => [p.dataset.lineType, p.textContent]);

function typeAt(editor: Editor, index: number, text: string) {
  act(() => {
    let pos = 0;
    for (let i = 0; i <= index; i++) pos += editor.state.doc.child(i).nodeSize;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos - 1)).insertText(text));
  });
}

async function screenplay(body = SCRIPT, card = {}) {
  const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  const id = await addScene(store, pid, null, 'Dock', body, card);
  return { pid, id };
}

describe('book view: a screenplay scene', () => {
  it('opens in the script editor, line by line, and nothing else', async () => {
    const { pid, id } = await screenplay();
    openApp(bookHref(pid, id));
    const { box } = await findEditor();
    expect(lines(box)).toEqual([
      ['scene', 'INT. DOCK - NIGHT'],
      ['character', '**MARA**'],
      ['dialogue', '_Late_ again.'],
      ['transition', ' CUT TO:'],
    ]);
    expect(screen.queryByText(/cannot edit screenplay scenes/)).toBeNull();
  });

  it('opening the scene and leaving it without typing writes nothing', async () => {
    const { pid, id } = await screenplay();
    const before = await store.sceneSyncState(pid, id);
    const write = vi.spyOn(store, 'writeScene');
    openApp(bookHref(pid, id));
    await findEditor();
    act(() => {
      location.hash = '#/';
    });
    await screen.findByLabelText('Book title');
    await act(() => flushPendingSave());
    expect(write).not.toHaveBeenCalled();
    expect(await store.sceneSyncState(pid, id)).toEqual(before);
    expect((await store.readScene(pid, id)).body).toBe(SCRIPT);
  });

  it('typing saves the Fountain text, journalled under the screenplay prefix; only the typed bytes change', async () => {
    const { pid, id } = await screenplay();
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    typeAt(editor, 2, ' Again.');
    expect(localStorage.getItem(`${SCRIPT_JOURNAL_PREFIX}${pid}/${id}`)).not.toBeNull();
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${id}`)).toBeNull();
    await act(() => flushPendingSave());
    const saved = await store.readScene(pid, id);
    expect(saved).toMatchObject({ ext: 'fountain', body: SCRIPT.replace('again.', 'again. Again.') });
    expect((await store.filePaths(pid)).filter((p) => p.startsWith('manuscript/'))).toEqual([`manuscript/${id}.fountain`]);
  });

  it('a card edit keeps the text byte for byte', async () => {
    const { pid, id } = await screenplay();
    openApp(bookHref(pid, id));
    await findEditor();
    await userEvent.setup().type(inspector().getByLabelText('Synopsis'), 'Mara waits.');
    await act(() => flushPendingSave());
    expect(await store.readScene(pid, id)).toMatchObject({ body: SCRIPT, meta: { synopsis: 'Mara waits.' } });
  });

  it('a half-typed line comes back after a reload, from the journal', async () => {
    const { pid, id } = await screenplay('INT. DOCK - NIGHT\n\nMARA\n');
    openApp(bookHref(pid, id));
    const { editor, box } = await findEditor();
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    // MARA alone at the end reads as action until a line of dialogue follows: Tab makes it a character
    act(() => {
      fireEvent.keyDown(box, { key: 'Tab' });
    });
    expect(lines(box)[1]).toEqual(['character', 'MARA']);
    act(() => {
      fireEvent.keyDown(box, { key: 'Enter' });
    });
    vi.spyOn(store, 'writeScene').mockReturnValue(new Promise<void>(() => {})); // the tab dies before the save lands
    typeAt(editor, 2, 'Late ag');
    // the reload: the page and its memory are gone; the journal in localStorage is not
    cleanup();
    vi.restoreAllMocks();
    resetProject();
    resetAutosave();
    openApp(bookHref(pid, id));
    const after = await findEditor();
    expect(lines(after.box)).toEqual([
      ['scene', 'INT. DOCK - NIGHT'],
      ['character', 'MARA'],
      ['dialogue', 'Late ag'],
    ]);
    expect((await store.readScene(pid, id)).body).toBe('INT. DOCK - NIGHT\n\nMARA\nLate ag\n');
  });

  it('a book open in another tab shows why, with no script editor, as for a novel', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const { pid, id } = await screenplay();
    locks.held.add(`inkcomplete:book:${pid}`);
    openApp(bookHref(pid, id));
    expect(await screen.findByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull();
    locks.held.delete(`inkcomplete:book:${pid}`);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(lines((await findEditor()).box)[0]).toEqual(['scene', 'INT. DOCK - NIGHT']);
  });

  it('a note page in a screenplay (.fountain) opens in the script editor too; one typed character changes one byte', async () => {
    const body = 'Ideas.\n\nMARA\nNot tonight.\n';
    const { pid, id } = await screenplay(body, { page: 'note' });
    openApp(bookHref(pid, id));
    const { editor, box } = await findEditor('Note page text');
    expect(lines(box)[0]).toEqual(['action', 'Ideas.']);
    typeAt(editor, 0, '!');
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).body).toBe('Ideas.!\n\nMARA\nNot tonight.\n');
  });

  it('the assistant offers nothing in a screenplay, and says so', async () => {
    const { pid, id } = await screenplay();
    openApp(bookHref(pid, id));
    await findEditor();
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Assistant' }));
    expect(SCREENPLAY_ASSISTANT_TEXT).toBe('The assistant does not work in screenplays yet. Nothing in a screenplay is sent to Claude.');
    expect(screen.getByText(SCREENPLAY_ASSISTANT_TEXT)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Check the whole book|Suggest the next sentence|Check now/ })).toBeNull();
  });
});

describe('book view: the editor follows the file, not the book', () => {
  it('a stray .fountain scene in a novel opens in the script editor, never the Markdown one', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = 'strayscript1';
    await store.writeRawFile(
      pid,
      `manuscript/${id}.fountain`,
      serializeSceneFile({ id, title: 'Stray', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] }, SCRIPT),
    );
    await store.updateBinder(pid, (b) => [...b, { id, type: 'scene' }]);
    openApp(bookHref(pid, id));
    const { box } = await findEditor();
    expect(lines(box)[0]).toEqual(['scene', 'INT. DOCK - NIGHT']);
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, id)).body).toBe(SCRIPT);
  });

  it('a novel scene still opens in the prose editor', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    openApp(bookHref(pid, id));
    const { box } = await findEditor();
    expect(box.querySelector('p.line')).toBeNull();
    expect(box).toHaveTextContent('The river dropped.');
  });
});
