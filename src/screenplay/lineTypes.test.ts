import { describe, expect, it } from 'vitest';
import { parseFountain, serialiseFountain, type LineType, type ScriptLine } from './fountain';
import {
  TYPE_LABELS,
  enterAddsLine,
  newLineGap,
  nextOnEnter,
  nextOnTab,
  retype,
  startsNewElement,
} from './lineTypes';

const ALL: LineType[] = ['scene', 'action', 'character', 'parenthetical', 'dialogue', 'transition', 'centred', 'raw'];

describe('TYPE_LABELS', () => {
  it('names the seven editor types', () => {
    expect(TYPE_LABELS).toEqual({
      scene: 'Scene heading',
      action: 'Action',
      character: 'Character',
      parenthetical: 'Parenthetical',
      dialogue: 'Dialogue',
      transition: 'Transition',
      centred: 'Centred',
    });
  });
});

describe('nextOnTab', () => {
  it.each<[LineType, LineType, LineType]>([
    // type, Tab, Shift+Tab
    ['scene', 'action', 'transition'],
    ['action', 'character', 'scene'],
    ['character', 'dialogue', 'action'],
    ['dialogue', 'parenthetical', 'character'],
    ['parenthetical', 'transition', 'dialogue'],
    ['transition', 'scene', 'parenthetical'],
    ['centred', 'action', 'action'],
    ['raw', 'raw', 'raw'],
  ])('%s: Tab gives %s, Shift+Tab gives %s', (type, tab, shiftTab) => {
    expect(nextOnTab(type, false)).toBe(tab);
    expect(nextOnTab(type, true)).toBe(shiftTab);
  });

  it('Tab never reaches Centred; Shift+Tab undoes Tab', () => {
    for (const t of ALL) {
      expect(nextOnTab(t, false)).not.toBe('centred');
      if (t !== 'centred') expect(nextOnTab(nextOnTab(t, false), true)).toBe(t);
    }
  });
});

describe('nextOnEnter and enterAddsLine', () => {
  it.each<[LineType, boolean, LineType, boolean]>([
    // type, line empty, next type, adds a line
    ['scene', false, 'action', true],
    ['action', false, 'action', true],
    ['character', false, 'dialogue', true],
    ['parenthetical', false, 'dialogue', true],
    ['dialogue', false, 'action', true],
    ['transition', false, 'scene', true],
    ['centred', false, 'action', true],
    ['raw', false, 'action', true],
    ['dialogue', true, 'action', false],
    ['character', true, 'action', false],
    ['action', true, 'action', false],
    ['scene', true, 'action', true],
    ['parenthetical', true, 'dialogue', true],
    ['transition', true, 'scene', true],
  ])('%s (empty: %s) → %s, adds a line: %s', (type, empty, next, adds) => {
    expect(nextOnEnter(type, empty)).toBe(next);
    expect(enterAddsLine(type, empty)).toBe(adds);
  });
});

describe('the gap before a new line (F19)', () => {
  it.each<[LineType, LineType, boolean]>([
    ['character', 'dialogue', false],
    ['character', 'parenthetical', false],
    ['parenthetical', 'dialogue', false],
    ['dialogue', 'parenthetical', false],
    ['scene', 'action', true],
    ['action', 'action', true],
    ['dialogue', 'action', true],
    ['transition', 'scene', true],
    ['centred', 'action', true],
    ['action', 'character', true],
    ['dialogue', 'dialogue', true],
  ])('%s → %s starts a new element: %s', (prev, next, newElement) => {
    expect(startsNewElement(prev, next)).toBe(newElement);
    expect(newLineGap(prev, next, '\r\n')).toBe(newElement ? '\r\n\r\n' : '\r\n');
  });

  it('every line Enter makes reads back as the type it was given', () => {
    const start: ScriptLine[] = [
      { type: 'scene', text: 'INT. HOUSE - DAY' },
    ];
    const lines = [...start];
    const gaps = ['', '\n'];
    const texts: Record<LineType, string> = {
      scene: 'EXT. GARDEN - NIGHT',
      action: 'She waits.',
      character: 'MARA',
      parenthetical: '(quietly)',
      dialogue: 'Not tonight.',
      transition: 'CUT TO:',
      centred: 'THE END',
      raw: '',
    };
    // Walk Enter from every type a few times round.
    for (let i = 0; i < 20; i++) {
      const prev = lines[lines.length - 1]!.type;
      let next = nextOnEnter(prev, false);
      if (i % 5 === 3 && prev === 'action') next = 'character';
      if (i % 7 === 6 && prev === 'character') next = 'parenthetical';
      gaps.splice(gaps.length - 1, 0, newLineGap(prev, next, '\n'));
      gaps[gaps.length - 1] = '\n';
      lines.push({ type: next, text: texts[next] });
    }
    const back = parseFountain(serialiseFountain({ lines, gaps })).lines;
    expect(back.map((l) => [l.type, l.text])).toEqual(lines.map((l) => [l.type, l.text]));
  });
});

