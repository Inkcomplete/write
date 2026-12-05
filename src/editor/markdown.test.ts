import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { docToMd, escapeInline, mdToDoc } from './markdown';

const rt = (md: string) => docToMd(mdToDoc(md));
const B = { type: 'bold' };
const I = { type: 'italic' };
const t = (text: string, ...marks: { type: string }[]): JSONContent =>
  marks.length ? { type: 'text', text, marks } : { type: 'text', text };
const p = (...content: JSONContent[]): JSONContent =>
  content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

describe('markdown round trip', () => {
  it.each([
    'Plain paragraph.',
    'One.\n\nTwo.',
    'Some *italic*, some **bold**, some ***both***.',
    'Literal \\* star and \\_ underscore and \\\\ backslash.',
    '\\# not a heading',
    '',
  ])('round-trips %j', (md) => expect(rt(md)).toBe(md));

  it('reads underscore emphasis and writes asterisks', () => expect(rt('_a_ __b__')).toBe('*a* **b**'));

  it('escapes special characters typed in the editor', () =>
    expect(docToMd(doc(p(t('2 * 3 = 6'))))).toBe('2 \\* 3 = 6'));

  it('joins soft-wrapped lines into one paragraph', () => {
    expect(mdToDoc('a\nb').content).toHaveLength(1);
    expect(mdToDoc('a  \n  b')).toEqual(doc(p(t('a b'))));
  });

  it('an empty document is one empty paragraph', () =>
    expect(mdToDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] }));

  it('treats CRLF and extra blank lines as paragraph breaks', () => {
    expect(mdToDoc('a\r\n\r\n\r\n  \r\nb\r\n')).toEqual(doc(p(t('a')), p(t('b'))));
  });

  it('emits bold before italic when both apply', () =>
    expect(mdToDoc('***x***')).toEqual(doc(p(t('x', B, I)))));

  it('keeps unsupported syntax literal', () =>
    expect(mdToDoc('- item `code` [l](u)')).toEqual(doc(p(t('- item `code` [l](u)')))));

  it('does not treat intra-word underscores as emphasis', () =>
    expect(mdToDoc('snake_case_name')).toEqual(doc(p(t('snake_case_name')))));

  it('leaves unmatched markers as literal text', () =>
    expect(mdToDoc('a * b ** c')).toEqual(doc(p(t('a * b ** c')))));

  it('does not pair markers that are surrounded by spaces', () => {
    expect(mdToDoc('2 * 3 * 4')).toEqual(doc(p(t('2 * 3 * 4'))));
    expect(mdToDoc('a ** b ** c')).toEqual(doc(p(t('a ** b ** c'))));
  });

  it('writes edge whitespace of a marked run outside the mark', () => {
    const d = doc(p(t('x'), t(' a ', B), t('y')));
    expect(docToMd(d)).toBe('x **a** y');
    expect(mdToDoc('x **a** y')).toEqual(doc(p(t('x '), t('a', B), t(' y'))));
    expect(docToMd(doc(p(t('x'), t(' ', B), t('y'))))).toBe('x y');
  });

  it('writes a literal newline as a space', () =>
    expect(docToMd(doc(p(t('a\nb'))))).toBe('a b'));

  it('writes whitespace-only paragraphs as empty and never adds paragraphs', () => {
    expect(docToMd(doc(p(t('   ')), p(t('a')), p(), p(t('b'))))).toBe('\n\na\n\n\n\nb');
    expect(mdToDoc(docToMd(doc(p(t('a')), p(), p(), p(t('b'))))).content).toHaveLength(2);
  });

  it('merges adjacent text nodes with identical marks when writing', () =>
    expect(docToMd(doc(p(t('a', B), t('b', B), t('', I), t('c', B)))) ).toBe('**abc**'));
});

describe('escapeInline', () => {
  it.each([
    ['plain', 'plain'],
    ['a\\b', 'a\\\\b'],
    ['a*b_c', 'a\\*b\\_c'],
    ['# title', '\\# title'],
    ['  # title', '  \\# title'],
    ['issue #4', 'issue #4'],
    ['one\n# two', 'one\n\\# two'],
  ])('escapes %j', (input, out) => expect(escapeInline(input)).toBe(out));
});

// Normalise: strip marks from the edge whitespace of marked runs, merge adjacent
// text nodes with identical marks, drop empty text.
const norm = (d: JSONContent): JSONContent => ({
  type: 'doc',
  content: (d.content ?? []).map((para) => {
    const out: JSONContent[] = [];
    const push = (n: JSONContent) => {
      if (!n.text) return;
      const last = out[out.length - 1];
      if (last && JSON.stringify(last.marks) === JSON.stringify(n.marks)) last.text += n.text;
      else out.push({ ...n });
    };
    for (const n of para.content ?? []) {
      const m = /^([ \t]*)([\s\S]*?)([ \t]*)$/.exec(n.text ?? '')!;
      if (!n.marks || !m[2]) push({ type: 'text', text: n.text, ...(m[2] && n.marks ? { marks: n.marks } : {}) });
      else {
        push({ type: 'text', text: m[1] });
        push({ ...n, text: m[2] });
        push({ type: 'text', text: m[3] });
      }
    }
    return out.length ? { type: 'paragraph', content: out } : { type: 'paragraph' };
  }),
});

describe('docToMd then mdToDoc preserves the document', () => {
  const cases: [string, JSONContent][] = [
    ['plain', doc(p(t('Hello world')))],
    ['spaces inside a mark', doc(p(t(' lead', B), t('trail ', I), t(' both ', B, I)))],
    ['whitespace-only marked run', doc(p(t('x '), t(' ', B), t(' y')))],
    ['mark ending mid-word', doc(p(t('un'), t('believ', B), t('able')))],
    ['bold then italic, no space', doc(p(t('a', B), t('b', I)))],
    ['italic then bold, no space', doc(p(t('a', I), t('b', B)))],
    ['bold-italic next to bold', doc(p(t('a', B), t('b', B, I), t('c', B)))],
    ['bold-italic then plain then italic', doc(p(t('a', B, I), t('b'), t('c', I)))],
    ['only stars', doc(p(t('***')))],
    ['stars in marks', doc(p(t('**', B), t('*', I)))],
    ['unbalanced markers as text', doc(p(t('a * b ** c')))],
    ['underscores', doc(p(t('snake_case_name'), t('_x_', I)))],
    ['backslashes', doc(p(t('a\\'), t('\\*', B), t('\\\\')))],
    ['leading hash', doc(p(t('# not a heading')), p(t('x', B), t('#y')))],
    ['leading spaces then hash', doc(p(t('  #z')))],
    ['non-Latin', doc(p(t('日本語', B), t(' и русский ', I), t('العربية'), t('😀 émoji', B, I)))],
    ['several paragraphs', doc(p(t('one', B)), p(t('two')), p(t('three', I)))],
    ['empty paragraph only', doc(p())],
  ];
  it.each(cases)('%s', (_name, d) => expect(mdToDoc(docToMd(d))).toEqual(norm(d)));

  it('round-trips the same text after mark runs that need a 3-star transition', () => {
    const d = doc(p(t('a', B), t('b', I), t('c', B, I), t('d'), t('e', I, B)));
    expect(mdToDoc(docToMd(d))).toEqual(
      doc(p(t('a', B), t('b', I), t('c', B, I), t('d'), t('e', B, I))),
    );
  });

  it('a newline in a text node comes back as a space', () =>
    expect(mdToDoc(docToMd(doc(p(t('a\nb', B)))))).toEqual(doc(p(t('a b', B)))));
});
