// Decides which of Claude's proposed fixes may touch the writer's text, and turns each into the
// smallest character edits. Claude's answer is trusted for nothing but the strings it proposes:
// every position is found here, in the paragraph as it was sent.
//
// The guard (all deterministic). A proposed fix { find, replace } is dropped unless:
// - `find` is not empty, differs from `replace`, and appears exactly once in the paragraph;
// - neither holds a line break or a character outside the basic multilingual plane;
// - the words are the same apart from at most one (words: split at spaces and punctuation, with
//   apostrophes ignored), so spaces are added or removed only around punctuation;
// - a changed word keeps its first letter (any case), or swaps its first two letters, and needs
//   at most 1 edit if it has up to 4 letters, 2 up to 8, 3 beyond;
// - digits are unchanged;
// - the count of sentence ends (runs of . ! ? …) is unchanged, except one may be added where the
//   fix ends the paragraph;
// - the whole fix needs at most 3 character edits (insert, delete, replace, swap two neighbours);
// - it does not overlap a fix already taken, and the writer has not undone the same fix in the
//   same place (between the same two words) before.
// Then, for the answer as a whole: if the kept fixes together need more than
// max(3, paragraph length / 10) edits, the answer is discarded.
import type { FixKind } from '../assistant/assistantStore';

export type { FixKind };

export interface ProposedFix {
  find: string;
  replace: string;
  kind: FixKind;
}

/** One character edit in the paragraph text as sent: remove `remove` (0 or 1) characters at `at`, insert `insert`. */
export interface CharOp {
  at: number;
  remove: number;
  insert: string;
}

export interface PlannedFix {
  kind: FixKind;
  /** The changed word (with punctuation touching it) in the paragraph text: [start, end). */
  start: number;
  end: number;
  before: string;
  after: string;
  /** In ascending order of `at`; apply last first. */
  ops: CharOp[];
}

const KINDS: ReadonlySet<string> = new Set(['spelling', 'typo', 'punctuation']);
const MAX_EDITS_PER_FIX = 3;
/** A fix's changed core longer than this is no slip; it also bounds the edit-distance table. */
const MAX_CORE = 64;
const WORD_CHAR = /[\p{L}\p{N}'’]/u;
const SENTENCE_END = /[.!?…]+/g;
const ASTRAL_OR_BREAK = /[\uD800-\uDFFF\r\n\u2028\u2029]/;

export function isFixAnswer(v: unknown): v is { fixes: ProposedFix[] } {
  if (typeof v !== 'object' || v === null || !Array.isArray((v as { fixes?: unknown }).fixes)) return false;
  return (v as { fixes: unknown[] }).fixes.every((f) => {
    if (typeof f !== 'object' || f === null) return false;
    const { find, replace, kind } = f as Record<string, unknown>;
    return typeof find === 'string' && typeof replace === 'string' && typeof kind === 'string' && KINDS.has(kind);
  });
}

export const isWordChar = (ch: string | undefined): boolean => ch !== undefined && WORD_CHAR.test(ch);

/**
 * The words either side of [start, end) in `text`: where a fix sits, so a fix the writer undid is
 * recognised in its place (even after edits elsewhere in the paragraph) and only there.
 */
export function placeOf(text: string, start: number, end: number): string {
  let a = start;
  while (a > 0 && !isWordChar(text[a - 1])) a--;
  const left = a;
  while (a > 0 && isWordChar(text[a - 1])) a--;
  let b = end;
  while (b < text.length && !isWordChar(text[b])) b++;
  const right = b;
  while (b < text.length && isWordChar(text[b])) b++;
  return `${text.slice(a, left)}|${text.slice(right, b)}`;
}

/** Optimal string alignment distance and the character edits that achieve it. */
function align(a: string, b: string): { distance: number; ops: CharOp[] } {
  const n = a.length;
  const m = b.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  const ops: CharOp[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const here = d[i]![j]!;
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && here === d[i - 1]![j - 1]) {
      i--;
      j--;
    } else if (i > 0 && j > 0 && here === d[i - 1]![j - 1]! + 1) {
      ops.unshift({ at: i - 1, remove: 1, insert: b[j - 1]! });
      i--;
      j--;
    } else if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] && here === d[i - 2]![j - 2]! + 1) {
      // A swap of two neighbours: two replacements, so each character keeps its own marks.
      ops.unshift({ at: i - 2, remove: 1, insert: b[j - 2]! }, { at: i - 1, remove: 1, insert: b[j - 1]! });
      i -= 2;
      j -= 2;
    } else if (i > 0 && here === d[i - 1]![j]! + 1) {
      ops.unshift({ at: i - 1, remove: 1, insert: '' });
      i--;
    } else {
      ops.unshift({ at: i, remove: 0, insert: b[j - 1]! });
      j--;
    }
  }
  return { distance: d[n]![m]!, ops };
}

