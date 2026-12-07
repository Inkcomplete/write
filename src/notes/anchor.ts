// Finding the words a note points at (plan D4, keeping step 11 D3). Pure functions: nothing here reads
// or writes a file, and nothing changes a document.
//
// The plain text is the text of a document's text blocks joined by "\n", without marks: for a prose
// scene, note page or story bible entry the paragraphs `mdToDoc` builds; for a screenplay the `text`
// of each Fountain line, which is exactly what each `line` node of the script editor holds. Offsets
// into the plain text are what an anchor stores (`start`) and what `findAnchor` returns.
//
// Finding the words again, in order:
// 1. every exact occurrence of the quote, scored by how much of `prefix` and `suffix` still matches
//    around it, then by nearness to `start` (then the earlier one): `exact: true`;
// 2. the same with every run of white space read as one space (one line break when the run holds
//    one), curly and straight quotes read alike and letter case folded: `exact: false`, `match: 'near'`
//    (the same words: a screenplay line retyped to capitals is still found, D12);
// 3. for a quote of 20 characters or more, the place where `prefix` and `suffix` both still match,
//    with between half and twice the quote's length between them, holding the same number of
//    paragraph breaks as the quote, nearest to `start`: `exact: false`, `match: 'changed'` (the words
//    have changed). So that removed words are never put on other words (Task 4 review C1), only when
//    (a) one side holds at least two words, (b) the other side holds at least one word, or is empty
//    because the quote was at the very start or end of the whole text and the place still is, and
//    (c) the place shares at least half of the quote's distinct words (one, for a quote of one or two);
// 4. else null: the note is unplaced. Nothing is ever removed because of it.
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { JSONContent } from '@tiptap/core';
import { mdToDoc } from '../editor/markdown';
import { parseFountain } from '../screenplay/fountain';
import type { TextAnchor } from './types';

/** Text of a document's text blocks joined by "\n", no marks; offsets ⇄ ProseMirror positions. */
export interface PlainText {
  text: string;
  /** The document position of a plain-text offset (clamped to the text). */
  toPos(offset: number): number;
  /** The plain-text offset of a document position (a position between blocks goes to the nearest edge). */
  toOffset(pos: number): number;
}

/**
 * Plain-text offsets; null = unplaced. `match` tells the three ways of finding apart: the very words
 * (`exact`), the same words with other spaces, quote marks or letter case (`near`), or words that have
 * changed where the context still matches (`changed`, shown as “The words have changed since this note
 * was made.”). `exact` is `match === 'exact'`.
 */
export type Placement = { from: number; to: number; exact: boolean; match: 'exact' | 'near' | 'changed' } | null;

/** How far `prefix` and `suffix` reach either side of the quote (step 11 D2). */
const CONTEXT = 32;
/** Step 3 is tried only for a quote at least this long. */
const FUZZY_MIN = 20;

// ---- Plain text -----------------------------------------------------------

interface Segment {
  /** Offset within the block's text. */
  offset: number;
  /** Document position of its first character. */
  pos: number;
  len: number;
}
interface Block {
  /** Offset of the block's first character in the whole plain text. */
  offset: number;
  len: number;
  /** Positions of the block's content. */
  start: number;
  end: number;
  segs: Segment[];
}

/** Last index i with key(items[i]) <= value, or -1. */
function lastAtOrBefore<T>(items: T[], value: number, key: (t: T) => number): number {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(items[mid]!) <= value) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Any doc of text blocks: prose paragraphs or script lines. Inline nodes other than text count as nothing. */
export function plainTextOfDoc(doc: ProseMirrorNode): PlainText {
  const blocks: Block[] = [];
  const parts: string[] = [];
  let offset = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const start = pos + 1;
    const segs: Segment[] = [];
    let text = '';
    node.forEach((child, childOffset) => {
      if (!child.isText) return;
      segs.push({ offset: text.length, pos: start + childOffset, len: child.text!.length });
      text += child.text!;
    });
    blocks.push({ offset, len: text.length, start, end: start + node.content.size, segs });
    parts.push(text);
    offset += text.length + 1;
    return false;
  });
  const text = parts.join('\n');

  const toPos = (o: number): number => {
    if (blocks.length === 0) return 0;
    const at = Math.max(0, Math.min(o, text.length));
    const b = blocks[Math.max(0, lastAtOrBefore(blocks, at, (x) => x.offset))]!;
    const local = Math.min(at - b.offset, b.len);
    for (const s of b.segs) if (local <= s.offset + s.len) return s.pos + Math.max(0, local - s.offset);
    return b.segs.length ? b.end : b.start;
  };

  const toOffset = (p: number): number => {
    if (blocks.length === 0) return 0;
    const i = lastAtOrBefore(blocks, p, (x) => x.start);
    if (i < 0) return 0;
    const b = blocks[i]!;
    if (p >= b.end) return b.offset + b.len;
    for (const s of b.segs) {
      if (p < s.pos) return b.offset + s.offset;
      if (p <= s.pos + s.len) return b.offset + s.offset + (p - s.pos);
    }
    return b.offset + b.len;
  };

  return { text, toPos, toOffset };
}

