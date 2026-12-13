// The printed book (step 9, plan Task 6 and the making half of Task 7; preflight F6, F7, F8, F12,
// F27, F28, F37): the stylesheet for paged media and the whole document the print view shows in
// its frame and prints with the browser's own print dialog ("Save as PDF"). The browser typesets:
// it embeds the face, justifies, hyphenates in the book's language and keeps widows and orphans.
//
// What a browser does with this sheet (preflight, the browser table): Chrome and Edge 131 or later
// do all of it; Firefox has no margin boxes (no page numbers, no running heads), no left and right
// pages and no widow control; Safari has no margin boxes and sets the page size only from 18.2.
// What is not understood is ignored, so the same sheet serves every browser; the print view says
// what this browser leaves out (printCapabilities in src/app/printBook.ts), and `mirrored` is off
// where left and right pages cannot differ, so no page gets its narrow margin in the gutter.
//
// Rules of the sheet:
// - `size` is two lengths, never a keyword; margins of plan D2 (top and bottom 0.75 in, outside
//   0.6 in, inside 0.8 in), or 0.7 in each side when not mirrored;
// - the page number bottom centre, counted from the first sheet, never reset (F37); running heads
//   top centre, the author on left pages and the title on right pages (the title on both with no
//   author); front pages are the named page `front` with both boxes empty (F27); a chapter's first
//   page and a blank page before a right-hand chapter carry both, as no browser can leave them out;
// - the chosen face is declared here, all eight files, with `font-display: block` and absolute URLs
//   under the app's base (F7): the frame has no app stylesheet, and a string built at run time is
//   not rewritten by the build;
// - black on white with a light colour scheme, whatever the app's theme; nothing targets the app;
// - text passes into CSS strings through cssString only.
//
// No clock and no random value: the same book and options give the same document.
import { contentsOf, type BookParts } from './book';
import { xmlEscape } from './docx';
import { renderChapter, renderContents, renderPage, type RenderContext } from './xhtml';
import { picturePath } from '../project/paths';

export type TrimId = '5x8' | '5.25x8' | '5.5x8.5' | '6x9' | 'a5' | 'b-format';
export type PrintTypeface = 'literata' | 'source-serif-4' | 'eb-garamond';
export type PrintSize = 10 | 10.5 | 11 | 11.5 | 12;

export interface Trim {
  /** As the print view lists it (preflight section F). */
  label: string;
  /** CSS lengths for `@page { size }`. */
  width: string;
  height: string;
  /** In PDF points (1/72 in): what a saved PDF's MediaBox says. */
  widthPt: number;
  heightPt: number;
}

const IN = 72;
const MM = 72 / 25.4;
const inches = (label: string, w: number, h: number): Trim => ({ label, width: `${w}in`, height: `${h}in`, widthPt: w * IN, heightPt: h * IN });
const mm = (label: string, w: number, h: number): Trim => ({ label, width: `${w}mm`, height: `${h}mm`, widthPt: w * MM, heightPt: h * MM });

/** The book sizes of plan D2, in the order the print view lists them. */
export const TRIMS: Readonly<Record<TrimId, Trim>> = {
  '5x8': inches('5 × 8 in (127 × 203 mm)', 5, 8),
  '5.25x8': inches('5.25 × 8 in (133 × 203 mm)', 5.25, 8),
  '5.5x8.5': inches('5.5 × 8.5 in (140 × 216 mm)', 5.5, 8.5),
  '6x9': inches('6 × 9 in (152 × 229 mm)', 6, 9),
  a5: mm('A5 (148 × 210 mm)', 148, 210),
  'b-format': mm('B-format (129 × 198 mm)', 129, 198),
};

export const PRINT_SIZES: readonly PrintSize[] = [10, 10.5, 11, 11.5, 12];

// The ranges of the bundled files (fonts.css, from @fontsource): Latin, and Latin Extended (Source
// Serif 4's reaches four currency signs further). A test checks them against fonts.css.
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const LATIN_EXT_TO_20C4 = LATIN_EXT.replace('U+20AD-20C0', 'U+20AD-20C4');

export interface PrintFace {
  /** As the print view lists it. */
  label: string;
  /** The family name in fonts.css (and in the PDF's font names). */
  family: string;
  /** The folder under the app's fonts/. */
  folder: string;
  latin: string;
  latinExt: string;
}

