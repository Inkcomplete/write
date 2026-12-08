// The sync engine with a screenplay book (scenes are manuscript/<id>.fountain, the trash keeps the
// extension). The step 2 trash and deletion scenarios, the round 2 text-loss scenarios, the
// front-matter guard (preflight F8) and the format 2 guard (F1), each run on a screenplay.
import { describe, it, expect } from 'vitest';
import { takeUnkept } from '../testing/keepGuard';
import { zipSync, strToU8 } from 'fflate';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { OfflineError, type ProjectRef, type StorageProvider } from '../storage/types';
import { serializeSceneFile } from '../project/sceneFile';
import { sceneIds } from '../project/binder';
import { UnsupportedVersionError, createManifest, serializeManifest } from '../project/manifest';
import type { ProjectKind, SceneMeta } from '../project/types';
import { GDriveProvider } from '../storage/gdriveProvider';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { importZip } from '../io/zip';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';

async function resolve(store: ProjectStore, projectId: string, path: string, choice: 'local' | 'remote' | 'both') {
  const c = (await store.listConflicts(projectId)).find((x) => x.path === path)!;
  return store.resolveConflict(projectId, path, choice, { localText: c.localText, remoteRev: c.remoteRev });
}

/** A MemoryProvider that counts calls and can step in before every call or the nth write. */
class TestProvider extends MemoryProvider {
  writes = 0;
  removes = 0;
  hook: ((op: string, path?: string) => Promise<void> | void) | null = null;
  onWrite: { at: number; run: () => Promise<void> | void } | null = null;

  override async list(project: ProjectRef) {
    await this.hook?.('list');
    return super.list(project);
  }

  override async read(project: ProjectRef, path: string) {
    await this.hook?.('read', path);
    return super.read(project, path);
  }

  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    await this.hook?.('write', path);
    this.writes++;
    if (this.onWrite && this.onWrite.at === this.writes) {
      const { run } = this.onWrite;
      this.onWrite = null;
      await run();
    }
    return super.write(project, path, text, ifRevision);
  }

  override async remove(project: ProjectRef, path: string, ifRevision: string) {
    await this.hook?.('remove', path);
    this.removes++;
    return super.remove(project, path, ifRevision);
  }
}

interface Device {
  store: ProjectStore;
  provider: TestProvider;
}

let n = 0;
async function device(backing: MemoryBacking): Promise<Device> {
  const store = new ProjectStore(`sync-script-${Date.now()}-${n++}`);
  await store.open();
  return { store, provider: new TestProvider(backing) };
}

const scenePath = (id: string) => `manuscript/${id}.fountain`;
const trashPath = (id: string) => `trash/${id}.fountain`;
const opening = (i: number) => `INT. DOCK ${i} - NIGHT\n\nOpening words of scene ${i}.\n`;

/** Device A with a linked screenplay of `scenes` scenes; device B has opened it. */
async function twoDevices(scenes = 2, kind: ProjectKind = 'screenplay') {
  const backing: MemoryBacking = new Map();
  const A = await device(backing);
  const B = await device(backing);
  const m = await A.store.createProject('Harbour Lights', kind);
  const metas: SceneMeta[] = [];
  for (let i = 0; i < scenes; i++) {
    const s = await A.store.createScene(m.id, null, `Scene ${i + 1}`);
    await A.store.writeScene(m.id, s, opening(i + 1));
    metas.push(s);
  }
  const ref = (await linkProject(A.store, A.provider, m.id)).ref;
  await openRemoteProject(B.store, B.provider, ref);
  const sync = (d: Device) => syncOnce(d.store, d.provider, m.id);
  const remoteFiles = () => backing.get(ref.id)!.files;
  return { backing, A, B, id: m.id, ref, metas, sync, remoteFiles };
}

const sorted = (files: { path: string; text: string }[]) => [...files].sort((a, b) => a.path.localeCompare(b.path));
const body = async (d: Device, projectId: string, sceneId: string) => (await d.store.readScene(projectId, sceneId)).body;
const row = (d: Device, projectId: string, path: string) => d.store.db.files.get([projectId, path]);
const binderScenes = async (d: Device, projectId: string) => sceneIds((await d.store.loadManifest(projectId)).binder);
const noMarkdownScenes = async (d: Device, projectId: string) =>
  expect((await d.store.filePaths(projectId)).filter((p) => /^(manuscript|trash)\/.*\.md$/.test(p))).toEqual([]);