function textOfBlock(node: JSONContent): string {
  return (node.content ?? []).map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join('');
}

/** A Markdown scene, note page or entry body, via mdToDoc; equals plainTextOfDoc(editor doc).text. */
export function plainTextOfMarkdown(body: string): string {
  return (mdToDoc(body).content ?? []).map(textOfBlock).join('\n');
}

/** A Fountain scene: each line's text, as each `line` node of the script editor holds it. */
export function plainTextOfFountain(body: string): string {
  return parseFountain(body).lines.map((l) => l.text).join('\n');
}

// ---- Making an anchor -----------------------------------------------------

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** The quote from `from` to `to`, up to 32 characters either side cut at paragraph edges, and `start`. */
export function makeAnchor(plain: string, from: number, to: number): TextAnchor {
  const a = Math.max(0, Math.min(from, to, plain.length));
  const b = Math.max(a, Math.min(Math.max(from, to), plain.length));
  let prefix = plain.slice(Math.max(0, a - CONTEXT), a);
  prefix = prefix.slice(prefix.lastIndexOf('\n') + 1);
  if (prefix && isLow(prefix.charCodeAt(0))) prefix = prefix.slice(1);
  let suffix = plain.slice(b, b + CONTEXT);
  const nl = suffix.indexOf('\n');
  if (nl >= 0) suffix = suffix.slice(0, nl);
  if (suffix && isHigh(suffix.charCodeAt(suffix.length - 1))) suffix = suffix.slice(0, -1);
  return { quote: plain.slice(a, b), prefix, suffix, start: a };
}

// ---- Finding it again -----------------------------------------------------

/** How many characters of `prefix` end at `from` and of `suffix` start at `to`. */
function contextScore(text: string, from: number, to: number, prefix: string, suffix: string): number {
  let n = 0;
  while (n < prefix.length && from - n - 1 >= 0 && text[from - n - 1] === prefix[prefix.length - n - 1]) n++;
  let m = 0;
  while (m < suffix.length && to + m < text.length && text[to + m] === suffix[m]) m++;
  return n + m;
}

/** The best occurrence of `quote` in `text`: most context matched, then the smallest `distance`, then the earliest. */
function bestOccurrence(text: string, quote: string, prefix: string, suffix: string, distance: (i: number) => number): number {
  let best = -1;
  let bestScore = -1;
  let bestDistance = Infinity;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
    const score = contextScore(text, i, i + quote.length, prefix, suffix);
    const d = distance(i);
    if (score > bestScore || (score === bestScore && d < bestDistance)) {
      best = i;
      bestScore = score;
      bestDistance = d;
    }
  }
  return best;
}

const SINGLE_QUOTES = /[‘’‚‛′]/g;
const DOUBLE_QUOTES = /[“”„‟″]/g;

interface Normalised {
  text: string;
  /** For each character of `text`: where it starts and ends in the original. */
  from: number[];
  to: number[];
}

/**
 * The one normalisation of step 2 and 3 (Task 4 review M4): every white-space run read as one space,
 * or one line break when it holds one; curly quotes made straight; letter case folded (a character
 * whose lower case is not one code unit is kept, so the map stays one to one).
 */
function normaliseWithMap(s: string): Normalised {
  let text = '';
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j]!)) j++;
      text += s.slice(i, j).includes('\n') ? '\n' : ' ';
      from.push(i);
      to.push(j);
      i = j;
    } else {
      const q = c.replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"');
      const low = q.toLowerCase();
      text += low.length === 1 ? low : q;
      from.push(i);
      to.push(i + 1);
      i++;
    }
  }
  return { text, from, to };
}

