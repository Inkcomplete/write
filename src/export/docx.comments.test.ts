// Open notes as Word comments (step 11, plan Task 8 / T3; D11, preflight F25 4): the comments part,
// its content type and relationship, and the ranges in document.xml. Without comments the file is
// byte for byte what it was.
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildDocx, DOCX_PARTS } from './docx';
import { buildManuscript, exportNotes, type ExportComment, type ManuscriptInput } from './manuscript';
import { docxToBlocks } from '../io/importDocx';
import { createManifest } from '../project/manifest';
import { makeAnchor, plainTextOfMarkdown } from '../notes/anchor';
import type { Note } from '../notes/fold';
import type { BinderNode, SceneMeta } from '../project/types';
import type { NoteTarget } from '../notes/types';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const files = (bytes: Uint8Array) => unzipSync(bytes);
const part = (bytes: Uint8Array, name: string) => strFromU8(files(bytes)[name]!);
function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror').length, xml.slice(0, 200)).toBe(0);
  return doc;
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
const BODIES: Record<string, string> = {
  s1: 'The river *dropped* overnight.\n\nShe said: **“Now.”** and ran.',
  s2: 'Gulls & ropes <everywhere>.',
};
const BOOK: ManuscriptInput = {
  manifest: {
    ...createManifest('The Salt Road', 'novel'),
    binder: [{ id: 'c1', type: 'folder', title: 'The Crossing', level: 'chapter', children: [{ id: 's1', type: 'scene' }, { id: 's2', type: 'scene' }] }] as BinderNode[],
  },
  index: Object.keys(BODIES).map((id) => ({ id, page: 'text' })),
  scenes: Object.keys(BODIES).map((id) => ({ meta: meta(id, id), body: BODIES[id]! })),
};
function on(id: string, quote: string): NoteTarget {
  const plain = plainTextOfMarkdown(BODIES[id]!);
  const at = plain.indexOf(quote);
  return { kind: 'scene', id, anchor: makeAnchor(plain, at, at + quote.length) };
}
const note = (id: string, text: string, target: NoteTarget, more: Partial<Note> = {}): Note => ({
  id,
  text,
  source: 'writer',
  at: '2026-12-07T10:00:00.000Z',
  leaves: [id],
  others: [],
  trashed: false,
  target,
  on: '',
  colour: 'yellow',
  status: 'open',
  replies: [],
  updated: '2026-12-07T10:00:00.000Z',
  ...more,
});

const OPTS = { paper: 'a4' as const, title: 'The Salt Road', author: 'A. Writer' };
function withNotes(notes: Note[]) {
  const blocks = buildManuscript(BOOK, { sceneTitles: false, author: 'A. Writer', notes });
  const comments = exportNotes(notes, blocks, 'A. Writer');
  return { blocks, comments, bytes: buildDocx(blocks, { ...OPTS, comments }) };
}

const NOTES = [
  note('note00000001', 'Too sudden?', on('s1', 'dropped overnight'), {
    author: 'Ann',
    replies: [{ id: 'reply0000001', text: 'Agreed.', author: 'Ben', source: 'writer', at: '2026-12-08T09:00:00.000Z', leaves: [], others: [], trashed: false }],
  }),
  note('note00000002', 'Across bold and a break.', on('s1', 'overnight.\nShe said: “Now')),
];