/** The faces a book can be printed in: the three bundled serifs (plan D3, F28). Not a device face. */
export const PRINT_FACES: Readonly<Record<PrintTypeface, PrintFace>> = {
  literata: { label: 'Literata', family: 'Literata', folder: 'literata', latin: LATIN, latinExt: LATIN_EXT },
  'source-serif-4': { label: 'Source Serif 4', family: 'Source Serif 4', folder: 'source-serif-4', latin: LATIN, latinExt: LATIN_EXT_TO_20C4 },
  'eb-garamond': { label: 'EB Garamond', family: 'EB Garamond', folder: 'eb-garamond', latin: LATIN, latinExt: LATIN_EXT },
};

export interface FaceFile {
  file: string;
  style: 'normal' | 'italic';
  weight: 400 | 700;
  range: string;
}

/** The eight files of a face (regular, italic, bold, bold italic; Latin and Latin Extended), in fonts.css's order. */
export function faceFiles(face: PrintTypeface): FaceFile[] {
  const f = PRINT_FACES[face];
  const out: FaceFile[] = [];
  for (const weight of [400, 700] as const)
    for (const style of ['normal', 'italic'] as const)
      for (const [subset, range] of [['latin', f.latin], ['latin-ext', f.latinExt]] as const)
        out.push({ file: `${f.folder}-${subset}-${weight}-${style}.woff2`, style, weight, range });
  return out;
}

/** The choices of the print view, remembered per book on the device (F25). */
export interface PrintOptions {
  trim: TrimId;
  typeface: PrintTypeface;
  sizePt: PrintSize;
  rightHandChapters: boolean;
  runningHeads: boolean;
  plainBreaks: boolean;
  /** `Table of contents`: after the front pages, without page numbers (plan D4). */
  contents: boolean;
  /** `Include scene titles`: a choice of the book model (loadPrintBook), as in Word. */
  sceneTitles: boolean;
}

export const DEFAULT_PRINT_OPTIONS: Readonly<PrintOptions> = {
  trim: '5.5x8.5',
  typeface: 'literata',
  sizePt: 11,
  rightHandChapters: false,
  runningHeads: true,
  plainBreaks: false,
  contents: false,
  sceneTitles: false,
};

export interface PrintCssOptions extends Pick<PrintOptions, 'trim' | 'typeface' | 'sizePt' | 'rightHandChapters' | 'runningHeads' | 'plainBreaks'> {
  /** Left and right pages are known to this browser: mirror the margins (printCapabilities().leftRight). */
  mirrored: boolean;
  title: string;
  author?: string;
  /** The absolute URL of the app's fonts/ folder: `new URL(import.meta.env.BASE_URL + 'fonts/', location.href).href`. */
  fontBase: string;
}

/**
 * Text as a CSS string: quoted, `\` and `"` escaped, line ends as `\a `, `<` as `\3c ` (the sheet
 * sits in a `<style>` element, which `</style>` would end), control characters by their code (NUL
 * as U+FFFD, as CSS reads it).
 */
export function cssString(text: string): string {
  const out = text
    .replace(/\r\n?/g, '\n')
    .replace(/[\\"<\u0000-\u001f\u007f]/g, (c) => {
      if (c === '\\' || c === '"') return `\\${c}`;
      if (c === '\n') return '\\a ';
      if (c === '\u0000') return '\\fffd ';
      return `\\${c.codePointAt(0)!.toString(16)} `;
    });
  return `"${out}"`;
}

/** Inches to a CSS length, two decimals at most. */
const len = (n: number) => `${Math.round(n * 100) / 100}in`;
const toInches = (cssLength: string) => (cssLength.endsWith('mm') ? parseFloat(cssLength) / 25.4 : parseFloat(cssLength));

const TOP = 0.75;
const BOTTOM = 0.75;
const OUTSIDE = 0.6;
const INSIDE = 0.8;
const SIDE = (OUTSIDE + INSIDE) / 2;

