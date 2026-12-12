// Finding the words a note points at (plan D4, keeping step 11 D3). Pure functions: nothing here reads
// or writes a file, and nothing changes a document.
//
// The plain text is the text of a document's text blocks joined by "\n", without marks: for a prose
// scene, note page or story bible entry the paragraphs and list items `mdToBlocks` reads; for a screenplay the `text`
// of each Fountain line, which is exactly what each `line` node of the script editor holds. Offsets
// into the plain text are what an anchor stores (`start`) and what `findAnchor` returns.
//
// Finding the words again, in order:
// 1. every exact occurrence of the quote, scored by how much of `prefix` and `suffix` still matches
//    around it, then by nearness to `start` (then the earlier one): `exact: true`;
// 2. the same with every run of white space read as one space (one line break when the run holds
//    one), curly and straight quotes read alike and letter case folded: `exact: false`, `match: 'near'`
//    (the same words: a screenplay line retyped to capitals is still found, D12). A place that
//    differs from the quote in letter case also needs the stored context to match on at least one
//    side with at least one whole word (6a review: a deleted `Hope was all he had.` is never put on
//    `hope` in another sentence);
// 3. for a quote of 20 characters or more, the place where `prefix` and `suffix` both still match,
//    with between half and twice the quote's length between them, holding the same number of
//    paragraph breaks as the quote, nearest to `start`: `exact: false`, `match: 'changed'` (the words
//    have changed). So that removed words are never put on other words (Task 4 review C1, 6a
//    re-review), only when (a) one side holds at least two words; (b) the other side holds at least
//    one word, or is empty where it touches the edge of the whole text or of a paragraph (a side
//    holding only punctuation never counts as an edge); a place that relies on a paragraph edge
//    rather than the edge of the whole text must also hold the quote's words in order with at most
//    one word changed, added or removed; and (c) the place shares at least half
//    of the quote's distinct words (one, for a quote of one or two);
// 4. else null: the note is unplaced. Nothing is ever removed because of it.
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { JSONContent } from '@tiptap/core';
import { mdToBlocks } from '../editor/markdown';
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

/** Any doc of text blocks: prose paragraphs or script lines. Inline nodes other than text, and blocks with no text (a picture), count as nothing. */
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

/**
 * A Markdown scene, note page or entry body, via mdToBlocks: the text of every paragraph and every
 * list item, joined by "\n"; equals plainTextOfDoc(editor doc).text. A picture holds no text and
 * gives nothing, not even a line (step 7, preflight F21); nor do a list's marker lines.
 */
