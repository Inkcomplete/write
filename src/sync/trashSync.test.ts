// Step 8, Task 3: the trash for text across devices (constraints 2, 4, 6; preflight F5, F27, F34,
// F37, F38). Restoring and deleting for good on one device reach the others: a device's clean,
// synced trash copy that the storage no longer has is removed there too, on the strength of a
// version kept first (D6), and only then. Everything else the storage lacks is pushed again, as
// before. A device on the build before this step pushes a clean trash file back: nothing is lost.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { OfflineError, type ProjectRef } from '../storage/types';
import type { KeepReason } from '../history/historyDb';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { sceneIds } from '../project/binder';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforePictures';
import { takeUnkept } from '../testing/keepGuard';

const MANIFEST = 'project.json';
const scenePath = (id: string) => `manuscript/${id}.md`;
const trashOf = (id: string) => `trash/${id}.md`;

/** A MemoryProvider whose listing can lag, whose removals can fail, and that remembers what it wrote and removed. */
class Net extends MemoryProvider {
  /** Paths the listing leaves out though the file is there (a listing that is late). */
  unlisted = new Set<string>();
  failRemovals = false;
  written: string[] = [];
  removed: string[] = [];
  override async list(project: ProjectRef) {
    return (await super.list(project)).filter((f) => !this.unlisted.has(f.path));
  }
  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    const done = await super.write(project, path, text, ifRevision);
    this.written.push(path);
    return done;
  }
  override async remove(project: ProjectRef, path: string, ifRevision: string) {
    if (this.failRemovals) throw new OfflineError('offline at the removal');
    await super.remove(project, path, ifRevision);
    this.removed.push(path);
  }
}

interface Device {
  store: ProjectStore;
  provider: Net;
}

let n = 0;
async function device(backing: MemoryBacking): Promise<Device> {
  const store = new ProjectStore(`trash-sync-${Date.now()}-${n++}`);
  await store.open();
  return { store, provider: new Net(backing) };
}

/** Device A with a linked novel of three scenes; B and C have opened it. */
async function devices() {
  const backing: MemoryBacking = new Map();
  const A = await device(backing);
  const m = await A.store.createProject('The Salt Road', 'novel');
  const metas = [
    await A.store.createScene(m.id, null, 'One', 'text', 'Opening words of scene 1.'),
    await A.store.createScene(m.id, null, 'Two', 'text', 'Opening words of scene 2.'),
    await A.store.createScene(m.id, null, 'Three', 'text', 'Opening words of scene 3.'),
  ];
  const { ref } = await linkProject(A.store, A.provider, m.id);
  const B = await device(backing);
  await openRemoteProject(B.store, B.provider, ref);
  const C = await device(backing);
  await openRemoteProject(C.store, C.provider, ref);
  const sync = (d: Device) => syncOnce(d.store, d.provider, m.id);
  /** A pass of the build before this step. */
  const syncOld = (d: Device) => before.syncOnce(d.store, d.provider, m.id);
  const remote = () => backing.get(ref.id)!.files;
  const id = m.id;
  const paths = async (d: Device) => (await d.store.filePaths(id)).filter((p) => p !== MANIFEST).sort();
  const text = async (d: Device, path: string) => (await d.store.db.files.get([id, path]))?.text;
  const binder = async (d: Device) => sceneIds((await d.store.loadManifest(id)).binder);
  /** A trashes scene 1 and both devices sync: it is in the trash on A and B and in the storage. */
  const trashedEverywhere = async () => {
    await A.store.trash(id, metas[0]!.id);
    await sync(A);
    await sync(B);
    expect(await paths(B)).toContain(trashOf(metas[0]!.id));
    expect(await paths(B)).not.toContain(scenePath(metas[0]!.id));
  };
  return { A, B, C, id, ref, metas, sync, syncOld, remote, paths, text, binder, trashedEverywhere };
}

