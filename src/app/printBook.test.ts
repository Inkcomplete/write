// The printed book from this device's store, and what this browser can print (step 9, the making
// half of plan Task 7; preflight F6, F11, F15, F38): loadPrintBook reads and writes nothing;
// printCapabilities asks the CSS parser, never the user-agent string.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addScene, freshStore } from './testing';
import { loadPrintBook, printCapabilities } from './printBook';
import { makeEpub } from './exportBook';
import { strFromU8, unzipSync } from 'fflate';
import { DEFAULT_PRINT_OPTIONS, printDocument } from '../export/print';
import { ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let made: Blob[];

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  vi.mocked(requestSync).mockClear();
  made = [];
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
    made.push(b as Blob);
    return `blob:test/${made.length}`;
  });
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
const line = (id: string, ext: string, description: string) => `![${description}](images/${id}.${ext})`;
const SCENES = { sceneTitles: false };
const DOC = { ...DEFAULT_PRINT_OPTIONS, mirrored: true, fontBase: 'https://example.test/write/fonts/' };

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

describe('loadPrintBook', () => {
  it('never reads notes: an open note on a scene is not printed (step 11 constraint 5)', async () => {
    const { ch } = await salt();
    const s = await addScene(store, pid, ch, 'Tide', 'The tide turned.');
    await store.addNoteEvent(pid, { id: 'opennote0001', kind: 'note', note: 'opennote0001', target: { kind: 'scene', id: s }, on: 'Tide', text: 'Check the tide tables.', source: 'writer', at: '2026-12-07T10:00:00.000Z' });
    const list = vi.spyOn(store, 'listNoteFiles');
    const loaded = (await loadPrintBook(pid, SCENES))!;
    const html = printDocument(loaded.book, { ...DOC, pictures: loaded.pictures });
    expect(html).toContain('The tide turned.');
    expect(html).not.toContain('Check the tide tables.');
    expect(list).not.toHaveBeenCalled();
  });

  it('the whole book as one model: the same chapters and front pages as the e-book (constraint 9)', async () => {
    await salt();
    await store.setDetail(pid, 'author', 'Ann Writer');
    await store.setDetail(pid, 'dedication', 'For R.');
    const loaded = (await loadPrintBook(pid, SCENES))!;
    expect(loaded.book.chapters.map((c) => c.title)).toEqual(['The Crossing', 'Back']);
    expect(loaded.book.front.map((p) => p.role)).toEqual(['title', 'dedication']);
    const epub = unzipSync((await makeEpub(pid, { what: 'book', sceneTitles: false, cover: false }))!.bytes);
    const files = Object.keys(epub).filter((n) => /OEBPS\/(front|ch|back)-/.test(n)).map((n) => n.slice(6, -6));
    expect([...loaded.book.front.map((p) => p.id), ...loaded.book.chapters.map((c) => c.id), ...loaded.book.back.map((p) => p.id)]).toEqual(files);
    const html = printDocument(loaded.book, { ...DOC, pictures: loaded.pictures });
    expect(html).toContain('Mara climbed out.');
    expect(html).not.toContain('A note page.');
    expect(html).not.toContain('In the trash.');
    expect(html).toContain('content: "Ann Writer";');
  });

  it('e-book and print get the same language for the same book (T3 review m6, F15)', async () => {
    await salt();
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('sv-SE');
    const lang = async () => {
      const opf = strFromU8(unzipSync((await makeEpub(pid, { what: 'book', sceneTitles: false, cover: false }))!.bytes)['OEBPS/content.opf']!);
      const book = (await loadPrintBook(pid, SCENES))!.book;
      return [/<dc:language>([^<]*)</.exec(opf)![1], book.language, book.languageChosen];
    };
    expect(await lang()).toEqual(['sv-SE', 'sv-SE', false]);
    await store.setDetail(pid, 'language', 'en-12');
    expect(await lang()).toEqual(['sv-SE', 'sv-SE', false]);
    await store.setDetail(pid, 'language', 'de');
    expect(await lang()).toEqual(['de', 'de', true]);
    expect(printDocument((await loadPrintBook(pid, SCENES))!.book, { ...DOC, pictures: new Map() })).toContain('<html lang="de">');
  });

  it('nothing to print: null', async () => {
    await store.createFolder(pid, null, 'Empty', 'chapter');
    expect(await loadPrintBook(pid, SCENES)).toBeNull();
  });

  it('pictures as blob: URLs with their size; ones not here are counted and left out; the cover is not printed; release frees the URLs', async () => {
    const { ch } = await salt();
    const pic = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 640, height: 480 }, 'A ford');
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 1600, height: 2400 }, 'A ship');
    await store.setCover(pid, cover.id);
    await store.mendPictureList(pid, [{ id: 'notyethere01', ext: 'jpg', description: 'Away', width: 10, height: 10, bytes: 64 }], []);
    await addScene(store, pid, ch, 'Pics', [line(pic.id, 'jpg', 'A ford at dawn'), line('notyethere01', 'jpg', 'Away'), 'Words here.', line('notinbook001', 'jpg', 'Imported')].join('\n\n'));
    const loaded = (await loadPrintBook(pid, SCENES))!;
    expect([loaded.away, loaded.notInBook]).toEqual([1, 1]);
    expect([...loaded.pictures.keys()]).toEqual([`images/${pic.id}.jpg`]);
    const p = loaded.pictures.get(`images/${pic.id}.jpg`)!;
    expect(p.href).toBe('blob:test/1');
    expect([p.width, p.height]).toEqual([640, 480]);
    expect(made).toHaveLength(1);
    expect(made[0]!.type).toBe('image/jpeg');
    expect(new Uint8Array(await made[0]!.arrayBuffer())).toEqual(JPG);
    const html = printDocument(loaded.book, { ...DOC, pictures: loaded.pictures });
    expect(html).toContain('<img src="blob:test/1" alt="A ford at dawn"');
    expect(html.match(/<img /g)).toHaveLength(1);
    loaded.release();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test/1');
  });

  it('scene titles: rebuilt from what was loaded, without reading the store again', async () => {
    await salt();
    const loaded = (await loadPrintBook(pid, SCENES))!;
    const read = vi.spyOn(store, 'readScene');
    const manifest = vi.spyOn(store, 'loadManifest');
    const titled = loaded.rebuild({ sceneTitles: true });
    expect(titled.chapters[0]!.blocks.filter((b) => b.kind === 'sceneTitle').map((b) => (b as { text: string }).text)).toEqual(['Dawn', 'Ford']);
    expect(loaded.rebuild({ sceneTitles: false })).toEqual(loaded.book);
    expect(read).not.toHaveBeenCalled();
    expect(manifest).not.toHaveBeenCalled();
    expect((await loadPrintBook(pid, { sceneTitles: true }))!.book).toEqual(titled);
  });

  it('writes nothing: no writing store method is called, the database is unchanged, no sync is asked for (F38)', async () => {
    const { ch } = await salt();
    const pic = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 10, height: 10 }, 'Pic');
    await addScene(store, pid, ch, 'Pic', line(pic.id, 'jpg', 'Again'));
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
    const loaded = await loadPrintBook(pid, SCENES);
    expect(loaded).not.toBeNull();
    loaded!.rebuild({ sceneTitles: true });
    loaded!.release();
    const writing = /^(set|write|save|update|add|create|delete|trash|mark|apply|restore|remove|clear|keep|mend|describe|withdraw|reset|record|resolve|adopt|reconcile|empty|rename|move|put)|^tx:rw$/i;
    expect([...called].filter((n) => writing.test(n))).toEqual([]);
    expect([...called]).toEqual(expect.arrayContaining(['loadManifest', 'pictureBytesAt', 'readScene', 'sceneIndex']));
    vi.restoreAllMocks();
    expect(await dump()).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });
});

