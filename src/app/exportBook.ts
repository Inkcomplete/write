// The e-book of a novel, made from this device's store (step 9, the making half of plan Task 5;
// preflight F5, F11, F15, F21, F34, F38): the scenes (loadBookScenes saves a waiting edit first),
// the book's details and the pictures the text uses, built into EPUB bytes. The export dialog (T5)
// calls makeEpub and hands the file to the browser after asking about pictures left out.
// It writes nothing to the store, asks for no sync and sends nothing anywhere: the only store
// methods it calls read.
import { getStore } from './store';
import { loadBookScenes } from './bookScenes';
import { gatherPictures } from './exportPictures';
import { buildBook } from '../export/book';
import { bookIdentifier, buildEpub } from '../export/epub';
import { exportFileName } from '../export/fileName';
import { chapterChoices } from '../export/manuscript';
import { isDecoration } from '../export/xhtml';
import { detailsOf, languageTag } from '../project/details';
import { countWords } from '../project/wordCount';

export const EPUB_TYPE = 'application/epub+zip';

export interface EpubChoices {
  /** 'book', or the id of a top-level folder (one part as a small book, F34). */
  what: string;
  sceneTitles: boolean;
  /** `Include the cover`: as the first page and the cover image, when the book has one here. */
  cover: boolean;
}

export interface MadeEpub {
  bytes: Uint8Array;
  /** `<title>.epub`, or `<title> - <part>.epub`. */
  name: string;
  type: typeof EPUB_TYPE;
  /** The words of the scenes that went in, counted as for Word. */
  words: number;
  /** Pictures left out: listed in the book but not on this device yet, and not in the book at all. */
  away: number;
  notInBook: number;
  /** The language written into the e-book, and whether it is the book's own (else the browser's, F15). */
  language: string;
  languageChosen: boolean;
}

/** The browser's language as a well-formed code, or `en`: what an export says when the book has none chosen (F15). */
export function browserLanguage(): string {
  return languageTag(navigator.language) ?? 'en';
}

/** dcterms:modified from the book row's `updated` (F21): whole seconds, UTC. */
function modifiedOf(updated: string | undefined): string {
  const t = updated === undefined ? NaN : Date.parse(updated);
  return `${new Date(Number.isNaN(t) ? 0 : t).toISOString().slice(0, 19)}Z`;
}

/** Builds the e-book. Null when there is no text to export; throws for a part not in the book. */
export async function makeEpub(projectId: string, choices: EpubChoices): Promise<MadeEpub | null> {
  const loaded = await loadBookScenes(projectId);
  // Let the page paint the busy line before the (synchronous) build of a long book.
  await new Promise((resolve) => setTimeout(resolve, 0));
  let chapter: { id: string; title: string } | null = null;
  if (choices.what !== 'book') {
    chapter = chapterChoices(loaded).find((c) => c.id === choices.what) ?? null;
    if (!chapter) throw new Error('That folder is not in the book.');
  }
  // buildBook keeps the book's language only when well-formed (en-12 gives way to the browser's).
  const book = buildBook(loaded, { sceneTitles: choices.sceneTitles, fallbackLanguage: browserLanguage(), ...(chapter ? { chapterId: chapter.id } : {}) });

  const blocks = book.chapters.flatMap((c) => c.blocks);
  const printed = new Set(blocks.flatMap((b) => ((b.kind === 'para' || b.kind === 'picture') && b.scene ? [b.scene] : [])));
  if (printed.size === 0) return null;
  const words = loaded.scenes.reduce((n, s) => (printed.has(s.meta.id) ? n + countWords(s.body) : n), 0);

  const pictures = await gatherPictures(projectId, loaded.manifest, blocks, choices.cover);
  const identifier = await bookIdentifier(loaded.manifest.id, chapter?.id ?? null);
  const row = (await getStore().listProjects()).find((p) => p.id === projectId);
  const bytes = buildEpub(book, detailsOf(loaded.manifest), pictures.here, {
    identifier,
    modified: modifiedOf(row?.updated),
    ...(pictures.cover ? { cover: pictures.cover } : {}),
  });
  return {
    bytes,
    name: exportFileName(loaded.manifest.title, 'epub', chapter?.title),
    type: EPUB_TYPE,
    words,
    away: pictures.away,
    notInBook: pictures.notInBook,
    language: book.language,
    languageChosen: book.languageChosen,
  };
}

/**
 * How many picture lines in what an e-book of `what` would hold are marked as decoration only (an
 * empty description, F13), for the dialog's checklist. Reads only; 0 for a part not in the book.
 */
export async function decorativePictures(projectId: string, what: string): Promise<number> {
  const loaded = await loadBookScenes(projectId);
  if (what !== 'book' && !chapterChoices(loaded).some((c) => c.id === what)) return 0;
  const book = buildBook(loaded, { sceneTitles: false, fallbackLanguage: 'en', ...(what !== 'book' ? { chapterId: what } : {}) });
  return book.chapters.reduce((n, c) => n + c.blocks.filter((b) => b.kind === 'picture' && isDecoration(b)).length, 0);
}
