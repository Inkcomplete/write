// Decides which of Claude's proposed fixes may touch the writer's text, and turns each into the
// smallest character edits. Claude's answer is trusted for nothing but the strings it proposes:
// every position is found here, in the paragraph as it was sent.
//
// The guard (all deterministic). A proposed fix { find, replace } is dropped unless:
// - `find` is not empty, differs from `replace`, and appears exactly once in the paragraph;
// - neither holds a line break or a character outside the basic multilingual plane;
// - digits are unchanged;
// - punctuation is unchanged, except: spaces added or removed next to a mark; a doubled mark
//   (two of , . ; : ! ?) reduced to one; a full stop added at the very end of the paragraph,
//   only after a letter or a digit.
//   So no comma is added or removed, no sentence mark becomes another, and no quotation mark,
//   dash, hyphen or ellipsis is changed, added or removed;
// - runs of spaces not next to a mark are unchanged (words are never split or joined);
// - the words are the same apart from at most one, and that one:
//   - holds no apostrophe, and gains one only if it is a listed contraction written without it
//     that is no word itself (dont -> don't, youre -> you're; never its, ill, were, well, lets);
//   - holds no letter outside ASCII, and gains or loses no diacritic;
//   - is not a story-bible name or alias (case-insensitive), and is not capitalised unless it
//     starts a sentence;
//   - changes no letter's case (compared letter by letter after aligning), except a lone i -> I
//     and the first letter of a sentence becoming a capital;
//   - is not a British/American spelling swap, either way (colour/color, realise/realize,
//     centre/center, travelled/traveled, grey/gray, defence/defense, catalogue/catalog...);
//   - keeps its first letter, or swaps its first two letters, and needs at most 1 edit if it has
//     up to 4 letters, 2 up to 8, 3 beyond;
// - the whole fix needs at most 3 character edits (insert, delete, replace, swap two neighbours);
// - it does not overlap a fix already taken, and the writer has not undone the same fix in the
//   same place (between the same two words) before.
// Then, for the answer as a whole: if the kept fixes together need more than
// max(3, paragraph length / 10) edits, the answer is discarded.
// What it cannot catch: a real word swapped for another real word that passes these rules
// (now -> not, there -> their); see the report for the full list.
import type { FixKind } from '../assistant/assistantStore';
import { carriesPicture } from '../project/pictures';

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

const editsAllowed = (length: number): number => (length <= 4 ? 1 : length <= 8 ? 2 : 3);

