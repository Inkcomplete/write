// The printed book of a novel, from this device's store (step 9, the making half of plan Task 7;
// preflight F6, F7, F11, F15, F38), and what this browser can print. The print view (T5) calls
// loadPrintBook once per book, builds the frame's document with printDocument (src/export/print.ts)
// whenever an option changes, and says what printCapabilities finds missing.
// It writes nothing to the store, asks for no sync and sends nothing anywhere: the only store
// methods it calls read. Pictures stay on the device as `blob:` URLs.
import { loadBookScenes, type BookScenes } from './bookScenes';
import { gatherPictures } from './exportPictures';
import { buildBook, type BookParts } from '../export/book';
import { browserLanguage } from './exportBook';
import type { PrintPicture } from '../export/print';
import { pictureExtOf } from '../project/paths';

export interface PrintBook {
  /** The book as loaded, with the scene-title choice it was loaded with. */
  book: BookParts;
  /** The same book with another scene-title choice: built from what was loaded, no store read. */
  rebuild(opts: { sceneTitles: boolean }): BookParts;
  /** By path (`images/<id>.<ext>`): the pictures the text uses that are on this device. */
  pictures: ReadonlyMap<string, PrintPicture>;
  /** Pictures left out (F11): listed in the book but not on this device yet, and not in the book at all. */
  away: number;
  notInBook: number;
  /** Reads the book's scenes again and says whether their text is no longer what was loaded. Writes nothing. */
  textChanged(): Promise<boolean>;
  /** Frees the pictures' `blob:` URLs; call when the view leaves or loads the book again. */
  release(): void;
}

/** The scenes' text, to tell one reading of the book from another. */
const textOf = (loaded: BookScenes): string => JSON.stringify(loaded.scenes.map((s) => [s.meta.id, s.meta.title, s.body]));

function bookOf(loaded: BookScenes, sceneTitles: boolean): BookParts {
  // The browser's language when the book has none (F15); buildBook keeps the book's own only when well-formed.
  return buildBook(loaded, { sceneTitles, fallbackLanguage: browserLanguage() });
}

/**
 * The whole book for print. Null when no scene has text to print ("There is nothing to print
 * yet."). A waiting edit is saved first (loadBookScenes). The cover is not printed: a print service
 * takes it as a separate file.
 */
export async function loadPrintBook(projectId: string, opts: { sceneTitles: boolean }): Promise<PrintBook | null> {
  const loaded = await loadBookScenes(projectId);
  const book = bookOf(loaded, opts.sceneTitles);
  const blocks = book.chapters.flatMap((c) => c.blocks);
  if (!blocks.some((b) => (b.kind === 'para' || b.kind === 'picture') && b.scene)) return null;

  const gathered = await gatherPictures(projectId, loaded.manifest, blocks, false);
  const pictures = new Map<string, PrintPicture>();
  for (const [path, p] of gathered.here) {
    const type = pictureExtOf(path) === 'png' ? 'image/png' : 'image/jpeg';
    pictures.set(path, { href: URL.createObjectURL(new Blob([p.bytes as Uint8Array<ArrayBuffer>], { type })), width: p.width, height: p.height });
  }
  return {
    book,
    rebuild: ({ sceneTitles }) => (sceneTitles === opts.sceneTitles ? book : bookOf(loaded, sceneTitles)),
    pictures,
    textChanged: async () => textOf(await loadBookScenes(projectId)) !== textOf(loaded),
    away: gathered.away,
    notInBook: gathered.notInBook,
    release: () => {
      for (const p of pictures.values()) URL.revokeObjectURL(p.href);
    },
  };
}

/** What this browser's print engine can do with the print stylesheet (preflight, the browser table). */
export interface PrintCapabilities {
  /** `@page { size }`: the PDF gets the book's size (Chrome, Edge, Firefox 95, Safari 18.2). */
  size: boolean;
  /** `@page :left` / `:right`: mirrored margins and alternating running heads (not Firefox). */
  leftRight: boolean;
  /** Margin boxes: page numbers and running heads (Chrome and Edge 131 or later only). */
  marginBoxes: boolean;
}

/** The rules a probe's sheet kept, or none when there is no sheet. */
function kept(doc: Document, css: string): CSSRule[] {
  const style = doc.createElement('style');
  style.textContent = css;
  (doc.head ?? doc.documentElement).append(style);
  try {
    return style.sheet ? [...style.sheet.cssRules] : [];
  } finally {
    style.remove();
  }
}

/**
 * Asks this document's CSS parser what it keeps of three probes (F6) — never the user-agent
 * string. `CSS.supports` cannot test an at-rule, so each probe is a style element, read back and
 * taken away again:
 * - `@page { size: 5in 8in }`: the page rule keeps its `size` declaration;
 * - `@page :left { margin-left: 1in }`: the rule is kept, so `:left` is a page selector it knows;
 * - `@page { @bottom-center { content: "x" } }`: the page rule holds a margin rule.
 */
export function printCapabilities(doc: Document): PrintCapabilities {
  const [sized] = kept(doc, '@page { size: 5in 8in }') as (CSSRule & { style?: CSSStyleDeclaration })[];
  const sides = kept(doc, '@page :left { margin-left: 1in }');
  const [boxed] = kept(doc, '@page { @bottom-center { content: "x" } }') as (CSSRule & { cssRules?: CSSRuleList })[];
  return {
    size: (sized?.style?.getPropertyValue('size') ?? '') !== '',
    leftRight: sides.length > 0,
    marginBoxes: (boxed?.cssRules?.length ?? 0) > 0,
  };
}
