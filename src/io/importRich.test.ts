// Rule the World, Task 8 (D9 as revised in Task 11): the rich readers for Import a document. They
// read as Import a manuscript reads (real lists, `~~struck~~`, `<u>underlined</u>`) and differ from
// its readers only in keeping every heading level, and in reading fenced code and table lines as
// paragraphs of their own.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { docxToRichBlocks, htmlToRichBlocks, markdownToRichBlocks, textToRichBlocks } from './importRich';
import { htmlToBlocks } from './importDocx';
import { markdownToBlocks, textToBlocks } from './importMarkdown';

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

  it('reads a list, nested ones too, as a real list, as Import a manuscript reads it', () => {
    const md = ['Before.', '- Hunger', '  * Thirst', '    + Cold', '- Silence', '', '1. Fresh water', '2. Song'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'p', text: 'Before.' },
      {
        kind: 'list',
        items: [
          { level: 0, ordered: false, md: 'Hunger' },
          { level: 1, ordered: false, md: 'Thirst' },
          { level: 2, ordered: false, md: 'Cold' },
          { level: 0, ordered: false, md: 'Silence' },
        ],
      },
      {
        kind: 'list',
        items: [
          { level: 0, ordered: true, md: 'Fresh water' },
          { level: 0, ordered: true, md: 'Song' },
        ],
      },
    ]);
    expect(markdownToRichBlocks(md)).toEqual(markdownToBlocks(md));
  });

  it('numbered lines that do not count 1, 2, 3 stay text, and a lone item line is a paragraph', () => {
    expect(markdownToRichBlocks('1984. The year of salt\n1985. The year after')).toEqual([{ kind: 'p', text: '1984. The year of salt 1985. The year after' }]);
    expect(markdownToRichBlocks('- Only one')).toEqual([{ kind: 'p', text: '- Only one' }]);
  });

  it('differs from markdownToBlocks only in keeping heading levels; a break makes nothing', () => {
    const md = ['# Magic', '## Devourers', '### Weaknesses', 'They <s>sleep</s> <u>never</u>.', '', '***', '', '- a', '- b', '', '#### Deep'].join('\n');
    expect(markdownToRichBlocks(md)).toEqual([
      { kind: 'h', level: 1, text: 'Magic' },
      { kind: 'h', level: 2, text: 'Devourers' },
      { kind: 'h', level: 3, text: 'Weaknesses' },
      { kind: 'p', text: 'They ~~sleep~~ <u>never</u>.' },
      { kind: 'list', items: [{ level: 0, ordered: false, md: 'a' }, { level: 0, ordered: false, md: 'b' }] },
      { kind: 'h', level: 4, text: 'Deep' },
    ]);
    expect(markdownToBlocks(md)).toEqual([
      { kind: 'h1', text: 'Magic' },
      { kind: 'h2', text: 'Devourers' },
      { kind: 'p', text: 'Weaknesses' },
      { kind: 'p', text: 'They ~~sleep~~ <u>never</u>.' },
      { kind: 'break', text: '' },
      { kind: 'list', items: [{ level: 0, ordered: false, md: 'a' }, { level: 0, ordered: false, md: 'b' }] },
      { kind: 'p', text: 'Deep' },
    ]);
  });

  it('keeps struck-through text, bold and italics as markdownToBlocks gives them', () => {
    const md = 'They eat **salt** and *memory*. ~~They never sleep.~~';
    expect(markdownToRichBlocks(md)).toEqual([{ kind: 'p', text: md }]);
    expect(markdownToBlocks(md)).toEqual(markdownToRichBlocks(md));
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
  it('reads text with blank lines as Markdown, but never makes a list', () => {
    const text = '# Magic\n\nIt costs salt.\n- one\n- two\n';
    expect(textToRichBlocks(text)).toEqual([
      { kind: 'h', level: 1, text: 'Magic' },
      { kind: 'p', text: 'It costs salt. - one - two' },
    ]);
    expect(textToRichBlocks(text).slice(1)).toEqual(textToBlocks(text).slice(1));
    expect(textToRichBlocks('- one\n- two\n')).toEqual([
      { kind: 'p', text: '- one' },
      { kind: 'p', text: '- two' },
    ]);
  });
});