/** A word: letters and digits, with apostrophes inside it or one at its end ("don't", "goin'"). */
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*['’]?/gu;
const APOSTROPHE = /['’]/g;
const HAS_APOSTROPHE = /['’]/;
const NON_ASCII_LETTER = /[^\x00-\x7F]/;
/** Marks that may be doubled by a slip and reduced to one. */
const DOUBLABLE = new Set([',', '.', ';', ':', '!', '?']);
/** Skipped when looking back for the end of the previous sentence. */
const BEFORE_SENTENCE = /[\s"'“”‘’«»()[\]]/;

function wordsOf(s: string): Array<{ word: string; at: number }> {
  return [...s.matchAll(WORD)].map((m) => ({ word: m[0], at: m.index }));
}

/** Everything that is neither part of a word nor a space: punctuation, quotation marks, dashes. */
function marksOf(s: string): string {
  return s.replace(WORD, '').replace(/\s/g, '');
}

/** The number of runs of spaces, leaving out spaces next to a mark (which a fix may add or remove). */
function spaceRuns(s: string): number {
  const masked = s.replace(WORD, (w) => 'a'.repeat(w.length));
  const kept = masked.replace(/\s+/g, (run, i: number) => {
    const before = masked[i - 1];
    const after = masked[i + run.length];
    const isMark = (c: string | undefined) => c !== undefined && c !== 'a' && !/\s/.test(c);
    return isMark(before) || isMark(after) ? '' : ' ';
  });
  return kept.match(/ /g)?.length ?? 0;
}

/** Whether the marks of `find` may become those of `replace`. */
function marksKept(a: string, b: string, endsParagraph: boolean, replace: string): boolean {
  if (a === b) return true;
  // A missing full stop at the very end of the paragraph.
  if (endsParagraph && b === `${a}.` && /[\p{L}\p{N}]$/u.test(replace.slice(0, -1))) return true;
  // A doubled mark (not an ellipsis) reduced to one.
  if (b.length === a.length - 1) {
    for (let i = 0; i < a.length; i++) {
      if (a.slice(0, i) + a.slice(i + 1) !== b) continue;
      const c = a[i]!;
      let from = i;
      let to = i;
      while (from > 0 && a[from - 1] === c) from--;
      while (to < a.length - 1 && a[to + 1] === c) to++;
      if (DOUBLABLE.has(c) && to - from === 1) return true;
    }
  }
  return false;
}

/** Whether the word at `offset` of `text` begins a sentence. */
function startsSentence(text: string, offset: number): boolean {
  let j = offset - 1;
  while (j >= 0 && BEFORE_SENTENCE.test(text[j]!)) j--;
  return j < 0 || /[.!?…]/.test(text[j]!);
}

const nameKey = (s: string): string => s.normalize('NFC').toLowerCase();

/**
 * Contractions written without their apostrophe that are not words themselves, with the one form
 * each may become. Anything else never gains an apostrophe (its, ill, were, well, lets, dogs...).
 */
const CONTRACTIONS: ReadonlyMap<string, string> = new Map(
  [
    "don't", "doesn't", "didn't", "isn't", "aren't", "wasn't", "weren't", "hasn't", "haven't", "hadn't",
    "wouldn't", "couldn't", "shouldn't", "mustn't", "needn't", "can't", "won't", "ain't", "I'm", "I've",
    "you're", "you've", "you'll", "they're", "they've", "they'll", "we've", "that's", "what's", "here's", "there's",
  ].map((c) => [c.replace("'", '').toLowerCase(), c]),
);

/** British and American endings, as [one, other] (stems of at least 3 letters). */
const VARIANT_ENDINGS: ReadonlyArray<readonly [string, string]> = [
  ['our', 'or'], ['ours', 'ors'], ['oured', 'ored'], ['ouring', 'oring'],
  ['ise', 'ize'], ['ises', 'izes'], ['ised', 'ized'], ['ising', 'izing'], ['isation', 'ization'], ['isations', 'izations'],
  ['yse', 'yze'], ['yses', 'yzes'], ['ysed', 'yzed'], ['ysing', 'yzing'],
  ['re', 'er'], ['res', 'ers'],
  ['ogue', 'og'], ['ogues', 'ogs'],
  ['ence', 'ense'], ['ences', 'enses'],
  ['lled', 'led'], ['lling', 'ling'], ['ller', 'ler'], ['llers', 'lers'],
];
/** Variant spellings that may sit anywhere in a word (colourful, greyish). */
const VARIANT_INFIXES: ReadonlyArray<readonly [string, string]> = [['grey', 'gray'], ['our', 'or']];

function swapsTo(w: string, v: string, a: string, b: string, endOnly: boolean): boolean {
  for (let i = w.indexOf(a); i >= 0; i = w.indexOf(a, i + 1)) {
    if (endOnly && (i + a.length !== w.length || i < 3)) continue;
    if (w.slice(0, i) + b + w.slice(i + a.length) === v) return true;
  }
  return false;
}

/** Whether `w` → `v` is only a change between British and American spelling, either way. */
export function isVariantSwap(w: string, v: string): boolean {
  const x = w.toLowerCase();
  const y = v.toLowerCase();
  for (const [a, b] of VARIANT_ENDINGS) if (swapsTo(x, y, a, b, true) || swapsTo(y, x, a, b, true)) return true;
  for (const [a, b] of VARIANT_INFIXES) {
    if ((swapsTo(x, y, a, b, false) || swapsTo(y, x, a, b, false)) && (a === 'grey' || x.length - a.length >= 3)) return true;
  }
  return false;
}

const isUpper = (c: string | undefined): boolean => c !== undefined && /\p{Lu}/u.test(c);

/** Whether a slip correction may turn word `w` into `v`, where `w` sits at `offset` in `text`. */
function wordFixAllowed(w: string, v: string, text: string, offset: number, names: ReadonlySet<string>): boolean {
  if (Math.max(w.length, v.length) > MAX_CORE) return false;
  if (HAS_APOSTROPHE.test(w)) return false; // "goin'", "don't" are the writer's
  if (NON_ASCII_LETTER.test(w) || NON_ASCII_LETTER.test(v.replace(APOSTROPHE, ''))) return false;
  if (names.has(nameKey(w)) || names.has(nameKey(v))) return false;
  const first = startsSentence(text, offset);
  if (isUpper(w[0]) && !first) return false; // a name, or a word the writer capitalised
  if (HAS_APOSTROPHE.test(v)) {
    // Only a listed contraction, into its one form ("dont" → "don't", "Im" → "I'm").
    const form = CONTRACTIONS.get(w.toLowerCase());
    if (!form) return false;
    const expected = isUpper(w[0]) ? form[0]!.toUpperCase() + form.slice(1) : form;
    return v.replace(APOSTROPHE, "'") === expected && w.slice(1) === w.slice(1).toLowerCase();
  }
  if (isVariantSwap(w, v)) return false; // the writer's spelling variety
  const { distance, ops } = align(w, v);
  // Case, letter by letter after aligning: no capital may appear or go, but for a lone i and the
  // first letter of a sentence becoming a capital.
  if (!(w === 'i' && v === 'I')) {
    for (const op of ops) {
      const gone = op.remove === 1 && isUpper(w[op.at]);
      const comes = isUpper(op.insert);
      const sentenceStart = first && op.at === 0 && op.remove === 1 && comes && !gone;
      if ((gone || comes) && !sentenceStart) {
        // A replaced letter keeping its case (an upper letter replaced by another upper) is no case change.
        if (op.remove === 1 && gone && comes) continue;
        return false;
      }
    }
  }
  const sameStart = w[0]!.toLowerCase() === v[0]!.toLowerCase();
  const swappedStart = w.length > 1 && v.length > 1 && w[0]!.toLowerCase() === v[1]!.toLowerCase() && w[1]!.toLowerCase() === v[0]!.toLowerCase();
  return (sameStart || swappedStart) && distance <= editsAllowed(w.length);
}

/** Whether find → replace keeps every word but one, and that one is corrected as a slip. */
function wordsKept(text: string, at: number, find: string, replace: string, names: ReadonlySet<string>): boolean {
  const a = wordsOf(find);
  const b = wordsOf(replace);
  if (a.length !== b.length) return false;
  const changed = a.flatMap((w, i) => (w.word === b[i]!.word ? [] : [[w, b[i]!] as const]));
  if (changed.length === 0) return true;
  if (changed.length > 1) return false;
  const [w, v] = changed[0]!;
  return wordFixAllowed(w.word, v.word, text, at + w.at, names);
}

const digits = (s: string): string => s.replace(/\D/g, '');

export interface GuardOptions {
  /** Whether the writer undid or dismissed this fix in this place before. */
  declined?: (before: string, after: string, place: string) => boolean;
  /** Story-bible names and aliases: words equal to one of them (any case) are never changed. */
  names?: readonly string[];
  /** Whether a missing full stop at the very end of the text may be added (default true; not in a screenplay line). */
  finalStop?: boolean;
}

/**
 * The fixes that pass the guard, located in `text` (the paragraph exactly as sent). Empty if none
 * pass, or if together they would change too much.
 */
export function planFixes(text: string, proposed: ProposedFix[], options: GuardOptions = {}): PlannedFix[] {
  const declined = options.declined ?? (() => false);
  const names = new Set((options.names ?? []).map(nameKey));
  const taken: Array<PlannedFix & { span: [number, number] }> = [];
  let total = 0;
  for (const { find, replace, kind } of proposed) {
    if (!find || find === replace || ASTRAL_OR_BREAK.test(find) || ASTRAL_OR_BREAK.test(replace)) continue;
    const at = text.indexOf(find);
    if (at < 0 || text.indexOf(find, at + 1) >= 0) continue;
    if (digits(find) !== digits(replace)) continue;
    const endsParagraph = (options.finalStop ?? true) && at + find.length === text.length;
    if (!marksKept(marksOf(find), marksOf(replace), endsParagraph, replace)) continue;
    if (spaceRuns(find) !== spaceRuns(replace)) continue;
    if (!wordsKept(text, at, find, replace, names)) continue;

    let p = 0;
    while (p < find.length && p < replace.length && find[p] === replace[p]) p++;
    let s = 0;
    while (s < find.length - p && s < replace.length - p && find[find.length - 1 - s] === replace[replace.length - 1 - s]) s++;
    const coreA = find.slice(p, find.length - s);
    const coreB = replace.slice(p, replace.length - s);
    if (coreA.length > MAX_CORE || coreB.length > MAX_CORE) continue;
    const { distance, ops } = align(coreA, coreB);
    if (distance === 0 || distance > MAX_EDITS_PER_FIX) continue;

    // The changed span in the paragraph, widened to everything between spaces (the word and the
    // punctuation touching it): what is shown, underlined and tracked.
    const { start, end } = widen(text, at + p, at + p + coreA.length);
    const before = text.slice(start, end);
    const after = text.slice(start, at + p) + coreB + text.slice(at + p + coreA.length, end);
    if (declined(before, after, placeOf(text, start, end))) continue;
    // Never a picture marker or path into the text (F22).
    if (carriesPicture(after) && !carriesPicture(before)) continue;

    const span: [number, number] = [Math.min(at, start), Math.max(at + find.length, end)];
    if (taken.some((t) => span[0] < t.span[1] && t.span[0] < span[1])) continue;
    taken.push({ kind, start, end, before, after, ops: ops.map((op) => ({ ...op, at: op.at + at + p })), span });
    total += distance;
  }
  if (total > Math.max(MAX_EDITS_PER_FIX, Math.ceil(text.length / 10))) return [];
  return taken.map(({ span: _span, ...f }) => f);
}

/** [start, end) widened to the nearest spaces (or the ends of `text`) on both sides. */
export function widen(text: string, start: number, end: number): { start: number; end: number } {
  let a = start;
  let b = end;
  while (a > 0 && !/\s/.test(text[a - 1]!)) a--;
  while (b < text.length && !/\s/.test(text[b]!)) b++;
  return { start: a, end: b };
}
