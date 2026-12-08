// Find and replace in one scene's, note page's or entry's text (step 8, T5; preflight F45, F46).
// Pure: nothing here reads or writes a file.
//
// Everything goes through the editor's own reading of the Markdown (`mdToDoc`), never through a
// substitution on the file:
// - a match is in one paragraph's plain text, the text the writer sees and note anchors use
//   (`plainTextOfMarkdown`): escapes are read, marks are not text, so a match can run across an
//   italic boundary; never across paragraphs; never inside a picture (its description and caption
//   are not searched);
// - a replace changes the paragraph as a document (the replacement takes the marks of the match's
//   first character, and is literal text) and writes that paragraph with the editor's own writer
//   (`docToMd`). Every other paragraph, and every picture line, keeps its bytes, line breaks
//   included: they are copied from the text as it was.
import type { JSONContent } from '@tiptap/core';
import { docToMd, mdToDoc } from '../editor/markdown';

/** What is looked for: literal text on one line (F46). */
export interface Query {
  text: string;
  /** Off: letters compared without case (Unicode). */
  matchCase: boolean;
  /** No letter, digit or `_` directly before or after the match. */
  wholeWords: boolean;
}

/**
 * One match. `from` and `to` are offsets into the whole plain text (the text paragraphs joined by
 * "\n", pictures giving nothing): the offsets a note anchor stores, and what `PlainText.toPos` of
 * the open editor takes. `paragraph` is the index of its paragraph among the text paragraphs.
 * `text` is the matched text as it stands; `before` and `after` are up to 40 characters of the
 * paragraph either side.
 */
export interface Match {
  paragraph: number;
  from: number;
  to: number;
  text: string;
  before: string;
  after: string;
}

/** Which matches a replace takes: all, or their places in `findInText`'s list. */
export type Which = 'all' | readonly number[];

/** Characters of context either side of a match. */
export const CONTEXT_CHARS = 40;

const LINE_BREAK = /[\r\n]/;
const BLANK = /^[ \t]*$/;

/** Whether the query can be looked for: some text, on one line. */
export function isSearchable(query: Query): boolean {
  return query.text !== '' && !LINE_BREAK.test(query.text);
}

