// A novel as an EPUB 3 e-book (step 9, plan Task 4; preflight F5, F10, F13, F19–F22, F36, sections
// H and I). Built from the one book model (book.ts) with the one renderer (xhtml.ts), so the
// e-book's chapters, front and back pages are those of the printed book (constraint 9), and zipped
// with fflate, which the app already uses: no new dependency.
//
// The file (section H): `mimetype` first, stored, exactly `application/epub+zip`; then
// META-INF/container.xml, OEBPS/content.opf, nav.xhtml (the contents page, in the spine after the
// front pages, with a hidden landmarks list), toc.ncx (for old readers), style.css, cover.xhtml
// (when a cover goes in), front-*.xhtml, ch-*.xhtml, back-*.xhtml, and the pictures as
// images/<id>.<ext>: only those the text uses and the cover, stored, not compressed again. Every
// other part is deflated. No font file goes in; the stylesheet sets no typeface, size or colour.
//
// Same input, same bytes, in every time zone (constraint 3): zip times are zipTime() (F10), the
// only date is dcterms:modified, given by the caller (F21), and the identifier is given too
// (bookIdentifier, F5). No clock and no random value here.
import { strToU8, zipSync } from 'fflate';
import { contentsOf, type BookPage, type BookParts, type ContentsEntry } from './book';
import { xmlEscape, zipTime } from './docx';
import { renderChapter, renderContents, renderPage, wrapDocument } from './xhtml';
import { isbnDigits, type BookDetails } from '../project/details';
import { pictureExtOf, picturePath } from '../project/paths';

/** A picture's bytes as stored (JPEG or PNG) and its size in pixels when known. */
export interface EpubPicture {
  bytes: Uint8Array;
  width?: number;
  height?: number;
}

/** The cover: its path in the book (`images/<id>.<ext>`), bytes and description (gatherPictures' cover). */
export interface EpubCover extends EpubPicture {
  path: string;
  description: string;
}

