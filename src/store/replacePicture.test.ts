// Replace picture… (2026-12-13): the store's part. The new file becomes a new picture with a new id,
// every text that shows the old one is pointed at it in one transaction of the main database (the
// book's list and the cover with it), and the old picture then goes to the trash as Move to trash
// leaves it. Nothing else of any text changes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BookPicturesFullError, HistoryNotKeptError, MAX_BOOK_PICTURE_BYTES, NotFoundError, ProjectStore } from './projectStore';
import { PictureTooLargeError } from '../storage/types';
import { parseManifest, picturesOf } from '../project/manifest';
import { writePictureLine } from '../project/pictures';
import { parseSceneFile } from '../project/sceneFile';

afterEach(() => vi.restoreAllMocks());

let n = 0;
async function fresh(): Promise<ProjectStore> {
  const store = new ProjectStore(`replace-picture-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

function jpeg(size = 64, fill = 1): Uint8Array {
  const b = new Uint8Array(size).fill(fill);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}
function png(size = 64, fill = 2): Uint8Array {
  const b = new Uint8Array(size).fill(fill);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
}

/** A book with picture `old` (a PNG) used in a scene (twice), a sketchpad, an entry and a card, and one scene without it. */
async function book() {
  const store = await fresh();
  const m = await store.createProject('The Salt Road', 'novel');
  const id = m.id;
  const other = await store.addPicture(id, { bytes: jpeg(50, 7), ext: 'jpg', width: 10, height: 10 }, 'Another');
  const old = await store.addPicture(id, { bytes: png(80), ext: 'png', width: 40, height: 30 }, 'The heron, in Pictures');
  const line = (description: string, caption?: string) => writePictureLine({ description, id: old.id, ext: 'png', ...(caption ? { caption } : {}) });
  const otherLine = writePictureLine({ description: 'x', id: other.id, ext: 'jpg' });
  const scene = await store.createScene(id, null, 'One');
  // Brackets, quotes and the editor's escapes in a description and a caption; CRLF line ends; the picture twice.
  const sceneBody = `The *tide* went out.\r\n\r\n${line('A heron [grey] "standing" \\_still\\_', 'Plate ](images/ 1')}\r\n\r\nMiddle words.\n\n${line('The heron again')}\n\nInline ${line('not a picture')} words.\n\n${otherLine}\n`;
  await store.writeScene(id, scene, sceneBody);
  const pad = await store.createScene(id, null, 'Scraps', 'note');
  const padBody = `${line('On the sketchpad')}`;
  await store.writeScene(id, pad, padBody);
  const plain = await store.createScene(id, null, 'Plain');
  await store.writeScene(id, plain, 'No pictures here.');
  const entry = await store.createBibleEntry(id, 'place', 'The marsh');
  const entryBody = `Reeds.\n\n${line('In the entry', 'Its caption')}`;
  await store.writeBibleEntry(id, entry, entryBody);
  const board = await store.createBoard(id, 'Places');
  const cardBody = `Wide.\n\n${line('On the card')}\n\nMore.`;
  const card = await store.createCard(id, { boardId: board, title: 'Salt flats', body: cardBody, x: 0, y: 0 });
  return { store, id, old, other, scene, sceneBody, pad, padBody, plain, entry, entryBody, card, cardBody };
}

const newPng = { bytes: png(90, 5), ext: 'png' as const, width: 400, height: 300 };
const newJpeg = { bytes: jpeg(70, 9), ext: 'jpg' as const, width: 800, height: 600 };

/** Every text file of the book, by path. */
async function texts(store: ProjectStore, id: string): Promise<Map<string, string>> {
  return new Map((await store.listFiles(id)).map((f) => [f.path, f.text]));
}
const bodyOf = (text: string) => parseSceneFile(text).body;

describe('replacePicture', () => {
  it('points every use at the new picture: a scene (both lines), a sketchpad, an entry and a card; nothing else of them changes', async () => {
    const b = await book();
    const { store, id, old } = b;
    const before = await texts(store, id);
    const done = await store.replacePicture(id, old.id, newJpeg);

    expect(done.picture).toEqual({ id: expect.stringMatching(/^[a-z0-9]{12}$/), ext: 'jpg', description: 'The heron, in Pictures', width: 800, height: 600, bytes: 70 });
    expect(done.picture.id).not.toBe(old.id);
    expect(done.places).toBe(4);
    const to = `](images/${done.picture.id}.jpg`;
    const swap = (body: string) => body.split(`](images/${old.id}.png`).join(to);
    expect((await store.readScene(id, b.scene.id)).body).toBe(
      // The inline one is literal text, not a picture: it stays.
      swap(b.sceneBody).replace(`Inline ![not a picture${to}`, `Inline ![not a picture](images/${old.id}.png`),
    );
    expect((await store.readScene(id, b.pad.id)).body).toBe(swap(b.padBody));
    expect((await store.readBibleEntry(id, b.entry.id)).body).toBe(swap(b.entryBody));
    expect((await store.readCard(id, b.card)).body).toBe(swap(b.cardBody));

    // Titles and the card's title are as they were; the other files did not change at all.
    expect((await store.readScene(id, b.scene.id)).meta.title).toBe('One');
    expect((await store.readCard(id, b.card)).meta.title).toBe('Salt flats');
    const after = await texts(store, id);
    const changed = [...after.keys()].filter((p) => after.get(p) !== before.get(p)).sort();
    expect(changed).toEqual(
      ['project.json', `manuscript/${b.scene.id}.md`, `manuscript/${b.pad.id}.md`, `bible/${b.entry.id}.md`, `world/${b.card}.md`].sort(),
    );
    expect(done.changed.sort()).toEqual([`manuscript/${b.scene.id}.md`, `manuscript/${b.pad.id}.md`, `bible/${b.entry.id}.md`, `world/${b.card}.md`].sort());
    expect(bodyOf(after.get(`manuscript/${b.plain.id}.md`)!)).toBe('No pictures here.');
  });

  it('the list keeps the old picture’s place and description for the new one; the old one goes to the trash as Move to trash leaves it', async () => {
    const { store, id, old, other } = await book();
    const done = await store.replacePicture(id, old.id, newJpeg);
    expect(picturesOf(await store.loadManifest(id))).toEqual([other, done.picture]);
    expect(await store.pictureDb.pictures.get([id, `images/${old.id}.png`])).toBeUndefined();
    expect([...(await store.readPicture(id, done.picture.id)).bytes]).toEqual([...newJpeg.bytes]);
    const trash = (await store.trashIndex(id)).filter((t) => t.kind === 'picture');
    expect(trash).toEqual([expect.objectContaining({ path: `trash/${old.id}.png`, id: old.id, title: 'The heron, in Pictures' })]);
    expect([...((await store.pictureBytesAt(id, `trash/${old.id}.png`)) ?? [])]).toEqual([...png(80)]);
    // Restored from the trash, it comes back under its own id with its description, beside the new one.
    expect(await store.restoreFromTrash(id, `trash/${old.id}.png`)).toMatchObject({ kind: 'picture', id: old.id, asNew: false });
    expect(picturesOf(await store.loadManifest(id)).map((p) => [p.id, p.description])).toEqual([
      [other.id, 'Another'],
      [done.picture.id, 'The heron, in Pictures'],
      [old.id, 'The heron, in Pictures'],
    ]);
  });

  it('the cover follows: a cover replaced is the new picture, and stays the cover after a restore of the old one', async () => {
    const { store, id, old, other } = await book();
    await store.setCover(id, old.id);
    const done = await store.replacePicture(id, old.id, newPng);
    expect((await store.loadManifest(id)).cover).toBe(done.picture.id);
    await store.restoreFromTrash(id, `trash/${old.id}.png`);
    expect((await store.loadManifest(id)).cover).toBe(done.picture.id);
    // Replacing a picture that is not the cover leaves the cover alone.
    await store.replacePicture(id, other.id, newJpeg);
    expect((await store.loadManifest(id)).cover).toBe(done.picture.id);
  });

  it('the same extension still gives a new id (pictures are written once); the lines name the new file', async () => {
    const { store, id, old, scene } = await book();
    const done = await store.replacePicture(id, old.id, newPng);
    expect(done.picture.ext).toBe('png');
    expect(done.picture.id).not.toBe(old.id);
    const body = (await store.readScene(id, scene.id)).body;
    expect(body).toContain(`](images/${done.picture.id}.png "Plate ] (images/ 1")`);
    expect(body.match(new RegExp(`images/${done.picture.id}\\.png`, 'g'))).toHaveLength(2);
  });

  it('a picture used nowhere: the list entry and the file change, no text does; 0 places', async () => {
    const { store, id } = await book();
    const unused = await store.addPicture(id, { bytes: jpeg(40, 3), ext: 'jpg', width: 5, height: 5 }, 'Unused');
    const before = await texts(store, id);
    const done = await store.replacePicture(id, unused.id, newJpeg);
    expect(done.places).toBe(0);
    const after = await texts(store, id);
    expect([...after.keys()].filter((p) => after.get(p) !== before.get(p))).toEqual(['project.json']);
    expect(picturesOf(await store.loadManifest(id)).map((p) => p.description)).toEqual(['Another', 'The heron, in Pictures', 'Unused']);
  });

  it('a picture whose file the list does not name gets an entry, with no description', async () => {
    const store = await fresh();
    const id = (await store.createProject('x', 'novel')).id;
    await store.writePictureFile(id, 'images/unlistedpic1.jpg', jpeg());
    const done = await store.replacePicture(id, 'unlistedpic1', newPng);
    expect(picturesOf(await store.loadManifest(id))).toEqual([{ ...done.picture, description: '' }]);
  });

  it('History keeps each changed text as it was before, `picture`; a card’s too', async () => {
    const { store, id, old, scene, sceneBody, card } = await book();
    await store.replacePicture(id, old.id, newJpeg);
    const versions = await store.history.listVersions(id, scene.id);
    expect(versions[0]).toMatchObject({ reason: 'picture' });
    expect(bodyOf((await store.history.readVersion(versions[0]!.id))!.text)).toBe(sceneBody);
    expect((await store.history.listVersions(id, card))[0]).toMatchObject({ reason: 'picture' });
  });

  it('refuses as Add pictures does, changing nothing: too large, not the format it says, a full book; a picture not in the book', async () => {
    const { store, id, old, scene } = await book();
    const before = await texts(store, id);
    const rows = await store.pictureDb.pictures.count();
    await expect(store.replacePicture(id, old.id, { bytes: jpeg(4_000_001), ext: 'jpg', width: 1, height: 1 })).rejects.toBeInstanceOf(PictureTooLargeError);
    await expect(store.replacePicture(id, old.id, { bytes: png(), ext: 'jpg', width: 1, height: 1 })).rejects.toThrow();
    const list = picturesOf(await store.loadManifest(id));
    // A book whose pictures, the trash included, would pass the limit.
    await store.mendPictureList(id, [{ id: 'bigpicture01', ext: 'jpg', description: '', width: 1, height: 1, bytes: MAX_BOOK_PICTURE_BYTES }], []);
    await expect(store.replacePicture(id, old.id, newJpeg)).rejects.toBeInstanceOf(BookPicturesFullError);
    await store.mendPictureList(id, [], ['bigpicture01']);
    expect(picturesOf(await store.loadManifest(id))).toEqual(list);
    await expect(store.replacePicture(id, 'nosuchpic000', newJpeg)).rejects.toBeInstanceOf(NotFoundError);
    const after = await texts(store, id);
    for (const [path, text] of before) if (path !== 'project.json') expect(after.get(path)).toBe(text);
    expect(await store.pictureDb.pictures.count()).toBe(rows);
    expect((await store.readScene(id, scene.id)).body).toContain(`images/${old.id}.png`);
  });

  it('a failure half-way through the texts changes nothing: the old picture is used everywhere, listed, and in images/; the new file is gone', async () => {
    const { store, id, old, entry } = await book();
    const before = await texts(store, id);
    const manifest = parseManifest(before.get('project.json')!);
    const put = store.db.files.put.bind(store.db.files);
    vi.spyOn(store.db.files, 'put').mockImplementation(((row: { path: string }, key?: unknown) => {
      if (row.path === `bible/${entry.id}.md`) throw new Error('The disk said no');
      return put(row as never, key as never);
    }) as typeof store.db.files.put);
    await expect(store.replacePicture(id, old.id, newJpeg)).rejects.toThrow();
    vi.restoreAllMocks();
    const after = await texts(store, id);
    for (const [path, text] of before) expect(after.get(path)).toBe(text);
    expect(parseManifest(after.get('project.json')!)).toEqual(manifest);
    expect((await store.pictureDb.pictures.where('projectId').equals(id).toArray()).map((r) => r.path).sort()).toEqual(
      [`images/${old.id}.png`, ...picturesOf(manifest).filter((p) => p.id !== old.id).map((p) => `images/${p.id}.jpg`)].sort(),
    );
    expect(await store.pictureDb.pictureBytes.where('projectId').equals(id).count()).toBe(2);
    expect((await store.trashIndex(id)).filter((t) => t.kind === 'picture')).toEqual([]);
  });

  it('a text saved while the replace was getting ready is not written over: nothing changes, the save stands', async () => {
    const { store, id, old, scene } = await book();
    const keep = store.history.keep.bind(store.history);
    let typed = false;
    vi.spyOn(store.history, 'keep').mockImplementation(async (...args) => {
      if (!typed) {
        typed = true;
        const { meta, body } = await store.readScene(id, scene.id);
        await store.writeScene(id, meta, `${body}\n\nTyped meanwhile.`);
      }
      return keep(...args);
    });
    await expect(store.replacePicture(id, old.id, newJpeg)).rejects.toThrow();
    vi.restoreAllMocks();
    const body = (await store.readScene(id, scene.id)).body;
    expect(body.endsWith('Typed meanwhile.')).toBe(true);
    expect(body).toContain(`images/${old.id}.png`);
    expect(picturesOf(await store.loadManifest(id)).some((p) => p.id === old.id)).toBe(true);
    expect(await store.pictureDb.pictures.get([id, `images/${old.id}.png`])).toBeDefined();
  });

  it('when History cannot keep a text, nothing is replaced (so every text can go back)', async () => {
    const { store, id, old, scene } = await book();
    vi.spyOn(store.history, 'keep').mockResolvedValue(null);
    await expect(store.replacePicture(id, old.id, newJpeg)).rejects.toBeInstanceOf(HistoryNotKeptError);
    vi.restoreAllMocks();
    expect((await store.readScene(id, scene.id)).body).toContain(`images/${old.id}.png`);
    expect(await store.pictureDb.pictures.where('projectId').equals(id).count()).toBe(2);
  });

  it('a card in the trash and a scene in the trash keep their line (as Move to trash leaves them); they do not count', async () => {
    const { store, id, old, card, scene } = await book();
    await store.trashCards(id, [card]);
    await store.trash(id, scene.id);
    const done = await store.replacePicture(id, old.id, newJpeg);
    expect(done.places).toBe(2);
    expect((await store.readCard(id, card)).body).toContain(`images/${old.id}.png`);
  });
});
