// The XHTML renderer (step 9, preflight F17). Every output is parsed as application/xhtml+xml, as
// an e-reader does; the first test proves the check itself catches a broken document. The seeded
// property tests generate awkward text and whole books: XHTML_RUNS=5000 runs more, XHTML_SEED picks
// another seed.
import { describe, expect, it } from 'vitest';
import { buildBook, type BookPage, type Chapter } from './book';
import { xmlSafe } from './docx';
import type { Block, Inline, ManuscriptInput } from './manuscript';
import { renderChapter, renderContents, renderPage, wrapDocument, type RenderContext } from './xhtml';
import { createManifest } from '../project/manifest';
import type { BinderNode, FolderLevel, SceneMeta } from '../project/types';

/** The parsed document, or the parser's error text. */
function parse(xml: string): { doc: Document; error: string | null } {
  const doc = new DOMParser().parseFromString(xml, 'application/xhtml+xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  return { doc, error: err ? (err.textContent ?? 'parsererror') : null };
}

/** Text as a reader gets it: a `br` is a line end. */
function textOf(node: Node): string {
  if (node.nodeType === 3) return (node as Text).data;
  if (node.nodeType === 1 && (node as Element).localName === 'br') return '\n';
  return [...node.childNodes].map(textOf).join('');
}

const PICTURES: RenderContext['picture'] = (id, ext) => (id === 'gone' ? null : { href: `images/${id}.${ext}`, width: 640, height: 480 });
const EPUB: RenderContext = { picture: PICTURES, headingBase: 1, epubTypes: true };
const PRINT: RenderContext = { picture: PICTURES, headingBase: 1, epubTypes: false };

const doc = (body: string, epubTypes = true) => wrapDocument('A “Book” & <more>', 'en-GB', body, { epubTypes, cssHref: 'style.css' });

const chapter = (blocks: Block[], over: Partial<Chapter> = {}): Chapter => ({ id: 'ch-c1', title: 'One', label: 'One', depth: 1, kind: 'chapter', blocks, ...over });
const para = (text: string, first = false, more: Partial<Inline> = {}): Block => ({ kind: 'para', runs: [{ text, ...more }], first });

describe('the well-formedness check', () => {
  it('catches a broken document (so it cannot pass vacuously)', () => {
    expect(parse('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>a</b></body></html>').error).not.toBeNull();
    expect(parse('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>&nbsp;</p></body></html>').error).not.toBeNull();
    expect(parse('<html xmlns="http://www.w3.org/1999/xhtml"><body><br></body></html>').error).not.toBeNull();
    expect(parse('<html xmlns="http://www.w3.org/1999/xhtml"><body><section epub:type="chapter"/></body></html>').error).not.toBeNull();
    expect(parse('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>fine</p></body></html>').error).toBeNull();
  });
});

describe('wrapDocument', () => {
  it('an XHTML document: XML declaration, namespace, lang and xml:lang on the root, a title, the stylesheet', () => {
    const xml = doc('<p>Hi</p>');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n')).toBe(true);
    const { doc: d, error } = parse(xml);
    expect(error).toBeNull();
    const root = d.documentElement;
    expect(root.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
    expect(root.getAttribute('lang')).toBe('en-GB');
    expect(root.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'lang')).toBe('en-GB');
    expect(d.getElementsByTagName('title')[0]!.textContent).toBe('A “Book” & <more>');
    expect(d.getElementsByTagName('link')[0]!.getAttribute('href')).toBe('style.css');
    expect(xml).toContain('xmlns:epub="http://www.idpf.org/2007/ops"');
  });

  it('without epubTypes: no epub namespace; without cssHref: no link', () => {
    const xml = wrapDocument('T', 'sv', '<p>Hej</p>', {});
    expect(xml).not.toContain('xmlns:epub');
    expect(xml).not.toContain('<link');
    expect(parse(xml).error).toBeNull();
  });
});

describe('renderChapter', () => {
  it('in the e-book a scene break is real text with the break’s role, so a reader that ignores the stylesheet still shows it (T3 review m2)', () => {
    const html = renderChapter(chapter([para('A.', true), { kind: 'break' }, para('C.', true)]), { ...EPUB, sceneBreakText: true });
    expect(html).toContain('<p class="first">A.</p>\n<p class="scene-break" role="separator">* * *</p>\n<p class="first">C.</p>');
    expect(html).not.toContain('<hr');
    expect(parse(doc(html, true)).error).toBeNull();
  });

  it('a titled chapter: a section with its id, one h1, paragraphs with class first after a heading or break, the scene break', () => {
    const html = renderChapter(chapter([para('A.', true), para('B.'), { kind: 'break' }, para('C.', true)]), PRINT);
    expect(html).toBe('<section id="ch-c1" class="chapter">\n<h1>One</h1>\n<p class="first">A.</p>\n<p>B.</p>\n<hr class="scene-break"/>\n<p class="first">C.</p>\n</section>\n');
    expect(parse(doc(html, false)).error).toBeNull();
  });

  it('epub:type and the ARIA role only where one exists: chapter, part', () => {
    expect(renderChapter(chapter([para('A.', true)]), EPUB)).toContain('<section id="ch-c1" class="chapter" epub:type="chapter" role="doc-chapter">');
    expect(renderChapter(chapter([para('A.', true)], { kind: 'part' }), EPUB)).toContain('<section id="ch-c1" class="part" epub:type="part" role="doc-part">');
    expect(renderChapter(chapter([para('A.', true)]), PRINT)).not.toContain('epub:type');
  });

  it('a chapter with no title has no heading; its section is labelled with its label', () => {
    const html = renderChapter(chapter([para('Words & more.', true)], { title: null, label: 'Words & more.' }), EPUB);
    expect(html).toContain('aria-label="Words &amp; more."');
    expect(html).not.toContain('<h1');
    expect(parse(doc(html)).error).toBeNull();
  });

  it('a heading or scene title that shows nothing prints no heading at all (T3 review m8)', () => {
    const html = renderChapter(
      chapter([{ kind: 'heading', depth: 2, text: '\u200B' }, para('A.', true), { kind: 'sceneTitle', depth: 3, text: '\u0001\u00AD' }, para('B.', true), { kind: 'heading', depth: 2, text: 'Real' }]),
      EPUB,
    );
    expect(html).not.toMatch(/<h\d[^>]*>\s*<\/h\d>/);
    expect(html.match(/<h\d/g)).toHaveLength(2);
    expect(html).toContain('<h2>Real</h2>');
  });

  it('headings nest from headingBase and never skip a level downward', () => {
    const blocks: Block[] = [
      { kind: 'sceneTitle', depth: 2, text: 'Dawn' },
      para('A.', true),
      { kind: 'heading', depth: 2, text: 'Section' },
      { kind: 'sceneTitle', depth: 3, text: 'Dusk' },
      para('B.', true),
    ];
    const one = renderChapter(chapter(blocks), EPUB);
    expect(one.match(/<h\d/g)).toEqual(['<h1', '<h2', '<h2', '<h3']);
    const two = renderChapter(chapter(blocks), { ...EPUB, headingBase: 2 });
    expect(two.match(/<h\d/g)).toEqual(['<h2', '<h3', '<h3', '<h4']);
    // A chapter inside a part: its scene titles (depth 3) come straight under its own heading.
    const inner = renderChapter(chapter([{ kind: 'sceneTitle', depth: 3, text: 'T' }, para('A.', true)], { depth: 2 }), EPUB);
    expect(inner.match(/<h\d/g)).toEqual(['<h1', '<h2']);
    // An untitled chapter starting with a deep heading does not jump to it.
    const untitled = renderChapter(chapter([{ kind: 'sceneTitle', depth: 3, text: 'T' }, para('A.', true)], { title: null, label: 'T' }), EPUB);
    expect(untitled.match(/<h\d/g)).toEqual(['<h2']);
  });

  it('runs: italic as i, bold as b, a line end as br, a tab kept', () => {
    const html = renderChapter(
      chapter([{ kind: 'para', first: true, runs: [{ text: 'a\tb ' }, { text: 'it', italic: true }, { text: 'bo', bold: true }, { text: 'both\nnext', bold: true, italic: true }] }]),
      PRINT,
    );
    expect(html).toContain('<p class="first">a\tb <i>it</i><b>bo</b><b><i>both<br/>next</i></b></p>');
  });

  it('escapes & < > and quotes; no named entity but the five of XML; a non-breaking space is the character; forbidden characters removed', () => {
    const html = renderChapter(chapter([para('Tom & “Jerry” <b> \'x\' "y" ]]>  nbsp \u0001ctl ￿ &nbsp;', true)], { title: 'A < B & "C"' }), EPUB);
    expect(html).toContain('<h1>A &lt; B &amp; &quot;C&quot;</h1>');
    expect(html).toContain('Tom &amp; “Jerry” &lt;b&gt; &apos;x&apos; &quot;y&quot; ]]&gt;  nbsp ctl  &amp;nbsp;');
    expect(html.match(/&[a-z]+;/g)?.every((e) => ['&amp;', '&lt;', '&gt;', '&quot;', '&apos;'].includes(e))).toBe(true);
    const { doc: d, error } = parse(doc(html));
    expect(error).toBeNull();
    expect(textOf(d.getElementsByTagName('p')[0]!)).toBe('Tom & “Jerry” <b> \'x\' "y" ]]>  nbsp ctl  &nbsp;');
  });

  it('pictures: figure, img with alt, size and a closed tag, figcaption only with a caption; decoration gets alt="" and role presentation', () => {
    const html = renderChapter(
      chapter([
        { kind: 'picture', id: 'abc', ext: 'jpg', description: 'A heron & a "gull"', caption: 'At dawn <low>', scene: 's' },
        { kind: 'picture', id: 'def', ext: 'png', description: '', scene: 's' },
        para('After.', true),
      ]),
      EPUB,
    );
    expect(html).toContain('<figure><img src="images/abc.jpg" alt="A heron &amp; a &quot;gull&quot;" width="640" height="480"/><figcaption>At dawn &lt;low&gt;</figcaption></figure>');
    expect(html).toContain('<figure><img src="images/def.png" alt="" role="presentation" width="640" height="480"/></figure>');
    expect(parse(doc(html)).error).toBeNull();
  });

  it('a picture whose bytes are not here is left out whole, caption and all', () => {
    const html = renderChapter(chapter([{ kind: 'picture', id: 'gone', ext: 'jpg', description: 'Lost', caption: 'Its caption', scene: 's' }, para('After.', true)]), EPUB);
    expect(html).not.toContain('figure');
    expect(html).not.toContain('Its caption');
    expect(html).toContain('<p class="first">After.</p>');
  });

  it('a picture with no size known has no width or height', () => {
    const html = renderChapter(chapter([{ kind: 'picture', id: 'abc', ext: 'jpg', description: 'D', scene: 's' }]), { ...EPUB, picture: (id, ext) => ({ href: `x/${id}.${ext}` }) });
    expect(html).toContain('<img src="x/abc.jpg" alt="D"/>');
  });
});

describe('renderPage', () => {
  const pages: BookPage[] = [
    { role: 'title', id: 'front-title', title: 'The Salt & Road', subtitle: 'A Novel', author: 'Ann <Writer>', publisher: 'Salt Press' },
    { role: 'copyright', id: 'front-copyright', notice: '© 2026 Ann.\nAll rights reserved.', isbn: 'ISBN 978-0-306-40615-7' },
    { role: 'dedication', id: 'front-dedication', text: 'For R.\nand the river' },
    { role: 'about', id: 'back-about', heading: 'About the author', paragraphs: ['Ann lives by the sea.\nShe swims.', 'Her first book.'] },
  ];

  it('each page is a section with its id; plain text with line ends kept', () => {
    const [title, copyright, dedication, about] = pages.map((p) => renderPage(p, EPUB));
    expect(title).toBe(
      '<section id="front-title" class="titlepage" epub:type="titlepage">\n<h1 class="title">The Salt &amp; Road</h1>\n<p class="subtitle">A Novel</p>\n<p class="author">Ann &lt;Writer&gt;</p>\n<p class="publisher">Salt Press</p>\n</section>\n',
    );
    expect(copyright).toBe('<section id="front-copyright" class="copyright" epub:type="copyright-page">\n<p>© 2026 Ann.<br/>All rights reserved.</p>\n<p>ISBN 978-0-306-40615-7</p>\n</section>\n');
    expect(dedication).toBe('<section id="front-dedication" class="dedication" epub:type="dedication" role="doc-dedication">\n<p>For R.<br/>and the river</p>\n</section>\n');
    expect(about).toBe(
      '<section id="back-about" class="about" aria-labelledby="back-about-heading">\n<h1 id="back-about-heading">About the author</h1>\n<p>Ann lives by the sea.<br/>She swims.</p>\n<p>Her first book.</p>\n</section>\n',
    );
    for (const html of [title, copyright, dedication, about]) expect(parse(doc(html!)).error).toBeNull();
  });

  it('for print: no epub:type and no role; the heading level follows headingBase', () => {
    const html = pages.map((p) => renderPage(p, { ...PRINT, headingBase: 2 })).join('');
    expect(html).not.toContain('epub:type');
    expect(html).not.toContain('role=');
    expect(html).toContain('<h2 class="title">');
    expect(html).toContain('<h2 id="back-about-heading">');
  });

  it('a title page with only the title; a copyright page with only the ISBN', () => {
    expect(renderPage({ role: 'title', id: 'front-title', title: 'T' }, PRINT)).toBe('<section id="front-title" class="titlepage">\n<h1 class="title">T</h1>\n</section>\n');
    expect(renderPage({ role: 'copyright', id: 'front-copyright', isbn: 'ISBN 1' }, PRINT)).toBe('<section id="front-copyright" class="copyright">\n<p>ISBN 1</p>\n</section>\n');
  });
});

describe('renderContents', () => {
  it('a nav with the heading and one ol, nested one level, every entry a link with text', () => {
    const html = renderContents(
      'Innehåll',
      [
        { id: 'ch-p', label: 'Part & One', children: [{ id: 'ch-a', label: 'A', children: [] }] },
        { id: 'ch-b', label: 'B', children: [] },
      ],
      { href: (id) => `${id}.xhtml`, epubTypes: true, headingBase: 1 },
    );
    expect(html).toBe(
      '<nav id="toc" class="contents" epub:type="toc" role="doc-toc" aria-labelledby="toc-heading">\n<h1 id="toc-heading">Innehåll</h1>\n<ol>\n<li><a href="ch-p.xhtml">Part &amp; One</a>\n<ol>\n<li><a href="ch-a.xhtml">A</a></li>\n</ol>\n</li>\n<li><a href="ch-b.xhtml">B</a></li>\n</ol>\n</nav>\n',
    );
    expect(parse(doc(html)).error).toBeNull();
    const print = renderContents('Contents', [{ id: 'ch-b', label: 'B', children: [] }], { href: (id) => `#${id}`, epubTypes: false, headingBase: 1 });
    expect(print).not.toContain('epub:type');
    expect(print).toContain('<a href="#ch-b">B</a>');
  });
});

// ---------------------------------------------------------------------------------------------
// Seeded property tests (no library: a small generator, as the editor's property test does).

const RUNS = Number(process.env.XHTML_RUNS ?? 200);
const SEED = Number(process.env.XHTML_SEED ?? 9001);

/** mulberry32: a small seeded generator. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Awkward pieces of text: markup, entities, CDATA ends, emoji, right-to-left, combining marks, spaces, controls, lone surrogates. */
const PIECES = [
  'word', ' ', '  ', '\t', '\n', '&', '<', '>', '"', "'", ']]>', '<![CDATA[', '<!--', '-->', '&amp;', '&nbsp;', '&#38;', '<b>', '</p>', '<br>',
  '🌊', '👩‍👩‍👧', 'שלום', 'مرحبا', 'é', 'ạ̈', ' ', ' ', '​', '‮', 'ß', '漢字', '“', '”', '—', '…',
  '\u0000', '\u0001', '\u001F', '\r', '\r\n', '￾', '￿', '\uD800', '\uDC00', '\u0085', '{', '}', '*', '_', '\\', '#', 'xmlns="x"', 'epub:type',
];

function text(r: () => number, max = 12): string {
  let s = '';
  const n = 1 + Math.floor(r() * max);
  for (let i = 0; i < n; i++) s += PIECES[Math.floor(r() * PIECES.length)];
  return s;
}

/** The text a reader gets from a run: what XML can carry. */
const expected = (t: string) => xmlSafe(t);

describe('property: awkward text always gives well-formed XHTML whose text equals the input', () => {
  it(`${RUNS} generated chapters and pages (seed ${SEED})`, () => {
    const r = prng(SEED);
    for (let run = 0; run < RUNS; run++) {
      const paras: Inline[][] = [];
      const blocks: Block[] = [];
      const n = 1 + Math.floor(r() * 6);
      for (let i = 0; i < n; i++) {
        const k = r();
        if (k < 0.15) blocks.push({ kind: 'break' });
        else if (k < 0.25) blocks.push({ kind: 'sceneTitle', depth: r() < 0.5 ? 2 : 3, text: text(r, 4) });
        else if (k < 0.32) blocks.push({ kind: 'heading', depth: (1 + Math.floor(r() * 3)) as 1 | 2 | 3, text: text(r, 4) });
        else if (k < 0.42) blocks.push({ kind: 'picture', id: r() < 0.2 ? 'gone' : 'pic', ext: 'jpg', description: r() < 0.3 ? '' : text(r, 4), ...(r() < 0.5 ? { caption: text(r, 4) } : {}), scene: 's' });
        else {
          const runs: Inline[] = [];
          const m = 1 + Math.floor(r() * 4);
          for (let j = 0; j < m; j++) runs.push({ text: text(r), ...(r() < 0.3 ? { italic: true } : {}), ...(r() < 0.3 ? { bold: true } : {}) });
          paras.push(runs);
          blocks.push({ kind: 'para', runs, first: r() < 0.5 });
        }
      }
      const titled = r() < 0.7;
      const ch: Chapter = { id: 'ch-x', title: titled ? text(r, 4) : null, label: text(r, 3), depth: r() < 0.5 ? 1 : 2, kind: r() < 0.2 ? 'part' : 'chapter', blocks };
      const page: BookPage = { role: 'about', id: 'back-about', heading: text(r, 3), paragraphs: [text(r), text(r)] };
      const ctx = r() < 0.5 ? EPUB : PRINT;
      const body = renderChapter(ch, ctx) + renderPage(page, ctx) + renderPage({ role: 'dedication', id: 'front-dedication', text: text(r) }, ctx);
      const xml = wrapDocument(text(r, 3), 'en', body, { epubTypes: ctx.epubTypes });
      const { doc: d, error } = parse(xml);
      if (error) throw new Error(`run ${run} (seed ${SEED}): not well-formed: ${error}\n${JSON.stringify(xml)}`);

      // Text equality: every paragraph of the chapter, in order; the chapter's title.
      const section = d.getElementsByTagName('section')[0]!;
      const ps = [...section.getElementsByTagName('p')];
      expect(ps.map(textOf), `run ${run}`).toEqual(paras.map((runs) => runs.map((x) => expected(x.text)).join('')));
      // (a title of spaces only is no title: the model never makes one, and the renderer gives it no heading)
      if (titled && ch.title!.trim()) expect(textOf(section.querySelector('h1')!), `run ${run}`).toBe(expected(ch.title!));
      else expect(section.querySelector('h1'), `run ${run}`).toBeNull();
      expect(d.getElementsByTagName('title')[0]!.textContent).not.toBeNull();
      // No named entity but the five of XML.
      for (const e of xml.match(/&[A-Za-z][A-Za-z0-9]*;/g) ?? []) expect(['&amp;', '&lt;', '&gt;', '&quot;', '&apos;']).toContain(e);
    }
  });
});

describe('property: generated books render to well-formed XHTML, every chapter and page', () => {
  const meta = (id: string, title: string): SceneMeta => ({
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
  const LEVELS: (FolderLevel | undefined)[] = ['act', 'part', 'chapter', 'section', undefined];

  function generate(r: () => number): ManuscriptInput {
    let n = 0;
    const bodies: Record<string, string> = {};
    const titles: Record<string, string> = {};
    const node = (depth: number): BinderNode => {
      const id = `n${String(n++).padStart(11, '0')}`;
      if (depth < 4 && r() < 0.35) {
        const kids = Array.from({ length: Math.floor(r() * 4) }, () => node(depth + 1));
        const level = LEVELS[Math.floor(r() * LEVELS.length)];
        const title = r() < 0.3 ? '' : text(r, 3);
        return level ? { id, type: 'folder', title, level, children: kids } : { id, type: 'folder', title, children: kids };
      }
      const item = () => text(r, 4).replace(/[\r\n]/g, ' ');
      const list = () => `<!-- list -->\n\n- ${item()}\n\n    1. ~~${item()}~~\n\n        - <u>${item()}</u>\n\n- ${item()}`;
      const paragraphs = Array.from({ length: Math.floor(r() * 4) }, () => (r() < 0.1 ? `![${text(r, 2)}](images/abcdefghijkl.jpg "${r() < 0.5 ? 'cap' : ''}")` : r() < 0.15 ? list() : text(r)));
      bodies[id] = paragraphs.join('\n\n');
      titles[id] = r() < 0.5 ? text(r, 3) : '';
      return { id, type: 'scene' };
    };
    const binder = Array.from({ length: 1 + Math.floor(r() * 5) }, () => node(1));
    const details = r() < 0.5 ? { subtitle: text(r, 3), author: text(r, 3), copyright: text(r), dedication: text(r), aboutAuthor: `${text(r)}\n\n${text(r)}`, aboutHeading: text(r, 2), publisher: text(r, 2), isbn: text(r, 2) } : undefined;
    const manifest = { ...createManifest(text(r, 3).trim() || 'T', 'novel'), binder, ...(details ? { details } : {}) };
    const ids = Object.keys(bodies);
    return { manifest, index: ids.map((id) => ({ id, page: 'text' as const })), scenes: ids.map((id) => ({ meta: meta(id, titles[id]!), body: bodies[id]! })) };
  }

  it(`${RUNS} generated books (seed ${SEED})`, () => {
    const r = prng(SEED + 1);
    for (let run = 0; run < RUNS; run++) {
      const input = generate(r);
      const book = buildBook(input, { sceneTitles: r() < 0.5, fallbackLanguage: 'en-GB' });
      const files = [
        ...book.front.map((p) => renderPage(p, EPUB)),
        ...book.chapters.map((c) => renderChapter(c, EPUB)),
        ...book.back.map((p) => renderPage(p, EPUB)),
      ];
      for (const body of files) {
        const { error } = parse(wrapDocument(book.title, book.language, body, { epubTypes: true }));
        if (error) throw new Error(`run ${run} (seed ${SEED + 1}): not well-formed: ${error}\n${JSON.stringify(body)}`);
      }
      // Print: the whole book in one document; ids unique within it.
      const all = book.front.map((p) => renderPage(p, PRINT)).join('') + book.chapters.map((c) => renderChapter(c, PRINT)).join('') + book.back.map((p) => renderPage(p, PRINT)).join('');
      const { doc: d, error } = parse(wrapDocument(book.title, book.language, all, {}));
      if (error) throw new Error(`run ${run}: print document not well-formed: ${error}`);
      const ids = [...d.querySelectorAll('[id]')].map((e) => e.id);
      expect(new Set(ids).size, `run ${run}`).toBe(ids.length);
      for (const c of book.chapters) expect(c.label.trim(), `run ${run}`).not.toBe('');
    }
  });
});

// ---- lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5) ----

describe('lists, strike-through and underline', () => {
  const LIST_BODY = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';
  const blocksOf = (body: string) => buildBook({ manifest: { ...createManifest('T', 'novel'), binder: [{ id: 's1', type: 'scene' }] }, index: [{ id: 's1', page: 'text' }], scenes: [{ meta: { id: 's1', title: '', synopsis: '', status: 'first-draft', pov: '', place: '', wordTarget: null, updated: '2026-12-07T00:00:00.000Z', facts: [], factsEdited: [] }, body }] }, { sceneTitles: false, fallbackLanguage: 'en' }).chapters[0]!.blocks;

  it('renders nested lists, s and u', () => {
    for (const ctx of [EPUB, PRINT]) {
      const html = renderChapter(chapter(blocksOf(LIST_BODY)), ctx);
      expect(html).toContain('<p class="first">Intro.</p>\n<ol><li>one <s>two</s><ul><li><u>three</u></li></ul></li><li>four</li></ol>\n<p>After.</p>\n');
      expect(parse(doc(html, ctx.epubTypes)).error).toBeNull();
    }
  });

  it('s and u sit inside i and b', () => {
    const html = renderChapter(chapter([para('x', true, { bold: true, italic: true, strike: true, underline: true })]), PRINT);
    expect(html).toContain('<p class="first"><b><i><s><u>x</u></s></i></b></p>');
  });

  it('two lists that meet stay two: a second numbered list is its own ol, starting again at 1', () => {
    const html = renderChapter(chapter(blocksOf('<!-- list -->\n\n1. a\n\n2. b\n\n<!-- list -->\n\n1. c\n\n<!-- list -->\n\n- d\n\n<!-- list -->\n\n- e')), EPUB);
    expect(html).toContain('<ol><li>a</li><li>b</li></ol>\n<ol><li>c</li></ol>\n<ul><li>d</li></ul>\n<ul><li>e</li></ul>\n');
  });

  it('three levels, back out two at once, and a second list inside the same item', () => {
    const body = '<!-- list -->\n\n- a\n\n    1. b\n\n        - c\n\n- d\n\n    - e\n\n    1. f';
    const html = renderChapter(chapter(blocksOf(body)), EPUB);
    expect(html).toContain('<ul><li>a<ol><li>b<ul><li>c</li></ul></li></ol></li><li>d<ul><li>e</li></ul><ol><li>f</li></ol></li></ul>\n');
    expect(parse(doc(html)).error).toBeNull();
  });

  it('an item that comes deeper than the list allows (not made by the editor) opens one level only, so nothing is lost', () => {
    const html = renderChapter(
      chapter([
        { kind: 'para', runs: [{ text: 'deep' }], first: false, list: { level: 2, ordered: false, number: 1, list: 1 } },
        { kind: 'para', runs: [{ text: 'top' }], first: false, list: { level: 0, ordered: false, number: 1, list: 2 } },
      ]),
      EPUB,
    );
    expect(html).toContain('<ul><li>deep</li></ul>\n<ul><li>top</li></ul>\n');
  });

  it('an empty item is an empty li; text with markup characters is escaped in items too', () => {
    const html = renderChapter(chapter(blocksOf('<!-- list -->\n\n- \\<b> & “x”\n\n-\n\n- z')), EPUB);
    expect(html).toContain('<ul><li>&lt;b&gt; &amp; “x”</li><li></li><li>z</li></ul>\n');
  });
});
