// The e-book (step 9, plan Task 4; preflight F5, F10, F13, F19–F21, F34, sections H and I). Every
// book built here passes the structural checker of section H (testing/epubCheck.ts); the tests
// below then pin what the checker cannot know: the file list, the order, the metadata, the words.
import { afterAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import { buildBook, type BookParts } from './book';
import { bookIdentifier, buildEpub, EPUB_CSS, isbnIdentifier, type EpubPicture } from './epub';
import { checkEpub } from './testing/epubCheck';
import type { ManuscriptInput } from './manuscript';
import { createManifest } from '../project/manifest';
import { detailsOf, languageTag, type BookDetails } from '../project/details';
import type { BinderNode, FolderLevel, SceneMeta } from '../project/types';

const meta = (id: string, title = ''): SceneMeta => ({
  id,
  title,
  synopsis: '',
  status: 'first-draft',
  pov: '',
  place: '',
  wordTarget: null,
  updated: '2026-12-07T00:00:00.000Z',
  facts: [],
  factsEdited: [],
});
const scene = (id: string): BinderNode => ({ id, type: 'scene' });
const folder = (id: string, title: string, children: BinderNode[], level?: FolderLevel): BinderNode =>
  level ? { id, type: 'folder', title, level, children } : { id, type: 'folder', title, children };

function input(binder: BinderNode[], bodies: Record<string, string>, details?: Record<string, string>, title = 'The Salt Road'): ManuscriptInput {
  const manifest = { ...createManifest(title, 'novel'), binder, ...(details ? { details } : {}) };
  const ids = Object.keys(bodies);
  return { manifest, index: ids.map((id) => ({ id, page: 'text' as const })), scenes: ids.map((id) => ({ meta: meta(id), body: bodies[id]! })) };
}

const HERON = 'heronheron01';
const MAP = 'mapmapmapm01';
const COVER = 'covercover01';
const JPG = Uint8Array.from({ length: 40 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
const PNG = Uint8Array.from({ length: 40 }, (_, i) => [0x89, 0x50, 0x4e, 0x47][i] ?? (i * 5) & 0xff);
const line = (id: string, ext: string, description: string, caption?: string) => `![${description}](images/${id}.${ext}${caption ? ` "${caption}"` : ''})`;

const IDENTIFIER = 'urn:uuid:0f0e0d0c-0b0a-8908-8706-050403020100';
const MODIFIED = '2026-12-08T09:10:11Z';
const OPTS = { sceneTitles: false, fallbackLanguage: 'en-GB' };

/** The sample book: two chapters with scenes and a scene break. */
const sample = () =>
  input(
    [folder('c1', 'The Crossing', [scene('a'), scene('b')], 'chapter'), folder('c2', 'Untitled chapter', [scene('c')], 'chapter')],
    { a: 'The river *dropped* overnight.', b: 'Nobody spoke.', c: 'Mara climbed out.' },
    { author: 'Ann Writer', language: 'en-GB' },
  );
/** The smallest book: one scene, no details, no cover, no pictures. */
const smallest = () => input([scene('a')], { a: 'Words.' });
/** Parts, pictures, a cover and every detail. */
const ALL: Record<string, string> = {
  subtitle: 'A Novel',
  author: 'Ann Writer',
  language: 'sv',
  copyright: '© 2026 Ann Writer.\nAll rights reserved.',
  dedication: 'For Mara',
  aboutAuthor: 'Ann writes.\n\nShe lives by a river.',
  aboutHeading: 'Om författaren',
  publisher: 'Small Press',
  isbn: '978-0-306-40615-7',
};
const full = () =>
  input(
    [
      scene('intro'),
      folder('p1', 'Book One', [folder('c1', 'Arrival', [scene('a'), scene('b')], 'chapter'), folder('c2', 'Departure', [scene('c')], 'chapter')], 'part'),
      folder('p2', 'Book Two', [folder('c3', 'Return', [scene('d')], 'chapter')], 'part'),
    ],
    {
      intro: 'Before it all.',
      a: `The heron stood still.\n\n${line(HERON, 'jpg', 'A heron', 'At dawn')}`,
      b: line(MAP, 'png', ''),
      c: 'They left.',
      d: `Home again.\n\n${line(COVER, 'jpg', 'The ship')}`,
    },
    ALL,
  );

const pictures = (): Map<string, EpubPicture> =>
  new Map([
    [`images/${HERON}.jpg`, { bytes: JPG, width: 1200, height: 800 }],
    [`images/${MAP}.png`, { bytes: PNG, width: 10, height: 10 }],
    [`images/${COVER}.jpg`, { bytes: JPG.map((b, i) => (i < 4 ? b : b ^ 1)), width: 1600, height: 2400 }],
  ]);
const cover = () => ({ path: `images/${COVER}.jpg`, bytes: pictures().get(`images/${COVER}.jpg`)!.bytes, width: 1600, height: 2400, description: 'A ship in fog' });

const build = (i: ManuscriptInput, opts: { pictures?: Map<string, EpubPicture>; cover?: ReturnType<typeof cover>; book?: Partial<BookParts> } = {}) => {
  const book = { ...buildBook(i, OPTS), ...opts.book };
  return buildEpub(book, detailsOf(i.manifest), opts.pictures ?? new Map(), { identifier: IDENTIFIER, modified: MODIFIED, ...(opts.cover ? { cover: opts.cover } : {}) });
};

const files = (bytes: Uint8Array) => unzipSync(bytes);
const text = (bytes: Uint8Array, name: string) => strFromU8(files(bytes)[name]!);
const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
const opfOf = (bytes: Uint8Array) => xml(text(bytes, 'OEBPS/content.opf'));
const metas = (doc: Document, property: string) => [...doc.getElementsByTagName('meta')].filter((m) => m.getAttribute('property') === property).map((m) => m.textContent);

describe('buildEpub: valid by the checks of section H', () => {
  it('the sample book, the smallest book and a book with parts, pictures, a cover and every detail', () => {
    expect(checkEpub(build(sample()), { identifier: IDENTIFIER, modified: MODIFIED, cover: false })).toEqual([]);
    expect(checkEpub(build(smallest()), { identifier: IDENTIFIER, modified: MODIFIED, cover: false })).toEqual([]);
    expect(checkEpub(build(full(), { pictures: pictures(), cover: cover() }), { identifier: IDENTIFIER, modified: MODIFIED, cover: true })).toEqual([]);
  });

  it('mimetype is the first entry: stored, no extra field, exactly application/epub+zip', () => {
    const bytes = build(smallest());
    expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 3, 4]);
    expect(bytes[8]! | (bytes[9]! << 8)).toBe(0);
    expect([bytes[26], bytes[27], bytes[28], bytes[29]]).toEqual([8, 0, 0, 0]);
    expect(strFromU8(bytes.subarray(30, 38))).toBe('mimetype');
    expect(strFromU8(bytes.subarray(38, 58))).toBe('application/epub+zip');
    expect(strFromU8(bytes.subarray(58, 60))).toBe('PK');
  });

  it('holds these files, in this order; no font file', () => {
    expect(Object.keys(files(build(full(), { pictures: pictures(), cover: cover() })))).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/toc.ncx',
      'OEBPS/style.css',
      'OEBPS/cover.xhtml',
      'OEBPS/front-title.xhtml',
      'OEBPS/front-copyright.xhtml',
      'OEBPS/front-dedication.xhtml',
      'OEBPS/ch-intro.xhtml',
      'OEBPS/ch-p1.xhtml',
      'OEBPS/ch-c1.xhtml',
      'OEBPS/ch-c2.xhtml',
      'OEBPS/ch-p2.xhtml',
      'OEBPS/ch-c3.xhtml',
      'OEBPS/back-about.xhtml',
      `OEBPS/images/${COVER}.jpg`,
      `OEBPS/images/${HERON}.jpg`,
      `OEBPS/images/${MAP}.png`,
    ]);
    expect(Object.keys(files(build(smallest())))).toEqual([
      'mimetype',
      'META-INF/container.xml',
      'OEBPS/content.opf',
      'OEBPS/nav.xhtml',
      'OEBPS/toc.ncx',
      'OEBPS/style.css',
      'OEBPS/front-title.xhtml',
      'OEBPS/ch-a.xhtml',
    ]);
  });

  it('the spine: cover, title page, copyright, dedication, contents, chapters, the author’s page', () => {
    const opf = opfOf(build(full(), { pictures: pictures(), cover: cover() }));
    expect(opf.getElementsByTagName('spine')[0]!.getAttribute('toc')).toBe('ncx');
    expect([...opf.getElementsByTagName('itemref')].map((i) => i.getAttribute('idref'))).toEqual([
      'cover',
      'front-title',
      'front-copyright',
      'front-dedication',
      'nav',
      'ch-intro',
      'ch-p1',
      'ch-c1',
      'ch-c2',
      'ch-p2',
      'ch-c3',
      'back-about',
    ]);
  });
});