/** The query as a regular expression (global, Unicode), the text escaped so that it is literal. */
function matcher(query: Query): RegExp {
  const literal = query.text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const source = query.wholeWords ? `(?<![\\p{L}\\p{M}\\p{N}_])${literal}(?![\\p{L}\\p{M}\\p{N}_])` : literal;
  return new RegExp(source, query.matchCase ? 'gu' : 'giu');
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Up to CONTEXT_CHARS before `at`, never starting in the middle of a character. */
function contextBefore(text: string, at: number): string {
  let s = text.slice(Math.max(0, at - CONTEXT_CHARS), at);
  if (s && isLow(s.charCodeAt(0))) s = s.slice(1);
  return s;
}
function contextAfter(text: string, at: number): string {
  let s = text.slice(at, at + CONTEXT_CHARS);
  if (s && isHigh(s.charCodeAt(s.length - 1))) s = s.slice(0, -1);
  return s;
}

const textOf = (paragraph: JSONContent): string => (paragraph.content ?? []).map((n) => (n.type === 'text' ? (n.text ?? '') : '')).join('');

/**
 * The body's blocks as `mdToDoc` reads them, each with where its lines are in the body: a block is
 * a run of lines that are not blank, as in `mdToDoc`, which makes one node of each.
 */
interface Block {
  node: JSONContent;
  /** Where the block's first line starts and its last line ends (its line break not included). */
  start: number;
  end: number;
}

function blocksOf(body: string): Block[] {
  const nodes = (mdToDoc(body).content ?? []).filter((n) => n.type === 'paragraph' || n.type === 'picture');
  const ranges: { start: number; end: number }[] = [];
  let open: { start: number; end: number } | null = null;
  const LINE = /\r\n|\r|\n|$/g;
  let at = 0;
  for (;;) {
    LINE.lastIndex = at;
    const m = LINE.exec(body)!;
    const line = body.slice(at, m.index);
    if (BLANK.test(line)) {
      if (open) ranges.push(open);
      open = null;
    } else if (open) open.end = m.index;
    else open = { start: at, end: m.index };
    if (m[0] === '') break;
    at = m.index + m[0].length;
  }
  if (open) ranges.push(open);
  // A body with no text reads as one empty paragraph, with no lines behind it.
  if (ranges.length === 0) return [];
  if (ranges.length !== nodes.length) throw new Error('The text could not be read paragraph by paragraph');
  return ranges.map((r, i) => ({ node: nodes[i]!, ...r }));
}

/** The text paragraphs of a body, with their plain text and offset in the whole plain text. */
function paragraphsOf(blocks: Block[]): { block: Block; text: string; offset: number }[] {
  let offset = 0;
  return blocks
    .filter((b) => b.node.type === 'paragraph')
    .map((block) => {
      const text = textOf(block.node);
      const p = { block, text, offset };
      offset += text.length + 1;
      return p;
    });
}

/** Every match of the query in the body, in reading order (F45, F46). */
export function findInText(body: string, query: Query): Match[] {
  if (!isSearchable(query)) return [];
  const re = matcher(query);
  const out: Match[] = [];
  paragraphsOf(blocksOf(body)).forEach(({ text, offset }, paragraph) => {
    for (const m of text.matchAll(re)) {
      const to = m.index + m[0].length;
      out.push({ paragraph, from: offset + m.index, to: offset + to, text: m[0], before: contextBefore(text, m.index), after: contextAfter(text, to) });
    }
  });
  return out;
}

type Marks = JSONContent['marks'];
const marksKey = (marks: Marks): string => JSON.stringify((marks ?? []).map((m) => m.type).sort());

/**
 * The paragraph with each range replaced by `replacement`, which takes the marks of the range's
 * first character. Ranges are in the paragraph's own plain text, in order, not overlapping.
 */
function replaceInParagraph(paragraph: JSONContent, ranges: { from: number; to: number }[], replacement: string): JSONContent {
  const marksAt: Marks[] = [];
  for (const n of paragraph.content ?? []) for (let i = 0; i < (n.text ?? '').length; i++) marksAt.push(n.marks);
  const text = textOf(paragraph);
  const pieces: { text: string; marks: Marks }[] = [];
  const push = (t: string, marks: Marks) => {
    if (!t) return;
    const last = pieces[pieces.length - 1];
    if (last && marksKey(last.marks) === marksKey(marks)) last.text += t;
    else pieces.push({ text: t, marks });
  };
  let at = 0;
  for (const r of ranges) {
    for (let i = at; i < r.from; i++) push(text[i]!, marksAt[i]);
    push(replacement, marksAt[r.from]);
    at = r.to;
  }
  for (let i = at; i < text.length; i++) push(text[i]!, marksAt[i]);
  const content = pieces.map((p): JSONContent => (p.marks?.length ? { type: 'text', text: p.text, marks: p.marks } : { type: 'text', text: p.text }));
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

/** Each character's text and marks, to tell whether a paragraph really changed. */
const shapeOf = (paragraph: JSONContent): string =>
  JSON.stringify((paragraph.content ?? []).flatMap((n) => [...(n.text ?? '')].map((c) => [c, marksKey(n.marks)])));

/**
 * The body with the chosen matches replaced by `replacement` (literal text, one line), and how many
 * matches were replaced: always the number chosen among `findInText`'s. Only paragraphs whose text
 * or marks change are written again, with the editor's writer; everything else keeps its bytes. When
 * nothing changes (nothing chosen, or a text replaced by itself), the very same body comes back.
 * Throws for a replacement holding a line break.
 */
export function replaceInText(body: string, query: Query, replacement: string, which: Which = 'all'): { body: string; replaced: number } {
  if (LINE_BREAK.test(replacement)) throw new Error('A replacement is one line');
  if (!isSearchable(query)) return { body, replaced: 0 };
  const re = matcher(query);
  const chosen = which === 'all' ? null : new Set(which);
  let index = 0;
  let replaced = 0;
  const edits: { start: number; end: number; md: string }[] = [];
  for (const { block, text } of paragraphsOf(blocksOf(body))) {
    const ranges: { from: number; to: number }[] = [];
    for (const m of text.matchAll(re)) {
      if (!chosen || chosen.has(index)) ranges.push({ from: m.index, to: m.index + m[0].length });
      index++;
    }
    if (ranges.length === 0) continue;
    replaced += ranges.length;
    const next = replaceInParagraph(block.node, ranges, replacement);
    if (shapeOf(next) === shapeOf(block.node)) continue;
    edits.push({ start: block.start, end: block.end, md: docToMd({ type: 'doc', content: [next] }) });
  }
  if (edits.length === 0) return { body, replaced };
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += body.slice(at, e.start) + e.md;
    at = e.end;
  }
  return { body: out + body.slice(at), replaced };
}
