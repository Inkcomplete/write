import { describe, it, expect } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AuthRequiredError, OfflineError, type ProjectRef } from '../storage/types';
import { serializeSceneFile } from '../project/sceneFile';
import { moveNode, sceneIds } from '../project/binder';
import type { SceneMeta } from '../project/types';
import { AlreadyHereError, linkProject, openRemoteProject, syncOnce } from './syncEngine';

/** A MemoryProvider that counts mutating calls and can run a hook or fail on the nth write. */
class TestProvider extends MemoryProvider {
  writes = 0;
  removes = 0;
  /** Called before the nth write (1-based) is applied. */
  onWrite: { at: number; run: () => Promise<void> | void } | null = null;

  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    this.writes++;
    if (this.onWrite && this.onWrite.at === this.writes) {
      const { run } = this.onWrite;
      this.onWrite = null;
      await run();
    }
    return super.write(project, path, text, ifRevision);
  }

  /** Called once, after the first read of `path` and before it returns. */
  onRead: { path: string; run: () => Promise<void> } | null = null;

  override async read(project: ProjectRef, path: string) {
    const got = await super.read(project, path);
    if (this.onRead?.path === path) {
      const { run } = this.onRead;
      this.onRead = null;
      await run();
    }
    return got;
  }

  override async remove(project: ProjectRef, path: string, ifRevision: string) {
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
  const store = new ProjectStore(`sync-${Date.now()}-${n++}`);
  await store.open();
  return { store, provider: new TestProvider(backing) };
}

const scenePath = (id: string) => `manuscript/${id}.md`;

/** Device A with a linked book of `scenes` scenes; device B has opened it. */
async function twoDevices(scenes = 2) {
  const backing: MemoryBacking = new Map();
  const A = await device(backing);
  const B = await device(backing);
  const m = await A.store.createProject('The Salt Road', 'novel');
  const metas: SceneMeta[] = [];
  for (let i = 0; i < scenes; i++) {
    const s = await A.store.createScene(m.id, null, `Scene ${i + 1}`);
    await A.store.writeScene(m.id, s, `Opening words of scene ${i + 1}.`);
    metas.push(s);
  }
  const ref = await linkProject(A.store, A.provider, m.id);
  const id = await openRemoteProject(B.store, B.provider, ref);
  const sync = (d: Device) => syncOnce(d.store, d.provider, m.id);
  const remoteFiles = () => backing.get(ref.id)!.files;
  return { backing, A, B, id: m.id, ref, metas, sync, remoteFiles, bId: id };
}

const sorted = (files: { path: string; text: string }[]) => [...files].sort((a, b) => a.path.localeCompare(b.path));
const body = async (d: Device, projectId: string, sceneId: string) => (await d.store.readScene(projectId, sceneId)).body;
const row = (d: Device, projectId: string, path: string) => d.store.db.files.get([projectId, path]);
const binderScenes = async (d: Device, projectId: string) => sceneIds((await d.store.loadManifest(projectId)).binder);

