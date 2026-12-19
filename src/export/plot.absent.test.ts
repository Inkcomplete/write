// Plotris storylines: nothing of plot/ reaches the Word export, the Markdown export, the e-book,
// the printed book, the screenplay exports or a shared copy. Each book is exported, then given a
// storyline board (carried over from its plot grid, then added to, with a happening linked to a
// scene), and exported again: every file is byte for byte the same. A shared copy's document is the Word export's (makeWordFile). Every export is built for
// both books where its entry point takes that kind of book.
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addScene, freshStore } from '../app/testing';
import { makeWordFile } from '../app/wordFile';
import { makeEpub } from '../app/exportBook';
import { loadPrintBook } from '../app/printBook';
import { loadBookScenes } from '../app/bookScenes';
import { loadBookScripts } from '../app/bookScripts';
import { NotANovelError, buildManuscript } from './manuscript';
import { buildMarkdown } from './markdown';
import { DEFAULT_PRINT_OPTIONS, printDocument } from './print';
import { exportFountain } from '../screenplay/exportFountain';
import { exportFdx } from '../screenplay/exportFdx';
import { exportPdf } from '../screenplay/exportPdf';
import { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
beforeEach(async () => {
  // The clock is held still: a change bumps the book's `updated`, which is the e-book's modified
  // date (whole seconds); held, the e-book differs only if the change's content reaches it.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));
  store = await freshStore();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** A board: carried over when the book has plot lines, then two columns, a storyline and a happening on a scene, with words the book uses. */
async function addBoard(pid: string): Promise<void> {
  await store.carryOverPlotGrid(pid);
  const c = await store.addPlotColumn(pid, { name: 'The crossing' });
  await store.addPlotColumn(pid, { name: 'INT. GATE - NIGHT' });
  const s = await store.addStoryline(pid, { name: 'Mara' });
  const scene = (await store.sceneIndex(pid))[0]!.id;
  await store.addHappening(pid, { columnId: c, storylineId: s, title: 'The river dropped', text: 'Nobody spoke. *dropped*', sceneId: scene });
  expect((await store.plotFiles(pid)).length).toBeGreaterThanOrEqual(4);
}

async function novelExports(pid: string): Promise<Record<string, string>> {
  const word = await makeWordFile(pid, { what: 'book', sceneTitles: true, paper: 'a4', cover: true, author: 'A. Writer', notes: true });
  const loaded = await loadBookScenes(pid);
  const markdown = buildMarkdown(buildManuscript(loaded, { sceneTitles: true, titleBlock: false }), loaded.scenes);
  const epub = await makeEpub(pid, { what: 'book', sceneTitles: true, cover: true });
  const print = await loadPrintBook(pid, { sceneTitles: true });
  const out = {
    word: sha(word!.bytes),
    markdown: sha(markdown),
    epub: sha(epub!.bytes),
    print: sha(printDocument(print!.book, { ...DEFAULT_PRINT_OPTIONS, mirrored: true, fontBase: 'https://example.test/write/fonts/', pictures: print!.pictures })),
  };
  print!.release();
  return out;
}

/** As novelExports, each one alone; one whose entry point refuses a screenplay reads `refused`. */
async function novelExportsOrRefused(pid: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const one = async (name: string, make: () => Promise<string>) => {
    try {
      out[name] = await make();
    } catch (e) {
      if (!(e instanceof NotANovelError)) throw e;
      out[name] = 'refused';
    }
  };
  await one('word', async () => sha((await makeWordFile(pid, { what: 'book', sceneTitles: true, paper: 'a4', cover: true, author: 'A. Writer', notes: true }))!.bytes));
  await one('markdown', async () => {
    const loaded = await loadBookScenes(pid);
    return sha(buildMarkdown(buildManuscript(loaded, { sceneTitles: true, titleBlock: false }), loaded.scenes));
  });
  await one('epub', async () => sha((await makeEpub(pid, { what: 'book', sceneTitles: true, cover: true }))!.bytes));
  await one('print', async () => {
    const print = await loadPrintBook(pid, { sceneTitles: true });
    const doc = sha(printDocument(print!.book, { ...DEFAULT_PRINT_OPTIONS, mirrored: true, fontBase: 'https://example.test/write/fonts/', pictures: print!.pictures }));
    print!.release();
    return doc;
  });
  return out;
}

async function scriptExports(pid: string): Promise<Record<string, string>> {
  const { manifest, scripts } = await loadBookScripts(pid);
  return { fountain: sha(exportFountain(manifest, scripts)), fdx: sha(exportFdx(manifest, scripts)), pdf: sha(exportPdf(manifest, scripts).bytes) };
}

describe('the storyline board reaches no export', () => {
  it('a novel: Word (and so a shared copy), Markdown, e-book, print, and the screenplay exports its entry points also allow, are byte for byte the same', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
    await addScene(store, pid, ch, 'Dawn', 'The river *dropped* overnight.');
    await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
    const line = await store.addPlotLine(pid, 'Debt');
    await store.setCell(pid, (await store.sceneIndex(pid))[0]!.id, line.id, 'Owes the ferryman.');
    const before = { ...(await novelExports(pid)), ...(await scriptExports(pid)) };
    await addBoard(pid);
    expect({ ...(await novelExports(pid)), ...(await scriptExports(pid)) }).toEqual(before);
  });

  it('a screenplay: Fountain, Final Draft and PDF are byte for byte the same; the novel exports refuse it or make the same bytes', async () => {
    const pid = (await store.createProject('The Salt Road', 'screenplay')).id;
    await addScene(store, pid, null, 'Gate', 'INT. GATE - NIGHT\n\nMara waits.\n\nMARA\nOpen it.');
    await addScene(store, pid, null, 'River', 'EXT. RIVER - DAY\n\nThe river drops.');
    // Word, Markdown, the e-book and the printed book are not offered for a screenplay; their entry
    // points are built here too, and each either refuses it (NotANovelError) or makes the same bytes.
    const before = { ...(await scriptExports(pid)), ...(await novelExportsOrRefused(pid)) };
    expect(Object.values(before)).toContain('refused');
    await addBoard(pid);
    expect({ ...(await scriptExports(pid)), ...(await novelExportsOrRefused(pid)) }).toEqual(before);
  });
});
