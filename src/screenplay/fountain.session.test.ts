// Edit sessions through the exported API (review I2). Starting from generated texts, each session
// edits, retypes, inserts, deletes, joins and splits lines, puts lines where their type cannot be
// written, and uses texts that begin with every forcing mark, with `/*`, `[[`, `Title:` and a BOM.
// The invariant (task-2-3-rulings.md): after serialise → parse, every line's text is exactly the
// text written (lines with empty or blank text write nothing and are left out), in order.
import { describe, expect, it } from 'vitest';
import {
  deleteLine,
  editText,
  insertLine,
  joinLines,
  lineEnding,
  parseFountain,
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
const texts = (lines: readonly ScriptLine[]) => lines.map((l) => l.text).filter((t) => !blank(t));

/** One edit session; with `settleEach` the script is settled after every step, as the editor will. */
function session(r: () => number, s0: Script, settleEach: boolean): Script {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const randomText = () => {
    let t = pick(PREFIX);
    for (let i = Math.floor(r() * 4); i > 0; i--) t += pick(WORDS);
    return t;
  };
  let s = s0;
  for (let op = 1 + Math.floor(r() * 6); op > 0; op--) {
    const n = s.lines.length;
    const i = Math.floor(r() * n);
    const line = s.lines[i]!;
    const ending = lineEnding(s);
    const kind = n === 0 ? 'insert' : pick(['edit', 'edit', 'retype', 'retype', 'insert', 'delete', 'join', 'split']);
    if (kind === 'edit') s = { ...s, lines: s.lines.map((l, j) => (j === i ? editText(l, randomText()) : l)) };
    else if (kind === 'retype') s = { ...s, lines: s.lines.map((l, j) => (j === i ? retype(l, pick(TYPES)) : l)) };
    else if (kind === 'insert') {
      // any type anywhere: dialogue with no character above, a heading glued under dialogue...
      const at = Math.floor(r() * (n + 1));
      const type = pick(TYPES);
      const prev = s.lines[at - 1]?.type ?? 'action';
      s = insertLine(s, at, { type, text: randomText() }, pick([newLineGap(prev, type, ending), ending, ending + ending]));
    } else if (kind === 'delete') s = deleteLine(s, i);
    else if (kind === 'join') s = joinLines(s, i);
    else {
      const type = r() < 0.5 ? nextOnEnter(line.type, false) : line.type;
      const gap = type === line.type ? ending : newLineGap(line.type, type, ending);
      s = splitLine(s, i, Math.floor(r() * (line.text.length + 1)), type, gap);
    }
    if (settleEach) s = settle(s);
  }
  return s;
}

describe('edit sessions keep every text', () => {
  it('property: 4,000 generated sessions read back with exactly the texts written; settle is a fixed point', () => {
    const r = rng(2026);
    let passed = 0;
    let first: unknown;
    for (let n = 0; n < 4000; n++) {
      const s = session(r, parseFountain(generate(r)), n % 2 === 0);
      const out = serialiseFountain(s);
      const back = parseFountain(out);
      const settled = settle(s);
      const problems = [
        JSON.stringify(texts(back.lines)) !== JSON.stringify(texts(s.lines)) && 'texts changed on reload',
        JSON.stringify(settled.lines.map((l) => l.text)) !== JSON.stringify(s.lines.map((l) => l.text)) && 'settle changed a text',
        serialiseFountain(settled) !== out && 'settle changed the bytes',
        JSON.stringify(settle(settled)) !== JSON.stringify(settled) && 'settle is not idempotent',
        // settle = the reload, plus the blank lines it keeps in place (they have no source)
        JSON.stringify(settled.lines.filter((l) => l.source !== undefined)) !== JSON.stringify(back.lines) &&
          'settle and reload disagree',
      ].filter(Boolean);
      if (problems.length === 0) passed++;
      else first ??= { problems, script: s, out };
    }
    expect({ passed, first }).toEqual({ passed: 4000, first: undefined });
  });
});
