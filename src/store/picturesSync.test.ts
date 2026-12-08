// Step 7, Task 3b: the store's side of the picture phase of a sync pass. A picture row is a file
// whose content is its digest; its bytes are read only to push them. Nothing here touches the
// files table but the picture list in project.json.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from './projectStore';
import { pictureDigest } from './picturesDb';
import { picturesOf } from '../project/manifest';
import { isPicturePath, picturePath, pictureTrashPath } from '../project/paths';

let n = 0;
async function fresh() {
  const store = new ProjectStore(`pictures-store-sync-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('x', 'novel');
  return { store, id: m.id };
}

function jpeg(seed = 1, size = 64): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 13 + seed) & 0xff);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}
const file = (bytes: Uint8Array) => ({ bytes, ext: 'jpg' as const, width: 40, height: 30 });
const P = picturePath('k3v9q2m8x1ab', 'jpg');

describe('the picture rows a sync pass works on', () => {
  it('the snapshot lists rows and tombstones without their bytes; the bytes are read one picture at a time', async () => {
    const { store, id } = await fresh();
    const p = await store.addPicture(id, file(jpeg(1)), 'A lighthouse');
    const snap = await store.pictureSyncSnapshot(id);
    expect(snap.files).toEqual([{ path: picturePath(p.id, 'jpg'), digest: await pictureDigest(jpeg(1)), size: 64, localRev: 1, remoteRev: null, dirty: true }]);
    expect(snap.tombstones).toEqual([]);
    expect([...(await store.pictureBytesAt(id, picturePath(p.id, 'jpg')))!]).toEqual([...jpeg(1)]);
    expect(await store.pictureBytesAt(id, P)).toBeNull();
  });

  it('a pushed picture is clean at its remote revision; one trashed while its push was on the way leaves a tombstone', async () => {
    const { store, id } = await fresh();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    const at = picturePath(p.id, 'jpg');
    await store.markPicturePushed(id, at, 1, 'r1', await pictureDigest(jpeg(1)));
    expect((await store.pictureSyncSnapshot(id)).files[0]).toMatchObject({ remoteRev: 'r1', dirty: false });

    const q = await store.addPicture(id, file(jpeg(2)), 'd');
    await store.trashPicture(id, q.id); // never pushed as far as the store knows: no tombstone yet
    await store.markPicturePushed(id, picturePath(q.id, 'jpg'), 1, 'r2', await pictureDigest(jpeg(2)));
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([{ path: picturePath(q.id, 'jpg'), remoteRev: 'r2', digest: await pictureDigest(jpeg(2)) }]);
    await store.clearPictureTombstone(id, picturePath(q.id, 'jpg'));
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a pulled picture is stored clean with its digest; never over a picture that is here unless that one is clean and unchanged', async () => {
    const { store, id } = await fresh();
    expect(await store.applyPicturePull(id, P, jpeg(1), 'r1', null)).toBe(true);
    expect((await store.pictureSyncSnapshot(id)).files).toEqual([{ path: P, digest: await pictureDigest(jpeg(1)), size: 64, localRev: 1, remoteRev: 'r1', dirty: false }]);
    expect(await store.applyPicturePull(id, P, jpeg(2), 'r2', null)).toBe(false); // something is here
    expect(await store.applyPicturePull(id, P, jpeg(2), 'r2', 7)).toBe(false); // not the row the pass saw
    expect(await store.applyPicturePull(id, P, jpeg(2), 'r2', 1)).toBe(true); // a clean row, changed outside the app
    expect([...(await store.pictureBytesAt(id, P))!]).toEqual([...jpeg(2)]);
    expect((await store.pictureSyncSnapshot(id)).files[0]).toMatchObject({ localRev: 2, remoteRev: 'r2', dirty: false, digest: await pictureDigest(jpeg(2)) });
    // A dirty row is never replaced by a pull.
    const p = await store.addPicture(id, file(jpeg(3)), 'd');
    expect(await store.applyPicturePull(id, picturePath(p.id, 'jpg'), jpeg(4), 'r9', 1)).toBe(false);
    // No row of any picture ever reaches the files table.
    expect((await store.filePaths(id)).filter(isPicturePath)).toEqual([]);
  });

  it('a pull stores the bytes in a buffer of their own, and none for a book that is not here', async () => {
    const { store, id } = await fresh();
    const big = new Uint8Array(4096);
    big.set(jpeg(1), 1000);
    await store.applyPicturePull(id, P, big.subarray(1000, 1064), 'r1', null);
    expect((await store.pictureDb.pictureBytes.get([id, P]))!.bytes.buffer.byteLength).toBe(64);
    expect(await store.applyPicturePull('nosuchbook00', P, jpeg(1), 'r1', null)).toBe(false);
    expect(await store.pictureDb.pictures.where('projectId').equals('nosuchbook00').count()).toBe(0);
  });

  it('a pull at a path deleted here, by the pass that settles the removal, clears the tombstone (the picture is back)', async () => {
    const { store, id } = await fresh();
    await store.pictureDb.tombstones.put({ projectId: id, path: P, remoteRev: 'r1' });
    // Step 8: any other pull into the path is refused while the removal waits (3b review M1).
    expect(await store.applyPicturePull(id, P, jpeg(5), 'r2', null)).toBe(false);
    expect(await store.applyPicturePull(id, P, jpeg(5), 'r2', null, true)).toBe(true);
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a picture trashed on another device is deleted here only while it is clean and unchanged', async () => {
    const { store, id } = await fresh();
    await store.applyPicturePull(id, P, jpeg(1), 'r1', null);
    // Step 8: and only while its bytes are in the trash on this device (the writer may have restored
    // or deleted the trash copy since the pass looked).
    expect(await store.applyPictureRemoteDelete(id, P, 1)).toBe(false);
    await store.applyPicturePull(id, pictureTrashPath('othername001', 'jpg'), jpeg(2), 't1', null);
    expect(await store.applyPictureRemoteDelete(id, P, 1)).toBe(false);
    await store.applyPicturePull(id, pictureTrashPath('k3v9q2m8x1ab', 'jpg'), jpeg(1), 't2', null);
    expect(await store.applyPictureRemoteDelete(id, P, 9)).toBe(false);
    expect(await store.applyPictureRemoteDelete(id, P, 1)).toBe(true);
    expect(await store.pictureBytesAt(id, P)).toBeNull();
    expect((await store.pictureSyncSnapshot(id)).files.map((f) => f.path).filter((path) => path.startsWith('images/'))).toEqual([]);
    const p = await store.addPicture(id, file(jpeg(2)), 'd');
    expect(await store.applyPictureRemoteDelete(id, picturePath(p.id, 'jpg'), 1)).toBe(false); // dirty
  });

  it('keep both: the other bytes stay at the path, this device’s become a new picture with the same description', async () => {
    const { store, id } = await fresh();
    const p = await store.addPicture(id, file(jpeg(1)), 'A lighthouse');
    const at = picturePath(p.id, 'jpg');
    expect(await store.keepBothPictures(id, at, jpeg(2), 'r2', 5)).toBeNull(); // not the row the pass saw
    const kept = await store.keepBothPictures(id, at, jpeg(2), 'r2', 1);
    expect(kept).not.toBeNull();
    expect(kept).not.toBe(at);
    expect(isPicturePath(kept!)).toBe(true);
    const rows = new Map((await store.pictureSyncSnapshot(id)).files.map((f) => [f.path, f]));
    expect(rows.get(at)).toMatchObject({ digest: await pictureDigest(jpeg(2)), remoteRev: 'r2', dirty: false });
    expect(rows.get(kept!)).toMatchObject({ digest: await pictureDigest(jpeg(1)), remoteRev: null, dirty: true });
    expect([...(await store.pictureBytesAt(id, kept!))!]).toEqual([...jpeg(1)]);
    const list = picturesOf(await store.loadManifest(id));
    expect(list.map((e) => e.description)).toEqual(['A lighthouse', 'A lighthouse']);
    expect(list.map((e) => picturePath(e.id, e.ext)).sort()).toEqual([at, kept!].sort());
  });

  it('keep both in the trash: both stay in the trash and the list is untouched', async () => {
    const { store, id } = await fresh();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await store.trashPicture(id, p.id);
    const before = JSON.stringify(await store.loadManifest(id));
    const at = pictureTrashPath(p.id, 'jpg');
    const kept = await store.keepBothPictures(id, at, jpeg(2), 'r2', 1);
    expect(kept!.startsWith('trash/')).toBe(true);
    expect(JSON.stringify(await store.loadManifest(id))).toBe(before);
  });

  it('a trashed picture’s tombstone carries its digest; trashed again with other bytes, the earlier trash copy is kept and this one gets a new name', async () => {
    const { store, id } = await fresh();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    const [at, trash] = [picturePath(p.id, 'jpg'), pictureTrashPath(p.id, 'jpg')];
    await store.markPicturePushed(id, at, 1, 'r1', await pictureDigest(jpeg(1)));
    await store.trashPicture(id, p.id);
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([{ path: at, remoteRev: 'r1', digest: await pictureDigest(jpeg(1)) }]);
    // It comes back with other bytes (changed outside the app) and is trashed again.
    await store.applyPicturePull(id, at, jpeg(2), 'r2', null, true);
    await store.trashPicture(id, p.id);
    const rows = (await store.pictureSyncSnapshot(id)).files;
    expect(rows.map((r) => r.path.startsWith('trash/'))).toEqual([true, true]);
    expect(rows.find((r) => r.path === trash)!.digest).toBe(await pictureDigest(jpeg(1)));
    expect(rows.find((r) => r.path !== trash)!.digest).toBe(await pictureDigest(jpeg(2)));
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([{ path: at, remoteRev: 'r2', digest: await pictureDigest(jpeg(2)) }]);
  });

  it('pictures left over under a book id are cleared before that book is downloaded again', async () => {
    const { store, id } = await fresh();
    await store.addPicture(id, file(jpeg(1)), 'd');
    await store.pictureDb.tombstones.put({ projectId: id, path: P, remoteRev: 'r1' });
    await store.clearPictures(id);
    expect(await store.pictureSyncSnapshot(id)).toEqual({ files: [], tombstones: [] });
    expect(await store.pictureDb.pictureBytes.where('projectId').equals(id).count()).toBe(0);
  });

  it('trashing a listed picture whose bytes are not here: in a linked book the file is marked to go to the trash once it is seen', async () => {
    const { store, id } = await fresh();
    const entry = { id: 'k3v9q2m8x1ab', ext: 'jpg' as const, description: 'Not here yet', width: 1, height: 1, bytes: 64 };
    await store.mendPictureList(id, [entry], []);
    await store.trashPicture(id, entry.id); // not linked: only the entry goes
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
    await store.mendPictureList(id, [entry], []);
    await store.setBinding(id, 'local', { id: 'f', title: 'x' });
    await store.trashPicture(id, entry.id);
    expect(picturesOf(await store.loadManifest(id))).toEqual([]);
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([{ path: P, remoteRev: '' }]);
    // The pass then reads the file and keeps it as this device's trash copy, to be pushed.
    expect(await store.keepPictureInTrash(id, P, jpeg(1))).toBe(pictureTrashPath(entry.id, 'jpg'));
    const rows = (await store.pictureSyncSnapshot(id)).files;
    expect(rows).toEqual([{ path: pictureTrashPath(entry.id, 'jpg'), digest: await pictureDigest(jpeg(1)), size: 64, localRev: 1, remoteRev: null, dirty: true }]);
    expect(await store.keepPictureInTrash(id, P, jpeg(1))).toBe(pictureTrashPath(entry.id, 'jpg')); // again: nothing changes
    expect((await store.pictureSyncSnapshot(id)).files).toEqual(rows);
    expect(await store.keepPictureInTrash(id, P, jpeg(2))).toBeNull(); // other bytes are already there
  });

  it('mending the list: an entry for a file without one, none twice, and an entry removed takes the cover with it', async () => {
    const { store, id } = await fresh();
    const p = await store.addPicture(id, file(jpeg(1)), 'kept');
    await store.setCover(id, p.id);
    const extra = { id: 'k3v9q2m8x1ab', ext: 'jpg' as const, description: '', width: 12, height: 8, bytes: 64 };
    expect(await store.mendPictureList(id, [extra, { ...extra, id: p.id }], [])).toBe(true);
    expect(picturesOf(await store.loadManifest(id))).toEqual([{ ...p }, extra]);
    expect(await store.mendPictureList(id, [extra], [])).toBe(false); // nothing to do: nothing written
    expect(await store.mendPictureList(id, [], [p.id])).toBe(true);
    const m = await store.loadManifest(id);
    expect(picturesOf(m)).toEqual([extra]);
    expect(m.cover).toBeUndefined();
    expect(await store.mendPictureList(id, [], ['zzzzzzzzzzzz'])).toBe(false);
  });
});
