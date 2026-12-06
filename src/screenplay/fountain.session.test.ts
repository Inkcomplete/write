// Edit sessions through the exported API (review I2). Starting from generated texts, each session
// edits, retypes, inserts, deletes, joins and splits lines, puts lines where their type cannot be
// written, and uses texts that begin with every forcing mark, with `/*`, `[[`, `Title:` and a BOM.
// The invariant (task-2-3-rulings.md, fix round 2 rulings N1/N2): after serialise → parse, every
// line's text is exactly the text written, in order (lines with empty or blank text write nothing and
// are left out). A raw line's text is its bytes: a line swallowed by a construct reads back with its
// forcing mark as part of its raw text, and a raw line freed again reads back without it; nothing
// else may differ. The session keeps its own record of what was written, op by op, independent of
// the script under test. SESSIONS=20000 npx vitest run src/screenplay runs more.
import { describe, expect, it } from 'vitest';
import {
  deleteLine,
  editText,
  insertLine,
  joinLines,
  lineEnding,
  parseFountain,
  removeBlankLine,
  serialiseFountain,
  settle,
  splitLine,
  type LineType,
  type Script,
  type ScriptLine,
} from './fountain';
import { newLineGap, nextOnEnter, retype } from './lineTypes';
import { generate, rng } from './testing/generate';

const TYPES: LineType[] = ['scene', 'action', 'character', 'parenthetical', 'dialogue', 'transition', 'centred', 'raw'];
const PREFIX = ['', '', '', '!', '@', '.', '>', '~', '#', '=', '/*', '[[', 'Title: ', '﻿', '  ', '\t', '(', '...',
  '.5 ', 'INT. ', '*/', ']]', '===', '> ', '!!'];
const WORDS = ['he', 'She', 'WAITS', 'Café', '日本', 'x*y', '_u_', 'a<b', 'TO:', '2', 'ok.', 'R2D2', ')', '<', ' ', '(V.O.)', '^'];
const blank = (s: string) => s !== '  ' && /^[ \t]*$/.test(s);

/** What a raw text stands for once its forcing mark is read as syntax (`.X` → `X`, `> X <` → ` X `). */
function unmarked(t: string): string[] {
  const ws = /^[ \t]*/.exec(t)![0];
  const rest = t.slice(ws.length);
  const out: string[] = [];
  if (/^[!.@>]/.test(rest)) out.push(ws + rest.slice(1));
  const te = rest.replace(/[ \t]+$/, '');
  if (te.length >= 2 && te.startsWith('>') && te.endsWith('<')) out.push(te.slice(1, -1));
  return out;
}

/** Whether a line read back as `got` holds the text `want` that was written. */
function holds(got: ScriptLine, want: string): boolean {
  if (got.text === want) return true;
  return got.type === 'raw' ? unmarked(got.text).includes(want) : unmarked(want).includes(got.text);
}

/**
 * Whether the lines read back (`got`) are the texts written (`want`), in order. A blank text written
 * writes nothing unless it was the text of a line kept by its bytes (a lone `>` transition), so a
 * blank `want` may match a line or none; a line with no bytes of its own (kept in place by settle)
 * is left out of `got`.
 */
function sameTexts(gotAll: readonly ScriptLine[], want: readonly string[]): boolean {
  const got = gotAll.filter((l) => l.source !== undefined || !blank(l.text));
  const memo = new Map<number, boolean>();
  const match = (i: number, j: number): boolean => {
    const key = i * (want.length + 1) + j;
    const known = memo.get(key);
    if (known !== undefined) return known;
    let ok: boolean;
    if (i === got.length) ok = want.slice(j).every(blank);
    else if (j === want.length) ok = false;
    else ok = (blank(want[j]!) && match(i, j + 1)) || (holds(got[i]!, want[j]!) && match(i + 1, j + 1));
    memo.set(key, ok);
    return ok;
  };
  return match(0, 0);
}

/**
 * One edit session; with `settleEach` the script is settled after every step, as the editor does.
 * `record` is the independent account of the texts written.
 */
