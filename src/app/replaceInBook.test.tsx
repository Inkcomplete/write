// Find and replace in the open book (step 8, T5; preflight F16, F44): what is unsaved is written
// first, another tab's book is not touched, and the open scene shows the replaced text afresh.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { addScene, findEditor, freshStore, memoryLocks, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { setBookLocks } from './bookLock';
import { bookHref } from './router';
import { findInOpenBook, replaceInOpenBook, undoReplaceInOpenBook } from './replaceInBook';
import { replaceAllOf } from '../search/book';
import type { Query } from '../search/text';
import type { ProjectStore } from '../store/projectStore';
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { parseStats, statsPath } from '../goals/stats';

let store: ProjectStore;
let pid: string;
let sceneId: string;
let otherId: string;
const q = (text: string): Query => ({ text, matchCase: false, wholeWords: false });
const SCOPE = { notePages: false, bible: false };

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  otherId = await addScene(store, pid, null, 'Low water', 'Mara waited.');
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  setBookLocks(undefined);
  vi.restoreAllMocks();
});

const body = async (id = sceneId) => (await store.readScene(pid, id)).body;

describe('find and replace in the open book', () => {
  it('finds in what the writer just typed, replaces, and shows the open scene afresh with an empty undo list (F16)', async () => {
    openApp(bookHref(pid, sceneId));
    const first = await findEditor();
    typeAtEnd(first.editor, ' Mara ran.'); // not saved yet
    const found = await findInOpenBook(pid, q('mara'), SCOPE);
    expect(found.matches).toBe(2);
    let outcome!: Awaited<ReturnType<typeof replaceInOpenBook>>;
    await act(async () => {
      outcome = await replaceInOpenBook(pid, q('mara'), 'Nell', replaceAllOf(found));
    });
    expect(outcome).toMatchObject({ status: 'done', result: { scenes: 2, matches: 2 }, typed: [] });
    expect(await body()).toBe('The tide rose. Nell ran.');
    expect(await body(otherId)).toBe('Nell waited.');
    const { box, editor } = await findEditor();
    await waitFor(() => expect(editor.getText()).toBe('The tide rose. Nell ran.'));
    expect(editor).not.toBe(first.editor);
    for (let i = 0; i < 3; i++) fireEvent.keyDown(box, { key: 'z', ctrlKey: true });
    expect(editor.getText()).toBe('The tide rose. Nell ran.');

    let undone!: Awaited<ReturnType<typeof undoReplaceInOpenBook>>;
    await act(async () => {
      undone = await undoReplaceInOpenBook(pid, outcome.status === 'done' ? outcome.result.batchId! : '');
    });
    expect(undone).toMatchObject({ status: 'done', result: { restored: 2 } });
    expect(await body()).toBe('The tide rose. Mara ran.');
    await waitFor(async () => expect((await findEditor()).editor.getText()).toBe('The tide rose. Mara ran.'));
  });

  it('a scene typed in after the find is left alone as changed meanwhile', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    const found = await findInOpenBook(pid, q('tide'), SCOPE);
    typeAtEnd(editor, ' Again.');
    let outcome!: Awaited<ReturnType<typeof replaceInOpenBook>>;
    await act(async () => {
      outcome = await replaceInOpenBook(pid, q('tide'), 'sea', replaceAllOf(found));
    });
    expect(outcome).toMatchObject({ status: 'done', result: { scenes: 0, skippedChanged: 1, batchId: null } });
    expect(await body()).toBe('The tide rose. Again.');
  });

  it('is refused while another tab holds the book; nothing is written', async () => {
    const found = await findInOpenBook(pid, q('mara'), SCOPE);
    const locks = memoryLocks();
    setBookLocks(locks);
    locks.held.add(`inkcomplete:book:${pid}`);
    expect(await replaceInOpenBook(pid, q('mara'), 'Nell', replaceAllOf(found))).toEqual({ status: 'another-tab' });
    expect(await body(otherId)).toBe('Mara waited.');
    expect(await undoReplaceInOpenBook(pid, 'x')).toEqual({ status: 'another-tab' });
  });

  it('is refused in a screenplay', async () => {
    const sp = (await store.createProject('Script', 'screenplay')).id;
    expect(await replaceInOpenBook(sp, q('x'), 'y', [])).toEqual({ status: 'screenplay' });
    await expect(findInOpenBook(sp, q('x'), SCOPE)).rejects.toThrow();
  });
});

describe('find and replace is not counted (step 10, F4)', () => {
  it('words a replace adds, in the open scene and elsewhere, are not counted; the typing before it is', async () => {
    openApp(bookHref(pid, sceneId));
    const first = await findEditor();
    typeAtEnd(first.editor, ' Mara ran.'); // two words typed, not saved yet
    const found = await findInOpenBook(pid, q('mara'), SCOPE);
    await act(async () => {
      await replaceInOpenBook(pid, q('mara'), 'Nell the brave and tall', replaceAllOf(found));
    });
    const { editor } = await findEditor();
    await waitFor(() => expect(editor.getText()).toBe('The tide rose. Nell the brave and tall ran.'));
    typeAtEnd(editor, ' Fast.'); // counted from the replaced text's own words
    await act(() => flushPendingSave());
    await countsSettled();
    const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
    expect(parseStats(row!.text).days).toEqual({ [localDay(new Date())]: { added: 3, removed: 0 } });
    expect(await body(otherId)).toBe('Nell the brave and tall waited.');
  });
});
