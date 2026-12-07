import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addScene, freshStore } from './testing';
import { loadBookScenes } from './bookScenes';
import { scheduleSave, resetAutosave } from './autosave';
import { buildManuscript, plainText } from '../export/manuscript';
import { buildDocx } from '../export/docx';
import { NotFoundError, type ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
beforeEach(async () => {
  resetAutosave();
  store = await freshStore();
});

/** Every row of every table of the book database, as text. */
async function dump(s: ProjectStore): Promise<string> {
  const out: Record<string, unknown> = {};
  for (const table of s.db.tables) out[table.name] = await table.toArray();
  return JSON.stringify(out, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v));
}

async function novelWithEverything() {
  const pid = (await store.createProject('The Salt Road', 'novel')).id;
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  const a = await addScene(store, pid, ch, 'Dawn', 'The river *dropped*.');
  const b = await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
  const note = await store.createScene(pid, ch, 'Research', 'note');
  await store.writeScene(pid, note, 'A note page.');
  const gone = await addScene(store, pid, null, 'Cut', 'In the trash.');
  await store.trash(pid, gone);
  await store.addNoteEvent(pid, {
    id: 'postit000001',
    kind: 'note',
    note: 'postit000001',
    target: { kind: 'scene', id: a },
    on: 'Dawn',
    text: 'A post-it note.',
    source: 'writer',
    at: '2026-12-07T10:00:00.000Z',
  } as never);
  return { pid, a, b };
}

describe('loadBookScenes', () => {
  it('reads the scenes in binder order; note pages, trashed scenes and notes are not read', async () => {
    const { pid } = await novelWithEverything();
    const loaded = await loadBookScenes(pid);
    expect(loaded.scenes.map((s) => s.body)).toEqual(['The river *dropped*.', 'Nobody spoke.']);
    expect(loaded.scenes.map((s) => s.meta.title)).toEqual(['Dawn', 'Ford']);
    const text = JSON.stringify(buildManuscript(loaded, { sceneTitles: true }));
    for (const absent of ['A note page.', 'In the trash.', 'A post-it note.']) expect(text).not.toContain(absent);
  });

  it('includes text typed but not yet saved', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = await addScene(store, pid, null, 'Dawn', 'First.');
    const meta = (await store.readScene(pid, id)).meta;
    scheduleSave({ projectId: pid, meta, body: 'First. Typed just now.' });
    const loaded = await loadBookScenes(pid);
    expect(plainText(buildManuscript(loaded, { sceneTitles: false }))).toEqual(['First. Typed just now.']);
  });

  it('the waiting save fails: the typed text is still exported (review M14)', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = await addScene(store, pid, null, 'Dawn', 'First.');
    const meta = (await store.readScene(pid, id)).meta;
    vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('IndexedDB full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    scheduleSave({ projectId: pid, meta, body: 'First. Typed just now.' });
    const loaded = await loadBookScenes(pid);
    expect(plainText(buildManuscript(loaded, { sceneTitles: false }))).toEqual(['First. Typed just now.']);
    vi.restoreAllMocks();
  });

  it('a scene that cannot be read stops the export; one deleted meanwhile is left out', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    await addScene(store, pid, null, 'a', 'A.');
    const b = await addScene(store, pid, null, 'b', 'B.');
    const read = store.readScene.bind(store);
    const spy = vi.spyOn(store, 'readScene').mockImplementation((p, id) => (id === b ? Promise.reject(new Error('IndexedDB broke')) : read(p, id)));
    await expect(loadBookScenes(pid)).rejects.toThrow('IndexedDB broke');
    spy.mockImplementation((p, id) => (id === b ? Promise.reject(new NotFoundError('gone')) : read(p, id)));
    expect((await loadBookScenes(pid)).scenes.map((s) => s.body)).toEqual(['A.']);
  });

  it('an export changes nothing: every stored row is byte-identical afterwards, and no sync is asked for', async () => {
    const { pid } = await novelWithEverything();
    await store.syncSnapshot(pid);
    const before = await dump(store);
    const loaded = await loadBookScenes(pid);
    buildDocx(buildManuscript(loaded, { sceneTitles: true, author: 'A. Writer' }), { paper: 'a4', title: loaded.manifest.title, author: 'A. Writer' });
    buildDocx(buildManuscript(loaded, { sceneTitles: false, chapterId: loaded.manifest.binder[0]!.id }), { paper: 'letter', title: 'x' });
    expect(await dump(store)).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });
});
