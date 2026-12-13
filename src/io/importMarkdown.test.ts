import { describe, it, expect } from 'vitest';
import { markdownToBlocks, textToBlocks } from './importMarkdown';
import { splitManuscript } from './splitManuscript';
import { guardBody } from '../export/markdown';
import { docToMd, mdToDoc } from '../editor/markdown';

const item = (level: 0 | 1 | 2, ordered: boolean, md: string) => ({ level, ordered, md });
/** The one scene body a Markdown file with no headings imports as. */
const body = (md: string) => splitManuscript(markdownToBlocks(md))[0]!.scenes[0]!.body;

describe('markdownToBlocks: lists', () => {
  it('reads a block of item lines as a list', () => {
    expect(markdownToBlocks('Intro\n\n- a\n  - b\n- c\n\nAfter')).toEqual([
      { kind: 'p', text: 'Intro' },
      { kind: 'list', items: [item(0, false, 'a'), item(1, false, 'b'), item(0, false, 'c')] },
      { kind: 'p', text: 'After' },
    ]);
  });

  it('reads a file from another program', () => {
    expect(markdownToBlocks('Intro\r\n* a\r\n\t1) b\r\n\t2) c\r\n+ d\r\n\r\nAfter')).toEqual([
      { kind: 'p', text: 'Intro' },
      { kind: 'list', items: [item(0, false, 'a'), item(1, true, 'b'), item(1, true, 'c'), item(0, false, 'd')] },
      { kind: 'p', text: 'After' },
    ]);
  });

  it('a lone "- x" paragraph and items with blank lines between stay paragraphs', () => {
    expect(markdownToBlocks('- a\n\n- b')).toEqual([
      { kind: 'p', text: '- a' },
      { kind: 'p', text: '- b' },
    ]);
    // One item line inside a paragraph is part of it (dash dialogue).
    expect(markdownToBlocks('He said\n- yes\nand left.')).toEqual([{ kind: 'p', text: 'He said - yes and left.' }]);
  });

  it('a list whose first item wraps onto an indented line is still a list', () => {
    expect(markdownToBlocks('- a\n  continued here\n- b')).toEqual([{ kind: 'list', items: [item(0, false, 'a continued here'), item(0, false, 'b')] }]);
    expect(markdownToBlocks('Intro\n- a\n  wrapped\n- b')).toEqual([
      { kind: 'p', text: 'Intro' },
      { kind: 'list', items: [item(0, false, 'a wrapped'), item(0, false, 'b')] },
    ]);
    expect(markdownToBlocks('1. a\n   more\n   and more\n2. b')).toEqual([{ kind: 'list', items: [item(0, true, 'a more and more'), item(0, true, 'b')] }]);
    // A line that is not indented past the marker ends the try: dash dialogue in a paragraph stays text.
    expect(markdownToBlocks('He said\n- yes\nand left.\n- no')).toEqual([{ kind: 'p', text: 'He said - yes and left. - no' }]);
    expect(markdownToBlocks('- x')).toEqual([{ kind: 'p', text: '- x' }]);
    expect(markdownToBlocks('- a\n  wrapped')).toEqual([{ kind: 'p', text: '- a wrapped' }]);
  });

  it('a fourth level arrives at the third; a line that is not an item goes on the item before it', () => {
    expect(markdownToBlocks('1. a\n    - b\n        - c\n            - d\n    more of d\n2. e')).toEqual([
      { kind: 'list', items: [item(0, true, 'a'), item(1, false, 'b'), item(2, false, 'c'), item(2, false, 'd more of d'), item(0, true, 'e')] },
    ]);
  });

  it('an item that comes back out part of the way stays under the item before it', () => {
    expect(markdownToBlocks('- a\n   - b\n  - c\n- d')).toEqual([
      { kind: 'list', items: [item(0, false, 'a'), item(1, false, 'b'), item(1, false, 'c'), item(0, false, 'd')] },
    ]);
  });

  it('rewrites a paragraph with markers through the lenient reader, and passes every other through', () => {
    expect(markdownToBlocks('**~~x~~** _y_')).toEqual([{ kind: 'p', text: '~~**x**~~ *y*' }]);
    expect(markdownToBlocks('_y_')).toEqual([{ kind: 'p', text: '_y_' }]);
    expect(markdownToBlocks('- **~~x~~**\n- <u>y</u>')).toEqual([{ kind: 'list', items: [item(0, false, '~~**x**~~'), item(0, false, '<u>y</u>')] }]);
  });

  it('a .txt file never makes a list', () => {
    expect(textToBlocks('- a\n- b\n\nc')).toEqual([
      { kind: 'p', text: '- a - b' },
      { kind: 'p', text: 'c' },
    ]);
    expect(textToBlocks('- a\n- b\n1. c')).toEqual([
      { kind: 'p', text: '- a' },
      { kind: 'p', text: '- b' },
      { kind: 'p', text: '1. c' },
    ]);
  });

  it('a .txt file keeps a line that reads like a list marker as text', () => {
    expect(textToBlocks('x\n<!-- list -->\ny')).toEqual([
      { kind: 'p', text: 'x' },
      { kind: 'p', text: '<!-- list -->' },
      { kind: 'p', text: 'y' },
    ]);
    expect(textToBlocks('x\n\n<!-- end list -->\n\ny')).toEqual([
      { kind: 'p', text: 'x' },
      { kind: 'p', text: '<!-- end list -->' },
      { kind: 'p', text: 'y' },
    ]);
  });

  it('two lists of one kind kept apart by the end marker stay two; the marker is not text', () => {
    const blocks = markdownToBlocks('- a\n- b\n\n<!-- end list -->\n\n- c\n- d');
    expect(blocks).toEqual([
      { kind: 'list', items: [item(0, false, 'a'), item(0, false, 'b')] },
      { kind: 'list', items: [item(0, false, 'c'), item(0, false, 'd')] },
    ]);
    expect(body('- a\n- b\n\n<!-- end list -->\n\n- c\n- d')).toBe('<!-- list -->\n\n- a\n\n- b\n\n<!-- list -->\n\n- c\n\n- d');
    // A list of one item after the marker is still a list: the marker says so.
    expect(markdownToBlocks('1. a\n2. b\n\n<!-- end list -->\n\n1. c')[1]).toEqual({ kind: 'list', items: [item(0, true, 'c')] });
    // Anywhere else too, the marker lines are HTML comments a reader does not show: no text.
    expect(markdownToBlocks('x\n\n<!-- end list -->\n\n<!-- list -->\n\ny')).toEqual([
      { kind: 'p', text: 'x' },
      { kind: 'p', text: 'y' },
    ]);
  });

  it('an item written "&nbsp;" is an empty item', () => {
    expect(markdownToBlocks('- a\n- &nbsp;\n    - b')).toEqual([{ kind: 'list', items: [item(0, false, 'a'), item(0, false, ''), item(1, false, 'b')] }]);
  });

  it('a list marker line followed by item blocks is the app\'s stored form: a list, even of one item (final review M2, which replaced "never starts a list")', () => {
    expect(body('<!-- list -->\n\n- a')).toBe('<!-- list -->\n\n- a');
    expect(mdToDoc(body('<!-- list -->\n\n- a')).content!.map((n) => n.type)).toEqual(['bulletList']);
    // Followed by anything else, the marker line is still no text.
    expect(body('<!-- list -->\n\nText')).toBe('Text');
  });

  it('a list of exactly one item reads as a paragraph (a lone "- x" stays text; known limit)', () => {
    expect(markdownToBlocks('Intro\n\n- a\n\nAfter')).toEqual([
      { kind: 'p', text: 'Intro' },
      { kind: 'p', text: '- a' },
      { kind: 'p', text: 'After' },
    ]);
  });

  it('an item holding U+2028 or U+2029 keeps its words; <s> in an item is strike-through', () => {
    expect(markdownToBlocks('- alpha\u2028beta\n- gamma\u2029delta\n- <s>x</s>')).toEqual([
      { kind: 'list', items: [item(0, false, 'alpha\u2028beta'), item(0, false, 'gamma\u2029delta'), item(0, false, '~~x~~')] },
    ]);
  });
});

