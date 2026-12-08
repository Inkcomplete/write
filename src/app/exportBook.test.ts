// makeEpub: a novel from this device's store to e-book bytes (step 9, preflight F5, F11, F21, F34,
// F38). Writes nothing, asks for no sync; every file it makes passes the checks of section H.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { addScene, freshStore } from './testing';
import { decorativePictures, makeEpub } from './exportBook';
import { bookIdentifier } from '../export/epub';
import { checkEpub } from '../export/testing/epubCheck';
import { ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  vi.mocked(requestSync).mockClear();
});
afterEach(() => vi.restoreAllMocks());

const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
const line = (id: string, ext: string, description: string) => `![${description}](images/${id}.${ext})`;
const files = (bytes: Uint8Array) => unzipSync(bytes);
const opf = (bytes: Uint8Array) => strFromU8(files(bytes)['OEBPS/content.opf']!);
const updated = async () => (await store.listProjects()).find((p) => p.id === pid)!.updated;
const WHOLE = { what: 'book', sceneTitles: false, cover: true };

/** Two chapters, a note page and a trashed scene. */
async function salt() {
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  await addScene(store, pid, ch, 'Dawn', 'The river *dropped* overnight.');
  await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
  const note = await store.createScene(pid, ch, 'Research', 'note');
  await store.writeScene(pid, note, 'A note page.');
  const ch2 = await store.createFolder(pid, null, 'Back', 'chapter');
  await addScene(store, pid, ch2, 'Bank', 'Mara climbed out.');
  const gone = await addScene(store, pid, null, 'Cut', 'In the trash.');
  await store.trash(pid, gone);
  return { ch, ch2 };
}