describe('syncEngine', () => {
  it('link on A, open on B: B has the same files and binder', async () => {
    const { A, B, id, bId, ref, remoteFiles } = await twoDevices();
    expect(bId).toBe(id);
    expect(sorted(await B.store.listFiles(id))).toEqual(sorted(await A.store.listFiles(id)));
    expect((await B.store.loadManifest(id)).binder).toEqual((await A.store.loadManifest(id)).binder);
    expect(await B.store.sceneIndex(id)).toHaveLength(2);
    expect(await B.store.getBinding(id)).toEqual({ provider: 'local', ref });
    expect(await A.store.getBinding(id)).toEqual({ provider: 'local', ref });
    for (const d of [A, B]) {
      for (const f of (await d.store.syncSnapshot(id)).files) {
        expect(f).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(f.path)!.revision });
      }
    }
    expect([...remoteFiles().keys()].sort()).toEqual((await A.store.listFiles(id)).map((f) => f.path).sort());
  });

  it('openRemoteProject refuses a book that is already on this device', async () => {
    const { B, ref } = await twoDevices();
    await expect(openRemoteProject(B.store, B.provider, ref)).rejects.toBeInstanceOf(AlreadyHereError);
  });

  it('linkProject refuses a book that is already linked', async () => {
    const { A, id } = await twoDevices();
    await expect(linkProject(A.store, A.provider, id)).rejects.toThrow();
  });

  it('linking a book that was linked before pushes everything to the new folder and deletes nothing locally', async () => {
    const { A, id, backing, ref } = await twoDevices();
    const before = sorted(await A.store.listFiles(id));
    await A.store.clearBinding(id);
    const ref2 = await linkProject(A.store, A.provider, id);
    expect(ref2.id).not.toBe(ref.id);
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ pushed: 0, pulled: 0, outcome: 'ok' });
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    // A third device opening the new folder gets the whole book.
    const C = await device(backing);
    const cId = await openRemoteProject(C.store, C.provider, ref2);
    expect(sorted(await C.store.listFiles(cId))).toEqual(before);
  });

  it('an edit on A reaches B after A syncs then B syncs', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'The tide came in.');
    expect(await sync(A)).toMatchObject({ pushed: 1, outcome: 'ok' });
    expect(await sync(B)).toMatchObject({ pulled: 1, pushed: 0, conflicts: 0, outcome: 'ok' });
    expect(await body(B, id, metas[0]!.id)).toBe('The tide came in.');
    expect(await row(B, id, scenePath(metas[0]!.id))).toMatchObject({ dirty: false });
  });

  it('edits to different scenes on A and B both survive', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'A wrote this.');
    await B.store.writeScene(id, metas[1]!, 'B wrote this.');
    await sync(A);
    expect(await sync(B)).toMatchObject({ pushed: 1, pulled: 1, conflicts: 0 });
    await sync(A);
    for (const d of [A, B]) {
      expect(await body(d, id, metas[0]!.id)).toBe('A wrote this.');
      expect(await body(d, id, metas[1]!.id)).toBe('B wrote this.');
    }
  });

  it('edits to the same scene on A and B: B records a conflict, neither text is lost, remote still has A', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A version.');
    await B.store.writeScene(id, metas[0]!, 'B version.');
    await sync(A);
    const result = await sync(B);
    expect(result).toMatchObject({ conflicts: 1, outcome: 'ok' });
    const conflicts = await B.store.listConflicts(id);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ path, remoteRev: remoteFiles().get(path)!.revision });
    expect(conflicts[0]!.localText).toContain('B version.');
    expect(conflicts[0]!.remoteText).toContain('A version.');
    expect(await body(B, id, metas[0]!.id)).toBe('B version.');
    expect(await row(B, id, path)).toMatchObject({ dirty: true });
    expect(remoteFiles().get(path)!.text).toContain('A version.');
    // The same unresolved conflict is not recorded again on the next pass.
    expect(await sync(B)).toMatchObject({ conflicts: 0, pushed: 0 });
    expect(remoteFiles().get(path)!.text).toContain('A version.');
  });

  it('identical edits on both sides are not a conflict', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    const text = serializeSceneFile({ ...metas[0]!, updated: '2026-12-05T10:00:00.000Z' }, 'Same words.');
    await A.store.writeRawFile(id, path, text);
    await B.store.writeRawFile(id, path, text);
    await sync(A);
    const writesBefore = B.provider.writes;
    expect(await sync(B)).toMatchObject({ conflicts: 0, outcome: 'ok' });
    expect(B.provider.writes).toBe(writesBefore);
    expect(await B.store.listConflicts(id)).toEqual([]);
    expect(await row(B, id, path)).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(path)!.revision });
  });

  it('scenes added on both sides: both binders end with both scenes', async () => {
    const { A, B, id, sync } = await twoDevices();
    const sa = await A.store.createScene(id, null, 'From A');
    const sb = await B.store.createScene(id, null, 'From B');
    await sync(A);
    expect(await sync(B)).toMatchObject({ clashes: [] });
    await sync(A);
    for (const d of [A, B]) {
      const ids = await binderScenes(d, id);
      expect(ids).toEqual(expect.arrayContaining([sa.id, sb.id]));
      expect(new Set(ids).size).toBe(ids.length);
      expect((await d.store.readScene(id, sa.id)).meta.title).toBe('From A');
      expect((await d.store.readScene(id, sb.id)).meta.title).toBe('From B');
    }
    expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
  });

  it('a scene trashed on A disappears from B manuscript and appears in B trash', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    await sync(A);
    expect(remoteFiles().has(scenePath(sceneId))).toBe(false);
    expect(remoteFiles().has(`trash/${sceneId}.md`)).toBe(true);
    await sync(B);
    expect(await row(B, id, scenePath(sceneId))).toBeUndefined();
    expect((await row(B, id, `trash/${sceneId}.md`))!.text).toContain('Opening words of scene 1.');
    expect(await binderScenes(B, id)).toEqual([metas[1]!.id]);
    expect((await B.store.sceneIndex(id)).map((e) => e.id)).toEqual([metas[1]!.id]);
  });

  it('a scene trashed on A but edited on B comes back on A with the edit', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    await sync(A);
    await B.store.writeScene(id, metas[0]!, 'B kept writing.');
    await sync(B);
    expect(await body(B, id, sceneId)).toBe('B kept writing.');
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('B kept writing.');
    await sync(A);
    expect(await body(A, id, sceneId)).toBe('B kept writing.');
    expect(await binderScenes(A, id)).toContain(sceneId);
    expect(await sync(B)).toMatchObject({ pushed: 0 });
    expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
  });

  it('a scene edited on B and synced before A trashed it comes back on A with the edit', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const sceneId = metas[0]!.id;
    await B.store.writeScene(id, metas[0]!, 'B kept writing.');
    await sync(B);
    await A.store.trash(id, sceneId);
    await sync(A);
    expect(await body(A, id, sceneId)).toBe('B kept writing.');
    expect(await binderScenes(A, id)).toContain(sceneId);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    await sync(B);
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(await body(B, id, sceneId)).toBe('B kept writing.');
  });

  it('a pass interrupted halfway (provider fails on the 3rd write) is completed by the next pass with no duplicates', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices(0);
    for (let i = 0; i < 4; i++) {
      const s = await A.store.createScene(id, null, `New ${i}`);
      await A.store.writeScene(id, s, `Words ${i}.`);
    }
    // The third write reaches the remote, but its response is lost.
    A.provider.onWrite = { at: A.provider.writes + 3, run: () => A.provider.failAfterNext(new OfflineError('lost')) };
    expect(await sync(A)).toMatchObject({ pushed: 2, outcome: 'offline' });
    expect(await sync(A)).toMatchObject({ conflicts: 0, clashes: [], outcome: 'ok' });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect((await A.store.syncSnapshot(id)).files.every((f) => !f.dirty)).toBe(true);
    expect(remoteFiles().size).toBe(5);
    await sync(B);
    const ids = await binderScenes(B, id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(sorted(await B.store.listFiles(id))).toEqual(sorted(await A.store.listFiles(id)));
  });

  it('offline: outcome offline, dirty files stay dirty', async () => {
    const { A, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Unsent.');
    A.provider.setOffline(true);
    expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'offline' });
    expect(await row(A, id, scenePath(metas[0]!.id))).toMatchObject({ dirty: true });
    A.provider.setOffline(false);
    expect(await sync(A)).toMatchObject({ pushed: 1, outcome: 'ok' });
  });

  it('auth failure mid-pass: outcome auth, already pushed files are clean, the rest stay dirty', async () => {
    const { A, id, metas, sync } = await twoDevices(3);
    for (const s of metas) await A.store.writeScene(id, s, `Edited ${s.id}.`);
    A.provider.onWrite = { at: A.provider.writes + 2, run: () => A.provider.failNext(new AuthRequiredError('sign in')) };
    expect(await sync(A)).toMatchObject({ pushed: 1, outcome: 'auth' });
    const states = await Promise.all(metas.map(async (s) => (await row(A, id, scenePath(s.id)))!.dirty));
    expect(states.filter((dirty) => !dirty)).toHaveLength(1);
    expect(states.filter((dirty) => dirty)).toHaveLength(2);
    expect(await sync(A)).toMatchObject({ pushed: 2, outcome: 'ok' });
  });

  it('remote folder gone: outcome gone, local book untouched', async () => {
    const { A, id, metas, sync, backing, ref } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Still mine.');
    const before = await A.store.syncSnapshot(id);
    backing.delete(ref.id);
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0, outcome: 'gone' });
    expect(await A.store.syncSnapshot(id)).toEqual(before);
    expect(await A.store.getBinding(id)).toEqual({ provider: 'local', ref });
  });

  it('a write rejected with ConflictError is retried as a pull or conflict on the next pass', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await B.store.writeScene(id, metas[0]!, 'B version.');
    // A pushes its own edit after B listed the folder and before B writes.
    B.provider.onWrite = {
      at: B.provider.writes + 1,
      run: async () => {
        await A.store.writeScene(id, metas[0]!, 'A version.');
        await sync(A);
      },
    };
    expect(await sync(B)).toMatchObject({ pushed: 0, conflicts: 0, outcome: 'ok' });
    expect(await row(B, id, path)).toMatchObject({ dirty: true });
    expect(remoteFiles().get(path)!.text).toContain('A version.');
    expect(await sync(B)).toMatchObject({ conflicts: 1 });
    expect((await B.store.listConflicts(id))[0]!.remoteText).toContain('A version.');
    expect(await body(B, id, metas[0]!.id)).toBe('B version.');
  });

  it('a write whose response was lost is neither pushed twice nor a conflict', async () => {
    const { A, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Sent once.');
    A.provider.failAfterNext(new OfflineError('lost'));
    expect(await sync(A)).toMatchObject({ outcome: 'offline' });
    const writes = A.provider.writes;
    expect(await sync(A)).toMatchObject({ pushed: 0, conflicts: 0, outcome: 'ok' });
    expect(A.provider.writes).toBe(writes);
    expect(await row(A, id, scenePath(metas[0]!.id))).toMatchObject({ dirty: false });
  });

  it('a manifest merge with a clash reports it and keeps the local position', async () => {
    const backing: MemoryBacking = new Map();
    const A = await device(backing);
    const B = await device(backing);
    const m = await A.store.createProject('Two Rivers', 'novel');
    const f1 = await A.store.createFolder(m.id, null, 'Part One');
    const f2 = await A.store.createFolder(m.id, null, 'Part Two');
    const s = await A.store.createScene(m.id, null, 'Wanderer');
    const ref = await linkProject(A.store, A.provider, m.id);
    await openRemoteProject(B.store, B.provider, ref);
    await A.store.updateBinder(m.id, (b) => moveNode(b, s.id, f1, 0));
    await B.store.updateBinder(m.id, (b) => moveNode(b, s.id, f2, 0));
    await syncOnce(A.store, A.provider, m.id);
    const result = await syncOnce(B.store, B.provider, m.id);
    expect(result.clashes).toEqual([expect.stringContaining('moved on both devices')]);
    expect(result.conflicts).toBe(0);
    const inFolder = async (d: Device, folder: string) => {
      const node = (await d.store.loadManifest(m.id)).binder.find((x) => x.id === folder);
      return node?.type === 'folder' ? node.children.map((c) => c.id) : null;
    };
    expect(await inFolder(B, f2)).toEqual([s.id]);
    expect(await inFolder(B, f1)).toEqual([]);
    expect(await row(B, m.id, 'project.json')).toMatchObject({ dirty: false });
    await syncOnce(A.store, A.provider, m.id);
    expect(await inFolder(A, f2)).toEqual([s.id]);
    expect((await A.store.loadManifest(m.id)).binder).toEqual((await B.store.loadManifest(m.id)).binder);
  });

  it('a binder change made while a manifest merge is in flight is kept', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await A.store.createFolder(id, null, 'From A');
    await B.store.createFolder(id, null, 'From B');
    await sync(A);
    // While B reads the remote manifest, the writer adds another folder on B.
    B.provider.onRead = { path: 'project.json', run: async () => void (await B.store.createFolder(id, null, 'Added mid-pass')) };
    await sync(B);
    await sync(B);
    const titles = async (d: Device) =>
      (await d.store.loadManifest(id)).binder.flatMap((node) => (node.type === 'folder' ? [node.title] : []));
    expect(await titles(B)).toEqual(expect.arrayContaining(['From A', 'From B', 'Added mid-pass']));
    expect(remoteFiles().get('project.json')!.text).toContain('Added mid-pass');
    expect(await row(B, id, 'project.json')).toMatchObject({ dirty: false });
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
    expect(await row(A, id, path)).toMatchObject({ dirty: false });
  });

  it('a scene the other device dropped from the binder while this device edited it stays in the binder', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const sceneId = metas[0]!.id;
    // B edits the scene; A's binder loses it without the file being deleted remotely.
    await B.store.writeScene(id, metas[0]!, 'B kept writing.');
    await A.store.updateBinder(id, (b) => b.filter((node) => node.id !== sceneId));
    await sync(A);
    await sync(B);
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(await body(B, id, sceneId)).toBe('B kept writing.');
    await sync(A);
    expect(await binderScenes(A, id)).toContain(sceneId);
  });

  it('running syncOnce twice with no changes does zero provider writes', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Once.');
    await sync(A);
    await sync(B);
    const before = [A.provider.writes, A.provider.removes, B.provider.writes, B.provider.removes];
    for (let i = 0; i < 2; i++) {
      expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
      expect(await sync(B)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    }
    expect([A.provider.writes, A.provider.removes, B.provider.writes, B.provider.removes]).toEqual(before);
  });

  it('converges: after random edits on A and B and alternating syncs with no conflicts pending, both stores hold identical files', async () => {
    for (const seed of Array.from({ length: Number(process.env.SEEDS ?? 5) }, (_, i) => i + 1)) await convergeRun(seed);
  });
});

