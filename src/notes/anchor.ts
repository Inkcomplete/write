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
//    one) and curly and straight quotes read alike: `exact: false`;
// 3. for a quote of 20 characters or more, the place where `prefix` and `suffix` both still match
//    (an empty side matches only at a paragraph edge, and at least one side must hold words) with
//    between half and twice the quote's length between them, holding the same number of paragraph
//    breaks as the quote, nearest to `start`: `exact: false` (the words have changed);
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

/** Plain-text offsets; null = unplaced. */
export type Placement = { from: number; to: number; exact: boolean } | null;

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
const SPACE_RUN = /\s+/g;

/** A string with white space collapsed and quotes made straight, without a map back. */
function normalise(s: string): string {
  return s
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(SPACE_RUN, (run) => (run.includes('\n') ? '\n' : ' '));
}

interface Normalised {
  text: string;
  /** For each character of `text`: where it starts and ends in the original. */
  from: number[];
  to: number[];
}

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
      text += c.replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"');
      from.push(i);
      to.push(i + 1);
      i++;
    }
  }
  return { text, from, to };
}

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

/** Step 3: prefix and suffix still around a stretch of about the quote's length. */
function byContext(n: Normalised, a: TextAnchor): Placement {
  const quote = normalise(a.quote);
  const prefix = normalise(a.prefix);
  const suffix = normalise(a.suffix);
  if (!prefix.trim() && !suffix.trim()) return null;
  const text = n.text;
  const min = Math.ceil(quote.length / 2);
  const max = quote.length * 2;
  const breaks = count(quote, '\n');

  // Where the changed words could start: after the prefix, or at a paragraph start when it is empty.
  const starts = prefix
    ? occurrences(text, prefix).map((i) => i + prefix.length)
    : [0, ...occurrences(text, '\n').map((i) => i + 1)];
  // Where they could end: where the suffix starts, or at a paragraph end when it is empty.
  const ends = suffix ? occurrences(text, suffix) : [...occurrences(text, '\n'), text.length];

  let best: { from: number; to: number; d: number; off: number } | null = null;
  for (const s of starts) {
    let k = lastAtOrBefore(ends, s + min - 1, (e) => e) + 1;
    for (; k < ends.length && ends[k]! <= s + max; k++) {
      const e = ends[k]!;
      if (e <= s || count(text.slice(s, e), '\n') !== breaks) continue;
      const from = n.from[s]!;
      const to = n.to[e - 1]!;
      const d = Math.abs(from - a.start);
      const off = Math.abs(e - s - quote.length);
      if (!best || d < best.d || (d === best.d && (off < best.off || (off === best.off && from < best.from)))) {
        best = { from, to, d, off };
      }
    }
  }
  return best && { from: best.from, to: best.to, exact: false };
}

/** Where the anchor's words are in `plain` now (D4), or null when they cannot be found. */
export function findAnchor(plain: string, a: TextAnchor): Placement {
  if (!a.quote) return null;
  const near = (i: number) => Math.abs(i - a.start);

  // 1. Exact.
  const exact = bestOccurrence(plain, a.quote, a.prefix, a.suffix, near);
  if (exact >= 0) return { from: exact, to: exact + a.quote.length, exact: true };

  // 2. White space collapsed, quotes alike.
  const n = normalisedOf(plain);
  const quote = normalise(a.quote);
  if (quote.trim()) {
    const at = bestOccurrence(n.text, quote, normalise(a.prefix), normalise(a.suffix), (i) => near(n.from[i]!));
    if (at >= 0) return { from: n.from[at]!, to: n.to[at + quote.length - 1]!, exact: false };
  }

  // 3. The words changed, the context did not.
  if (a.quote.length >= FUZZY_MIN) return byContext(n, a);
  return null;
}