describe('markdownToBlocks: numbers that do not count 1, 2, 3 are text', () => {
  it('years at the start of lines keep every character, in one paragraph', () => {
    expect(markdownToBlocks('In\n1984. That year\n2001. Another')).toEqual([{ kind: 'p', text: 'In 1984. That year 2001. Another' }]);
  });

  it('a list that starts at 5 stays text', () => {
    expect(markdownToBlocks('5. five\n6. six')).toEqual([{ kind: 'p', text: '5. five 6. six' }]);
  });

  it('1. and 1) counting up are lists', () => {
    expect(markdownToBlocks('1. a\n2. b')).toEqual([{ kind: 'list', items: [item(0, true, 'a'), item(0, true, 'b')] }]);
    expect(markdownToBlocks('1) a\n2) b')).toEqual([{ kind: 'list', items: [item(0, true, 'a'), item(0, true, 'b')] }]);
  });

  it('nested numbered levels each count from 1', () => {
    expect(markdownToBlocks('1. a\n    1. b\n    2. c\n        1. d\n2. e\n    1. f')).toEqual([
      { kind: 'list', items: [item(0, true, 'a'), item(1, true, 'b'), item(1, true, 'c'), item(2, true, 'd'), item(0, true, 'e'), item(1, true, 'f')] },
    ]);
  });

  it('a number out of step inside a list is text on the item before it', () => {
    expect(markdownToBlocks('1. a\n2. b\n4. c')).toEqual([{ kind: 'list', items: [item(0, true, 'a'), item(0, true, 'b 4. c')] }]);
    expect(markdownToBlocks('- a\n- b\n1984. c')).toEqual([{ kind: 'list', items: [item(0, false, 'a'), item(0, false, 'b 1984. c')] }]);
    // A leading zero is not the number written by a list.
    expect(markdownToBlocks('01. a\n02. b')).toEqual([{ kind: 'p', text: '01. a 02. b' }]);
  });
});

