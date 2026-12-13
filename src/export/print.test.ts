// The printed book (step 9, plan Task 6 and the making half of Task 7; preflight F6, F7, F12, F27,
// F28, F37): the stylesheet as a string, the frame's whole document, the escaping of text into CSS
// strings, the letters the bundled faces lack, and the font files checked against fonts.css.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BookPage, BookParts, Chapter } from './book';
import type { Block } from './manuscript';
import {
  DEFAULT_PRINT_OPTIONS,
  PRINT_FACES,
  TRIMS,
  cssString,
  faceFiles,
  missingFromFace,
  printCss,
  printDocument,
  printDocumentPieces,
  printedText,
  printFontLoads,
  type PrintCssOptions,
  type PrintDocumentOptions,
} from './print';

const BASE = 'https://example.test/write/fonts/';
const CSS: PrintCssOptions = {
  trim: '5.5x8.5',
  typeface: 'literata',
  sizePt: 11,
  rightHandChapters: false,
  plainBreaks: false,
  runningHeads: true,
  mirrored: true,
  title: 'The Salt Road',
  author: 'Ann Writer',
  fontBase: BASE,
};
const css = (over: Partial<PrintCssOptions> = {}) => printCss({ ...CSS, ...over });

/** The body of the first rule whose prelude is exactly `prelude` (nested braces kept). */
function rule(sheet: string, prelude: string): string | null {
  let at = 0;
  for (;;) {
    const i = sheet.indexOf(prelude + ' {', at);
    if (i < 0) return null;
    const before = sheet[i - 1];
    if (i === 0 || before === '\n' || before === ' ' || before === '}' || before === '{') {
      let depth = 0;
      for (let j = i + prelude.length + 1; j < sheet.length; j++) {
        if (sheet[j] === '{') depth++;
        else if (sheet[j] === '}' && --depth === 0) return sheet.slice(i + prelude.length + 2, j);
      }
      return null;
    }
    at = i + 1;
  }
}

/** The sheet without its `@media screen { … }` block (what prints). */
function printed(sheet: string): string {
  const body = rule(sheet, '@media screen');
  return body === null ? sheet : sheet.replace(`@media screen {${body}}`, '');
}

describe('cssString', () => {
  it('quotes and escapes, so no text can end the string, the rule or the style element', () => {
    expect(cssString('Plain')).toBe('"Plain"');
    expect(cssString('Say "hi"')).toBe('"Say \\"hi\\""');
    expect(cssString('a\\b')).toBe('"a\\\\b"');
    expect(cssString('one\ntwo')).toBe('"one\\a two"');
    expect(cssString('one\r\ntwo\rthree')).toBe('"one\\a two\\a three"');
    expect(cssString('</style><script>')).toBe('"\\3c /style>\\3c script>"');
    expect(cssString('nul\u0000bell\u0007del\u007f')).toBe('"nul\\fffd bell\\7 del\\7f "');
    expect(cssString('Ångström “quoted” ’s')).toBe('"Ångström “quoted” ’s"');
  });
});

describe('TRIMS, the book sizes', () => {
  it('six sizes, each written as two lengths and measured in points', () => {
    expect(Object.keys(TRIMS)).toEqual(['5x8', '5.25x8', '5.5x8.5', '6x9', 'a5', 'b-format']);
    const shown = Object.values(TRIMS).map((t) => [t.width, t.height, Math.round(t.widthPt * 100) / 100, Math.round(t.heightPt * 100) / 100]);
    expect(shown).toEqual([
      ['5in', '8in', 360, 576],
      ['5.25in', '8in', 378, 576],
      ['5.5in', '8.5in', 396, 612],
      ['6in', '9in', 432, 648],
      ['148mm', '210mm', 419.53, 595.28],
      ['129mm', '198mm', 365.67, 561.26],
    ]);
    expect(Object.values(TRIMS).map((t) => t.label)).toEqual([
      '5 × 8 in (127 × 203 mm)',
      '5.25 × 8 in (133 × 203 mm)',
      '5.5 × 8.5 in (140 × 216 mm)',
      '6 × 9 in (152 × 229 mm)',
      'A5 (148 × 210 mm)',
      'B-format (129 × 198 mm)',
    ]);
  });

  it('the usual options: 5.5 × 8.5 in, Literata, 11 pt, running heads on, contents and scene titles off', () => {
    expect(DEFAULT_PRINT_OPTIONS).toEqual({
      trim: '5.5x8.5',
      typeface: 'literata',
      sizePt: 11,
      rightHandChapters: false,
      runningHeads: true,
      plainBreaks: false,
      contents: false,
      sceneTitles: false,
    });
  });
});

