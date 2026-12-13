// A board's new place in the list of boards: the order value to write so that, where possible, only
// the moved board is written; and two devices reordering different boards offline end up agreeing.
import { describe, expect, it } from 'vitest';
import { orderWrites } from './boardOrder';
import { buildWorld } from './model';
import { newBoardFile, serializeWorldRecord } from './records';
import { setReg } from './registers';
import { mergeBoardFile } from '../sync/mergeWorld';
import { boardFilePath } from '../project/paths';
import type { BoardFile } from './types';

const list = (...orders: number[]) => orders.map((order, i) => ({ id: `b${i}`, order }));
/** The ids in the order the writes leave them, as the model sorts (order, then id). */
const after = (boards: { id: string; order: number }[], writes: { id: string; order: number }[]) =>
  boards
    .map((b) => ({ ...b, order: writes.find((w) => w.id === b.id)?.order ?? b.order }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
    .map((b) => b.id);

describe('orderWrites', () => {
  it('between its new neighbours: only the moved board is written', () => {
    const boards = list(1, 2, 3, 4);
    const writes = orderWrites(boards, 'b3', 1);
    expect(writes).toEqual([{ id: 'b3', order: 1.5 }]);
    expect(after(boards, writes)).toEqual(['b0', 'b3', 'b1', 'b2']);
  });

  it('to the start: one less than the first; to the end: one more than the last', () => {
    const boards = list(1, 2, 3);
    expect(orderWrites(boards, 'b2', 0)).toEqual([{ id: 'b2', order: 0 }]);
    expect(orderWrites(boards, 'b0', 2)).toEqual([{ id: 'b0', order: 4 }]);
    expect(after(boards, orderWrites(boards, 'b0', 2))).toEqual(['b1', 'b2', 'b0']);
  });

  it('where it already is, or an unknown board: nothing is written', () => {
    expect(orderWrites(list(1, 2, 3), 'b1', 1)).toEqual([]);
    expect(orderWrites(list(1, 2, 3), 'nope', 0)).toEqual([]);
  });

  it('no room between the neighbours (equal orders, or too close to split): every board renumbered 1, 2, 3…, only those that change written', () => {
    const tied = list(1, 1, 1);
    const writes = orderWrites(tied, 'b2', 1);
    expect(after(tied, writes)).toEqual(['b0', 'b2', 'b1']);
    expect(writes).toEqual([
      { id: 'b2', order: 2 },
      { id: 'b1', order: 3 },
    ]);
    const close = list(1, 1 + Number.EPSILON, 5);
    const w2 = orderWrites(close, 'b2', 1);
    expect(after(close, w2)).toEqual(['b0', 'b2', 'b1']);
    expect(w2.length).toBeGreaterThan(1);
    for (const w of w2) expect(Number.isFinite(w.order)).toBe(true);
  });
});

describe('two devices reorder different boards while offline', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 12, 0, s));
  const files = (boards: BoardFile[]) => boards.map((b) => ({ path: boardFilePath(b.board), text: serializeWorldRecord({ kind: 'board', value: b }) }));
  const ids = (boards: BoardFile[]) => buildWorld(files(boards)).boards.map((b) => b.name);
  const move = (all: BoardFile[], id: string, to: number, at: Date): BoardFile[] => {
    const shown = buildWorld(files(all)).boards;
    const writes = orderWrites(shown, id, to);
    return all.map((b) => {
      const w = writes.find((x) => x.id === b.board);
      return w ? { ...b, order: setReg(b.order, w.order, at) } : b;
    });
  };
  const merge = (mine: BoardFile[], theirs: BoardFile[]) => mine.map((b) => mergeBoardFile(b, theirs.find((x) => x.board === b.board)!));

  it('after sync both show the same order, whichever merges first', () => {
    const base = ['A', 'B', 'C', 'D'].map((name, i) => newBoardFile(`board${name.toLowerCase()}`.padEnd(12, '0'), name, i + 1, t(0)));
    const one = move(base, base[3]!.board, 0, t(10)); // D to the front
    const two = move(base, base[0]!.board, 3, t(20)); // A to the end
    expect(ids(one)).toEqual(['D', 'A', 'B', 'C']);
    expect(ids(two)).toEqual(['B', 'C', 'D', 'A']);
    const onOne = merge(one, two);
    const onTwo = merge(two, one);
    expect(ids(onOne)).toEqual(ids(onTwo));
    expect(ids(onOne)).toEqual(['D', 'B', 'C', 'A']);
  });

  it('the same board moved on both: the later move wins on both; equal orders fall back to the id', () => {
    const base = ['A', 'B', 'C'].map((name, i) => newBoardFile(`board${name.toLowerCase()}`.padEnd(12, '0'), name, i + 1, t(0)));
    const one = move(base, base[2]!.board, 0, t(10));
    const two = move(base, base[2]!.board, 1, t(20));
    expect(ids(merge(one, two))).toEqual(ids(merge(two, one)));
    expect(ids(merge(one, two))).toEqual(['A', 'C', 'B']);
    // Two boards given the same order on two devices: both list them by id.
    const a = base.map((b) => (b.board === base[2]!.board ? { ...b, order: setReg(b.order, 1, t(30)) } : b));
    expect(ids(merge(a, base))).toEqual(['A', 'C', 'B']);
    expect(ids(merge(base, a))).toEqual(['A', 'C', 'B']);
  });
});