/** The stylesheet of the printed book. */
export function printCss(opts: PrintCssOptions): string {
  const trim = TRIMS[opts.trim];
  const face = PRINT_FACES[opts.typeface];
  const family = `'${face.family}', serif`;
  const block = toInches(trim.height) - TOP - BOTTOM;
  const third = len(block / 3);
  const base = opts.fontBase.endsWith('/') ? opts.fontBase : `${opts.fontBase}/`;
  const author = opts.author?.trim() ? opts.author : opts.title;
  const box = (content: string) => `content: ${content}; font-family: ${family}; font-size: ${opts.sizePt - 2}pt; font-style: italic; color: #000;`;
  const head = (text: string) => (opts.runningHeads ? `\n  @top-center { ${box(cssString(text))} }` : '');
  const sides = (left: number, right: number) => (opts.mirrored ? `\n  margin-left: ${len(left)};\n  margin-right: ${len(right)};` : '');

  const fonts = faceFiles(opts.typeface)
    .map(
      (f) =>
        `@font-face {\n  font-family: '${face.family}';\n  font-style: ${f.style};\n  font-weight: ${f.weight};\n  font-display: block;\n` +
        `  src: url(${cssString(`${base}${face.folder}/${f.file}`)}) format('woff2');\n  unicode-range: ${f.range};\n}\n`,
    )
    .join('');

  const breaks = opts.plainBreaks
    ? 'hr.scene-break {\n  border: 0;\n  margin: 0;\n  height: 1.35em;\n}\n'
    : 'hr.scene-break {\n  border: 0;\n  margin: 0.675em 0;\n  height: auto;\n  overflow: visible;\n  text-align: center;\n  break-after: avoid;\n}\n' +
      'hr.scene-break::after {\n  content: "* * *";\n  display: block;\n}\n';

  return (
    `/* Inkcomplete printed book: ${trim.label}, ${face.label} ${opts.sizePt} pt. */\n` +
    fonts +
    `@page {\n  size: ${trim.width} ${trim.height};\n  margin: ${len(TOP)} ${len(SIDE)};\n  @bottom-center { ${box('counter(page)')} }\n}\n` +
    `@page :left {${sides(OUTSIDE, INSIDE)}${head(author)}\n}\n` +
    `@page :right {${sides(INSIDE, OUTSIDE)}${head(opts.title)}\n}\n` +
    `@page front {${opts.runningHeads ? '\n  @top-center { content: none; }' : ''}\n  @bottom-center { content: none; }\n}\n` +
    `:root {\n  color-scheme: light;\n}\n` +
    `html {\n  color: #000;\n  background: #fff;\n}\n` +
    `body {\n  margin: 0;\n  color: #000;\n  background: #fff;\n  font-family: ${family};\n  font-size: ${opts.sizePt}pt;\n  line-height: 1.35;\n  font-kerning: normal;\n}\n` +
    `p {\n  margin: 0;\n  text-indent: 1.2em;\n  text-align: justify;\n  -webkit-hyphens: auto;\n  hyphens: auto;\n  orphans: 2;\n  widows: 2;\n  white-space: pre-wrap;\n}\n` +
    `p.first {\n  text-indent: 0;\n}\n` +
    `section ol, section ul {\n  margin: 0.5em 0;\n  padding-left: 2em;\n}\n` +
    `li ol, li ul {\n  margin: 0;\n  padding-left: 1.5em;\n}\n` +
    `li {\n  white-space: pre-wrap;\n}\n` +
    `ol + p, ul + p {\n  text-indent: 0;\n}\n` +
    `h1, h2, h3, h4, h5, h6 {\n  break-after: avoid;\n  break-inside: avoid;\n  font-weight: normal;\n  text-align: center;\n  -webkit-hyphens: manual;\n  hyphens: manual;\n  line-height: 1.2;\n  margin: 1.5em 0 1em;\n}\n` +
    `h1 {\n  font-size: 1.6em;\n  margin: 0 0 1.5em;\n}\n` +
    `h2 {\n  font-size: 1.2em;\n}\n` +
    `h3, h4, h5, h6 {\n  font-size: 1em;\n  font-style: italic;\n}\n` +
    breaks +
    `figure {\n  margin: 1em 0;\n  break-inside: avoid;\n  text-align: center;\n}\n` +
    `img {\n  display: block;\n  margin: 0 auto;\n  max-width: 100%;\n  max-height: ${len(block * 0.85)};\n  width: auto;\n  height: auto;\n}\n` +
    `figcaption {\n  margin-top: 0.4em;\n  font-size: 0.9em;\n  font-style: italic;\n  white-space: pre-wrap;\n}\n` +
    `a {\n  color: inherit;\n  text-decoration: none;\n}\n` +
    `section.titlepage, section.copyright, section.dedication, nav.contents {\n  page: front;\n  break-after: page;\n}\n` +
    `section.titlepage {\n  box-sizing: border-box;\n  min-height: ${len(block - 0.1)};\n  display: flex;\n  flex-direction: column;\n  padding-top: ${third};\n  text-align: center;\n}\n` +
    `section.titlepage p, section.dedication p, section.copyright p {\n  text-indent: 0;\n  text-align: inherit;\n}\n` +
    `section.titlepage .title {\n  font-size: 2em;\n  margin: 0 0 0.5em;\n}\n` +
    `section.titlepage .subtitle {\n  font-size: 1.2em;\n  font-style: italic;\n}\n` +
    `section.titlepage .author {\n  margin-top: 2em;\n  font-size: 1.2em;\n}\n` +
    `section.titlepage .publisher {\n  margin-top: auto;\n}\n` +
    `section.copyright {\n  box-sizing: border-box;\n  min-height: ${len(block - 0.1)};\n  display: flex;\n  flex-direction: column;\n  justify-content: flex-end;\n  text-align: left;\n  font-size: 0.85em;\n}\n` +
    `section.copyright p + p {\n  margin-top: 1em;\n}\n` +
    `section.dedication {\n  padding-top: ${third};\n  text-align: center;\n  font-style: italic;\n}\n` +
    `nav.contents ol {\n  list-style: none;\n  margin: 0;\n  padding: 0;\n}\n` +
    `nav.contents ol ol {\n  padding-left: 1.2em;\n}\n` +
    `nav.contents li {\n  margin: 0.3em 0;\n}\n` +
    `section.chapter, section.part {\n  break-before: ${opts.rightHandChapters ? 'right' : 'page'};\n  padding-top: ${third};\n}\n` +
    `section.part > h1 {\n  font-size: 2em;\n}\n` +
    `section.about {\n  break-before: page;\n  padding-top: ${third};\n}\n` +
    // On screen there are no pages (F8): one white sheet of the book's width with its side margins,
    // on a grey ground, in the chosen face and size; each page or chapter after a gap.
    `@media screen {\n` +
    `  html {\n    background: #6b6b6b;\n  }\n` +
    `  body {\n    box-sizing: border-box;\n    width: ${trim.width};\n    margin: 24px auto;\n    padding: ${len(TOP)} ${len(SIDE)};\n    background: #fff;\n  }\n` +
    `  body > * + * {\n    margin-top: ${len(TOP)};\n  }\n` +
    `}\n`
  );
}

