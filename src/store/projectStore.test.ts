import { describe, it, expect, vi, afterEach } from 'vitest';
import { ProjectStore, StorageUnavailableError, NotFoundError } from './projectStore';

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