describe('printCss', () => {
  it('@page size is the trim as two lengths, for every size (F28)', () => {
    for (const [trim, t] of Object.entries(TRIMS)) {
      const page = rule(css({ trim: trim as PrintCssOptions['trim'] }), '@page');
      expect(page).toContain(`size: ${t.width} ${t.height};`);
    }
  });

  it('mirrored: left and right pages swap the inside (0.8 in) and outside (0.6 in) margins; top and bottom 0.75 in (D2)', () => {
    const sheet = css();
    expect(rule(sheet, '@page')).toContain('margin: 0.75in 0.7in;');
    const left = rule(sheet, '@page :left')!;
    const right = rule(sheet, '@page :right')!;
    expect(left).toContain('margin-left: 0.6in;');
    expect(left).toContain('margin-right: 0.8in;');
    expect(right).toContain('margin-left: 0.8in;');
    expect(right).toContain('margin-right: 0.6in;');
  });

  it('not mirrored: 0.7 in each side on every page, and no side margin for left or right pages (F6)', () => {
    const sheet = css({ mirrored: false });
    expect(rule(sheet, '@page')).toContain('margin: 0.75in 0.7in;');
    expect(sheet).not.toMatch(/margin-(left|right)/);
  });

  it('the page number at the bottom centre, counted from the first sheet, never reset (F37)', () => {
    const sheet = css();
    expect(rule(rule(sheet, '@page')!, '@bottom-center')).toContain('content: counter(page);');
    expect(sheet).not.toContain('counter-reset');
    expect(css({ runningHeads: false })).toContain('content: counter(page);');
  });

  it('running heads: the author on left pages, the title on right pages, escaped (D3, F28)', () => {
    const sheet = css({ title: 'A "Salt" \\ Road\n</style>', author: 'Ann "A" Writer' });
    expect(rule(rule(sheet, '@page :left')!, '@top-center')).toContain('content: "Ann \\"A\\" Writer";');
    expect(rule(rule(sheet, '@page :right')!, '@top-center')).toContain('content: "A \\"Salt\\" \\\\ Road\\a \\3c /style>";');
    expect(sheet).not.toContain('</style');
  });

  it('with no author, the title on both sides; with running heads off, no top box at all', () => {
    const none = css({ author: undefined });
    expect(rule(rule(none, '@page :left')!, '@top-center')).toContain('content: "The Salt Road";');
    expect(rule(rule(css({ author: '  ' }), '@page :left')!, '@top-center')).toContain('content: "The Salt Road";');
    const off = css({ runningHeads: false });
    expect(off).not.toContain('@top-center');
    expect(off).not.toContain('Ann Writer');
  });

  it('running heads are in the face, smaller, in black', () => {
    const head = rule(rule(css(), '@page :right')!, '@top-center')!;
    expect(head).toContain("font-family: 'Literata', serif;");
    expect(head).toContain('color: #000;');
    expect(head).toMatch(/font-size: \d+(\.\d+)?pt;/);
  });

  it('front pages use the named page "front" with empty margin boxes: no number, no running head (F27)', () => {
    const sheet = css();
    const front = rule(sheet, '@page front')!;
    expect(rule(front, '@top-center')).toContain('content: none;');
    expect(rule(front, '@bottom-center')).toContain('content: none;');
    expect(rule(sheet, 'section.titlepage, section.copyright, section.dedication, nav.contents')).toContain('page: front;');
  });

  it('chapters start on a new page, or on a right-hand page with the option', () => {
    expect(rule(css(), 'section.chapter, section.part')).toContain('break-before: page;');
    expect(rule(css({ rightHandChapters: true }), 'section.chapter, section.part')).toContain('break-before: right;');
    expect(rule(css(), 'section.chapter, section.part')).not.toContain('right');
  });

  it('the text of D3: the size, 1.35 leading, justified with hyphenation, indents, widows and orphans 2, every space kept', () => {
    const sheet = css({ sizePt: 10.5 });
    const body = rule(sheet, 'body')!;
    expect(body).toContain("font-family: 'Literata', serif;");
    expect(body).toContain('font-size: 10.5pt;');
    expect(body).toContain('line-height: 1.35;');
    const p = rule(sheet, 'p')!;
    for (const d of ['text-align: justify;', 'hyphens: auto;', '-webkit-hyphens: auto;', 'orphans: 2;', 'widows: 2;', 'text-indent: 1.2em;', 'white-space: pre-wrap;', 'margin: 0;'])
      expect(p).toContain(d);
    expect(rule(sheet, 'p.first')).toContain('text-indent: 0;');
  });

  it('headings keep with what follows; figures stay whole; pictures fit the text block', () => {
    const sheet = css();
    expect(rule(sheet, 'h1, h2, h3, h4, h5, h6')).toContain('break-after: avoid;');
    expect(rule(sheet, 'figure')).toContain('break-inside: avoid;');
    const img = rule(sheet, 'img')!;
    expect(img).toContain('max-width: 100%;');
    // 8.5 in less 1.5 in of margins, and room for a caption.
    expect(img).toMatch(/max-height: (\d+(\.\d+)?)in;/);
    const h = Number(/max-height: (\d+(?:\.\d+)?)in;/.exec(img)![1]);
    expect(h).toBeGreaterThan(5);
    expect(h).toBeLessThan(7);
  });

  it('scene breaks: a centred * * *, or a blank line with Plain scene breaks', () => {
    expect(rule(css(), 'hr.scene-break::after')).toContain('content: "* * *";');
    const plain = css({ plainBreaks: true });
    expect(plain).not.toContain('* * *');
    expect(rule(plain, 'hr.scene-break')).toContain('height: 1.35em;');
  });

  it('declares all eight files of the chosen face only: absolute URLs under the base, block, with their ranges (F7)', () => {
    for (const face of Object.keys(PRINT_FACES) as PrintCssOptions['typeface'][]) {
      const sheet = css({ typeface: face });
      const faces = sheet.match(/@font-face \{[^}]*\}/g) ?? [];
      expect(faces).toHaveLength(8);
      const family = PRINT_FACES[face].family;
      for (const f of faceFiles(face)) {
        const decl = faces.find((d) => d.includes(`url("${BASE}${PRINT_FACES[face].folder}/${f.file}")`));
        expect(decl, f.file).toBeDefined();
        expect(decl).toContain(`font-family: '${family}';`);
        expect(decl).toContain(`font-style: ${f.style};`);
        expect(decl).toContain(`font-weight: ${f.weight};`);
        expect(decl).toContain('font-display: block;');
        expect(decl).toContain(`unicode-range: ${f.range};`);
        expect(decl).toContain(`format('woff2')`);
      }
      for (const other of Object.values(PRINT_FACES)) if (other.family !== family) expect(sheet).not.toContain(other.folder + '/');
    }
  });

  it('a font base without its last slash still gives the files under it', () => {
    expect(css({ fontBase: 'https://example.test/write/fonts' })).toContain('url("https://example.test/write/fonts/literata/literata-latin-400-normal.woff2")');
  });

  it('black on white in print, a light colour scheme, nothing of the app (no variables, no app selectors)', () => {
    const sheet = css();
    expect(sheet).toContain('color-scheme: light;');
    const print = printed(sheet);
    const colours = [...print.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![-\w])(?:gr[ae]y|silver|red|blue|green|navy|black|white)(?![-\w])/gi)].map((m) => m[0].toLowerCase());
    expect(new Set(colours)).toEqual(new Set(['#000', '#fff']));
    expect(sheet).not.toContain('var(');
    expect(sheet).not.toMatch(/#root|\.app\b|data-theme|prefers-color-scheme|\.binder|\.top-?bar/);
  });

  it('on screen: one white sheet of the trim width on a grey ground; nothing of that in print (F8)', () => {
    const screen = rule(css({ trim: '6x9' }), '@media screen')!;
    expect(screen).toBeTruthy();
    expect(rule(screen, 'body')).toContain('width: 6in;');
    expect(rule(screen, 'body')).toContain('background: #fff;');
    expect(rule(screen, 'html')).toMatch(/background: #[0-9a-f]{3,6};/);
  });

  it('is the same for the same options (no clock, no random value)', () => {
    expect(css()).toBe(css());
  });
});

