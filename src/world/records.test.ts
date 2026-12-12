import { describe, expect, it } from 'vitest';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { EPOCH } from './registers';
import { MAX_WORLD_RECORD_CHARS, newBoardFile, newPlacing, parseWorldRecord, serializeWorldRecord } from './records';
import type { WorldRecord } from './records';
import type { BoardFile, Placing } from './types';

const CARD = 'k3j4h5g6f7d8';
const BOARD = 'b0ard0000001';
const OTHER = 'c0000000000b';
const AREA = 'a0000000000a';
const AT = '2026-12-12T10:00:00.000Z';
const reg = <T,>(v: T, at = AT) => ({ v, at });

function placing(): Placing {
  return {
    ...newPlacing(CARD, BOARD, new Date(AT)),
    place: reg({ x: 120, y: -40 }),
    state: reg('settled' as const),
    sideworld: reg('e00000000001'),
    lines: {
      [OTHER]: { label: 'feeds', gone: false, at: AT },
      a00000000001: { label: 'needs', gone: true, at: '2026-12-11T10:00:00.000Z' },
    },
  };
}

function board(): BoardFile {
  return {
    ...newBoardFile(BOARD, 'Magic', 2, new Date(AT)),
    areas: {
      [AREA]: { name: reg('Places'), rect: reg({ x: 10, y: 20, w: 300, h: 200 }), gone: reg(false) },
      a0000000000b: { name: reg('Old'), rect: reg({ x: 0, y: 0, w: 1, h: 1 }), gone: reg(true) },
    },
  };
}

const P = cardPlacingPath(CARD);
const B = boardFilePath(BOARD);
const write = (r: WorldRecord) => serializeWorldRecord(r);
const readPlacing = (text: string): Placing => {
  const r = parseWorldRecord(P, text);
  if (r === null || r === 'newer' || r.kind !== 'placing') throw new Error(`not a placing: ${String(r)}`);
  return r.value;
};
const readBoard = (text: string): BoardFile => {
  const r = parseWorldRecord(B, text);
  if (r === null || r === 'newer' || r.kind !== 'board') throw new Error(`not a board: ${String(r)}`);
  return r.value;
};
const placingJson = (over: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(write({ kind: 'placing', value: placing() })), ...over });
const boardJson = (over: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(write({ kind: 'board', value: board() })), ...over });

describe('new records', () => {
  it('newPlacing: on its board at the origin, medium, an idea, not in the trash, no entry, no lines, every register at the time given', () => {
    expect(newPlacing(CARD, BOARD, new Date(AT))).toEqual({
      card: CARD, board: reg(BOARD), place: reg({ x: 0, y: 0 }), width: reg('m'), state: reg('idea'), bin: reg('no'), sideworld: reg(null), lines: {},
    });
  });

  it('newBoardFile: named, ordered, not in the trash, no areas', () => {
    expect(newBoardFile(BOARD, 'Magic', 3, new Date(AT))).toEqual({ board: BOARD, name: reg('Magic'), order: reg(3), bin: reg('no'), areas: {} });
  });
});

