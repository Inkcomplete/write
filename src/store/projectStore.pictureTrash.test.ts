// The trash for pictures in the store (step 8, T4; constraints 2, 4, 5, 7; preflight F4, F17, F19,
// F21, F39): a trashed picture's description, and when it went, are kept on the device only; a
// restore keeps the picture's id and never writes over a live picture; deleting for good reaches
// only trash/ and leaves a `forGood` tombstone, the one thing that lets a trash copy leave the storage.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BookPicturesFullError, NotFoundError, NotInTrashError, ProjectStore, UNSEEN_PICTURE_REV } from './projectStore';
import { pictureDigest } from './picturesDb';
import { picturePath, pictureTrashPath } from '../project/paths';
import { writePictureLine } from '../project/pictures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let n = 0;
function jpeg(seed = 1, size = 64): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 13 + seed) & 0xff);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}
const file = (bytes: Uint8Array) => ({
  bytes,
  ext: 'jpg' as const,
  width: 40,
  height: 30,
});
const ip = (id: string) => picturePath(id, 'jpg');
const tp = (id: string) => pictureTrashPath(id, 'jpg');

async function book() {
  const store = new ProjectStore(`picture-trash-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const id = m.id;
  const rows = async () => (await store.pictureSyncSnapshot(id)).files.map((f) => f.path).sort();
  const tombstones = async () => (await store.pictureSyncSnapshot(id)).tombstones;
  const trashed = (path: string) => store.history.db.trashed.get([id, path]);
  const list = async () =>
    (await store.loadManifest(id)).pictures as {
      id: string;
      description: string;
    }[];
  /** Marks a picture file as pushed, as the picture phase would. */
  const pushed = async (path: string, rev = 'r1') => {
    const row = (await store.pictureDb.pictures.get([id, path]))!;
    await store.markPicturePushed(id, path, row.localRev, rev, row.digest);
  };
  return { store, id, rows, tombstones, trashed, list, pushed };
}

describe('moving a picture to the trash remembers its description on this device (F17, F19)', () => {
  it('the description, that it was the cover, and the time are in the history database only', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-10T12:00:00.000Z'));
    const { store, id, trashed } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'A heron at dawn');
    await store.setCover(id, p.id);
    const keys = Object.keys(await store.loadManifest(id));
    await store.trashPicture(id, p.id);
    expect(await trashed(tp(p.id))).toEqual({
      projectId: id,
      path: tp(p.id),
      at: '2027-03-10T12:00:00.000Z',
      parentId: null,
      afterId: null,
      description: 'A heron at dawn',
      wasCover: true,
    });
    // project.json: the entry and the cover went, as before; no key came.
    const m = await store.loadManifest(id);
    expect(Object.keys(m).sort()).toEqual(keys.filter((k) => k !== 'cover').sort());
    expect(m.pictures).toEqual([]);
    expect(store.pictureDb.verno).toBe(1);
    expect(store.db.verno).toBe(3);
    // The trashed bytes are the picture's bytes, and its row carries nothing new.
    expect([...(await store.pictureBytesAt(id, tp(p.id)))!]).toEqual([...jpeg(1)]);
    expect(Object.keys((await store.pictureDb.pictures.get([id, tp(p.id)]))!).sort()).toEqual([
      'digest',
      'dirty',
      'localRev',
      'path',
      'projectId',
      'pushing',
      'remoteRev',
      'size',
    ]);
  });

  it('a picture that was not the cover says so; trashing goes ahead with the history database out of reach', async () => {
    const { store, id, trashed, rows } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await store.trashPicture(id, p.id);
    expect(await trashed(tp(p.id))).toMatchObject({
      description: 'd',
      wasCover: false,
    });
    const q = await store.addPicture(id, file(jpeg(2)), 'e');
    vi.spyOn(store.history.db.trashed, 'put').mockRejectedValue(new Error('out of reach'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.trashPicture(id, q.id);
    expect(await rows()).toEqual([tp(p.id), tp(q.id)].sort());
  });

  it('a picture trashed before its bytes arrived: the description waits for the copy the sync pass makes', async () => {
    const { store, id, trashed } = await book();
    await store.setBinding(id, 'local', { id: 'f', title: 'x' });
    const listed = {
      id: 'notherey0000',
      ext: 'jpg' as const,
      description: 'Not here yet',
      width: 1,
      height: 1,
      bytes: 64,
    };
    await store.saveManifest(id, {
      ...(await store.loadManifest(id)),
      pictures: [listed],
    });
    await store.trashPicture(id, listed.id);
    expect(await store.keepPictureInTrash(id, ip(listed.id), jpeg(3))).toBe(tp(listed.id));
    expect(await trashed(tp(listed.id))).toMatchObject({
      description: 'Not here yet',
    });
    expect((await store.trashIndex(id))[0]).toMatchObject({
      path: tp(listed.id),
      title: 'Not here yet',
    });
  });

  it('a trash picture that arrives by sync gets the time it arrived and no description; one a zip wrote has no date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-11T09:00:00.000Z'));
    const { store, id, trashed } = await book();
    expect(await store.applyPicturePull(id, tp('arrived00001'), jpeg(1), 'r1', null)).toBe(true);
    expect(await trashed(tp('arrived00001'))).toEqual({
      projectId: id,
      path: tp('arrived00001'),
      at: '2027-03-11T09:00:00.000Z',
      parentId: null,
      afterId: null,
    });
    await store.writePictureFile(id, tp('fromzip00001'), jpeg(2));
    expect(await trashed(tp('fromzip00001'))).toBeUndefined();
    // A live picture that arrives is not the trash's.
    await store.applyPicturePull(id, ip('live00000001'), jpeg(3), 'r1', null);
    expect(await store.history.db.trashed.count()).toBe(1);
  });

  it('an arrival never replaces what this device remembers of its own trashing', async () => {
    const { store, id, trashed, pushed } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'Mine');
    await store.trashPicture(id, p.id);
    await pushed(tp(p.id));
    const before = await trashed(tp(p.id));
    // Changed outside the app: the clean copy is replaced by a pull.
    expect(await store.applyPicturePull(id, tp(p.id), jpeg(9), 'r2', 1)).toBe(true);
    expect(await trashed(tp(p.id))).toEqual(before);
  });
});

describe('trashIndex lists the pictures in the trash with the text (F18, F19, F32)', () => {
  it('a picture row: its description as the title, its bytes, no words; newest first with the text, unknown dates last', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { store, id } = await book();
    vi.setSystemTime(new Date('2027-03-10T12:00:00.000Z'));
    const p = await store.addPicture(id, file(jpeg(1, 100)), 'A heron at dawn');
    await store.trashPicture(id, p.id);
    vi.setSystemTime(new Date('2027-03-10T12:01:00.000Z'));
    const s = await store.createScene(id, null, 'Low water', 'text', 'Four words of text.');
    await store.trash(id, s.id);
    vi.setSystemTime(new Date('2027-03-10T12:02:00.000Z'));
    await store.applyPicturePull(id, tp('arrived00001'), jpeg(2, 80), 'r1', null);
    await store.writePictureFile(id, tp('fromzip00001'), jpeg(3, 70));
    expect(await store.trashIndex(id)).toEqual([
      {
        path: tp('arrived00001'),
        id: 'arrived00001',
        kind: 'picture',
        title: '',
        trashedAt: '2027-03-10T12:02:00.000Z',
        words: 0,
        bytes: 80,
      },
      expect.objectContaining({
        path: `trash/${s.id}.md`,
        kind: 'scene',
        title: 'Low water',
        trashedAt: '2027-03-10T12:01:00.000Z',
      }),
      {
        path: tp(p.id),
        id: p.id,
        kind: 'picture',
        title: 'A heron at dawn',
        trashedAt: '2027-03-10T12:00:00.000Z',
        words: 0,
        bytes: 100,
      },
      {
        path: tp('fromzip00001'),
        id: 'fromzip00001',
        kind: 'picture',
        title: '',
        trashedAt: null,
        words: 0,
        bytes: 70,
      },
    ]);
  });

  it('reads no picture bytes, and leaves out live pictures, pictures still to arrive and another book', async () => {
    const { store, id } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'In the trash');
    await store.trashPicture(id, p.id);
    await store.addPicture(id, file(jpeg(2)), 'Live');
    const other = await store.createProject('Other', 'novel');
    const q = await store.addPicture(other.id, file(jpeg(3)), 'Other book');
    await store.trashPicture(other.id, q.id);
    const get = vi.spyOn(store.pictureDb.pictureBytes, 'get');
    const where = vi.spyOn(store.pictureDb.pictureBytes, 'where');
    expect((await store.trashIndex(id)).map((t) => t.path)).toEqual([tp(p.id)]);
    expect(get).not.toHaveBeenCalled();
    expect(where).not.toHaveBeenCalled();
  });

  it('the text list stands when the picture database is out of reach', async () => {
    const { store, id } = await book();
    const s = await store.createScene(id, null, 'Low water', 'text', 'Words.');
    await store.trash(id, s.id);
    vi.spyOn(store.pictureDb.pictures, 'where').mockImplementation(() => {
      throw new Error('out of reach');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await store.trashIndex(id)).map((t) => t.path)).toEqual([`trash/${s.id}.md`]);
  });
});

describe('restoring a picture from the trash (F4, constraint 2)', () => {
  it('keeps its id: bytes back in images/, the entry with the remembered description, the trash copy and its record gone; not the cover again', async () => {
    const { store, id, rows, trashed, list, tombstones } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'A heron at dawn');
    const line = writePictureLine({
      id: p.id,
      ext: 'jpg',
      description: 'A heron',
    });
    const s = await store.createScene(id, null, 'Low water', 'text', `Before.\n\n${line}\n\nAfter.`);
    await store.setCover(id, p.id);
    await store.trashPicture(id, p.id);
    const text = (await store.db.files.get([id, `manuscript/${s.id}.md`]))!;

    const restored = await store.restoreFromTrash(id, tp(p.id));
    expect(restored).toEqual({
      kind: 'picture',
      id: p.id,
      restoredTo: ip(p.id),
      title: 'A heron at dawn',
      where: 'pictures',
      folderId: null,
      folderTitle: null,
      asNew: false,
    });
    expect(await rows()).toEqual([ip(p.id)]);
    expect([...(await store.readPicture(id, p.id)).bytes]).toEqual([...jpeg(1)]);
    expect(await list()).toEqual([
      {
        id: p.id,
        ext: 'jpg',
        description: 'A heron at dawn',
        width: 0,
        height: 0,
        bytes: 64,
      },
    ]);
    expect((await store.loadManifest(id)).cover).toBeUndefined();
    expect(await trashed(tp(p.id))).toBeUndefined();
    expect(await store.pictureBytesAt(id, tp(p.id))).toBeNull();
    // Never pushed as far as this device knows; the tombstone is left in case the push did land (a lost answer).
    expect(await tombstones()).toEqual([{ path: tp(p.id), remoteRev: UNSEEN_PICTURE_REV, digest: await pictureDigest(jpeg(1)), forGood: true }]);
    // The restored picture is this device's to push; the scene that shows it was not written.
    expect(await store.pictureDb.pictures.get([id, ip(p.id)])).toMatchObject({
      dirty: true,
      remoteRev: null,
      digest: await pictureDigest(jpeg(1)),
    });
    expect(await store.db.files.get([id, `manuscript/${s.id}.md`])).toEqual(text);
  });

  it('a trash copy that was pushed leaves a tombstone marked for good; the removal waiting for images/ is dropped (the picture is back)', async () => {
    const { store, id, pushed, tombstones } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await pushed(ip(p.id), 'r1');
    await store.trashPicture(id, p.id);
    const digest = await pictureDigest(jpeg(1));
    expect(await tombstones()).toEqual([{ path: ip(p.id), remoteRev: 'r1', digest }]);
    await pushed(tp(p.id), 'r2');
    await store.restoreFromTrash(id, tp(p.id));
    expect(await tombstones()).toEqual([{ path: tp(p.id), remoteRev: 'r2', digest, forGood: true }]);
  });

  it('a device that does not know the description gives an entry with an empty one', async () => {
    const { store, id, list } = await book();
    await store.applyPicturePull(id, tp('arrived00001'), jpeg(1), 'r1', null);
    const restored = await store.restoreFromTrash(id, tp('arrived00001'));
    expect(restored).toMatchObject({
      kind: 'picture',
      id: 'arrived00001',
      title: '',
      where: 'pictures',
      asNew: false,
    });
    expect(await list()).toEqual([
      {
        id: 'arrived00001',
        ext: 'jpg',
        description: '',
        width: 0,
        height: 0,
        bytes: 64,
      },
    ]);
  });

  it('never writes over a live picture: other bytes under the id come back as a new picture, and both stay', async () => {
    const { store, id, rows, list } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'First');
    await store.trashPicture(id, p.id);
    // The picture came back changed from the storage while its first bytes sit in the trash.
    await store.applyPicturePull(id, ip(p.id), jpeg(7), 'r5', null, true);
    await store.mendPictureList(
      id,
      [
        {
          id: p.id,
          ext: 'jpg',
          description: 'Changed',
          width: 0,
          height: 0,
          bytes: 64,
        },
      ],
      [],
    );
    const restored = await store.restoreFromTrash(id, tp(p.id));
    expect(restored).toMatchObject({
      kind: 'picture',
      where: 'pictures',
      asNew: true,
      title: 'First',
    });
    expect(restored.id).not.toBe(p.id);
    expect(await rows()).toEqual([ip(p.id), ip(restored.id)].sort());
    expect([...(await store.readPicture(id, p.id)).bytes]).toEqual([...jpeg(7)]);
    expect([...(await store.readPicture(id, restored.id)).bytes]).toEqual([...jpeg(1)]);
    expect((await list()).map((e) => [e.id, e.description])).toEqual([
      [p.id, 'Changed'],
      [restored.id, 'First'],
    ]);
  });

  it('the same bytes live under the id: only the trash copy goes, the entry is made sure of, and the result says so', async () => {
    const { store, id, rows, list } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'First');
    await store.trashPicture(id, p.id);
    await store.applyPicturePull(id, ip(p.id), jpeg(1), 'r5', null, true);
    const live = await store.pictureDb.pictures.get([id, ip(p.id)]);
    const restored = await store.restoreFromTrash(id, tp(p.id));
    expect(restored).toMatchObject({
      kind: 'picture',
      id: p.id,
      where: 'already-there',
      asNew: false,
    });
    expect(await rows()).toEqual([ip(p.id)]);
    expect(await store.pictureDb.pictures.get([id, ip(p.id)])).toEqual(live);
    expect((await list()).map((e) => [e.id, e.description])).toEqual([[p.id, 'First']]);
  });

  it('if the entry cannot be written the trash copy stays, and trying again finishes the restore', async () => {
    const { store, id, rows, list } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'First');
    await store.trashPicture(id, p.id);
    const put = vi.spyOn(store.db.files, 'put').mockRejectedValueOnce(new Error('no room'));
    await expect(store.restoreFromTrash(id, tp(p.id))).rejects.toThrow();
    put.mockRestore();
    expect(await rows()).toContain(tp(p.id));
    await store.restoreFromTrash(id, tp(p.id));
    expect(await rows()).toEqual([ip(p.id)]);
    expect((await list()).map((e) => e.description)).toEqual(['First']);
  });

  it('NotFoundError for a picture that is not in the trash (any more); a picture path outside trash/ is refused', async () => {
    const { store, id } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await expect(store.restoreFromTrash(id, tp('nothere00000'))).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.restoreFromTrash(id, ip(p.id))).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.restoreFromTrash(id, 'trash/short.jpg')).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.restoreFromTrash(id, 'trash/abcdefghijkl.gif')).rejects.toBeInstanceOf(NotInTrashError);
  });
});

describe('deleting a picture for good (constraint 4, F4)', () => {
  it('removes the trash copy and its bytes and record; each leaves a tombstone marked for good, with the pushed revision when there is one', async () => {
    const { store, id, rows, pushed, tombstones, trashed } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    const q = await store.addPicture(id, file(jpeg(2)), 'e');
    await store.trashPicture(id, p.id);
    await store.trashPicture(id, q.id);
    await pushed(tp(p.id), 'r3');
    await store.deleteForGood(id, tp(p.id));
    await store.deleteForGood(id, tp(q.id));
    expect(await rows()).toEqual([]);
    expect(await store.pictureBytesAt(id, tp(p.id))).toBeNull();
    expect(await store.pictureBytesAt(id, tp(q.id))).toBeNull();
    expect(await tombstones()).toEqual(expect.arrayContaining([
      {
        path: tp(p.id),
        remoteRev: 'r3',
        digest: await pictureDigest(jpeg(1)),
        forGood: true,
      },
      { path: tp(q.id), remoteRev: UNSEEN_PICTURE_REV, digest: await pictureDigest(jpeg(2)), forGood: true },
    ]));
    expect(await tombstones()).toHaveLength(2);
    expect(await trashed(tp(p.id))).toBeUndefined();
    expect(await trashed(tp(q.id))).toBeUndefined();
    expect(await store.trashIndex(id)).toEqual([]);
  });

  it('reaches only trash/: a live picture, its entry and another book are untouched; a picture that is not there is not an error', async () => {
    const { store, id, rows, list } = await book();
    const live = await store.addPicture(id, file(jpeg(1)), 'Live');
    const other = await store.createProject('Other', 'novel');
    const q = await store.addPicture(other.id, file(jpeg(1)), 'Other book');
    await store.trashPicture(other.id, q.id);
    await expect(store.deleteForGood(id, ip(live.id))).rejects.toBeInstanceOf(NotInTrashError);
    await store.deleteForGood(id, tp(live.id));
    await store.deleteForGood(id, tp(q.id));
    expect(await rows()).toEqual([ip(live.id)]);
    expect((await list()).map((e) => e.id)).toEqual([live.id]);
    expect((await store.pictureSyncSnapshot(other.id)).files.map((f) => f.path)).toEqual([tp(q.id)]);
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
  });

  it('the removal from images/ that was waiting for this trash copy is marked for good with it', async () => {
    const { store, id, pushed, tombstones } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await pushed(ip(p.id), 'r1');
    await store.trashPicture(id, p.id); // the trash copy is not pushed yet: images/ waits for it
    await store.deleteForGood(id, tp(p.id));
    expect((await tombstones()).filter((t) => t.path === ip(p.id))).toEqual([
      {
        path: ip(p.id),
        remoteRev: 'r1',
        digest: await pictureDigest(jpeg(1)),
        forGood: true,
      },
    ]);
  });

  it('not while another trash copy with the same bytes remains, and never a removal with other bytes or one whose bytes were never here', async () => {
    const { store, id, pushed, tombstones } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    const twin = await store.addPicture(id, file(jpeg(1)), 'twin');
    const other = await store.addPicture(id, file(jpeg(2)), 'other');
    for (const x of [p, twin, other]) await pushed(ip(x.id), 'r1');
    for (const x of [p, twin, other]) await store.trashPicture(id, x.id);
    await store.pictureDb.tombstones.put({
      projectId: id,
      path: ip('unseen000001'),
      remoteRev: UNSEEN_PICTURE_REV,
    });
    await store.deleteForGood(id, tp(p.id));
    expect((await tombstones()).filter((t) => t.forGood && !t.path.startsWith('trash/'))).toEqual([]);
    await store.deleteForGood(id, tp(twin.id));
    expect(
      (await tombstones())
        .filter((t) => t.forGood && !t.path.startsWith('trash/'))
        .map((t) => t.path)
        .sort(),
    ).toEqual([ip(p.id), ip(twin.id)].sort());
    expect((await tombstones()).find((t) => t.path === ip(other.id))).toEqual({
      path: ip(other.id),
      remoteRev: 'r1',
      digest: await pictureDigest(jpeg(2)),
    });
    expect((await tombstones()).find((t) => t.path === ip('unseen000001'))).toEqual({ path: ip('unseen000001'), remoteRev: UNSEEN_PICTURE_REV });
  });

  it('a push of the trash copy that lands after it was deleted leaves a tombstone marked for good', async () => {
    const { store, id, tombstones } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await store.trashPicture(id, p.id);
    await store.deleteForGood(id, tp(p.id));
    const digest = await pictureDigest(jpeg(1));
    await store.markPicturePushed(id, tp(p.id), 1, 'r9', digest);
    expect(await tombstones()).toEqual([{ path: tp(p.id), remoteRev: 'r9', digest, forGood: true }]);
    // In images/ a late push is, as before, an ordinary removal that waits for the trash copy.
    const q = await store.addPicture(id, file(jpeg(2)), 'e');
    await store.trashPicture(id, q.id);
    await store.markPicturePushed(id, ip(q.id), 1, 'r2', await pictureDigest(jpeg(2)));
    expect((await tombstones()).find((t) => t.path === ip(q.id))).toEqual({
      path: ip(q.id),
      remoteRev: 'r2',
      digest: await pictureDigest(jpeg(2)),
    });
  });
});

describe('emptying the trash (F39): text first, then pictures, then history rows', () => {
  async function filled() {
    const b = await book();
    const { store, id } = b;
    const s = await store.createScene(id, null, 'Low water', 'text', 'Words.');
    await store.writeScene(id, { ...s }, 'Words, rewritten.');
    await store.trash(id, s.id);
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    const q = await store.addPicture(id, file(jpeg(2)), 'e');
    const live = await store.addPicture(id, file(jpeg(3)), 'live');
    await store.trashPicture(id, p.id);
    await store.trashPicture(id, q.id);
    await b.pushed(tp(q.id), 'r4');
    return { ...b, s, p, q, live };
  }

  it('removes every text file and every picture of the trash and says how many; live things and another book stay', async () => {
    const { store, id, rows, tombstones, s, p, q, live } = await filled();
    const other = await store.createProject('Other', 'novel');
    const o = await store.addPicture(other.id, file(jpeg(1)), 'Other book');
    await store.trashPicture(other.id, o.id);
    expect(await store.history.historySize(id, s.id)).toMatchObject({
      versions: 1,
    });
    expect(await store.emptyTrash(id)).toEqual({ removed: 3 });
    expect(await store.trashIndex(id)).toEqual([]);
    expect(await rows()).toEqual([ip(live.id)]);
    expect(await store.pictureBytesAt(id, tp(p.id))).toBeNull();
    expect((await tombstones()).sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      {
        path: tp(q.id),
        remoteRev: 'r4',
        digest: await pictureDigest(jpeg(2)),
        forGood: true,
      },
      { path: tp(p.id), remoteRev: UNSEEN_PICTURE_REV, digest: await pictureDigest(jpeg(1)), forGood: true },
    ].sort((x, y) => x.path.localeCompare(y.path)));
    expect(await store.history.db.trashed.where('projectId').equals(id).count()).toBe(0);
    expect(await store.history.historySize(id, s.id)).toMatchObject({
      versions: 0,
    });
    expect((await store.trashIndex(other.id)).map((t) => t.path)).toEqual([tp(o.id)]);
    expect(await store.emptyTrash(id)).toEqual({ removed: 0 });
  });

  it('in that order', async () => {
    const { store, id } = await filled();
    const order: string[] = [];
    const note = (name: string) => () => {
      if (order[order.length - 1] !== name) order.push(name);
    };
    const fileDelete = store.db.files.delete.bind(store.db.files);
    vi.spyOn(store.db.files, 'delete').mockImplementation((...a) => (note('text')(), fileDelete(...a)));
    const picDelete = store.pictureDb.pictures.delete.bind(store.pictureDb.pictures);
    vi.spyOn(store.pictureDb.pictures, 'delete').mockImplementation((...a) => (note('pictures')(), picDelete(...a)));
    const bulk = store.history.db.trashed.bulkDelete.bind(store.history.db.trashed);
    vi.spyOn(store.history.db.trashed, 'bulkDelete').mockImplementation((...a) => (note('history')(), bulk(...a)));
    const clear = store.history.clearHistory.bind(store.history);
    vi.spyOn(store.history, 'clearHistory').mockImplementation((...a) => (note('history')(), clear(...a)));
    await store.emptyTrash(id);
    expect(order).toEqual(['text', 'pictures', 'history']);
  });

  it('when the pictures cannot be removed they all stay in the trash; the text is gone with its history, and the call says it failed', async () => {
    const { store, id, s, p, q } = await filled();
    vi.spyOn(store.pictureDb.pictureBytes, 'delete').mockRejectedValue(new Error('out of reach'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(store.emptyTrash(id)).rejects.toThrow();
    vi.restoreAllMocks();
    expect((await store.trashIndex(id)).map((t) => t.path).sort()).toEqual([tp(p.id), tp(q.id)].sort());
    expect([...(await store.pictureBytesAt(id, tp(p.id)))!]).toEqual([...jpeg(1)]);
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
    expect(await store.history.historySize(id, s.id)).toMatchObject({
      versions: 0,
    });
    expect(await store.history.db.trashed.get([id, tp(p.id)])).toBeDefined();
  });
});

describe('a trash picture another device restored or deleted for good (D6 for pictures)', () => {
  it('removes the clean copy the pass saw, with its bytes and record', async () => {
    const { store, id, rows, trashed } = await book();
    await store.applyPicturePull(id, tp('arrived00001'), jpeg(1), 'r1', null);
    expect(await store.applyPictureTrashRemoved(id, tp('arrived00001'), 1)).toBe(true);
    expect(await rows()).toEqual([]);
    expect(await store.pictureBytesAt(id, tp('arrived00001'))).toBeNull();
    expect(await trashed(tp('arrived00001'))).toBeUndefined();
    expect((await store.pictureSyncSnapshot(id)).tombstones).toEqual([]);
    // Gone already: nothing to do.
    expect(await store.applyPictureTrashRemoved(id, tp('arrived00001'), 1)).toBe(true);
  });

  it('refuses a copy still to be pushed, one never synced, one changed since the snapshot, and any path outside trash/', async () => {
    const { store, id, rows, pushed } = await book();
    const p = await store.addPicture(id, file(jpeg(1)), 'd');
    await store.trashPicture(id, p.id);
    expect(await store.applyPictureTrashRemoved(id, tp(p.id), 1)).toBe(false); // never synced
    await pushed(tp(p.id));
    expect(await store.applyPictureTrashRemoved(id, tp(p.id), 7)).toBe(false); // not the row the pass saw
    const live = await store.addPicture(id, file(jpeg(2)), 'live');
    await pushed(ip(live.id));
    await expect(store.applyPictureTrashRemoved(id, ip(live.id), 1)).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.applyPictureTrashRemoved(id, 'trash/abcdefghijkl.md', 1)).rejects.toBeInstanceOf(NotInTrashError);
    expect(await rows()).toEqual([ip(live.id), tp(p.id)].sort());
  });
});

describe('the 150 MB limit says the trash can be emptied (F21)', () => {
  const big = (path: string) => ({
    path,
    digest: 'x',
    size: 3_000_000,
    localRev: 1,
    remoteRev: null,
    dirty: true,
    pushing: null,
  });

  it('names the trash when it holds a picture, and not when it holds none', async () => {
    const { store, id } = await book();
    for (let i = 0; i < 50; i++)
      await store.pictureDb.pictures.put({
        projectId: id,
        ...big(`images/big${String(i).padStart(9, '0')}.jpg`),
      });
    const none = await store.addPicture(id, file(jpeg(1)), 'd').catch((e: unknown) => e);
    expect(none).toBeInstanceOf(BookPicturesFullError);
    expect((none as Error).message).toBe('This book’s pictures have reached 150 MB, the trash included. No more can be added for now.');
    await store.pictureDb.pictures.delete([id, 'images/big000000000.jpg']);
    await store.pictureDb.pictures.put({
      projectId: id,
      ...big('trash/intrash00000.jpg'),
    });
    const some = await store.addPicture(id, file(jpeg(1)), 'd').catch((e: unknown) => e);
    expect(some).toBeInstanceOf(BookPicturesFullError);
    expect((some as Error).message).toBe('This book’s pictures have reached 150 MB, the trash included. Empty the trash to make room.');
    // And emptying it does make room.
    await store.emptyTrash(id);
    await expect(store.addPicture(id, file(jpeg(1)), 'd')).resolves.toMatchObject({ bytes: 64 });
  });
});

describe('a picture trashed while it downloads stays trashed (step 7, 3b review M1)', () => {
  it('a pull into a free path is refused while a removal waits there, unless the pass is settling that removal', async () => {
    const { store, id, rows, tombstones } = await book();
    await store.pictureDb.tombstones.put({
      projectId: id,
      path: ip('unseen000001'),
      remoteRev: UNSEEN_PICTURE_REV,
    });
    expect(await store.applyPicturePull(id, ip('unseen000001'), jpeg(1), 'r1', null)).toBe(false);
    expect(await rows()).toEqual([]);
    expect(await tombstones()).toEqual([{ path: ip('unseen000001'), remoteRev: UNSEEN_PICTURE_REV }]);
    expect(await store.applyPicturePull(id, ip('unseen000001'), jpeg(1), 'r1', null, true)).toBe(true);
    expect(await rows()).toEqual([ip('unseen000001')]);
    expect(await tombstones()).toEqual([]);
  });
});
