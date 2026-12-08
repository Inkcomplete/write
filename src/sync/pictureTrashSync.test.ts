// The trash for pictures in the sync engine (step 8, T4; constraints 4 and 6; preflight F4, F5,
// F19, F26, F27, G7, G9): a restored picture keeps its id and its trash copy leaves the storage
// first; a picture deleted for good leaves the storage on the strength of a `forGood` tombstone;
// a clean trash copy the storage no longer has goes here too (D6), behind the guards of the text
// trash; a device on the step 7 build can put a restored picture back in the trash, and nothing is lost.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { OfflineError, type ProjectRef } from '../storage/types';
import { picturesOf } from '../project/manifest';
import { isPicturePath, picturePath, pictureTrashPath } from '../project/paths';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { syncOnceBeforeTrash } from './testing/picturePhaseBeforeTrash';

afterEach(() => vi.restoreAllMocks());

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`picture-trash-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

/** Bytes that start as a JPEG does; `seed` makes them differ. */
function jpeg(seed = 1, size = 256): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed * 7) & 0xff);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}

/** A MemoryProvider that logs its calls, can hide paths from the listing, fail a call, or run something in the middle of one. */
class Logged extends MemoryProvider {
  log: string[] = [];
  hidden = new Set<string>();
  fail: ((op: string, path: string) => Error | null) | null = null;
  during: ((op: string, path: string) => Promise<void>) | null = null;
  private async before(op: string, path: string): Promise<void> {
    this.log.push(`${op} ${path}`);
    const error = this.fail?.(op, path);
    if (error) throw error;
    await this.during?.(op, path);
  }
  override async list(project: ProjectRef) {
    return (await super.list(project)).filter((f) => !this.hidden.has(f.path));
  }
  override async readBytes(project: ProjectRef, path: string) {
    await this.before('readBytes', path);
    return super.readBytes(project, path);
  }
  override async writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, contentType: string, ifRevision: string | null) {
    await this.before('writeBytes', path);
    return super.writeBytes(project, path, bytes, contentType, ifRevision);
  }
  override async remove(project: ProjectRef, path: string, ifRevision: string) {
    await this.before('remove', path);
    return super.remove(project, path, ifRevision);
  }
}

interface Device {
  store: ProjectStore;
  provider: Logged;
}

const ip = (id: string) => picturePath(id, 'jpg');
const tp = (id: string) => pictureTrashPath(id, 'jpg');

/** Devices A, B and C on one linked novel; `old` devices run the step 7 picture phase. */
async function devices(old: ('A' | 'B' | 'C')[] = []) {
  const backing: MemoryBacking = new Map();
  const make = async (): Promise<Device> => ({ store: await newStore(), provider: new Logged(backing) });
  const [A, B, C] = [await make(), await make(), await make()];
  const m = await A.store.createProject('The Salt Road', 'novel');
  const s1 = await A.store.createScene(m.id, null, 'One');
  await A.store.writeScene(m.id, s1, 'The lighthouse was dark.');
  const { ref } = await linkProject(A.store, A.provider, m.id);
  await openRemoteProject(B.store, B.provider, ref);
  await openRemoteProject(C.store, C.provider, ref);
  const id = m.id;
  const isOld = (d: Device) => old.some((name) => ({ A, B, C })[name] === d);
  const sync = (d: Device) => (isOld(d) ? syncOnceBeforeTrash(d.store, d.provider, id) : syncOnce(d.store, d.provider, id));
  /** Every device syncs, in the order given, `rounds` times. */
  const settle = async (order: Device[] = [A, B, C], rounds = 3) => {
    for (let r = 0; r < rounds; r++) for (const d of order) expect(await sync(d)).toMatchObject({ outcome: 'ok' });
  };
  const files = () => backing.get(ref.id)!.files;
  /** The picture files in the storage, sorted. */
  const remote = () => [...files().keys()].filter(isPicturePath).sort();
  const here = async (d: Device) => (await d.store.pictureSyncSnapshot(id)).files.map((f) => f.path).sort();
  const tombs = async (d: Device) => (await d.store.pictureSyncSnapshot(id)).tombstones;
  const list = async (d: Device) => picturesOf(await d.store.loadManifest(id)).map((p) => [p.id, p.description]);
  const bytesAt = async (d: Device, path: string) => [...((await d.store.pictureBytesAt(id, path)) ?? [])];
  const add = (d: Device, bytes: Uint8Array, description = 'A lighthouse') => d.store.addPicture(id, { bytes, ext: 'jpg', width: 40, height: 30 }, description);
  /** A picture added on A and trashed on A, known to every device: live nowhere, in the trash everywhere. */
  const trashedEverywhere = async (bytes = jpeg(1), description = 'A lighthouse') => {
    const p = await add(A, bytes, description);
    await settle();
    await A.store.trashPicture(id, p.id);
    await settle();
    expect(remote()).toEqual([tp(p.id)]);
    for (const d of [A, B, C]) expect(await here(d)).toEqual([tp(p.id)]);
    return p;
  };
  return { A, B, C, id, ref, sync, settle, files, remote, here, tombs, list, bytesAt, add, trashedEverywhere };
}

describe('restoring a picture from the trash, across devices (F4, G9)', () => {
  it('A restores, B and C follow: live under the same id on all three, the trash copy gone from all three and from the storage', async () => {
    const { A, B, C, id, settle, remote, here, tombs, list, bytesAt, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    expect(await A.store.restoreFromTrash(id, tp(p.id))).toMatchObject({ kind: 'picture', id: p.id, where: 'pictures', asNew: false });
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect(await bytesAt(d, ip(p.id))).toEqual([...jpeg(1)]);
      expect(await tombs(d)).toEqual([]);
      // The description is the one A remembered from its own trashing.
      expect(await list(d)).toEqual([[p.id, 'A lighthouse']]);
      expect(await d.store.trashIndex(id)).toEqual([]);
      expect(await d.store.history.db.trashed.count()).toBe(0);
    }
  });

  it('the trash copy is removed from the storage before the picture is pushed to images/, so no device ever sees the two together', async () => {
    const { A, B, id, sync, files, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.restoreFromTrash(id, tp(p.id));
    A.provider.log = [];
    const together: boolean[] = [];
    A.provider.during = async () => void together.push(files().has(ip(p.id)) && files().has(tp(p.id)));
    await sync(A);
    const [removed, pushed] = [A.provider.log.indexOf(`remove ${tp(p.id)}`), A.provider.log.indexOf(`writeBytes ${ip(p.id)}`)];
    expect(removed).toBeGreaterThanOrEqual(0);
    expect(pushed).toBeGreaterThan(removed);
    expect(together).not.toContain(true);
    // B, coming in between any two calls of A's pass, would never have removed the restored picture as a leftover.
    await sync(B);
    expect(B.provider.log.filter((l) => l.startsWith('remove '))).toEqual([]);
  });

  it('when the trash copy cannot be removed in this pass, the picture is not pushed either; the next pass does both', async () => {
    const { A, B, C, id, sync, settle, remote, here, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.restoreFromTrash(id, tp(p.id));
    A.provider.fail = (op, path) => (op === 'remove' && path === tp(p.id) ? new OfflineError() : null);
    expect((await sync(A)).pictureFailures).toEqual([{ path: tp(p.id), reason: 'offline' }]);
    expect(remote()).toEqual([tp(p.id)]);
    expect(await here(A)).toEqual([ip(p.id)]);
    A.provider.fail = null;
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) expect(await here(d)).toEqual([ip(p.id)]);
  });

  it('restored before its trashing had reached the storage: the file still in images/ is adopted, nothing is uploaded twice', async () => {
    const { A, B, id, sync, settle, remote, here, tombs, add } = await devices();
    const p = await add(A, jpeg(1));
    await settle();
    await A.store.trashPicture(id, p.id);
    await A.store.restoreFromTrash(id, tp(p.id));
    // The trash copy was never pushed as far as A knows; the tombstone is there in case it was (a lost answer).
    expect((await tombs(A)).map((t) => t.path)).toEqual([tp(p.id)]);
    A.provider.log = [];
    await sync(A);
    expect(await tombs(A)).toEqual([]);
    expect(A.provider.log.filter((l) => l.startsWith('remove ') || l.startsWith('writeBytes '))).toEqual([]);
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B]) expect(await here(d)).toEqual([ip(p.id)]);
    expect((await A.store.pictureSyncSnapshot(id)).files[0]).toMatchObject({ dirty: false });
  });

  it('a device that only knows the picture from the trash restores it with an empty description, which then reaches the others', async () => {
    const { A, B, C, id, settle, list, here, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    expect(await B.store.restoreFromTrash(id, tp(p.id))).toMatchObject({ title: '', asNew: false });
    await settle([B, A, C]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect(await list(d)).toEqual([[p.id, '']]);
    }
  });

  it('A and B both restore: one picture, live on all three', async () => {
    const { A, B, C, id, settle, remote, here, list, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.restoreFromTrash(id, tp(p.id));
    await B.store.restoreFromTrash(id, tp(p.id));
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect((await list(d)).map(([pid]) => pid)).toEqual([p.id]);
    }
  });

  it('a picture restored as new (other bytes live under its id) arrives on the others as a picture of its own', async () => {
    const { A, B, C, id, ref, settle, remote, here, bytesAt, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    // The file comes back by hand with other bytes: every device takes it as the picture.
    await A.provider.writeBytes(ref, ip(p.id), jpeg(9), 'image/jpeg', null);
    await settle();
    for (const d of [A, B, C]) expect(await here(d)).toEqual([ip(p.id), tp(p.id)]);
    const restored = await B.store.restoreFromTrash(id, tp(p.id));
    expect(restored.asNew).toBe(true);
    await settle();
    expect(remote()).toEqual([ip(p.id), ip(restored.id)].sort());
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id), ip(restored.id)].sort());
      expect(await bytesAt(d, ip(p.id))).toEqual([...jpeg(9)]);
      expect(await bytesAt(d, ip(restored.id))).toEqual([...jpeg(1)]);
    }
  });
});

describe('deleting a picture for good and emptying the trash, across devices (constraint 4, F4, F39)', () => {
  it('A deletes for good: the trash copy leaves the storage, and B and C, clean, drop theirs', async () => {
    const { A, B, C, id, settle, remote, here, tombs, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    await settle();
    expect(remote()).toEqual([]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([]);
      expect(await tombs(d)).toEqual([]);
      expect(await d.store.trashIndex(id)).toEqual([]);
      expect(await d.store.history.db.trashed.count()).toBe(0);
      // Pictures have no history: nothing is listed as removed on another device.
      expect(await d.store.removedFromTrash(id)).toEqual([]);
    }
  });

  it('A empties a trash of text and pictures: all of it leaves the storage; a live picture and live text stay everywhere', async () => {
    const { A, B, C, id, settle, remote, here, files, add, trashedEverywhere } = await devices();
    const p = await trashedEverywhere(jpeg(1));
    const live = await add(A, jpeg(2), 'Live');
    const q = await add(A, jpeg(3), 'Second');
    const s = await A.store.createScene(id, null, 'Two', 'text', 'The ferry left.');
    await settle();
    await A.store.trashPicture(id, q.id);
    await A.store.trash(id, s.id);
    await settle();
    expect(await A.store.emptyTrash(id)).toEqual({ removed: 3 });
    await settle();
    expect(remote()).toEqual([ip(live.id)]);
    expect([...files().keys()].filter((path) => path.startsWith('trash/'))).toEqual([]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(live.id)]);
      expect(await d.store.trashIndex(id)).toEqual([]);
      expect((await d.store.filePaths(id)).filter((path) => path.startsWith('manuscript/'))).toHaveLength(1);
    }
    void p;
  });

  it('trashed and deleted for good before any sync, on the only device that has the picture: it leaves images/ in the storage too', async () => {
    const { A, id, sync, remote, here, tombs, add } = await devices();
    const p = await add(A, jpeg(1));
    await sync(A);
    expect(remote()).toEqual([ip(p.id)]);
    await A.store.trashPicture(id, p.id);
    await A.store.deleteForGood(id, tp(p.id));
    await sync(A);
    await sync(A);
    expect(remote()).toEqual([]);
    expect(await here(A)).toEqual([]);
    expect(await tombs(A)).toEqual([]);
  });

  it('the same while another device still holds the picture live: it comes back from there, and nothing is stuck', async () => {
    const { A, B, C, id, settle, remote, here, tombs, list, add } = await devices();
    const p = await add(A, jpeg(1));
    await settle();
    await A.store.trashPicture(id, p.id);
    await A.store.deleteForGood(id, tp(p.id));
    await settle([A, B, C], 4);
    // A device that never saw the trashing pushes its live picture back (as for text: the deletion does not stick there).
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect(await tombs(d)).toEqual([]);
      expect((await list(d)).map(([pid]) => pid)).toEqual([p.id]);
    }
  });

  it('a trash copy changed in the storage after it was deleted for good here is not those bytes: it comes back to the trash', async () => {
    const { A, id, ref, sync, remote, here, bytesAt, tombs, files, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    files().set(tp(p.id), { text: '', bytes: jpeg(7), revision: crypto.randomUUID(), modified: new Date().toISOString() });
    await sync(A);
    expect(remote()).toEqual([tp(p.id)]);
    expect(await here(A)).toEqual([tp(p.id)]);
    expect(await bytesAt(A, tp(p.id))).toEqual([...jpeg(7)]);
    expect(await tombs(A)).toEqual([]);
    void ref;
  });

  it('the same bytes under a new revision (the storage changed it by itself) are still what was deleted: removed', async () => {
    const { A, id, sync, remote, tombs, files, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    files().set(tp(p.id), { ...files().get(tp(p.id))!, revision: crypto.randomUUID() });
    await sync(A);
    expect(remote()).toEqual([]);
    expect(await tombs(A)).toEqual([]);
  });

  it('a removal that did not go through is tried again by the next pass', async () => {
    const { A, id, sync, remote, tombs, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    A.provider.fail = (op) => (op === 'remove' ? new OfflineError() : null);
    await sync(A);
    expect(remote()).toEqual([tp(p.id)]);
    expect(await tombs(A)).toHaveLength(1);
    A.provider.fail = null;
    await sync(A);
    expect(remote()).toEqual([]);
    expect(await tombs(A)).toEqual([]);
  });
});

describe('a trash copy whose push reached the storage unknown to this device (the answer was lost)', () => {
  /** A trashes a picture every device has live; the push of the trash copy lands in the storage, but A never hears. */
  const lostPush = async () => {
    const t = await devices();
    const { A, id, sync, settle, add, remote } = t;
    const p = await add(A, jpeg(1));
    await settle();
    await A.store.trashPicture(id, p.id);
    const real = A.provider.writeBytes.bind(A.provider);
    let lost = false;
    vi.spyOn(A.provider, 'writeBytes').mockImplementation(async (ref, path, bytes, type, ifRevision) => {
      const out = await real(ref, path, bytes, type, ifRevision);
      if (path === tp(p.id) && !lost) {
        lost = true;
        throw new OfflineError();
      }
      return out;
    });
    expect((await sync(A)).pictureFailures).toEqual([{ path: tp(p.id), reason: 'offline' }]);
    expect(remote()).toEqual([ip(p.id), tp(p.id)]);
    return { ...t, p };
  };

  it('restored: the copy in the storage is removed all the same, and the picture is live everywhere and in no trash', async () => {
    const { A, B, C, id, settle, remote, here, tombs, p } = await lostPush();
    await A.store.restoreFromTrash(id, tp(p.id));
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect(await tombs(d)).toEqual([]);
    }
  });

  it('deleted for good: the copy in the storage is removed all the same (B and C, which never saw the trashing, keep the picture live)', async () => {
    const { A, B, C, id, sync, settle, remote, here, tombs, p } = await lostPush();
    await A.store.deleteForGood(id, tp(p.id));
    await sync(A);
    await sync(A);
    expect(remote()).toEqual([]);
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect(await tombs(d)).toEqual([]);
    }
  });
});

describe('a picture deleted for good that the list names again (a merge of project.json can bring an entry back)', () => {
  it('its entry goes with it: no device is left listing a picture whose bytes are nowhere', async () => {
    const { A, B, C, id, settle, remote, list, tombs, add } = await devices();
    const p = await add(A, jpeg(1));
    const entry = picturesOf(await A.store.loadManifest(id))[0];
    await A.store.trashPicture(id, p.id);
    // What a merge does when the other side still lists the picture and this side has no start in common.
    await A.store.mendPictureList(id, [entry], []);
    await A.store.emptyTrash(id);
    expect(await list(A)).toEqual([[p.id, 'A lighthouse']]);
    await settle();
    expect(remote()).toEqual([]);
    for (const d of [A, B, C]) {
      expect(await list(d)).toEqual([]);
      expect(await tombs(d)).toEqual([]);
    }
  });

  it('an entry whose bytes are nowhere and that this device did not delete is kept: they may be on their way', async () => {
    const { A, B, id, settle, list, add } = await devices();
    const p = await add(A, jpeg(1));
    const entry = picturesOf(await A.store.loadManifest(id))[0];
    await B.store.mendPictureList(id, [entry], []);
    A.provider.fail = (op) => (op === 'writeBytes' ? new OfflineError() : null);
    for (let r = 0; r < 2; r++) await syncOnce(B.store, B.provider, id);
    expect(await list(B)).toEqual([[p.id, 'A lighthouse']]);
    A.provider.fail = null;
    await settle();
    expect(await list(B)).toEqual([[p.id, 'A lighthouse']]);
  });
});

describe('restore against delete for good (constraint 4: a delete never reaches outside the trash)', () => {
  it('A deletes for good while B restored: the restore wins, the picture is live on all three', async () => {
    const { A, B, C, id, settle, remote, here, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    await B.store.restoreFromTrash(id, tp(p.id));
    await settle([A, B, C]);
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) expect(await here(d)).toEqual([ip(p.id)]);
  });

  it('the other way round, and with the restorer syncing first', async () => {
    const { A, B, C, id, settle, remote, here, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.restoreFromTrash(id, tp(p.id));
    await B.store.deleteForGood(id, tp(p.id));
    await settle([A, B, C]);
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) expect(await here(d)).toEqual([ip(p.id)]);
  });

  it('restored on B while the pass that brought its trash copy is still under way: B does not delete its live picture on the strength of a copy that is gone', async () => {
    const { A, B, C, id, sync, settle, remote, here, bytesAt, add } = await devices();
    const p = await add(A, jpeg(1));
    await settle();
    await A.store.trashPicture(id, p.id);
    await sync(A);
    // B's pass pulls trash/<id>; before it reaches images/<id> the writer on B restores the picture from the trash.
    const pull = B.store.applyPicturePull.bind(B.store);
    vi.spyOn(B.store, 'applyPicturePull').mockImplementation(async (...args) => {
      const stored = await pull(...args);
      if (args[1] === tp(p.id)) expect(await B.store.restoreFromTrash(id, tp(p.id))).toMatchObject({ where: 'already-there' });
      return stored;
    });
    await sync(B);
    vi.restoreAllMocks();
    // The bytes are still on B, whatever the pass had seen in the trash.
    expect(await bytesAt(B, ip(p.id))).toEqual([...jpeg(1)]);
    await settle([B, A, C], 4);
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect(await bytesAt(d, ip(p.id))).toEqual([...jpeg(1)]);
    }
  });

  it('A restores while B, which never saw the trashing, still holds the picture live: one picture, no second upload on B', async () => {
    const { A, B, id, sync, remote, here, add } = await devices();
    const p = await add(A, jpeg(1));
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    await sync(A);
    await A.store.restoreFromTrash(id, tp(p.id));
    await sync(A);
    B.provider.log = [];
    await sync(B);
    expect(B.provider.log.filter((l) => l.startsWith('writeBytes ') || l.startsWith('remove '))).toEqual([]);
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B]) expect(await here(d)).toEqual([ip(p.id)]);
  });
});

describe('D6 for trash pictures: only behind its guards (F4, F5, G7)', () => {
  it('a trash copy removed from the storage by hand goes on every device (pictures have no history)', async () => {
    const { A, B, C, settle, remote, here, files, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    files().delete(tp(p.id));
    await settle();
    expect(remote()).toEqual([]);
    for (const d of [A, B, C]) expect(await here(d)).toEqual([]);
  });

  it('a trash copy still to be pushed is this device’s own: pushed, never removed', async () => {
    const { A, id, sync, settle, remote, here, add } = await devices();
    const p = await add(A, jpeg(1));
    await settle();
    await A.store.trashPicture(id, p.id); // dirty, never synced; the storage has no trash/<id>
    await sync(A);
    expect(remote()).toEqual([tp(p.id)]);
    expect(await here(A)).toEqual([tp(p.id)]);
  });

  it('an emptied folder (no project.json in the listing): everything is pushed back, the trash picture too', async () => {
    const { A, B, id, sync, remote, here, files, add, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    const live = await add(A, jpeg(2), 'Live');
    await sync(A);
    await sync(B);
    files().clear();
    await sync(B);
    expect(remote()).toEqual([ip(live.id), tp(p.id)].sort());
    expect(await here(B)).toEqual([ip(live.id), tp(p.id)].sort());
    expect(files().has('project.json')).toBe(true);
    void id;
  });

  it('a listing that is only late: the direct read finds the file, and the copy stays and is not uploaded again', async () => {
    const { B, sync, remote, here, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    B.provider.hidden.add(tp(p.id));
    B.provider.log = [];
    await sync(B);
    expect(B.provider.log).toEqual([`readBytes ${tp(p.id)}`]);
    expect(await here(B)).toEqual([tp(p.id)]);
    expect(remote()).toEqual([tp(p.id)]);
  });

  it('a copy the writer deleted for good while the pass was looking is simply gone: nothing is pushed back', async () => {
    const { A, B, id, sync, remote, here, files, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    await sync(A);
    // B's pass confirms the absence by a read; meanwhile the writer on B deletes the copy for good.
    B.provider.fail = (op, path) => {
      if (op === 'readBytes' && path === tp(p.id)) void B.store.deleteForGood(id, tp(p.id));
      return null;
    };
    await sync(B);
    await sync(B);
    expect(await here(B)).toEqual([]);
    expect(remote()).toEqual([]);
    expect((await B.store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
    void files;
  });

  it('never images/: a live picture removed from the storage by hand is pushed again, with a trash emptied beside it', async () => {
    const { A, B, id, settle, remote, here, files, add, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    const live = await add(A, jpeg(2), 'Live');
    await settle();
    files().delete(ip(live.id));
    files().delete(tp(p.id));
    await settle();
    expect(remote()).toEqual([ip(live.id)]);
    for (const d of [A, B]) expect(await here(d)).toEqual([ip(live.id)]);
    void id;
  });

  it('a removal from images/ that was waiting for a trash copy another device then deleted for good is dropped with it (B had removed the leftover file itself): gone everywhere, nothing is stuck', async () => {
    const { A, B, id, sync, settle, remote, here, tombs, add } = await devices();
    const p = await add(A, jpeg(1));
    await sync(A);
    await A.store.trashPicture(id, p.id);
    // A's pass pushes the trash copy, but its removal of images/<id> does not go through.
    A.provider.fail = (op, path) => (op === 'remove' && path === ip(p.id) ? new OfflineError() : null);
    await sync(A);
    A.provider.fail = null;
    expect(remote()).toEqual([ip(p.id), tp(p.id)]);
    expect((await tombs(A)).map((t) => t.path)).toEqual([ip(p.id)]);
    // B takes the trash copy and deletes it for good.
    await sync(B);
    await B.store.deleteForGood(id, tp(p.id));
    await sync(B);
    await settle([A, B], 4);
    // The picture is in one state everywhere and A holds no removal that can never run.
    expect(await tombs(A)).toEqual([]);
    expect(await tombs(B)).toEqual([]);
    expect(await here(A)).toEqual(await here(B));
    expect(remote()).toEqual([]);
    expect(remote()).toEqual(await here(A));
  });
});

describe('the trash copy and the removal arrive in different passes (carry-forward (a), for pictures)', () => {
  it('B takes the trash copy in one pass and the removal from images/ in a later one: the picture ends in the trash on both, never pushed back', async () => {
    const { A, B, id, sync, remote, here, list, add } = await devices();
    const p = await add(A, jpeg(1));
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    A.provider.fail = (op, path) => (op === 'remove' && path === ip(p.id) ? new OfflineError() : null);
    await sync(A);
    A.provider.fail = null;
    await sync(B); // the trash copy arrives; images/<id> is still in the storage
    expect(await here(B)).toEqual([ip(p.id), tp(p.id)]);
    await sync(A); // now the removal goes through
    expect(remote()).toEqual([tp(p.id)]);
    B.provider.log = [];
    await sync(B);
    expect(B.provider.log.filter((l) => l.startsWith('writeBytes '))).toEqual([]);
    expect(remote()).toEqual([tp(p.id)]);
    for (const d of [A, B]) {
      expect(await here(d)).toEqual([tp(p.id)]);
      expect(await list(d)).toEqual([]);
    }
  });
});

describe('a device on the step 7 build (F27): convergence without loss, not a deletion that sticks', () => {
  it('A restores; B, on the older build, puts the picture back in the trash; all devices end the same and the bytes are kept', async () => {
    const { A, B, C, id, settle, remote, here, bytesAt, trashedEverywhere } = await devices(['B']);
    const p = await trashedEverywhere();
    await A.store.restoreFromTrash(id, tp(p.id));
    await settle([A, B, C], 4);
    expect(remote()).toEqual([tp(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([tp(p.id)]);
      expect(await bytesAt(d, tp(p.id))).toEqual([...jpeg(1)]);
      expect((await d.store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
    }
    // Another round changes nothing: no ping-pong.
    A.provider.log = [];
    B.provider.log = [];
    await settle([A, B, C], 2);
    expect([...A.provider.log, ...B.provider.log].filter((l) => !l.startsWith('readBytes'))).toEqual([]);
  });

  it('A restores and the older build syncs after every other device has it live: it still ends in one state everywhere', async () => {
    const { A, B, C, id, sync, settle, remote, here, trashedEverywhere } = await devices(['B']);
    const p = await trashedEverywhere();
    await A.store.restoreFromTrash(id, tp(p.id));
    await sync(A);
    await sync(C);
    expect(await here(C)).toEqual([ip(p.id)]);
    await settle([B, A, C], 4);
    const state = await here(A);
    expect(state).toHaveLength(1);
    for (const d of [B, C]) expect(await here(d)).toEqual(state);
    expect(remote()).toEqual(state);
  });

  it('A deletes for good; B, on the older build, pushes its clean trash copy back; it is in the trash again everywhere', async () => {
    const { A, B, C, id, settle, remote, here, bytesAt, trashedEverywhere } = await devices(['B']);
    const p = await trashedEverywhere();
    await A.store.deleteForGood(id, tp(p.id));
    await settle([A, B, C], 4);
    expect(remote()).toEqual([tp(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([tp(p.id)]);
      expect(await bytesAt(d, tp(p.id))).toEqual([...jpeg(1)]);
    }
  });

  it('the older build trashes and adds as ever beside a device on this build', async () => {
    const { A, B, C, id, settle, remote, here, add } = await devices(['B']);
    const p = await add(B, jpeg(1));
    const q = await add(A, jpeg(2));
    await settle();
    await B.store.trashPicture(id, p.id);
    await A.store.trashPicture(id, q.id);
    await settle([B, A, C], 4);
    expect(remote()).toEqual([tp(p.id), tp(q.id)].sort());
    for (const d of [A, B, C]) expect(await here(d)).toEqual([tp(p.id), tp(q.id)].sort());
  });
});

describe('a picture trashed while it downloads stays trashed (step 7, 3b review M1)', () => {
  it('the pull does not bring it back; the next pass moves it to the trash everywhere and its description is not wiped', async () => {
    const { A, B, C, id, sync, settle, remote, here, list, add } = await devices();
    const p = await add(A, jpeg(1), 'A lighthouse');
    await sync(A);
    // B has the entry (text pass) and is reading the file when the writer trashes the placeholder.
    B.provider.during = async (op, path) => {
      if (op !== 'readBytes' || path !== ip(p.id)) return;
      B.provider.during = null;
      await B.store.trashPicture(id, p.id);
    };
    await sync(B);
    expect(await here(B)).toEqual([]);
    await settle([B, A, C], 4);
    expect(remote()).toEqual([tp(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([tp(p.id)]);
      expect(await list(d)).toEqual([]);
    }
    expect((await B.store.trashIndex(id))[0]).toMatchObject({ kind: 'picture', title: 'A lighthouse' });
  });
});

describe('a picture withdrawn while its push is on the way (step 7 final review M13)', () => {
  it('the file the push left in the storage is removed again: no stray file, no removal that waits for ever', async () => {
    const { A, id, sync, remote, here, tombs, list, add } = await devices();
    const p = await add(A, jpeg(1));
    A.provider.during = async (op, path) => {
      if (op !== 'writeBytes' || path !== ip(p.id)) return;
      A.provider.during = null;
      await A.store.withdrawPicture(id, p.id); // the writer cancelled: not yet sent, as far as the store knows
    };
    await sync(A);
    expect(await here(A)).toEqual([]);
    expect(await tombs(A)).toMatchObject([{ path: ip(p.id), forGood: true }]);
    await sync(A);
    expect(remote()).toEqual([]);
    expect(await tombs(A)).toEqual([]);
    expect(await list(A)).toEqual([]);
  });
});

describe('review round 1 (T4 review C1, I1, M1, M2)', () => {
  it('C1: restore finds the picture already there; the pass deletes the live picture before the trash copy goes: the bytes are put back, not lost', async () => {
    const { A, B, C, id, sync, settle, remote, here, bytesAt, list, add } = await devices();
    const p = await add(A, jpeg(1));
    await settle();
    await A.store.trashPicture(id, p.id);
    await sync(A);
    await sync(C);
    expect(remote()).toEqual([tp(p.id)]);
    // B's pass has pulled trash/<id> and is about to delete images/<id> as trashed elsewhere. The
    // writer presses Restore: its first step has run, and the pass gets in at its list step.
    const del = B.store.applyPictureRemoteDelete.bind(B.store);
    const inner = B.store as unknown as { updateManifest: (...a: unknown[]) => Promise<unknown> };
    const upd = inner.updateManifest.bind(B.store);
    let answer: unknown;
    let once = false;
    vi.spyOn(B.store, 'applyPictureRemoteDelete').mockImplementation(async (...args) => {
      if (once) return del(...args);
      once = true;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let reached!: () => void;
      const atList = new Promise<void>((r) => (reached = r));
      const spy = vi.spyOn(inner, 'updateManifest').mockImplementation(async (...a) => {
        reached();
        await gate;
        return upd(...a);
      });
      const restore = B.store.restoreFromTrash(id, tp(p.id));
      await atList;
      spy.mockImplementation(upd);
      const done = await del(...args);
      release();
      answer = await restore;
      return done;
    });
    await sync(B);
    vi.restoreAllMocks();
    expect(answer).toMatchObject({ kind: 'picture', id: p.id, restoredTo: ip(p.id) });
    expect(await here(B)).toEqual([ip(p.id)]);
    expect(await bytesAt(B, ip(p.id))).toEqual([...jpeg(1)]);
    await settle([B, A, C], 4);
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) {
      expect(await here(d)).toEqual([ip(p.id)]);
      expect((await list(d)).map(([x]) => x)).toEqual([p.id]);
    }
  });

  it('I1: A’s removal from images/ still waits when B restores; A, syncing alone, never removes the restored picture from the storage', async () => {
    const { A, B, id, sync, remote, here, tombs, add } = await devices();
    const p = await add(A, jpeg(1));
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    A.provider.fail = (op, path) => (op === 'remove' && path === ip(p.id) ? new OfflineError() : null);
    await sync(A);
    A.provider.fail = null;
    expect(remote()).toEqual([ip(p.id), tp(p.id)]);
    await sync(B);
    expect(await here(B)).toEqual([ip(p.id), tp(p.id)]);
    expect(await B.store.restoreFromTrash(id, tp(p.id))).toMatchObject({ where: 'already-there' });
    await sync(B);
    expect(remote()).toEqual([ip(p.id)]);
    // B is never seen again.
    for (let i = 0; i < 4; i++) {
      await sync(A);
      expect(remote()).toEqual([ip(p.id)]);
    }
    expect(await here(A)).toEqual([ip(p.id)]);
    expect(await tombs(A)).toEqual([]);
  });

  it('M1: a listing that still shows the trash copy A removed when it restored: B does not remove the restored picture as a leftover', async () => {
    const { A, B, C, id, ref, sync, settle, remote, here, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    const stale = (await B.provider.list(ref)).find((f) => f.path === tp(p.id))!;
    await A.store.restoreFromTrash(id, tp(p.id));
    await sync(A);
    expect(remote()).toEqual([ip(p.id)]);
    const real = B.provider.list.bind(B.provider);
    const late = vi.spyOn(B.provider, 'list').mockImplementation(async (r) => [...(await real(r)), stale]);
    B.provider.log = [];
    await sync(B);
    expect(B.provider.log.filter((l) => l.startsWith('remove '))).toEqual([]);
    expect(remote()).toEqual([ip(p.id)]);
    late.mockRestore();
    await settle();
    expect(remote()).toEqual([ip(p.id)]);
    for (const d of [A, B, C]) expect(await here(d)).toEqual([ip(p.id)]);
  });

  it('M2: the trash copy was replaced by hand with something that is no picture: the restored picture is pushed all the same', async () => {
    const { A, id, ref, sync, remote, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    const was = (await A.provider.list(ref)).find((f) => f.path === tp(p.id))!;
    await A.provider.writeBytes(ref, tp(p.id), new TextEncoder().encode('not a picture at all'), 'image/jpeg', was.revision);
    await A.store.restoreFromTrash(id, tp(p.id));
    expect((await sync(A)).pictureFailures).toEqual([{ path: tp(p.id), reason: 'not-a-picture' }]);
    expect(remote()).toEqual([ip(p.id), tp(p.id)]);
  });

  it('M2: the trash copy was replaced by hand with a file too large to be a picture: the restored picture is pushed all the same (T4 re-review)', async () => {
    const { A, id, sync, remote, files, trashedEverywhere } = await devices();
    const p = await trashedEverywhere();
    const big = new Uint8Array(4_000_001).fill(7);
    big.set([0xff, 0xd8, 0xff, 0xe0]);
    // By hand: the app's own writes refuse a file this large.
    files().set(tp(p.id), { text: '', bytes: big, revision: crypto.randomUUID(), modified: new Date().toISOString() });
    await A.store.restoreFromTrash(id, tp(p.id));
    expect((await sync(A)).pictureFailures).toEqual([{ path: tp(p.id), reason: 'too-large' }]);
    expect(remote()).toEqual([ip(p.id), tp(p.id)]);
  });
});