describe('placing and board files', () => {
  it('a placing round-trips', () => {
    const value = placing();
    expect(readPlacing(write({ kind: 'placing', value }))).toEqual(value);
    expect(parseWorldRecord(P, write({ kind: 'placing', value }))).toEqual({ kind: 'placing', value });
  });

  it('a board round-trips', () => {
    const value = board();
    expect(readBoard(write({ kind: 'board', value }))).toEqual(value);
  });

  it('writes JSON with two-space indent and a final newline, known keys in the order of D2, lines and areas sorted', () => {
    const text = write({ kind: 'placing', value: placing() });
    expect(text.endsWith('}\n')).toBe(true);
    const parsed = JSON.parse(text);
    expect(text).toBe(`${JSON.stringify(parsed, null, 2)}\n`);
    expect(Object.keys(parsed)).toEqual(['formatVersion', 'card', 'board', 'place', 'width', 'state', 'bin', 'sideworld', 'lines']);
    expect(parsed.formatVersion).toBe(1);
    expect(Object.keys(parsed.lines)).toEqual(['a00000000001', OTHER]);
    expect(Object.keys(parsed.lines[OTHER])).toEqual(['label', 'gone', 'at']);
    expect(Object.keys(parsed.place)).toEqual(['v', 'at']);
    expect(Object.keys(parsed.place.v)).toEqual(['x', 'y']);

    const btext = write({ kind: 'board', value: board() });
    const b = JSON.parse(btext);
    expect(btext).toBe(`${JSON.stringify(b, null, 2)}\n`);
    expect(Object.keys(b)).toEqual(['formatVersion', 'board', 'name', 'order', 'bin', 'areas']);
    expect(Object.keys(b.areas)).toEqual([AREA, 'a0000000000b']);
    expect(Object.keys(b.areas[AREA])).toEqual(['name', 'rect', 'gone']);
    expect(Object.keys(b.areas[AREA].rect.v)).toEqual(['x', 'y', 'w', 'h']);
  });

  it('keys a later version adds survive a round trip and are written after the known ones, in name order', () => {
    const raw = JSON.parse(write({ kind: 'placing', value: placing() }));
    raw.colour = 'red';
    raw.alpha = { deep: [1, 2] };
    raw.lines[OTHER].weight = 3;
    raw.lines[OTHER].colour = 'blue';
    const p = readPlacing(JSON.stringify(raw));
    expect(p.extra).toEqual({ colour: 'red', alpha: { deep: [1, 2] } });
    expect(p.lines[OTHER]!.extra).toEqual({ weight: 3, colour: 'blue' });
    const out = JSON.parse(write({ kind: 'placing', value: p }));
    expect(Object.keys(out)).toEqual(['formatVersion', 'card', 'board', 'place', 'width', 'state', 'bin', 'sideworld', 'lines', 'alpha', 'colour']);
    expect(Object.keys(out.lines[OTHER])).toEqual(['label', 'gone', 'at', 'colour', 'weight']);
    expect(readPlacing(write({ kind: 'placing', value: p }))).toEqual(p);

    const rb = JSON.parse(write({ kind: 'board', value: board() }));
    rb.colour = 'red';
    rb.areas[AREA].shade = 'dark';
    const b = readBoard(JSON.stringify(rb));
    expect(b.extra).toEqual({ colour: 'red' });
    expect(b.areas[AREA]!.extra).toEqual({ shade: 'dark' });
    const bout = JSON.parse(write({ kind: 'board', value: b }));
    expect(Object.keys(bout)).toEqual(['formatVersion', 'board', 'name', 'order', 'bin', 'areas', 'colour']);
    expect(Object.keys(bout.areas[AREA])).toEqual(['name', 'rect', 'gone', 'shade']);
  });

  it('a key named __proto__ is kept as a key, not taken as a prototype', () => {
    const text = placingJson({}).replace(/^\{/, '{"__proto__": {"polluted": true},');
    const p = readPlacing(text);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(p.extra ?? {})).toEqual(['__proto__']);
    expect(write({ kind: 'placing', value: p })).toContain('"__proto__"');
  });

  it('formatVersion above 1 is newer: never read, so never merged or written', () => {
    expect(parseWorldRecord(P, placingJson({ formatVersion: 2 }))).toBe('newer');
    expect(parseWorldRecord(B, boardJson({ formatVersion: 7 }))).toBe('newer');
  });

  it('what is not a record of this path is null', () => {
    for (const text of ['', 'not json', '[]', '[1]', 'null', '1', '"x"', '{', placingJson({ card: OTHER }), placingJson({ card: undefined }), placingJson({ formatVersion: 0 }), placingJson({ formatVersion: '1' }), placingJson({ formatVersion: undefined })]) {
      expect(parseWorldRecord(P, text), text).toBeNull();
    }
    expect(parseWorldRecord(B, boardJson({ board: OTHER }))).toBeNull();
    // The path decides the kind: a placing's text at a board's path, or at any other path, is nothing.
    expect(parseWorldRecord(boardFilePath(CARD), placingJson({}))).toBeNull();
    expect(parseWorldRecord(cardTextPath(CARD), placingJson({}))).toBeNull();
    expect(parseWorldRecord('manuscript/k3j4h5g6f7d8.md', placingJson({}))).toBeNull();
    // Longer than MAX_WORLD_RECORD_CHARS, even if it would read.
    const long = placingJson({ pad: 'x'.repeat(MAX_WORLD_RECORD_CHARS) });
    expect(long.length).toBeGreaterThan(MAX_WORLD_RECORD_CHARS);
    expect(parseWorldRecord(P, long)).toBeNull();
    expect(MAX_WORLD_RECORD_CHARS).toBe(200_000);
  });

  it('a register this version cannot read is its default at EPOCH, never a throw', () => {
    const p = readPlacing(placingJson({
      width: { v: 'xl', at: AT },
      state: undefined,
      bin: 'trash',
      place: { v: { x: 'a', y: 1 }, at: AT },
      sideworld: { v: 42, at: AT },
      board: { at: AT },
    }));
    expect(p.width).toEqual({ v: 'm', at: EPOCH });
    expect(p.state).toEqual({ v: 'idea', at: EPOCH });
    expect(p.bin).toEqual({ v: 'no', at: EPOCH });
    expect(p.place).toEqual({ v: { x: 0, y: 0 }, at: EPOCH });
    expect(p.sideworld).toEqual({ v: null, at: EPOCH });
    expect(p.board).toEqual({ v: '', at: EPOCH });
    expect(readPlacing(placingJson({ place: { v: { x: 1, y: 2 } } })).place).toEqual({ v: { x: 1, y: 2 }, at: EPOCH });
    expect(readPlacing(placingJson({ lines: 'many' })).lines).toEqual({});

    const b = readBoard(boardJson({ name: { v: 3, at: AT }, order: { v: 'first', at: AT }, bin: null, areas: [1, 2] }));
    expect(b.name).toEqual({ v: '', at: EPOCH });
    expect(b.order).toEqual({ v: 0, at: EPOCH });
    expect(b.bin).toEqual({ v: 'no', at: EPOCH });
    expect(b.areas).toEqual({});
  });

  it('Infinity and huge coordinates: rounded to integers and kept within 100 000 either way', () => {
    const inf = placingJson({}).replace('"x":120', '"x":1e999');
    expect(inf).toContain('1e999');
    expect(readPlacing(inf).place).toEqual({ v: { x: 0, y: 0 }, at: EPOCH });
    expect(readPlacing(placingJson({ place: { v: { x: 12.6, y: -12.4 }, at: AT } })).place.v).toEqual({ x: 13, y: -12 });
    expect(readPlacing(placingJson({ place: { v: { x: 5e9, y: -5e9 }, at: AT } })).place.v).toEqual({ x: 100_000, y: -100_000 });
    const b = readBoard(boardJson({ areas: { [AREA]: { name: { v: 'A', at: AT }, rect: { v: { x: 1.4, y: -3e7, w: 9e9, h: 10.5 }, at: AT }, gone: { v: false, at: AT } } } }));
    expect(b.areas[AREA]!.rect.v).toEqual({ x: 1, y: -100_000, w: 100_000, h: 11 });
  });

  it('a line label is one line of at most 40 characters', () => {
    const p = readPlacing(placingJson({ lines: { [OTHER]: { label: 'feeds\nand\r\nstarves ' + 'x'.repeat(60), gone: false, at: AT } } }));
    const label = p.lines[OTHER]!.label;
    expect(label).not.toMatch(/[\r\n]/);
    expect([...label].length).toBeLessThanOrEqual(40);
    expect(label.startsWith('feeds and starves x')).toBe(true);
    const odd = readPlacing(placingJson({ lines: { [OTHER]: { label: 7, gone: 'yes', at: 'then' } } }));
    expect(odd.lines[OTHER]).toEqual({ label: '', gone: false, at: EPOCH });
  });

  it('lines and areas keyed by anything but an app id are not the app’s and are dropped', () => {
    const p = readPlacing(placingJson({ lines: { 'Not An Id': { label: 'x', gone: false, at: AT }, [OTHER]: { label: 'y', gone: false, at: AT } } }));
    expect(Object.keys(p.lines)).toEqual([OTHER]);
    const b = readBoard(boardJson({ areas: { nope: { name: { v: 'A', at: AT } }, [AREA]: 'not an area' } }));
    expect(b.areas).toEqual({});
  });

  it('a register whose value reads but whose time does not keeps the value at EPOCH', () => {
    expect(readPlacing(placingJson({ state: { v: 'question', at: 'soon' } })).state).toEqual({ v: 'question', at: EPOCH });
  });
});

describe('times past the limit', () => {
  it('a register or a line set after the end of 9999-12-30 (UTC) reads as set at EPOCH', () => {
    const late = '9999-12-31T23:59:59.999-14:00';
    const p = readPlacing(placingJson({ state: { v: 'settled', at: late }, lines: { [OTHER]: { label: 'x', gone: false, at: late } } }));
    expect(p.state).toEqual({ v: 'settled', at: EPOCH });
    expect(p.lines[OTHER]!.at).toBe(EPOCH);
  });
});
