import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildDocx, DOCX_PARTS, xmlSafe } from './docx';
import { buildManuscript, type Block, type ManuscriptInput } from './manuscript';
import { docxToBlocks } from '../io/importDocx';
import { splitManuscript } from '../io/splitManuscript';
import { mdToDoc, docToMd, escapeInline } from '../editor/markdown';
import { createManifest } from '../project/manifest';
import type { BinderNode, SceneMeta } from '../project/types';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const unzip = (bytes: Uint8Array) => unzipSync(bytes);
const part = (bytes: Uint8Array, name: string) => strFromU8(unzip(bytes)[name]!);

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror').length, xml.slice(0, 200)).toBe(0);
  return doc;
}

/** The paragraphs of document.xml: style and text (w:t, tabs as \t, breaks as \n). */
function paragraphs(bytes: Uint8Array): { style: string; text: string; bold: boolean[]; italic: boolean[]; pPr: string }[] {
  const doc = parse(part(bytes, 'word/document.xml'));
  return Array.from(doc.getElementsByTagNameNS(W, 'p')).map((p) => {
    const style = p.getElementsByTagNameNS(W, 'pStyle')[0]?.getAttributeNS(W, 'val') ?? '';
    let text = '';
    const bold: boolean[] = [];
    const italic: boolean[] = [];
    for (const r of Array.from(p.getElementsByTagNameNS(W, 'r'))) {
      for (const c of Array.from(r.childNodes) as Element[]) {
        if (c.localName === 't') text += c.textContent;
        else if (c.localName === 'tab') text += '\t';
        else if (c.localName === 'br') text += '\n';
      }
      bold.push(r.getElementsByTagNameNS(W, 'b').length > 0);
      italic.push(r.getElementsByTagNameNS(W, 'i').length > 0);
    }
    const pPr = p.getElementsByTagNameNS(W, 'pPr')[0];
    return { style, text, bold, italic, pPr: pPr ? new XMLSerializer().serializeToString(pPr) : '' };
  });
}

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

/** A book of chapters holding scenes. */
function novel(chapters: { title: string; scenes: { title: string; body: string }[] }[]): ManuscriptInput {
  let n = 0;
  const scenes: { meta: SceneMeta; body: string }[] = [];
  const binder: BinderNode[] = chapters.map((c, ci) => ({
    id: `c${ci}`,
    type: 'folder',
    title: c.title,
    level: 'chapter',
    children: c.scenes.map((s) => {
      const id = `s${n++}`;
      scenes.push({ meta: meta(id, s.title), body: s.body });
      return { id, type: 'scene' } as BinderNode;
    }),
  }));
  return { manifest: { ...createManifest('The Salt Road', 'novel'), binder }, index: scenes.map((s) => ({ id: s.meta.id, page: 'text' })), scenes };
}

const SAMPLE = novel([
  {
    title: 'The Crossing',
    scenes: [
      { title: 'Dawn', body: 'The river *dropped* overnight.\n\nShe said: **“Now.”**' },
      { title: 'Ford', body: 'Nobody spoke at the ford.' },
    ],
  },
  { title: 'Ashore', scenes: [{ title: 'Quay', body: 'Gulls & ropes <everywhere>.' }] },
]);

