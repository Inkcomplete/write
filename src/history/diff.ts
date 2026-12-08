// The word diff of two texts (step 8, plan Task 3; preflight F35): its own code, not ConflictView's
// paragraph comparison. Lines are compared first; only the runs of lines that differ are compared
// word by word. Above a size the word pass is skipped for that run, which is then shown as its old
// lines removed and its new lines added. The parts always rebuild both texts exactly: `same` and
// `added` give `after`, `same` and `removed` give `before`.

export interface DiffPart {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/**
 * A token is a word (letters, digits and marks, with inner apostrophes), a run of whitespace, or
 * one other character with what joins to it: an emoji with its skin tone, variation selector and
 * zero-width-joined partners, a pair of regional indicators (a flag).
 */
const TOKEN = new RegExp(
  [
    String.raw`[\p{L}\p{N}\p{M}_]+(?:['’][\p{L}\p{N}\p{M}_]+)*`,
    String.raw`\s+`,
    String.raw`\p{RI}\p{RI}`,
    String.raw`[^\s\p{L}\p{N}\p{M}_](?:[\p{M}\p{Emoji_Modifier}\u{FE0F}\u{E0020}-\u{E007F}]|\u{200D}[^\s][\p{M}\p{Emoji_Modifier}\u{FE0F}]*)*`,
    String.raw`[\s\S]`,
  ].join('|'),
  'gu',
);

const tokens = (text: string): string[] => text.match(TOKEN) ?? [];
/** Lines with their line break, so that joining them gives the text back. */
const lines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Most edit steps a comparison may take before it gives up (memory grows with their square). */
const MAX_LINE_EDITS = 1500;
const MAX_WORD_EDITS = 1500;
/** Longest run of differing lines, in tokens of both sides, that is compared word by word. */
const MAX_WORD_TOKENS = 12_000;

type Op = 0 | 1 | 2; // same, removed (from a), added (from b)
const SAME: Op = 0;
const REMOVED: Op = 1;
const ADDED: Op = 2;

/**
 * Myers' shortest edit script between `a` and `b` (sequences of numbers), one op per element, or
 * null when it would take more than `maxD` edits.
 */
function myers(a: Int32Array, b: Int32Array, maxD: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= Math.min(max, maxD); d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2)); // k from -d-1 to d+1, as v stood before round d
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return null;

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const snap = trace[d]!;
    const at = (k: number) => snap[k + d + 1]!;
    const k = x - y;
    const prevK = d === 0 ? 0 : k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push(SAME);
      x--;
      y--;
    }
    if (d > 0) ops.push(x === prevX ? ADDED : REMOVED);
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

/** Numbers for strings, equal strings equal numbers, so that the comparison compares numbers. */
function encode(a: string[], b: string[]): [Int32Array, Int32Array] {
  const ids = new Map<string, number>();
  const id = (s: string) => {
    let i = ids.get(s);
    if (i === undefined) ids.set(s, (i = ids.size));
    return i;
  };
  return [Int32Array.from(a, id), Int32Array.from(b, id)];
}

/** Builds parts, putting each run of changes as its removed text then its added text. */
class Parts {
  readonly out: DiffPart[] = [];
  private removed = '';
  private added = '';

  same(text: string) {
    if (!text) return;
    this.flush();
    const last = this.out.at(-1);
    if (last?.kind === 'same') last.text += text;
    else this.out.push({ kind: 'same', text });
  }

  change(removed: string, added: string) {
    this.removed += removed;
    this.added += added;
  }

  flush() {
    if (this.removed) this.out.push({ kind: 'removed', text: this.removed });
    if (this.added) this.out.push({ kind: 'added', text: this.added });
    this.removed = '';
    this.added = '';
  }

  done(): DiffPart[] {
    this.flush();
    return this.out;
  }
}

/**
 * Word diff of one run of differing lines. A lone whitespace token left the same between two
 * changes is shown inside the change (`cat sat` → `dog ran` is one change, not two).
 */
function diffRun(before: string, after: string, parts: Parts): void {
  const allA = tokens(before);
  const allB = tokens(after);
  // Words the two share at the start and the end need no comparison (one edit in a long paragraph).
  let start = 0;
  while (start < allA.length && start < allB.length && allA[start] === allB[start]) start++;
  let endA = allA.length;
  let endB = allB.length;
  while (endA > start && endB > start && allA[endA - 1] === allB[endB - 1]) {
    endA--;
    endB--;
  }
  parts.same(allA.slice(0, start).join(''));
  const a = allA.slice(start, endA);
  const b = allB.slice(start, endB);
  const tail = allA.slice(endA).join('');
  let ops: Op[] | null = null;
  if (a.length + b.length <= MAX_WORD_TOKENS) {
    const [ea, eb] = encode(a, b);
    ops = myers(ea, eb, MAX_WORD_EDITS);
  }
  if (!ops) {
    parts.change(a.join(''), b.join(''));
    parts.same(tail);
    return;
  }
  let i = 0;
  let j = 0;
  for (let o = 0; o < ops.length; o++) {
    const op = ops[o]!;
    if (op === REMOVED) parts.change(a[i++]!, '');
    else if (op === ADDED) parts.change('', b[j++]!);
    else {
      const tok = a[i]!;
      const between = o > 0 && ops[o - 1] !== SAME && ops[o + 1] !== undefined && ops[o + 1] !== SAME;
      if (between && /^\s+$/u.test(tok)) parts.change(tok, b[j]!);
      else parts.same(tok);
      i++;
      j++;
    }
  }
  parts.same(tail);
}

/** The differences between two texts, word by word. */
export function diffWords(before: string, after: string): DiffPart[] {
  const parts = new Parts();
  if (before === after) {
    parts.same(before);
    return parts.done();
  }
  const a = lines(before);
  const b = lines(after);
  // Lines the two texts share at the start and the end need no comparison.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  parts.same(a.slice(0, start).join(''));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const [ea, eb] = encode(midA, midB);
  const ops = myers(ea, eb, MAX_LINE_EDITS);
  if (!ops) diffRun(midA.join(''), midB.join(''), parts);
  else {
    let i = 0;
    let j = 0;
    let runA = '';
    let runB = '';
    const endRun = () => {
      if (runA || runB) diffRun(runA, runB, parts);
      runA = '';
      runB = '';
    };
    for (const op of ops) {
      if (op === REMOVED) runA += midA[i++];
      else if (op === ADDED) runB += midB[j++];
      else {
        endRun();
        parts.same(midA[i]!);
        i++;
        j++;
      }
    }
    endRun();
  }
  parts.same(a.slice(endA).join(''));
  return parts.done();
}
