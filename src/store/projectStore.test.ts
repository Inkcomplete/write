import { describe, it, expect, vi, afterEach } from 'vitest';
import Dexie from 'dexie';
import { ProjectStore, StorageUnavailableError, NotFoundError, PlotLineNotFoundError, SceneNotFoundError, CellTooLongError, NoteExistsError } from './projectStore';
import { createManifest, labelsOf, MAX_CELL_LENGTH, serializeManifest } from '../project/manifest';
import type { BinderNode } from '../project/types';
import { parseSceneFile, readFrontMatter, serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile, serializeBibleFile } from '../project/bibleFile';
import { moveNode, sceneIds } from '../project/binder';
import { notePath } from '../project/paths';
import { serializeNoteFile } from '../notes/noteFile';
import type { NoteEvent } from '../notes/types';

/** Settles a conflict as the writer would, after being shown its current versions. */
async function resolve(store: ProjectStore, projectId: string, path: string, choice: 'local' | 'remote' | 'both') {
  const c = (await store.listConflicts(projectId)).find((x) => x.path === path)!;
  return store.resolveConflict(projectId, path, choice, { localText: c.localText, remoteRev: c.remoteRev });
}


let n = 0;
async function fresh(): Promise<{ store: ProjectStore; name: string }> {
  const name = `test-${Date.now()}-${n++}`;
  const store = new ProjectStore(name);
  await store.open();
  return { store, name };
}

afterEach(() => vi.restoreAllMocks());

describe('ProjectStore', () => {
  it('persists across instances', async () => {
    const { store: a, name } = await fresh();
    const m = await a.createProject('The Salt Road', 'novel');
    const s = await a.createScene(m.id, null, 'Low water');
    await a.writeScene(m.id, s, 'The river dropped.');
    const b = new ProjectStore(name);
    await b.open();
    expect((await b.readScene(m.id, s.id)).body).toBe('The river dropped.');
    expect(await b.sceneIndex(m.id)).toEqual([expect.objectContaining({ id: s.id, title: 'Low water', words: 3 })]);
  });

  it('writes mark files dirty and bump localRev', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const s = await store.createScene(m.id, null, 'One');
    await store.writeScene(m.id, s, 'text');
    const row = await store.db.files.get([m.id, `manuscript/${s.id}.md`]);
    expect(row).toMatchObject({ dirty: true, localRev: 2, remoteRev: null });
  });

  it('writeScene stamps meta.updated with the current time', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const s = await store.createScene(m.id, null, 'One');
    const before = Date.now();
    await store.writeScene(m.id, { ...s, updated: '2000-01-01T00:00:00.000Z' }, 'x');
    const { meta } = await store.readScene(m.id, s.id);
    const t = Date.parse(meta.updated);
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
    expect((await store.listProjects())[0]!.updated).toBe(meta.updated);
  });

  it('createScene and createFolder append to the end of the parent', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const a = await store.createScene(m.id, null, 'A');
    const ch = await store.createFolder(m.id, null, 'Ch', 'chapter');
    const b = await store.createScene(m.id, ch, 'B');
    const c = await store.createScene(m.id, ch, 'C');
    const loaded = await store.loadManifest(m.id);
    expect(loaded.binder.map((x) => x.id)).toEqual([a.id, ch]);
    const folder = loaded.binder[1]!;
    expect(folder.type === 'folder' && folder.children.map((x) => x.id)).toEqual([b.id, c.id]);
    expect(folder).toMatchObject({ level: 'chapter', title: 'Ch' });
  });

  it('trashing a folder trashes every scene inside it', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const ch = await store.createFolder(m.id, null, 'Ch', 'chapter');
    const s1 = await store.createScene(m.id, ch, 'S1');
    const s2 = await store.createScene(m.id, ch, 'S2');
    await store.writeScene(m.id, s1, 'keep me');
    await store.trash(m.id, ch);
    expect((await store.loadManifest(m.id)).binder).toEqual([]);
    const paths = (await store.listFiles(m.id)).map((f) => f.path).sort();
    expect(paths).toEqual(['project.json', `trash/${s1.id}.md`, `trash/${s2.id}.md`].sort());
    const trashed = (await store.listFiles(m.id)).find((f) => f.path === `trash/${s1.id}.md`)!;
    expect(trashed.text).toContain('keep me');
    expect(await store.sceneIndex(m.id)).toEqual([]);
  });

  it('trashing a single scene moves it and unknown ids are a no-op', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const s = await store.createScene(m.id, null, 'S');
    await store.trash(m.id, 'nope');
    expect((await store.loadManifest(m.id)).binder).toHaveLength(1);
    await store.trash(m.id, s.id);
    expect((await store.loadManifest(m.id)).binder).toEqual([]);
    await expect(store.readScene(m.id, s.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await store.listFiles(m.id)).map((f) => f.path)).toContain(`trash/${s.id}.md`);
  });

  it('deleteProject removes its files and index', async () => {
    const { store } = await fresh();
    const keep = await store.createProject('Keep', 'novel');
    const keepScene = await store.createScene(keep.id, null, 'K');
    const m = await store.createProject('Gone', 'novel');
    await store.createScene(m.id, null, 'S');
    await store.deleteProject(m.id);
    expect(await store.listFiles(m.id)).toEqual([]);
    expect(await store.sceneIndex(m.id)).toEqual([]);
    expect((await store.listProjects()).map((p) => p.id)).toEqual([keep.id]);
    expect(await store.sceneIndex(keep.id)).toHaveLength(1);
    expect((await store.readScene(keep.id, keepScene.id)).meta.title).toBe('K');
    await expect(store.loadManifest(m.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('saveManifest for an unknown project id creates its project row', async () => {
    const { store } = await fresh();
    const m = await store.createProject('Orig', 'novel');
    await store.saveManifest('imported1234', { ...m, id: 'imported1234', title: 'Imported' });
    const list = await store.listProjects();
    expect(list.find((p) => p.id === 'imported1234')).toMatchObject({ title: 'Imported', kind: 'novel' });
    expect((await store.loadManifest('imported1234')).title).toBe('Imported');
  });

  it('writeRawFile refreshes the scene index for manuscript paths only', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    await store.writeRawFile(m.id, 'manuscript/abc123abc123.md', '---\nid: abc123abc123\ntitle: Imp\n---\nthree little words');
    await store.writeRawFile(m.id, 'bible/zzz.md', 'not a scene');
    expect(await store.sceneIndex(m.id)).toEqual([expect.objectContaining({ id: 'abc123abc123', title: 'Imp', words: 3 })]);
  });

  it('listProjects returns newest first', async () => {
    const { store } = await fresh();
    const a = await store.createProject('A', 'novel');
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.createProject('B', 'screenplay');
    expect((await store.listProjects()).map((p) => p.id)).toEqual([b.id, a.id]);
    await new Promise((r) => setTimeout(r, 5));
    await store.saveManifest(a.id, { ...a, title: 'A2' });
    expect((await store.listProjects()).map((p) => p.id)).toEqual([a.id, b.id]);
  });

  it('loadManifest and readScene throw NotFoundError for missing items', async () => {
    const { store } = await fresh();
    await expect(store.loadManifest('nothere')).rejects.toBeInstanceOf(NotFoundError);
    const m = await store.createProject('P', 'novel');
    await expect(store.readScene(m.id, 'nothere')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('writeScene after trash rejects and leaves no ghost scene', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const s = await store.createScene(m.id, null, 'S');
    await store.trash(m.id, s.id);
    await expect(store.writeScene(m.id, s, 'late save')).rejects.toBeInstanceOf(NotFoundError);
    expect((await store.listFiles(m.id)).filter((f) => f.path.startsWith('manuscript/'))).toEqual([]);
    expect(await store.sceneIndex(m.id)).toEqual([]);
  });

  it('writeScene after deleteProject rejects and leaves nothing behind', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const s = await store.createScene(m.id, null, 'S');
    await store.deleteProject(m.id);
    await expect(store.writeScene(m.id, s, 'late save')).rejects.toBeInstanceOf(NotFoundError);
    expect(await store.listFiles(m.id)).toEqual([]);
    expect(await store.sceneIndex(m.id)).toEqual([]);
    expect(await store.listProjects()).toEqual([]);
  });

  it('createScene with an unknown parent rolls back completely', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    await expect(store.createScene(m.id, 'nofolder1234', 'S')).rejects.toBeInstanceOf(NotFoundError);
    expect((await store.listFiles(m.id)).map((f) => f.path)).toEqual(['project.json']);
    expect(await store.sceneIndex(m.id)).toEqual([]);
    expect((await store.loadManifest(m.id)).binder).toEqual([]);
  });

  it('updateBinder changes the stored binder, and writes nothing when the change returns the same tree', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const a = await store.createFolder(m.id, null, 'A');
    const b = await store.createFolder(m.id, null, 'B');
    await store.updateBinder(m.id, (binder) => [...binder].reverse());
    expect((await store.loadManifest(m.id)).binder.map((n) => n.id)).toEqual([b, a]);
    const rev = (await store.db.files.get([m.id, 'project.json']))!.localRev;
    await store.updateBinder(m.id, (binder) => binder);
    expect((await store.db.files.get([m.id, 'project.json']))!.localRev).toBe(rev);
  });

  it('open rejects with StorageUnavailableError when IndexedDB fails', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('denied');
    });
    const store = new ProjectStore(`test-fail-${n++}`);
    await expect(store.open()).rejects.toBeInstanceOf(StorageUnavailableError);
  });
});