describe('buildDocx', () => {
  const bytes = buildDocx(buildManuscript(SAMPLE, { sceneTitles: false, author: 'A. Writer' }), { paper: 'a4', title: 'The Salt Road', author: 'A. Writer' });

  it('unzips to exactly the parts of a Word package, every one well-formed XML', () => {
    const files = unzip(bytes);
    expect(Object.keys(files)).toEqual([...DOCX_PARTS]);
    for (const name of DOCX_PARTS) parse(strFromU8(files[name]!));
  });

  it('content types and relationships name every part, and the document’s header', () => {
    const types = part(bytes, '[Content_Types].xml');
    for (const p of ['/word/document.xml', '/word/styles.xml', '/word/settings.xml', '/word/header1.xml', '/docProps/core.xml']) expect(types).toContain(`PartName="${p}"`);
    expect(types).toContain('Extension="rels"');
    const rels = parse(part(bytes, '_rels/.rels'));
    expect(Array.from(rels.getElementsByTagName('Relationship')).map((r) => r.getAttribute('Target'))).toEqual(['word/document.xml', 'docProps/core.xml']);
    const docRels = parse(part(bytes, 'word/_rels/document.xml.rels'));
    const targets = Object.fromEntries(Array.from(docRels.getElementsByTagName('Relationship')).map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
    expect(targets).toEqual({ rId1: 'styles.xml', rId2: 'settings.xml', rId3: 'header1.xml' });
    expect(part(bytes, 'word/document.xml')).toContain('<w:headerReference w:type="default" r:id="rId3"/>');
  });

  it('title page, Heading 1 per chapter, a centred break between scenes, first paragraphs marked', () => {
    expect(paragraphs(bytes).map((p) => [p.style, p.text])).toEqual([
      ['Title', 'The Salt Road'],
      ['Author', 'A. Writer'],
      ['Heading1', 'The Crossing'],
      ['FirstParagraph', 'The river dropped overnight.'],
      ['Normal', 'She said: “Now.”'],
      ['SceneBreak', '* * *'],
      ['FirstParagraph', 'Nobody spoke at the ford.'],
      ['Heading1', 'Ashore'],
      ['FirstParagraph', 'Gulls & ropes <everywhere>.'],
    ]);
  });

  it('bold and italic are w:b and w:i; XML characters are escaped', () => {
    const doc = part(bytes, 'word/document.xml');
    expect(doc).toContain('<w:r><w:rPr><w:i/><w:iCs/></w:rPr><w:t xml:space="preserve">dropped</w:t></w:r>');
    expect(doc).toContain('<w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">“Now.”</w:t>');
    expect(doc).toContain('Gulls &amp; ropes &lt;everywhere&gt;.');
    const quotes = buildDocx([{ kind: 'para', first: true, runs: [{ text: `"it's" a & b < c > d` }] }], { paper: 'a4', title: `Q "it's"` });
    expect(part(quotes, 'word/document.xml')).toContain('&quot;it&apos;s&quot; a &amp; b &lt; c &gt; d');
    expect(part(quotes, 'docProps/core.xml')).toContain('<dc:title>Q &quot;it&apos;s&quot;</dc:title>');
  });

  it('characters XML 1.0 forbids are removed; spaces at the ends of runs are kept; tabs are w:tab', () => {
    const odd = buildDocx(
      [{ kind: 'para', first: true, runs: [{ text: '  lead\u0001\u0008\u000b\u001f￾￿ \uD800x\uDC00 trail\tend  ' }, { text: ' bold ', bold: true }] }],
      { paper: 'a4', title: 'x' },
    );
    const doc = part(odd, 'word/document.xml');
    parse(doc);
    expect(paragraphs(odd)[0]!.text).toBe('  lead x trail\tend   bold ');
    expect(doc).toContain('<w:t xml:space="preserve">  lead x trail</w:t><w:tab/><w:t xml:space="preserve">end  </w:t>');
    expect(xmlSafe('a\u{1F600}b')).toBe('a\u{1F600}b'); // a pair is kept
  });

  it('Heading 1 starts a page; first paragraphs and breaks have no indent; Normal is the manuscript style', () => {
    const styles = parse(part(bytes, 'word/styles.xml'));
    const style = (id: string) => Array.from(styles.getElementsByTagNameNS(W, 'style')).find((s) => s.getAttributeNS(W, 'styleId') === id)!;
    const xml = (id: string) => new XMLSerializer().serializeToString(style(id));
    for (const id of ['Normal', 'Heading1', 'Heading2', 'Heading3', 'Title', 'Author', 'SceneBreak', 'FirstParagraph']) expect(style(id), id).toBeTruthy();
    expect(xml('Heading1')).toContain('pageBreakBefore');
    expect(xml('Heading1')).toContain('w:val="heading 1"'); // Word's own heading, for the navigation pane
    expect(xml('Heading1')).toContain('<w:outlineLvl w:val="0"/>');
    expect(xml('Normal')).toContain('<w:ind w:firstLine="720"/>');
    expect(xml('FirstParagraph')).toContain('<w:ind w:firstLine="0"/>');
    expect(xml('SceneBreak')).toContain('<w:jc w:val="center"/>');
    const all = part(bytes, 'word/styles.xml');
    expect(all).toContain('w:ascii="Times New Roman"');
    expect(all).toContain('<w:sz w:val="24"/>');
    expect(all).toContain('w:line="480"');
  });

  it("the page-number header uses Word's own Header style, not a second custom one (review M13)", () => {
    const styles = parse(part(bytes, 'word/styles.xml'));
    const header = Array.from(styles.getElementsByTagNameNS(W, 'style')).find((s) => s.getAttributeNS(W, 'styleId') === 'Header')!;
    expect(header.getElementsByTagNameNS(W, 'name')[0]!.getAttributeNS(W, 'val')).toBe('header');
    expect(header.hasAttributeNS(W, 'customStyle')).toBe(false);
  });

  it('a one-chapter export (no title page) does not start with an empty page', () => {
    const one = buildDocx(buildManuscript(SAMPLE, { sceneTitles: false, chapterId: 'c1' }), { paper: 'a4', title: 'x' });
    const ps = paragraphs(one);
    expect(ps[0]!.style).toBe('Heading1');
    expect(ps[0]!.pPr).toContain('<w:pageBreakBefore w:val="0"/>');
    // Later Heading 1s keep the style's page break.
    expect(paragraphs(bytes).filter((p) => p.style === 'Heading1').every((p) => !p.pPr.includes('w:val="0"'))).toBe(true);
  });

  it('after the title page a book without folders starts on a new page', () => {
    const loose = buildDocx(
      [{ kind: 'title', title: 'T' }, { kind: 'para', first: true, runs: [{ text: 'Text.' }] }],
      { paper: 'a4', title: 'T' },
    );
    expect(paragraphs(loose)[1]!.pPr).toContain('<w:pageBreakBefore/>');
  });

  it('the page size follows the paper; the header has the page number and is not on the first page', () => {
    expect(part(bytes, 'word/document.xml')).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    const letter = buildDocx([], { paper: 'letter', title: 'x' });
    expect(part(letter, 'word/document.xml')).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(part(bytes, 'word/document.xml')).toMatch(/<w:titlePg\/><\/w:sectPr>/);
    const header = part(bytes, 'word/header1.xml');
    expect(header).toContain('<w:instrText xml:space="preserve"> PAGE </w:instrText>');
    expect(header).toContain('w:fldCharType="begin"');
  });

  it('core properties: title and author, no dates; the same book gives the same bytes', () => {
    const core = part(bytes, 'docProps/core.xml');
    expect(core).toContain('<dc:title>The Salt Road</dc:title>');
    expect(core).toContain('<dc:creator>A. Writer</dc:creator>');
    expect(core).not.toMatch(/created|modified|\d{4}-\d{2}-\d{2}/);
    const again = buildDocx(buildManuscript(SAMPLE, { sceneTitles: false, author: 'A. Writer' }), { paper: 'a4', title: 'The Salt Road', author: 'A. Writer' });
    expect(Buffer.from(again).equals(Buffer.from(bytes))).toBe(true);
    expect(part(buildDocx([], { paper: 'a4', title: 'x' }), 'docProps/core.xml')).not.toContain('creator');
  });
});

// ---- every character of the scene text survives ----

/** A small seeded generator, so a failure can be repeated. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const PIECES = [
  'word', 'Ångström', 'naïve', '日本語の文', 'Привет', 'مرحبا بالعالم', 'שלום', '😀', '👩‍👩‍👧', '🇸🇪', '“quoted”', '‘single’', "it's",
  ' ', ' ', '\t', ' ', '  ', '&', '<', '>', '"', "'", '*', '**', '_', '__', '\\', '#', '* * *', '***', '\u0001', '\u0007', '\u001b', '￾',
  '\uD800', '\r', '—', '…', 'a_b_c', '2*3', '‏', '​', '0', 'end.',
];

function randomBody(next: () => number): string {
  const paragraphs: string[] = [];
  const count = 1 + Math.floor(next() * 4);
  for (let p = 0; p < count; p++) {
    let text = '';
    const words = 1 + Math.floor(next() * 25);
    for (let w = 0; w < words; w++) {
      const piece = PIECES[Math.floor(next() * PIECES.length)]!;
      const r = next();
      text += r < 0.1 ? `*${piece}*` : r < 0.15 ? `**${piece}**` : piece;
      text += next() < 0.7 ? ' ' : next() < 0.1 ? '\n' : '';
    }
    paragraphs.push(text);
  }
  return paragraphs.join(next() < 0.5 ? '\n\n' : '\n \n');
}

/** What the writer sees of a scene: the editor's paragraphs, minus blank ones, as plain text XML can carry. */
function shownText(body: string): string[] {
  return (mdToDoc(body).content ?? [])
    .map((p) => (p.content ?? []).map((n) => n.text ?? '').join(''))
    .filter((t) => !/^[ \t\u0000-\u0008\u000B-\u001F]*$/.test(t))
    .map(xmlSafe);
}

describe('every character of the scene text survives (property)', () => {
  it('random Markdown bodies → manuscript → .docx → document.xml text equals the scene’s text, in order', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const next = rng(seed);
      const bodies = Array.from({ length: 1 + Math.floor(next() * 4) }, () => randomBody(next));
      const input = novel([{ title: 'One', scenes: bodies.map((body, i) => ({ title: `S${i}`, body })) }]);
      const bytes = buildDocx(buildManuscript(input, { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'x' });
      const text = paragraphs(bytes)
        .filter((p) => p.style === 'Normal' || p.style === 'FirstParagraph')
        .map((p) => p.text);
      // A paragraph of nothing but control characters is left out, as a blank one is (review M15).
      expect(text, `seed ${seed}`).toEqual(bodies.flatMap(shownText));
    }
  });

  it('bold and italic come out where the editor shows them', () => {
    const body = 'plain *it* **bo** ***both*** \\*not\\*';
    const bytes = buildDocx(buildManuscript(novel([{ title: 'One', scenes: [{ title: 's', body }] }]), { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'x' });
    const p = paragraphs(bytes)[1]!;
    expect(p.text).toBe('plain it bo both *not*');
    expect(p.bold).toEqual([false, false, false, true, false, true, false]);
    expect(p.italic).toEqual([false, true, false, false, false, true, false]);
  });

  it('a 20,000-word scene', () => {
    const long = Array.from({ length: 20_000 }, (_, i) => (i % 13 === 0 ? '*word*' : 'word')).join(' ');
    const bytes = buildDocx(buildManuscript(novel([{ title: 'One', scenes: [{ title: 's', body: long }] }]), { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'x' });
    expect(paragraphs(bytes)[1]!.text.split(' ')).toHaveLength(20_000);
  });
});

// ---- round trip through the app's own importer (scoped per ruling F29) ----

async function reimport(bytes: Uint8Array) {
  const { blocks } = await docxToBlocks(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return splitManuscript(blocks);
}

/** A scene body as the importer gives it back: the editor's Markdown, one line per paragraph. */
const normalised = (body: string) => docToMd(mdToDoc(body));

describe('round trip: importing the exported file', () => {
  const AWKWARD = novel([
    {
      title: 'Chapter One & <Two>',
      scenes: [
        { title: 'Dawn', body: 'She *ran*, then **stopped** — “why?”\n\nمرحبا بالعالم and 日本語 😀 a b' },
        { title: 'Ford', body: `Five < six & seven > four. 2 \\* 3.\n\n${Array.from({ length: 20_000 }, () => 'word').join(' ')}` },
      ],
    },
    { title: 'Ashore', scenes: [{ title: 'Quay', body: 'Gulls.' }] },
  ]);

  for (const [name, input] of [['the sample book', SAMPLE], ['awkward characters and a 20,000-word scene', AWKWARD]] as const) {
    for (const sceneTitles of [false, true]) {
      it(`${name}, scene titles ${sceneTitles ? 'on' : 'off'}: same chapters, scene count and paragraphs with bold and italic`, async () => {
        const bytes = buildDocx(buildManuscript(input, { sceneTitles, titleBlock: false }), { paper: 'a4', title: 'x' });
        const chapters = await reimport(bytes);
        const folders = input.manifest.binder as Extract<BinderNode, { type: 'folder' }>[];
        expect(chapters.map((c) => c.title)).toEqual(folders.map((f) => f.title));
        const byId = new Map(input.scenes.map((s) => [s.meta.id, s]));
        chapters.forEach((c, i) => {
          const scenes = folders[i]!.children.map((n) => byId.get(n.id)!);
          expect(c.scenes).toHaveLength(scenes.length);
          c.scenes.forEach((s, j) => {
            expect(s.body).toBe(normalised(scenes[j]!.body));
            if (sceneTitles) expect(s.title).toBe(scenes[j]!.meta.title);
          });
        });
      });
    }
  }

  it('what a title page and sections give on re-import (documented, F29): the title page becomes a first chapter, a section a scene', async () => {
    const input = novel([{ title: 'One', scenes: [{ title: 's', body: 'Text.' }] }]);
    (input.manifest.binder[0] as Extract<BinderNode, { type: 'folder' }>).children.push({
      id: 'sec',
      type: 'folder',
      title: 'A section',
      level: 'section',
      children: [{ id: 's9', type: 'scene' }],
    });
    const withSection: ManuscriptInput = {
      ...input,
      scenes: [...input.scenes, { meta: meta('s9', 'x'), body: 'In the section.' }],
      index: [...input.index, { id: 's9', page: 'text' }],
    };
    const chapters = await reimport(buildDocx(buildManuscript(withSection, { sceneTitles: false }), { paper: 'a4', title: 'The Salt Road' }));
    expect(chapters.map((c) => c.title)).toEqual(['The Salt Road', 'One']);
    expect(chapters[1]!.scenes.map((s) => [s.title, s.body])).toEqual([
      ['Scene 1', 'Text.'],
      ['A section', 'In the section.'],
    ]);
    expect(escapeInline('*')).toBe('\\*');
  });
});

describe('language (review M12)', () => {
  it('sets no language: a book has none, so the reader’s own Word default applies (no red squiggles on a book in another language)', () => {
    const bytes = buildDocx([{ kind: 'title', title: 'T' }, { kind: 'para', first: true, runs: [{ text: 'Hej.' }] }], { paper: 'a4', title: 'T' });
    for (const name of Object.keys(unzip(bytes))) expect(part(bytes, name), name).not.toMatch(/w:lang\b|xml:lang|<dc:language/);
  });
});

// ---- pictures (step 7, F27) ----

describe('pictures in the Word document (F27)', () => {
  const X = 'abcdefghijkl';
  const Y = 'mnopqrstuv01';
  const C = 'cover0000001';
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
  const TEXT_WIDTH_EMU = (11906 - 2880) * 635;

  const picture = (id: string, ext: 'jpg' | 'png', description: string, caption?: string): Block => ({
    kind: 'picture',
    id,
    ext,
    description,
    ...(caption ? { caption } : {}),
    scene: 's',
  });
  const blocks: Block[] = [
    { kind: 'title', title: 'The Salt Road' },
    { kind: 'heading', depth: 1, text: 'One' },
    { kind: 'para', first: true, runs: [{ text: 'Before.' }], scene: 's' },
    picture(Y, 'png', 'A small map', 'The ford & the quay'),
    { kind: 'para', first: true, runs: [{ text: 'After.' }], scene: 's' },
    picture(X, 'jpg', 'A heron <standing>'),
    picture(Y, 'png', 'The map again'),
  ];
  const pictures = new Map([
    [`images/${X}.jpg`, { bytes: JPG, width: 3000, height: 1500 }],
    [`images/${Y}.png`, { bytes: PNG, width: 100, height: 50 }],
  ]);
  const bytes = buildDocx(blocks, { paper: 'a4', title: 'The Salt Road', pictures });
  const docXml = () => part(bytes, 'word/document.xml');
  const drawings = (b: Uint8Array) => Array.from(parse(part(b, 'word/document.xml')).getElementsByTagNameNS(WP, 'inline'));

  /** Each zip entry's compression method, from its local header (0 stored, 8 deflated). */
  function methods(zip: Uint8Array): Record<string, number> {
    const out: Record<string, number> = {};
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let at = 0;
    while (view.getUint32(at, true) === 0x04034b50) {
      const method = view.getUint16(at + 8, true);
      const size = view.getUint32(at + 18, true);
      const nameLength = view.getUint16(at + 26, true);
      const extra = view.getUint16(at + 28, true);
      out[strFromU8(zip.subarray(at + 30, at + 30 + nameLength))] = method;
      at += 30 + nameLength + extra + size;
    }
    return out;
  }

  it('each picture once in word/media/, named image1, image2… in document order (no picture id); every XML part well formed; the bytes exactly as stored, not compressed again', () => {
    const files = unzip(bytes);
    expect(Object.keys(files)).toEqual([...DOCX_PARTS, 'word/media/image1.png', 'word/media/image2.jpg']);
    for (const name of DOCX_PARTS) parse(strFromU8(files[name]!));
    expect([...files['word/media/image1.png']!]).toEqual([...PNG]);
    expect([...files['word/media/image2.jpg']!]).toEqual([...JPG]);
    const m = methods(bytes);
    expect([m['word/media/image2.jpg'], m['word/media/image1.png'], m['word/document.xml']]).toEqual([0, 0, 8]);
    for (const name of Object.keys(files)) {
      expect(name).not.toContain(X);
      expect(name).not.toContain(Y);
    }
    for (const name of ['word/_rels/document.xml.rels', '[Content_Types].xml']) {
      expect(part(bytes, name)).not.toContain(X);
      expect(part(bytes, name)).not.toContain(Y);
    }
  });

  it('a content type for each extension used, one image relationship per picture, and every drawing names one', () => {
    const types = part(bytes, '[Content_Types].xml');
    expect(types).toContain('<Default Extension="jpg" ContentType="image/jpeg"/>');
    expect(types).toContain('<Default Extension="png" ContentType="image/png"/>');
    const rels = Array.from(parse(part(bytes, 'word/_rels/document.xml.rels')).getElementsByTagName('Relationship')).map((r) => [r.getAttribute('Id'), r.getAttribute('Type')!.split('/').pop(), r.getAttribute('Target')]);
    expect(rels).toEqual([
      ['rId1', 'styles', 'styles.xml'],
      ['rId2', 'settings', 'settings.xml'],
      ['rId3', 'header', 'header1.xml'],
      ['rId4', 'image', 'media/image1.png'],
      ['rId5', 'image', 'media/image2.jpg'],
    ]);
    const embeds = Array.from(parse(docXml()).getElementsByTagNameNS(A, 'blip')).map((b) => b.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed'));
    expect(embeds).toEqual(['rId4', 'rId5', 'rId4']);
    const onlyJpg = buildDocx([picture(X, 'jpg', 'x')], { paper: 'a4', title: 'x', pictures });
    expect(part(onlyJpg, '[Content_Types].xml')).not.toContain('Extension="png"');
  });

  it('alt text is the line’s description; drawing ids are unique; no picture id or path in the document text', () => {
    const docPr = drawings(bytes).map((d) => d.getElementsByTagNameNS(WP, 'docPr')[0]!);
    expect(docPr.map((d) => [d.getAttribute('id'), d.getAttribute('name'), d.getAttribute('descr')])).toEqual([
      ['1', 'Picture 1', 'A small map'],
      ['2', 'Picture 2', 'A heron <standing>'],
      ['3', 'Picture 3', 'The map again'],
    ]);
    expect(docXml()).not.toContain(X);
    expect(docXml()).not.toContain(Y);
    expect(docXml()).not.toContain('images/');
  });

  it('scaled to the text width, keeping the shape, never enlarged', () => {
    const extents = drawings(bytes).map((d) => {
      const e = d.getElementsByTagNameNS(WP, 'extent')[0]!;
      return [Number(e.getAttribute('cx')), Number(e.getAttribute('cy'))];
    });
    expect(extents).toEqual([
      [952500, 476250], // 100 × 50 px at 96 dpi
      [TEXT_WIDTH_EMU, TEXT_WIDTH_EMU / 2],
      [952500, 476250],
    ]);
    const xfrm = Array.from(parse(docXml()).getElementsByTagNameNS(A, 'ext')).map((e) => [Number(e.getAttribute('cx')), Number(e.getAttribute('cy'))]);
    expect(xfrm).toEqual(extents);
    // A tall picture fits the page's height too.
    const tall = buildDocx([picture(X, 'jpg', 'x')], { paper: 'a4', title: 'x', pictures: new Map([[`images/${X}.jpg`, { bytes: JPG, width: 1000, height: 4000 }]]) });
    const [cx, cy] = ['cx', 'cy'].map((k) => Number(drawings(tall)[0]!.getElementsByTagNameNS(WP, 'extent')[0]!.getAttribute(k)));
    expect(cy).toBeLessThanOrEqual((16838 - 2880) * 635);
    expect(cx / cy).toBeCloseTo(0.25, 3);
  });

  it('a centred picture paragraph, kept with its caption; the caption a centred paragraph after it', () => {
    const ps = paragraphs(bytes);
    const at = ps.findIndex((p) => p.text === 'The ford & the quay');
    expect(ps[at - 1]!.text).toBe('');
    expect(ps[at - 1]!.pPr).toContain('<w:keepNext/>');
    expect(ps[at - 1]!.pPr).toContain('<w:jc w:val="center"/>');
    expect(ps[at]!.pPr).toContain('<w:jc w:val="center"/>');
    expect(ps.map((p) => p.text)).toEqual(['The Salt Road', 'One', 'Before.', '', 'The ford & the quay', 'After.', '', '']);
  });

  it('a picture whose bytes are not given is left out: no drawing, no part, no relationship', () => {
    const some = buildDocx(blocks, { paper: 'a4', title: 'x', pictures: new Map([[`images/${X}.jpg`, pictures.get(`images/${X}.jpg`)!]]) });
    expect(Object.keys(unzip(some))).toEqual([...DOCX_PARTS, 'word/media/image1.jpg']);
    expect(drawings(some)).toHaveLength(1);
    expect(part(some, 'word/_rels/document.xml.rels')).not.toContain(Y);
    expect(part(some, '[Content_Types].xml')).not.toContain('Extension="png"');
    // The caption of a picture left out goes with it.
    expect(paragraphs(some).map((p) => p.text)).toEqual(['The Salt Road', 'One', 'Before.', 'After.', '']);
  });

  it('the cover: the first page, a section of its own before the title page; page numbers start at the title page', () => {
    const withCover = buildDocx(blocks, { paper: 'a4', title: 'The Salt Road', pictures, cover: { path: `images/${C}.jpg`, bytes: JPG, width: 1600, height: 2400, description: 'A ship in fog' } });
    // The cover comes first in the document, so it is image1.
    expect(Object.keys(unzip(withCover))).toEqual([...DOCX_PARTS, 'word/media/image1.jpg', 'word/media/image2.png', 'word/media/image3.jpg']);
    expect([...unzip(withCover)['word/media/image1.jpg']!]).toEqual([...JPG]);
    const ps = paragraphs(withCover);
    expect(ps[0]!.text).toBe('');
    expect(ps[0]!.pPr).toMatch(/<w:sectPr[ >].*<w:vAlign w:val="center"\/>.*<\/w:sectPr>/);
    expect(ps[1]).toMatchObject({ style: 'Title', text: 'The Salt Road' });
    const first = drawings(withCover)[0]!;
    expect(first.getElementsByTagNameNS(WP, 'docPr')[0]!.getAttribute('descr')).toBe('A ship in fog');
    const [cx, cy] = ['cx', 'cy'].map((k) => Number(first.getElementsByTagNameNS(WP, 'extent')[0]!.getAttribute(k)));
    expect(cy).toBeLessThanOrEqual((16838 - 2880) * 635);
    expect(cx / cy).toBeCloseTo(1600 / 2400, 3);
    expect(docXml()).not.toContain('pgNumType');
    expect(part(withCover, 'word/document.xml')).toMatch(/<w:pgNumType w:start="1"\/><w:titlePg\/><\/w:sectPr><\/w:body>/);
    expect(new Set(drawings(withCover).map((d) => d.getElementsByTagNameNS(WP, 'docPr')[0]!.getAttribute('id'))).size).toBe(4);
  });

  it('opens with mammoth: the text and captions are read, and each picture is counted as left out', async () => {
    const withCover = buildDocx(blocks, { paper: 'a4', title: 'The Salt Road', pictures, cover: { path: `images/${C}.jpg`, bytes: JPG, width: 16, height: 24, description: '' } });
    const { blocks: back, dropped } = await docxToBlocks(withCover.buffer.slice(withCover.byteOffset, withCover.byteOffset + withCover.byteLength) as ArrayBuffer);
    expect(dropped.images).toBe(4);
    expect(back.map((b) => [b.kind, 'text' in b ? b.text : b.items])).toEqual([
      ['h1', 'The Salt Road'],
      ['h1', 'One'],
      ['p', 'Before.'],
      ['p', 'The ford & the quay'],
      ['p', 'After.'],
    ]);
  });

  it('the same book and pictures give the same bytes', () => {
    expect(Buffer.from(buildDocx(blocks, { paper: 'a4', title: 'The Salt Road', pictures })).equals(Buffer.from(bytes))).toBe(true);
  });
});

// ---- lists, strike-through and underline (plan 2026-12-12-text-formatting, Task 5) ----

describe('lists, strike-through and underline in the Word document', () => {
  const S = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';
  const LISTS = novel([
    { title: 'One', scenes: [{ title: 'a', body: S }] },
    { title: 'Two', scenes: [{ title: 'b', body: 'Then.\n\n<!-- list -->\n\n1. again\n\n2. more\n\n<!-- list -->\n\n1. third list\n\n<!-- list -->\n\n- dot' }] },
  ]);
  const bytes = buildDocx(buildManuscript(LISTS, { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'x' });
  const doc = () => parse(part(bytes, 'word/document.xml'));
  const numbering = () => parse(part(bytes, 'word/numbering.xml'));
  /** The paragraph whose text starts with `text`: its level and list instance (null when it is no item). */
  const numOf = (text: string) => {
    const p = Array.from(doc().getElementsByTagNameNS(W, 'p')).find((x) => Array.from(x.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join('').startsWith(text))!;
    const numPr = p.getElementsByTagNameNS(W, 'numPr')[0];
    if (!numPr) return null;
    return {
      ilvl: numPr.getElementsByTagNameNS(W, 'ilvl')[0]!.getAttributeNS(W, 'val'),
      numId: numPr.getElementsByTagNameNS(W, 'numId')[0]!.getAttributeNS(W, 'val')!,
      style: p.getElementsByTagNameNS(W, 'pStyle')[0]!.getAttributeNS(W, 'val'),
      xml: new XMLSerializer().serializeToString(p),
    };
  };
  /** A list instance's format at `ilvl` (decimal or bullet), its level text, and the start it is given. */
  const formatOf = (numId: string, ilvl: string) => {
    const n = numbering();
    const num = Array.from(n.getElementsByTagNameNS(W, 'num')).find((x) => x.getAttributeNS(W, 'numId') === numId)!;
    const abstractId = num.getElementsByTagNameNS(W, 'abstractNumId')[0]!.getAttributeNS(W, 'val');
    const abstract = Array.from(n.getElementsByTagNameNS(W, 'abstractNum')).find((x) => x.getAttributeNS(W, 'abstractNumId') === abstractId)!;
    const lvl = Array.from(abstract.getElementsByTagNameNS(W, 'lvl')).find((x) => x.getAttributeNS(W, 'ilvl') === ilvl)!;
    const override = Array.from(num.getElementsByTagNameNS(W, 'lvlOverride')).find((x) => x.getAttributeNS(W, 'ilvl') === ilvl);
    return {
      fmt: lvl.getElementsByTagNameNS(W, 'numFmt')[0]!.getAttributeNS(W, 'val'),
      text: lvl.getElementsByTagNameNS(W, 'lvlText')[0]!.getAttributeNS(W, 'val'),
      start: override?.getElementsByTagNameNS(W, 'startOverride')[0]?.getAttributeNS(W, 'val') ?? null,
    };
  };

  it('writes real lists: a numbering part, and numPr on each item', () => {
    const files = unzip(bytes);
    expect(Object.keys(files)).toEqual([...DOCX_PARTS, 'word/numbering.xml']);
    for (const name of Object.keys(files)) parse(strFromU8(files[name]!));
    expect(part(bytes, '[Content_Types].xml')).toContain(
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>',
    );
    const rels = parse(part(bytes, 'word/_rels/document.xml.rels'));
    expect(Array.from(rels.getElementsByTagName('Relationship')).filter((r) => r.getAttribute('Target') === 'numbering.xml').map((r) => r.getAttribute('Type'))).toEqual([
      'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering',
    ]);

    const one = numOf('one')!;
    expect(one.ilvl).toBe('0');
    expect(one.style).toBe('ListParagraph');
    expect(formatOf(one.numId, '0')).toEqual({ fmt: 'decimal', text: '%1.', start: '1' });
    const three = numOf('three')!;
    expect(three.ilvl).toBe('1');
    expect(formatOf(three.numId, '1').fmt).toBe('bullet');
    expect(numOf('four')).toMatchObject({ ilvl: '0', numId: one.numId });
    // Paragraphs are no items.
    expect(numOf('Intro.')).toBeNull();
    expect(numOf('After.')).toBeNull();
    // A numbered list in another scene restarts at 1; so does a second list that meets the first.
    const again = numOf('again')!;
    expect(again.numId).not.toBe(one.numId);
    expect(formatOf(again.numId, '0')).toEqual({ fmt: 'decimal', text: '%1.', start: '1' });
    expect(numOf('more')!.numId).toBe(again.numId);
    const third = numOf('third list')!;
    expect(third.numId).not.toBe(again.numId);
    expect(third.numId).not.toBe(one.numId);
    expect(formatOf(third.numId, '0').start).toBe('1');
    // Bullets share one list instance.
    expect(numOf('dot')!.numId).toBe(three.numId);
    expect(formatOf(three.numId, '0').fmt).toBe('bullet');
  });

  it('strike-through and underline are w:strike and w:u on their runs only', () => {
    const one = numOf('one')!.xml;
    expect(one).toMatch(/<w:r><w:rPr><w:strike\/><\/w:rPr><w:t xml:space="preserve">two<\/w:t><\/w:r>/);
    expect(one).toMatch(/<w:r><w:t xml:space="preserve">one <\/w:t><\/w:r>/);
    expect(numOf('three')!.xml).toMatch(/<w:rPr><w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve">three<\/w:t>/);
    const all = buildDocx(buildManuscript(novel([{ title: 'O', scenes: [{ title: 's', body: '<u>~~***all***~~</u>' }] }]), { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'x' });
    expect(part(all, 'word/document.xml')).toContain('<w:rPr><w:b/><w:bCs/><w:i/><w:iCs/><w:strike/><w:u w:val="single"/></w:rPr>');
  });

  it('the list style has no first-line indent; the numbering indents each level', () => {
    const styles = part(bytes, 'word/styles.xml');
    expect(styles).toContain('<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:firstLine="0"/></w:pPr></w:style>');
    const lefts = Array.from(numbering().getElementsByTagNameNS(W, 'abstractNum')).map((a) =>
      Array.from(a.getElementsByTagNameNS(W, 'ind')).map((i) => [i.getAttributeNS(W, 'left'), i.getAttributeNS(W, 'hanging')]),
    );
    expect(lefts).toEqual([
      [['720', '360'], ['1440', '360'], ['2160', '360']],
      [['720', '360'], ['1440', '360'], ['2160', '360']],
    ]);
  });

  it('a book without lists has no numbering part', () => {
    const plain = buildDocx(buildManuscript(SAMPLE, { sceneTitles: false }), { paper: 'a4', title: 'x' });
    expect(Object.keys(unzip(plain))).toEqual([...DOCX_PARTS]);
    expect(part(plain, '[Content_Types].xml')).not.toContain('numbering');
    expect(part(plain, 'word/_rels/document.xml.rels')).not.toContain('numbering');
    expect(part(plain, 'word/styles.xml')).not.toContain('ListParagraph');
  });

  it('the same book gives the same bytes', () => {
    expect(buildDocx(buildManuscript(LISTS, { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'x' })).toEqual(bytes);
  });

  it('the text of every item is in the file, in order, once', () => {
    // After a list, as after a heading, a paragraph has no first-line indent.
    expect(paragraphs(bytes).find((p) => p.text === 'After.')!.style).toBe('FirstParagraph');
    const texts = paragraphs(bytes).map((p) => p.text);
    expect(texts).toEqual(['One', 'Intro.', 'one two', 'three', 'four', 'After.', 'Two', 'Then.', 'again', 'more', 'third list', 'dot']);
  });
});