/** The character edits turning `a` into `b`, positions in `a`; only the differing middle is aligned. */
export function charOps(a: string, b: string): CharOp[] {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return align(a.slice(p, a.length - s), b.slice(p, b.length - s)).ops.map((op) => ({ ...op, at: op.at + p }));
}

function words(s: string): string[] {
  return s
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

const editsAllowed = (length: number): number => (length <= 4 ? 1 : length <= 8 ? 2 : 3);

/** Whether find → replace keeps the words, apart from one word corrected as a slip. */
function wordsKept(find: string, replace: string): boolean {
  const a = words(find);
  const b = words(replace);
  if (a.length !== b.length) return false;
  const changed = a.flatMap((w, i) => (w === b[i] ? [] : [[w, b[i]!] as const]));
  if (changed.length === 0) return true;
  if (changed.length > 1) return false;
  const [w, v] = changed[0]!;
  if (Math.max(w.length, v.length) > MAX_CORE) return false;
  const sameStart = w[0]!.toLowerCase() === v[0]!.toLowerCase();
  const swappedStart = w.length > 1 && v.length > 1 && w[0] === v[1] && w[1] === v[0];
  return (sameStart || swappedStart) && align(w, v).distance <= editsAllowed(w.length);
}

const digits = (s: string): string => s.replace(/\D/g, '');
const sentenceEnds = (s: string): number => s.match(SENTENCE_END)?.length ?? 0;

/**
 * The fixes that pass the guard, located in `text` (the paragraph exactly as sent). Empty if none
 * pass, or if together they would change too much.
 */
export function planFixes(
  text: string,
  proposed: ProposedFix[],
  declined: (before: string, after: string, place: string) => boolean,
): PlannedFix[] {
  const taken: Array<PlannedFix & { span: [number, number] }> = [];
  let total = 0;
  for (const { find, replace, kind } of proposed) {
    if (!find || find === replace || ASTRAL_OR_BREAK.test(find) || ASTRAL_OR_BREAK.test(replace)) continue;
    const at = text.indexOf(find);
    if (at < 0 || text.indexOf(find, at + 1) >= 0) continue;
    if (!wordsKept(find, replace) || digits(find) !== digits(replace)) continue;
    const endsParagraph = at + find.length === text.length;
    const addedEnds = sentenceEnds(replace) - sentenceEnds(find);
    if (addedEnds !== 0 && !(endsParagraph && addedEnds === 1)) continue;

    let p = 0;
    while (p < find.length && p < replace.length && find[p] === replace[p]) p++;
    let s = 0;
    while (s < find.length - p && s < replace.length - p && find[find.length - 1 - s] === replace[replace.length - 1 - s]) s++;
    const coreA = find.slice(p, find.length - s);
    const coreB = replace.slice(p, replace.length - s);
    if (coreA.length > MAX_CORE || coreB.length > MAX_CORE) continue;
    const { distance, ops } = align(coreA, coreB);
    if (distance === 0 || distance > MAX_EDITS_PER_FIX) continue;

    // The changed span in the paragraph, widened to whole words for showing and underlining.
    let start = at + p;
    let end = at + p + coreA.length;
    while (start > 0 && isWordChar(text[start - 1])) start--;
    while (end < text.length && isWordChar(text[end])) end++;
    const before = text.slice(start, end);
    const after = text.slice(start, at + p) + coreB + text.slice(at + p + coreA.length, end);
    if (declined(before, after, placeOf(text, start, end))) continue;

    const span: [number, number] = [Math.min(at, start), Math.max(at + find.length, end)];
    if (taken.some((t) => span[0] < t.span[1] && t.span[0] < span[1])) continue;
    taken.push({ kind, start, end, before, after, ops: ops.map((op) => ({ ...op, at: op.at + at + p })), span });
    total += distance;
  }
  if (total > Math.max(MAX_EDITS_PER_FIX, Math.ceil(text.length / 10))) return [];
  return taken.map(({ span: _span, ...f }) => f);
}
