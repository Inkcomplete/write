import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { docxToBlocks } from './importDocx';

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