describe('makeEpub', () => {
  it('never reads notes: an open note on a scene is not in the e-book (step 11 constraint 5)', async () => {
    const { ch } = await salt();
    const s = await addScene(store, pid, ch, 'Tide', 'The tide turned.');
    await store.addNoteEvent(pid, { id: 'opennote0001', kind: 'note', note: 'opennote0001', target: { kind: 'scene', id: s }, on: 'Tide', text: 'Check the tide tables.', source: 'writer', at: '2026-12-07T10:00:00.000Z' });
    const list = vi.spyOn(store, 'listNoteFiles');
    const made = (await makeEpub(pid, WHOLE))!;
    const all = Object.values(files(made.bytes)).map((b) => strFromU8(b)).join('');
    expect(all).toContain('The tide turned.');
    expect(all).not.toContain('Check the tide tables.');
    expect(list).not.toHaveBeenCalled();
  });

  it('the whole book: a valid e-book named after the title, its word count, its identifier and modified time', async () => {
    await salt();
    const made = (await makeEpub(pid, WHOLE))!;
    expect(made.name).toBe('The Salt Road.epub');
    expect(made.type).toBe('application/epub+zip');
    expect(made.words).toBe(9);
    expect([made.away, made.notInBook]).toEqual([0, 0]);
    const row = await updated();
    const modified = `${new Date(row).toISOString().slice(0, 19)}Z`;
    expect(checkEpub(made.bytes, { identifier: await bookIdentifier(pid, null), modified, cover: false })).toEqual([]);
    const all = Object.values(files(made.bytes)).map((b) => strFromU8(b)).join('\n');
    expect(all).toContain('Mara climbed out.');
    expect(all).not.toContain('A note page.');
    expect(all).not.toContain('In the trash.');
  });

  it('two exports of the same book are byte-equal', async () => {
    await salt();
    const a = (await makeEpub(pid, WHOLE))!;
    const b = (await makeEpub(pid, WHOLE))!;
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  });

  it('nothing to export: null', async () => {
    await store.createFolder(pid, null, 'Empty', 'chapter');
    expect(await makeEpub(pid, WHOLE)).toBeNull();
  });

  it('one part: a small complete book with its own identifier and the part in its file name (F34)', async () => {
    const { ch2 } = await salt();
    await store.setDetail(pid, 'author', 'Ann Writer');
    const made = (await makeEpub(pid, { ...WHOLE, what: ch2 }))!;
    expect(made.name).toBe('The Salt Road - Back.epub');
    expect(made.words).toBe(3);
    expect(checkEpub(made.bytes, { identifier: await bookIdentifier(pid, ch2), cover: false })).toEqual([]);
    expect(await bookIdentifier(pid, ch2)).not.toBe(await bookIdentifier(pid, null));
    const names = Object.keys(files(made.bytes));
    expect(names).toContain('OEBPS/front-title.xhtml');
    expect(names.filter((n) => n.includes('/ch-'))).toEqual([`OEBPS/ch-${ch2}.xhtml`]);
  });

  it('a part that is not in the book is refused', async () => {
    await salt();
    await expect(makeEpub(pid, { ...WHOLE, what: 'nosuchfolder' })).rejects.toThrow();
  });

  it('the cover when asked for, also for one part; pictures not here are counted and left out (F11)', async () => {
    const { ch } = await salt();
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 1600, height: 2400 }, 'A ship in fog');
    await store.setCover(pid, cover.id);
    await store.mendPictureList(pid, [{ id: 'notyethere01', ext: 'jpg', description: 'Away', width: 10, height: 10, bytes: 64 }], []);
    await addScene(store, pid, ch, 'Pics', [line('notyethere01', 'jpg', 'Away'), 'Words here.', line('notinbook001', 'jpg', 'Imported')].join('\n\n'));
    const made = (await makeEpub(pid, WHOLE))!;
    expect([made.away, made.notInBook]).toEqual([1, 1]);
    expect(checkEpub(made.bytes, { cover: true })).toEqual([]);
    expect(Object.keys(files(made.bytes)).filter((n) => n.includes('/images/'))).toEqual([`OEBPS/images/${cover.id}.jpg`]);
    expect(opf(made.bytes)).not.toContain('notyethere01');
    expect(checkEpub((await makeEpub(pid, { ...WHOLE, cover: false }))!.bytes, { cover: false })).toEqual([]);
    expect(checkEpub((await makeEpub(pid, { ...WHOLE, what: ch }))!.bytes, { cover: true })).toEqual([]);
  });

  it('decorativePictures counts the picture lines marked as decoration in what would be exported, writing nothing (F13)', async () => {
    const { ch, ch2 } = await salt();
    await addScene(store, pid, ch, 'Pics', [line('decor0000001', 'jpg', ''), 'Words.', line('described001', 'jpg', 'A map')].join('\n\n'));
    await addScene(store, pid, ch2, 'More', [line('decor0000002', 'png', ''), line('decor0000001', 'jpg', '')].join('\n\n'));
    const before = await updated();
    expect(await decorativePictures(pid, 'book')).toBe(3);
    expect(await decorativePictures(pid, ch)).toBe(1);
    expect(await decorativePictures(pid, 'nosuchfolder')).toBe(0);
    expect(await updated()).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });

  it('a description of spaces only is decoration in the count, as it is in the file (final review m8)', async () => {
    const { ch } = await salt();
    await addScene(store, pid, ch, 'Pics', ['Words.', line('decor0000001', 'jpg', '  '), line('decor0000002', 'jpg', ''), line('described001', 'jpg', 'A map')].join('\n\n'));
    expect(await decorativePictures(pid, 'book')).toBe(2);
  });

  it('no language chosen: the browser’s, said in the result; a chosen one is the book’s', async () => {
    await salt();
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('sv-SE');
    const made = (await makeEpub(pid, WHOLE))!;
    expect([made.language, made.languageChosen]).toEqual(['sv-SE', false]);
    expect(opf(made.bytes)).toContain('<dc:language>sv-SE</dc:language>');
    await store.setDetail(pid, 'language', 'de');
    const chosen = (await makeEpub(pid, WHOLE))!;
    expect([chosen.language, chosen.languageChosen]).toEqual(['de', true]);
  });

  it('a book language that is not a well-formed tag gives way to the browser’s; a browser tag that is not gives en', async () => {
    await salt();
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-CA');
    await store.setDetail(pid, 'language', 'en-12');
    const made = (await makeEpub(pid, WHOLE))!;
    expect([made.language, made.languageChosen]).toEqual(['fr-CA', false]);
    expect(checkEpub(made.bytes)).toEqual([]);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('not a tag');
    expect((await makeEpub(pid, WHOLE))!.language).toBe('en');
  });

  it('writes nothing: no writing store method is called, the database is unchanged, no sync is asked for (F38)', async () => {
    const { ch } = await salt();
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 10, height: 10 }, 'Cover');
    await store.setCover(pid, cover.id);
    await addScene(store, pid, ch, 'Pic', line(cover.id, 'jpg', 'Again'));
    await store.setDetail(pid, 'author', 'Ann Writer');
    const dump = async () => {
      const out: Record<string, unknown> = {};
      for (const table of store.db.tables) out[table.name] = await table.toArray();
      return JSON.stringify(out, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v)) + JSON.stringify(await store.pictureSyncSnapshot(pid));
    };
    const before = await dump();
    const called = new Set<string>();
    for (const name of Object.getOwnPropertyNames(ProjectStore.prototype)) {
      const value = (store as unknown as Record<string, unknown>)[name];
      if (name === 'constructor' || typeof value !== 'function') continue;
      vi.spyOn(store as unknown as Record<string, (...a: unknown[]) => unknown>, name).mockImplementation(function (this: unknown, ...args: unknown[]) {
        called.add(name === 'tx' ? `tx:${String(args[0])}` : name);
        return (value as (...a: unknown[]) => unknown).apply(store, args);
      });
    }
    expect(await makeEpub(pid, WHOLE)).not.toBeNull();
    const writing = /^(set|write|save|update|add|create|delete|trash|mark|apply|restore|remove|clear|keep|mend|describe|withdraw|reset|record|resolve|adopt|reconcile|empty|rename|move|put)|^tx:rw$/i;
    expect([...called].filter((n) => writing.test(n))).toEqual([]);
    expect([...called]).toEqual(expect.arrayContaining(['listProjects', 'loadManifest', 'pictureBytesAt', 'readScene', 'sceneIndex']));
    vi.restoreAllMocks();
    expect(await dump()).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });
});