/** The versions of an item on a device, oldest first: reason and body. */
async function kept(d: Device, id: string, itemId: string): Promise<[KeepReason, string][]> {
  const list = (await d.store.history.listVersions(id, itemId)).reverse();
  return Promise.all(list.map(async (v) => [v.reason, parseSceneFile((await d.store.history.readVersion(v.id))!.text).body] as [KeepReason, string]));
}
const quiet = { pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' };

afterEach(() => vi.restoreAllMocks());

describe('restoring from the trash reaches the other device', () => {
  it('A restores, B (clean) follows: the scene is live on both, the trash copy gone from both and from the storage', async () => {
    const { A, B, id, metas, sync, remote, paths, binder, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    expect((await B.store.trashIndex(id))[0]!.trashedAt).not.toBeNull(); // the time it arrived on B
    await A.store.restoreFromTrash(id, trashOf(X.id));
    await sync(A);
    expect([...remote().keys()]).toContain(scenePath(X.id));
    expect([...remote().keys()]).not.toContain(trashOf(X.id));
    await sync(B);
    for (const d of [A, B]) {
      expect(await paths(d)).toEqual(metas.map((s) => scenePath(s.id)).sort());
      expect((await d.store.readScene(id, X.id)).body).toBe('Opening words of scene 1.');
      expect(await binder(d)).toContain(X.id);
      expect(await d.store.trashIndex(id)).toEqual([]);
      expect(await d.store.removedFromTrash(id)).toEqual([]); // it is in the book: not listed as removed
    }
    expect(B.provider.written).not.toContain(trashOf(X.id));
    expect(await sync(A)).toEqual(quiet);
    expect(await sync(B)).toEqual(quiet);
    expect((await B.store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('B sees the scene and its trash copy together for a pass (A stopped before the removal): nothing is doubled or lost', async () => {
    const { A, B, id, metas, sync, remote, paths, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    await A.store.restoreFromTrash(id, trashOf(X.id));
    A.provider.failRemovals = true;
    expect((await sync(A)).outcome).toBe('offline');
    await sync(B);
    expect(await paths(B)).toEqual([...metas.map((s) => scenePath(s.id)), trashOf(X.id)].sort());
    A.provider.failRemovals = false;
    await sync(A);
    await sync(B);
    expect(await paths(B)).toEqual(metas.map((s) => scenePath(s.id)).sort());
    expect([...remote().keys()]).not.toContain(trashOf(X.id));
  });

  it('A restores while B holds a changed trash copy: B pushes its copy back, the scene is live, both texts are kept', async () => {
    const { A, B, id, metas, sync, text, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    const changed = serializeSceneFile(X, 'B’s own words in the trash copy.');
    await B.store.writeRawFile(id, trashOf(X.id), changed);
    await A.store.restoreFromTrash(id, trashOf(X.id));
    await sync(A);
    await sync(B);
    await sync(A);
    for (const d of [A, B]) {
      expect((await d.store.readScene(id, X.id)).body).toBe('Opening words of scene 1.');
      expect(await text(d, trashOf(X.id))).toBe(changed);
    }
    // Restoring that one on A: other text is live under its id, so it comes back as a new scene (F37).
    const r = await A.store.restoreFromTrash(id, trashOf(X.id));
    expect(r.asNew).toBe(true);
    await sync(A);
    await sync(B);
    expect((await B.store.readScene(id, r.id)).body).toBe('B’s own words in the trash copy.');
    expect((await B.store.readScene(id, X.id)).body).toBe('Opening words of scene 1.');
    expect(await B.store.trashIndex(id)).toEqual([]);
  });
});

describe('D6: deleting for good on one device', () => {
  it('B, clean, keeps the text as a version and then removes its copy; nothing is pushed back', async () => {
    const { A, B, id, metas, sync, remote, paths, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    // (B already holds one such version: it removed its scene when A trashed it, T2 ruling 4.)
    const before = await kept(B, id, X.id);
    expect(await B.store.removedFromTrash(id)).toEqual([]);
    await A.store.deleteForGood(id, trashOf(X.id));
    expect((await sync(A)).pushed).toBe(1);
    expect([...remote().keys()]).not.toContain(trashOf(X.id));
    const pass = await sync(B);
    expect(pass).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 1 });
    expect(await paths(B)).toEqual([scenePath(metas[1]!.id), scenePath(metas[2]!.id)].sort());
    expect((await kept(B, id, X.id)).at(-1)).toEqual(['remote-delete', 'Opening words of scene 1.']);
    expect((await kept(B, id, X.id)).length).toBeGreaterThanOrEqual(before.length);
    expect(B.provider.written).not.toContain(trashOf(X.id));
    expect([...remote().keys()]).not.toContain(trashOf(X.id));
    // B lists it as removed on another device; A, which deleted it, holds nothing of it.
    expect((await B.store.removedFromTrash(id)).map((r) => [r.itemId, r.title, r.kind])).toEqual([[X.id, 'One', 'scene']]);
    expect(await A.store.history.listVersions(id, X.id)).toEqual([]);
    expect(await A.store.removedFromTrash(id)).toEqual([]);
    expect(await B.store.history.db.trashed.get([id, trashOf(X.id)])).toBeUndefined();
    expect(await sync(A)).toEqual(quiet);
    expect(await sync(B)).toEqual(quiet);
  });

  it('emptying the trash on A empties it on B the same way, entry and extra copy included', async () => {
    const { A, B, id, metas, sync, remote } = await devices();
    const e = await A.store.createBibleEntry(id, 'character', 'Mara');
    await A.store.writeBibleEntry(id, e, 'A ferry pilot.');
    await sync(A);
    await sync(B);
    await A.store.trash(id, metas[0]!.id);
    await A.store.trashBibleEntry(id, e.id);
    await A.store.keepTrashCopy(id, serializeSceneFile(metas[1]!, 'Scene 2 as A once had it.'));
    await sync(A);
    await sync(B);
    expect(await B.store.trashIndex(id)).toHaveLength(3);
    expect(await A.store.emptyTrash(id)).toEqual({ removed: 3 });
    await sync(A);
    await sync(B);
    expect(await B.store.trashIndex(id)).toEqual([]);
    expect([...remote().keys()].filter((p) => p.startsWith('trash/'))).toEqual([]);
    expect((await B.store.removedFromTrash(id)).map((r) => r.kind).sort()).toEqual(['copy', 'entry', 'scene']);
    expect(await sync(A)).toEqual(quiet);
  });

  it('A deletes for good while B restored the same item: the restore wins, whoever syncs first', async () => {
    for (const first of ['A', 'B'] as const) {
      const { A, B, id, metas, sync, remote, paths, trashedEverywhere } = await devices();
      const X = metas[0]!;
      await trashedEverywhere();
      await A.store.deleteForGood(id, trashOf(X.id));
      await B.store.restoreFromTrash(id, trashOf(X.id));
      for (const d of first === 'A' ? [A, B, A, B] : [B, A, B, A]) await sync(d);
      for (const d of [A, B]) {
        expect(await paths(d), first).toEqual(metas.map((s) => scenePath(s.id)).sort());
        expect((await d.store.readScene(id, X.id)).body).toBe('Opening words of scene 1.');
        expect((await d.store.syncSnapshot(id)).tombstones).toEqual([]);
      }
      expect([...remote().keys()]).not.toContain(trashOf(X.id));
    }
  });

  it('A empties the trash while B, offline, holds a changed trash file: B pushes it back and A sees it in the trash again', async () => {
    const { A, B, id, metas, sync, text, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    const changed = serializeSceneFile(X, 'Changed on B while it was offline.');
    await B.store.writeRawFile(id, trashOf(X.id), changed);
    await A.store.emptyTrash(id);
    await sync(A);
    await sync(B);
    await sync(A);
    expect(await text(A, trashOf(X.id))).toBe(changed);
    expect((await A.store.trashIndex(id)).map((t) => t.id)).toEqual([X.id]);
    expect((await kept(B, id, X.id)).map(([, body]) => body)).not.toContain('Changed on B while it was offline.');
  });

  it('a trash file changed on another device after this one deleted it for good comes back into the trash (F38)', async () => {
    const { A, B, id, metas, sync, text, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    const changed = serializeSceneFile(X, 'Changed on B and pushed first.');
    await B.store.writeRawFile(id, trashOf(X.id), changed);
    await sync(B);
    await A.store.deleteForGood(id, trashOf(X.id));
    await sync(A);
    expect(await text(A, trashOf(X.id))).toBe(changed);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
  });
});

describe('D6 fires only for a clean, synced trash file that is really gone from this book’s folder', () => {
  it('never for a scene, an entry or a note the storage lacks: they are pushed again and no version says “removed”', async () => {
    const { A, B, id, metas, sync, remote, paths } = await devices();
    const e = await A.store.createBibleEntry(id, 'character', 'Mara');
    await A.store.writeBibleEntry(id, e, 'A ferry pilot.');
    await A.store.addNoteEvent(id, { id: 'note00000001', kind: 'note', note: 'note00000001', target: null, on: '', source: 'writer', at: new Date().toISOString(), text: 'A thought.' });
    await sync(A);
    await sync(B);
    const had = await paths(B);
    for (const path of [scenePath(metas[0]!.id), `bible/${e.id}.md`, 'notes/note00000001.md']) remote().delete(path);
    await sync(B);
    expect(await paths(B)).toEqual(had);
    expect([...remote().keys()].filter((p) => p !== MANIFEST).sort()).toEqual(had);
    expect(await B.store.history.db.versions.where('[projectId+reason]').equals([id, 'remote-delete']).count()).toBe(0);
  });

  it('not when the folder was emptied (project.json is not listed): the trash file is pushed again with everything else', async () => {
    const { B, id, metas, sync, remote, paths, trashedEverywhere } = await devices();
    await trashedEverywhere();
    const had = await paths(B);
    const versions = await B.store.history.listVersions(id, metas[0]!.id);
    remote().clear();
    await sync(B);
    expect(await paths(B)).toEqual(had);
    expect([...remote().keys()].filter((p) => p !== MANIFEST).sort()).toEqual(had);
    expect(await B.store.history.listVersions(id, metas[0]!.id)).toEqual(versions);
  });

  it('not when the remote project.json is another book’s, unreadable or of a newer format', async () => {
    for (const manifest of ['{"formatVersion":99,"id":"x"}', 'not json at all', null]) {
      const { A, B, id, metas, sync, remote, paths, text, trashedEverywhere } = await devices();
      const X = metas[0]!;
      await trashedEverywhere();
      const other = manifest ?? (await text(A, MANIFEST))!.replace(id, 'anotherbook0');
      remote().set(MANIFEST, { ...remote().get(MANIFEST)!, text: other, revision: 'by-hand' });
      remote().delete(trashOf(X.id));
      const versions = await B.store.history.listVersions(id, X.id);
      await sync(B);
      expect(await paths(B), other).toContain(trashOf(X.id));
      expect(await B.store.history.listVersions(id, X.id), other).toEqual(versions);
    }
  });

  it('not for a trash file changed here, nor one never synced: they are this device’s own and are pushed', async () => {
    const { A, B, id, metas, sync, remote, text, trashedEverywhere } = await devices();
    const [X, Y] = metas;
    await trashedEverywhere();
    const changed = serializeSceneFile(X!, 'Changed on B.');
    await B.store.writeRawFile(id, trashOf(X!.id), changed);
    await B.store.trash(id, Y!.id); // in B's trash, never pushed
    const versions = await B.store.history.db.versions.count();
    await A.store.emptyTrash(id);
    await sync(A);
    remote().delete(trashOf(Y!.id));
    await sync(B);
    expect(remote().get(trashOf(X!.id))!.text).toBe(changed);
    expect(remote().get(trashOf(Y!.id))!.text).toBe(await text(B, trashOf(Y!.id)));
    expect(await B.store.history.db.versions.count()).toBe(versions);
  });

  it('not when the listing was only late: a direct read finds the file, and nothing is removed or written', async () => {
    const { B, id, metas, sync, remote, paths, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    const had = await paths(B);
    const rev = remote().get(trashOf(X.id))!.revision;
    const versions = await B.store.history.listVersions(id, X.id);
    B.provider.unlisted.add(trashOf(X.id));
    B.provider.written = [];
    expect(await sync(B)).toEqual(quiet);
    expect(await paths(B)).toEqual(had);
    expect(B.provider.written).toEqual([]);
    expect(remote().get(trashOf(X.id))!.revision).toBe(rev);
    expect(await B.store.history.listVersions(id, X.id)).toEqual(versions);
  });

  it('a listing that was late about a trash file another device has since changed: the change is pulled, nothing removed', async () => {
    const { A, B, id, metas, sync, text, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    const changed = serializeSceneFile(X, 'Changed on A.');
    await A.store.writeRawFile(id, trashOf(X.id), changed);
    takeUnkept(); // the test changes A's trash copy by hand, as no code path does
    await sync(A);
    B.provider.unlisted.add(trashOf(X.id));
    await sync(B);
    expect(await text(B, trashOf(X.id))).toBe(changed);
  });

  it('only on the strength of a kept version (T2 review I2): with history out of reach the copy stays, is not pushed back, and goes on a later pass', async () => {
    const { A, B, id, metas, sync, remote, paths, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    await A.store.deleteForGood(id, trashOf(X.id));
    await sync(A);
    const versions = await B.store.history.listVersions(id, X.id);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keep = vi.spyOn(B.store.history, 'keep').mockResolvedValue(null);
    B.provider.written = [];
    const pass = await sync(B);
    expect(pass).toMatchObject({ outcome: 'ok', pulled: 0, pushed: 0 });
    expect(await paths(B)).toContain(trashOf(X.id));
    expect(B.provider.written).toEqual([]);
    expect([...remote().keys()]).not.toContain(trashOf(X.id));
    keep.mockRestore();
    await sync(B);
    expect(await paths(B)).not.toContain(trashOf(X.id));
    // (The version B kept when it removed its scene holds this very text, so it stands for it: T2 review M5.)
    expect((await B.store.history.listVersions(id, X.id)).length).toBeGreaterThanOrEqual(versions.length);
    expect((await B.store.history.listVersions(id, X.id))[0]).toMatchObject({ reason: 'remote-delete' });
    expect((await B.store.removedFromTrash(id)).map((r) => r.itemId)).toEqual([X.id]);
  });

  it('a blank trash file has nothing to keep: it goes with no version', async () => {
    const { A, B, id, sync, paths } = await devices();
    const blank = await A.store.createScene(id, null, 'Blank');
    await sync(A);
    await sync(B);
    await A.store.trash(id, blank.id);
    await sync(A);
    await sync(B);
    await A.store.deleteForGood(id, trashOf(blank.id));
    await sync(A);
    await sync(B);
    expect(await paths(B)).not.toContain(trashOf(blank.id));
    expect((await B.store.history.listVersions(id, blank.id)).map((v) => v.path)).not.toContain(trashOf(blank.id));
  });

  it('a scene trashed and deleted for good before the other device synced comes back from that device’s live file (T3 M4: title)', async () => {
    // A trashes and deletes for good before B ever syncs: B's live scene has no trash copy to go by,
    // so it is pushed back (D6 never reaches manuscript/): the scene returns, nothing is lost.
    const { A, B, id, metas, sync, paths } = await devices();
    const X = metas[0]!;
    await A.store.trash(id, X.id);
    await sync(A);
    await A.store.deleteForGood(id, trashOf(X.id));
    await sync(A);
    await sync(B);
    await sync(A);
    for (const d of [A, B]) {
      expect(await paths(d)).toContain(scenePath(X.id));
      expect((await d.store.readScene(id, X.id)).body).toBe('Opening words of scene 1.');
    }
  });
});

describe('a device on the build before this step (F27)', () => {
  it('pushes a trash file deleted for good back: it is in the trash again everywhere, and nothing is lost', async () => {
    const { A, B, C, id, metas, sync, syncOld, text, paths, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    await syncOld(C);
    const copy = (await text(C, trashOf(X.id)))!;
    await A.store.deleteForGood(id, trashOf(X.id));
    await sync(A);
    await sync(B); // B keeps a version and removes its copy
    await syncOld(C); // the older build pushes its clean copy back
    await sync(A);
    await sync(B);
    for (const d of [A, B, C]) {
      expect(await text(d, trashOf(X.id))).toBe(copy);
      expect(await paths(d)).not.toContain(scenePath(X.id));
    }
    expect(await B.store.removedFromTrash(id)).toEqual([]); // in the trash again, so no longer listed as removed
    expect(await sync(A)).toEqual(quiet);
    expect(await syncOld(C)).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('pushes the trash copy of a restored scene back: the scene stays live with its text, the copy is in the trash again, all agree', async () => {
    const { A, B, C, id, metas, sync, syncOld, text, paths, trashedEverywhere } = await devices();
    const X = metas[0]!;
    await trashedEverywhere();
    await syncOld(C);
    await A.store.restoreFromTrash(id, trashOf(X.id));
    await sync(A);
    await syncOld(C);
    await sync(B);
    await sync(A);
    await syncOld(C);
    const all = [...metas.map((s) => scenePath(s.id)), trashOf(X.id)].sort();
    for (const d of [A, B, C]) {
      expect(await paths(d)).toEqual(all);
      expect((await d.store.readScene(id, X.id)).body).toBe('Opening words of scene 1.');
    }
    // Restoring it again on this build only removes the copy: the book already has that text (F37).
    expect(await A.store.restoreFromTrash(id, trashOf(X.id))).toMatchObject({ where: 'already-there' });
    expect(await text(A, scenePath(X.id))).toBe(await text(C, scenePath(X.id)));
  });
});

describe('a scene trashed on another device whose trash copy and removal arrive in different passes (carry-forward (a))', () => {
  /**
   * A edits scene 1 without syncing and trashes it; its pass pushes the trash copy and stops before
   * the removal. B pulls the trash copy (newer words than B's scene), then A finishes.
   */
  async function split() {
    const t = await devices();
    const { A, B, id, metas, sync, paths } = t;
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'A’s last words before trashing.');
    await A.store.trash(id, X.id);
    A.provider.failRemovals = true;
    expect((await sync(A)).outcome).toBe('offline');
    await sync(B);
    expect(await paths(B)).toEqual([...metas.map((s) => scenePath(s.id)), trashOf(X.id)].sort());
    A.provider.failRemovals = false;
    await sync(A);
    return t;
  }

  it('stays trashed on B: its scene is removed, not pushed back, and B’s older words are kept in the trash and as a version', async () => {
    const { A, B, id, metas, sync, remote, paths, binder } = await split();
    const X = metas[0]!;
    B.provider.written = [];
    await sync(B);
    expect(await paths(B)).not.toContain(scenePath(X.id));
    expect(B.provider.written).not.toContain(scenePath(X.id));
    expect([...remote().keys()]).not.toContain(scenePath(X.id));
    expect(await binder(B)).not.toContain(X.id);
    const trash = (await B.store.listFiles(id)).filter((f) => f.path.startsWith('trash/')).map((f) => parseSceneFile(f.text).body).sort();
    expect(trash).toEqual(['A’s last words before trashing.', 'Opening words of scene 1.']);
    expect(await kept(B, id, X.id)).toContainEqual(['remote-delete', 'Opening words of scene 1.']);
    // B's older words, kept as an extra copy, reach A's trash.
    for (let i = 0; i < 2; i++) for (const d of [A, B]) await sync(d);
    expect(await sync(A)).toEqual(quiet);
    expect(await sync(B)).toEqual(quiet);
    expect(await paths(A)).toEqual(await paths(B));
    expect(await paths(A)).not.toContain(scenePath(X.id));
  });

  it('the same for a file row from before this step, which has no time of its own', async () => {
    const { B, id, metas, sync, paths } = await split();
    const X = metas[0]!;
    const row = (await B.store.db.files.get([id, scenePath(X.id)]))!;
    const { at: _at, ...old } = row;
    await B.store.db.files.put(old);
    await sync(B);
    expect(await paths(B)).not.toContain(scenePath(X.id));
  });

  it('not when B wrote or pulled the scene after the trash copy arrived: that text is newer than the trashing, and is pushed back', async () => {
    const { B, id, metas, sync, remote, paths } = await split();
    const X = metas[0]!;
    // B's scene is written (and marked in step) after the trash copy came.
    const row = (await B.store.db.files.get([id, scenePath(X.id)]))!;
    const trash = (await B.store.db.files.get([id, trashOf(X.id)]))!;
    await B.store.db.files.put({ ...row, at: trash.at! + 1 });
    await sync(B);
    expect(await paths(B)).toContain(scenePath(X.id));
    expect(remote().get(scenePath(X.id))!.text).toContain('Opening words of scene 1.');
  });

  it('an entry too', async () => {
    const { A, B, id, sync, paths } = await devices();
    const e = await A.store.createBibleEntry(id, 'character', 'Mara');
    await A.store.writeBibleEntry(id, e, 'A ferry pilot.');
    await sync(A);
    await sync(B);
    await A.store.writeBibleEntry(id, e, 'A ferry pilot, retired.');
    await A.store.trashBibleEntry(id, e.id);
    A.provider.failRemovals = true;
    await sync(A);
    await sync(B);
    A.provider.failRemovals = false;
    await sync(A);
    await sync(B);
    expect(await paths(B)).not.toContain(`bible/${e.id}.md`);
    for (let i = 0; i < 2; i++) for (const d of [A, B]) await sync(d);
    expect(await paths(A)).toEqual(await paths(B));
    expect(await paths(A)).not.toContain(`bible/${e.id}.md`);
  });
});