function session(r: () => number, s0: Script, settleEach: boolean): { s: Script; record: string[]; problems: string[] } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const randomText = () => {
    let t = pick(PREFIX);
    for (let i = Math.floor(r() * 4); i > 0; i--) t += pick(WORDS);
    return t;
  };
  let s = s0;
  const record = s.lines.map((l) => l.text);
  const problems: string[] = [];
  for (let op = 1 + Math.floor(r() * 6); op > 0; op--) {
    const n = s.lines.length;
    const i = Math.floor(r() * n);
    const line = s.lines[i]!;
    const ending = lineEnding(s);
    const kind = n === 0 ? 'insert' : pick(['edit', 'edit', 'retype', 'retype', 'insert', 'delete', 'join', 'split', 'unblank']);
    if (kind === 'edit') {
      const t = randomText();
      s = { ...s, lines: s.lines.map((l, j) => (j === i ? editText(l, t) : l)) };
      record[i] = t;
    } else if (kind === 'retype') {
      const next = retype(line, pick(TYPES));
      s = { ...s, lines: s.lines.map((l, j) => (j === i ? next : l)) };
      record[i] = next.text;
    } else if (kind === 'insert') {
      // any type anywhere: dialogue with no character above, a heading glued under dialogue...
      const at = Math.floor(r() * (n + 1));
      const type = pick(TYPES);
      const prev = s.lines[at - 1]?.type ?? 'action';
      const t = randomText();
      s = insertLine(s, at, { type, text: t }, pick([newLineGap(prev, type, ending), ending, ending + ending]));
      record.splice(at, 0, t);
    } else if (kind === 'delete') {
      s = deleteLine(s, i);
      record.splice(i, 1);
    } else if (kind === 'join') {
      const joined = joinLines(s, i);
      if (joined !== s) record.splice(i, 2, record[i]! + record[i + 1]!);
      s = joined;
    } else if (kind === 'unblank') {
      s = removeBlankLine(s, Math.floor(r() * (n + 1)));
    } else {
      const type = r() < 0.5 ? nextOnEnter(line.type, false) : line.type;
      const gap = type === line.type ? ending : newLineGap(line.type, type, ending);
      const at = Math.floor(r() * (line.text.length + 1));
      s = splitLine(s, i, at, type, gap);
      if (at === 0) record.splice(i, 0, '');
      else record.splice(i, 1, line.text.slice(0, at), line.text.slice(at));
    }
    if (settleEach) {
      s = settle(s);
      // settle may only turn a forcing mark into raw bytes or back
      const k = s.lines.findIndex((l, j) => !holds(l, record[j]!));
      if (s.lines.length !== record.length || k >= 0) {
        problems.push(`settle changed a text (${kind}): ${JSON.stringify(record[k])} -> ${JSON.stringify(s.lines[k])}`);
      }
      s.lines.forEach((l, k) => (record[k] = l.text));
    }
  }
  return { s, record, problems };
}

const SESSIONS = Number(process.env.SESSIONS ?? 4000);

describe('edit sessions keep every text', () => {
  it(`property: ${SESSIONS} generated sessions read back with exactly the texts written; settle is a fixed point`, () => {
    const r = rng(2026);
    let passed = 0;
    let first: unknown;
    for (let n = 0; n < SESSIONS; n++) {
      const { s, record, problems } = session(r, parseFountain(generate(r)), n % 2 === 0);
      const out = serialiseFountain(s);
      const back = parseFountain(out);
      const settled = settle(s);
      problems.push(
        ...[
          !sameTexts(back.lines, record) && 'reload differs from what was written',
          !sameTexts(settled.lines, record) && 'settle differs from what was written',
          serialiseFountain(settled) !== out && 'settle changed the bytes',
          serialiseFountain(back) !== out && 'the reload writes different bytes',
          JSON.stringify(settle(settled)) !== JSON.stringify(settled) && 'settle is not idempotent',
          // settle = the reload, plus the blank lines it keeps in place (they have no source)
          JSON.stringify(settled.lines.filter((l) => l.source !== undefined)) !== JSON.stringify(back.lines) &&
            'settle and reload disagree',
          settled.lines.some((l) => l.source === undefined && !blank(l.text)) && 'settle kept a line with no bytes',
        ].filter((p): p is string => typeof p === 'string'),
      );
      if (problems.length === 0) passed++;
      else first ??= { problems, script: s, out, record };
    }
    expect({ passed, first }).toEqual({ passed: SESSIONS, first: undefined });
  }, 600_000);
});

describe('a construct opened and closed again gives every line back (rulings N1/N2)', () => {
  it('property: a /* or [[ line put in and taken out again leaves every byte and type as it was', () => {
    const r = rng(55);
    let checked = 0;
    let first: unknown;
    for (let n = 0; n < 4000; n++) {
      const text = generate(r);
      const [open, close] = r() < 0.5 ? ['/*', '*/'] : ['[[', ']]'];
      const s0 = parseFountain(text);
      // a closer already in the text would end the construct early and move the lines after it on
      if (s0.lines.length === 0 || text.includes(close)) continue;
      const i = Math.floor(r() * s0.lines.length);
      const opened = settle(insertLine(s0, i, { type: 'raw', text: open }, i === 0 ? lineEnding(s0) : s0.gaps[i]!));
      const closed = settle(deleteLine(opened, i));
      checked++;
      if (serialiseFountain(closed) !== text || JSON.stringify(closed.lines) !== JSON.stringify(s0.lines)) {
        first ??= { text, i, open, out: serialiseFountain(closed) };
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(first).toBeUndefined();
  });
});
