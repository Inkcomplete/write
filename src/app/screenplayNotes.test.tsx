// The writer's notes in a screenplay (step 5b, Task 11b): a screenplay scene's header has `Add a
// note` and `Notes · <n>`, its notes sit beside the script where 816 px of pane fit (F8) and behind
// `Notes · <n>` otherwise; `?note=` and `Attach to…` work as for a novel scene; opening and leaving a
// scene with notes saves nothing, and the text saved after typing is the same with notes and without.
// Whole-scene notes on screenplay scenes in the binder, the corkboard and the storyline board, and the
// Procrastinote lines, which name a screenplay scene by its first scene heading (step 5).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { TextSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, notesHref } from './router';
import { MARGIN_FITS_SCRIPT } from './NotesMargin';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { makeAnchor, plainTextOfDoc, plainTextOfFountain } from '../notes/anchor';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget } from '../notes/types';

const BODY = 'INT. DOCK - NIGHT\n\nRain hammers the boards.\n\nMARA\nLate again, and the tide is turning.\n\nCUT TO:\n';
const PLAIN = plainTextOfFountain(BODY);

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

function paneWidth(w: number) {
  width = w;
  act(() => observers.forEach((cb) => cb()));
}

beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
  pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  sceneId = await addScene(store, pid, null, 'Dock', BODY);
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
  localStorage.clear();
});

const anchorOn = (quote: string) => {
  const at = PLAIN.indexOf(quote);
  return makeAnchor(PLAIN, at, at + quote.length);
};

let t = 0;
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  t++;
  await store.addNoteEvent(pid, { source: 'writer', at: `2026-12-06T10:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}Z`, text: '', ...e });
  if (useNotes.getState().projectId === pid) await act(() => useNotes.getState().load(pid));
}
const noteOn = (id: string, target: NoteTarget, text: string) => put({ id, kind: 'note', note: id, target, on: 'INT. DOCK - NIGHT', text });

async function events(): Promise<NoteEvent[]> {
  return (await store.listNoteFiles(pid)).map((f) => parseNoteFile(f.path, f.text)!);
}

const margin = () => {
  const el = document.querySelector<HTMLElement>('aside[aria-label="Notes on this scene"]');
  if (!el) throw new Error('No margin');
  return el;
};
const notesButton = () => screen.getByRole('button', { name: /^Notes, / });
const live = () => screen.getByRole('status', { name: 'Note changes' });

function select(editor: Editor, quote: string) {
  act(() => {
    const plain = plainTextOfDoc(editor.state.doc);
    const at = plain.text.indexOf(quote);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, plain.toPos(at), plain.toPos(at + quote.length))));
  });
}

