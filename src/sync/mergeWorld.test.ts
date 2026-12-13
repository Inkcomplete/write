import { describe, expect, it } from 'vitest';
import { newBoardFile, newPlacing, serializeWorldRecord } from '../world/records';
import { setReg } from '../world/registers';
import type { BoardFile, Placing } from '../world/types';
import { mergeBoardFile, mergePlacing, mergeWorldRecord } from './mergeWorld';

const CARD = 'k3j4h5g6f7d8';
const BOARD = 'b0ard0000001';
const X = 'c0000000000x';
const Y = 'c0000000000y';
const AREA = 'a0000000000a';
const at = (h: number, m: number) => new Date(`2026-12-12T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`);
const iso = (h: number, m: number) => at(h, m).toISOString();

const base = (): Placing => newPlacing(CARD, BOARD, at(9, 0));
const text = (p: Placing) => serializeWorldRecord({ kind: 'placing', value: p });
const boardText = (b: BoardFile) => serializeWorldRecord({ kind: 'board', value: b });
/** Both argument orders, each as the file's text. */
const both = (a: Placing, b: Placing) => [text(mergePlacing(a, b)), text(mergePlacing(b, a))];

describe('mergePlacing', () => {
  it('field by field: a move on one device and a change of state on the other are both kept, in either order', () => {
    const a = { ...base(), place: setReg(base().place, { x: 300, y: 40 }, at(10, 0)) };
    const b = { ...base(), state: setReg(base().state, 'settled' as const, at(10, 1)) };
    const [ab, ba] = both(a, b);
    expect(ab).toBe(ba);
    const merged = mergePlacing(a, b);
    expect(merged.place.v).toEqual({ x: 300, y: 40 });
    expect(merged.state.v).toBe('settled');
    expect(merged.card).toBe(CARD);
  });

  it('lines: added on both sides are both kept; a later removal wins over an older copy; a later relabel brings it back', () => {
    const a = { ...base(), lines: { [X]: { label: 'feeds', gone: false, at: iso(10, 0) } } };
    const b = { ...base(), lines: { [Y]: { label: 'needs', gone: false, at: iso(10, 0) } } };
    expect(Object.keys(mergePlacing(a, b).lines).sort()).toEqual([X, Y]);
    expect(Object.keys(mergePlacing(b, a).lines).sort()).toEqual([X, Y]);

    const removed = { ...base(), lines: { [X]: { label: 'feeds', gone: true, at: iso(10, 5) } } };
    const held = { ...base(), lines: { [X]: { label: 'feeds', gone: false, at: iso(10, 0) } } };
    expect(mergePlacing(removed, held).lines[X]!.gone).toBe(true);
    expect(mergePlacing(held, removed).lines[X]!.gone).toBe(true);

    const relabelled = { ...base(), lines: { [X]: { label: 'rules', gone: false, at: iso(10, 6) } } };
    for (const merged of [mergePlacing(removed, relabelled), mergePlacing(relabelled, removed)]) {
      expect(merged.lines[X]).toEqual({ label: 'rules', gone: false, at: iso(10, 6) });
    }
  });

  it('an older copy never undoes a newer one, in either order', () => {
    const older: Placing = { ...base(), lines: { [X]: { label: 'feeds', gone: false, at: iso(10, 0) } } };
    const newer: Placing = {
      ...older,
      place: setReg(older.place, { x: 5, y: 6 }, at(11, 0)),
      width: setReg(older.width, 'l' as const, at(11, 1)),
      bin: setReg(older.bin, 'trash' as const, at(11, 2)),
      sideworld: setReg(older.sideworld, 'e00000000001', at(11, 3)),
      lines: { [X]: { label: 'feeds', gone: true, at: iso(11, 4) } },
    };
    expect(both(newer, older)).toEqual([text(newer), text(newer)]);
  });

  it('equal times with different values give the same result in either order (Review Focus 3)', () => {
    const a = { ...base(), place: { v: { x: 1, y: 1 }, at: iso(10, 0) }, state: { v: 'settled' as const, at: iso(10, 0) }, lines: { [X]: { label: 'a', gone: false, at: iso(10, 0) } } };
    const b = { ...base(), place: { v: { x: 2, y: 2 }, at: iso(10, 0) }, state: { v: 'question' as const, at: iso(10, 0) }, lines: { [X]: { label: 'b', gone: false, at: iso(10, 0) } } };
    const [ab, ba] = both(a, b);
    expect(ab).toBe(ba);
    // The same moment written with another zone is the same time.
    const c = { ...b, place: { v: { x: 2, y: 2 }, at: '2026-12-12T11:00:00.000+01:00' } };
    expect(mergePlacing(a, c).place.v).toEqual(mergePlacing(c, a).place.v);
  });

  it('three copies of one card merge to the same placing whichever two go first', () => {
    const a: Placing = { ...base(), place: setReg(base().place, { x: 10, y: 10 }, at(10, 0)), lines: { [X]: { label: 'a', gone: false, at: iso(10, 0) } } };
    const b: Placing = { ...base(), place: setReg(base().place, { x: 20, y: 20 }, at(10, 0)), state: setReg(base().state, 'settled' as const, at(10, 2)), lines: { [X]: { label: 'b', gone: false, at: iso(10, 0) }, [Y]: { label: 'y', gone: false, at: iso(10, 1) } } };
    const c: Placing = { ...base(), width: setReg(base().width, 's' as const, at(10, 3)), state: setReg(base().state, 'question' as const, at(10, 2)), lines: { [Y]: { label: 'y', gone: true, at: iso(10, 4) } } };
    const left = text(mergePlacing(mergePlacing(a, b), c));
    const right = text(mergePlacing(a, mergePlacing(b, c)));
    expect(left).toBe(right);
    expect(text(mergePlacing(c, mergePlacing(b, a)))).toBe(left);
  });

  it('unknown keys: this device’s win, the other device’s are kept', () => {
    const local: Placing = { ...base(), extra: { colour: 'red' } };
    const remote: Placing = { ...base(), extra: { colour: 'blue', pin: true } };
    expect(mergePlacing(local, remote).extra).toEqual({ colour: 'red', pin: true });
    expect(mergePlacing(remote, local).extra).toEqual({ colour: 'blue', pin: true });
  });

  it('changes neither argument', () => {
    const a = { ...base(), lines: { [X]: { label: 'a', gone: false, at: iso(10, 0) } } };
    const b = { ...base(), lines: { [X]: { label: 'b', gone: true, at: iso(10, 5) } } };
    const [ta, tb] = [text(a), text(b)];
    mergePlacing(a, b);
    expect([text(a), text(b)]).toEqual([ta, tb]);
  });
});