/**
 * The faces the printed document needs, as `FontFaceSet.load` takes them (T4 review I1): regular,
 * italic, bold and bold italic of the face for `text` (the printed text, printedText), and the
 * margin boxes' italic, two points smaller, for the running heads and the page numbers. Margin
 * boxes are laid out only when printing, so their file is never fetched by the preview: the print
 * view loads every one of these on the frame's document before it prints. Each text holds the
 * digits, which every face's Latin file has, so a face that is there is always found.
 */
export function printFontLoads(opts: Pick<PrintCssOptions, 'typeface' | 'sizePt' | 'title' | 'author'>, text: string): { font: string; text: string }[] {
  const family = `"${PRINT_FACES[opts.typeface].family}"`;
  const author = opts.author?.trim() ? opts.author : opts.title;
  const body = `${text}\n0123456789`;
  return [
    { font: `normal 400 ${opts.sizePt}pt ${family}`, text: body },
    { font: `italic 400 ${opts.sizePt}pt ${family}`, text: body },
    { font: `normal 700 ${opts.sizePt}pt ${family}`, text: body },
    { font: `italic 700 ${opts.sizePt}pt ${family}`, text: body },
    { font: `italic 400 ${opts.sizePt - 2}pt ${family}`, text: `${opts.title}\n${author}\n0123456789` },
  ];
}

/** A picture of the book for print: its `blob:` URL and its size in pixels. */
export interface PrintPicture {
  href: string;
  width?: number;
  height?: number;
}

export interface PrintDocumentOptions extends Omit<PrintOptions, 'sceneTitles'>, Pick<PrintCssOptions, 'mirrored' | 'fontBase'> {
  /** By path (`images/<id>.<ext>`); a picture not here is left out whole. */
  pictures: ReadonlyMap<string, PrintPicture>;
}

/** The author on the title page (from Book details), for the running heads. */
const authorOf = (book: BookParts) => book.front.find((p) => p.role === 'title')?.author;

/**
 * The frame's whole document, in pieces: the head with the stylesheet, each front page, the
 * contents (with the option), each chapter, each back page, the end. The print view can build a
 * long book a piece at a time and yield between pieces; joined, they are printDocument.
 */