describe('the font files against fonts.css (F7)', () => {
  const sheet = readFileSync(join(__dirname, '..', 'app', 'fonts.css'), 'utf8');
  const declared = (sheet.match(/@font-face\s*\{[^}]*\}/g) ?? []).map((face) => ({
    family: /font-family:\s*'([^']+)'/.exec(face)?.[1],
    style: /font-style:\s*(\w+)/.exec(face)?.[1],
    weight: /font-weight:\s*(\d+)/.exec(face)?.[1],
    url: /url\('([^']+)'\)/.exec(face)?.[1],
    range: /unicode-range:\s*([^;]+);/.exec(face)?.[1],
  }));

  it('the three serifs only, each with eight files that fonts.css declares with the same family, style, weight and range', () => {
    expect(Object.keys(PRINT_FACES)).toEqual(['literata', 'source-serif-4', 'eb-garamond']);
    expect(Object.values(PRINT_FACES).map((f) => f.label)).toEqual(['Literata', 'Source Serif 4', 'EB Garamond']);
    for (const id of Object.keys(PRINT_FACES) as (keyof typeof PRINT_FACES)[]) {
      const face = PRINT_FACES[id];
      const files = faceFiles(id);
      expect(files).toHaveLength(8);
      for (const f of files) {
        const found = declared.find((d) => d.url === `/fonts/${face.folder}/${f.file}`);
        expect(found, f.file).toEqual({ family: face.family, style: f.style, weight: String(f.weight), url: `/fonts/${face.folder}/${f.file}`, range: f.range });
      }
      expect(declared.filter((d) => d.family === face.family)).toHaveLength(8);
    }
  });
});