describe('buildDocx with comments', () => {
  it('without comments, or with an empty list, the file is byte for byte as before', () => {
    const blocks = buildManuscript(BOOK, { sceneTitles: false, author: 'A. Writer' });
    const before = buildDocx(blocks, OPTS);
    expect(buildDocx(blocks, { ...OPTS, comments: [] })).toEqual(before);
    // Blocks with ranges but no comments given: no range and no comments part is written.
    const unasked = buildDocx(withNotes(NOTES).blocks, OPTS);
    expect(Object.keys(files(unasked))).toEqual([...DOCX_PARTS]);
    expect(part(unasked, 'word/document.xml')).not.toContain('comment');
    expect(part(unasked, '[Content_Types].xml')).toBe(part(before, '[Content_Types].xml'));
    expect(part(unasked, 'word/_rels/document.xml.rels')).toBe(part(before, 'word/_rels/document.xml.rels'));
  });

  it('adds exactly word/comments.xml; every part is well-formed', () => {
    const { bytes } = withNotes(NOTES);
    const names = Object.keys(files(bytes));
    expect(names).toEqual([...DOCX_PARTS, 'word/comments.xml']);
    for (const name of names) parse(part(bytes, name));
  });

  it('the content type and a relationship with a fixed id that no picture can have (F25 4)', () => {
    const { bytes } = withNotes(NOTES);
    expect(part(bytes, '[Content_Types].xml')).toContain(
      '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>',
    );
    const rels = parse(part(bytes, 'word/_rels/document.xml.rels'));
    const comments = Array.from(rels.getElementsByTagName('Relationship')).filter((r) => r.getAttribute('Target') === 'comments.xml');
    expect(comments.map((r) => [r.getAttribute('Id'), r.getAttribute('Type')])).toEqual([
      ['rIdComments', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments'],
    ]);
  });

  it('each range: commentRangeStart … commentRangeEnd, then a run with the reference, in document order', () => {
    const { bytes } = withNotes(NOTES);
    const xml = part(bytes, 'word/document.xml');
    const marks = [...xml.matchAll(/<w:(commentRangeStart|commentRangeEnd|commentReference) w:id="(\d+)"\/>/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(marks).toEqual([
      'commentRangeStart:0',
      'commentRangeStart:1', // "overnight" starts inside the first range
      'commentRangeEnd:0',
      'commentReference:0',
      'commentRangeEnd:1',
      'commentReference:1',
    ]);
    expect(xml).toContain('<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r>');
    // The text is all still there, in the same paragraphs.
    const doc = parse(xml);
    const texts = Array.from(doc.getElementsByTagNameNS(W, 'p')).map((p) => Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join(''));
    expect(texts).toContain('The river dropped overnight.');
    expect(texts).toContain('She said: “Now.” and ran.');
  });

  it('comments.xml: one comment per note, id, author, date and initials; the note and each reply a paragraph', () => {
    const { bytes } = withNotes(NOTES);
    const doc = parse(part(bytes, 'word/comments.xml'));
    const comments = Array.from(doc.getElementsByTagNameNS(W, 'comment'));
    expect(comments.map((c) => [c.getAttributeNS(W, 'id'), c.getAttributeNS(W, 'author'), c.getAttributeNS(W, 'date'), c.getAttributeNS(W, 'initials')])).toEqual([
      ['0', 'Ann', '2026-12-07T10:00:00Z', 'A'],
      ['1', 'A. Writer', '2026-12-07T10:00:00Z', 'AW'],
    ]);
    const paras = comments.map((c) => Array.from(c.getElementsByTagNameNS(W, 'p')).map((p) => Array.from(p.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join('')));
    expect(paras).toEqual([['Too sudden?', 'Ben, 8 Dec 2026: Agreed.'], ['Across bold and a break.']]);
  });

  it('author names and texts are escaped: <, &, quotes, emoji, a very long note', () => {
    const long = 'word '.repeat(2_000).trim();
    const nasty = '<b>Bold</b> & “curly” "straight" \'single\' 🌊 ]]> \u0001';
    const { bytes, comments } = withNotes([
      note('note00000001', nasty, on('s2', 'ropes <everywhere>'), { author: 'A & B <"\'> 🌊' }),
      note('note00000002', long, { kind: 'scene', id: 's2' }),
    ]);
    expect(comments).toHaveLength(2);
    const xml = part(bytes, 'word/comments.xml');
    const doc = parse(xml);
    // The whole-scene note starts first in the document, so it is comment 0.
    const [second, first] = Array.from(doc.getElementsByTagNameNS(W, 'comment'));
    expect(first!.getAttributeNS(W, 'author')).toBe('A & B <"\'> 🌊');
    expect(first!.textContent).toBe('<b>Bold</b> & “curly” "straight" \'single\' 🌊 ]]> ');
    expect(second!.textContent).toBe(long);
    expect(xml).not.toContain('<b>');
  });

  it('a comment whose range is not in the document is left out; a range without its comment is not written', () => {
    const { blocks, comments } = withNotes(NOTES);
    const stray: ExportComment = { n: 99, author: 'X', at: '2026-12-07T10:00:00.000Z', paragraphs: ['Not in this file.'] };
    const bytes = buildDocx(blocks, { ...OPTS, comments: [comments[1]!, stray] });
    expect(part(bytes, 'word/comments.xml')).not.toContain('Not in this file.');
    expect(part(bytes, 'word/comments.xml')).not.toContain('Too sudden?');
    const xml = part(bytes, 'word/document.xml');
    expect(xml).not.toContain('w:id="0"');
    expect(xml).toContain('<w:commentRangeStart w:id="1"/>');
  });

  it('a note with no readable date: no w:date', () => {
    const { bytes } = withNotes([note('note00000001', 'Undated.', on('s2', 'Gulls'), { at: 'not a date' })]);
    const c = parse(part(bytes, 'word/comments.xml')).getElementsByTagNameNS(W, 'comment')[0]!;
    expect(c.hasAttributeNS(W, 'date')).toBe(false);
  });

  it('the app’s own importer still reads the file, and leaves the comments out', async () => {
    const { bytes } = withNotes(NOTES);
    const { blocks } = await docxToBlocks(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const text = JSON.stringify(blocks);
    expect(text).toContain('The river');
    expect(text).toContain('Gulls & ropes <everywhere>.');
    expect(text).not.toContain('Too sudden?');
    expect(text).not.toContain('Agreed.');
  });

  it('two builds of the same book and notes are byte-equal', () => {
    expect(withNotes(NOTES).bytes).toEqual(withNotes(NOTES).bytes);
  });
});

describe('a note across two list items (plan 2026-12-12-text-formatting, Task 5; Review Focus 4)', () => {
  const S = 'Intro.\n\n<!-- list -->\n\n1. one ~~two~~\n\n    - <u>three</u>\n\n2. four\n\nAfter.';
  const LISTS: ManuscriptInput = {
    manifest: { ...createManifest('The Salt Road', 'novel'), binder: [{ id: 'l1', type: 'scene' }] },
    index: [{ id: 'l1', page: 'text' }],
    scenes: [{ meta: meta('l1', 'Lists'), body: S }],
  };
  const plain = plainTextOfMarkdown(S);
  const at = plain.indexOf('two\nthree');
  const notes = [note('note00000001', 'Across two items.', { kind: 'scene', id: 'l1', anchor: makeAnchor(plain, at, at + 'two\nthree'.length) })];
  const blocks = buildManuscript(LISTS, { sceneTitles: false, author: 'A. Writer', notes });
  const comments = exportNotes(notes, blocks, 'A. Writer');
  const bytes = buildDocx(blocks, { ...OPTS, comments });

  it('with Include open notes: the comment covers both items’ words, and every part is well-formed', () => {
    expect(Object.keys(files(bytes))).toEqual([...DOCX_PARTS, 'word/numbering.xml', 'word/comments.xml']);
    for (const name of Object.keys(files(bytes))) parse(part(bytes, name));
    const doc = parse(part(bytes, 'word/document.xml'));
    const ps = Array.from(doc.getElementsByTagNameNS(W, 'p'));
    const one = ps.find((p) => p.textContent === 'one two')!;
    const three = ps.find((p) => p.textContent === 'three')!;
    // The range starts before “two” in the first item and ends after “three” in the next.
    const ser = (p: Element) => new XMLSerializer().serializeToString(p);
    expect(ser(one)).toMatch(/<w:commentRangeStart w:id="0"\/><w:r><w:rPr><w:strike\/><\/w:rPr><w:t xml:space="preserve">two<\/w:t><\/w:r>/);
    expect(ser(three)).toMatch(/<w:t xml:space="preserve">three<\/w:t><\/w:r><w:commentRangeEnd w:id="0"\/><w:r><w:commentReference w:id="0"\/><\/w:r>/);
    expect(one.getElementsByTagNameNS(W, 'numPr')).toHaveLength(1);
    expect(three.getElementsByTagNameNS(W, 'numPr')).toHaveLength(1);
    const c = parse(part(bytes, 'word/comments.xml')).getElementsByTagNameNS(W, 'comment');
    expect(Array.from(c).map((x) => x.textContent)).toEqual(['Across two items.']);
  });

  it('the file opens: the app’s own importer (mammoth) reads every word', async () => {
    const { blocks: read } = await docxToBlocks(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const text = JSON.stringify(read);
    for (const w of ['Intro.', 'one', 'two', 'three', 'four', 'After.']) expect(text).toContain(w);
    expect(text).not.toContain('Across two items.');
  });
});

describe('a whole-scene note on a scene of only empty list items', () => {
  it('the comment is still in the file, on the first item', () => {
    const EMPTY: ManuscriptInput = {
      manifest: { ...createManifest('The Salt Road', 'novel'), binder: [{ id: 'e1', type: 'scene' }] },
      index: [{ id: 'e1', page: 'text' }],
      scenes: [{ meta: meta('e1', 'Empty'), body: '<!-- list -->\n\n-\n\n-' }],
    };
    const notes = [note('note00000001', 'Fill this in.', { kind: 'scene', id: 'e1' })];
    const blocks = buildManuscript(EMPTY, { sceneTitles: false, author: 'A. Writer', notes });
    const comments = exportNotes(notes, blocks, 'A. Writer');
    const bytes = buildDocx(blocks, { ...OPTS, comments });
    for (const name of Object.keys(files(bytes))) parse(part(bytes, name));
    const c = parse(part(bytes, 'word/comments.xml')).getElementsByTagNameNS(W, 'comment');
    expect(Array.from(c).map((x) => x.textContent)).toEqual(['Fill this in.']);
    const items = Array.from(parse(part(bytes, 'word/document.xml')).getElementsByTagNameNS(W, 'p')).filter((p) => p.getElementsByTagNameNS(W, 'numPr').length);
    const ser = (p: Element) => new XMLSerializer().serializeToString(p);
    expect(ser(items[0]!)).toMatch(/<w:commentRangeStart w:id="0"\/><w:commentRangeEnd w:id="0"\/><w:r><w:commentReference w:id="0"\/><\/w:r>/);
    expect(ser(items[1]!)).not.toMatch(/comment/);
  });
});