describe('lines of other white space are blank; U+2028 and U+2029 are text (final review I4)', () => {
  it('a line of only a no-break space or an ideographic space ends a paragraph', () => {
    expect(markdownToBlocks('Para one\n\u00a0\nPara two')).toEqual([
      { kind: 'p', text: 'Para one' },
      { kind: 'p', text: 'Para two' },
    ]);
    expect(markdownToBlocks('一\n\u3000\n二')).toEqual([
      { kind: 'p', text: '一' },
      { kind: 'p', text: '二' },
    ]);
  });

  it('a .txt with form-feed page breaks stores no form feed', () => {
    expect(textToBlocks('Page one.\n\n\fPage two.\n\n\f\n\nPage three')).toEqual([
      { kind: 'p', text: 'Page one.' },
      { kind: 'p', text: 'Page two.' },
      { kind: 'p', text: 'Page three' },
    ]);
  });

  it('a .txt tells blank lines by the same test as the Markdown reader: a line of only U+2029 is a paragraph', () => {
    expect(textToBlocks('a\n\u2029\nb')).toEqual([
      { kind: 'p', text: 'a' },
      { kind: 'p', text: '\u2029' },
      { kind: 'p', text: 'b' },
    ]);
  });
});

describe('markdownToBlocks: headings', () => {
  it('a struck or underlined heading gives a plain chapter or scene title (final review I3)', () => {
    expect(splitManuscript(markdownToBlocks('# ~~Old~~ <u>New</u>\n\n## ~~Draft~~ **two**\n\nText.'))).toEqual([
      { title: 'Old New', scenes: [{ title: 'Draft two', body: 'Text.' }] },
    ]);
  });

  it('a heading holding a line or paragraph separator is still a heading', () => {
    expect(markdownToBlocks('# One\u2028line\n\n## Two\u2029parts\n\nText')).toEqual([
      { kind: 'h1', text: 'One\u2028line' },
      { kind: 'h2', text: 'Two\u2029parts' },
      { kind: 'p', text: 'Text' },
    ]);
  });
});

describe('Markdown export, then import, gives the stored body back', () => {
  it('nested lists, two lists of one kind that meet, an empty item, strike and underline, separators at paragraph ends', () => {
    const stored = [
      'Before the list, ~~struck~~ and <u>underlined</u>.',
      '<!-- list -->',
      '- Aldar, the smith',
      '    1. his hammer, **Dawn**',
      '        - ~~old~~ debts',
      '        - \u2029',
      '    2. <u>his</u> forge',
      '-',
      '- Brea, a~~"b"~~, line\u2028separator',
      '<!-- list -->',
      '- Second list',
      '- of the same kind',
      'Between.',
      '<!-- list -->',
      '1. one',
      '2. two',
      '\u2029',
      '<!-- list -->',
      '1. again one',
      '2. again two',
      'A line that ends in a separator\u2028',
      'The end.',
    ].join('\n\n');
    // The editor writes it so: the body is one the app can hold.
    expect(docToMd(mdToDoc(stored))).toBe(stored);
    const exported = guardBody(stored);
    expect(exported).toContain('<!-- end list -->');
    expect(exported).toContain('- &nbsp;');
    expect(exported).toContain('<s>"b"</s>');
    expect(body(exported)).toBe(stored);
  });

  it('an item of separators and spaces, and one of a no-break space, come back as they were (final review M1)', () => {
    for (const stored of ['<!-- list -->\n\n- a\n\n- \u2028 \u2029\n\n- c', '<!-- list -->\n\n- a\u00a0b\n\n- \u00a0']) {
      expect(docToMd(mdToDoc(stored))).toBe(stored);
      expect(body(guardBody(stored))).toBe(stored);
    }
  });

  it('the app\'s own stored form, imported as a Markdown file, gives the same stored body (final review M2)', () => {
    const stored = [
      'Intro',
      '<!-- list -->',
      '- a',
      '    1. b',
      '    2. ~~c~~',
      '        - d',
      '    -',
      '- e',
      '<!-- list -->',
      '1. x',
      '2. y',
      '<!-- end list -->',
      '3. typed',
      '<!-- list -->',
      '- lone',
      'After',
    ].join('\n\n');
    expect(docToMd(mdToDoc(stored))).toBe(stored);
    expect(body(stored)).toBe(stored);
  });

  it('a one-item list whose item is empty comes back as the paragraph "-", not "- &nbsp;" (final review M1)', () => {
    expect(guardBody('x\n\n<!-- list -->\n\n-')).toBe('x\n\n- &nbsp;');
    expect(body(guardBody('x\n\n<!-- list -->\n\n-'))).toBe('x\n\n-');
    expect(body(guardBody('x\n\n<!-- list -->\n\n1.'))).toBe('x\n\n1.');
  });
});