describe('buildEpub: the package metadata', () => {
  it('every detail: identifiers, titles with their types, creator, language, publisher, rights, modified', () => {
    const opf = opfOf(build(full(), { pictures: pictures(), cover: cover() }));
    const pkg = opf.documentElement;
    expect(pkg.getAttribute('version')).toBe('3.0');
    expect(pkg.getAttribute('unique-identifier')).toBe('book-id');
    expect(pkg.getAttribute('xml:lang')).toBe('sv');
    const dc = (name: string) => [...opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', name)].map((e) => [e.getAttribute('id'), e.textContent]);
    expect(dc('identifier')).toEqual([
      ['book-id', IDENTIFIER],
      ['isbn', 'urn:isbn:9780306406157'],
    ]);
    expect(dc('title')).toEqual([
      ['title', 'The Salt Road'],
      ['subtitle', 'A Novel'],
    ]);
    const refine = (id: string) => [...opf.getElementsByTagName('meta')].filter((m) => m.getAttribute('refines') === `#${id}`).map((m) => [m.getAttribute('property'), m.textContent]);
    expect(refine('title')).toEqual([['title-type', 'main']]);
    expect(refine('subtitle')).toEqual([['title-type', 'subtitle']]);
    expect(dc('creator')).toEqual([['creator', 'Ann Writer']]);
    expect(refine('creator')).toEqual([['role', 'aut']]);
    expect(dc('language')).toEqual([[null, 'sv']]);
    expect(dc('publisher')).toEqual([[null, 'Small Press']]);
    expect(dc('rights')).toEqual([[null, '© 2026 Ann Writer.\nAll rights reserved.']]);
    expect(metas(opf, 'dcterms:modified')).toEqual([MODIFIED]);
    expect([...opf.getElementsByTagName('meta')].find((m) => m.getAttribute('name') === 'cover')!.getAttribute('content')).toBe(`img-${COVER}`);
  });

  it('no details: one title with no refinement, no creator, publisher, rights or second identifier; the fallback language', () => {
    const opf = opfOf(build(smallest()));
    const dc = (name: string) => [...opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', name)].map((e) => e.textContent);
    expect(dc('identifier')).toEqual([IDENTIFIER]);
    expect(dc('title')).toEqual(['The Salt Road']);
    expect(dc('creator')).toEqual([]);
    expect(dc('publisher')).toEqual([]);
    expect(dc('rights')).toEqual([]);
    expect(dc('language')).toEqual(['en-GB']);
    expect([...opf.getElementsByTagName('meta')].filter((m) => m.hasAttribute('refines') || m.getAttribute('name') === 'cover')).toEqual([]);
  });

  it('an ISBN that is not valid is no identifier, but stays on the copyright page as typed', () => {
    const i = input([scene('a')], { a: 'Words.' }, { isbn: '978-0-306-40615-8' });
    const bytes = build(i);
    expect(text(bytes, 'OEBPS/content.opf')).not.toContain('urn:isbn');
    expect(text(bytes, 'OEBPS/front-copyright.xhtml')).toContain('ISBN 978-0-306-40615-8');
  });

  it('isbnIdentifier: ISBN-10 and ISBN-13 with a right check digit; 13 digits only from 978 or 979', () => {
    expect(isbnIdentifier('0-306-40615-2')).toBe('urn:isbn:0306406152');
    expect(isbnIdentifier('978 0 306 40615 7')).toBe('urn:isbn:9780306406157');
    expect(isbnIdentifier('979-10-90636-07-1')).toBe('urn:isbn:9791090636071');
    expect(isbnIdentifier('4006381333931')).toBeUndefined(); // a product barcode: valid check digit, not an ISBN
    expect(isbnIdentifier('978-0-306-40615-8')).toBeUndefined();
    expect(isbnIdentifier(undefined)).toBeUndefined();
  });
});

describe('buildEpub: accessibility metadata (section I)', () => {
  const summary = 'This book has a table of contents, a heading for every titled chapter and a logical reading order.';
  it('without pictures: textual only, no alternativeText, the plain summary', () => {
    const opf = opfOf(build(sample()));
    expect(metas(opf, 'schema:accessMode')).toEqual(['textual']);
    expect(metas(opf, 'schema:accessModeSufficient')).toEqual(['textual']);
    expect(metas(opf, 'schema:accessibilityFeature')).toEqual(['structuralNavigation', 'tableOfContents', 'readingOrder']);
    expect(metas(opf, 'schema:accessibilityHazard')).toEqual(['none']);
    expect(metas(opf, 'schema:accessibilitySummary')).toEqual([summary]);
    const s = [...opf.getElementsByTagName('meta')].find((m) => m.getAttribute('property') === 'schema:accessibilitySummary')!;
    expect(s.getAttribute('xml:lang')).toBe('en');
    expect(text(build(sample()), 'OEBPS/content.opf')).not.toContain('conformsTo');
  });

  it('with described pictures: visual, alternativeText, and the sentence about descriptions', () => {
    const opf = opfOf(build(full(), { pictures: pictures(), cover: cover() }));
    expect(metas(opf, 'schema:accessMode')).toEqual(['textual', 'visual']);
    expect(metas(opf, 'schema:accessibilityFeature')).toEqual(['structuralNavigation', 'tableOfContents', 'readingOrder', 'alternativeText']);
    expect(metas(opf, 'schema:accessibilitySummary')).toEqual([`${summary} Pictures have text descriptions.`]);
  });

  it('with pictures that are all decoration: visual, no alternativeText, the sentence about decoration', () => {
    const i = input([scene('a')], { a: `Words.\n\n${line(MAP, 'png', '')}` });
    const opf = opfOf(build(i, { pictures: pictures() }));
    expect(metas(opf, 'schema:accessMode')).toEqual(['textual', 'visual']);
    expect(metas(opf, 'schema:accessibilityFeature')).toEqual(['structuralNavigation', 'tableOfContents', 'readingOrder']);
    expect(metas(opf, 'schema:accessibilitySummary')).toEqual([`${summary} Its pictures are decoration and have no descriptions.`]);
  });
});

describe('buildEpub: contents, landmarks and the NCX', () => {
  it('the contents list every chapter, chapters nested under their part, with working links', () => {
    const nav = new DOMParser().parseFromString(text(build(full(), { pictures: pictures(), cover: cover() }), 'OEBPS/nav.xhtml'), 'application/xhtml+xml');
    const toc = [...nav.getElementsByTagName('nav')].find((n) => n.getAttribute('epub:type') === 'toc')!;
    expect(toc.getElementsByTagName('h1')[0]!.textContent).toBe('Innehåll');
    const entries = (ol: Element): unknown[] =>
      [...ol.children].map((li) => {
        const a = li.getElementsByTagName('a')[0]!;
        const sub = [...li.children].find((c) => c.localName === 'ol');
        return sub ? [a.textContent, a.getAttribute('href'), entries(sub)] : [a.textContent, a.getAttribute('href')];
      });
    expect(entries([...toc.children].find((c) => c.localName === 'ol')!)).toEqual([
      ['Before it all.', 'ch-intro.xhtml'],
      [
        'Book One',
        'ch-p1.xhtml',
        [
          ['Arrival', 'ch-c1.xhtml'],
          ['Departure', 'ch-c2.xhtml'],
        ],
      ],
      ['Book Two', 'ch-p2.xhtml', [['Return', 'ch-c3.xhtml']]],
    ]);
  });

  it('landmarks, hidden, with English names: cover, title page, copyright, dedication, contents, start of the book', () => {
    const nav = new DOMParser().parseFromString(text(build(full(), { pictures: pictures(), cover: cover() }), 'OEBPS/nav.xhtml'), 'application/xhtml+xml');
    const landmarks = [...nav.getElementsByTagName('nav')].find((n) => n.getAttribute('epub:type') === 'landmarks')!;
    expect(landmarks.hasAttribute('hidden')).toBe(true);
    expect([...landmarks.getElementsByTagName('a')].map((a) => [a.getAttribute('epub:type'), a.getAttribute('href'), a.textContent])).toEqual([
      ['cover', 'cover.xhtml', 'Cover'],
      ['titlepage', 'front-title.xhtml', 'Title page'],
      ['copyright-page', 'front-copyright.xhtml', 'Copyright'],
      ['dedication', 'front-dedication.xhtml', 'Dedication'],
      ['toc', 'nav.xhtml#toc', 'Contents'],
      ['bodymatter', 'ch-intro.xhtml', 'Start of the book'],
    ]);
  });

  it('the NCX: the identifier, the title, depth 2 for parts, the same entries in play order', () => {
    const ncx = xml(text(build(full(), { pictures: pictures(), cover: cover() }), 'OEBPS/toc.ncx'));
    const head = (name: string) => [...ncx.getElementsByTagName('meta')].find((m) => m.getAttribute('name') === name)!.getAttribute('content');
    expect(head('dtb:uid')).toBe(IDENTIFIER);
    expect(head('dtb:depth')).toBe('2');
    expect(ncx.getElementsByTagName('docTitle')[0]!.textContent).toBe('The Salt Road');
    expect([...ncx.getElementsByTagName('navPoint')].map((p) => [p.getAttribute('playOrder'), p.getElementsByTagName('text')[0]!.textContent])).toEqual([
      ['1', 'Before it all.'],
      ['2', 'Book One'],
      ['3', 'Arrival'],
      ['4', 'Departure'],
      ['5', 'Book Two'],
      ['6', 'Return'],
    ]);
    const flat = xml(text(build(sample()), 'OEBPS/toc.ncx'));
    expect([...flat.getElementsByTagName('meta')].find((m) => m.getAttribute('name') === 'dtb:depth')!.getAttribute('content')).toBe('1');
  });
});

describe('buildEpub: pages and pictures', () => {
  it('the cover: its own first page with the cover’s description, one file and one item when the text uses it too', () => {
    const bytes = build(full(), { pictures: pictures(), cover: cover() });
    const page = text(bytes, 'OEBPS/cover.xhtml');
    expect(page).toContain(`<img src="images/${COVER}.jpg" alt="A ship in fog" width="1600" height="2400"/>`);
    const opf = opfOf(bytes);
    const items = [...opf.getElementsByTagName('item')].filter((i) => i.getAttribute('href') === `images/${COVER}.jpg`);
    expect(items.map((i) => [i.getAttribute('id'), i.getAttribute('properties')])).toEqual([[`img-${COVER}`, 'cover-image']]);
    expect(text(bytes, 'OEBPS/ch-c3.xhtml')).toContain(`<img src="images/${COVER}.jpg" alt="The ship"`);
  });

  it('a cover with no description is "Cover of <title>"', () => {
    const bytes = build(sample(), { cover: { ...cover(), description: '  ' } });
    expect(text(bytes, 'OEBPS/cover.xhtml')).toContain('alt="Cover of The Salt Road"');
    expect(Object.keys(files(bytes))).toContain(`OEBPS/images/${COVER}.jpg`);
  });

  it('a picture whose bytes are not here is left out whole: no img, no caption, no item, no file', () => {
    const i = input([scene('a')], { a: `Words.\n\n${line(HERON, 'jpg', 'A heron', 'At dawn')}` });
    const bytes = build(i);
    expect(text(bytes, 'OEBPS/ch-a.xhtml')).not.toContain('<figure');
    expect(text(bytes, 'OEBPS/ch-a.xhtml')).not.toContain('At dawn');
    expect(text(bytes, 'OEBPS/content.opf')).not.toContain(HERON);
    expect(metas(opfOf(bytes), 'schema:accessMode')).toEqual(['textual']);
  });

  it('chapter and page files: the stylesheet, epub:type with its namespace, the book’s language, a title', () => {
    const bytes = build(full(), { pictures: pictures(), cover: cover() });
    const ch = text(bytes, 'OEBPS/ch-c1.xhtml');
    expect(ch).toContain('xmlns:epub="http://www.idpf.org/2007/ops" lang="sv" xml:lang="sv"');
    expect(ch).toContain('<title>Arrival</title>');
    expect(ch).toContain('<link rel="stylesheet" type="text/css" href="style.css"/>');
    expect(ch).toContain('<section id="ch-c1" class="chapter" epub:type="chapter" role="doc-chapter">');
    expect(text(bytes, 'OEBPS/ch-p1.xhtml')).toContain('epub:type="part" role="doc-part"');
    expect(text(bytes, 'OEBPS/back-about.xhtml')).toContain('<h1 id="back-about-heading">Om författaren</h1>');
    expect(text(bytes, 'OEBPS/front-title.xhtml')).toContain('<p class="publisher">Small Press</p>');
  });

  it('an e-book needs a chapter', () => {
    const book = buildBook(smallest(), OPTS);
    expect(() => buildEpub({ ...book, chapters: [] }, {}, new Map(), { identifier: IDENTIFIER, modified: MODIFIED })).toThrow();
  });
});

describe('buildEpub: the language is always a well-formed tag', () => {
  it('languageTag: case made canonical; anything not well-formed is null', () => {
    expect(languageTag('EN-gb')).toBe('en-GB');
    expect(languageTag('pt-BR')).toBe('pt-BR');
    expect(languageTag('zh-hant-tw')).toBe('zh-Hant-TW');
    expect(languageTag('sr-Latn')).toBe('sr-Latn');
    expect(languageTag('es-419')).toBe('es-419');
    expect(languageTag('de-CH-1901')).toBe('de-CH-1901');
    expect(languageTag('en-US-u-ca-gregory')).toBe('en-US-u-ca-gregory');
    expect(languageTag('is')).toBe('is');
    for (const bad of ['en-12', 'e', 'en-GB-x', 'en--GB', 'en-GB-', '', 'en_GB', 'en-ab-cd-ef', '12']) expect(languageTag(bad), bad).toBeNull();
  });

  it('the book’s language is written canonical; one that is not well-formed becomes en', () => {
    const upper = build(smallest(), { book: { language: 'EN-gb' } });
    expect(text(upper, 'OEBPS/content.opf')).toContain('<dc:language>en-GB</dc:language>');
    expect(checkEpub(upper)).toEqual([]);
    const bad = build(smallest(), { book: { language: 'en-12' } });
    expect(text(bad, 'OEBPS/content.opf')).toContain('<dc:language>en</dc:language>');
    expect(text(bad, 'OEBPS/ch-a.xhtml')).toContain('lang="en" xml:lang="en"');
    expect(checkEpub(bad)).toEqual([]);
  });
});

describe('buildEpub: the same input gives the same bytes (constraint 3)', () => {
  const ZONES = ['UTC', 'America/Los_Angeles', 'Europe/Stockholm', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
  const before = process.env.TZ;
  afterAll(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });

  it('two builds are byte-equal', () => {
    const a = build(full(), { pictures: pictures(), cover: cover() });
    const b = build(full(), { pictures: pictures(), cover: cover() });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('builds in every time zone are byte-equal', () => {
    const out = ZONES.map((zone) => {
      process.env.TZ = zone;
      return Buffer.from(build(full(), { pictures: pictures(), cover: cover() })).toString('base64');
    });
    for (const o of out) expect(o).toBe(out[0]);
  });
});

describe('bookIdentifier (F5)', () => {
  const expected = (text: string) => {
    const h = createHash('sha256').update(text).digest().subarray(0, 16);
    h[6] = (h[6]! & 0x0f) | 0x80;
    h[8] = (h[8]! & 0x3f) | 0x80;
    const hex = h.toString('hex');
    return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };

  it('a version 8 UUID made from the book’s id, and from the part’s too for one part', async () => {
    expect(await bookIdentifier('abcdefghijkl', null)).toBe(expected('inkcomplete:abcdefghijkl'));
    expect(await bookIdentifier('abcdefghijkl', 'mnopqrstuvwx')).toBe(expected('inkcomplete:abcdefghijkl:mnopqrstuvwx'));
    expect(await bookIdentifier('abcdefghijkl', null)).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await bookIdentifier('abcdefghijkl', null)).not.toBe(await bookIdentifier('abcdefghijkm', null));
  });
});

describe('the e-book’s stylesheet', () => {
  const css = EPUB_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  it('sets no typeface, no font size and no colour, so the reader’s settings and night mode rule', () => {
    expect(css).not.toMatch(/font-family|font-size|\bfont\s*:|@font-face/);
    expect(css).not.toMatch(/(^|[^-])color\s*:|background/);
    expect(css).not.toMatch(/\d(px|pt|pc|cm|mm|in)\b/);
  });

  it('keeps every space typed, indents paragraphs but the first, centres scene breaks, fits pictures, breaks before chapters', () => {
    expect(css).toMatch(/p\s*\{[^}]*white-space:\s*pre-wrap/);
    expect(css).toMatch(/p\s*\{[^}]*text-indent:\s*1\.5em/);
    expect(css).toMatch(/p\.first\s*\{[^}]*text-indent:\s*0/);
    // The stars are text in the page (T3 review m2), so the stylesheet only centres them.
    expect(css).not.toMatch(/::after|content\s*:/);
    expect(css).toMatch(/p\.scene-break\s*\{[^}]*text-align:\s*center[^}]*text-indent:\s*0/);
    expect(css).toMatch(/img\s*\{[^}]*max-width:\s*100%[^}]*height:\s*auto/);
    expect(css).toMatch(/section\.chapter,\s*section\.part\s*\{[^}]*page-break-before:\s*always/);
  });

  it('the cover fits one screen: never taller than it, never wider, its shape kept (T3 review m1)', () => {
    expect(css).toMatch(/\.cover img\s*\{[^}]*max-height:\s*100vh/);
    expect(css).toMatch(/\.cover img\s*\{[^}]*width:\s*auto/);
    expect(css).toMatch(/img\s*\{[^}]*max-width:\s*100%[^}]*height:\s*auto/);
  });

  it('a scene break in a chapter file is the three stars as text, not an empty rule (T3 review m2)', () => {
    const chapter = text(build(sample()), 'OEBPS/ch-c1.xhtml');
    expect(chapter).toContain('<p class="scene-break" role="separator">* * *</p>');
    expect(chapter).not.toContain('<hr');
  });

  it('is the e-book’s style.css', () => {
    expect(text(build(smallest()), 'OEBPS/style.css')).toBe(EPUB_CSS);
  });
});

