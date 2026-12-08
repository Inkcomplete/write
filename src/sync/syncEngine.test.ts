import { describe, it, expect } from 'vitest';
import { takeUnkept } from '../testing/keepGuard';
import { type MemoryBacking } from '../storage/memoryProvider';
import { AuthRequiredError, OfflineError } from '../storage/types';
import { serializeSceneFile } from '../project/sceneFile';
import { moveNode } from '../project/binder';
import { AlreadyHereError, linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { resolve, TestProvider, type Device, device, scenePath, twoDevices, sorted, body, row, binderScenes } from './testing/syncHarness';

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

  it('linking a book that was linked before to another storage pushes everything there and deletes nothing locally', async () => {
    const { A, id } = await twoDevices();
    await A.store.trash(id, (await binderScenes(A, id))[1]!);
    const before = sorted(await A.store.listFiles(id));
    await A.store.clearBinding(id);
    const elsewhere: MemoryBacking = new Map();
    const other = new TestProvider(elsewhere);
    const ref2 = (await linkProject(A.store, other, id)).ref;
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(await syncOnce(A.store, other, id)).toMatchObject({ pushed: 0, pulled: 0, outcome: 'ok' });
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    // A third device opening the new folder gets the whole book.
    const C = await device(elsewhere);
    const cId = await openRemoteProject(C.store, C.provider, ref2);
    expect(sorted(await C.store.listFiles(cId))).toEqual(before);
  });

  it('linking again to the same storage reuses the folder that holds the book', async () => {
    const { A, id, backing, ref } = await twoDevices();
    const before = sorted(await A.store.listFiles(id));
    await A.store.clearBinding(id);
    expect((await linkProject(A.store, A.provider, id)).ref.id).toBe(ref.id);
    expect(backing.size).toBe(1);
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect((await A.store.syncSnapshot(id)).files.every((f) => !f.dirty)).toBe(true);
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
    takeUnkept(); // both devices are written by hand here, as the editor never does: it keeps the old text first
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
    const ref = (await linkProject(A.store, A.provider, m.id)).ref;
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

  it('a remote folder emptied by hand: every file is pushed again and nothing is deleted locally', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const before = sorted(await A.store.listFiles(id));
    remoteFiles().clear();
    expect(await sync(A)).toMatchObject({ pulled: 0, pushed: before.length, outcome: 'ok' });
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(await binderScenes(A, id)).toEqual(metas.map((m) => m.id));
    expect(sorted([...remoteFiles()].map(([path, f]) => ({ path, text: f.text })))).toEqual(before);
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('one scene file deleted remotely by hand is pushed again and stays in the binder', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    remoteFiles().delete(path);
    expect(await sync(A)).toMatchObject({ pushed: 1, pulled: 0 });
    expect(await body(A, id, metas[0]!.id)).toBe('Opening words of scene 1.');
    expect(await binderScenes(A, id)).toContain(metas[0]!.id);
    expect(remoteFiles().get(path)!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect(await body(B, id, metas[0]!.id)).toBe('Opening words of scene 1.');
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
    expect(await body(B, id, sceneId)).toBe('Opening words of scene 1.');
    await sync(A);
    expect(remoteFiles().has(scenePath(sceneId))).toBe(false);
    expect(remoteFiles().get(`trash/${sceneId}.md`)!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect((await row(B, id, `trash/${sceneId}.md`))!.text).toContain('Opening words of scene 1.');
    expect(await row(B, id, scenePath(sceneId))).toBeUndefined();
  });

  it('a scene is not removed remotely while its trash copy failed to arrive', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    // Another trash copy lands just before A writes its own, so A's write is refused.
    A.provider.onWrite = {
      at: A.provider.writes + 1,
      run: () => void remoteFiles().set(`trash/${sceneId}.md`, { text: 'other', revision: 'o1', modified: '' }),
    };
    await sync(A);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('Opening words of scene 1.');
    expect((await A.store.syncSnapshot(id)).tombstones).toHaveLength(1);
  });

  it('a deletion kept by resolving a conflict is carried out remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await B.store.writeScene(id, metas[0]!, 'B text.');
    await sync(B);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await sync(A);
    await A.store.trash(id, metas[0]!.id);
    await resolve(A.store, id, path, 'local');
    await A.store.db.files.delete([id, `trash/${metas[0]!.id}.md`]);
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
    // The trash copy too (step 8, D6): with no project.json listed the folder was emptied, not the
    // trash file removed on another device, so it is pushed again and stays here.
    expect(remoteFiles().get(`trash/${sceneId}.md`)!.text).toBe(text);
    expect((await A.store.removedFromTrash(id))).toEqual([]);
  });

  /** A edits scene 1 and syncs; B, behind, trashes it: it comes back with A's text, and an older trash copy stays everywhere. */
  async function staleTrash() {
    const t = await twoDevices();
    const { A, B, id, metas, sync } = t;
    await A.store.writeScene(id, metas[0]!, 'T2 newer words.');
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
    expect(await body(A, id, X.id)).toBe('T2 newer words.');
    expect(await body(B, id, X.id)).toBe('T2 newer words.');
    expect(remoteFiles().get(`trash/${X.id}.md`)!.text).toContain('Opening words of scene 1.');
    remoteFiles().delete(scenePath(X.id));
    // Since step 8 a trash copy that arrived after this device last wrote the scene counts as "trashed
    // elsewhere" (the copy and the removal can come in different passes), so A, which pulled the trash
    // copy after writing T2, takes the removal for a trashing: it keeps its text in the trash and as a
    // version. B, which made that trash copy itself, pushes the scene again, and A gets it back.
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    for (const d of [A, B]) expect(await body(d, id, X.id)).toBe('T2 newer words.');
    expect(remoteFiles().get(scenePath(X.id))!.text).toContain('T2 newer words.');
    expect((await A.store.listFiles(id)).filter((f) => f.path.startsWith('trash/') && f.text.includes('T2 newer words.'))).toHaveLength(1);
  });

  it('a trashed scene is not removed remotely while this device\'s trash copy conflicts with the remote one', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await staleTrash();
    const X = metas[0]!;
    const trash = `trash/${X.id}.md`;
    // A has not pulled B's trash copy; it edits the scene and trashes it.
    await A.store.writeScene(id, X, 'T3 newest words.');
    await A.store.trash(id, X.id);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    expect((await A.store.listConflicts(id)).map((c) => c.path)).toEqual([trash]);
    expect(remoteFiles().get(scenePath(X.id))!.text).toContain('T2 newer words.');
    await sync(B);
    expect(await body(B, id, X.id)).toBe('T2 newer words.');
    // Whatever the writer picks for the trash conflict, T3 is kept.
    await resolve(A.store, id, trash, 'remote');
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    for (const d of [A, B]) expect((await d.store.listFiles(id)).some((f) => f.path.startsWith('trash/') && f.text.includes('T3 newest words.'))).toBe(true);
    expect([...remoteFiles().values()].some((f) => f.text.includes('T3 newest words.'))).toBe(true);
  });

  const everywhereHas = async (devices: Device[], projectId: string, remote: Map<string, { text: string }>, words: string) => [
    ...(await Promise.all(devices.map(async (d) => (await d.store.listFiles(projectId)).some((f) => f.text.includes(words))))),
    [...remote.values()].some((f) => f.text.includes(words)),
  ];

  it('a scene edited and trashed, brought back with older text and trashed again keeps the edited text', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'T2 edited then trashed.');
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
    await A.store.trash(id, X.id).catch(() => undefined); // the writer wanted it gone
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await everywhereHas([A, B], id, remoteFiles(), 'T2 edited then trashed.')).toEqual([true, true, true]);
  });

  it('a newer local text is kept in the trash when a trash copy with other text arrives for a scene removed remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'T2 newer words.');
    await sync(A);
    await B.store.trash(id, X.id); // B is behind: its trash copy holds the old text
    remoteFiles().delete(scenePath(X.id)); // by hand
    await sync(B);
    await sync(A);
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await everywhereHas([A, B], id, remoteFiles(), 'T2 newer words.')).toEqual([true, true, true]);
    expect(await A.store.listConflicts(id)).toEqual([]);
  });

  it('a conflict holding the only copy of the other text is kept when the path is pushed again', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await B.store.writeScene(id, metas[0]!, 'B text.');
    await sync(A);
    expect(await sync(B)).toMatchObject({ conflicts: 1 });
    remoteFiles().delete(path); // by hand
    await sync(B); // B's text goes back into the empty path
    await sync(A); // A, clean, takes it
    expect(await body(A, id, metas[0]!.id)).toBe('B text.');
    const conflicts = await B.store.listConflicts(id);
    expect(conflicts.map((c) => c.path)).toEqual([path]);
    expect(conflicts[0]!.remoteText).toContain('A text.');
  });

  it('a conflict whose local text now equals the remote text is retired on the next pass', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await B.store.writeScene(id, metas[0]!, 'B text.');
    await sync(B);
    await sync(A);
    const [conflict] = await A.store.listConflicts(id);
    await A.store.writeRawFile(id, path, conflict!.remoteText);
    expect(await sync(A)).toMatchObject({ conflicts: 0, pushed: 0 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(await row(A, id, path)).toMatchObject({ dirty: false });
  });

  it('a lost write response followed by more typing is not a conflict', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'Draft one.');
    A.provider.failAfterNext(new OfflineError('lost'));
    expect(await sync(A)).toMatchObject({ outcome: 'offline' });
    const { meta } = await A.store.readScene(id, metas[0]!.id);
    await A.store.writeScene(id, meta, 'Draft one. And more.');
    // The next pass also dies at its write; the one after must still see its own text.
    A.provider.hook = (op) => {
      if (op === 'write') A.provider.setOffline(true);
    };
    expect(await sync(A)).toMatchObject({ outcome: 'offline', conflicts: 0 });
    A.provider.hook = null;
    A.provider.setOffline(false);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 1 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(remoteFiles().get(path)!.text).toContain('Draft one. And more.');
    expect(await row(A, id, path)).toMatchObject({ dirty: false, pushing: null });
  });

  it('a conflict is retired when the other device then trashes the scene; the local text is pushed back', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const s = metas[0]!;
    await A.store.writeScene(id, s, 'A text.');
    await B.store.writeScene(id, s, 'B text.');
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    await B.store.trash(id, s.id);
    await sync(B);
    await sync(A);
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(remoteFiles().get(scenePath(s.id))!.text).toContain('A text.');
    expect(remoteFiles().get(`trash/${s.id}.md`)!.text).toContain('B text.');
    expect(await body(A, id, s.id)).toBe('A text.');
  });

  it('a conflict whose remote side changes again is updated, not duplicated; it is retired once both sides agree', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const s = metas[0]!;
    const path = scenePath(s.id);
    await A.store.writeScene(id, s, 'A text.');
    await B.store.writeScene(id, s, 'B text.');
    await sync(B);
    await sync(A);
    const { meta } = await B.store.readScene(id, s.id);
    await B.store.writeScene(id, meta, 'B again.');
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    const conflicts = await A.store.listConflicts(id);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.remoteText).toContain('B again.');
    // B adopts A's exact text: the two sides agree and the conflict goes away.
    await B.store.writeRawFile(id, path, (await row(A, id, path))!.text);
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 0 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(await row(A, id, path)).toMatchObject({ dirty: false });
  });

  it('a scene file that arrives without its manifest is added to the binder on a later pass', async () => {
    const { A, B, id, sync } = await twoDevices();
    const s = await B.store.createScene(id, null, 'Orphan');
    await B.store.writeScene(id, s, 'Orphan words.');
    B.provider.hook = (op, path) => {
      if (op === 'write' && path === 'project.json') B.provider.setOffline(true);
    };
    expect(await sync(B)).toMatchObject({ outcome: 'offline' });
    await sync(A);
    expect((await A.store.listFiles(id)).some((f) => f.path === scenePath(s.id))).toBe(true);
    await sync(A);
    expect(await binderScenes(A, id)).toContain(s.id);
    expect(await body(A, id, s.id)).toBe('Orphan words.');
  });

  it('a corrupt remote project.json is refused before anything is pulled; local pushes go on', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    remoteFiles().set('project.json', { text: '{oops', revision: 'x1', modified: '' });
    remoteFiles().set('manuscript/zzzzzzzzzzzz.md', { text: 'stray', revision: 'y1', modified: '' });
    await A.store.writeScene(id, metas[0]!, 'Still writing.');
    const before = await A.store.loadManifest(id);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, pushed: 1, problem: 'remote-corrupt' });
    expect(remoteFiles().get(scenePath(metas[0]!.id))!.text).toContain('Still writing.');
    expect(await A.store.loadManifest(id)).toEqual(before);
    expect(await row(A, id, 'manuscript/zzzzzzzzzzzz.md')).toBeUndefined();
    expect(remoteFiles().get('project.json')!.text).toBe('{oops');
  });

  it('a newer-format remote project.json is refused before any other file of the book is pulled', async () => {
    const { A, id, sync, remoteFiles } = await twoDevices();
    const newer = { ...(await A.store.loadManifest(id)), formatVersion: 2 };
    remoteFiles().set('project.json', { text: JSON.stringify(newer), revision: 'x2', modified: '' });
    remoteFiles().set('manuscript/zzzzzzzzzzzz.md', { text: 'v2 scene', revision: 'y2', modified: '' });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, problem: 'remote-format' });
    expect(await row(A, id, 'manuscript/zzzzzzzzzzzz.md')).toBeUndefined();
    expect((await A.store.loadManifest(id)).formatVersion).toBe(1);
  });

  describe('an empty or unreadable remote file', () => {
    it('a zero-byte remote scene never replaces clean local text: the local text is pushed over it', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const path = scenePath(metas[0]!.id);
      remoteFiles().set(path, { text: '', revision: 'e1', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 0, outcome: 'ok' });
      expect(await body(A, id, metas[0]!.id)).toBe('Opening words of scene 1.');
      expect(remoteFiles().get(path)!.text).toContain('Opening words of scene 1.');
      expect(await A.store.listConflicts(id)).toEqual([]);
      expect(await row(A, id, path)).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(path)!.revision });
    });

    it('a whitespace-only remote scene under a local edit: the edit is pushed over it, no conflict', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const path = scenePath(metas[0]!.id);
      await A.store.writeScene(id, metas[0]!, 'Newer words.');
      remoteFiles().set(path, { text: ' \n', revision: 'e2', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 0, outcome: 'ok' });
      expect(remoteFiles().get(path)!.text).toContain('Newer words.');
      expect(await A.store.listConflicts(id)).toEqual([]);
    });

    it('a zero-byte remote project.json is not a problem: the local manifest is pushed over it', async () => {
      const { A, id, sync, remoteFiles } = await twoDevices();
      remoteFiles().set('project.json', { text: '', revision: 'e3', modified: '' });
      const result = await sync(A);
      expect(result.problem).toBeUndefined();
      expect(result.outcome).toBe('ok');
      const local = (await A.store.listFiles(id)).find((f) => f.path === 'project.json')!.text;
      expect(remoteFiles().get('project.json')!.text).toBe(local);
      expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    });

    it('a remote scene without front matter over a clean local scene is a conflict, recorded once', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const path = scenePath(metas[0]!.id);
      remoteFiles().set(path, { text: 'Words with no card at all.', revision: 'n1', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 1, pulled: 0 });
      expect(await sync(A)).toMatchObject({ conflicts: 0, pulled: 0 });
      expect(await body(A, id, metas[0]!.id)).toBe('Opening words of scene 1.');
      const conflicts = await A.store.listConflicts(id);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({ path, remoteText: 'Words with no card at all.', remoteRev: 'n1' });
      expect(remoteFiles().get(path)!.text).toBe('Words with no card at all.');
    });

    it('a scene trashed here whose remote file became empty is not brought back; the empty file is removed', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const sceneId = metas[0]!.id;
      const path = scenePath(sceneId);
      await A.store.trash(id, sceneId);
      remoteFiles().set(path, { text: '', revision: 'e5', modified: '' });
      await sync(A);
      expect(await row(A, id, path)).toBeUndefined();
      expect(await binderScenes(A, id)).not.toContain(sceneId);
      expect(remoteFiles().has(path)).toBe(false);
      expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    });

    it('an empty remote file with no local file creates nothing here', async () => {
      const { A, id, sync, remoteFiles } = await twoDevices();
      const stray = 'manuscript/zzzzzzzzzzzz.md';
      remoteFiles().set(stray, { text: '', revision: 'e4', modified: '' });
      expect(await sync(A)).toMatchObject({ pulled: 0, conflicts: 0, outcome: 'ok' });
      expect(await row(A, id, stray)).toBeUndefined();
      expect(await binderScenes(A, id)).not.toContain('zzzzzzzzzzzz');
    });
  });

  it('a remote project.json of another book is refused: nothing pulled, nothing pushed', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const other = { ...(await A.store.loadManifest(id)), id: 'otherbook123', title: 'Another Book' };
    remoteFiles().set('project.json', { text: JSON.stringify(other), revision: 'f1', modified: '' });
    remoteFiles().set('manuscript/zzzzzzzzzzzz.md', { text: 'stray', revision: 'y1', modified: '' });
    await A.store.writeScene(id, metas[0]!, 'Not for that folder.');
    const before = await A.store.loadManifest(id);
    const writes = A.provider.writes;
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, pushed: 0, problem: 'remote-corrupt' });
    expect(await A.store.loadManifest(id)).toEqual(before);
    expect(A.provider.writes).toBe(writes);
    expect(A.provider.removes).toBe(0);
    expect(await row(A, id, 'manuscript/zzzzzzzzzzzz.md')).toBeUndefined();
    expect(remoteFiles().get(scenePath(metas[0]!.id))!.text).not.toContain('Not for that folder.');
  });

  it('a manifest row written by an older version (no baseText field) still merges', async () => {
    const { A, B, id, metas, sync } = await twoDevices(3);
    await A.store.updateBinder(id, (b) => moveNode(b, metas[2]!.id, null, 0));
    await B.store.updateBinder(id, (b) => moveNode(b, metas[1]!.id, null, 0));
    await sync(B);
    const manifestRow = (await A.store.db.files.get([id, 'project.json']))!;
    const { baseText: _dropped, ...older } = manifestRow;
    await A.store.db.files.put(older as typeof manifestRow);
    expect(await sync(A)).toMatchObject({ outcome: 'ok' });
    expect(await binderScenes(A, id)).toHaveLength(3);
  });

  it('"keep it removed" keeps the other device\'s text in the trash and on remote, while the scene is removed remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    const path = scenePath(sceneId);
    await B.store.writeScene(id, metas[0]!, 'B text only.');
    await sync(B);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await sync(A);
    await A.store.trash(id, sceneId);
    await resolve(A.store, id, path, 'local');
    await sync(A);
    await sync(A);
    expect(remoteFiles().has(path)).toBe(false);
    const remoteTrash = [...remoteFiles()].filter(([p]) => p.startsWith('trash/')).map(([, f]) => f.text);
    expect(remoteTrash.some((t) => t.includes('B text only.') && t.includes('(other device)'))).toBe(true);
    const localTrash = (await A.store.listFiles(id)).filter((f) => f.path.startsWith('trash/')).map((f) => f.text);
    expect(localTrash.some((t) => t.includes('B text only.'))).toBe(true);
  });

  it('openRemoteProject drops binder entries whose file is not in the folder at all', async () => {
    const { A, id, ref, backing, remoteFiles } = await twoDevices();
    const s = await A.store.createScene(id, null, 'Lost');
    await syncOnce(A.store, A.provider, id);
    remoteFiles().delete(scenePath(s.id));
    const C = await device(backing);
    await openRemoteProject(C.store, C.provider, ref);
    expect(await binderScenes(C, id)).not.toContain(s.id);
    expect(await binderScenes(C, id)).toHaveLength(2);
  });

  it('openRemoteProject: a listed file that vanishes before it is read leaves no dangling entry after the first pass', async () => {
    const { metas, ref, backing, remoteFiles, id } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    const C = await device(backing);
    C.provider.hook = (op, p) => {
      if (op === 'read' && p === path) remoteFiles().delete(path);
    };
    await openRemoteProject(C.store, C.provider, ref);
    C.provider.hook = null;
    await syncOnce(C.store, C.provider, id);
    expect(await binderScenes(C, id)).toEqual([metas[1]!.id]);
  });

  it('linkProject after a lost createProject response reuses the folder it made', async () => {
    const backing: MemoryBacking = new Map();
    const C = await device(backing);
    const m = await C.store.createProject('Other', 'novel');
    await C.store.createScene(m.id, null, 'One');
    C.provider.hook = (op) => {
      if (op === 'createProject') C.provider.failAfterNext(new OfflineError('lost'));
    };
    await expect(linkProject(C.store, C.provider, m.id)).rejects.toBeInstanceOf(OfflineError);
    C.provider.hook = null;
    expect(await C.store.getBinding(m.id)).toBeNull();
    // The lost call made an empty folder; write the book's project.json into it as a partial first push would.
    const [made] = [...backing.keys()];
    backing.get(made!)!.files.set('project.json', { text: (await C.store.listFiles(m.id)).find((f) => f.path === 'project.json')!.text, revision: 'p1', modified: '' });
    const ref = (await linkProject(C.store, C.provider, m.id)).ref;
    expect(ref.id).toBe(made);
    expect(backing.size).toBe(1);
    expect((await syncOnce(C.store, C.provider, m.id)).conflicts).toBe(0);
    expect([...backing.get(made!)!.files.keys()].sort()).toEqual((await C.store.listFiles(m.id)).map((f) => f.path).sort());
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
});