/** mulberry32: a small seeded generator, so a failure can be replayed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function convergeRun(seed: number): Promise<void> {
  const rand = prng(seed);
  const pick = <T>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
  const { A, B, id, sync, remoteFiles } = await twoDevices(3);
  const devices = [A, B];

  const randomOp = async (d: Device) => {
    const scenes = await binderScenes(d, id);
    const r = rand();
    if (r < 0.45 && scenes.length) {
      const sceneId = pick(scenes);
      const { meta } = await d.store.readScene(id, sceneId);
      await d.store.writeScene(id, meta, `Words ${Math.floor(rand() * 1e6)}.`);
    } else if (r < 0.65) {
      await d.store.createScene(id, null, `Scene ${Math.floor(rand() * 1e6)}`);
    } else if (r < 0.8 && scenes.length > 1) {
      await d.store.trash(id, pick(scenes));
    } else if (scenes.length > 1) {
      const sceneId = pick(scenes);
      await d.store.updateBinder(id, (b) => moveNode(b, sceneId, null, Math.floor(rand() * scenes.length)));
    }
  };

  for (let round = 0; round < 12; round++) {
    for (const d of devices) {
      const ops = Math.floor(rand() * 3);
      for (let i = 0; i < ops; i++) await randomOp(d);
    }
    const order = rand() < 0.5 ? [A, B] : [B, A];
    for (const d of order) expect((await sync(d)).outcome).toBe('ok');
  }

  // Settle: resolve conflicts the way a writer might, and sync until nothing moves.
  let quiet = 0;
  for (let i = 0; i < 20 && quiet < 2; i++) {
    let moved = false;
    for (const d of devices) {
      for (const c of await d.store.listConflicts(id)) {
        await d.store.resolveConflict(id, c.path, pick(['local', 'remote', 'both'] as const));
        moved = true;
      }
      const r = await sync(d);
      if (r.pushed || r.pulled || r.conflicts) moved = true;
    }
    quiet = moved ? 0 : quiet + 1;
  }

  const label = `seed ${seed}`;
  for (const d of devices) {
    expect(await d.store.listConflicts(id), label).toEqual([]);
    const snap = await d.store.syncSnapshot(id);
    expect(snap.tombstones, label).toEqual([]);
    expect(snap.files.filter((f) => f.dirty).map((f) => f.path), label).toEqual([]);
    // Every scene file is in the binder and every binder scene has a file.
    const files = snap.files.map((f) => f.path).filter((p) => p.startsWith('manuscript/'));
    expect([...(await binderScenes(d, id))].map(scenePath).sort(), label).toEqual(files.sort());
  }
  const aFiles = sorted(await A.store.listFiles(id));
  expect(sorted(await B.store.listFiles(id)), label).toEqual(aFiles);
  expect(
    [...remoteFiles()].map(([path, f]) => ({ path, text: f.text })).sort((a, b) => a.path.localeCompare(b.path)),
    label,
  ).toEqual(aFiles);
}