describe('details reach the e-book only through detailsOf', () => {
  it('a hand-edited language that is no language code is ignored', () => {
    const i = input([scene('a')], { a: 'Words.' }, { language: 'not a code' });
    const d: BookDetails = detailsOf(i.manifest);
    expect(d.language).toBeUndefined();
    expect(text(build(i), 'OEBPS/content.opf')).toContain('<dc:language>en-GB</dc:language>');
  });
});

// ---- lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5) ----

describe('lists, strike-through and underline in the e-book', () => {
  const LIST_BODY = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';
  const book = () => input([folder('c1', 'Lists', [scene('a')], 'chapter')], { a: LIST_BODY });

  it('the chapter document holds the nested lists, s and u, and the book passes the checks of section H', () => {
    const bytes = build(book());
    expect(checkEpub(bytes, { identifier: IDENTIFIER, modified: MODIFIED, cover: false })).toEqual([]);
    const chapterFile = Object.keys(files(bytes)).find((n) => n.startsWith('OEBPS/ch-') && n.endsWith('.xhtml'))!;
    const page = text(bytes, chapterFile);
    expect(page).toContain('<p class="first">Intro.</p>\n<ol><li>one <s>two</s><ul><li><u>three</u></li></ul></li><li>four</li></ol>\n<p>After.</p>\n');
    const doc = new DOMParser().parseFromString(page, 'application/xhtml+xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('the CSS has rules for ol, ul and li: the writer’s spaces kept, no paragraph indent in an item', () => {
    expect(EPUB_CSS).toContain('section ol, section ul { margin: 0.5em 0; padding-left: 2em; }');
    expect(EPUB_CSS).toContain('li ol, li ul { margin: 0; padding-left: 1.5em; }');
    expect(EPUB_CSS).toContain('li { white-space: pre-wrap; }');
    expect(EPUB_CSS).toContain('ol + p, ul + p { text-indent: 0; }');
  });
});
