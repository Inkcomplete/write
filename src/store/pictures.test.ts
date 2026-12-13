// Step 7, Task 3a (preflight F1, F18, F19, F24, F26): pictures in the app's own store. Bytes live in
// their own database (inkcomplete-pictures), never in the files table; the list entry is written
// after the bytes and removed before them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BookPicturesFullError, MAX_BOOK_PICTURE_BYTES, NotFoundError, ProjectStore } from './projectStore';
import { PictureTooLargeError } from '../storage/types';
import { parseManifest } from '../project/manifest';
import { pictureDigest } from './picturesDb';
import { writePictureLine } from '../project/pictures';

afterEach(() => vi.restoreAllMocks());

let n = 0;
async function fresh(): Promise<ProjectStore> {
  const store = new ProjectStore(`pictures-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function jpeg(size = 64, fill = 1): Uint8Array {
  const b = new Uint8Array(size).fill(fill);
  b.set(JPEG_HEAD);
  return b;
}
function png(size = 64): Uint8Array {
  const b = new Uint8Array(size).fill(2);
  b.set(PNG_HEAD);
  return b;
}
const file = (bytes: Uint8Array, ext: 'jpg' | 'png' = 'jpg') => ({ bytes, ext, width: 40, height: 30 });

async function manifestText(store: ProjectStore, id: string): Promise<string> {
  return (await store.listFiles(id)).find((f) => f.path === 'project.json')!.text;
}

describe('pictures in the store', () => {
  it('adds a picture: bytes in the picture database, an entry in the list, never a row in the files table', async () => {
    const store = await fresh();
    const m = await store.createProject('The Salt Road', 'novel');
    const bytes = jpeg(100);
    const pic = await store.addPicture(m.id, file(bytes), '  A heron\nat dawn ');
    expect(pic).toEqual({ id: expect.stringMatching(/^[a-z0-9]{12}$/), ext: 'jpg', description: 'A heron at dawn', width: 40, height: 30, bytes: 100 });
    expect((await store.loadManifest(m.id)).pictures).toEqual([pic]);

    const read = await store.readPicture(m.id, pic.id);
    expect(read.picture).toEqual(pic);
    expect([...read.bytes]).toEqual([...bytes]);

    // The files table, its readers and the main database's version are as before.
    expect(await store.filePaths(m.id)).toEqual(['project.json']);
    expect((await store.syncSnapshot(m.id)).files.map((f) => f.path)).toEqual(['project.json']);
    expect(store.db.verno).toBe(3);
    expect(store.pictureDb.name).toBe(`${store.db.name}-pictures`);
    const row = await store.pictureDb.pictures.get([m.id, `images/${pic.id}.jpg`]);
    expect(row).toEqual({
      projectId: m.id, path: `images/${pic.id}.jpg`, digest: await pictureDigest(bytes), size: 100,
      localRev: 1, remoteRev: null, dirty: true, pushing: null,
    });
    expect('bytes' in row!).toBe(false);
  });

  it('the app’s own database is named inkcomplete-pictures', () => {
    expect(new ProjectStore().pictureDb.name).toBe('inkcomplete-pictures');
  });

  it('a digest is SHA-256 in hex; no bytes give the empty digest', async () => {
    expect(await pictureDigest(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await pictureDigest(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('a book without pictures has no pictures key; once it had one, the key stays', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    expect(await manifestText(store, m.id)).not.toContain('pictures');
    const pic = await store.addPicture(m.id, file(png(), 'png'), '');
    await store.trashPicture(m.id, pic.id);
    expect(parseManifest(await manifestText(store, m.id)).pictures).toEqual([]);
  });

  it('refuses, storing nothing: too many bytes, a file that is not what its extension says, another format, no book', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    await expect(store.addPicture(m.id, file(jpeg(4_000_001)), 'd')).rejects.toBeInstanceOf(PictureTooLargeError);
    await expect(store.addPicture(m.id, file(png(), 'jpg'), 'd')).rejects.toThrow();
    await expect(store.addPicture(m.id, file(jpeg(), 'png'), 'd')).rejects.toThrow();
    await expect(store.addPicture(m.id, { ...file(jpeg()), ext: 'webp' as never }, 'd')).rejects.toThrow();
    await expect(store.addPicture(m.id, file(new Uint8Array()), 'd')).rejects.toThrow();
    await expect(store.addPicture('nosuchbook00', file(jpeg()), 'd')).rejects.toBeInstanceOf(NotFoundError);
    expect(await store.pictureDb.pictures.count()).toBe(0);
    expect(await store.pictureDb.pictureBytes.count()).toBe(0);
    expect('pictures' in (await store.loadManifest(m.id))).toBe(false);
    // Exactly 4,000,000 bytes is allowed.
    await expect(store.addPicture(m.id, file(jpeg(4_000_000)), 'd')).resolves.toMatchObject({ bytes: 4_000_000 });
  });

  it('refuses a picture that would take the book past 150 MB, with the sentence', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    expect(MAX_BOOK_PICTURE_BYTES).toBe(150_000_000);
    // Rows as large pictures would leave them (sizes only: the limit reads no bytes).
    const big = 3_000_000;
    for (let i = 0; i < 48; i++) {
      await store.pictureDb.pictures.put({
        projectId: m.id, path: `images/big${String(i).padStart(9, '0')}.jpg`, digest: 'x', size: big, localRev: 1, remoteRev: null, dirty: true, pushing: null,
      });
    }
    // A picture in the list whose bytes are not here yet counts too, and so does one in the trash
    // (controller ruling on 3a concern 2: the zip carries the trash, and must open again).
    await store.saveManifest(m.id, { ...(await store.loadManifest(m.id)), pictures: [{ id: 'notherey0000', ext: 'jpg', description: '', width: 1, height: 1, bytes: 2_999_000 }] });
    await store.pictureDb.pictures.put({ projectId: m.id, path: 'trash/intrash00000.jpg', digest: 'x', size: big, localRev: 1, remoteRev: null, dirty: true, pushing: null });
    // 144,000,000 in images/ + 3,000,000 in trash/ + 2,999,000 listed = 149,999,000: room for 1,000 bytes, not 1,001.
    const err = await store.addPicture(m.id, file(jpeg(1_001)), 'd').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BookPicturesFullError);
    // Step 8 (F21): the trash holds a picture, so the sentence says what makes room.
    expect((err as Error).message).toBe('This book’s pictures have reached 150 MB, the trash included. Empty the trash to make room.');
    await expect(store.addPicture(m.id, file(jpeg(1_000)), 'd')).resolves.toMatchObject({ bytes: 1_000 });
  });

  it('bytes first: if the list cannot be written, the bytes are taken out again; if the bytes cannot be, the list is untouched', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const before = await manifestText(store, m.id);
    vi.spyOn(store.db.files, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(store.addPicture(m.id, file(jpeg()), 'd')).rejects.toThrow('QuotaExceededError');
    expect(await store.pictureDb.pictures.count()).toBe(0);
    expect(await store.pictureDb.pictureBytes.count()).toBe(0);
    expect(await manifestText(store, m.id)).toBe(before);

    vi.spyOn(store.pictureDb.pictureBytes, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(store.addPicture(m.id, file(jpeg()), 'd')).rejects.toThrow('QuotaExceededError');
    expect(await store.pictureDb.pictures.count()).toBe(0);
    expect(await manifestText(store, m.id)).toBe(before);
  });

  it('describePicture changes the list only, never a scene’s text', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'old');
    const s = await store.createScene(m.id, null, 'One');
    const line = writePictureLine({ description: 'in the scene', id: pic.id, ext: 'jpg' });
    await store.writeScene(m.id, s, `Text.\n\n${line}`);
    await store.describePicture(m.id, pic.id, ' new\n words ');
    expect((await store.readPicture(m.id, pic.id)).picture.description).toBe('new words');
    expect((await store.readScene(m.id, s.id)).body).toBe(`Text.\n\n${line}`);
    await expect(store.describePicture(m.id, 'nosuchpic000', 'x')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('trashPicture: the entry and the cover go, the bytes move to trash/, a tombstone if it was ever pushed', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const bytes = jpeg(80, 7);
    const pic = await store.addPicture(m.id, file(bytes), 'd');
    const other = await store.addPicture(m.id, file(png(), 'png'), 'e');
    await store.setCover(m.id, pic.id);
    await store.pictureDb.pictures.update([m.id, `images/${pic.id}.jpg`], { remoteRev: 'r1', dirty: false });

    await store.trashPicture(m.id, pic.id);
    const after = await store.loadManifest(m.id);
    expect(after.pictures).toEqual([other]);
    expect('cover' in after).toBe(false);
    await expect(store.readPicture(m.id, pic.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await store.pictureDb.pictures.get([m.id, `images/${pic.id}.jpg`])).toBeUndefined();
    expect(await store.pictureDb.pictureBytes.get([m.id, `images/${pic.id}.jpg`])).toBeUndefined();
    expect(await store.pictureDb.pictures.get([m.id, `trash/${pic.id}.jpg`])).toMatchObject({ digest: await pictureDigest(bytes), size: 80, dirty: true, remoteRev: null });
    expect([...(await store.pictureDb.pictureBytes.get([m.id, `trash/${pic.id}.jpg`]))!.bytes]).toEqual([...bytes]);
    expect(await store.pictureDb.tombstones.toArray()).toEqual([{ projectId: m.id, path: `images/${pic.id}.jpg`, remoteRev: 'r1', digest: await pictureDigest(bytes) }]);

    // Never pushed: no tombstone. The cover stays when another picture goes.
    await store.setCover(m.id, other.id);
    const third = await store.addPicture(m.id, file(jpeg()), 'f');
    await store.trashPicture(m.id, third.id);
    expect(await store.pictureDb.tombstones.count()).toBe(1);
    expect((await store.loadManifest(m.id)).cover).toBe(other.id);
    await expect(store.trashPicture(m.id, 'nosuchpic000')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('trashPicture of a picture in the list whose bytes are not here takes the entry out', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const entry = { id: 'notherey0000', ext: 'png', description: 'd', width: 1, height: 1, bytes: 5 };
    await store.saveManifest(m.id, { ...(await store.loadManifest(m.id)), pictures: [entry], cover: entry.id });
    await store.trashPicture(m.id, entry.id);
    const after = await store.loadManifest(m.id);
    expect(after.pictures).toEqual([]);
    expect('cover' in after).toBe(false);
    expect(await store.pictureDb.pictures.count()).toBe(0);
  });

  it('trashPicture puts the entry back when the bytes cannot be moved', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'd');
    await store.setCover(m.id, pic.id);
    const before = await store.loadManifest(m.id);
    vi.spyOn(store.pictureDb.pictureBytes, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(store.trashPicture(m.id, pic.id)).rejects.toThrow('QuotaExceededError');
    expect(await store.loadManifest(m.id)).toEqual(before);
    expect((await store.readPicture(m.id, pic.id)).picture).toEqual(pic);
  });

  it('trashPicture: when the bytes cannot be moved, the entry goes back where it was in the list (3a review M4)', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const a = await store.addPicture(m.id, file(jpeg(64, 1)), 'a');
    const b = await store.addPicture(m.id, file(jpeg(64, 2)), 'b');
    const c = await store.addPicture(m.id, file(jpeg(64, 3)), 'c');
    const before = await store.loadManifest(m.id);
    vi.spyOn(store.pictureDb.pictureBytes, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(store.trashPicture(m.id, b.id)).rejects.toThrow('QuotaExceededError');
    expect((await store.listPictures(m.id)).map((p) => p.picture.id)).toEqual([a.id, b.id, c.id]);
    expect(await store.loadManifest(m.id)).toEqual(before);
  });

  it('trashPicture: a failure to put the entry back is not swallowed (3a review M4)', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'A heron');
    const put = store.db.files.put.bind(store.db.files);
    const files = vi.spyOn(store.db.files, 'put');
    files.mockImplementationOnce(put).mockRejectedValueOnce(new Error('The disk is full'));
    vi.spyOn(store.pictureDb.pictureBytes, 'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = (await store.trashPicture(m.id, pic.id).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    // Both failures reach the caller: the one that stopped the move, and the lost entry.
    expect(err.message).toContain('QuotaExceededError');
    expect(err.message).toContain('could not be put back');
    expect(err.message).toContain('The disk is full');
    expect(logged).toHaveBeenCalled();
    // The bytes are still in images/.
    expect([...(await store.readPicture(m.id, pic.id)).bytes]).toEqual([...jpeg()]);
  });

  it('addPicture keeps the bytes as they were when it was called, even if the caller reuses its buffer (3a review M5)', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const bytes = jpeg(64, 7);
    const pending = store.addPicture(m.id, file(bytes), 'd');
    bytes.fill(9, 4); // the caller reuses its buffer at once
    const pic = await pending;
    const stored = await store.pictureDb.pictureBytes.get([m.id, `images/${pic.id}.jpg`]);
    const row = await store.pictureDb.pictures.get([m.id, `images/${pic.id}.jpg`]);
    expect([...stored!.bytes]).toEqual([...jpeg(64, 7)]);
    expect(row!.digest).toBe(await pictureDigest(jpeg(64, 7)));

    const again = jpeg(64, 5);
    const zipped = store.writePictureFile(m.id, 'images/zipped000001.jpg', again);
    again.fill(9, 4);
    await zipped;
    expect([...(await store.pictureDb.pictureBytes.get([m.id, 'images/zipped000001.jpg']))!.bytes]).toEqual([...jpeg(64, 5)]);
    expect((await store.pictureDb.pictures.get([m.id, 'images/zipped000001.jpg']))!.digest).toBe(await pictureDigest(jpeg(64, 5)));
  });

  it('setCover: a picture of the list, or none', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'd');
    await store.setCover(m.id, pic.id);
    expect((await store.loadManifest(m.id)).cover).toBe(pic.id);
    await store.setCover(m.id, null);
    expect('cover' in (await store.loadManifest(m.id))).toBe(false);
    await expect(store.setCover(m.id, 'nosuchpic000')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('listPictures: the list, with whether the bytes are here, and any picture file the list lacks; no bytes read', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg(70)), 'd');
    const away = { id: 'notherey0000', ext: 'png' as const, description: 'e', width: 1, height: 2, bytes: 3 };
    const mm = await store.loadManifest(m.id);
    await store.saveManifest(m.id, { ...mm, pictures: [...(mm.pictures as unknown[]), away] });
    await store.pictureDb.pictures.put({ projectId: m.id, path: 'images/unlisted0000.png', digest: 'x', size: 9, localRev: 1, remoteRev: 'r', dirty: false, pushing: null });
    const bytesRead = vi.spyOn(store.pictureDb.pictureBytes, 'get');
    expect(await store.listPictures(m.id)).toEqual([
      { picture: pic, here: true },
      { picture: away, here: false },
      { picture: { id: 'unlisted0000', ext: 'png', description: '', width: 0, height: 0, bytes: 9 }, here: true },
    ]);
    expect(bytesRead).not.toHaveBeenCalled();
  });

  it('pictureUses: scenes, note pages and entries that hold its line, text not saved yet included; not the trash', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'd');
    const line = writePictureLine({ description: 'x', id: pic.id, ext: 'jpg' });
    const one = await store.createScene(m.id, null, 'One');
    const note = await store.createScene(m.id, null, 'A note page', 'note');
    const two = await store.createScene(m.id, null, 'Two');
    const gone = await store.createScene(m.id, null, 'Gone');
    const none = await store.createScene(m.id, null, 'None');
    await store.writeScene(m.id, one, `Before.\n\n${line}`);
    await store.writeScene(m.id, note, line);
    await store.writeScene(m.id, two, `Inline ${line}`);
    await store.writeScene(m.id, gone, line);
    await store.writeScene(m.id, none, writePictureLine({ description: 'x', id: pic.id, ext: 'png' }));
    await store.trash(m.id, gone.id);
    const entry = await store.createBibleEntry(m.id, 'place', 'The marsh');
    await store.writeBibleEntry(m.id, entry, line);

    expect(await store.pictureUses(m.id, pic.id)).toEqual([
      { path: `manuscript/${one.id}.md`, title: 'One' },
      { path: `manuscript/${note.id}.md`, title: 'A note page' },
      { path: `bible/${entry.id}.md`, title: 'The marsh' },
    ]);
    // Text typed and not saved yet is what counts for its file.
    const unsaved = (path: string) =>
      path === `manuscript/${two.id}.md` ? { title: 'Two (typing)', body: line } : path === `manuscript/${one.id}.md` ? { title: 'One', body: 'Gone now.' } : null;
    expect(await store.pictureUses(m.id, pic.id, unsaved)).toEqual([
      { path: `manuscript/${note.id}.md`, title: 'A note page' },
      { path: `manuscript/${two.id}.md`, title: 'Two (typing)' },
      { path: `bible/${entry.id}.md`, title: 'The marsh' },
    ]);
    expect(await store.pictureUses(m.id, 'nosuchpic000')).toEqual([]);
  });

  it('pictureUses: live cards of Rule the World count, after the entries; a card in the trash does not; typed text counts', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'd');
    const line = writePictureLine({ description: 'x', id: pic.id, ext: 'jpg' });
    const entry = await store.createBibleEntry(m.id, 'place', 'The marsh');
    await store.writeBibleEntry(m.id, entry, line);
    const board = await store.createBoard(m.id, 'Places');
    const live = await store.createCard(m.id, { boardId: board, title: 'Salt flats', body: `Wide.\n\n${line}`, x: 0, y: 0 });
    const trashed = await store.createCard(m.id, { boardId: board, title: 'Old shore', body: line, x: 300, y: 0 });
    await store.trashCards(m.id, [trashed]);
    const plain = await store.createCard(m.id, { boardId: board, title: 'Plain', body: 'No picture.', x: 600, y: 0 });
    expect(await store.pictureUses(m.id, pic.id)).toEqual([
      { path: `bible/${entry.id}.md`, title: 'The marsh' },
      { path: `world/${live}.md`, title: 'Salt flats' },
    ]);
    const unsaved = (path: string) => (path === `world/${plain}.md` ? { title: 'Plain (typing)', body: line } : null);
    expect((await store.pictureUses(m.id, pic.id, unsaved)).map((u) => u.title)).toEqual(['The marsh', 'Salt flats', 'Plain (typing)']);
  });

  it('deleting a book deletes its pictures, their bytes and tombstones; another book keeps its own', async () => {
    const store = await fresh();
    const a = await store.createProject('a', 'novel');
    const b = await store.createProject('b', 'novel');
    const pa = await store.addPicture(a.id, file(jpeg()), 'd');
    await store.addPicture(a.id, file(jpeg()), 'e').then((p) => store.trashPicture(a.id, p.id));
    await store.pictureDb.tombstones.put({ projectId: a.id, path: `images/${pa.id}.jpg`, remoteRev: 'r' });
    const pb = await store.addPicture(b.id, file(png(), 'png'), 'f');
    await store.deleteProject(a.id);
    expect(await store.pictureDb.pictures.where('projectId').equals(a.id).count()).toBe(0);
    expect(await store.pictureDb.pictureBytes.where('projectId').equals(a.id).count()).toBe(0);
    expect(await store.pictureDb.tombstones.where('projectId').equals(a.id).count()).toBe(0);
    expect((await store.readPicture(b.id, pb.id)).picture).toEqual(pb);
  });

  it('resetSyncState makes every picture new to the next storage too', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'd');
    const path = `images/${pic.id}.jpg`;
    await store.pictureDb.pictures.update([m.id, path], { remoteRev: 'r1', dirty: false, pushing: 'abc' });
    await store.pictureDb.tombstones.put({ projectId: m.id, path: 'images/oldoldoldold.jpg', remoteRev: 'r0' });
    await store.resetSyncState(m.id);
    expect(await store.pictureDb.pictures.get([m.id, path])).toMatchObject({ remoteRev: null, dirty: true, pushing: null });
    expect(await store.pictureDb.tombstones.count()).toBe(0);
  });
});

describe('taking back a picture just added (review M2: Cancel while it was being stored)', () => {
  it('a picture never sent goes as if it had never been added: no entry, no bytes, no trash copy, no tombstone', async () => {
    const store = await fresh();
    const m = await store.createProject('The Salt Road', 'novel');
    const keep = await store.addPicture(m.id, file(jpeg(64, 3)), 'Kept');
    const pic = await store.addPicture(m.id, file(jpeg()), 'A heron');
    await store.withdrawPicture(m.id, pic.id);
    expect((await store.listPictures(m.id)).map((p) => p.picture.id)).toEqual([keep.id]);
    expect((await store.pictureFiles(m.id)).map((f) => f.path)).toEqual([`images/${keep.id}.jpg`]);
    expect((await store.pictureSyncSnapshot(m.id)).tombstones).toEqual([]);
  });

  it('a picture already in the storage is moved to the trash instead', async () => {
    const store = await fresh();
    const m = await store.createProject('The Salt Road', 'novel');
    const pic = await store.addPicture(m.id, file(jpeg()), 'A heron');
    const snap = await store.pictureSyncSnapshot(m.id);
    await store.markPicturePushed(m.id, `images/${pic.id}.jpg`, snap.files[0]!.localRev, 'rev-1', snap.files[0]!.digest);
    await store.withdrawPicture(m.id, pic.id);
    expect(await store.listPictures(m.id)).toEqual([]);
    expect((await store.pictureFiles(m.id)).map((f) => f.path)).toEqual([`trash/${pic.id}.jpg`]);
  });
});

describe('stored bytes', () => {
  it('a view into a larger buffer is stored as its own bytes, never the whole buffer', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    const big = new Uint8Array(10_000);
    const view = big.subarray(100, 164);
    view.set(JPEG_HEAD);
    const pic = await store.addPicture(m.id, file(view), 'd');
    await store.writePictureFile(m.id, 'trash/viewviewview.jpg', view);
    for (const path of [`images/${pic.id}.jpg`, 'trash/viewviewview.jpg']) {
      const stored = (await store.pictureDb.pictureBytes.get([m.id, path]))!.bytes;
      expect(stored.buffer.byteLength).toBe(64);
      expect([...stored]).toEqual([...view]);
    }
  });

  it('writePictureFile never replaces a picture and takes only picture paths', async () => {
    const store = await fresh();
    const m = await store.createProject('x', 'novel');
    await store.writePictureFile(m.id, 'images/aaaaaaaaaaaa.jpg', jpeg());
    await expect(store.writePictureFile(m.id, 'images/aaaaaaaaaaaa.jpg', jpeg(64, 9))).rejects.toThrow();
    expect([...(await store.readPicture(m.id, 'aaaaaaaaaaaa')).bytes]).toEqual([...jpeg()]);
    await expect(store.writePictureFile(m.id, 'manuscript/aaaaaaaaaaaa.md', jpeg())).rejects.toThrow();
    await expect(store.writePictureFile(m.id, 'images/IMG_2041.jpg', jpeg())).rejects.toThrow();
  });
});
