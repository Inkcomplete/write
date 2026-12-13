import { describe, it, expect } from 'vitest';
import { splitManuscript, type Block } from './splitManuscript';
import { markdownToBlocks, textToBlocks } from './importMarkdown';

const split = (md: string) => splitManuscript(markdownToBlocks(md));

describe('markdownToBlocks', () => {
  it('maps headings, breaks and paragraphs', () => {
    expect(markdownToBlocks('# A\n\n## B\n\n### C\n\ntext\nmore\n\n***\n\n* * *\n\n---\n\n___\n\n  #  \n\nend')).toEqual([
      { kind: 'h1', text: 'A' },
      { kind: 'h2', text: 'B' },
      { kind: 'p', text: 'C' },
      { kind: 'p', text: 'text more' },
      { kind: 'break', text: '' },
      { kind: 'break', text: '' },
      { kind: 'break', text: '' },
      { kind: 'break', text: '' },
      { kind: 'break', text: '' },
      { kind: 'p', text: 'end' },
    ]);
  });
  it('tolerates BOM and CRLF, and passes inline Markdown through', () => {
    expect(markdownToBlocks('﻿# T\r\n\r\nA *b* **c**\r\nd\r\n')).toEqual([
      { kind: 'h1', text: 'T' },
      { kind: 'p', text: 'A *b* **c** d' },
    ]);
  });
  it('does not treat #tag or a heading without a space as a heading', () => {
    expect(markdownToBlocks('#tag')).toEqual([{ kind: 'p', text: '#tag' }]);
  });
  it('a heading line ends a running paragraph', () => {
    expect(markdownToBlocks('a\n# H\nb')).toEqual([
      { kind: 'p', text: 'a' },
      { kind: 'h1', text: 'H' },
      { kind: 'p', text: 'b' },
    ]);
  });
});

describe('splitManuscript', () => {
  it('h1 starts a chapter, h2 a scene, *** or # alone a scene', () => {
    const md = '# One\n\n## Dawn\n\nA.\n\n***\n\nB.\n\n#\n\nC.\n\n# Two\n\nD.';
    expect(split(md)).toEqual([
      { title: 'One', scenes: [{ title: 'Dawn', body: 'A.' }, { title: 'Scene 2', body: 'B.' }, { title: 'Scene 3', body: 'C.' }] },
      { title: 'Two', scenes: [{ title: 'Scene 1', body: 'D.' }] },
    ]);
  });
  it('text before any heading becomes chapter "Imported"', () => {
    expect(split('Lead.\n\n# One\n\nA.')).toEqual([
      { title: 'Imported', scenes: [{ title: 'Scene 1', body: 'Lead.' }] },
      { title: 'One', scenes: [{ title: 'Scene 1', body: 'A.' }] },
    ]);
  });
  it('no headings at all gives one chapter with one scene', () => {
    expect(split('One.\n\nTwo.')).toEqual([{ title: 'Imported', scenes: [{ title: 'Scene 1', body: 'One.\n\nTwo.' }] }]);
  });
  it('a chapter with no text gets no scenes', () => {
    expect(split('# Empty\n\n# Full\n\nx')).toEqual([
      { title: 'Empty', scenes: [] },
      { title: 'Full', scenes: [{ title: 'Scene 1', body: 'x' }] },
    ]);
  });
  it('empty input gives []', () => {
    expect(split('')).toEqual([]);
    expect(splitManuscript([])).toEqual([]);
  });
  it('consecutive breaks and a break right after a heading create no empty scenes', () => {
    expect(split('# A\n\n***\n\nx\n\n***\n\n***\n\ny\n\n***')).toEqual([
      { title: 'A', scenes: [{ title: 'Scene 1', body: 'x' }, { title: 'Scene 2', body: 'y' }] },
    ]);
  });
  it('keeps a titled scene with no text as an outline placeholder', () => {
    expect(split('# A\n\n## Plan\n\n## Next\n\nt')).toEqual([
      { title: 'A', scenes: [{ title: 'Plan', body: '' }, { title: 'Next', body: 't' }] },
    ]);
  });
  it('a titled scene positions later untitled scenes by count within the chapter', () => {
    const blocks: Block[] = [
      { kind: 'h1', text: 'A' },
      { kind: 'h2', text: 'Named' },
      { kind: 'p', text: 'x' },
      { kind: 'h2', text: 'Named2' },
      { kind: 'p', text: 'y' },
      { kind: 'break', text: '' },
      { kind: 'p', text: 'z' },
    ];
    expect(splitManuscript(blocks)[0].scenes.map((s) => s.title)).toEqual(['Named', 'Named2', 'Scene 3']);
  });
});

describe('lists', () => {
  it('a list becomes its stored form, with the end marker before a dash paragraph', () => {
    const blocks: Block[] = [
      { kind: 'list', items: [{ level: 0, ordered: false, md: 'a' }] },
      { kind: 'p', text: '- b' },
    ];
    expect(splitManuscript(blocks)[0]!.scenes[0]!.body).toBe('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b');
  });
  it('a list with a paragraph after it, and two lists that meet, numbered from 1', () => {
    const blocks: Block[] = [
      { kind: 'list', items: [{ level: 0, ordered: true, md: 'a' }, { level: 1, ordered: false, md: 'b' }] },
      { kind: 'list', items: [{ level: 0, ordered: true, md: 'c' }] },
      { kind: 'p', text: 'After.' },
    ];
    expect(splitManuscript(blocks)[0]!.scenes[0]!.body).toBe('<!-- list -->\n\n1. a\n\n    - b\n\n<!-- list -->\n\n1. c\n\nAfter.');
  });
  it('a paragraph that is the list marker line stays text', () => {
    const blocks: Block[] = [
      { kind: 'p', text: '<!-- list -->' },
      { kind: 'p', text: '- a' },
    ];
    expect(splitManuscript(blocks)[0]!.scenes[0]!.body).toBe('\\<!-- list -->\n\n- a');
  });
  it('a list before any heading starts the chapter "Imported"; a heading after it starts a new scene', () => {
    const blocks: Block[] = [
      { kind: 'list', items: [{ level: 0, ordered: false, md: 'a' }] },
      { kind: 'h2', text: 'S' },
      { kind: 'p', text: 'x' },
    ];
    expect(splitManuscript(blocks)).toEqual([
      { title: 'Imported', scenes: [{ title: 'Scene 1', body: '<!-- list -->\n\n- a' }, { title: 'S', body: 'x' }] },
    ]);
  });
});

describe('textToBlocks', () => {
  it('treats each line as a paragraph when the text has no blank lines', () => {
    expect(textToBlocks('First line.\r\nSecond line.\n  \nThird')).toEqual([
      { kind: 'p', text: 'First line. Second line.' },
      { kind: 'p', text: 'Third' },
    ]);
    expect(textToBlocks('# One\nFirst line.\nSecond line.\n')).toEqual([
      { kind: 'h1', text: 'One' },
      { kind: 'p', text: 'First line.' },
      { kind: 'p', text: 'Second line.' },
    ]);
  });
});
