import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { docxToBlocks, htmlToBlocks, readHtml } from './importDocx';
import { docToMd, mdToDoc } from '../editor/markdown';
import { splitManuscript, type Block } from './splitManuscript';
import { buildManuscript, type ManuscriptInput } from '../export/manuscript';
import { buildDocx } from '../export/docx';
import { createManifest } from '../project/manifest';

/** A block's text (a list has none). */
const textOf = (b: Block | undefined) => (b && 'text' in b ? b.text : undefined);

function load(): ArrayBuffer {
  const buf = readFileSync('src/io/fixtures/sample.docx');
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('docxToBlocks', () => {
  it('headings, italic and bold survive; dropped items are counted', async () => {
    const { blocks, dropped } = await docxToBlocks(load());
    expect(blocks[0]).toEqual({ kind: 'h1', text: 'One' });
    expect(textOf(blocks[1])).toContain('*italic*');
    expect(textOf(blocks[1])).toContain('**bold**');
    expect(dropped).toEqual({ comments: 1, trackedChanges: 1, footnotes: 1, images: 1 });
  });
  it('escapes literal Markdown characters', async () => {
    const { blocks } = await docxToBlocks(load());
    expect(textOf(blocks[1])).toContain('2\\*3 and a\\_b.');
  });
  it('maps Heading 2, Title and Heading 3, and breaks', async () => {
    const { blocks } = await docxToBlocks(load());
    expect(blocks.map((b) => [b.kind, textOf(b)])).toEqual([
      ['h1', 'One'],
      ['p', textOf(blocks[1])],
      ['h2', 'Dawn'],
      ['p', 'Second scene text.'],
      ['break', ''],
      ['p', 'After the break.'],
      ['p', 'Deep'],
      ['h1', 'Two'],
      ['p', 'Final paragraph.'],
    ]);
  });
  it('never leaks comment, footnote, image text or data URIs', async () => {
    const { blocks } = await docxToBlocks(load());
    const all = blocks.map(textOf).join('\n');
    expect(all).not.toMatch(/COMMENT TEXT|FOOTNOTE TEXT|ALT TEXT|data:|<img|Noted\s*\d/);
    expect(all).toContain('Noted.');
    expect(all).toContain('Inserted.');
  });
  it('rejects a file that is not a DOCX', async () => {
    await expect(docxToBlocks(strToU8('nope').buffer as ArrayBuffer)).rejects.toThrow();
    const notDocx = zipSync({ 'a.txt': strToU8('x') });
    await expect(docxToBlocks(notDocx.buffer as ArrayBuffer)).rejects.toThrow();
  });
});

describe('inline emphasis survives the editor parser', () => {
  const B = { type: 'bold' }, I = { type: 'italic' };
  const parse = (html: string) => mdToDoc(textOf(htmlToBlocks(`<p>${html}</p>`)[0])!).content![0].content;

  it('bold-italic directly followed by italic', () => {
    expect(parse('<strong><em>a</em></strong><em>b</em>')).toEqual([
      { type: 'text', text: 'a', marks: [B, I] },
      { type: 'text', text: 'b', marks: [I] },
    ]);
  });
  it('italic, footnote reference, italic merge into one italic run', () => {
    const fn = '<sup><a href="#footnote-2" id="footnote-ref-2">[1]</a></sup>';
    expect(parse(`<em>a</em>${fn}<em>b</em>`)).toEqual([{ type: 'text', text: 'ab', marks: [I] }]);
  });
  it('italic run with trailing space then plain text', () => {
    expect(parse('<em>a </em>b')).toEqual([
      { type: 'text', text: 'a', marks: [I] },
      { type: 'text', text: ' b' },
    ]);
  });
  it('literal * and _ stay literal', () => {
    expect(parse('2*3 and a_b and *x*')).toEqual([{ type: 'text', text: '2*3 and a_b and *x*' }]);
  });
});

describe('non-breaking spaces', () => {
  it('keeps U+00A0 and U+202F (French punctuation), collapsing only ordinary white space', () => {
    const html = '<p>« mot »  et\n\tBonjour !</p>';
    expect(htmlToBlocks(html)).toEqual([{ kind: 'p', text: '« mot » et Bonjour !' }]);
  });
  it('still drops a paragraph of only spaces', () => {
    expect(htmlToBlocks('<p>   </p><p>Text</p>')).toEqual([{ kind: 'p', text: 'Text' }]);
  });
});

describe('the importer’s escapes (step 7; preflight F43, step 6b M1)', () => {
  it('a Word paragraph in the exact shape of a picture line is written with \\! and stays text in the editor', () => {
    const [block] = htmlToBlocks('<p>![A heron](images/abcdefghijkl.jpg "At dawn")</p>');
    expect(block).toEqual({ kind: 'p', text: '\\![A heron](images/abcdefghijkl.jpg "At dawn")' });
    const doc = mdToDoc(textOf(block)!);
    expect(doc.content!.map((n) => n.type)).toEqual(['paragraph']);
    expect(doc.content![0]!.content!.map((n) => n.text).join('')).toBe('![A heron](images/abcdefghijkl.jpg "At dawn")');
  });

  it('a title is plain text: every Markdown escape is undone, a title that really holds \\< keeps it, stars go', () => {
    const title = (text: string) => splitManuscript([{ kind: 'h1', text }, { kind: 'p', text: 'x' }])[0]!.title;
    // A heading from another tool, with escapes the editor never writes.
    expect(title('Notes on \\<b\\> \\[draft\\] \\| \\~ \\` \\& \\{x\\}')).toBe('Notes on <b> [draft] | ~ ` & {x}');
    // A title that really contains a backslash before <: escaped as \\\\\\<, read back as \\<.
    expect(title('a \\\\\\< b')).toBe('a \\< b');
    expect(title('**Bold** and *it*')).toBe('Bold and it');
    expect(title('\\#\\# hash')).toBe('## hash');
    expect(title('  ')).toBe('Untitled');
  });
});

describe('lists, strike-through and underline', () => {
  const item = (level: 0 | 1 | 2, ordered: boolean, md: string) => ({ level, ordered, md });

  it('an underlined or struck heading gives a plain chapter or scene title (final review I3)', () => {
    const book = splitManuscript(htmlToBlocks('<h1><u>Chapter One</u></h1><h2><s>Old</s> <u>Scene</u></h2><p>Text.</p>'));
    expect(book).toEqual([{ title: 'Chapter One', scenes: [{ title: 'Old Scene', body: 'Text.' }] }]);
  });

  it('keeps lists, with nesting and kind', () => {
    expect(htmlToBlocks('<ul><li>a<ol><li>b</li></ol></li><li><strong>c</strong></li></ul><p>d</p>')).toEqual([
      { kind: 'list', items: [item(0, false, 'a'), item(1, true, 'b'), item(0, false, '**c**')] },
      { kind: 'p', text: 'd' },
    ]);
  });

  it('keeps strike-through and underline', () => {
    expect(htmlToBlocks('<p><s>a</s> <u>b</u></p>')).toEqual([{ kind: 'p', text: '~~a~~ <u>b</u>' }]);
    expect(htmlToBlocks('<p><del>a</del><strike>b</strike></p>')).toEqual([{ kind: 'p', text: '~~ab~~' }]);
    expect(htmlToBlocks('<ul><li><u>x</u> y</li></ul>')).toEqual([{ kind: 'list', items: [item(0, false, '<u>x</u> y')] }]);
  });

  it('a fourth level arrives at the third; footnote lists are still removed', () => {
    const html =
      '<ul><li>a<ul><li>b<ul><li>c<ul><li>d</li></ul></li></ul></li></ul></li></ul>' +
      '<p>Text<sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup></p>' +
      '<ol><li id="footnote-1"><p>FOOTNOTE <a href="#footnote-ref-1">↑</a></p></li></ol>';
    expect(htmlToBlocks(html)).toEqual([
      { kind: 'list', items: [item(0, false, 'a'), item(1, false, 'b'), item(2, false, 'c'), item(2, false, 'd')] },
      { kind: 'p', text: 'Text' },
    ]);
  });

  it('an item of several paragraphs gives one item per paragraph; an empty item is left out', () => {
    expect(htmlToBlocks('<ol><li><p>one</p><p>two</p></li><li></li><li>three</li></ol>')).toEqual([
      { kind: 'list', items: [item(0, true, 'one'), item(0, true, 'two'), item(0, true, 'three')] },
    ]);
  });

  it('two lists of one kind that meet stay two; nested lists of one kind in an item join', () => {
    const blocks = htmlToBlocks('<ul><li>a<ul><li>b</li></ul><ul><li>c</li></ul></li></ul><ul><li>d</li></ul>');
    expect(blocks).toEqual([
      { kind: 'list', items: [item(0, false, 'a'), item(1, false, 'b'), item(1, false, 'c')] },
      { kind: 'list', items: [item(0, false, 'd')] },
    ]);
    expect(splitManuscript(blocks)[0]!.scenes[0]!.body).toBe('<!-- list -->\n\n- a\n\n    - b\n\n    - c\n\n<!-- list -->\n\n- d');
  });

  it('item text is stored as the editor writes it, so the first save changes nothing', () => {
    const blocks = htmlToBlocks('<ul><li># heading-like</li><li>- dash</li><li>1. number</li><li>&gt; quote</li><li>*star* and _under_</li></ul><p># para</p>');
    const stored = splitManuscript(blocks)[0]!.scenes[0]!.body;
    expect(docToMd(mdToDoc(stored))).toBe(stored);
    // Every character is still there.
    expect(mdToDoc(stored).content![0]!.content!.map((li) => li.content![0]!.content![0]!.text)).toEqual(['# heading-like', '- dash', '1. number', '> quote', '*star* and _under_']);
  });

  it('a Word file from the Word export keeps its lists, strike-through and underline', async () => {
    const body = 'Intro ~~gone~~ and <u>kept</u>.\n\n<!-- list -->\n\n- a\n\n    1. b\n\n    2. ~~c~~\n\n- <u>d</u>\n\nAfter.';
    const input: ManuscriptInput = {
      manifest: { ...createManifest('Book', 'novel'), binder: [{ id: 's', type: 'scene' }] },
      index: [{ id: 's', page: 'text' }],
      scenes: [{ meta: { id: 's', title: 'S', synopsis: '', status: 'first-draft', pov: '', place: '', wordTarget: null, updated: '2026-12-07T00:00:00.000Z', facts: [], factsEdited: [] }, body }],
    };
    const docx = buildDocx(buildManuscript(input, { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'Book' });
    const { blocks } = await docxToBlocks(docx.buffer.slice(docx.byteOffset, docx.byteOffset + docx.byteLength) as ArrayBuffer);
    expect(splitManuscript(blocks)[0]!.scenes[0]!.body).toBe(body);
  });

  it('pinned (final review I5): through Word, two numbered lists that meet come back as one, and an empty item is dropped; no word is lost', async () => {
    const roundTrip = async (body: string) => {
      const input: ManuscriptInput = {
        manifest: { ...createManifest('Book', 'novel'), binder: [{ id: 's', type: 'scene' }] },
        index: [{ id: 's', page: 'text' }],
        scenes: [{ meta: { id: 's', title: 'S', synopsis: '', status: 'first-draft', pov: '', place: '', wordTarget: null, updated: '2026-12-07T00:00:00.000Z', facts: [], factsEdited: [] }, body }],
      };
      const docx = buildDocx(buildManuscript(input, { sceneTitles: false, titleBlock: false }), { paper: 'a4', title: 'Book' });
      const { blocks } = await docxToBlocks(docx.buffer.slice(docx.byteOffset, docx.byteOffset + docx.byteLength) as ArrayBuffer);
      return splitManuscript(blocks)[0]!.scenes[0]!.body;
    };
    // Word (mammoth) groups list paragraphs by kind and level, and the import drops empty items, as it drops empty paragraphs.
    expect(await roundTrip('<!-- list -->\n\n1. a\n\n2. b\n\n<!-- list -->\n\n1. c\n\n2. d')).toBe('<!-- list -->\n\n1. a\n\n2. b\n\n3. c\n\n4. d');
    expect(await roundTrip('<!-- list -->\n\n- a\n\n-\n\n- c')).toBe('<!-- list -->\n\n- a\n\n- c');
  });
});

describe('what counts as a heading', () => {
  it('a rule, a header or a heading group between headings is not a heading (only h1 to h6 are)', () => {
    const blocks = readHtml('<h1>Magic</h1><hr><header><p>Kept.</p></header><hgroup><h2>Devourers</h2></hgroup><h2>Salt</h2>');
    expect(blocks).toEqual([
      { kind: 'h', level: 1, text: 'Magic' },
      { kind: 'p', text: 'Kept.' },
      { kind: 'h', level: 2, text: 'Devourers' },
      { kind: 'h', level: 2, text: 'Salt' },
    ]);
  });
});