describe('missingFromFace (F12)', () => {
  it('text typed as a letter and a separate accent is counted as the one letter it prints as; invisible marks are not counted (T4 review m1)', () => {
    // e + U+0301, as pasted from macOS: the face has é.
    expect(missingFromFace('cafe\u0301 e\u0301te\u0301', 'literata')).toEqual([]);
    // A heart with the "show as emoji" mark, a soft hyphen, a zero-width joiner: only the heart is a letter to print.
    expect(missingFromFace('\u2764\uFE0F co\u00ADop \u200D', 'literata')).toEqual([{ char: '\u2764', count: 1 }]);
    // An accent with no letter the face can join it to is still counted, on its own.
    expect(missingFromFace('\u03A9\u0301', 'literata')).toEqual([{ char: '\u038F', count: 1 }]);
  });

  it('nothing for text in Latin letters, punctuation and the usual signs', () => {
    expect(missingFromFace('Æsir, Łódź, “Ça va?” — señor… 5 € ‘ok’ ß œ ŉ ẞ\tend\n', 'literata')).toEqual([]);
  });

  it('each character outside the face once, in the order it first appears, with its count; spaces and line ends not counted', () => {
    expect(missingFromFace('Привет, мир! Ω 😀 Ω　 ', 'literata')).toEqual([
      { char: 'П', count: 1 },
      { char: 'р', count: 2 },
      { char: 'и', count: 2 },
      { char: 'в', count: 1 },
      { char: 'е', count: 1 },
      { char: 'т', count: 1 },
      { char: 'м', count: 1 },
      { char: 'Ω', count: 2 },
      { char: '😀', count: 1 },
    ]);
  });

  it('follows the face: Source Serif 4 has four more currency signs than the others', () => {
    expect(missingFromFace('⃂', 'literata')).toEqual([{ char: '⃂', count: 1 }]);
    expect(missingFromFace('⃂', 'eb-garamond')).toEqual([{ char: '⃂', count: 1 }]);
    expect(missingFromFace('⃂', 'source-serif-4')).toEqual([]);
  });
});