describe('syncEngine with a screenplay', () => {
  it('link on A, open on B: B has the same .fountain files, binder and format 2', async () => {
    const { A, B, id, metas, remoteFiles } = await twoDevices();
    expect([...remoteFiles().keys()].sort()).toEqual([...metas.map((m) => scenePath(m.id)), 'project.json'].sort());
    expect(sorted(await B.store.listFiles(id))).toEqual(sorted(await A.store.listFiles(id)));
    expect(await binderScenes(B, id)).toEqual(metas.map((m) => m.id));
    expect((await B.store.loadManifest(id)).formatVersion).toBe(2);
    expect(await body(B, id, metas[0]!.id)).toBe(opening(1));
  });

  it('an edit on A reaches B; edits to the same scene on both sides become a conflict and no text is lost', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'A text.\n');
    await sync(A);
    await sync(B);
    expect(await body(B, id, metas[0]!.id)).toBe('A text.\n');
    await A.store.writeScene(id, metas[1]!, 'A again.\n');
    await B.store.writeScene(id, metas[1]!, 'B again.\n');
    await sync(A);
    expect(await sync(B)).toMatchObject({ conflicts: 1 });
    const [c] = await B.store.listConflicts(id);
    expect(c!.path).toBe(scenePath(metas[1]!.id));
    expect(c!.remoteText).toContain('A again.');
    expect(await body(B, id, metas[1]!.id)).toBe('B again.\n');
  });

  it('scenes added on both sides end in both binders, as .fountain files', async () => {
    const { A, B, id, sync } = await twoDevices(0);
    const a = await A.store.createScene(id, null, 'From A');
    const b = await B.store.createScene(id, null, 'From B');
    await sync(A);
    await sync(B);
    await sync(A);
    for (const d of [A, B]) {
      expect(new Set(await binderScenes(d, id))).toEqual(new Set([a.id, b.id]));
      await noMarkdownScenes(d, id);
    }
  });

  it('a scene trashed on A disappears from B manuscript and appears in B trash as .fountain', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    await sync(A);
    expect(remoteFiles().has(scenePath(sceneId))).toBe(false);
    expect(remoteFiles().has(trashPath(sceneId))).toBe(true);
    await sync(B);
    expect(await row(B, id, scenePath(sceneId))).toBeUndefined();
    expect((await row(B, id, trashPath(sceneId)))!.text).toContain('Opening words of scene 1.');
    expect(await binderScenes(B, id)).toEqual([metas[1]!.id]);
    expect((await B.store.sceneIndex(id)).map((e) => e.id)).toEqual([metas[1]!.id]);
    expect(await sync(A)).toMatchObject({ pushed: 0 });
    expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
  });

  it('a scene trashed on A but edited on B comes back on A with the edit', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    await sync(A);
    await B.store.writeScene(id, metas[0]!, 'B kept writing.\n');
    await sync(B);
    expect(await body(B, id, sceneId)).toBe('B kept writing.\n');
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('B kept writing.');
    await sync(A);
    expect(await body(A, id, sceneId)).toBe('B kept writing.\n');
    expect(await binderScenes(A, id)).toContain(sceneId);
    expect(await sync(B)).toMatchObject({ pushed: 0 });
    expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
  });

  it('a scene edited on B and synced before A trashed it comes back on A with the edit', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const sceneId = metas[0]!.id;
    await B.store.writeScene(id, metas[0]!, 'B kept writing.\n');
    await sync(B);
    await A.store.trash(id, sceneId);
    await sync(A);
    expect(await body(A, id, sceneId)).toBe('B kept writing.\n');
    expect(await binderScenes(A, id)).toContain(sceneId);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    await sync(B);
    expect(await binderScenes(B, id)).toContain(sceneId);
  });

  it('a file written again at a path deleted here wins over the deletion', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    const text = (await row(A, id, path))!.text;
    await A.store.trash(id, metas[0]!.id);
    await A.store.writeRawFile(id, path, text.replace('Opening words', 'Restored words'));
    await A.store.updateBinder(id, (b) => [...b, { id: metas[0]!.id, type: 'scene' }]);
    await sync(A);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(remoteFiles().get(path)!.text).toContain('Restored words');
  });

  it('a scene the other device dropped from the binder while this device edited it stays in the binder', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const sceneId = metas[0]!.id;
    await B.store.writeScene(id, metas[0]!, 'B kept writing.\n');
    await A.store.updateBinder(id, (b) => b.filter((node) => node.id !== sceneId));
    await sync(A);
    await sync(B);
    expect(await binderScenes(B, id)).toContain(sceneId);
    await sync(A);
    expect(await binderScenes(A, id)).toContain(sceneId);
  });

  it('a remote folder emptied by hand: every file is pushed again and nothing is deleted locally', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const before = sorted(await A.store.listFiles(id));
    remoteFiles().clear();
    expect(await sync(A)).toMatchObject({ pulled: 0, pushed: before.length, outcome: 'ok' });
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(await binderScenes(A, id)).toEqual(metas.map((m) => m.id));
    expect(sorted([...remoteFiles()].map(([path, f]) => ({ path, text: f.text })))).toEqual(before);
  });

  it('one scene file deleted remotely by hand is pushed again and stays in the binder', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    remoteFiles().delete(path);
    expect(await sync(A)).toMatchObject({ pushed: 1, pulled: 0 });
    expect(await binderScenes(A, id)).toContain(metas[0]!.id);
    expect(remoteFiles().get(path)!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect(await body(B, id, metas[0]!.id)).toBe(opening(1));
  });

  it('a trashed scene is removed remotely only after its trash copy is there: a pass stopped at the first write loses nothing', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    A.provider.hook = (op) => {
      if (op === 'write') A.provider.setOffline(true);
    };
    expect(await sync(A)).toMatchObject({ outcome: 'offline' });
    A.provider.hook = null;
    A.provider.setOffline(false);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect(await body(B, id, sceneId)).toBe(opening(1));
    await sync(A);
    expect(remoteFiles().has(scenePath(sceneId))).toBe(false);
    expect(remoteFiles().get(trashPath(sceneId))!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect((await row(B, id, trashPath(sceneId)))!.text).toContain('Opening words of scene 1.');
    expect(await row(B, id, scenePath(sceneId))).toBeUndefined();
  });

  it('a scene is not removed remotely while its trash copy failed to arrive', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    A.provider.onWrite = {
      at: A.provider.writes + 1,
      run: () => void remoteFiles().set(trashPath(sceneId), { text: 'other', revision: 'o1', modified: '' }),
    };
    await sync(A);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('Opening words of scene 1.');
    expect((await A.store.syncSnapshot(id)).tombstones).toHaveLength(1);
  });

  it('a deletion kept by resolving a conflict is carried out remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await B.store.writeScene(id, metas[0]!, 'B text.\n');
    await sync(B);
    await A.store.writeScene(id, metas[0]!, 'A text.\n');
    await sync(A);
    await A.store.trash(id, metas[0]!.id);
    await resolve(A.store, id, path, 'local');
    await A.store.db.files.delete([id, trashPath(metas[0]!.id)]);
    takeUnkept(); // the test takes the trash copy away itself, as no code path does
    await sync(A);
    expect(remoteFiles().has(path)).toBe(false);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a clean scene with a trash copy of its own is pushed again, not deleted, when the remote folder is emptied', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    const text = (await row(A, id, scenePath(sceneId)))!.text;
    await A.store.trash(id, sceneId);
    await sync(A);
    await A.store.writeRawFile(id, scenePath(sceneId), text);
    await A.store.updateBinder(id, (b) => [...b, { id: sceneId, type: 'scene' }]);
    await sync(A);
    const before = sorted(await A.store.listFiles(id));
    remoteFiles().clear();
    await sync(A);
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toBe(text);
  });

  async function staleTrash() {
    const t = await twoDevices();
    const { A, B, id, metas, sync } = t;
    await A.store.writeScene(id, metas[0]!, 'T2 newer words.\n');
    await sync(A);
    await B.store.trash(id, metas[0]!.id);
    await sync(B);
    return t;
  }

  it('a scene removed remotely by hand is not deleted because an older trash copy of it is around', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await staleTrash();
    const X = metas[0]!;
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await body(A, id, X.id)).toBe('T2 newer words.\n');
    expect(await body(B, id, X.id)).toBe('T2 newer words.\n');
    expect(remoteFiles().get(trashPath(X.id))!.text).toContain('Opening words of scene 1.');
    remoteFiles().delete(scenePath(X.id));
    // Since step 8 A, which pulled the trash copy after it wrote T2, takes the removal for a trashing
    // (the copy and the removal can come in different passes) and keeps its text in the trash and as a
    // version; B, which made that trash copy, pushes the scene again, and A gets it back.
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    for (const d of [A, B]) expect(await body(d, id, X.id)).toBe('T2 newer words.\n');
    expect(remoteFiles().get(scenePath(X.id))!.text).toContain('T2 newer words.');
  });

  it("a trashed scene is not removed remotely while this device's trash copy conflicts with the remote one", async () => {
    const { A, B, id, metas, sync, remoteFiles } = await staleTrash();
    const X = metas[0]!;
    const trash = trashPath(X.id);
    await A.store.writeScene(id, X, 'T3 newest words.\n');
    await A.store.trash(id, X.id);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    expect((await A.store.listConflicts(id)).map((c) => c.path)).toEqual([trash]);
    expect(remoteFiles().get(scenePath(X.id))!.text).toContain('T2 newer words.');
    await sync(B);
    expect(await body(B, id, X.id)).toBe('T2 newer words.\n');
    await resolve(A.store, id, trash, 'remote');
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    for (const d of [A, B]) {
      expect((await d.store.listFiles(id)).some((f) => f.path.startsWith('trash/') && f.text.includes('T3 newest words.'))).toBe(true);
      await noMarkdownScenes(d, id);
    }
    expect([...remoteFiles().values()].some((f) => f.text.includes('T3 newest words.'))).toBe(true);
  });

  const everywhereHas = async (devices: Device[], projectId: string, remote: Map<string, { text: string }>, words: string) => [
    ...(await Promise.all(devices.map(async (d) => (await d.store.listFiles(projectId)).some((f) => f.text.includes(words))))),
    [...remote.values()].some((f) => f.text.includes(words)),
  ];

  // The two text-loss scenarios found in step 2's round 2 review.
  it('a scene edited and trashed, brought back with older text and trashed again keeps the edited text', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'T2 edited then trashed.\n');
    await A.store.trash(id, X.id);
    A.provider.hook = (op) => {
      if (op === 'remove') throw new OfflineError('off');
    };
    await sync(A);
    A.provider.hook = null;
    for (let i = 0; i < 2; i++) {
      await sync(B);
      await sync(A);
    }
    await A.store.trash(id, X.id).catch(() => undefined);
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await everywhereHas([A, B], id, remoteFiles(), 'T2 edited then trashed.')).toEqual([true, true, true]);
    for (const d of [A, B]) await noMarkdownScenes(d, id);
  });

  it('a newer local text is kept in the trash when a trash copy with other text arrives for a scene removed remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'T2 newer words.\n');
    await sync(A);
    await B.store.trash(id, X.id);
    remoteFiles().delete(scenePath(X.id));
    await sync(B);
    await sync(A);
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await everywhereHas([A, B], id, remoteFiles(), 'T2 newer words.')).toEqual([true, true, true]);
    expect(await A.store.listConflicts(id)).toEqual([]);
    for (const d of [A, B]) await noMarkdownScenes(d, id);
  });

  it('a conflict holding the only copy of the other text is kept when the path is pushed again', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A text.\n');
    await B.store.writeScene(id, metas[0]!, 'B text.\n');
    await sync(A);
    expect(await sync(B)).toMatchObject({ conflicts: 1 });
    remoteFiles().delete(path);
    await sync(B);
    await sync(A);
    expect(await body(A, id, metas[0]!.id)).toBe('B text.\n');
    const conflicts = await B.store.listConflicts(id);
    expect(conflicts.map((c) => c.path)).toEqual([path]);
    expect(conflicts[0]!.remoteText).toContain('A text.');
  });

  it('a conflict is retired when the other device then trashes the scene; the local text is pushed back', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const s = metas[0]!;
    await A.store.writeScene(id, s, 'A text.\n');
    await B.store.writeScene(id, s, 'B text.\n');
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    await B.store.trash(id, s.id);
    await sync(B);
    await sync(A);
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(remoteFiles().get(scenePath(s.id))!.text).toContain('A text.');
    expect(remoteFiles().get(trashPath(s.id))!.text).toContain('B text.');
    expect(await body(A, id, s.id)).toBe('A text.\n');
  });

  it('"keep it removed" keeps the other device\'s text in the trash (as .fountain) and on remote, while the scene is removed remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    const path = scenePath(sceneId);
    await B.store.writeScene(id, metas[0]!, 'B text only.\n');
    await sync(B);
    await A.store.writeScene(id, metas[0]!, 'A text.\n');
    await sync(A);
    await A.store.trash(id, sceneId);
    await resolve(A.store, id, path, 'local');
    await sync(A);
    await sync(A);
    expect(remoteFiles().has(path)).toBe(false);
    const remoteTrash = [...remoteFiles()].filter(([p]) => p.startsWith('trash/'));
    expect(remoteTrash.some(([p, f]) => p.endsWith('.fountain') && f.text.includes('B text only.') && f.text.includes('(other device)'))).toBe(true);
  });

  it('Keep both on a .fountain conflict gives a second .fountain scene on both devices', async () => {
    const { A, B, id, metas, sync } = await twoDevices(1);
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A text.\n');
    await B.store.writeScene(id, metas[0]!, 'B text.\n');
    await sync(A);
    await sync(B);
    await resolve(B.store, id, path, 'both');
    await sync(B);
    await sync(A);
    for (const d of [A, B]) {
      const ids = await binderScenes(d, id);
      expect(ids).toHaveLength(2);
      expect(new Set(await Promise.all(ids.map((s) => body(d, id, s))))).toEqual(new Set(['A text.\n', 'B text.\n']));
      await noMarkdownScenes(d, id);
    }
  });

  it('openRemoteProject drops binder entries whose file is not in the folder, and keeps every .fountain scene', async () => {
    const { A, id, ref, backing, remoteFiles, metas } = await twoDevices();
    const s = await A.store.createScene(id, null, 'Lost');
    await syncOnce(A.store, A.provider, id);
    remoteFiles().delete(scenePath(s.id));
    const C = await device(backing);
    await openRemoteProject(C.store, C.provider, ref);
    expect(await binderScenes(C, id)).toEqual(metas.map((m) => m.id));
  });

  it('a scene file that arrives without its manifest is added to the binder on a later pass', async () => {
    const { A, B, id, sync } = await twoDevices();
    const s = await B.store.createScene(id, null, 'Orphan');
    await B.store.writeScene(id, s, 'Orphan words.\n');
    B.provider.hook = (op, path) => {
      if (op === 'write' && path === 'project.json') B.provider.setOffline(true);
    };
    expect(await sync(B)).toMatchObject({ outcome: 'offline' });
    await sync(A);
    expect(await row(A, id, scenePath(s.id))).toBeDefined();
    await sync(A);
    expect(await binderScenes(A, id)).toContain(s.id);
    expect(await body(A, id, s.id)).toBe('Orphan words.\n');
  });

  it('running syncOnce twice with no changes does zero provider writes', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Once.\n');
    await sync(A);
    await sync(B);
    const before = [A.provider.writes, A.provider.removes, B.provider.writes, B.provider.removes];
    for (let i = 0; i < 2; i++) {
      expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
      expect(await sync(B)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    }
    expect([A.provider.writes, A.provider.removes, B.provider.writes, B.provider.removes]).toEqual(before);
  });

  describe('the front-matter guard (preflight F8)', () => {
    it('a .fountain file arriving without front matter over a clean scene becomes a conflict, never a pull: the card is kept', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      await A.store.writeScene(id, { ...metas[0]!, synopsis: 'The boats', labels: ['rework'], done: true }, opening(1));
      await sync(A);
      const path = scenePath(metas[0]!.id);
      // A desktop Fountain app opened the folder and saved the file without the --- block.
      remoteFiles().set(path, { text: 'INT. DOCK 1 - NIGHT\n\nRewritten elsewhere.\n', revision: 'n1', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 1, pulled: 0 });
      expect(await sync(A)).toMatchObject({ conflicts: 0, pulled: 0 });
      const { meta, body: text } = await A.store.readScene(id, metas[0]!.id);
      expect(meta).toMatchObject({ synopsis: 'The boats', labels: ['rework'], done: true });
      expect(text).toBe(opening(1));
      expect((await A.store.listConflicts(id))[0]).toMatchObject({ path, remoteText: 'INT. DOCK 1 - NIGHT\n\nRewritten elsewhere.\n' });
    });

    it('the same for a .fountain trash copy', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      await A.store.trash(id, metas[0]!.id);
      await sync(A);
      const trash = trashPath(metas[0]!.id);
      remoteFiles().set(trash, { text: 'No card here.\n', revision: 't9', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 1 });
      expect((await row(A, id, trash))!.text).toContain('Opening words of scene 1.');
    });
  });

  describe('the marks-only merge, labels, sections, note pages and the plot grid', () => {
    it('a scene marked differently on each device, with the same text, merges its marks without a conflict', async () => {
      const { A, B, id, sync, metas, remoteFiles } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setLabel(id, scene, 'rework', true);
      await B.store.setLabel(id, scene, 'needs-review', true);
      await B.store.setDone(id, scene, true);
      await sync(A);
      const r = await sync(B);
      expect(r.conflicts).toBe(0);
      await sync(A);
      for (const d of [A, B]) {
        const { meta, body: text } = await d.store.readScene(id, scene);
        expect(meta.labels).toEqual(['needs-review', 'rework']);
        expect(meta.done).toBe(true);
        expect(text).toBe(opening(1));
      }
      expect(remoteFiles().get(scenePath(scene))!.text).toBe((await row(A, id, scenePath(scene)))!.text);
    });

    it('a scene in a section of a chapter, made a note page, stays where it is and stays .fountain on both devices', async () => {
      const { A, B, id, sync } = await twoDevices(0);
      const chapter = await A.store.createFolder(id, null, 'Act One', 'chapter');
      const section = await A.store.createFolder(id, chapter, 'Morning', 'section');
      const s = await A.store.createScene(id, section, 'Dock');
      const note = await A.store.createScene(id, section, 'Untitled note', 'note');
      await A.store.setPageKind(id, s.id, 'note');
      await A.store.setPageKind(id, s.id, 'text');
      await sync(A);
      await sync(B);
      expect(await row(B, id, scenePath(note.id))).toBeDefined();
      expect((await B.store.readScene(id, note.id)).meta.page).toBe('note');
      expect(await B.store.loadManifest(id)).toEqual(await A.store.loadManifest(id));
      expect((await B.store.sceneIndex(id)).find((e) => e.id === note.id)).toMatchObject({ page: 'note', ext: 'fountain' });
    });

    it('a plot grid note typed on B for a scene A trashed is kept with the scene, and B is told', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      await sync(A);
      const result = await sync(B);
      expect(result.clashes).toEqual(['A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.']);
      await sync(A);
      for (const d of [A, B]) expect((await d.store.loadManifest(id)).cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'Owes Kell.' });
    });

    it('story bible entries in a screenplay stay bible/<id>.md and sync and trash as in a novel', async () => {
      const { A, B, id, sync, remoteFiles } = await twoDevices(1);
      const entry = await A.store.createBibleEntry(id, 'character', 'MARA');
      await A.store.writeBibleEntry(id, entry, 'Keeps the lighthouse.');
      await sync(A);
      await sync(B);
      expect(remoteFiles().has(`bible/${entry.id}.md`)).toBe(true);
      expect((await B.store.readBibleEntry(id, entry.id)).body).toBe('Keeps the lighthouse.');
      await A.store.trashBibleEntry(id, entry.id);
      await sync(A);
      await sync(B);
      expect((await row(B, id, `trash/${entry.id}.md`))!.text).toContain('Keeps the lighthouse.');
      expect(await B.store.bibleIndex(id)).toEqual([]);
    });
  });

  describe('a newer format is refused before anything is pulled (preflight F1)', () => {
    it('a pass of a screenplay whose remote project.json is format 3: nothing pulled, pruned or removed', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const newer = { ...(await A.store.loadManifest(id)), formatVersion: 3, binder: [] };
      remoteFiles().set('project.json', { text: JSON.stringify(newer), revision: 'x3', modified: '' });
      remoteFiles().delete(scenePath(metas[0]!.id));
      const before = sorted(await A.store.listFiles(id));
      expect(await sync(A)).toMatchObject({ pulled: 0, problem: 'remote-format' });
      expect(await binderScenes(A, id)).toEqual(metas.map((m) => m.id));
      expect(sorted(await A.store.listFiles(id)).map((f) => f.path)).toEqual(before.map((f) => f.path));
      expect(A.provider.removes).toBe(0);
    });

    it('format 2 is refused exactly as today’s app refuses it, whenever it is not a screenplay: a pass, openRemoteProject and importZip', async () => {
      // Today's app (4082c3f) refuses every formatVersion above 1 with UnsupportedVersionError; the
      // new code keeps that answer for a format 2 book that is not a screenplay, so the path below
      // is the one an older device takes for a screenplay.
      const { A, id, metas, sync, remoteFiles } = await twoDevices(2, 'novel');
      const asNewer = { ...(await A.store.loadManifest(id)), formatVersion: 2, binder: [] };
      remoteFiles().set('project.json', { text: JSON.stringify(asNewer), revision: 'x2', modified: '' });
      remoteFiles().delete(`manuscript/${metas[0]!.id}.md`);
      const before = sorted(await A.store.listFiles(id));
      expect(await sync(A)).toMatchObject({ pulled: 0, problem: 'remote-format' }); // push-only: the scene removed by hand is pushed again
      expect(sorted(await A.store.listFiles(id))).toEqual(before);
      expect(A.provider.removes).toBe(0);

      const backing: MemoryBacking = new Map();
      const C = await device(backing);
      await C.provider.connect();
      const ref = await C.provider.createProject('Newer');
      const m = { formatVersion: 2, id: 'newernewer01', title: 'Newer', kind: 'novel', binder: [], plotLines: [], cells: {}, beatTemplate: null };
      await C.provider.write(ref, 'project.json', JSON.stringify(m), null);
      await expect(openRemoteProject(C.store, C.provider, ref)).rejects.toBeInstanceOf(UnsupportedVersionError);
      expect(await C.store.listProjects()).toEqual([]);
      const zip = zipSync({ 'project.json': strToU8(JSON.stringify(m)), 'manuscript/aaaaaaaaaaaa.md': strToU8('x') });
      await expect(importZip(C.store, zip)).rejects.toBeInstanceOf(UnsupportedVersionError);
      expect(await C.store.listProjects()).toEqual([]);
    });

    it('openRemoteProject refuses a format 3 book before writing anything', async () => {
      const backing: MemoryBacking = new Map();
      const C = await device(backing);
      await C.provider.connect();
      const ref = await C.provider.createProject('Newer');
      const m = { formatVersion: 3, id: 'newernewer01', title: 'Newer', kind: 'screenplay', binder: [], plotLines: [], cells: {}, beatTemplate: null };
      await C.provider.write(ref, 'project.json', JSON.stringify(m), null);
      await C.provider.write(ref, 'manuscript/aaaaaaaaaaaa.fountain', 'x', null);
      await expect(openRemoteProject(C.store, C.provider, ref)).rejects.toBeInstanceOf(UnsupportedVersionError);
      expect(await C.store.listProjects()).toEqual([]);
    });

    it('importZip refuses a format 3 book before creating one', async () => {
      const store = new ProjectStore(`zip-newer-${Date.now()}-${n++}`);
      await store.open();
      const m = { formatVersion: 3, id: 'newernewer01', title: 'Newer', kind: 'screenplay', binder: [], plotLines: [], cells: {}, beatTemplate: null };
      const zip = zipSync({ 'project.json': strToU8(JSON.stringify(m)), 'manuscript/aaaaaaaaaaaa.fountain': strToU8('x') });
      await expect(importZip(store, zip)).rejects.toBeInstanceOf(UnsupportedVersionError);
      expect(await store.listProjects()).toEqual([]);
    });
  });
});