export interface EpubMeta {
  /** `urn:uuid:…` from bookIdentifier. */
  identifier: string;
  /** dcterms:modified, `CCYY-MM-DDThh:mm:ssZ` (the book row's `updated`, F21). */
  modified: string;
  /** The cover, as its own first page and the cover image (F20); absent when not asked for or not here. */
  cover?: EpubCover;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const MEDIA_TYPE = { jpg: 'image/jpeg', png: 'image/png' } as const;
const SUMMARY = 'This book has a table of contents, a heading for every titled chapter and a logical reading order.';

/**
 * The e-book's stylesheet. No typeface, font size or colour, so the reader's own settings and night
 * mode rule (plan Task 4 Step 2); every space the writer typed is kept (F17).
 */
export const EPUB_CSS = `/* Inkcomplete e-book. No typeface, size or colour: the reader chooses them. */
p { margin: 0; text-indent: 1.5em; white-space: pre-wrap; orphans: 2; widows: 2; }
p.first { text-indent: 0; }
h1, h2, h3, h4, h5, h6 { text-align: center; page-break-after: avoid; break-after: avoid; }
h1 { margin: 2em 0 1.5em; }
section.chapter, section.part { page-break-before: always; break-before: page; }
section.part > h1 { margin-top: 6em; }
hr.scene-break { border: none; margin: 1em 0; height: auto; text-align: center; overflow: visible; }
hr.scene-break::after { content: "* * *"; }
figure { margin: 1em 0; text-align: center; page-break-inside: avoid; break-inside: avoid; }
img { max-width: 100%; height: auto; }
figcaption { margin-top: 0.5em; font-style: italic; }
.cover { margin: 0; padding: 0; text-align: center; }
.titlepage { text-align: center; }
.titlepage .title { margin-top: 4em; }
.titlepage p { text-indent: 0; margin-top: 1em; }
.titlepage .publisher { margin-top: 4em; }
.copyright p { text-indent: 0; margin-bottom: 1em; }
.dedication { margin-top: 4em; text-align: center; font-style: italic; }
.dedication p { text-indent: 0; }
nav#toc ol { list-style-type: none; padding-left: 0; }
nav#toc ol ol { padding-left: 1.5em; }
`;

/**
 * The e-book's identifier (F5): SHA-256 of `inkcomplete:<bookId>` (`inkcomplete:<bookId>:<chapterId>`
 * for one part, F34), its first 16 bytes as a version 8 UUID URN. The same book always gets the
 * same identifier; a book imported from a zip has a new id and so a new identifier.
 */
export async function bookIdentifier(bookId: string, chapterId: string | null): Promise<string> {
  const text = chapterId === null ? `inkcomplete:${bookId}` : `inkcomplete:${bookId}:${chapterId}`;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', strToU8(text))).subarray(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const hex = [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** `urn:isbn:<digits>` for a valid ISBN (F36); a 13-digit one must start 978 or 979. Undefined otherwise. */
export function isbnIdentifier(isbn: string | undefined): string | undefined {
  const digits = isbn === undefined ? undefined : isbnDigits(isbn);
  if (digits === undefined || (digits.length === 13 && !/^97[89]/.test(digits))) return undefined;
  return `urn:isbn:${digits}`;
}

/**
 * A language tag in its canonical case (`en-GB`, `zh-Hant-TW`) when it is well-formed by BCP 47's
 * grammar (language, extended language, script, region, variants, extensions, private use), else
 * null. What goes into dc:language and xml:lang must be well-formed (EPUBCheck).
 */
export function languageTag(text: string): string | null {
  const tags = text.split('-');
  const out: string[] = [];
  let i = 0;
  const alpha = (s: string | undefined, min: number, max: number) => s !== undefined && s.length >= min && s.length <= max && /^[A-Za-z]+$/.test(s);
  const alnum = (s: string | undefined, min: number, max: number) => s !== undefined && s.length >= min && s.length <= max && /^[A-Za-z0-9]+$/.test(s);
  if (alpha(tags[0], 2, 3)) {
    out.push(tags[i++]!.toLowerCase());
    for (let n = 0; n < 3 && alpha(tags[i], 3, 3); n++) out.push(tags[i++]!.toLowerCase());
  } else if (alpha(tags[0], 4, 8)) out.push(tags[i++]!.toLowerCase());
  else return null;
  if (alpha(tags[i], 4, 4)) {
    const s = tags[i++]!;
    out.push(s[0]!.toUpperCase() + s.slice(1).toLowerCase());
  }
  if (alpha(tags[i], 2, 2) || (tags[i] !== undefined && /^\d{3}$/.test(tags[i]!))) out.push(tags[i++]!.toUpperCase());
  const variants = new Set<string>();
  while (alnum(tags[i], 5, 8) || (tags[i] !== undefined && /^\d[A-Za-z0-9]{3}$/.test(tags[i]!))) {
    const v = tags[i++]!.toLowerCase();
    if (variants.has(v)) return null;
    variants.add(v);
    out.push(v);
  }
  const singletons = new Set<string>();
  while (tags[i] !== undefined && /^[0-9A-WY-Za-wy-z]$/.test(tags[i]!)) {
    const s = tags[i++]!.toLowerCase();
    if (singletons.has(s) || !alnum(tags[i], 2, 8)) return null;
    singletons.add(s);
    out.push(s);
    while (alnum(tags[i], 2, 8)) out.push(tags[i++]!.toLowerCase());
  }
  if (tags[i] !== undefined && /^[xX]$/.test(tags[i]!)) {
    out.push(tags[i++]!.toLowerCase());
    if (!alnum(tags[i], 1, 8)) return null;
    while (alnum(tags[i], 1, 8)) out.push(tags[i++]!.toLowerCase());
  }
  return i === tags.length ? out.join('-') : null;
}

/** A picture's manifest id from its path: `img-<id>` (ids are an app's twelve letters and digits). */
function pictureItemId(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return `img-${name.slice(0, name.lastIndexOf('.'))}`;
}

/** Width and height when both are positive whole numbers of pixels. */
function size(p: EpubPicture): { width?: number; height?: number } {
  const ok = (n: number | undefined) => n !== undefined && Number.isFinite(n) && n >= 1;
  return ok(p.width) && ok(p.height) ? { width: Math.round(p.width!), height: Math.round(p.height!) } : {};
}

const LANDMARK: Record<BookPage['role'], { type: string; name: string } | null> = {
  title: { type: 'titlepage', name: 'Title page' },
  copyright: { type: 'copyright-page', name: 'Copyright' },
  dedication: { type: 'dedication', name: 'Dedication' },
  about: null,
};

function ncx(book: BookParts, identifier: string, entries: readonly ContentsEntry[]): string {
  let order = 0;
  const points = (items: readonly ContentsEntry[]): string =>
    items
      .map((e) => {
        order++;
        return `<navPoint id="np-${order}" playOrder="${order}"><navLabel><text>${xmlEscape(e.label)}</text></navLabel><content src="${xmlEscape(e.id)}.xhtml"/>${e.children.length ? `\n${points(e.children)}` : ''}</navPoint>\n`;
      })
      .join('');
  const depth = entries.some((e) => e.children.length) ? 2 : 1;
  return (
    `${XML_HEAD}<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${xmlEscape(book.language)}">\n` +
    `<head>\n<meta name="dtb:uid" content="${xmlEscape(identifier)}"/>\n<meta name="dtb:depth" content="${depth}"/>\n` +
    `<meta name="dtb:totalPageCount" content="0"/>\n<meta name="dtb:maxPageNumber" content="0"/>\n</head>\n` +
    `<docTitle><text>${xmlEscape(book.title)}</text></docTitle>\n<navMap>\n${points(entries)}</navMap>\n</ncx>\n`
  );
}

/**
 * The e-book's bytes. `book` comes from buildBook; `details` from detailsOf (for the package's
 * metadata); `pictures` are the bytes on this device by path (`images/<id>.<ext>`): a picture the
 * text uses whose bytes are not here is left out whole. Throws when the book has no chapter.
 */
export function buildEpub(book: BookParts, details: BookDetails, pictures: ReadonlyMap<string, EpubPicture>, meta: EpubMeta): Uint8Array {
  if (book.chapters.length === 0) throw new Error('An e-book needs at least one chapter.');
  const lang = languageTag(book.language) ?? 'en';
  const esc = xmlEscape;
  const doc = (title: string, body: string) => wrapDocument(title, lang, body, { cssHref: 'style.css', epubTypes: true });

  // The pictures that go in: the cover first, then those the text uses whose bytes are here.
  const images = new Map<string, EpubPicture>();
  if (meta.cover) images.set(meta.cover.path, meta.cover);
  const textPictures: { described: boolean }[] = [];
  for (const c of book.chapters) {
    for (const b of c.blocks) {
      if (b.kind !== 'picture') continue;
      const path = picturePath(b.id, b.ext);
      const bytes = pictures.get(path);
      if (!bytes) continue;
      textPictures.push({ described: b.description.trim() !== '' });
      if (!images.has(path)) images.set(path, bytes);
    }
  }
  const picture = (id: string, ext: 'jpg' | 'png') => {
    const path = picturePath(id, ext);
    const p = pictures.get(path);
    return p ? { href: path, ...size(p) } : null;
  };

  // The content files, in reading order: [manifest id, file name, text].
  const pages: [string, string, string][] = [];
  if (meta.cover) {
    const alt = meta.cover.description.trim() || `Cover of ${book.title}`;
    const s = size(meta.cover);
    const dims = s.width !== undefined ? ` width="${s.width}" height="${s.height}"` : '';
    pages.push(['cover', 'cover.xhtml', doc(book.title, `<section class="cover" epub:type="cover">\n<img src="${esc(meta.cover.path)}" alt="${esc(alt)}"${dims}/>\n</section>\n`)]);
  }
  for (const p of book.front) pages.push([p.id, `${p.id}.xhtml`, doc(book.title, renderPage(p, { headingBase: 1, epubTypes: true }))]);
  const entries = contentsOf(book);
  const landmarks: string[] = [];
  if (meta.cover) landmarks.push('<li><a epub:type="cover" href="cover.xhtml">Cover</a></li>');
  for (const p of book.front) {
    const l = LANDMARK[p.role];
    if (l) landmarks.push(`<li><a epub:type="${l.type}" href="${p.id}.xhtml">${l.name}</a></li>`);
  }
  landmarks.push('<li><a epub:type="toc" href="nav.xhtml#toc">Contents</a></li>');
  landmarks.push(`<li><a epub:type="bodymatter" href="${esc(book.chapters[0]!.id)}.xhtml">Start of the book</a></li>`);
  const navBody =
    renderContents(book.contentsHeading, entries, { href: (id) => `${id}.xhtml`, headingBase: 1, epubTypes: true }) +
    `<nav epub:type="landmarks" id="landmarks" hidden="">\n<ol>\n${landmarks.join('\n')}\n</ol>\n</nav>\n`;
  const nav = doc(book.contentsHeading, navBody);
  for (const c of book.chapters) pages.push([c.id, `${c.id}.xhtml`, doc(c.label, renderChapter(c, { picture, headingBase: 1, epubTypes: true }))]);
  for (const p of book.back) pages.push([p.id, `${p.id}.xhtml`, doc(book.title, renderPage(p, { headingBase: 1, epubTypes: true }))]);
  // The contents page follows the front pages.
  const spine = [...pages.map(([id]) => id)];
  spine.splice((meta.cover ? 1 : 0) + book.front.length, 0, 'nav');

  // The package.
  const md: string[] = [`<dc:identifier id="book-id">${esc(meta.identifier)}</dc:identifier>`];
  const isbn = isbnIdentifier(details.isbn);
  if (isbn) md.push(`<dc:identifier id="isbn">${esc(isbn)}</dc:identifier>`);
  md.push(`<dc:title id="title">${esc(book.title)}</dc:title>`);
  if (details.subtitle) {
    md.push('<meta refines="#title" property="title-type">main</meta>');
    md.push(`<dc:title id="subtitle">${esc(details.subtitle)}</dc:title>`);
    md.push('<meta refines="#subtitle" property="title-type">subtitle</meta>');
  }
  if (details.author) {
    md.push(`<dc:creator id="creator">${esc(details.author)}</dc:creator>`);
    md.push('<meta refines="#creator" property="role" scheme="marc:relators">aut</meta>');
  }
  md.push(`<dc:language>${esc(lang)}</dc:language>`);
  if (details.publisher) md.push(`<dc:publisher>${esc(details.publisher)}</dc:publisher>`);
  if (details.copyright) md.push(`<dc:rights>${esc(details.copyright)}</dc:rights>`);
  md.push(`<meta property="dcterms:modified">${esc(meta.modified)}</meta>`);
  if (meta.cover) md.push(`<meta name="cover" content="${pictureItemId(meta.cover.path)}"/>`);
  // Accessibility (section I). The cover always has a text alternative (its description or "Cover of …").
  const schema = (p: string, v: string) => `<meta property="schema:${p}">${v}</meta>`;
  md.push(schema('accessMode', 'textual'));
  if (images.size) md.push(schema('accessMode', 'visual'));
  md.push(schema('accessModeSufficient', 'textual'));
  for (const f of ['structuralNavigation', 'tableOfContents', 'readingOrder']) md.push(schema('accessibilityFeature', f));
  if (meta.cover || textPictures.some((p) => p.described)) md.push(schema('accessibilityFeature', 'alternativeText'));
  md.push(schema('accessibilityHazard', 'none'));
  let summary = SUMMARY;
  if (textPictures.some((p) => p.described)) summary += ' Pictures have text descriptions.';
  else if (textPictures.length) summary += ' Its pictures are decoration and have no descriptions.';
  md.push(`<meta property="schema:accessibilitySummary" xml:lang="en">${summary}</meta>`);

  const items: string[] = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
    ...pages.map(([id, name]) => `<item id="${esc(id)}" href="${esc(name)}" media-type="application/xhtml+xml"/>`),
    ...[...images.keys()].map((path) => {
      const cover = meta.cover?.path === path ? ' properties="cover-image"' : '';
      return `<item id="${pictureItemId(path)}" href="${esc(path)}" media-type="${MEDIA_TYPE[pictureExtOf(path) ?? 'jpg']}"${cover}/>`;
    }),
  ];
  const opf =
    `${XML_HEAD}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${esc(lang)}">\n` +
    `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n${md.join('\n')}\n</metadata>\n` +
    `<manifest>\n${items.join('\n')}\n</manifest>\n` +
    `<spine toc="ncx">\n${spine.map((id) => `<itemref idref="${esc(id)}"/>`).join('\n')}\n</spine>\n</package>\n`;

  const container =
    `${XML_HEAD}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n` +
    '<rootfiles>\n<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n</rootfiles>\n</container>\n';

  const mtime = zipTime();
  const zipEntries: Record<string, [Uint8Array, { mtime: Date; level: 0 | 6 }]> = {};
  const add = (name: string, data: string | Uint8Array, level: 0 | 6 = 6) => {
    zipEntries[name] = [typeof data === 'string' ? strToU8(data) : data, { mtime, level }];
  };
  add('mimetype', 'application/epub+zip', 0);
  add('META-INF/container.xml', container);
  add('OEBPS/content.opf', opf);
  add('OEBPS/nav.xhtml', nav);
  add('OEBPS/toc.ncx', ncx({ ...book, language: lang }, meta.identifier, entries));
  add('OEBPS/style.css', EPUB_CSS);
  for (const [, name, text] of pages) add(`OEBPS/${name}`, text);
  // Pictures are JPEG or PNG, already compressed: stored as they are.
  for (const [path, p] of images) add(`OEBPS/${path}`, p.bytes, 0);
  return zipSync(zipEntries, { mtime });
}