describe('docxToRichBlocks', () => {
  it('keeps three heading levels, lists (a nested item too), bold, italics, struck-through text and table cells; the picture is counted', async () => {
    const { blocks, dropped } = await docxToRichBlocks(load('world-bible.docx'));
    expect(blocks).toEqual([
      { kind: 'h', level: 1, text: 'The Salt Road bible' },
      { kind: 'h', level: 2, text: 'Magic' },
      { kind: 'p', text: 'How the magic of the flats works.' },
      { kind: 'h', level: 3, text: 'Devourers' },
      { kind: 'p', text: 'They eat **salt** and *memory*. ~~They never sleep.~~' },
      {
        kind: 'list',
        items: [
          { level: 0, ordered: false, md: 'Hunger' },
          { level: 1, ordered: false, md: 'Thirst' },
          { level: 0, ordered: false, md: 'Silence' },
        ],
      },
      { kind: 'h', level: 4, text: 'Weaknesses' },
      {
        kind: 'list',
        items: [
          { level: 0, ordered: true, md: 'Fresh water' },
          { level: 0, ordered: true, md: 'Song' },
        ],
      },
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
    expect(JSON.stringify(blocks)).not.toMatch(/data:|<img|map of the salt/);
  });

  it('reads Word’s HTML as Import a manuscript reads it, keeping every heading level', () => {
    const html = '<h1>Bible</h1><h3><u>Magic</u></h3><p><s>a</s> <u>b</u></p><ul><li>x<ul><li>y</li></ul></li></ul><h6>Deep</h6><p>***</p>';
    expect(htmlToRichBlocks(html)).toEqual([
      { kind: 'h', level: 1, text: 'Bible' },
      { kind: 'h', level: 3, text: '<u>Magic</u>' },
      { kind: 'p', text: '~~a~~ <u>b</u>' },
      { kind: 'list', items: [{ level: 0, ordered: false, md: 'x' }, { level: 1, ordered: false, md: 'y' }] },
      { kind: 'h', level: 6, text: 'Deep' },
    ]);
    expect(htmlToBlocks(html)).toEqual([
      { kind: 'h1', text: 'Bible' },
      { kind: 'p', text: '<u>Magic</u>' },
      { kind: 'p', text: '~~a~~ <u>b</u>' },
      { kind: 'list', items: [{ level: 0, ordered: false, md: 'x' }, { level: 1, ordered: false, md: 'y' }] },
      { kind: 'p', text: 'Deep' },
      { kind: 'break', text: '' },
    ]);
  });

  it('refuses a file that is not a .docx with the reader’s message', async () => {
    await expect(docxToRichBlocks(strToU8('nope').buffer as ArrayBuffer)).rejects.toThrow('This file is not a valid .docx document.');
    await expect(docxToRichBlocks(zipSync({ 'a.txt': strToU8('x') }).buffer as ArrayBuffer)).rejects.toThrow('This file is not a valid .docx document.');
  });
});

describe('a line of backticks that is not a fence', () => {
  it('three backticks with another backtick later on the line open no fence: the headings after it stay headings', () => {
    const blocks = markdownToRichBlocks('# Magic\n\n```inline``` codeword\n\n## Devourers\n\nThey eat salt.\n\n## Salt\n');
    expect(blocks.filter((b) => b.kind === 'h')).toEqual([
      { kind: 'h', level: 1, text: 'Magic' },
      { kind: 'h', level: 2, text: 'Devourers' },
      { kind: 'h', level: 2, text: 'Salt' },
    ]);
  });

  it('a real fence still opens and closes', () => {
    const blocks = markdownToRichBlocks('# Magic\n\n```js\n# not a heading\n```\n\n## Devourers\n');
    expect(blocks.filter((b) => b.kind === 'h').map((b) => (b.kind === 'h' ? b.text : ''))).toEqual(['Magic', 'Devourers']);
  });
});