describe('a novel next to a stray .fountain file', () => {
  it('a .fountain file in a novel’s folder syncs as it is and is never turned into Markdown', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices(1, 'novel');
    const stray = 'manuscript/strayscript01.fountain';
    const meta: SceneMeta = { id: 'strayscript01', title: 'Stray', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
    const text = serializeSceneFile(meta, 'INT. ELSEWHERE\n');
    remoteFiles().set(stray, { text, revision: 's1', modified: '' });
    await sync(A);
    await sync(A);
    expect((await row(A, id, stray))!.text).toBe(text);
    expect(await row(A, id, 'manuscript/strayscript01.md')).toBeUndefined();
    expect((await A.store.readScene(id, 'strayscript01')).ext).toBe('fountain');
    await sync(B);
    expect((await row(B, id, stray))!.text).toBe(text);
  });
});

/** Today's app (4082c3f): its providers list only .md files, so a .fountain file is never seen. */
class OlderAppProvider extends TestProvider {
  override async list(project: ProjectRef) {
    return (await super.list(project)).filter((f) => !f.path.endsWith('.fountain'));
  }
}

describe('a file of the other kind’s extension is never added to the binder (review I2)', () => {
  const strayMeta = (id: string): SceneMeta => ({ id, title: 'Stray', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] });

  for (const [kind, ext] of [['novel', 'fountain'], ['screenplay', 'md']] as const) {
    it(`a ${kind} with a stray .${ext} file: carried untouched, never in the binder, and project.json stays byte-identical`, async () => {
      const { A, B, id, sync, remoteFiles } = await twoDevices(2, kind);
      const stray = `manuscript/strayfile001.${ext}`;
      const text = serializeSceneFile(strayMeta('strayfile001'), 'Some other app’s words.\n');
      remoteFiles().set(stray, { text, revision: 's1', modified: '' });
      const manifest = (await row(A, id, 'project.json'))!.text;
      const remoteManifest = remoteFiles().get('project.json')!;
      for (const d of [A, B, A, B]) await sync(d);
      for (const d of [A, B]) {
        expect((await row(d, id, 'project.json'))!.text).toBe(manifest);
        expect((await row(d, id, stray))!.text).toBe(text);
        expect(await binderScenes(d, id)).not.toContain('strayfile001');
      }
      expect(remoteFiles().get('project.json')).toEqual(remoteManifest);
      expect(remoteFiles().get(stray)!.text).toBe(text);
    });
  }

  for (const [kind, other] of [['novel', 'fountain'], ['screenplay', 'md']] as const) {
    it(`a ${kind}'s binder entry whose only file is .${other} stays in the binder, its file untouched, over passes on two devices (review 1A-rereview 4)`, async () => {
      const backing: MemoryBacking = new Map();
      const A = await device(backing);
      const B = await device(backing);
      const sid = 'onlyother001';
      const path = `manuscript/${sid}.${other}`;
      const text = serializeSceneFile(strayMeta(sid), 'Words in the other kind’s file.\n');
      const manifest = serializeManifest({ ...createManifest('Twin', kind), binder: [{ id: sid, type: 'scene' }] });
      const pid = await importZip(A.store, zipSync({ 'project.json': strToU8(manifest), [path]: strToU8(text) }));
      const ref = (await linkProject(A.store, A.provider, pid)).ref;
      await openRemoteProject(B.store, B.provider, ref);
      for (const d of [A, B, A, B]) await syncOnce(d.store, d.provider, pid);
      for (const d of [A, B]) {
        expect(await binderScenes(d, pid)).toEqual([sid]);
        expect((await row(d, pid, path))!.text).toBe(text);
      }
      expect(backing.get(ref.id)!.files.get(path)!.text).toBe(text);
    });
  }

  it('a novel synced with a device running today’s app, a stray .fountain beside it: stable after one pass each', async () => {
    const backing: MemoryBacking = new Map();
    const N = await device(backing);
    const O: Device = { store: new ProjectStore(`sync-older-${Date.now()}-${n++}`), provider: new OlderAppProvider(backing) };
    await O.store.open();
    const m = await N.store.createProject('The Salt Road', 'novel');
    const s = await N.store.createScene(m.id, null, 'One');
    await N.store.writeScene(m.id, s, 'The river dropped.');
    const ref = (await linkProject(N.store, N.provider, m.id)).ref;
    await openRemoteProject(O.store, O.provider, ref);
    backing.get(ref.id)!.files.set('manuscript/strayfile001.fountain', { text: serializeSceneFile(strayMeta('strayfile001'), 'INT. ELSEWHERE\n'), revision: 's1', modified: '' });
    await syncOnce(N.store, N.provider, m.id);
    await syncOnce(O.store, O.provider, m.id);
    const writes = () => [N.provider.writes, O.provider.writes];
    const before = writes();
    for (let i = 0; i < 3; i++) {
      expect(await syncOnce(N.store, N.provider, m.id)).toMatchObject({ pushed: 0, pulled: 0 });
      expect(await syncOnce(O.store, O.provider, m.id)).toMatchObject({ pushed: 0, pulled: 0 });
    }
    expect(writes()).toEqual(before);
    for (const d of [N, O]) expect(await binderScenes(d, m.id)).toEqual([s.id]);
  });
});