const normalise = (s: string): string => normaliseWithMap(s).text;

// One remembered normalisation: a margin places every note of a scene against the same text.
let lastPlain: string | null = null;
let lastNormalised: Normalised | null = null;
function normalisedOf(plain: string): Normalised {
  if (plain !== lastPlain) {
    lastNormalised = normaliseWithMap(plain);
    lastPlain = plain;
  }
  return lastNormalised!;
}

const count = (s: string, c: string) => s.split(c).length - 1;

/** Every index where `needle` starts in `hay`. */
function occurrences(hay: string, needle: string): number[] {
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) out.push(i);
  return out;
}

const WORD = /[\p{L}\p{N}]+/gu;
const wordsOf = (s: string): string[] => s.match(WORD) ?? [];

/** Step 3: prefix and suffix still around a stretch of about the quote's length (rules a–c above). */
function byContext(n: Normalised, a: TextAnchor): Placement {
  const quote = normalise(a.quote);
  const prefix = normalise(a.prefix);
  const suffix = normalise(a.suffix);
  const text = n.text;
  const before = wordsOf(prefix).length;
  const after = wordsOf(suffix).length;
  // (a) One side holds at least two words.
  if (before < 2 && after < 2) return null;
  // (b) The other side holds a word, or is empty at the very edge of the text. An anchor does not
  // store the text's length, so an empty suffix counts only where the place ends the text now.
  const atStart = !prefix && a.start === 0;
  const atEnd = !suffix;
  if (before === 0 && !atStart) return null;
  if (after === 0 && !atEnd) return null;
  // (c) The place shares at least half of the quote's distinct words.
  const quoteWords = new Set(wordsOf(quote));
  const need = quoteWords.size <= 2 ? 1 : Math.ceil(quoteWords.size / 2);
  if (quoteWords.size === 0) return null;
  const shares = (stretch: string) => {
    let k = 0;
    for (const w of new Set(wordsOf(stretch))) if (quoteWords.has(w)) k++;
    return k >= need;
  };

  const min = Math.ceil(quote.length / 2);
  const max = quote.length * 2;
  const breaks = count(quote, '\n');
  const starts = prefix ? occurrences(text, prefix).map((i) => i + prefix.length) : [0];
  const ends = suffix ? occurrences(text, suffix) : [text.length];

  let best: { from: number; to: number; d: number; off: number } | null = null;
  for (const s of starts) {
    let k = lastAtOrBefore(ends, s + min - 1, (e) => e) + 1;
    for (; k < ends.length && ends[k]! <= s + max; k++) {
      const e = ends[k]!;
      if (e <= s) continue;
      const stretch = text.slice(s, e);
      if (count(stretch, '\n') !== breaks || !shares(stretch)) continue;
      const from = n.from[s]!;
      const to = n.to[e - 1]!;
      const d = Math.abs(from - a.start);
      const off = Math.abs(e - s - quote.length);
      if (!best || d < best.d || (d === best.d && (off < best.off || (off === best.off && from < best.from)))) {
        best = { from, to, d, off };
      }
    }
  }
  return best && { from: best.from, to: best.to, exact: false, match: 'changed' };
}

/** Where the anchor's words are in `plain` now (D4), or null when they cannot be found. */
export function findAnchor(plain: string, a: TextAnchor): Placement {
  if (!a.quote) return null;
  const near = (i: number) => Math.abs(i - a.start);

  // 1. Exact.
  const exact = bestOccurrence(plain, a.quote, a.prefix, a.suffix, near);
  if (exact >= 0) return { from: exact, to: exact + a.quote.length, exact: true, match: 'exact' };

  // 2. White space collapsed, quotes alike, case folded.
  const n = normalisedOf(plain);
  const quote = normalise(a.quote);
  if (quote.trim()) {
    const at = bestOccurrence(n.text, quote, normalise(a.prefix), normalise(a.suffix), (i) => near(n.from[i]!));
    if (at >= 0) return { from: n.from[at]!, to: n.to[at + quote.length - 1]!, exact: false, match: 'near' };
  }

  // 3. The words changed, the context did not.
  if (a.quote.length >= FUZZY_MIN) return byContext(n, a);
  return null;
}