describe('ProjectStore sync support', () => {
  const scenePath = (id: string) => `manuscript/${id}.md`;
  const fileRow = (store: ProjectStore, projectId: string, path: string) => store.db.files.get([projectId, path]);

  async function bookWithScene(store: ProjectStore) {
    const m = await store.createProject('P', 'novel');
    const s = await store.createScene(m.id, null, 'One');
    return { m, s, path: scenePath(s.id) };
  }

  it('upgrades a version 1 database without losing files', async () => {
    const name = `test-v1-${Date.now()}-${n++}`;
    const m = createManifest('Old Book', 'novel');
    const sceneId = 'abcdefabcdef';
    const manifest = { ...m, binder: [{ id: sceneId, type: 'scene' as const }] };
    const meta = { id: sceneId, title: 'Old scene', synopsis: '', status: 'to-write' as const, pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
    const v1 = new Dexie(name);
    v1.version(1).stores({ projects: 'id, updated', files: '[projectId+path], projectId', sceneIndex: '[projectId+id], projectId' });
    await v1.open();
    await v1.table('projects').put({ id: m.id, title: 'Old Book', kind: 'novel', updated: '2026-01-01T00:00:00.000Z' });
    await v1.table('files').bulkPut([
      { projectId: m.id, path: 'project.json', text: serializeManifest(manifest), localRev: 3, remoteRev: null, dirty: true },
      { projectId: m.id, path: scenePath(sceneId), text: serializeSceneFile(meta, 'still here'), localRev: 2, remoteRev: null, dirty: true },
    ]);
    await v1.table('sceneIndex').put({ projectId: m.id, id: sceneId, title: 'Old scene', synopsis: '', status: 'to-write', pov: '', words: 2 });
    v1.close();

    const store = new ProjectStore(name);
    await store.open();
    expect(store.db.verno).toBe(3);
    expect((await store.listProjects()).map((p) => p.title)).toEqual(['Old Book']);
    expect((await store.loadManifest(m.id)).binder).toEqual(manifest.binder);
    expect((await store.readScene(m.id, sceneId)).body).toBe('still here');
    expect(await store.sceneIndex(m.id)).toHaveLength(1);
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({ localRev: 3, remoteRev: null, dirty: true, baseText: null });
    const snap = await store.syncSnapshot(m.id);
    expect(snap.files.map((f) => f.path).sort()).toEqual(['project.json', scenePath(sceneId)].sort());
    expect(snap.tombstones).toEqual([]);
    expect(await store.getBinding(m.id)).toBeNull();
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  it('stores, reads and clears a binding', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    expect(await store.getBinding(m.id)).toBeNull();
    await store.setBinding(m.id, 'gdrive', { folderId: 'f1' });
    expect(await store.getBinding(m.id)).toEqual({ provider: 'gdrive', ref: { folderId: 'f1' } });
    await store.setBinding(m.id, 'onedrive', { itemId: 'i2' });
    expect(await store.getBinding(m.id)).toEqual({ provider: 'onedrive', ref: { itemId: 'i2' } });
    await store.clearBinding(m.id);
    expect(await store.getBinding(m.id)).toBeNull();
  });

  it('syncSnapshot lists every file with its sync state', async () => {
    const { store } = await fresh();
    const { m, path } = await bookWithScene(store);
    const snap = await store.syncSnapshot(m.id);
    expect(snap.tombstones).toEqual([]);
    expect(snap.files.find((f) => f.path === path)).toEqual({
      path,
      text: expect.stringContaining('title: One'),
      localRev: 1,
      remoteRev: null,
      dirty: true,
      baseText: null,
      pushing: null,
      at: expect.any(Number),
    });
    expect(snap.files.map((f) => f.path).sort()).toEqual(['project.json', path].sort());
  });

  it('markPushed clears dirty only if no edit happened since', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    const t1 = (await fileRow(store, m.id, path))!.text;
    await store.markPushed(m.id, path, 1, 'r1', t1);
    expect(await fileRow(store, m.id, path)).toMatchObject({ localRev: 1, remoteRev: 'r1', dirty: false, baseText: null });
    await store.writeScene(m.id, s, 'two');
    const t2 = (await fileRow(store, m.id, path))!.text;
    await store.writeScene(m.id, s, 'three');
    await store.markPushed(m.id, path, 2, 'r2', t2);
    expect(await fileRow(store, m.id, path)).toMatchObject({ localRev: 3, remoteRev: 'r2', dirty: true });
    expect((await store.readScene(m.id, s.id)).body).toBe('three');
  });

  it('sceneSyncState changes when sync moves the scene file or records a conflict on it, not when the writer edits', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    const first = await store.sceneSyncState(m.id, s.id);
    await store.writeScene(m.id, s, 'two');
    expect(await store.sceneSyncState(m.id, s.id)).toBe(first);
    const row = (await fileRow(store, m.id, path))!;
    await store.markPushed(m.id, path, row.localRev, 'r1', row.text);
    const pushed = await store.sceneSyncState(m.id, s.id);
    expect(pushed).not.toBe(first);
    await store.recordConflict(m.id, path, 'theirs', 'r2');
    expect(await store.sceneSyncState(m.id, s.id)).not.toBe(pushed);
  });

  it('markPushed keeps the pushed text as baseText for project.json only', async () => {
    const { store } = await fresh();
    const { m } = await bookWithScene(store);
    const row = (await fileRow(store, m.id, 'project.json'))!;
    await store.markPushed(m.id, 'project.json', row.localRev, 'm1', row.text);
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({ remoteRev: 'm1', dirty: false, baseText: row.text });
    await store.saveManifest(m.id, { ...(await store.loadManifest(m.id)), title: 'P2' });
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({ dirty: true, baseText: row.text, remoteRev: 'm1' });
  });

  it('markPushed for a file trashed meanwhile leaves a tombstone for the pushed revision', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    const t1 = (await fileRow(store, m.id, path))!.text;
    await store.trash(m.id, s.id);
    await store.markPushed(m.id, path, 1, 'r1', t1);
    expect(await fileRow(store, m.id, path)).toBeUndefined();
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path, remoteRev: 'r1' }]);
  });

  it('applyPull refuses when the file changed locally since the snapshot', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeScene(m.id, s, 'mine');
    const before = (await fileRow(store, m.id, path))!;
    expect(before.localRev).toBe(2);
    const remote = serializeSceneFile({ ...s, title: 'Theirs' }, 'theirs');
    expect(await store.applyPull(m.id, path, remote, 'r9', 1)).toBe(false);
    expect(await fileRow(store, m.id, path)).toEqual(before);
    expect(await store.applyPull(m.id, path, remote, 'r9', null)).toBe(false);
    expect(await fileRow(store, m.id, path)).toEqual(before);
  });

  it('applyPull writes text, sets remoteRev, leaves dirty false and refreshes sceneIndex', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.markPushed(m.id, path, 1, 'r1', (await fileRow(store, m.id, path))!.text);
    const remote = serializeSceneFile({ ...s, title: 'Renamed' }, 'four words from afar');
    expect(await store.applyPull(m.id, path, remote, 'r2', 1)).toBe(true);
    expect(await fileRow(store, m.id, path)).toMatchObject({ text: remote, localRev: 2, remoteRev: 'r2', dirty: false, baseText: null });
    expect(await store.sceneIndex(m.id)).toEqual([expect.objectContaining({ id: s.id, title: 'Renamed', words: 4 })]);
  });

  it('applyPull of project.json keeps the project row and baseText in step', async () => {
    const { store } = await fresh();
    const { m } = await bookWithScene(store);
    const row = (await fileRow(store, m.id, 'project.json'))!;
    await store.markPushed(m.id, 'project.json', row.localRev, 'm1', row.text);
    const before = (await store.listProjects())[0]!;
    await new Promise((r) => setTimeout(r, 5));
    const remote = serializeManifest({ ...(await store.loadManifest(m.id)), title: 'Pulled Title', kind: 'screenplay' });
    expect(await store.applyPull(m.id, 'project.json', remote, 'm2', row.localRev)).toBe(true);
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({ text: remote, remoteRev: 'm2', dirty: false, baseText: remote });
    const after = (await store.listProjects())[0]!;
    expect(after).toMatchObject({ id: m.id, title: 'Pulled Title', kind: 'screenplay' });
    expect(after.updated > before.updated).toBe(true);
  });

  it('applyPull with expectedLocalRev null creates a file that does not exist yet', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const id = 'newscene1234';
    const path = scenePath(id);
    const remote = serializeSceneFile({ id, title: 'From afar', synopsis: '', status: 'outline', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] }, 'two words');
    expect(await store.applyPull(m.id, path, remote, 'r1', null)).toBe(true);
    expect(await fileRow(store, m.id, path)).toMatchObject({ text: remote, localRev: 1, remoteRev: 'r1', dirty: false, baseText: null });
    expect(await store.sceneIndex(m.id)).toEqual([expect.objectContaining({ id, title: 'From afar', status: 'outline', words: 2 })]);
    expect(await store.applyPull(m.id, path, remote, 'r1', null)).toBe(false);
  });

  it('trash leaves a tombstone only for files that were ever pushed', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const ch = await store.createFolder(m.id, null, 'Ch', 'chapter');
    const pushed = await store.createScene(m.id, ch, 'Pushed');
    const local = await store.createScene(m.id, ch, 'Local only');
    const row = (await fileRow(store, m.id, scenePath(pushed.id)))!;
    await store.markPushed(m.id, scenePath(pushed.id), row.localRev, 'rp', row.text);
    await store.writeScene(m.id, pushed, 'edited after push');
    await store.trash(m.id, ch);
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path: scenePath(pushed.id), remoteRev: 'rp' }]);
    expect((await store.syncSnapshot(m.id)).files.map((f) => f.path)).not.toContain(scenePath(local.id));
    await store.clearTombstone(m.id, scenePath(pushed.id));
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([]);
  });

  it('applyRemoteDelete removes a clean file and refuses a dirty one', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const clean = await store.createScene(m.id, null, 'Clean');
    const dirty = await store.createScene(m.id, null, 'Dirty');
    for (const s of [clean, dirty]) {
      const row = (await fileRow(store, m.id, scenePath(s.id)))!;
      await store.markPushed(m.id, scenePath(s.id), row.localRev, 'r', row.text);
    }
    await store.writeScene(m.id, dirty, 'unpushed words');
    expect(await store.applyRemoteDelete(m.id, scenePath(dirty.id), 2)).toBe(false);
    expect(await store.applyRemoteDelete(m.id, scenePath(clean.id), 7)).toBe(false);
    expect(await fileRow(store, m.id, scenePath(clean.id))).toBeDefined();
    expect(await store.applyRemoteDelete(m.id, scenePath(clean.id), 1)).toBe(true);
    expect(await fileRow(store, m.id, scenePath(clean.id))).toBeUndefined();
    expect((await store.readScene(m.id, dirty.id)).body).toBe('unpushed words');
    expect((await store.sceneIndex(m.id)).map((e) => e.id)).toEqual([dirty.id]);
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([]);
  });

  it('records conflicts and lists them with the live local text', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.recordConflict(m.id, path, 'remote words', 'r5');
    await store.writeScene(m.id, s, 'local words');
    const list = await store.listConflicts(m.id);
    expect(list).toEqual([{ path, localText: (await fileRow(store, m.id, path))!.text, remoteText: 'remote words', remoteRev: 'r5', detectedAt: expect.any(String) }]);
    expect(list[0]!.localText).toContain('local words');
    expect(Number.isNaN(Date.parse(list[0]!.detectedAt))).toBe(false);
  });

  it('resolveConflict local: keeps local text, adopts remoteRev, stays dirty', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeScene(m.id, s, 'local words');
    const before = (await fileRow(store, m.id, path))!;
    await store.recordConflict(m.id, path, serializeSceneFile(s, 'remote words'), 'r5');
    await resolve(store, m.id, path, 'local');
    expect(await fileRow(store, m.id, path)).toMatchObject({ text: before.text, remoteRev: 'r5', dirty: true });
    expect((await fileRow(store, m.id, path))!.localRev).toBeGreaterThan(before.localRev);
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  it('resolveConflict remote: replaces text, not dirty', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeScene(m.id, s, 'local words');
    const remote = serializeSceneFile({ ...s, title: 'Remote title' }, 'remote words here');
    await store.recordConflict(m.id, path, remote, 'r5');
    await resolve(store, m.id, path, 'remote');
    expect(await fileRow(store, m.id, path)).toMatchObject({ text: remote, remoteRev: 'r5', dirty: false });
    expect(await store.sceneIndex(m.id)).toEqual([expect.objectContaining({ id: s.id, title: 'Remote title', words: 3 })]);
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  it('resolveConflict both: adds a new scene "<title> (other device)" after the original holding the remote text', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const ch = await store.createFolder(m.id, null, 'Ch', 'chapter');
    const a = await store.createScene(m.id, ch, 'A');
    const b = await store.createScene(m.id, ch, 'B');
    const path = scenePath(a.id);
    await store.writeScene(m.id, a, 'local words');
    await store.recordConflict(m.id, path, serializeSceneFile({ ...a, title: 'A remote' }, 'remote words'), 'r5');
    await resolve(store, m.id, path, 'both');

    const folder = (await store.loadManifest(m.id)).binder[0]!;
    if (folder.type !== 'folder') throw new Error('expected folder');
    const ids = folder.children.map((x) => x.id);
    expect(ids).toHaveLength(3);
    expect([ids[0], ids[2]]).toEqual([a.id, b.id]);
    const copyId = ids[1]!;
    const copy = await store.readScene(m.id, copyId);
    expect(copy.meta).toMatchObject({ id: copyId, title: 'A remote (other device)' });
    expect(copy.body).toBe('remote words');
    expect(await fileRow(store, m.id, scenePath(copyId))).toMatchObject({ dirty: true, remoteRev: null });
    expect((await store.readScene(m.id, a.id)).body).toBe('local words');
    expect(await fileRow(store, m.id, path)).toMatchObject({ remoteRev: 'r5', dirty: true });
    expect((await store.sceneIndex(m.id)).map((e) => e.title).sort()).toEqual(['A', 'A remote (other device)', 'B']);
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  it('resolveConflict both on a non-manuscript path behaves as local', async () => {
    const { store } = await fresh();
    const { m } = await bookWithScene(store);
    const before = (await fileRow(store, m.id, 'project.json'))!;
    const binder = (await store.loadManifest(m.id)).binder;
    await store.recordConflict(m.id, 'project.json', serializeManifest({ ...(await store.loadManifest(m.id)), title: 'Other' }), 'm5');
    await resolve(store, m.id, 'project.json', 'both');
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({ text: before.text, remoteRev: 'm5', dirty: true });
    expect((await store.loadManifest(m.id)).binder).toEqual(binder);
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  it('resolveConflict changes nothing and says so when the local text is not what the writer was shown', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeScene(m.id, s, 'shown words');
    await store.recordConflict(m.id, path, serializeSceneFile(s, 'remote words'), 'r5');
    const shown = (await store.listConflicts(m.id))[0]!;
    await store.writeScene(m.id, s, 'typed afterwards');
    const result = await store.resolveConflict(m.id, path, 'remote', { localText: shown.localText, remoteRev: 'r5' });
    expect(result).toBe('changed');
    expect((await store.readScene(m.id, s.id)).body).toBe('typed afterwards');
    expect(await store.listConflicts(m.id)).toHaveLength(1);
  });

  it('resolveConflict changes nothing when the record now holds another remote revision', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeScene(m.id, s, 'local words');
    await store.recordConflict(m.id, path, serializeSceneFile(s, 'first'), 'r5');
    const shown = (await store.listConflicts(m.id))[0]!;
    await store.recordConflict(m.id, path, serializeSceneFile(s, 'newer remote'), 'r6');
    expect(await store.resolveConflict(m.id, path, 'local', { localText: shown.localText, remoteRev: 'r5' })).toBe('changed');
    expect((await store.listConflicts(m.id))[0]).toMatchObject({ remoteRev: 'r6', remoteText: serializeSceneFile(s, 'newer remote') });
  });

  it('resolveConflict reports "changed" for a conflict that no longer exists', async () => {
    const { store } = await fresh();
    const { m, path } = await bookWithScene(store);
    expect(await store.resolveConflict(m.id, path, 'local', { localText: '', remoteRev: 'x' })).toBe('changed');
  });

  for (const choice of ['local', 'remote'] as const) {
    it(`resolveConflict ${choice} on a scene keeps the replaced text as a trash entry`, async () => {
      const { store } = await fresh();
      const { m, s, path } = await bookWithScene(store);
      await store.writeScene(m.id, s, 'local words');
      await store.recordConflict(m.id, path, serializeSceneFile(s, 'remote words'), 'r5');
      await resolve(store, m.id, path, choice);
      const copies = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
      expect(copies).toHaveLength(1);
      expect(parseSceneFile(copies[0]!.text)).toMatchObject({
        meta: { title: choice === 'remote' ? 'One (this device)' : 'One (other device)' },
        body: choice === 'remote' ? 'local words' : 'remote words',
      });
    });
  }

  it('resolveConflict keeps no trash entry when the replaced text equals the kept text or is already in the trash', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeScene(m.id, s, 'same words');
    const same = (await fileRow(store, m.id, path))!.text;
    await store.recordConflict(m.id, path, same, 'r5');
    await resolve(store, m.id, path, 'remote');
    expect((await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'))).toEqual([]);
    await store.writeRawFile(m.id, `trash/aaaaaaaaaaaa.md`, serializeSceneFile(s, 'other words'));
    await store.recordConflict(m.id, path, serializeSceneFile(s, 'other words'), 'r6');
    await resolve(store, m.id, path, 'local');
    expect((await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'))).toHaveLength(1);
  });

  for (const choice of ['local', 'remote', 'both'] as const) {
    it(`resolveConflict ${choice} on a trash copy keeps the other text as another trash copy`, async () => {
      const { store } = await fresh();
      const { m, s } = await bookWithScene(store);
      const path = `trash/${s.id}.md`;
      const local = serializeSceneFile({ ...s, title: 'One' }, 'local words');
      const remote = serializeSceneFile({ ...s, title: 'One' }, 'remote words');
      await store.writeRawFile(m.id, path, local);
      await store.recordConflict(m.id, path, remote, 'r7');
      await resolve(store, m.id, path, choice);
      const kept = choice === 'remote' ? remote : local;
      const other = choice === 'remote' ? 'local words' : 'remote words';
      expect(await fileRow(store, m.id, path)).toMatchObject({ text: kept });
      const copies = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/') && f.path !== path);
      expect(copies).toHaveLength(1);
      expect(copies[0]!.text).toContain(other);
      expect(copies[0]!.text).toContain(choice === 'remote' ? 'One (this device)' : 'One (other device)');
      expect(await fileRow(store, m.id, copies[0]!.path)).toMatchObject({ dirty: true });
      expect((await store.loadManifest(m.id)).binder).toEqual([{ id: s.id, type: 'scene' }]);
      expect(await store.listConflicts(m.id)).toEqual([]);
    });
  }

  it('trash keeps a differing trash copy already at the path as another trash entry', async () => {
    const { store } = await fresh();
    const { m, s } = await bookWithScene(store);
    const older = serializeSceneFile({ ...s, title: 'One' }, 'older trashed words');
    await store.writeRawFile(m.id, `trash/${s.id}.md`, older);
    await store.trash(m.id, s.id);
    const trash = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash).toHaveLength(2);
    expect((await fileRow(store, m.id, `trash/${s.id}.md`))!.text).not.toContain('older trashed words');
    const extra = trash.find((f) => f.path !== `trash/${s.id}.md`)!;
    expect(extra.text).toContain('older trashed words');
    expect(extra.text).toContain('title: One (earlier copy)');
  });

  it('trash adds no extra entry when the trash copy at the path has the same text', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    await store.writeRawFile(m.id, `trash/${s.id}.md`, (await fileRow(store, m.id, path))!.text);
    await store.trash(m.id, s.id);
    expect((await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'))).toHaveLength(1);
  });

  it('keepTrashCopy adds text as a trash entry unless a trash file already holds it', async () => {
    const { store } = await fresh();
    const { m, s } = await bookWithScene(store);
    const text = serializeSceneFile({ ...s, title: 'One' }, 'keep me');
    await store.keepTrashCopy(m.id, text);
    await store.keepTrashCopy(m.id, text);
    const trash = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash).toHaveLength(1);
    expect(trash[0]!.text).toContain('keep me');
    expect(trash[0]!.text).toContain('title: One (this device)');
  });

  it('keepTrashCopy keeps a Drive duplicate in the trash, even with the scene’s current words, once', async () => {
    const { store } = await fresh();
    const { m, s } = await bookWithScene(store);
    await store.writeScene(m.id, { ...s, title: 'One' }, 'current words');
    // The scene's words may be about to be replaced by the copy Drive uses: keep them.
    const current = serializeSceneFile({ ...s, title: 'One' }, 'current words');
    await store.keepTrashCopy(m.id, current, 'duplicate in Google Drive');
    await store.keepTrashCopy(m.id, current, 'duplicate in Google Drive');
    const trash = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash).toHaveLength(1);
    expect(trash[0]!.text).toContain('current words');
    expect(trash[0]!.text).toContain('title: One (duplicate in Google Drive)');
  });

  it('deleteProject removes its tombstones, conflicts and binding', async () => {
    const { store } = await fresh();
    const keep = await bookWithScene(store);
    const gone = await bookWithScene(store);
    for (const book of [keep, gone]) {
      const row = (await fileRow(store, book.m.id, book.path))!;
      await store.markPushed(book.m.id, book.path, row.localRev, 'r', row.text);
      await store.setBinding(book.m.id, 'local', { name: 'folder' });
      await store.recordConflict(book.m.id, 'project.json', 'remote', 'm');
      await store.trash(book.m.id, book.s.id);
    }
    await store.deleteProject(gone.m.id);
    expect(await store.getBinding(gone.m.id)).toBeNull();
    expect(await store.listConflicts(gone.m.id)).toEqual([]);
    expect((await store.syncSnapshot(gone.m.id)).tombstones).toEqual([]);
    expect(await store.getBinding(keep.m.id)).toEqual({ provider: 'local', ref: { name: 'folder' } });
    expect(await store.listConflicts(keep.m.id)).toHaveLength(1);
    expect((await store.syncSnapshot(keep.m.id)).tombstones).toEqual([{ path: keep.path, remoteRev: 'r' }]);
  });

  it('applyPull refuses a dirty file even when localRev matches', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    const before = (await fileRow(store, m.id, path))!;
    expect(before.dirty).toBe(true);
    expect(await store.applyPull(m.id, path, serializeSceneFile(s, 'theirs'), 'r2', before.localRev)).toBe(false);
    expect(await fileRow(store, m.id, path)).toEqual(before);
  });

  it('markPushed leaves no tombstone once the project is deleted', async () => {
    const { store } = await fresh();
    const { m, path } = await bookWithScene(store);
    const t1 = (await fileRow(store, m.id, path))!.text;
    await store.deleteProject(m.id);
    await store.markPushed(m.id, path, 1, 'r1', t1);
    expect(await store.db.tombstones.where('projectId').equals(m.id).count()).toBe(0);
  });

  async function trashedConflict(store: ProjectStore) {
    const { m, s, path } = await bookWithScene(store);
    const row = (await fileRow(store, m.id, path))!;
    await store.markPushed(m.id, path, row.localRev, 'r1', row.text);
    const remote = serializeSceneFile({ ...s, title: 'Remote' }, 'remote words');
    await store.recordConflict(m.id, path, remote, 'r2');
    await store.trash(m.id, s.id);
    return { m, s, path, remote };
  }

  it('a conflict on a trashed scene is listed with empty local text', async () => {
    const { store } = await fresh();
    const { m, path, remote } = await trashedConflict(store);
    expect(await store.listConflicts(m.id)).toEqual([{ path, localText: '', remoteText: remote, remoteRev: 'r2', detectedAt: expect.any(String) }]);
  });

  it('resolveConflict local on a trashed scene accepts the deletion against the remote revision', async () => {
    const { store } = await fresh();
    const { m, path } = await trashedConflict(store);
    await resolve(store, m.id, path, 'local');
    expect(await store.listConflicts(m.id)).toEqual([]);
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path, remoteRev: 'r2' }]);
    expect(await fileRow(store, m.id, path)).toBeUndefined();
  });

  it('resolveConflict local on a trashed scene keeps the other device\'s text as a trash entry, once', async () => {
    const { store } = await fresh();
    const { m, path, remote } = await trashedConflict(store);
    const shown = (await store.listConflicts(m.id))[0]!;
    expect(await store.resolveConflict(m.id, path, 'local', { localText: shown.localText, remoteRev: shown.remoteRev })).toBe('resolved');
    const trash = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    const kept = trash.filter((f) => parseSceneFile(f.text).body === 'remote words');
    expect(kept).toHaveLength(1);
    expect(parseSceneFile(kept[0]!.text).meta.title).toBe('Remote (other device)');
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path, remoteRev: 'r2' }]);
    expect(remote).not.toBe(kept[0]!.text);
    // Text already in the trash is not kept twice.
    await store.recordConflict(m.id, path, kept[0]!.text, 'r4');
    await resolve(store, m.id, path, 'local');
    const after = (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/') && parseSceneFile(f.text).body === 'remote words');
    expect(after).toHaveLength(1);
  });

  it('resolveConflict local on a missing file with no tombstone creates one', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const path = scenePath('zzzzzzzzzzzz');
    await store.recordConflict(m.id, path, 'remote', 'r3');
    await resolve(store, m.id, path, 'local');
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path, remoteRev: 'r3' }]);
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  it('upgrades a version 2 database: rows gain an empty in-flight marker', async () => {
    const name = `test-v2-${Date.now()}-${n++}`;
    const m = createManifest('Old Book', 'novel');
    const v2 = new Dexie(name);
    v2.version(1).stores({ projects: 'id, updated', files: '[projectId+path], projectId', sceneIndex: '[projectId+id], projectId' });
    v2.version(2).stores({ tombstones: '[projectId+path], projectId', conflicts: '[projectId+path], projectId', bindings: 'projectId' });
    await v2.open();
    await v2.table('projects').put({ id: m.id, title: 'Old Book', kind: 'novel', updated: '2026-01-01T00:00:00.000Z' });
    await v2.table('files').put({ projectId: m.id, path: 'project.json', text: serializeManifest(m), localRev: 2, remoteRev: 'r1', dirty: false, baseText: serializeManifest(m) });
    await v2.table('bindings').put({ projectId: m.id, provider: 'local', ref: { id: 'x' } });
    v2.close();
    const store = new ProjectStore(name);
    await store.open();
    expect(store.db.verno).toBe(3);
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({ localRev: 2, remoteRev: 'r1', dirty: false, pushing: null });
    expect(await store.getBinding(m.id)).toEqual({ provider: 'local', ref: { id: 'x' } });
  });

  it('markPushing remembers the text in flight; local writes keep it; markPushed and applyPull clear it', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    const t1 = (await fileRow(store, m.id, path))!.text;
    await store.markPushing(m.id, path, t1);
    expect(await fileRow(store, m.id, path)).toMatchObject({ pushing: t1, dirty: true });
    await store.writeScene(m.id, s, 'more');
    expect(await fileRow(store, m.id, path)).toMatchObject({ pushing: t1 });
    await store.markPushed(m.id, path, 1, 'r1', t1);
    expect(await fileRow(store, m.id, path)).toMatchObject({ pushing: null, dirty: true, remoteRev: 'r1' });
    await store.markPushing(m.id, path, 'x');
    const row = (await fileRow(store, m.id, path))!;
    await store.markPushed(m.id, path, row.localRev, 'r2', row.text);
    await store.markPushing(m.id, path, 'y');
    expect(await store.applyPull(m.id, path, 'pulled', 'r3', row.localRev)).toBe(true);
    expect(await fileRow(store, m.id, path)).toMatchObject({ pushing: null, text: 'pulled' });
    await store.markPushing(m.id, 'manuscript/nothere00000.md', 'z');
    expect(await fileRow(store, m.id, 'manuscript/nothere00000.md')).toBeUndefined();
  });

  it('adoptRemoteRev takes a remote revision as the base of a dirty file and clears the in-flight marker', async () => {
    const { store } = await fresh();
    const { m, path } = await bookWithScene(store);
    await store.markPushing(m.id, path, 'sent');
    await store.adoptRemoteRev(m.id, path, 'r9');
    expect(await fileRow(store, m.id, path)).toMatchObject({ remoteRev: 'r9', dirty: true, pushing: null, localRev: 1 });
  });

  it('resetSyncState makes every file new to the remote and forgets tombstones, conflicts and in-flight text', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    for (const f of await store.syncSnapshot(m.id).then((x) => x.files)) await store.markPushed(m.id, f.path, f.localRev, 'r1', f.text);
    const s2 = await store.createScene(m.id, null, 'Two');
    const p2 = scenePath(s2.id);
    await store.markPushed(m.id, p2, 1, 'r1', (await fileRow(store, m.id, p2))!.text);
    await store.trash(m.id, s2.id);
    await store.recordConflict(m.id, path, 'remote', 'r2');
    await store.markPushing(m.id, path, 'sent');
    await store.setBinding(m.id, 'local', { id: 'b' });
    await store.resetSyncState(m.id);
    const snap = await store.syncSnapshot(m.id);
    expect(snap.tombstones).toEqual([]);
    for (const f of snap.files) expect(f).toMatchObject({ dirty: true, remoteRev: null, baseText: null, pushing: null });
    expect(await store.listConflicts(m.id)).toEqual([]);
    expect((await store.readScene(m.id, s.id)).meta.title).toBe('One');
    expect(await store.getBinding(m.id)).toEqual({ provider: 'local', ref: { id: 'b' } });
  });

  it('saveMergedManifest saves as a local edit only if project.json is unchanged since the snapshot', async () => {
    const { store } = await fresh();
    const { m } = await bookWithScene(store);
    const row = (await fileRow(store, m.id, 'project.json'))!;
    const merged = { ...(await store.loadManifest(m.id)), title: 'Merged' };
    await store.createFolder(m.id, null, 'Moved on');
    const theirs = { text: serializeManifest({ ...merged, title: 'Theirs' }), remoteRev: 'r7' };
    expect(await store.saveMergedManifest(m.id, merged, row.localRev, theirs)).toBe(false);
    expect((await store.loadManifest(m.id)).title).toBe('P');
    const now = (await fileRow(store, m.id, 'project.json'))!;
    expect(await store.saveMergedManifest(m.id, merged, now.localRev, theirs)).toBe(true);
    // The merge holds the other device's copy, so that copy is now what this one is based on:
    // a push that fails is retried as a plain push, not merged again against the older base.
    expect(await fileRow(store, m.id, 'project.json')).toMatchObject({
      dirty: true,
      localRev: now.localRev + 1,
      remoteRev: 'r7',
      baseText: theirs.text,
    });
    expect((await store.listProjects())[0]!.title).toBe('Merged');
  });

  it('restoreScene pulls a deleted scene back clean, puts it at the end of the binder and clears its tombstone', async () => {
    const { store } = await fresh();
    const { m, s, path } = await bookWithScene(store);
    const other = await store.createScene(m.id, null, 'Other');
    await store.markPushed(m.id, path, 1, 'r1', (await fileRow(store, m.id, path))!.text);
    await store.trash(m.id, s.id);
    const text = serializeSceneFile({ ...s, title: 'Back' }, 'edited elsewhere');
    expect(await store.restoreScene(m.id, path, text, 'r2')).toBe(true);
    expect(await fileRow(store, m.id, path)).toMatchObject({ text, remoteRev: 'r2', dirty: false });
    expect((await store.loadManifest(m.id)).binder).toEqual([{ id: other.id, type: 'scene' }, { id: s.id, type: 'scene' }]);
    expect((await store.syncSnapshot(m.id)).tombstones).toEqual([]);
    expect((await store.sceneIndex(m.id)).map((e) => e.title).sort()).toEqual(['Back', 'Other']);
    // A row that exists again is never overwritten.
    expect(await store.restoreScene(m.id, path, 'x', 'r3')).toBe(false);
    expect(await fileRow(store, m.id, path)).toMatchObject({ text });
  });

  it('reconcileBinder appends chosen unnamed scene files and drops chosen fileless entries, in one write', async () => {
    const { store } = await fresh();
    const { m, s } = await bookWithScene(store);
    const orphan = 'orphan000000';
    const late = 'late00000000';
    await store.writeRawFile(m.id, scenePath(orphan), serializeSceneFile({ ...s, id: orphan, title: 'Orphan' }, ''));
    await store.writeRawFile(m.id, scenePath(late), serializeSceneFile({ ...s, id: late, title: 'Late' }, ''));
    await store.updateBinder(m.id, (b) => [...b, { id: 'ghost0000000', type: 'scene' }, { id: 'kept00000000', type: 'scene' }]);
    const changed = await store.reconcileBinder(m.id, { add: (id) => id !== late, prune: (id) => id !== 'kept00000000' });
    expect(changed).toBe(true);
    expect(sceneIds((await store.loadManifest(m.id)).binder)).toEqual([s.id, 'kept00000000', orphan]);
    const rev = (await fileRow(store, m.id, 'project.json'))!.localRev;
    expect(await store.reconcileBinder(m.id, { add: (id) => id !== late, prune: (id) => id !== 'kept00000000' })).toBe(false);
    expect((await fileRow(store, m.id, 'project.json'))!.localRev).toBe(rev);
  });

  it('clearConflict removes one conflict record', async () => {
    const { store } = await fresh();
    const { m, path } = await bookWithScene(store);
    await store.recordConflict(m.id, path, 'remote', 'r2');
    await store.clearConflict(m.id, path);
    expect(await store.listConflicts(m.id)).toEqual([]);
  });

  for (const choice of ['remote', 'both'] as const) {
    it(`resolveConflict ${choice} on a trashed scene restores the remote text at its path`, async () => {
      const { store } = await fresh();
      const { m, s, path, remote } = await trashedConflict(store);
      await resolve(store, m.id, path, choice);
      expect(await fileRow(store, m.id, path)).toMatchObject({ text: remote, remoteRev: 'r2', dirty: false });
      expect((await store.loadManifest(m.id)).binder).toEqual([{ id: s.id, type: 'scene' }]);
      expect(await store.sceneIndex(m.id)).toEqual([expect.objectContaining({ id: s.id, title: 'Remote' })]);
      expect((await store.listFiles(m.id)).map((f) => f.path)).toContain(`trash/${s.id}.md`);
      expect((await store.syncSnapshot(m.id)).tombstones).toEqual([]);
      expect(await store.listConflicts(m.id)).toEqual([]);
    });
  }

  describe('story bible', () => {
    it('creates, reads, writes and indexes entries by type then title', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const b = await store.createBibleEntry(m.id, 'place', 'Zed Quay');
      const a = await store.createBibleEntry(m.id, 'character', 'mara');
      const c = await store.createBibleEntry(m.id, 'character', 'Aled');
      await store.createBibleEntry(m.id, 'research', 'Tides');
      expect(a.id).toMatch(/^[a-z0-9]{12}$/i);
      expect(a.type).toBe('character');
      expect((await store.readBibleEntry(m.id, a.id)).body).toBe('');
      await store.writeBibleEntry(m.id, { ...a, aliases: ['Mar'] }, 'Tall.');
      const read = await store.readBibleEntry(m.id, a.id);
      expect(read.body).toBe('Tall.');
      expect(read.meta.aliases).toEqual(['Mar']);
      expect((await store.bibleIndex(m.id)).map((e) => e.title)).toEqual(['Aled', 'mara', 'Zed Quay', 'Tides']);
      expect(c.title).toBe('Aled');
      expect(b.type).toBe('place');
      // entries never appear as scenes or in the binder
      expect(await store.sceneIndex(m.id)).toEqual([]);
      expect((await store.loadManifest(m.id)).binder).toEqual([]);
    });

    it('writeBibleEntry bumps the local revision and marks the file dirty', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const e = await store.createBibleEntry(m.id, 'note', 'N');
      const path = `bible/${e.id}.md`;
      const before = (await store.syncSnapshot(m.id)).files.find((f) => f.path === path)!;
      await store.writeBibleEntry(m.id, e, 'words');
      const after = (await store.syncSnapshot(m.id)).files.find((f) => f.path === path)!;
      expect(after.localRev).toBe(before.localRev + 1);
      expect(after.dirty).toBe(true);
    });

    it('trashBibleEntry moves the text to trash, leaves a tombstone for pushed files, and reads then throw', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const e = await store.createBibleEntry(m.id, 'character', 'Mara');
      await store.writeBibleEntry(m.id, e, 'keep me');
      await store.markPushed(m.id, `bible/${e.id}.md`, (await store.syncSnapshot(m.id)).files.find((f) => f.path === `bible/${e.id}.md`)!.localRev, 'r1', 'x');
      await store.trashBibleEntry(m.id, e.id);
      expect(await store.bibleIndex(m.id)).toEqual([]);
      const files = await store.listFiles(m.id);
      expect(files.map((f) => f.path)).not.toContain(`bible/${e.id}.md`);
      expect(files.find((f) => f.path === `trash/${e.id}.md`)!.text).toContain('keep me');
      expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path: `bible/${e.id}.md`, remoteRev: 'r1' }]);
      await expect(store.readBibleEntry(m.id, e.id)).rejects.toBeInstanceOf(NotFoundError);
      await store.trashBibleEntry(m.id, 'nope');
    });

    it('an entry’s id is its file name, whatever its front matter says', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const fileId = 'abcabcabcabc';
      await store.writeRawFile(m.id, `bible/${fileId}.md`, '---\nid: zzzzzzzzzzzz\ntitle: Mara\ntype: character\n---\nWords.');
      await store.writeRawFile(m.id, 'bible/noidnoidnoid.md', '---\ntitle: Nobody\n---\nMore.');
      expect((await store.bibleIndex(m.id)).map((e) => e.id).sort()).toEqual([fileId, 'noidnoidnoid']);
      const read = await store.readBibleEntry(m.id, fileId);
      expect(read.meta.id).toBe(fileId);
      await store.writeBibleEntry(m.id, read.meta, 'Edited.');
      expect((await store.listFiles(m.id)).filter((f) => f.path.startsWith('bible/')).map((f) => f.path).sort()).toEqual([
        `bible/${fileId}.md`,
        'bible/noidnoidnoid.md',
      ]);
      expect((await store.readBibleEntry(m.id, fileId)).body).toBe('Edited.');
    });

    /** A story bible file keeps its own shape: a type, and no scene card keys. */
    const bibleShaped = (text: string) => {
      const data = readFrontMatter(text)!.data;
      return 'type' in data && !('status' in data) && !('synopsis' in data);
    };
    const trashCopies = async (store: ProjectStore, projectId: string, except?: string) =>
      (await store.listFiles(projectId)).filter((f) => f.path.startsWith('trash/') && f.path !== except);

    /** An entry pushed at r1, edited here, with the other device's edit recorded as a conflict at r2. */
    async function bibleConflict(store: ProjectStore) {
      const m = await store.createProject('P', 'novel');
      const e = await store.createBibleEntry(m.id, 'character', 'Mara');
      const path = `bible/${e.id}.md`;
      const pushed = (await fileRow(store, m.id, path))!;
      await store.markPushed(m.id, path, pushed.localRev, 'r1', pushed.text);
      await store.writeBibleEntry(m.id, { ...e, aliases: ['Mar'] }, 'local words');
      const remote = serializeBibleFile({ ...e, title: 'Mara', aliases: ['The Ferrywoman'] }, 'remote words');
      await store.recordConflict(m.id, path, remote, 'r2');
      return { m, e, path, remote };
    }

    for (const choice of ['local', 'remote', 'both'] as const) {
      it(`resolveConflict ${choice} on an entry keeps the side not kept in the trash, as a story bible entry`, async () => {
        const { store } = await fresh();
        const { m, e, path, remote } = await bibleConflict(store);
        const local = (await fileRow(store, m.id, path))!.text;
        expect(await resolve(store, m.id, path, choice)).toBe('resolved');
        // "both" is not offered for an entry; if asked for, it keeps this device's text as "local" does.
        const keptRemote = choice === 'remote';
        expect((await fileRow(store, m.id, path))!.text).toBe(keptRemote ? remote : local);
        const copies = await trashCopies(store, m.id);
        expect(copies).toHaveLength(1);
        expect(bibleShaped(copies[0]!.text)).toBe(true);
        expect(parseBibleFile(copies[0]!.text)).toMatchObject({
          meta: {
            title: keptRemote ? 'Mara (this device)' : 'Mara (other device)',
            type: 'character',
            aliases: keptRemote ? ['Mar'] : ['The Ferrywoman'],
          },
          body: keptRemote ? 'local words' : 'remote words',
        });
        expect(copies[0]!.path).not.toBe(`trash/${e.id}.md`);
        expect((await store.loadManifest(m.id)).binder).toEqual([]);
        expect(await store.sceneIndex(m.id)).toEqual([]);
        expect((await store.listFiles(m.id)).some((f) => f.path.startsWith('manuscript/'))).toBe(false);
        expect(await store.listConflicts(m.id)).toEqual([]);
      });
    }

    it('resolveConflict local on an entry trashed here keeps the other device’s text in the trash as an entry', async () => {
      const { store } = await fresh();
      const { m, e, path } = await bibleConflict(store);
      await store.trashBibleEntry(m.id, e.id);
      await resolve(store, m.id, path, 'local');
      const theirs = (await trashCopies(store, m.id, `trash/${e.id}.md`))!;
      expect(theirs).toHaveLength(1);
      expect(bibleShaped(theirs[0]!.text)).toBe(true);
      expect(parseBibleFile(theirs[0]!.text)).toMatchObject({ meta: { title: 'Mara (other device)', type: 'character' }, body: 'remote words' });
      expect((await store.syncSnapshot(m.id)).tombstones).toEqual([{ path, remoteRev: 'r2' }]);
    });

    it('resolveConflict remote on an entry trashed here restores it as an entry, outside the binder', async () => {
      const { store } = await fresh();
      const { m, e, path, remote } = await bibleConflict(store);
      await store.trashBibleEntry(m.id, e.id);
      await resolve(store, m.id, path, 'remote');
      expect((await fileRow(store, m.id, path))!.text).toBe(remote);
      expect((await store.bibleIndex(m.id)).map((x) => x.id)).toEqual([e.id]);
      expect((await store.loadManifest(m.id)).binder).toEqual([]);
    });

    for (const choice of ['local', 'remote'] as const) {
      it(`resolveConflict ${choice} on an entry’s trash copy keeps the other text as another entry-shaped trash copy`, async () => {
        const { store } = await fresh();
        const m = await store.createProject('P', 'novel');
        const meta = { id: 'aaaaaaaaaaaa', title: 'Mara', type: 'place' as const, aliases: [], updated: '' };
        const path = `trash/${meta.id}.md`;
        await store.writeRawFile(m.id, path, serializeBibleFile(meta, 'local words'));
        await store.recordConflict(m.id, path, serializeBibleFile(meta, 'remote words'), 'r7');
        await resolve(store, m.id, path, choice);
        const copies = await trashCopies(store, m.id, path);
        expect(copies).toHaveLength(1);
        expect(bibleShaped(copies[0]!.text)).toBe(true);
        expect(parseBibleFile(copies[0]!.text).meta).toMatchObject({ type: 'place', title: choice === 'remote' ? 'Mara (this device)' : 'Mara (other device)' });
      });
    }

    it('keepTrashCopy keeps entry text as an entry, once', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const text = serializeBibleFile({ id: 'aaaaaaaaaaaa', title: 'Mara', type: 'research', aliases: ['M'], updated: '' }, 'notes');
      await store.keepTrashCopy(m.id, text);
      await store.keepTrashCopy(m.id, text);
      const copies = await trashCopies(store, m.id);
      expect(copies).toHaveLength(1);
      expect(bibleShaped(copies[0]!.text)).toBe(true);
      expect(parseBibleFile(copies[0]!.text)).toMatchObject({ meta: { title: 'Mara (this device)', type: 'research', aliases: ['M'] }, body: 'notes' });
      // A scene is still kept as a scene.
      await store.keepTrashCopy(m.id, serializeSceneFile({ ...parseSceneFile('').meta, title: 'One' }, 'scene words'));
      const scene = (await trashCopies(store, m.id)).find((f) => f.text.includes('scene words'))!;
      expect(parseSceneFile(scene.text).meta.title).toBe('One (this device)');
      expect(bibleShaped(scene.text)).toBe(false);
    });

    it('keepTrashCopy keeps entry text that differs from a trash entry only in its title, type or aliases', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const meta = { id: 'aaaaaaaaaaaa', title: 'Mara', type: 'character' as const, aliases: ['M'], updated: '' };
      await store.keepTrashCopy(m.id, serializeBibleFile(meta, 'notes'));
      await store.keepTrashCopy(m.id, serializeBibleFile({ ...meta, aliases: ['M', 'The Ferrywoman'] }, 'notes'));
      await store.keepTrashCopy(m.id, serializeBibleFile({ ...meta, type: 'place' }, 'notes'));
      await store.keepTrashCopy(m.id, serializeBibleFile({ ...meta, title: 'Mara Vel' }, 'notes'));
      // The same words and fields again: already kept, so nothing is added.
      await store.keepTrashCopy(m.id, serializeBibleFile({ ...meta, aliases: ['M', 'The Ferrywoman'] }, 'notes'));
      const kept = (await trashCopies(store, m.id)).map((f) => parseBibleFile(f.text).meta);
      expect(kept.map((k) => [k.title, k.type, k.aliases.join('+')]).sort()).toEqual(
        [
          ['Mara (this device)', 'character', 'M'],
          ['Mara (this device)', 'character', 'M+The Ferrywoman'],
          ['Mara (this device)', 'place', 'M'],
          ['Mara Vel (this device)', 'character', 'M'],
        ].sort(),
      );
    });

    it('keepTrashCopy counts only the endings the app writes as a side: “Mara (young)” in the trash does not hold “Mara”', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const meta = { id: 'aaaaaaaaaaaa', title: 'Mara', type: 'character' as const, aliases: [], updated: '' };
      await store.writeRawFile(m.id, 'trash/bbbbbbbbbbbb.md', serializeBibleFile({ ...meta, id: 'bbbbbbbbbbbb', title: 'Mara (young)' }, 'notes'));
      await store.keepTrashCopy(m.id, serializeBibleFile(meta, 'notes'));
      expect((await trashCopies(store, m.id)).map((f) => parseBibleFile(f.text).meta.title).sort()).toEqual(['Mara (this device)', 'Mara (young)']);
      // An ending the app writes still counts: nothing more is added.
      for (const side of ['other device', 'duplicate in Google Drive']) {
        await store.writeRawFile(m.id, 'trash/cccccccccccc.md', serializeBibleFile({ ...meta, id: 'cccccccccccc', title: `Mara Vel (${side})` }, 'more'));
        await store.keepTrashCopy(m.id, serializeBibleFile({ ...meta, title: 'Mara Vel' }, 'more'));
        expect(await trashCopies(store, m.id)).toHaveLength(3);
      }
    });

    it('an id with path characters reaches no other file', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const scene = await store.createScene(m.id, null, 'One');
      await store.writeScene(m.id, scene, 'Scene words.');
      const before = await store.listFiles(m.id);
      for (const id of [`../manuscript/${scene.id}`, `../project`, `x/../../${scene.id}`, '']) {
        await expect(store.readBibleEntry(m.id, id)).rejects.toBeInstanceOf(NotFoundError);
        const meta = { id, title: 'Bad', type: 'note' as const, aliases: [], updated: '' };
        await expect(store.writeBibleEntry(m.id, meta, 'x')).rejects.toBeInstanceOf(NotFoundError);
        await store.trashBibleEntry(m.id, id);
      }
      expect(await store.listFiles(m.id)).toEqual(before);
      expect((await store.readScene(m.id, scene.id)).body).toBe('Scene words.');
    });

    it('trashBibleEntry keeps a differing earlier trash copy as an entry', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const e = await store.createBibleEntry(m.id, 'character', 'Mara');
      await store.writeRawFile(m.id, `trash/${e.id}.md`, serializeBibleFile(e, 'older words'));
      await store.writeBibleEntry(m.id, e, 'newer words');
      await store.trashBibleEntry(m.id, e.id);
      const earlier = (await trashCopies(store, m.id, `trash/${e.id}.md`))!;
      expect(earlier).toHaveLength(1);
      expect(bibleShaped(earlier[0]!.text)).toBe(true);
      expect(parseBibleFile(earlier[0]!.text)).toMatchObject({ meta: { title: 'Mara (earlier copy)', type: 'character' }, body: 'older words' });
    });

    it('writeBibleEntry after trash rejects and leaves no ghost entry', async () => {
      const { store } = await fresh();
      const m = await store.createProject('P', 'novel');
      const e = await store.createBibleEntry(m.id, 'note', 'N');
      await store.trashBibleEntry(m.id, e.id);
      await expect(store.writeBibleEntry(m.id, e, 'late autosave')).rejects.toBeInstanceOf(NotFoundError);
      expect(await store.bibleIndex(m.id)).toEqual([]);
    });
  });
});