describe('mergeBoardFile', () => {
  const start = (): BoardFile => newBoardFile(BOARD, 'Magic', 1, at(9, 0));
  it('a rename, a reorder, a new area and the trash, made on two devices, all hold', () => {
    const a: BoardFile = {
      ...start(),
      name: setReg(start().name, 'Magic system', at(10, 0)),
      areas: { [AREA]: { name: { v: 'Places', at: iso(10, 1) }, rect: { v: { x: 0, y: 0, w: 400, h: 300 }, at: iso(10, 1) }, gone: { v: false, at: iso(10, 1) } } },
    };
    const b: BoardFile = { ...start(), order: setReg(start().order, 3, at(10, 2)), bin: setReg(start().bin, 'trash' as const, at(10, 3)) };
    for (const merged of [mergeBoardFile(a, b), mergeBoardFile(b, a)]) {
      expect(merged.name.v).toBe('Magic system');
      expect(merged.order.v).toBe(3);
      expect(merged.bin.v).toBe('trash');
      expect(merged.areas[AREA]!.name.v).toBe('Places');
    }
    expect(boardText(mergeBoardFile(a, b))).toBe(boardText(mergeBoardFile(b, a)));
  });

  it('an area changed on both sides merges register by register', () => {
    const area = { name: { v: 'Places', at: iso(10, 0) }, rect: { v: { x: 0, y: 0, w: 100, h: 100 }, at: iso(10, 0) }, gone: { v: false, at: iso(10, 0) } };
    const a: BoardFile = { ...start(), areas: { [AREA]: { ...area, name: { v: 'Towns', at: iso(10, 5) } } } };
    const b: BoardFile = { ...start(), areas: { [AREA]: { ...area, rect: { v: { x: 5, y: 5, w: 200, h: 200 }, at: iso(10, 6) } } } };
    const merged = mergeBoardFile(a, b);
    expect(merged.areas[AREA]).toEqual({ name: { v: 'Towns', at: iso(10, 5) }, rect: { v: { x: 5, y: 5, w: 200, h: 200 }, at: iso(10, 6) }, gone: { v: false, at: iso(10, 0) } });
  });

  it('unknown keys: this device’s win, the other device’s are kept', () => {
    const merged = mergeBoardFile({ ...start(), extra: { colour: 'red' } }, { ...start(), extra: { colour: 'blue', pin: 1 } });
    expect(merged.extra).toEqual({ colour: 'red', pin: 1 });
  });
});

describe('mergeWorldRecord', () => {
  it('merges a placing with a placing and a board with a board', () => {
    const a = { ...base(), state: setReg(base().state, 'settled' as const, at(10, 0)) };
    expect(mergeWorldRecord({ kind: 'placing', value: a }, { kind: 'placing', value: base() })).toEqual({ kind: 'placing', value: mergePlacing(a, base()) });
    const board = newBoardFile(BOARD, 'Magic', 1, at(9, 0));
    expect(mergeWorldRecord({ kind: 'board', value: board }, { kind: 'board', value: board })).toEqual({ kind: 'board', value: mergeBoardFile(board, board) });
  });
});

describe('idempotence', () => {
  it('a record merged with itself is itself, for placings and boards', () => {
    const p: Placing = {
      ...base(),
      place: setReg(base().place, { x: 300, y: 40 }, at(10, 0)),
      lines: { [X]: { label: 'feeds', gone: false, at: iso(10, 1) }, [Y]: { label: '', gone: true, at: iso(10, 2), extra: { colour: 'red' } } },
      extra: { later: 1 },
    };
    expect(text(mergePlacing(p, p))).toBe(text(p));
    const b0 = newBoardFile(BOARD, 'Magic', 2, at(9, 0));
    const b: BoardFile = {
      ...b0,
      name: setReg(b0.name, 'Places', at(10, 0)),
      areas: { [AREA]: { name: { v: 'Shore', at: iso(10, 1) }, rect: { v: { x: 1, y: 2, w: 300, h: 200 }, at: iso(10, 2) }, gone: { v: false, at: iso(10, 3) }, extra: { tint: 'sea' } } },
      extra: { later: 1 },
    };
    expect(boardText(mergeBoardFile(b, b))).toBe(boardText(b));
  });
});