// A made-up book, as buildBook gives it.
const para = (text: string, first = false): Block => ({ kind: 'para', runs: [{ text }], first });
const chap = (id: string, title: string | null, blocks: Block[], over: Partial<Chapter> = {}): Chapter => ({
  id,
  title,
  label: title ?? 'First words',
  depth: 1,
  kind: 'chapter',
  blocks,
  ...over,
});
const FRONT: BookPage[] = [
  { role: 'title', id: 'front-title', title: 'The Salt Road', subtitle: 'A novel', author: 'Ann Writer', publisher: 'Small Press' },
  { role: 'copyright', id: 'front-copyright', notice: '© 2026 Ann Writer.\nAll rights reserved.', isbn: 'ISBN 978-0-00-000000-2' },
  { role: 'dedication', id: 'front-dedication', text: 'For R.' },
];
const BOOK: BookParts = {
  title: 'The Salt Road',
  language: 'en-GB',
  languageChosen: true,
  contentsHeading: 'Contents',
  front: FRONT,
  chapters: [
    chap('ch-opening', null, [para('It began at the ford.', true)]),
    chap('ch-part1', 'Part One', [], { kind: 'part' }),
    chap('ch-c1', 'The Crossing', [
      para('The river dropped overnight.', true),
      { kind: 'break' },
      para('Nobody spoke.', true),
      { kind: 'picture', id: 'pic1', ext: 'jpg', description: 'A ford at dawn', caption: 'The ford', scene: 's1' },
      { kind: 'picture', id: 'gone', ext: 'png', description: 'Away', caption: 'Not here', scene: 's1' },
    ], { depth: 2 }),
  ],
  back: [{ role: 'about', id: 'back-about', heading: 'About the author', paragraphs: ['Ann lives by the sea.'] }],
  pictures: [{ id: 'pic1', ext: 'jpg' }, { id: 'gone', ext: 'png' }],
};
const DOC: PrintDocumentOptions = {
  ...DEFAULT_PRINT_OPTIONS,
  mirrored: true,
  fontBase: BASE,
  pictures: new Map([['images/pic1.jpg', { href: 'blob:https://example.test/1234', width: 640, height: 480 }]]),
};
const html = (over: Partial<PrintDocumentOptions> = {}, book: BookParts = BOOK) => printDocument(book, { ...DOC, ...over });
const parsed = (text: string) => new DOMParser().parseFromString(text, 'text/html');

