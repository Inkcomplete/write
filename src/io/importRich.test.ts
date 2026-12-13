// Rule the World, Task 8: the rich readers for Import a document. They keep every heading level,
// list items as `- item` / `1. item` paragraphs and struck-through text as `~~…~~` (plan D9); the
// manuscript readers beside them do not change.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { docxToRichBlocks, markdownToRichBlocks, textToRichBlocks } from './importRich';
import { markdownToBlocks } from './importMarkdown';

function load(name: string): ArrayBuffer {
  const buf = readFileSync(`src/io/fixtures/${name}`);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

describe('markdownToRichBlocks', () => {
  it('keeps all six heading levels', () => {
    const md = ['# One', '## Two', '### Three', '#### Four', '##### Five', '###### Six'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'h', level: 1, text: 'One' },
      { kind: 'h', level: 2, text: 'Two' },
      { kind: 'h', level: 3, text: 'Three' },
      { kind: 'h', level: 4, text: 'Four' },
      { kind: 'h', level: 5, text: 'Five' },
      { kind: 'h', level: 6, text: 'Six' },
    ]);
  });

  it('makes each item of a list, nested ones too, a paragraph of its own', () => {
    const md = ['Before.', '- Hunger', '  * Thirst', '    + Cold', '- Silence', '', '1. Fresh water', '2. Song'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'p', text: 'Before.' },
      { kind: 'p', text: '- Hunger' },
      { kind: 'p', text: '- Thirst' },
      { kind: 'p', text: '- Cold' },
      { kind: 'p', text: '- Silence' },
      { kind: 'p', text: '1. Fresh water' },
      { kind: 'p', text: '2. Song' },
    ]);
  });

  it('keeps struck-through text, bold and italics as markdownToBlocks gives them', () => {
    const md = 'They eat **salt** and *memory*. ~~They never sleep.~~';
    expect(markdownToRichBlocks(md)).toEqual([{ kind: 'p', text: md }]);
    expect(markdownToBlocks(md)[0]).toEqual({ kind: 'p', text: markdownToRichBlocks(md)[0]!.text });
  });

  it('makes each line of a table a paragraph, leaving out the line under its head', () => {
    const md = ['| Tide | Twice a day |', '| --- | :---: |', '| Boats | Forty |'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'p', text: '| Tide | Twice a day |' },
      { kind: 'p', text: '| Boats | Forty |' },
    ]);
  });

  it('a break ends a paragraph and makes nothing', () => {
    expect(markdownToRichBlocks('One.\n\n***\n\nTwo.')).toEqual([
      { kind: 'p', text: 'One.' },
      { kind: 'p', text: 'Two.' },
    ]);
  });
});

describe('markdownToRichBlocks and fenced code', () => {
  it('a # line inside a fenced code block is text, not a heading; the fences are left out', () => {
    const md = ['# Magic', '', '```', '# not a heading', 'x = 1', '```', '', '~~~', '## nor this', '~~~', '', 'After.'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'h', level: 1, text: 'Magic' },
      { kind: 'p', text: '\\# not a heading' },
      { kind: 'p', text: 'x = 1' },
      { kind: 'p', text: '\\## nor this' },
      { kind: 'p', text: 'After.' },
    ]);
  });
});

describe('markdownToRichBlocks and what follows a fence', () => {
  it('the text after an opening fence is kept as a paragraph, and lines inside a fence keep their asterisks', () => {
    const md = ['```js', 'x = a*b*c', 'y = _z_ \\ w', '```', '', '```Devourers’ song', 'They *eat* salt.', '```'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'p', text: 'js' },
      { kind: 'p', text: 'x = a\\*b\\*c' },
      { kind: 'p', text: 'y = \\_z\\_ \\\\ w' },
      { kind: 'p', text: 'Devourers’ song' },
      { kind: 'p', text: 'They \\*eat\\* salt.' },
    ]);
  });
});

describe('textToRichBlocks', () => {
  it('reads text with no blank lines as one paragraph per line, as textToBlocks does', () => {
    expect(textToRichBlocks('First line\nSecond line\n')).toEqual([
      { kind: 'p', text: 'First line' },
      { kind: 'p', text: 'Second line' },
    ]);
  });
  it('reads text with blank lines as Markdown', () => {
    expect(textToRichBlocks('# Magic\n\nIt costs salt.\n- one\n')).toEqual([
      { kind: 'h', level: 1, text: 'Magic' },
      { kind: 'p', text: 'It costs salt.' },
      { kind: 'p', text: '- one' },
    ]);
  });
});

describe('docxToRichBlocks', () => {
  it('keeps three heading levels, list items, bold, italics, struck-through text and table cells; the picture is counted', async () => {
    const { blocks, dropped } = await docxToRichBlocks(load('world-bible.docx'));
    expect(blocks).toEqual([
      { kind: 'h', level: 1, text: 'The Salt Road bible' },
      { kind: 'h', level: 2, text: 'Magic' },
      { kind: 'p', text: 'How the magic of the flats works.' },
      { kind: 'h', level: 3, text: 'Devourers' },
      { kind: 'p', text: 'They eat **salt** and *memory*. ~~They never sleep.~~' },
      { kind: 'p', text: '- Hunger' },
      { kind: 'p', text: '- Thirst' },
      { kind: 'p', text: '- Silence' },
      { kind: 'h', level: 4, text: 'Weaknesses' },
      { kind: 'p', text: '1. Fresh water' },
      { kind: 'p', text: '2. Song' },
      { kind: 'h', level: 3, text: 'Salt wells' },
      { kind: 'p', text: 'Deep wells that sing at night.' },
      { kind: 'h', level: 2, text: 'Places' },
      { kind: 'h', level: 3, text: 'The Harbour' },
      { kind: 'p', text: 'Tide' },
      { kind: 'p', text: 'Twice a day' },
      { kind: 'p', text: 'Boats' },
      { kind: 'p', text: 'Forty' },
      { kind: 'p', text: 'Where the road ends.' },
    ]);
    expect(dropped.images).toBe(1);
    expect(blocks.map((b) => b.text).join('\n')).not.toMatch(/data:|<img|map of the salt/);
  });

  it('refuses a file that is not a .docx with the reader’s message', async () => {
    await expect(docxToRichBlocks(strToU8('nope').buffer as ArrayBuffer)).rejects.toThrow('This file is not a valid .docx document.');
    await expect(docxToRichBlocks(zipSync({ 'a.txt': strToU8('x') }).buffer as ArrayBuffer)).rejects.toThrow('This file is not a valid .docx document.');
  });
});