export function* printDocumentPieces(book: BookParts, opts: PrintDocumentOptions): Generator<string, void, undefined> {
  const author = authorOf(book);
  const css = printCss({ ...opts, title: book.title, ...(author !== undefined ? { author } : {}) });
  const lang = xmlEscape(book.language);
  yield (
    `<!DOCTYPE html>\n<html lang="${lang}">\n<head>\n<meta charset="utf-8">\n<meta name="color-scheme" content="light">\n` +
    `<title>${xmlEscape(book.title)}</title>\n<style>${css}</style>\n</head>\n<body>\n`
  );
  const pages = { headingBase: 1, epubTypes: false } as const;
  const ctx: RenderContext = {
    ...pages,
    picture: (id, ext) => opts.pictures.get(picturePath(id, ext)) ?? null,
  };
  for (const page of book.front) yield renderPage(page, pages);
  // No links: in a srcdoc frame `#id` resolves against the app's address and would load the app into the frame (T4 review I2).
  if (opts.contents) yield renderContents(book.contentsHeading, contentsOf(book), pages);
  for (const chapter of book.chapters) yield renderChapter(chapter, ctx);
  for (const page of book.back) yield renderPage(page, pages);
  yield '</body>\n</html>\n';
}

/** The frame's whole document (for `srcdoc`): the book's pages and chapters with printCss inline, and nothing of the app. */
export function printDocument(book: BookParts, opts: PrintDocumentOptions): string {
  return [...printDocumentPieces(book, opts)].join('');
}

/** Every text the document prints (for missingFromFace): pages, contents with the option, titles, paragraphs, captions of pictures that are here. */
export function printedText(book: BookParts, opts: Pick<PrintDocumentOptions, 'contents' | 'pictures'>): string {
  const out: string[] = [];
  for (const page of [...book.front, ...book.back]) {
    switch (page.role) {
      case 'title':
        out.push(page.title, page.subtitle ?? '', page.author ?? '', page.publisher ?? '');
        break;
      case 'copyright':
        out.push(page.notice ?? '', page.isbn ?? '');
        break;
      case 'dedication':
        out.push(page.text);
        break;
      case 'about':
        out.push(page.heading, ...page.paragraphs);
        break;
    }
  }
  if (opts.contents) {
    out.push(book.contentsHeading);
    const labels = (entries: ReturnType<typeof contentsOf>): void => entries.forEach((e) => (out.push(e.label), labels(e.children)));
    labels(contentsOf(book));
  }
  for (const chapter of book.chapters) {
    out.push(chapter.title ?? '');
    for (const b of chapter.blocks) {
      if (b.kind === 'para') out.push(b.runs.map((r) => r.text).join(''));
      else if (b.kind === 'heading' || b.kind === 'sceneTitle') out.push(b.text);
      else if (b.kind === 'picture' && b.caption && opts.pictures.has(picturePath(b.id, b.ext))) out.push(b.caption);
    }
  }
  return out.join('\n');
}

/** `U+0000-00FF,U+0131,…` as inclusive code point intervals. */
function intervals(range: string): [number, number][] {
  return range.split(',').map((part) => {
    const [lo, hi] = part.trim().replace(/^U\+/i, '').split('-');
    return [parseInt(lo!, 16), parseInt(hi ?? lo!, 16)];
  });
}

const FACE_RANGES = new Map<PrintTypeface, [number, number][]>();
function rangesOf(face: PrintTypeface): [number, number][] {
  let r = FACE_RANGES.get(face);
  if (!r) FACE_RANGES.set(face, (r = [...intervals(PRINT_FACES[face].latin), ...intervals(PRINT_FACES[face].latinExt)]));
  return r;
}

/**
 * The characters of `text` the face's files do not hold (F12), each once, in the order they first
 * appear, with how many times each occurs. Spaces, line ends, control characters and invisible
 * marks are not counted (they print nothing); the text is read in its composed form. These print in one of the device's own typefaces (owner default G10).
 */
export function missingFromFace(text: string, face: PrintTypeface): { char: string; count: number }[] {
  const ranges = rangesOf(face);
  const counts = new Map<string, number>();
  // A letter typed with a separate accent (e + ́, as macOS pastes it) prints as the one letter the
  // face has: count it as that. Marks that print nothing of their own (a variation selector, a
  // joiner, a soft hyphen) are not letters to look for (T4 review m1).
  for (const char of text.normalize('NFC')) {
    if (/[\s\p{Cc}\p{Default_Ignorable_Code_Point}]/u.test(char)) continue;
    const cp = char.codePointAt(0)!;
    if (ranges.some(([lo, hi]) => cp >= lo && cp <= hi)) continue;
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  return [...counts].map(([char, count]) => ({ char, count }));
}
