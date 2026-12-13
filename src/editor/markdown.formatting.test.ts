// The stored form of lists, strike-through and underline (design "The stored form").
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { blockLine, blocksToMd, docToMd, formatMarkers, ITEM_LINE, LIST_END, LIST_START, listMd, mdToBlocks, mdToDoc, type MdBlock } from './markdown';

const B = { type: 'bold' };
const I = { type: 'italic' };
const S = { type: 'strike' };
const U = { type: 'underline' };
const t = (text: string, ...marks: { type: string }[]): JSONContent =>
  marks.length ? { type: 'text', text, marks } : { type: 'text', text };
const p = (...content: (JSONContent | string)[]): JSONContent => {
  const nodes = content.map((c) => (typeof c === 'string' ? t(c) : c));
  return nodes.length ? { type: 'paragraph', content: nodes } : { type: 'paragraph' };
};
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const ul = (...items: JSONContent[]): JSONContent => ({ type: 'bulletList', content: items });
const ol = (...items: JSONContent[]): JSONContent => ({ type: 'orderedList', content: items });
const li = (paragraph: JSONContent, ...lists: JSONContent[]): JSONContent => ({ type: 'listItem', content: [paragraph, ...lists] });
const rt = (md: string) => docToMd(mdToDoc(md));

/** Reads `md` as `expected` and writes the same bytes back. */
function both(md: string, expected: JSONContent) {
  expect(mdToDoc(md), JSON.stringify(md)).toEqual(expected);
  expect(rt(md), JSON.stringify(md)).toBe(md);
}

/** The marks a document holds, anywhere. */
function marksIn(node: JSONContent): string[] {
  return [...(node.marks ?? []).map((m) => m.type), ...(node.content ?? []).flatMap(marksIn)];
}