describe('ProjectStore plot grid', () => {
  async function book() {
    const { store, name } = await fresh();
    const m = await store.createProject('P', 'novel');
    const s1 = await store.createScene(m.id, null, 'One');
    const s2 = await store.createScene(m.id, null, 'Two');
    return { store, name, id: m.id, s1: s1.id, s2: s2.id };
  }
  const text = async (store: ProjectStore, id: string) => (await store.listFiles(id)).find((f) => f.path === 'project.json')!.text;

  it('addPlotLine trims the title; an empty one becomes “Plot line N”, N not taken yet', async () => {
    const { store, id } = await book();
    expect((await store.addPlotLine(id, '  Debt ')).title).toBe('Debt');
    expect((await store.addPlotLine(id, '')).title).toBe('Plot line 2');
    expect((await store.addPlotLine(id)).title).toBe('Plot line 3');
    await store.renamePlotLine(id, (await store.loadManifest(id)).plotLines[0]!.id, 'Plot line 4');
    expect((await store.addPlotLine(id, '   ')).title).toBe('Plot line 5');
  });

  it('renamePlotLine refuses an empty title and trims; each change method says whether it wrote', async () => {
    const { store, id, s1 } = await book();
    const a = await store.addPlotLine(id, 'A');
    expect(await store.renamePlotLine(id, a.id, '  ')).toBe(false);
    expect(await store.renamePlotLine(id, a.id, ' Aye ')).toBe(true);
    expect((await store.loadManifest(id)).plotLines).toEqual([{ id: a.id, title: 'Aye' }]);
    expect(await store.renamePlotLine(id, a.id, 'Aye')).toBe(false);
    expect(await store.movePlotLine(id, a.id, 3)).toBe(false);
    expect(await store.setCell(id, s1, a.id, 'x')).toBe(true);
    expect(await store.setCell(id, s1, a.id, 'x')).toBe(false);
    expect(await store.setBeatTemplate(id, 'three-acts')).toBe(true);
    expect(await store.setBeatTemplate(id, 'three-acts')).toBe(false);
    expect(await store.setBeat(id, s1, null)).toBe(false);
    expect(await store.setBeat(id, s1, 'setup')).toBe(true);
    expect(await store.removePlotLine(id, a.id)).toBe(true);
    expect(await store.removePlotLine(id, a.id)).toBe(false);
  });

  it('setCell says which is gone: PlotLineNotFoundError or SceneNotFoundError (both NotFoundError)', async () => {
    const { store, id, s1 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    await expect(store.setCell(id, s1, 'nosuchline00', 'x')).rejects.toBeInstanceOf(PlotLineNotFoundError);
    await expect(store.setCell(id, 'nosuchscene0', p.id, 'x')).rejects.toBeInstanceOf(SceneNotFoundError);
    await expect(store.setBeat(id, 'nosuchscene0', 'x')).rejects.toBeInstanceOf(SceneNotFoundError);
  });

  it('setCell refuses a note longer than 2,000 characters with CellTooLongError, unless it is no longer than the note there now', async () => {
    const { store, id, s1 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    expect(MAX_CELL_LENGTH).toBe(2000);
    await store.setCell(id, s1, p.id, ` ${'a'.repeat(2000)} `);
    await expect(store.setCell(id, s1, p.id, 'b'.repeat(2001))).rejects.toBeInstanceOf(CellTooLongError);
    expect((await store.loadManifest(id)).cells[`${s1}:${p.id}`]).toBe('a'.repeat(2000));
    // A merge can join two notes into a longer one: the writer may still shorten it.
    const long = 'c'.repeat(3000);
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, cells: { [`${s1}:${p.id}`]: long } });
    expect(await store.setCell(id, s1, p.id, long.slice(0, 2500))).toBe(true);
    await expect(store.setCell(id, s1, p.id, long.slice(0, 2600))).rejects.toBeInstanceOf(CellTooLongError);
  });

  it('a plot grid save keeps cells and beats of scenes not in the binder, trashed or with no file at all', async () => {
    const { store, id, s1, s2 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    await store.setCell(id, s1, p.id, 'Trashed note');
    await store.setBeat(id, s1, 'setup');
    await store.trash(id, s1);
    const m = await store.loadManifest(id);
    const orphans = { cells: { ...m.cells, 'gone00000000:x': 'Gone', odd: 'Odd' }, beats: { ...m.beats, gone00000000: 'climax' } };
    await store.saveManifest(id, { ...m, ...orphans });
    await store.setCell(id, s2, p.id, 'Here');
    await store.setBeat(id, s2, 'crisis');
    const after = await store.loadManifest(id);
    expect(after.cells).toEqual({ ...orphans.cells, [`${s2}:${p.id}`]: 'Here' });
    expect(after.beats).toEqual({ ...orphans.beats, [s2]: 'crisis' });
  });

  it('a pulled project.json naming a scene this device has no file for keeps its note through the next plot grid save', async () => {
    const { store, id, s2 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    // As a pull would write it: the other device's scene S was trashed there before this device saw any file of it.
    const m = await store.loadManifest(id);
    const pulled = { ...m, cells: { ...m.cells, [`elsewhere000:${p.id}`]: 'Their note' }, beats: { elsewhere000: 'setup' } };
    const row = (await store.db.files.get([id, 'project.json']))!;
    await store.markPushed(id, 'project.json', row.localRev, 'r1', row.text);
    expect(await store.applyPull(id, 'project.json', serializeManifest(pulled), 'r2', row.localRev)).toBe(true);
    await store.setCell(id, s2, p.id, 'Mine');
    const after = await store.loadManifest(id);
    expect(after.cells[`elsewhere000:${p.id}`]).toBe('Their note');
    expect(after.beats).toEqual({ elsewhere000: 'setup' });
  });

  it('addPlotLine appends a line with a new id and returns it', async () => {
    const { store, id } = await book();
    const debt = await store.addPlotLine(id, 'The debt');
    const love = await store.addPlotLine(id, 'Romance');
    expect(debt.id).toMatch(/^[a-z0-9]{12}$/);
    expect((await store.loadManifest(id)).plotLines).toEqual([debt, love]);
    expect(love).toEqual({ id: love.id, title: 'Romance' });
  });

  it('renamePlotLine renames one line; a line that is gone changes nothing', async () => {
    const { store, id } = await book();
    const a = await store.addPlotLine(id, 'A');
    const b = await store.addPlotLine(id, 'B');
    await store.renamePlotLine(id, b.id, 'Bee');
    expect((await store.loadManifest(id)).plotLines).toEqual([a, { id: b.id, title: 'Bee' }]);
    const before = await text(store, id);
    await store.renamePlotLine(id, 'nosuchline00', 'X');
    expect(await text(store, id)).toBe(before);
  });

  it('movePlotLine moves a line to an index, clamped to the list', async () => {
    const { store, id } = await book();
    const [a, b, c] = [await store.addPlotLine(id, 'A'), await store.addPlotLine(id, 'B'), await store.addPlotLine(id, 'C')];
    await store.movePlotLine(id, c.id, 0);
    expect((await store.loadManifest(id)).plotLines.map((p) => p.title)).toEqual(['C', 'A', 'B']);
    await store.movePlotLine(id, c.id, 99);
    expect((await store.loadManifest(id)).plotLines.map((p) => p.title)).toEqual(['A', 'B', 'C']);
    await store.movePlotLine(id, a.id, -3);
    await store.movePlotLine(id, 'nosuchline00', 1);
    expect((await store.loadManifest(id)).plotLines.map((p) => p.id)).toEqual([a.id, b.id, c.id]);
  });

  it('setCell trims, stores under sceneId:plotLineId, and an empty text removes the cell', async () => {
    const { store, id, s1, s2 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    await store.setCell(id, s1, p.id, '  Owes Kell.\n');
    await store.setCell(id, s2, p.id, 'Pays half.');
    expect((await store.loadManifest(id)).cells).toEqual({ [`${s1}:${p.id}`]: 'Owes Kell.', [`${s2}:${p.id}`]: 'Pays half.' });
    await store.setCell(id, s2, p.id, '  \n ');
    expect((await store.loadManifest(id)).cells).toEqual({ [`${s1}:${p.id}`]: 'Owes Kell.' });
  });

  it('setCell with the same text writes nothing', async () => {
    const { store, id, s1 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    await store.setCell(id, s1, p.id, 'Owes Kell.');
    const rev = (await store.db.files.get([id, 'project.json']))!.localRev;
    await store.setCell(id, s1, p.id, ' Owes Kell. ');
    await store.setCell(id, s1, 'nosuchline00', '').catch(() => undefined);
    expect((await store.db.files.get([id, 'project.json']))!.localRev).toBe(rev);
  });

  it('setCell on a plot line or a scene that is not in the book throws NotFoundError and writes nothing', async () => {
    const { store, id, s1 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    const before = await text(store, id);
    await expect(store.setCell(id, s1, 'nosuchline00', 'x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.setCell(id, 'nosuchscene0', p.id, 'x')).rejects.toBeInstanceOf(NotFoundError);
    await store.trash(id, s1);
    const afterTrash = await text(store, id);
    await expect(store.setCell(id, s1, p.id, 'x')).rejects.toBeInstanceOf(NotFoundError);
    expect(await text(store, id)).toBe(afterTrash);
    expect(before).not.toBe(afterTrash);
  });

  it('removePlotLine removes the line and exactly its cells', async () => {
    const { store, id, s1, s2 } = await book();
    const a = await store.addPlotLine(id, 'A');
    const b = await store.addPlotLine(id, 'B');
    await store.setCell(id, s1, a.id, 'a1');
    await store.setCell(id, s2, a.id, 'a2');
    await store.setCell(id, s1, b.id, 'b1');
    await store.removePlotLine(id, a.id);
    const m = await store.loadManifest(id);
    expect(m.plotLines).toEqual([b]);
    expect(m.cells).toEqual({ [`${s1}:${b.id}`]: 'b1' });
  });

  it('setBeatTemplate sets and clears the template and keeps the beats', async () => {
    const { store, id, s1 } = await book();
    await store.setBeatTemplate(id, 'three-acts');
    await store.setBeat(id, s1, 'midpoint');
    await store.setBeatTemplate(id, 'save-the-cat');
    expect(await store.loadManifest(id)).toMatchObject({ beatTemplate: 'save-the-cat', beats: { [s1]: 'midpoint' } });
    await store.setBeatTemplate(id, null);
    expect(await store.loadManifest(id)).toMatchObject({ beatTemplate: null, beats: { [s1]: 'midpoint' } });
  });

  it('setBeat sets and clears one scene’s beat; a scene not in the binder throws NotFoundError', async () => {
    const { store, id, s1, s2 } = await book();
    expect('beats' in (await store.loadManifest(id))).toBe(false);
    await store.setBeat(id, s1, 'setup');
    await store.setBeat(id, s2, 'climax');
    await store.setBeat(id, s1, null);
    expect((await store.loadManifest(id)).beats).toEqual({ [s2]: 'climax' });
    await expect(store.setBeat(id, 'nosuchscene0', 'setup')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a book that never set a beat has no beats key in project.json', async () => {
    const { store, id } = await book();
    expect(await text(store, id)).not.toContain('beats');
  });

  it('two store instances on the same database: interleaved changes both land', async () => {
    const { store, name, id, s1, s2 } = await book();
    const other = new ProjectStore(name);
    await other.open();
    const p = await store.addPlotLine(id, 'Debt');
    await Promise.all([
      store.setCell(id, s1, p.id, 'one'),
      other.setCell(id, s2, p.id, 'two'),
      store.setBeat(id, s1, 'setup'),
      other.setBeat(id, s2, 'climax'),
      other.addPlotLine(id, 'Romance'),
      store.renamePlotLine(id, p.id, 'The debt'),
    ]);
    const m = await store.loadManifest(id);
    expect(m.cells).toEqual({ [`${s1}:${p.id}`]: 'one', [`${s2}:${p.id}`]: 'two' });
    expect(m.beats).toEqual({ [s1]: 'setup', [s2]: 'climax' });
    expect(m.plotLines.map((l) => l.title)).toEqual(['The debt', 'Romance']);
  });

  it('trashing a scene leaves its cells and beat in project.json; restoring it brings them back', async () => {
    const { store, id, s1 } = await book();
    const p = await store.addPlotLine(id, 'Debt');
    await store.setCell(id, s1, p.id, 'Owes Kell.');
    await store.setBeat(id, s1, 'setup');
    const sceneText = (await store.listFiles(id)).find((f) => f.path === `manuscript/${s1}.md`)!.text;
    await store.trash(id, s1);
    let m = await store.loadManifest(id);
    expect(sceneIds(m.binder)).not.toContain(s1);
    expect(m.cells).toEqual({ [`${s1}:${p.id}`]: 'Owes Kell.' });
    expect(m.beats).toEqual({ [s1]: 'setup' });
    // Sync brings it back (edited on another device): it rejoins the binder with its cell and beat.
    expect(await store.restoreScene(id, `manuscript/${s1}.md`, sceneText, 'r9')).toBe(true);
    m = await store.loadManifest(id);
    expect(sceneIds(m.binder)).toContain(s1);
    expect(m.cells[`${s1}:${p.id}`]).toBe('Owes Kell.');
    expect(m.beats).toEqual({ [s1]: 'setup' });
  });

  it('each method on a book that does not exist throws NotFoundError', async () => {
    const { store } = await fresh();
    await expect(store.addPlotLine('zzzzzzzzzzzz', 'A')).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.setBeatTemplate('zzzzzzzzzzzz', null)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('ProjectStore labels and complete marks', () => {
  async function book() {
    const { store, name } = await fresh();
    const m = await store.createProject('P', 'novel');
    const ch = await store.createFolder(m.id, null, 'Chapter one', 'chapter');
    const s1 = await store.createScene(m.id, ch, 'One');
    await store.writeScene(m.id, s1, 'Words of one.');
    return { store, name, id: m.id, ch, s1: s1.id };
  }
  const folder = async (store: ProjectStore, id: string, folderId: string) =>
    (await store.loadManifest(id)).binder.find((n) => n.id === folderId) as Extract<BinderNode, { type: 'folder' }>;
  /** A book written before labels existed: no labels key. */
  async function olderBook() {
    const { store, id, ch, s1 } = await book();
    const m = await store.loadManifest(id);
    delete m.labels;
    await store.saveManifest(id, m);
    return { store, id, ch, s1 };
  }

  it('addLabel, renameLabel and setLabelColour each write once and say whether they wrote', async () => {
    const { store, id } = await book();
    const added = await store.addLabel(id, '  Ask Sam ', 'violet');
    expect(added).toMatchObject({ title: 'Ask Sam', colour: 'violet' });
    expect(added.id).toMatch(/^[a-z0-9]{12}$/);
    expect((await store.addLabel(id, '   ')).title).toBe('New label');
    expect(await store.renameLabel(id, added.id, ' Ask Anna ')).toBe(true);
    expect(await store.renameLabel(id, added.id, 'Ask Anna')).toBe(false);
    expect(await store.renameLabel(id, added.id, '  ')).toBe(false);
    expect(await store.renameLabel(id, 'gone00000000', 'X')).toBe(false);
    expect(await store.setLabelColour(id, added.id, 'teal')).toBe(true);
    expect(await store.setLabelColour(id, added.id, 'teal')).toBe(false);
    const labels = labelsOf(await store.loadManifest(id));
    expect(labels.map((l) => l.title)).toEqual(['Needs review', 'Rework', 'Sent for proofreading', 'Ask Anna', 'New label']);
    expect(labels.find((l) => l.id === added.id)!.colour).toBe('teal');
  });

  it('a new label takes the first colour no label has yet', async () => {
    const { store, id } = await book();
    expect((await store.addLabel(id, 'A')).colour).toBe('teal'); // starters are amber, red and blue
    expect((await store.addLabel(id, 'B')).colour).toBe('violet');
    expect((await store.addLabel(id, 'C')).colour).toBe('grey');
    expect((await store.addLabel(id, 'D')).colour).toBe('grey');
  });

  it('an older book keeps its bytes until the first label change, which writes the starters with it', async () => {
    const { store, id, s1 } = await olderBook();
    const before = (await store.listFiles(id)).find((f) => f.path === 'project.json')!.text;
    expect(before).not.toContain('"labels"');
    await store.setLabel(id, s1, 'rework', true); // a scene's mark is in its own file
    expect((await store.listFiles(id)).find((f) => f.path === 'project.json')!.text).toBe(before);
    await store.renameLabel(id, 'rework', 'Redo');
    expect((await store.loadManifest(id)).labels).toEqual([
      { id: 'needs-review', title: 'Needs review', colour: 'amber' },
      { id: 'rework', title: 'Redo', colour: 'red' },
      { id: 'sent-for-proofreading', title: 'Sent for proofreading', colour: 'blue' },
    ]);
  });

  it('the first mark on a chapter of an older book writes the starters with it (a sign to sync that this version knows marks)', async () => {
    for (const mark of [
      (store: ProjectStore, id: string, ch: string) => store.setLabel(id, ch, 'rework', true),
      (store: ProjectStore, id: string, ch: string) => store.setDone(id, ch, true),
      (store: ProjectStore, id: string, ch: string) => store.setFolderLabelNote(id, ch, 'rework', 'why'),
    ]) {
      const { store, id, ch } = await olderBook();
      await mark(store, id, ch);
      expect((await store.loadManifest(id)).labels).toEqual([
        { id: 'needs-review', title: 'Needs review', colour: 'amber' },
        { id: 'rework', title: 'Rework', colour: 'red' },
        { id: 'sent-for-proofreading', title: 'Sent for proofreading', colour: 'blue' },
      ]);
    }
    // A mark that changes nothing writes nothing.
    const { store, id, ch } = await olderBook();
    await store.setDone(id, ch, false);
    expect('labels' in (await store.loadManifest(id))).toBe(false);
  });

  it('a colour from a newer version stays in the file when another label changes', async () => {
    const { store, id } = await book();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, labels: [...m.labels!, { id: 'x1', title: 'Odd', colour: 'fuchsia' as never }] });
    await store.renameLabel(id, 'rework', 'Redo');
    expect((await store.loadManifest(id)).labels!.at(-1)).toEqual({ id: 'x1', title: 'Odd', colour: 'fuchsia' });
  });

  it('setLabel and setDone mark a chapter in project.json, in the order applied, and write nothing when unchanged', async () => {
    const { store, id, ch } = await book();
    expect(await store.setLabel(id, ch, 'rework', true)).toBe(true);
    expect(await store.setLabel(id, ch, 'needs-review', true)).toBe(true);
    expect(await store.setLabel(id, ch, 'rework', true)).toBe(false);
    expect(await store.setDone(id, ch, true)).toBe(true);
    expect(await store.setDone(id, ch, true)).toBe(false);
    expect(await folder(store, id, ch)).toMatchObject({ labels: ['rework', 'needs-review'], done: true });
    await store.setLabel(id, ch, 'rework', false);
    await store.setLabel(id, ch, 'needs-review', false);
    await store.setDone(id, ch, false);
    const f = await folder(store, id, ch);
    expect('labels' in f || 'done' in f).toBe(false); // omitted when empty / not complete
  });

  it('setLabel and setDone mark a scene in its file, leaving its text and card alone', async () => {
    const { store, id, s1 } = await book();
    const before = await store.readScene(id, s1);
    expect(await store.setLabel(id, s1, 'rework', true)).toBe(true);
    expect(await store.setDone(id, s1, true)).toBe(true);
    expect(await store.setDone(id, s1, true)).toBe(false);
    const after = await store.readScene(id, s1);
    expect(after.body).toBe('Words of one.');
    expect(after.meta).toEqual({ ...before.meta, labels: ['rework'], done: true, updated: after.meta.updated });
    expect((await store.sceneIndex(id)).find((e) => e.id === s1)).toMatchObject({ labels: ['rework'], done: true });
  });

  it('setLabel, setDone and setFolderLabelNote throw NotFoundError for a node that is gone, writing nothing', async () => {
    const { store, id, s1 } = await book();
    await store.trash(id, s1);
    await expect(store.setLabel(id, s1, 'rework', true)).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.setDone(id, 'gone00000000', true)).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.setFolderLabelNote(id, 'gone00000000', 'rework', 'x')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('setFolderLabelNote trims, removes an empty note, and keeps the note when the label is taken off', async () => {
    const { store, id, ch } = await book();
    await store.setLabel(id, ch, 'sent-for-proofreading', true);
    expect(await store.setFolderLabelNote(id, ch, 'sent-for-proofreading', '  sent to Anna 3 March ')).toBe(true);
    expect(await store.setFolderLabelNote(id, ch, 'sent-for-proofreading', 'sent to Anna 3 March')).toBe(false);
    expect((await folder(store, id, ch)).labelNotes).toEqual({ 'sent-for-proofreading': 'sent to Anna 3 March' });
    await store.setLabel(id, ch, 'sent-for-proofreading', false);
    expect((await folder(store, id, ch)).labelNotes).toEqual({ 'sent-for-proofreading': 'sent to Anna 3 March' });
    await store.setFolderLabelNote(id, ch, 'sent-for-proofreading', ' ');
    expect('labelNotes' in (await folder(store, id, ch))).toBe(false);
  });

  it('removeLabel takes the label and its notes off every folder in the same write; scene files keep the id, not shown', async () => {
    const { store, id, ch, s1 } = await book();
    const sub = await store.createFolder(id, ch, 'Inner', 'chapter');
    await store.setLabel(id, ch, 'rework', true);
    await store.setLabel(id, sub, 'rework', true);
    await store.setLabel(id, sub, 'needs-review', true);
    await store.setFolderLabelNote(id, sub, 'rework', 'why');
    await store.setLabel(id, s1, 'rework', true);
    const rev = async () => (await store.syncSnapshot(id)).files.find((f) => f.path === 'project.json')!.localRev;
    const r0 = await rev();
    expect(await store.removeLabel(id, 'rework')).toBe(true);
    expect(await rev()).toBe(r0 + 1);
    const m = await store.loadManifest(id);
    expect(labelsOf(m).map((l) => l.id)).toEqual(['needs-review', 'sent-for-proofreading']);
    const top = m.binder[0] as Extract<BinderNode, { type: 'folder' }>;
    expect('labels' in top).toBe(false);
    const inner = top.children.find((c) => c.id === sub) as Extract<BinderNode, { type: 'folder' }>;
    expect(inner.labels).toEqual(['needs-review']);
    expect('labelNotes' in inner).toBe(false);
    expect((await store.readScene(id, s1)).meta.labels).toEqual(['rework']);
    expect(await store.removeLabel(id, 'rework')).toBe(false);
  });

  it('the scene index reads labels and done; a row written by an older version is read again from its file', async () => {
    const { store, id, s1 } = await book();
    await store.setLabel(id, s1, 'rework', true);
    // An older version indexes the scene without the new fields.
    await store.db.sceneIndex.update([id, s1], { labels: undefined, done: undefined });
    const row = (await store.sceneIndex(id)).find((e) => e.id === s1)!;
    expect(row).toMatchObject({ labels: ['rework'], done: false });
    expect((await store.db.sceneIndex.get([id, s1]))!.labels).toEqual(['rework']);
  });
});

describe('ProjectStore sections and note pages', () => {
  async function book() {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const ch = await store.createFolder(m.id, null, 'Chapter one', 'chapter');
    const s1 = await store.createScene(m.id, ch, 'One');
    await store.writeScene(m.id, s1, 'Words of one.\n\nSecond paragraph.');
    return { store, id: m.id, ch, s1: s1.id };
  }

  it('a section is a folder with level section, and takes scenes', async () => {
    const { store, id, ch, s1 } = await book();
    const sec = await store.createFolder(id, ch, 'Untitled section', 'section');
    await store.updateBinder(id, (b) => moveNode(b, s1, sec, 0));
    const m = await store.loadManifest(id);
    const top = m.binder[0] as Extract<BinderNode, { type: 'folder' }>;
    expect(top.children).toEqual([{ id: sec, type: 'folder', title: 'Untitled section', level: 'section', children: [{ id: s1, type: 'scene' }] }]);
  });

  it('createScene can make a note page; the index says so', async () => {
    const { store, id, ch } = await book();
    const note = await store.createScene(id, ch, 'Untitled note', 'note');
    expect(note.page).toBe('note');
    expect(parseSceneFile((await store.listFiles(id)).find((f) => f.path.endsWith(`${note.id}.md`))!.text).meta.page).toBe('note');
    const row = (await store.sceneIndex(id)).find((e) => e.id === note.id)!;
    expect(row.page).toBe('note');
    expect((await store.sceneIndex(id)).find((e) => e.page === 'text')).toBeTruthy();
  });

  it('setPageKind turns a scene into a note page and back; text and card never change', async () => {
    const { store, id, s1 } = await book();
    const before = await store.readScene(id, s1);
    expect(await store.setPageKind(id, s1, 'note')).toBe(true);
    expect(await store.setPageKind(id, s1, 'note')).toBe(false);
    const note = await store.readScene(id, s1);
    expect(note.body).toBe(before.body);
    expect(note.meta).toEqual({ ...before.meta, page: 'note', updated: note.meta.updated });
    expect((await store.sceneIndex(id)).find((e) => e.id === s1)).toMatchObject({ page: 'note', words: 5 });
    expect(await store.setPageKind(id, s1, 'text')).toBe(true);
    const back = await store.readScene(id, s1);
    expect(back.body).toBe(before.body);
    expect('page' in back.meta).toBe(false);
    expect((await store.sceneIndex(id)).find((e) => e.id === s1)!.page).toBe('text');
  });

  it('setSceneTitle gives a scene a new title, text untouched; the same title writes nothing; a gone scene throws', async () => {
    const { store, id, s1 } = await book();
    const before = await store.readScene(id, s1);
    expect(await store.setSceneTitle(id, s1, 'Slack water')).toBe(true);
    expect(await store.setSceneTitle(id, s1, 'Slack water')).toBe(false);
    const after = await store.readScene(id, s1);
    expect(after.body).toBe(before.body);
    expect(after.meta).toEqual({ ...before.meta, title: 'Slack water', updated: after.meta.updated });
    expect((await store.sceneIndex(id)).find((e) => e.id === s1)!.title).toBe('Slack water');
    await store.trash(id, s1);
    await expect(store.setSceneTitle(id, s1, 'Gone')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('setPageKind throws NotFoundError for a scene that is gone', async () => {
    const { store, id, s1 } = await book();
    await store.trash(id, s1);
    await expect(store.setPageKind(id, s1, 'note')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('an index row written by a version that knows labels but not page is read again from its file', async () => {
    const { store, id, s1 } = await book();
    await store.setPageKind(id, s1, 'note');
    await store.db.sceneIndex.update([id, s1], { page: undefined });
    expect((await store.sceneIndex(id)).find((e) => e.id === s1)!.page).toBe('note');
    expect((await store.db.sceneIndex.get([id, s1]))!.page).toBe('note');
  });
});

describe('ProjectStore notes (step 5b)', () => {
  const event = (id: string, more: Partial<NoteEvent> = {}): NoteEvent => ({
    id,
    kind: 'note',
    note: id,
    target: null,
    on: '',
    source: 'writer',
    at: '2026-12-06T09:00:00.000Z',
    text: 'Is the light on?',
    ...more,
  });

  it('addNoteEvent writes only notes/<id>.md, dirty at localRev 1, as the note file format writes it', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const before = await store.db.files.where('projectId').equals(m.id).toArray();
    const e = event('k3v9q2m8x1ab');
    await store.addNoteEvent(m.id, e);
    const after = await store.db.files.where('projectId').equals(m.id).toArray();
    expect(after.filter((r) => r.path !== notePath(e.id))).toEqual(before);
    expect(await store.db.files.get([m.id, notePath(e.id)])).toEqual({
      projectId: m.id,
      path: 'notes/k3v9q2m8x1ab.md',
      text: serializeNoteFile(e),
      localRev: 1,
      remoteRev: null,
      dirty: true,
      baseText: null,
      pushing: null,
      at: expect.any(Number),
    });
    expect(await store.db.sceneIndex.where('projectId').equals(m.id).count()).toBe(0);
  });

  it('writing a note path that exists throws NoteExistsError and leaves the file as it was', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    await store.addNoteEvent(m.id, event('k3v9q2m8x1ab'));
    await store.markPushed(m.id, notePath('k3v9q2m8x1ab'), 1, 'rev-1', serializeNoteFile(event('k3v9q2m8x1ab')));
    const row = await store.db.files.get([m.id, notePath('k3v9q2m8x1ab')]);
    await expect(store.addNoteEvent(m.id, event('k3v9q2m8x1ab', { text: 'other words' }))).rejects.toBeInstanceOf(NoteExistsError);
    expect(await store.db.files.get([m.id, notePath('k3v9q2m8x1ab')])).toEqual(row);
  });

  it('addNoteEvent refuses a malformed event and writes nothing (Task 2 M1)', async () => {
    const { store } = await fresh();
    const m = await store.createProject('P', 'novel');
    const before = await store.db.files.count();
    for (const bad of [
      event('k3v9q2m8x1ab', { at: 'yesterday' }),
      event('k3v9q2m8x1ab', { at: '2026-02-30T09:00:00.000Z' }),
      event('sub/k3v9q2m8x1ab'),
      event('k3v9q2m8x1ab', { note: 'aaaaaaaaaaaa' }),
    ]) {
      await expect(store.addNoteEvent(m.id, bad)).rejects.toThrow();
    }
    expect(await store.db.files.count()).toBe(before);
  });

  it('addNoteEvent refuses a book that does not exist', async () => {
    const { store } = await fresh();
    await expect(store.addNoteEvent('nobook', event('k3v9q2m8x1ab'))).rejects.toBeInstanceOf(NotFoundError);
    expect(await store.db.files.count()).toBe(0);
  });

  it('listNoteFiles returns only that book’s notes/ rows, read or not', async () => {
    const { store } = await fresh();
    const a = await store.createProject('A', 'novel');
    const b = await store.createProject('B', 'novel');
    await createSceneWith(store, a.id, 'S', 'text');
    await store.addNoteEvent(a.id, event('aaaaaaaaaaaa'));
    await store.addNoteEvent(a.id, event('bbbbbbbbbbbb'));
    await store.addNoteEvent(b.id, event('cccccccccccc'));
    await store.writeRawFile(a.id, notePath('broken000000'), 'no front matter');
    const listed = await store.listNoteFiles(a.id);
    expect(listed.map((f) => f.path).sort()).toEqual([notePath('aaaaaaaaaaaa'), notePath('bbbbbbbbbbbb'), notePath('broken000000')]);
    expect(listed.find((f) => f.path === notePath('aaaaaaaaaaaa'))!.text).toBe(serializeNoteFile(event('aaaaaaaaaaaa')));
    expect(await store.listNoteFiles(b.id)).toEqual([{ path: notePath('cccccccccccc'), text: serializeNoteFile(event('cccccccccccc')) }]);
    expect(await store.listNoteFiles('nobook')).toEqual([]);
  });

  it('deleting a book removes its note rows, and no other book’s', async () => {
    const { store } = await fresh();
    const a = await store.createProject('A', 'novel');
    const b = await store.createProject('B', 'novel');
    await store.addNoteEvent(a.id, event('aaaaaaaaaaaa'));
    await store.addNoteEvent(b.id, event('cccccccccccc'));
    await store.deleteProject(a.id);
    expect(await store.listNoteFiles(a.id)).toEqual([]);
    expect(await store.db.files.where('projectId').equals(a.id).count()).toBe(0);
    expect(await store.listNoteFiles(b.id)).toHaveLength(1);
  });
});

async function createSceneWith(store: ProjectStore, projectId: string, title: string, body: string) {
  const meta = await store.createScene(projectId, null, title);
  await store.writeScene(projectId, meta, body);
  return meta;
}