describe('a screenplay over each storage', () => {
  const storages: [string, () => () => Promise<StorageProvider>][] = [
    [
      'a local folder',
      () => {
        const { root } = createFakeDirectory();
        return async () => {
          let saved: DirectoryHandleLike | null = null;
          const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) } });
          await p.connect();
          return p;
        };
      },
    ],
    [
      'Google Drive',
      () => {
        const drive = fakeDrive();
        return async () => {
          const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
          await p.connect();
          return p;
        };
      },
    ],
    [
      'OneDrive',
      () => {
        const graph = fakeGraph();
        return async () => {
          const p = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {} });
          await p.connect();
          return p;
        };
      },
    ],
  ];

  for (const [name, storage] of storages) {
    it(`over ${name}: .fountain scenes are pushed, listed, pulled and trashed`, async () => {
      const connect = storage();
      const make = async () => {
        const store = new ProjectStore(`script-${Date.now()}-${n++}`);
        await store.open();
        return { store, provider: await connect() };
      };
      const A = await make();
      const B = await make();
      const m = await A.store.createProject('Script Book', 'screenplay');
      const one = await A.store.createScene(m.id, null, 'One');
      await A.store.writeScene(m.id, one, opening(1));
      const two = await A.store.createScene(m.id, null, 'Two');
      const ref = (await linkProject(A.store, A.provider, m.id)).ref;
      const listed = async () => (await A.provider.list(ref)).map((f) => f.path).sort();
      expect(await listed()).toEqual([scenePath(one.id), scenePath(two.id), 'project.json'].sort());

      await openRemoteProject(B.store, B.provider, ref);
      expect(await B.store.readScene(m.id, one.id)).toMatchObject({ body: opening(1), ext: 'fountain' });
      expect(sceneIds((await B.store.loadManifest(m.id)).binder)).toEqual([one.id, two.id]);
      await B.store.writeScene(m.id, (await B.store.readScene(m.id, two.id)).meta, 'EXT. QUAY - DAY\n');
      await syncOnce(B.store, B.provider, m.id);
      await syncOnce(A.store, A.provider, m.id);
      expect((await A.store.readScene(m.id, two.id)).body).toBe('EXT. QUAY - DAY\n');

      await A.store.trash(m.id, one.id);
      await syncOnce(A.store, A.provider, m.id);
      expect(await listed()).toEqual([scenePath(two.id), 'project.json', trashPath(one.id)].sort());
      await syncOnce(B.store, B.provider, m.id);
      expect(sceneIds((await B.store.loadManifest(m.id)).binder)).toEqual([two.id]);
      expect((await B.store.listFiles(m.id)).find((f) => f.path === trashPath(one.id))!.text).toContain('Opening words of scene 1.');
      expect(await syncOnce(B.store, B.provider, m.id)).toMatchObject({ pushed: 0, pulled: 0 });
      expect(sorted(await A.store.listFiles(m.id))).toEqual(sorted(await B.store.listFiles(m.id)));
    });
  }
});