describe('lists in the stored text', () => {
  it('the item line grammar is one, exported for the Markdown export (final review M3)', () => {
    expect(ITEM_LINE.exec('    12. some text')?.slice(1)).toEqual(['    ', '12', 'some text']);
    expect(ITEM_LINE.exec('-')?.slice(1)).toEqual(['', undefined, undefined]);
    expect(ITEM_LINE.exec('- a\u2028b')?.[3]).toBe('a\u2028b');
    expect(['01. x', '  - x', '\t- x', '-x', '0. x'].filter((l) => ITEM_LINE.test(l))).toEqual([]);
  });

  it('an item whose text holds a line or paragraph separator (U+2028, U+2029) comes back as an item, bytes kept', () => {
    for (const sep of ['\u2028', '\u2029']) {
      const md = `${LIST_START}\n\n- a${sep}b\n\n- c`;
      expect(mdToBlocks(md).map((b) => b.kind)).toEqual(['listStart', 'item', 'item']);
      expect(mdToDoc(md)).toEqual(doc(ul(li(p(`a${sep}b`)), li(p('c')))));
      expect(rt(md)).toBe(md);
      expect(docToMd(doc(ul(li(p(`a${sep}b`)), li(p('c')))))).toBe(md);
    }
  });

  it('reads a marked list and writes the same bytes', () => {
    both(
      '<!-- list -->\n\n- a\n\n    - b **c**\n\n        1. d\n\n        2.\n\n-',
      doc(ul(li(p('a'), ul(li(p('b ', t('c', B)), ol(li(p('d')), li(p()))))), li(p()))),
    );
  });

  it('a list needs its marker line', () => {
    both('- a\n\n- b', doc(p('- a'), p('- b')));
    both('<!-- list -->', doc(p('<!-- list -->')));
    both('<!-- list -->\n\nx', doc(p('<!-- list -->'), p('x')));
  });

  it('ends the list at the first block that is not its next item', () => {
    const head = '<!-- list -->\n\n- a';
    for (const tail of ['\n\n- ', '\n\n  - b', '\n\n        - c', '\n\n1. b', '\n\n\t- b']) {
      both(head + tail, doc(ul(li(p('a'))), p(tail.slice(2))));
    }
    expect(mdToDoc(`${head}\n\n- b\nc`)).toEqual(doc(ul(li(p('a'))), p('- b c')));
    // Joined, the line would read as the next item: the end marker keeps it a paragraph.
    expect(rt(`${head}\n\n- b\nc`)).toBe(`${head}\n\n<!-- end list -->\n\n- b c`);
  });

  it('numbers from 1 and in step', () => {
    both('<!-- list -->\n\n1. a\n\n3. b', doc(ol(li(p('a'))), p('3. b')));
    both('<!-- list -->\n\n2. a', doc(p('<!-- list -->'), p('2. a')));
    both('<!-- list -->\n\n1. a\n\n2. b\n\n    1. c\n\n3. d', doc(ol(li(p('a')), li(p('b'), ol(li(p('c')))), li(p('d')))));
    both('<!-- list -->\n\n01. a', doc(p('<!-- list -->'), p('01. a')));
  });

  it('a change of kind starts a second list inside an item, and ends a top-level list', () => {
    both('<!-- list -->\n\n- a\n\n    - b\n\n    1. c', doc(ul(li(p('a'), ul(li(p('b'))), ol(li(p('c')))))));
    both('<!-- list -->\n\n- a\n\n    1. b\n\n- c', doc(ul(li(p('a'), ol(li(p('b')))), li(p('c')))));
  });

  it('writes the end marker only when the next block would read as an item', () => {
    expect(docToMd(doc(ul(li(p('a'))), p('- b')))).toBe('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b');
    expect(mdToDoc('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n- b')).toEqual(doc(ul(li(p('a'))), p('- b')));
    expect(docToMd(doc(ul(li(p('a'))), p('b')))).toBe('<!-- list -->\n\n- a\n\nb');
    expect(docToMd(doc(ul(li(p('a'))), p('    - b')))).toBe('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n    - b');
    expect(docToMd(doc(ul(li(p('a'))), p('-')))).toBe('<!-- list -->\n\n- a\n\n<!-- end list -->\n\n-');
    const gap = doc(ul(li(p('a'))), p(), p('- b'));
    expect(mdToDoc(docToMd(gap))).toEqual(doc(ul(li(p('a'))), p('- b')));
    // A literal end-marker paragraph that would be taken for the marker gets a marker before it.
    const literal = doc(ul(li(p('a'))), p(LIST_END), p('- b'));
    expect(docToMd(literal)).toBe(`<!-- list -->\n\n- a\n\n${LIST_END}\n\n${LIST_END}\n\n- b`);
    expect(mdToDoc(docToMd(literal))).toEqual(literal);
    // Anywhere else it is literal text.
    both(LIST_END, doc(p(LIST_END)));
    both(`a\n\n${LIST_END}\n\n- b`, doc(p('a'), p(LIST_END), p('- b')));
    both(`<!-- list -->\n\n- a\n\n${LIST_END}\n\nb`, doc(ul(li(p('a'))), p(LIST_END), p('b')));
    both(`<!-- list -->\n\n- a\n\n${LIST_END}`, doc(ul(li(p('a'))), p(LIST_END)));
  });

  it('two lists one after the other each get a marker line', () => {
    expect(docToMd(doc(ul(li(p('a'))), ul(li(p('b')))))).toBe('<!-- list -->\n\n- a\n\n<!-- list -->\n\n- b');
    expect(docToMd(doc(ul(li(p('a'))), ol(li(p('b')))))).toBe('<!-- list -->\n\n- a\n\n<!-- list -->\n\n1. b');
    both('<!-- list -->\n\n- a\n\n<!-- list -->\n\n- b', doc(ul(li(p('a'))), ul(li(p('b')))));
    both('<!-- list -->\n\n- a\n\n<!-- list -->\n\n1. b', doc(ul(li(p('a'))), ol(li(p('b')))));
  });

  it('writes deeper levels at level 2 and ignores a start number', () => {
    const deep = doc(ul(li(p('a'), ul(li(p('b'), ul(li(p('c'), ul(li(p('d')))))))))); // four levels
    expect(docToMd(deep)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        - c\n\n        - d');
    const deepOrdered = doc(ul(li(p('a'), ul(li(p('b'), ol(li(p('c'), ol(li(p('d')), li(p('e'))))))))));
    expect(docToMd(deepOrdered)).toBe('<!-- list -->\n\n- a\n\n    - b\n\n        1. c\n\n        2. d\n\n        3. e');
    const started = doc({ type: 'orderedList', attrs: { start: 5 }, content: [li(p('a')), li(p('b'))] });
    expect(docToMd(started)).toBe('<!-- list -->\n\n1. a\n\n2. b');
  });

  it('a whitespace-only item is written as the bare marker; # is not escaped in an item', () => {
    expect(docToMd(doc(ol(li(p('  ')), li(p('#x')))))).toBe('<!-- list -->\n\n1.\n\n2. #x');
    expect(docToMd(doc(p('#x')))).toBe('\\#x');
  });

  it('a paragraph typed as the marker line stays a paragraph', () => {
    expect(docToMd(doc(p(LIST_START), p('- a')))).toBe('\\<!-- list -->\n\n- a');
    expect(mdToDoc('\\<!-- list -->\n\n- a')).toEqual(doc(p(LIST_START), p('- a')));
    expect(docToMd(doc(p(LIST_START), p('x')))).toBe('<!-- list -->\n\nx');
    expect(docToMd(doc(p(LIST_START), ul(li(p('a')))))).toBe('<!-- list -->\n\n<!-- list -->\n\n- a');
    expect(mdToDoc('<!-- list -->\n\n<!-- list -->\n\n- a')).toEqual(doc(p(LIST_START), ul(li(p('a')))));
  });
});

describe('strike-through and underline in the stored text', () => {
  it('reads and writes strike and underline', () => {
    both('~~a~~ <u>b</u>', doc(p(t('a', S), t(' '), t('b', U))));
    both('~~a**b~~c**', doc(p(t('a', S), t('b', B, S), t('c', B))));
    both('x <u>~~***y***~~</u> z', doc(p(t('x '), t('y', B, I, S, U), t(' z'))));
    expect(docToMd(doc(p(t('x'), t(' a ', S), t('y'), t(' b ', U))))).toBe('x ~~a~~ y <u>b</u> ');
    both('<!-- list -->\n\n- ~~a~~ <u>b</u>', doc(ul(li(p(t('a', S), t(' '), t('b', U))))));
  });

  it('leaves what is not a pair literal, bytes unchanged', () => {
    for (const md of ['~~ a ~~', '~~~a~~~', 'a ~~ b', '<u> a</u>', '<U>a</U>', '*~~x*~~', '**~~x~~**', '~~a', '<u>a', 'a</u>', '~~a~~~']) {
      const d = mdToDoc(md);
      expect(marksIn(d).filter((m) => m === 'strike' || m === 'underline'), md).toEqual([]);
      expect(rt(md), md).toBe(md);
    }
  });

  it('lenient reading takes markers in any order', () => {
    expect(mdToDoc('**~~x~~**', { lenient: true })).toEqual(doc(p(t('x', B, S))));
    expect(docToMd(mdToDoc('**~~x~~**', { lenient: true }))).toBe('~~**x**~~');
    expect(mdToDoc('**~~x~~**')).toEqual(doc(p(t('~~x~~', B))));
  });

  it('escapes literal markers only where they would read as marks', () => {
    expect(docToMd(doc(p(t('~~x~~ <u>y</u>'))))).toBe('\\~\\~x\\~\\~ \\<u>y\\</u>');
    expect(mdToDoc('\\~\\~x\\~\\~ \\<u>y\\</u>')).toEqual(doc(p(t('~~x~~ <u>y</u>'))));
    expect(docToMd(doc(p(t('a ~ b < c ~~'))))).toBe('a ~ b < c ~~');
    expect(docToMd(doc(p(t('<!-- list -->')), p(t('- a'))))).toBe('\\<!-- list -->\n\n- a');
    // A literal tilde beside a struck word.
    const tilde = doc(p(t('a~'), t('b', S)));
    expect(docToMd(tilde)).toBe('a\\~~~b~~');
    expect(mdToDoc(docToMd(tilde))).toEqual(tilde);
  });
});

describe('the flat reading', () => {
  const md = '<!-- list -->\n\n- a\n\n    1. b\n\n<!-- end list -->\n\n- c\n\n![d](images/abcdefghij12.jpg)';

  it('mdToBlocks gives one block per run of lines', () => {
    const blocks = mdToBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual(['listStart', 'item', 'item', 'listEnd', 'paragraph', 'picture']);
    const items = blocks.filter((b): b is Extract<MdBlock, { kind: 'item' }> => b.kind === 'item');
    expect(items.map((b) => b.item)).toEqual([
      { level: 0, ordered: false, number: 1, list: 1 },
      { level: 1, ordered: true, number: 1, list: 2 },
    ]);
    expect(items[1]!.node).toEqual(p('b'));
    expect(mdToBlocks('')).toEqual([]);
    expect(mdToBlocks(' \n\n\t')).toEqual([]);
  });

  it('blockLine, blocksToMd, listMd and formatMarkers', () => {
    const blocks = mdToBlocks(md);
    const b = blocks[2] as Exclude<MdBlock, { kind: 'listStart' | 'listEnd' }>;
    expect(blockLine(b)).toBe('    1. b');
    expect(blocksToMd(blocks)).toBe(md);
    expect(blocksToMd(blocks.filter((x) => x.kind !== 'listStart' && x.kind !== 'listEnd'))).toBe(md);
    expect(listMd([{ level: 0, ordered: false, md: 'a' }, { level: 1, ordered: true, md: 'b' }], '- c')).toBe(
      '<!-- list -->\n\n- a\n\n    1. b\n\n<!-- end list -->',
    );
    expect(listMd([{ level: 0, ordered: false, md: 'a' }, { level: 1, ordered: true, md: 'b' }], 'c')).toBe('<!-- list -->\n\n- a\n\n    1. b');
    expect(formatMarkers('a ~~b~~ <u>c</u> ~~')).toEqual([
      { from: 2, to: 4 },
      { from: 5, to: 7 },
      { from: 8, to: 11 },
      { from: 12, to: 16 },
    ]);
    expect(formatMarkers('~~ a ~~')).toEqual([]);
    expect(formatMarkers('**~~x~~**')).toEqual([]);
  });

  it('mdToDoc of a body with no text is one empty paragraph, as before', () => {
    expect(mdToDoc('')).toEqual(doc(p()));
  });
});