/**
 * A document whose CSS parser keeps what `keeps` says of each probe: the number of rules, the
 * `size` it reads back, and the margin rules inside a page rule.
 */
function fakeDocument(keeps: (css: string) => { rules: number; size?: string; marginRules?: number } | 'no sheet') {
  const appended: { textContent: string; removed: boolean }[] = [];
  const doc = {
    createElement: (tag: string) => {
      expect(tag).toBe('style');
      const el = {
        textContent: '',
        removed: false,
        get sheet() {
          const k = keeps(el.textContent);
          if (k === 'no sheet') return null;
          const rule = {
            style: { getPropertyValue: (p: string) => (p === 'size' ? (k.size ?? '') : '') },
            ...(k.marginRules !== undefined ? { cssRules: Array.from({ length: k.marginRules }, () => ({})) } : {}),
          };
          return { cssRules: Array.from({ length: k.rules }, () => rule) };
        },
        remove() {
          el.removed = true;
        },
      };
      appended.push(el);
      return el;
    },
    head: { append: () => undefined },
    documentElement: { append: () => undefined },
  };
  return { doc: doc as unknown as Document, appended };
}

describe('printCapabilities (F6)', () => {
  const CHROME = (css: string) => ({ rules: 1, size: css.includes('size') ? '5in 8in' : '', marginRules: css.includes('@bottom-center') ? 1 : 0 });

  // The three cases below are parsers made up for the test. Which real browser's parser behaves as
  // which is not known from here (T4 review m2): Firefox and Safari are hand checks in docs/manual-checks.md.
  it('a parser that keeps everything: the page size, left and right pages, margin boxes', () => {
    expect(printCapabilities(fakeDocument(CHROME).doc)).toEqual({ size: true, leftRight: true, marginBoxes: true });
  });

  it('a parser that drops :left rules and margin rules: the page size only', () => {
    const { doc } = fakeDocument((css) => (css.includes(':left') ? { rules: 0 } : { rules: 1, size: css.includes('size') ? '5in 8in' : '' }));
    expect(printCapabilities(doc)).toEqual({ size: true, leftRight: false, marginBoxes: false });
  });

  it('a parser that drops the size declaration and margin rules: left and right pages only', () => {
    const { doc } = fakeDocument(() => ({ rules: 1, marginRules: 0 }));
    expect(printCapabilities(doc)).toEqual({ size: false, leftRight: true, marginBoxes: false });
  });

  it('no style sheet at all: nothing is claimed', () => {
    expect(printCapabilities(fakeDocument(() => 'no sheet').doc)).toEqual({ size: false, leftRight: false, marginBoxes: false });
  });

  it('asks with three probes and takes them away again; never reads the user-agent string', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get');
    const { doc, appended } = fakeDocument(CHROME);
    printCapabilities(doc);
    expect(appended.map((s) => s.textContent)).toEqual(['@page { size: 5in 8in }', '@page :left { margin-left: 1in }', '@page { @bottom-center { content: "x" } }']);
    expect(appended.every((s) => s.removed)).toBe(true);
    expect(ua).not.toHaveBeenCalled();
  });

  it('runs on a real document without throwing and leaves it as it was', () => {
    const before = document.head.innerHTML;
    const caps = printCapabilities(document);
    expect(Object.keys(caps)).toEqual(['size', 'leftRight', 'marginBoxes']);
    expect(document.head.innerHTML).toBe(before);
  });
});