describe('retype', () => {
  it.each<[ScriptLine, LineType, string]>([
    [{ type: 'action', text: 'int. house - day' }, 'scene', 'INT. HOUSE - DAY'],
    [{ type: 'action', text: 'mara (v.o.)' }, 'character', 'MARA (V.O.)'],
    [{ type: 'action', text: 'cut to:' }, 'transition', 'CUT TO:'],
    [{ type: 'scene', text: 'INT. HOUSE' }, 'action', 'INT. HOUSE'],
    [{ type: 'dialogue', text: 'quietly' }, 'parenthetical', '(quietly)'],
    [{ type: 'dialogue', text: '  quietly  ' }, 'parenthetical', '  (quietly)  '],
    [{ type: 'dialogue', text: '(already)' }, 'parenthetical', '(already)'],
    [{ type: 'dialogue', text: '' }, 'parenthetical', '()'],
    [{ type: 'parenthetical', text: '(quietly)' }, 'dialogue', 'quietly'],
    [{ type: 'parenthetical', text: '\t(beat) ' }, 'action', '\tbeat '],
    [{ type: 'parenthetical', text: '(beat' }, 'dialogue', '(beat'],
    [{ type: 'parenthetical', text: '(quietly)' }, 'character', 'QUIETLY'],
    [{ type: 'dialogue', text: 'straße ŉ ﬁ' }, 'character', 'STRAßE ŉ ﬁ'],
    [{ type: 'dialogue', text: '~sing *it*' }, 'action', '~sing *it*'],
  ])('%j to %s gives %j', (line, to, text) => {
    expect(retype(line, to)).toEqual({ type: to, text });
  });

  it('drops source and forced, so the forcing mark is decided afresh', () => {
    const forced: ScriptLine = { type: 'action', text: 'SUDDENLY', source: '!SUDDENLY', forced: true };
    expect(retype(forced, 'character')).toEqual({ type: 'character', text: 'SUDDENLY' });
    const back = retype(retype(forced, 'character'), 'action');
    expect(serialiseFountain({ lines: [back], gaps: ['', '\n'] })).toBe('SUDDENLY\n');
  });

  it('to the same type returns the line untouched', () => {
    const line: ScriptLine = { type: 'scene', text: 'int. x', source: 'int. x' };
    expect(retype(line, 'scene')).toBe(line);
  });

  it('a retyped line changes only its own bytes and reads back as its new type', () => {
    const text = 'INT. HOUSE - DAY\n\nShe waits.\n\nmara\nHello.\n';
    const s = parseFountain(text);
    const lines = s.lines.map((l, i) => (i === 2 ? retype(l, 'character') : l));
    const out = serialiseFountain({ lines, gaps: s.gaps });
    expect(out).toBe('INT. HOUSE - DAY\n\nShe waits.\n\nMARA\nHello.\n');
    expect(parseFountain(out).lines[2]).toMatchObject({ type: 'character', text: 'MARA' });
  });

  it('property: never changes a character other than its case and the wrapping parentheses', () => {
    let seed = 5;
    const r = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
    const ALPHA = ['a', 'Z', ' ', '\t', '(', ')', 'ß', 'ŉ', 'é', 'İ', 'ǆ', 'ﬁ', '日', '😀', '*', '~', '^', '.', '\uD800', 'ı', 'ς'];
    const unwrap = (s: string) => s.replace(/[()]/g, '');
    for (let n = 0; n < 3000; n++) {
      let text = '';
      for (let i = Math.floor(r() * 10); i > 0; i--) text += ALPHA[Math.floor(r() * ALPHA.length)];
      const from = ALL[Math.floor(r() * ALL.length)]!;
      const to = ALL[Math.floor(r() * ALL.length)]!;
      const out = retype({ type: from, text }, to).text;
      const a = [...unwrap(text)];
      const b = [...unwrap(out)];
      expect(b.length).toBe(a.length);
      a.forEach((c, i) => expect([c, c.toUpperCase()]).toContain(b[i]));
      if (!['scene', 'character', 'transition'].includes(to)) expect(unwrap(out)).toBe(unwrap(text));
      // parentheses: at most one pair added or removed
      const parens = (s: string) => (s.match(/[()]/g) ?? []).length;
      expect(Math.abs(parens(out) - parens(text))).toBeLessThanOrEqual(2);
    }
  });
});