describe('a screenplay scene', () => {
  it('has Add a note in its header, beside the Line type select, and no Notes · 0 and no margin without notes (ruling 1)', async () => {
    openApp(bookHref(pid, sceneId));
    await findEditor();
    const header = document.querySelector<HTMLElement>('.scene-header')!;
    expect(within(header).getByRole('button', { name: 'Add a note (Ctrl+Alt+M)' })).toHaveTextContent('Add a note');
    expect(within(header).queryByRole('button', { name: /^Notes, / })).toBeNull();
    expect(margin()).not.toBeVisible();
    paneWidth(1000);
    expect(margin()).not.toBeVisible();
  });

  it('with open notes, the margin sits beside the script from 816 px of pane, and behind Notes below it', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the tide is turning') }, 'Which tide?');
    await noteOn('aaaaaaaaaaa2', { kind: 'scene', id: sceneId }, 'Too slow.');
    width = MARGIN_FITS_SCRIPT;
    openApp(bookHref(pid, sceneId));
    await findEditor();
    await waitFor(() => expect(notesButton()).toHaveAccessibleName('Notes, 2 open'));
    expect(notesButton()).toHaveTextContent('Notes · 2');
    expect(margin()).toBeVisible();
    expect(document.querySelector('.scene')).toHaveClass('with-margin');
    expect(within(margin()).getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['Note on the whole scene', 'Note on “the tide is turning”']);
    await waitFor(() => expect(document.querySelector('.postit-mark')).toHaveTextContent('the tide is turning'));
    // 736 px is enough for prose, not for a script.
    paneWidth(MARGIN_FITS_SCRIPT - 1);
    expect(margin()).not.toBeVisible();
    act(() => notesButton().click());
    expect(margin()).toHaveClass('notes-panel');
    expect(margin()).toBeVisible();
  });

  it('opening and leaving a scene with notes writes nothing', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the tide is turning') }, 'Which tide?');
    const before = await store.sceneSyncState(pid, sceneId);
    const files = (await store.db.files.where('projectId').equals(pid).toArray()).map((f) => [f.path, f.text, f.localRev]);
    const write = vi.spyOn(store, 'writeScene');
    width = 1000;
    openApp(bookHref(pid, sceneId));
    await findEditor();
    await waitFor(() => expect(document.querySelector('.postit-mark')).toHaveTextContent('the tide is turning'));
    act(() => {
      location.hash = '#/';
    });
    await screen.findByLabelText('Book title');
    await act(() => flushPendingSave());
    await act(() => new Promise((r) => setTimeout(r)));
    expect(write).not.toHaveBeenCalled();
    expect(await store.sceneSyncState(pid, sceneId)).toEqual(before);
    expect((await store.db.files.where('projectId').equals(pid).toArray()).map((f) => [f.path, f.text, f.localRev])).toEqual(files);
  });

  it('the text saved after typing is the same, byte for byte, with notes and without', async () => {
    const type = async () => {
      openApp(bookHref(pid, sceneId));
      const { editor } = await findEditor();
      act(() => {
        const plain = plainTextOfDoc(editor.state.doc);
        editor.view.dispatch(editor.state.tr.insertText(' Wet.', plain.toPos(plain.text.indexOf('boards.') + 7)));
      });
      cleanup();
      await flushPendingSave();
      return (await store.readScene(pid, sceneId)).body;
    };
    const without = await type();
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, BODY);
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('Rain hammers the boards.') }, 'Louder.');
    const withNotes = await type();
    expect(withNotes).toBe(without);
    expect(withNotes).toBe(BODY.replace('boards.', 'boards. Wet.'));
  });

  it('Add a note on words selected in a dialogue line writes one note file on those words', async () => {
    width = 1000;
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    select(editor, 'the tide is turning');
    act(() => screen.getByRole('button', { name: 'Add a note (Ctrl+Alt+M)' }).click());
    const field = within(margin()).getByLabelText('Note on the selected words');
    fireEvent.change(field, { target: { value: 'Which tide?' } });
    await act(async () => within(margin()).getByRole('button', { name: 'Add note' }).click());
    await waitFor(() => expect(live()).toHaveTextContent('Note added.'));
    const all = await events();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ kind: 'note', on: '1 INT. DOCK - NIGHT', target: { kind: 'scene', id: sceneId, anchor: { quote: 'the tide is turning', start: PLAIN.indexOf('the tide is turning') } } });
    await waitFor(() => expect(document.querySelector('.postit-mark')).toHaveTextContent('the tide is turning'));
    expect((await store.readScene(pid, sceneId)).body).toBe(BODY);
  });

  it('?note= selects the words and focuses the post-it; Attach to… is there', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the tide is turning') }, 'Which tide?');
    width = 1000;
    openApp(`${bookHref(pid, sceneId)}?note=aaaaaaaaaaa1`);
    const { editor } = await findEditor();
    const article = await within(margin()).findByRole('article', { name: 'Note on “the tide is turning”' });
    await waitFor(() => expect(article).toHaveFocus());
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('the tide is turning');
    expect(within(article).getByRole('button', { name: /^Attach to…: / })).toBeVisible();
  });
});

describe('a screenplay’s notes elsewhere', () => {
  it('Procrastinote names a screenplay scene by its first scene heading', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId, anchor: anchorOn('the tide is turning') }, 'Which tide?');
    await noteOn('aaaaaaaaaaa2', { kind: 'scene', id: sceneId }, 'Too slow.');
    openApp(notesHref(pid));
    expect(await screen.findByRole('article', { name: 'Note on “the tide is turning” in 1 INT. DOCK - NIGHT' })).toBeVisible();
    expect(screen.getByRole('article', { name: 'Note on scene 1 INT. DOCK - NIGHT' })).toBeVisible();
  });

  it('a whole-scene note counts on the binder row and shows on the corkboard card', async () => {
    await noteOn('aaaaaaaaaaa1', { kind: 'scene', id: sceneId }, 'Too slow for an opening.');
    openApp(bookHref(pid, sceneId));
    await findEditor();
    const binder = within(screen.getByRole('navigation', { name: 'Binder' }));
    expect(await binder.findByRole('link', { name: 'INT. DOCK - NIGHT, 1 note' })).toBeVisible();
    cleanup();
    openApp(`#/p/${pid}/corkboard`);
    await waitFor(() => expect(screen.getByText('Too slow for an opening.')).toBeVisible());
  });

  it('a note on an old plot grid cell of a screenplay scene shows on the happening carried over from it', async () => {
    const line = (await store.addPlotLine(pid, 'Debt')).id;
    await store.setCell(pid, sceneId, line, 'Owes Kell.');
    await noteOn('aaaaaaaaaaa1', { kind: 'cell', scene: sceneId, line }, 'Pay it back?');
    openApp(`#/p/${pid}/plot`);
    const happening = await screen.findByRole('article', { name: 'Owes Kell.' });
    await waitFor(() => expect(within(happening).getByText(', 1 note')).toBeInTheDocument());
    expect(within(happening).getByRole('link', { name: /INT\. DOCK - NIGHT/ })).toBeVisible();
  });
});
