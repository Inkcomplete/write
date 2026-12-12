// Find and replace in one scene's, note page's or entry's text (step 8, T5; preflight F45, F46).
// Pure: nothing here reads or writes a file.
//
// Everything goes through the editor's own reading of the Markdown (`mdToBlocks`), never through a
// substitution on the file:
// - a match is in one paragraph's or list item's plain text, the text the writer sees and note
//   anchors use (`plainTextOfMarkdown`): escapes are read, marks are not text, so a match can run
//   across an italic boundary; never across paragraphs or items; never inside a picture (its
//   description and caption are not searched) or a list's marker line;
// - a replace changes the paragraph or item as a document (the replacement takes the marks of the
//   match's first character, and is literal text) and writes that block with the editor's own writer
//   (`blockLine`). Every other block, and every picture line, keeps its bytes, line breaks included:
//   they are copied from the text as it was. Only if that would change what the blocks read as (the
//   paragraph under a list now reads as its next item, an end marker is no longer needed) is the
//   whole body written again by the editor's writer (`blocksToMd`), which puts in or leaves out the
//   end marker and escapes as the stored form needs.
import type { JSONContent } from '@tiptap/core';
import { blockLine, blocksToMd, mdToBlocks, type MdBlock } from '../editor/markdown';

/** What is looked for: literal text on one line (F46). */
export interface Query {
  text: string;
  /** Off: letters compared without case (Unicode). */
  matchCase: boolean;
  /** No letter, digit or `_` directly before or after the match. */
  wholeWords: boolean;
}

/**
 * One match. `from` and `to` are offsets into the whole plain text (the paragraphs and list items
 * joined by "\n", pictures and marker lines giving nothing): the offsets a note anchor stores, and
 * what `PlainText.toPos` of the open editor takes. `paragraph` is the index of its paragraph or item
 * among the paragraphs and items.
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
 * The body's blocks as `mdToBlocks` reads them, each with where its lines are in the body: a block
 * is a run of lines that are not blank, as in `mdToBlocks`, which makes one block of each.
 */
interface Block {
  block: MdBlock;
  /** Where the block's first line starts and its last line ends (its line break not included). */
  start: number;
  end: number;
}

function blocksOf(body: string): Block[] {
  const blocks = mdToBlocks(body);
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
  if (ranges.length !== blocks.length) throw new Error('The text could not be read paragraph by paragraph');
  return ranges.map((r, i) => ({ block: blocks[i]!, ...r }));
}

type TextBlock = Extract<MdBlock, { kind: 'paragraph' | 'item' }>;
const isText = (b: MdBlock): b is TextBlock => b.kind === 'paragraph' || b.kind === 'item';

/** The paragraphs and items of a body, with their plain text and offset in the whole plain text. */
function paragraphsOf(blocks: Block[]): { at: Block; block: TextBlock; text: string; offset: number }[] {
  let offset = 0;
  return blocks.flatMap((at) => {
    if (!isText(at.block)) return [];
    const text = textOf(at.block.node);
    const p = { at, block: at.block, text, offset };
    offset += text.length + 1;
    return [p];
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
  const blocks = blocksOf(body);
  const changed = new Map<Block, TextBlock>();
  for (const { at, block, text } of paragraphsOf(blocks)) {
    const ranges: { from: number; to: number }[] = [];
    for (const m of text.matchAll(re)) {
      if (!chosen || chosen.has(index)) ranges.push({ from: m.index, to: m.index + m[0].length });
      index++;
    }
    if (ranges.length === 0) continue;
    replaced += ranges.length;
    const next = replaceInParagraph(block.node, ranges, replacement);
    if (shapeOf(next) === shapeOf(block.node)) continue;
    changed.set(at, { ...block, node: next });
  }
  if (changed.size === 0) return { body, replaced };
  let out = '';
  let from = 0;
  for (const [at, block] of changed) {
    out += body.slice(from, at.start) + blockLine(block);
    from = at.end;
  }
  out += body.slice(from);
  // A block written empty is no block: an emptied paragraph is gone (an emptied item is its bare marker).
  const kinds = (list: readonly MdBlock[]) => list.map((b) => b.kind).join(' ');
  const expected = blocks.flatMap((b) => (changed.has(b) && blockLine(changed.get(b)!) === '' ? [] : [b.block]));
  if (kinds(mdToBlocks(out)) === kinds(expected)) return { body: out, replaced };
  // The edit changes how the blocks around it read: the whole body, written as the stored form needs.
  return { body: blocksToMd(blocks.map((b) => changed.get(b) ?? b.block)), replaced };
}
