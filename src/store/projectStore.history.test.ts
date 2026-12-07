// The history database beside the book (step 8, preflight F1, constraint 5): its own browser
// database, deleted with the book, never in the book's files, its sync snapshot or its zip, and
// never a reason for the main database to change version.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { ProjectStore } from './projectStore';
import { exportZip } from '../io/zip';
import { HistoryDb } from '../history/historyDb';
import { scenePath } from '../project/paths';

let n = 0;
async function fresh(): Promise<{ store: ProjectStore; name: string }> {
  const name = `store-history-${Date.now()}-${n++}`;
  const store = new ProjectStore(name);
  await store.open();
  return { store, name };
}

async function bookWithVersion(store: ProjectStore, words: string) {
  const m = await store.createProject('The Salt Road', 'novel');
  const s = await store.createScene(m.id, null, 'Low water');
  await store.writeScene(m.id, s, 'The river dropped.');
  const path = scenePath('novel', s.id);
  const v = await store.history.keep(m.id, path, `---\ntitle: Low water\n---\n${words}`, 'writing', 'Low water');
  await store.history.db.trashed.put({ projectId: m.id, path: 'trash/abcdefabcdef.md', at: new Date().toISOString(), parentId: null, afterId: null });
  await store.history.db.batches.put({ id: `batch-${m.id}`, projectId: m.id, at: new Date().toISOString(), find: 'a', replace: 'b', matchCase: false, wholeWords: false, items: [] });
  return { id: m.id, sceneId: s.id, path, version: v! };
}

afterEach(() => vi.restoreAllMocks());

describe('the history database of a store', () => {
  it('is <main name>-history, and the main database stays at version 3', async () => {
    const { store, name } = await fresh();
    expect(store.history.db).toBeInstanceOf(HistoryDb);
    expect(store.history.db.name).toBe(`${name}-history`);
    await bookWithVersion(store, 'words');
    expect(store.db.verno).toBe(3);
    expect(new ProjectStore().history.db.name).toBe('inkcomplete-history');
  });

  it('deleteProject deletes the book’s history, where its trash came from and its replaces, and no other book’s', async () => {
    const { store } = await fresh();
    const keep = await bookWithVersion(store, 'kept words');
    const gone = await bookWithVersion(store, 'gone words');
    await store.deleteProject(gone.id);
    expect((await store.history.historySize(gone.id)).versions).toBe(0);
    expect(await store.history.db.trashed.where('projectId').equals(gone.id).count()).toBe(0);
    expect(await store.history.db.batches.where('projectId').equals(gone.id).count()).toBe(0);
    expect(await store.history.listVersions(keep.id, keep.sceneId)).toEqual([keep.version]);
    expect(await store.history.db.trashed.where('projectId').equals(keep.id).count()).toBe(1);
    expect(await store.history.db.batches.where('projectId').equals(keep.id).count()).toBe(1);
  });

  it('deleteProject deletes the book all the same when the history database is out of reach', async () => {
    const { store } = await fresh();
    const { id } = await bookWithVersion(store, 'words');
    const broken = new Proxy(
      {},
      {
        get() {
          throw new Error('The history database cannot be opened');
        },
      },
    );
    Object.defineProperty(store.history, 'db', { value: broken });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(store.deleteProject(id)).resolves.toBeUndefined();
    expect(await store.listProjects()).toEqual([]);
    expect(await store.listFiles(id)).toEqual([]);
    expect(error).toHaveBeenCalled();
  });

  it('a kept text is not in the book’s files, its sync snapshot or its zip', async () => {
    const { store } = await fresh();
    const secret = 'a sentence only history holds';
    const { id } = await bookWithVersion(store, secret);
    expect((await store.history.readVersion((await bookVersions(store, id))[0]!.id))!.text).toContain(secret);
    expect(JSON.stringify(await store.listFiles(id))).not.toContain(secret);
    expect(JSON.stringify(await store.syncSnapshot(id))).not.toContain(secret);
    const zip = unzipSync(await exportZip(store, id));
    for (const [path, bytes] of Object.entries(zip)) {
      expect(path).not.toMatch(/history/);
      expect(strFromU8(bytes)).not.toContain(secret);
    }
  });
});

async function bookVersions(store: ProjectStore, id: string) {
  return store.history.db.versions.where('projectId').equals(id).toArray();
}
