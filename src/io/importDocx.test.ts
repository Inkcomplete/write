import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { docxToBlocks, htmlToBlocks } from './importDocx';
import { mdToDoc } from '../editor/markdown';
import { splitManuscript } from './splitManuscript';

function load(): ArrayBuffer {
  const buf = readFileSync('src/io/fixtures/sample.docx');
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('docxToBlocks', () => {
  it('headings, italic and bold survive; dropped items are counted', async () => {
    const { blocks, dropped } = await docxToBlocks(load());
    expect(blocks[0]).toEqual({ kind: 'h1', text: 'One' });
    expect(blocks[1].text).toContain('*italic*');
    expect(blocks[1].text).toContain('**bold**');
    expect(dropped).toEqual({ comments: 1, trackedChanges: 1, footnotes: 1, images: 1 });
  });
  it('escapes literal Markdown characters', async () => {
    const { blocks } = await docxToBlocks(load());
    expect(blocks[1].text).toContain('2\\*3 and a\\_b.');
  });
  it('maps Heading 2, Title and Heading 3, and breaks', async () => {
    const { blocks } = await docxToBlocks(load());
    expect(blocks.map((b) => [b.kind, b.text])).toEqual([
      ['h1', 'One'],
      ['p', blocks[1].text],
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
    const all = blocks.map((b) => b.text).join('\n');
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
  const parse = (html: string) => mdToDoc(htmlToBlocks(`<p>${html}</p>`)[0].text).content![0].content;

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
    const doc = mdToDoc(block!.text);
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
