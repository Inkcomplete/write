import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookPictures, coverThumbnail, forgetThumbnails, needsDescription, thumbnail, thumbnailAt } from './pictureThumbs';
import { freshStore } from './testing';
import type { ProjectStore } from '../store/projectStore';

const JPEG = (seed = 1) => {
  const b = new Uint8Array(64).fill(seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};

let store: ProjectStore;
let pid: string;
beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  forgetThumbnails();
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:thumb/${++n}`);
});
afterEach(() => vi.restoreAllMocks());

describe('small copies of the book’s pictures', () => {
  it('are made once per picture and kept in memory: the bytes are read once however often they are asked for', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 4, height: 3 }, 'A heron');
    const read = vi.spyOn(store, 'readPicture');
    const { pictures } = await bookPictures(pid);
    const digest = pictures[0]!.digest!;
    const [a, b] = await Promise.all([thumbnail(pid, p.id, digest), thumbnail(pid, p.id, digest)]);
    expect(await thumbnail(pid, p.id, digest)).toBe(a);
    expect(a).toBe(b);
    expect(a).toMatch(/^blob:/);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('a picture in the trash: a small copy made once by its path, none when its bytes are not here (M7)', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 4, height: 3 }, 'A heron');
    await store.trashPicture(pid, p.id);
    const path = `trash/${p.id}.jpg`;
    expect(await store.pictureBytesAt(pid, path)).not.toBeNull();
    const read = vi.spyOn(store, 'pictureBytesAt');
    const a = await thumbnailAt(pid, path);
    expect(a).toMatch(/^blob:/);
    expect(await thumbnailAt(pid, path)).toBe(a);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await thumbnailAt(pid, 'trash/abcdefghij12.jpg')).toBeNull();
  });

  it('a picture not here has none, and is tried again once it is', async () => {
    expect(await thumbnail(pid, 'abcdefghij12', 'nope')).toBeNull();
    await store.writePictureFile(pid, 'images/abcdefghij12.jpg', JPEG(2));
    expect(await thumbnail(pid, 'abcdefghij12', 'nope')).toMatch(/^blob:/);
  });

  it('lists the book’s pictures: listed or not, here or not; a picture here but not listed needs a description', async () => {
    const listed = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 4, height: 3 }, 'A heron');
    await store.writePictureFile(pid, 'images/abcdefghij12.jpg', JPEG(2));
    const { pictures, cover } = await bookPictures(pid);
    expect(cover).toBeNull();
    expect(pictures.map((p) => [p.picture.id, p.here, p.listed, needsDescription(p)])).toEqual([
      [listed.id, true, true, false],
      ['abcdefghij12', true, false, true],
    ]);
  });

  it('the cover: a small copy of it, or none when the cover names a picture not in the list', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 4, height: 3 }, 'A heron');
    expect(await coverThumbnail(pid)).toBeNull();
    await store.setCover(pid, p.id);
    expect(await coverThumbnail(pid)).toMatch(/^blob:/);
    expect((await bookPictures(pid)).cover).toBe(p.id);
    await store.trashPicture(pid, p.id);
    expect(await coverThumbnail(pid)).toBeNull();
    expect((await bookPictures(pid)).cover).toBeNull();
  });
});