describe('printDocument', () => {
  it('a whole HTML document: the language, a title, the light scheme, the stylesheet inline, nothing else of the app', () => {
    const text = html();
    expect(text.startsWith('<!DOCTYPE html>\n<html lang="en-GB">')).toBe(true);
    const d = parsed(text);
    expect(d.documentElement.getAttribute('lang')).toBe('en-GB');
    expect(d.title).toBe('The Salt Road');
    expect(d.querySelector('meta[name="color-scheme"]')!.getAttribute('content')).toBe('light');
    expect(d.querySelectorAll('style')).toHaveLength(1);
    expect(d.querySelector('style')!.textContent).toBe(printCss({ ...DOC, title: 'The Salt Road', author: 'Ann Writer' }));
    expect(d.querySelectorAll('link, script, iframe, base')).toHaveLength(0);
    expect(text).not.toContain('epub:type');
    expect(text).not.toMatch(/Printed book|Back to the book/);
  });

  it('front pages, chapters, the author’s page, in that order; the same sections the e-book has (constraint 9)', () => {
    const d = parsed(html());
    expect([...d.body.children].map((e) => e.id)).toEqual(['front-title', 'front-copyright', 'front-dedication', 'ch-opening', 'ch-part1', 'ch-c1', 'back-about']);
    expect(d.querySelector('#front-title .subtitle')!.textContent).toBe('A novel');
    expect(d.querySelector('#front-copyright p')!.innerHTML).toBe('© 2026 Ann Writer.<br>All rights reserved.');
    expect(d.querySelector('#ch-c1 h1')!.textContent).toBe('The Crossing');
    expect(d.querySelectorAll('hr.scene-break')).toHaveLength(1);
  });

  it('contents only with Table of contents: after the front pages, without page numbers, and without links (T4 review I2)', () => {
    expect(parsed(html()).querySelector('nav')).toBeNull();
    const d = parsed(html({ contents: true }));
    expect([...d.body.children].map((e) => e.id).slice(0, 4)).toEqual(['front-title', 'front-copyright', 'front-dedication', 'toc']);
    expect([...d.querySelectorAll('nav li')].map((li) => li.firstChild!.textContent)).toEqual(['First words', 'Part One', 'The Crossing']);
    // A srcdoc frame resolves "#id" against the app's address: a link would load the app into the
    // frame. A printed contents needs none, so the frame has no link at all.
    expect(d.querySelectorAll('a')).toHaveLength(0);
    expect(html({ contents: true })).not.toContain('href');
    expect(d.querySelector('nav')!.textContent).not.toMatch(/\d/);
  });

  it('pictures from their blob: URLs with their size; one not here is left out whole', () => {
    const d = parsed(html());
    const imgs = [...d.querySelectorAll('img')];
    expect(imgs.map((i) => [i.getAttribute('src'), i.getAttribute('alt'), i.getAttribute('width')])).toEqual([['blob:https://example.test/1234', 'A ford at dawn', '640']]);
    expect(d.body.textContent).not.toContain('Not here');
  });

  it('running heads from the book: its title and the title page’s author; the title on both sides without an author', () => {
    expect(html()).toContain('content: "Ann Writer";');
    const noAuthor: BookParts = { ...BOOK, front: [{ role: 'title', id: 'front-title', title: 'The Salt Road' }] };
    const text = html({}, noAuthor);
    expect(text).not.toContain('Ann Writer');
    expect(text.match(/content: "The Salt Road";/g)).toHaveLength(2);
  });

  it('the options reach the stylesheet', () => {
    const text = html({ trim: 'a5', typeface: 'eb-garamond', sizePt: 12, rightHandChapters: true, plainBreaks: true, runningHeads: false, mirrored: false });
    expect(text).toContain('size: 148mm 210mm;');
    expect(text).toContain("font-family: 'EB Garamond', serif;");
    expect(text).toContain('font-size: 12pt;');
    expect(text).toContain('break-before: right;');
    expect(text).not.toContain('@top-center');
    expect(text).not.toContain('* * *');
  });

  it('the writer’s text is escaped: the document cannot be broken out of', () => {
    const nasty = '</style><script>alert(1)</script> & "q"';
    const book: BookParts = {
      ...BOOK,
      title: nasty,
      front: [{ role: 'title', id: 'front-title', title: nasty, author: nasty }],
      chapters: [chap('ch-x', nasty, [para(nasty, true)])],
      back: [],
    };
    const text = html({}, book);
    const d = parsed(text);
    expect(d.querySelectorAll('script')).toHaveLength(0);
    expect(d.querySelectorAll('style')).toHaveLength(1);
    expect(d.title).toBe(nasty);
    expect(d.querySelector('#ch-x p')!.textContent).toBe(nasty);
  });

  it('ids are unique in the document', () => {
    const ids = [...parsed(html({ contents: true })).querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('built in pieces, a chapter at a time, that join to the same document; a 150,000-word book is built (F8)', () => {
    const pieces = [...printDocumentPieces(BOOK, { ...DOC, contents: true })];
    expect(pieces.join('')).toBe(html({ contents: true }));
    // head, three front pages, contents, three chapters, the author's page, the end
    expect(pieces).toHaveLength(10);

    const words = 'the river dropped overnight and nobody spoke of it again until'.split(' ');
    const chapters: Chapter[] = [];
    let n = 0;
    for (let c = 0; c < 60; c++) {
      const blocks: Block[] = [];
      for (let p = 0; p < 50; p++) {
        const text = Array.from({ length: 50 }, (_, i) => words[(c + p + i) % words.length]).join(' ');
        n += 50;
        blocks.push(para(text, p === 0));
      }
      chapters.push(chap(`ch-${c}`, `Chapter ${c + 1}`, blocks));
    }
    expect(n).toBe(150_000);
    const big = printDocument({ ...BOOK, chapters }, DOC);
    expect(big.length).toBeGreaterThan(800_000);
    expect(big).toContain('<h1>Chapter 60</h1>');
  });

  it('the same book and options give the same document', () => {
    expect(html({ contents: true })).toBe(html({ contents: true }));
  });
});

describe('printedText', () => {
  it('every text the document prints: pages, titles, paragraphs, captions of pictures that are here; contents only with the option', () => {
    const text = printedText(BOOK, DOC);
    for (const s of ['The Salt Road', 'A novel', 'Ann Writer', 'Small Press', 'All rights reserved.', 'ISBN 978', 'For R.', 'It began', 'Part One', 'The Crossing', 'Nobody spoke.', 'The ford', 'Ann lives by the sea.', 'About the author'])
      expect(text).toContain(s);
    expect(text).not.toContain('Not here');
    expect(text).not.toContain('Contents');
    expect(printedText(BOOK, { ...DOC, contents: true })).toContain('Contents');
  });

  it('with missingFromFace: what the view says before printing', () => {
    const book: BookParts = { ...BOOK, chapters: [chap('ch-g', 'Ωmega', [para('Ζ and Ζ', true)])] };
    expect(missingFromFace(printedText(book, DOC), 'literata')).toEqual([
      { char: 'Ω', count: 1 },
      { char: 'Ζ', count: 2 },
    ]);
  });
});

describe('printFontLoads (T4 review I1)', () => {
  it('names every face the document needs, the margin boxes’ italic with the heads and the digits among them', () => {
    const loads = printFontLoads({ typeface: 'eb-garamond', sizePt: 11, title: 'Plain Book', author: 'Łucja Nowak' }, 'Roman words only.');
    expect(loads.map((l) => l.font)).toEqual([
      'normal 400 11pt "EB Garamond"',
      'italic 400 11pt "EB Garamond"',
      'normal 700 11pt "EB Garamond"',
      'italic 700 11pt "EB Garamond"',
      'italic 400 9pt "EB Garamond"',
    ]);
    for (const l of loads.slice(0, 4)) expect(l.text).toContain('Roman words only.');
    // The margin boxes: their style is the one printCss gives them.
    const box = loads[4]!;
    expect(box.text).toContain('Plain Book');
    expect(box.text).toContain('Łucja Nowak');
    expect(box.text).toContain('0123456789');
    expect(printCss({ ...CSS, typeface: 'eb-garamond', sizePt: 11 })).toContain("font-family: 'EB Garamond', serif; font-size: 9pt; font-style: italic;");
    // Every load has text the Latin file covers, so a face that is there is always found.
    for (const l of loads) expect(l.text).toMatch(/[0-9]/);
  });

  it('without an author the title stands in, as in the running heads', () => {
    const loads = printFontLoads({ typeface: 'literata', sizePt: 10.5, title: 'Plain Book' }, '');
    expect(loads.at(-1)).toEqual({ font: 'italic 400 8.5pt "Literata"', text: 'Plain Book\nPlain Book\n0123456789' });
  });
});

// ---- lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5) ----

describe('lists, strike-through and underline in the printed book', () => {
  const blocks: Block[] = [
    { kind: 'para', runs: [{ text: 'Intro.' }], first: true },
    { kind: 'para', runs: [{ text: 'one ' }, { text: 'two', strike: true }], first: false, list: { level: 0, ordered: true, number: 1, list: 1 } },
    { kind: 'para', runs: [{ text: 'three', underline: true }], first: false, list: { level: 1, ordered: false, number: 1, list: 2 } },
    { kind: 'para', runs: [{ text: 'four' }], first: false, list: { level: 0, ordered: true, number: 2, list: 1 } },
    { kind: 'para', runs: [{ text: 'After.' }], first: false },
  ];
  const chapter: Chapter = { id: 'ch-l1', title: 'Lists', label: 'Lists', depth: 1, kind: 'chapter', blocks };

  it('the document holds the nested lists, s and u', () => {
    const text = html({}, { ...BOOK, chapters: [chapter] });
    expect(text).toContain('<p class="first">Intro.</p>\n<ol><li>one <s>two</s><ul><li><u>three</u></li></ul></li><li>four</li></ol>\n<p>After.</p>\n');
    const d = parsed(text);
    expect(d.querySelector('section.chapter > ol > li > ul > li')!.textContent).toBe('three');
  });

  it('the CSS has rules for ol, ul and li, next to the paragraph rules; the contents list keeps its own', () => {
    const sheet = css();
    expect(rule(sheet, 'section ol, section ul')).toBe('\n  margin: 0.5em 0;\n  padding-left: 2em;\n');
    expect(rule(sheet, 'li ol, li ul')).toBe('\n  margin: 0;\n  padding-left: 1.5em;\n');
    expect(rule(sheet, 'li')).toBe('\n  white-space: pre-wrap;\n');
    expect(rule(sheet, 'ol + p, ul + p')).toBe('\n  text-indent: 0;\n');
    expect(sheet.indexOf('section ol, section ul {')).toBeLessThan(sheet.indexOf('h1, h2, h3'));
    // The contents list is a nav, not a section: its own rules still apply.
    expect(rule(sheet, 'nav.contents ol')).toContain('list-style: none;');
  });
});