export function plainTextOfMarkdown(body: string): string {
  return mdToBlocks(body)
    .flatMap((b) => (b.kind === 'paragraph' || b.kind === 'item' ? [textOfBlock(b.node)] : []))
    .join('\n');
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
function bestOccurrence(
  text: string,
  quote: string,
  prefix: string,
  suffix: string,
  distance: (i: number) => number,
  fits: (i: number) => boolean = () => true,
): number {
  let best = -1;
  let bestScore = -1;
  let bestDistance = Infinity;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
    if (!fits(i)) continue;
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

/** Whether two word lists differ by at most one word changed, added or removed. */
function withinOneWord(x: string[], y: string[]): boolean {
  if (Math.abs(x.length - y.length) > 1) return false;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  let j = 0;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  return x.length - i - j <= 1 && y.length - i - j <= 1;
}

/** Where a stretch may start or end, and whether that relies on a paragraph edge (the strict test). */
interface Edge {
  at: number;
  /** Where the place rests on a paragraph edge rather than on words: the strict test applies. */
  strict: boolean;
}

/** Step 3: prefix and suffix still around a stretch of about the quote's length (rules a–c above). */
function byContext(n: Normalised, a: TextAnchor): Placement {
  const quote = normalise(a.quote);
  const prefix = normalise(a.prefix);
  const suffix = normalise(a.suffix);
  const text = n.text;
  const before = wordsOf(prefix).length;
  const after = wordsOf(suffix).length;
  // (a) One side holds at least two words: a place never rests on edges alone (6a re-review).
  if (before < 2 && after < 2) return null;
  // (c) The place shares at least half of the quote's distinct words.
  const quoteWords = new Set(wordsOf(quote));
  if (quoteWords.size === 0) return null;
  const need = quoteWords.size <= 2 ? 1 : Math.ceil(quoteWords.size / 2);
  const quoteWords0 = wordsOf(quote);
  const shared = (stretch: string) => {
    let k = 0;
    for (const w of new Set(wordsOf(stretch))) if (quoteWords.has(w)) k++;
    return k;
  };

  // (b) Where the place may start: after the prefix where it holds words; else, for an empty prefix,
  // at a paragraph start (the start of the text included), always under the strict test (6a
  // re-review 2, O1); and the same at the end for an empty suffix (Task 10 review I2). A prefix of
  // punctuation alone gives no place (6a re-review N2).
  const paraStart = (i: number) => i === 0 || text[i - 1] === '\n';
  const paraEnd = (i: number) => i === text.length || text[i] === '\n';
  let starts: Edge[];
  if (before > 0) starts = occurrences(text, prefix).map((i) => ({ at: i + prefix.length, strict: false }));
  else if (!prefix) {
    starts = [];
    for (let i = 0; i <= text.length; i++) if (paraStart(i)) starts.push({ at: i, strict: true });
  } else return null;
  let ends: Edge[];
  if (after > 0) ends = occurrences(text, suffix).map((i) => ({ at: i, strict: false }));
  else if (!suffix) {
    ends = [];
    for (let i = 0; i <= text.length; i++) if (paraEnd(i)) ends.push({ at: i, strict: true });
  } else return null;

  const min = Math.ceil(quote.length / 2);
  const max = quote.length * 2;
  const breaks = count(quote, '\n');

  let best: { from: number; to: number; d: number; off: number } | null = null;
  for (const s of starts) {
    let k = lastAtOrBefore(ends, s.at + min - 1, (e) => e.at) + 1;
    for (; k < ends.length && ends[k]!.at <= s.at + max; k++) {
      const e = ends[k]!;
      if (e.at <= s.at) continue;
      const stretch = text.slice(s.at, e.at);
      if (count(stretch, '\n') !== breaks) continue;
      const k2 = shared(stretch);
      if (k2 < need) continue;
      // A place resting on a paragraph edge: the quote's words with at most one word changed, added or
      // removed (6a review; re-review: read in order, so two changed words never pass).
      if ((s.strict || e.strict) && !withinOneWord(wordsOf(stretch), quoteWords0)) continue;
      const from = n.from[s.at]!;
      const to = n.to[e.at - 1]!;
      const d = Math.abs(from - a.start);
      const off = Math.abs(e.at - s.at - quote.length);
      if (!best || d < best.d || (d === best.d && (off < best.off || (off === best.off && from < best.from)))) {
        best = { from, to, d, off };
      }
    }
  }
  return best && { from: best.from, to: best.to, exact: false, match: 'changed' };
}

/** White space and quote marks as step 2 reads them, letter case kept. */
const sameButCase = (s: string): string =>
  s.replace(/\s+/g, (m) => (m.includes('\n') ? '\n' : ' ')).replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"');

const WORD_CHAR = /[\p{L}\p{N}]/u;

/** Whether `matched` (the end of `side` that matched, or its start for a suffix) holds a whole word. */
function holdsWord(side: string, k: number, atEnd: boolean): boolean {
  if (k === 0) return false;
  let matched = atEnd ? side.slice(side.length - k) : side.slice(0, k);
  // A word cut by where the match stopped is not a whole word.
  if (k < side.length) {
    const outside = atEnd ? side[side.length - k - 1]! : side[k]!;
    if (WORD_CHAR.test(outside)) matched = atEnd ? matched.replace(/^[\p{L}\p{N}]+/u, '') : matched.replace(/[\p{L}\p{N}]+$/u, '');
  }
  return wordsOf(matched).length > 0;
}

/** Step 2's context test for a place in another letter case: one side matches with a whole word. */
function contextHoldsWord(text: string, from: number, to: number, prefix: string, suffix: string): boolean {
  let k = 0;
  while (k < prefix.length && from - k - 1 >= 0 && text[from - k - 1] === prefix[prefix.length - k - 1]) k++;
  let m = 0;
  while (m < suffix.length && to + m < text.length && text[to + m] === suffix[m]) m++;
  return holdsWord(prefix, k, true) || holdsWord(suffix, m, false);
}

/**
 * How words in the text compare with a note's stored quote, as `findAnchor` would say: the same
 * (`exact`), the same but for white space, quote marks or letter case (`near`), or other (`changed`).
 */
export function matchOf(words: string, quote: string): 'exact' | 'near' | 'changed' {
  if (words === quote) return 'exact';
  return normalise(words) === normalise(quote) ? 'near' : 'changed';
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
    const prefix = normalise(a.prefix);
    const suffix = normalise(a.suffix);
    const wanted = sameButCase(a.quote);
    // Another letter case counts only with a whole word of context around it.
    const fits = (i: number) =>
      sameButCase(plain.slice(n.from[i]!, n.to[i + quote.length - 1]!)) === wanted ||
      contextHoldsWord(n.text, i, i + quote.length, prefix, suffix);
    const at = bestOccurrence(n.text, quote, prefix, suffix, (i) => near(n.from[i]!), fits);
    if (at >= 0) return { from: n.from[at]!, to: n.to[at + quote.length - 1]!, exact: false, match: 'near' };
  }

  // 3. The words changed, the context did not.
  if (a.quote.length >= FUZZY_MIN) return byContext(n, a);
  return null;
}
