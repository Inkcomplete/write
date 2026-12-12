import { describe, expect, it } from 'vitest';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { serializeCardFile } from './cardFile';
import { CARD_MAX_H, CARD_W, FREE_GAP, GRID, areaOf, cardMiddle, freeSpot, gridFrom, readingOrder } from './layout';
import { buildWorld } from './model';
import type { WorldBoard, WorldCard } from './model';
import { newBoardFile, newPlacing, serializeWorldRecord } from './records';
import type { BoardFile, CardWidth } from './types';

const AT = new Date('2026-12-12T10:00:00.000Z');
const reg = <T,>(v: T) => ({ v, at: AT.toISOString() });
const B1 = 'b00000000001';

const cardFiles = (id: string, x: number, y: number, width: CardWidth = 'm') => [
  { path: cardTextPath(id), text: serializeCardFile({ id, title: id, updated: AT.toISOString() }, '') },
  { path: cardPlacingPath(id), text: serializeWorldRecord({ kind: 'placing', value: { ...newPlacing(id, B1, AT), place: reg({ x, y }), width: reg(width) } }) },
];
const boardFile = (areas: BoardFile['areas'] = {}) => ({
  path: boardFilePath(B1),
  text: serializeWorldRecord({ kind: 'board', value: { ...newBoardFile(B1, 'B', 0, AT), areas } }),
});
const area = (x: number, y: number, w: number, h: number) => ({ name: reg('A'), rect: reg({ x, y, w, h }), gone: reg(false) });

describe('layout', () => {
  it('sizes and spacing', () => {
    expect(CARD_W).toEqual({ s: 180, m: 260, l: 380 });
    expect(CARD_MAX_H).toBe(240);
    expect(GRID).toEqual({ columns: 4, dx: 300, dy: 280 });
    expect(FREE_GAP).toBe(80);
  });

  it('cardMiddle is half the width across and 60 down', () => {
    expect(cardMiddle({ x: 100, y: 100, width: 'm' })).toEqual({ x: 230, y: 160 });
    expect(cardMiddle({ x: 0, y: 0, width: 's' })).toEqual({ x: 90, y: 60 });
  });

  it('areaOf picks the smallest area holding the middle, and null outside', () => {
    const board: WorldBoard = {
      id: B1, name: 'B', order: 0, bin: 'no', binAt: null,
      areas: [
        { id: 'a00000000001', name: 'Big', x: 0, y: 0, w: 1000, h: 1000 },
        { id: 'a00000000002', name: 'Small', x: 200, y: 100, w: 100, h: 100 },
      ],
    };
    const at = (x: number, y: number): WorldCard => ({
      id: 'c00000000001', title: '', body: '', words: 0, boardId: B1, x, y, width: 'm', state: 'idea', bin: 'no', binAt: null, sideworld: null,
    });
    expect(areaOf(board, at(100, 100))?.name).toBe('Small'); // middle (230, 160)
    expect(areaOf(board, at(500, 500))?.name).toBe('Big');
    expect(areaOf(board, at(2000, 0))).toBeNull();
    expect(areaOf({ ...board, areas: [...board.areas].reverse() }, at(100, 100))?.name).toBe('Small');
  });

  it('readingOrder: rows of 60, then across, then id', () => {
    const cards = [
      { id: 'c3', x: 100, y: 118 },
      { id: 'c2', x: 300, y: 62 },
      { id: 'c1', x: 100, y: 62 },
      { id: 'c0', x: 100, y: 62 },
    ];
    expect(readingOrder(cards).map((c) => c.id)).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(cards[0]!.id).toBe('c3'); // the list given is not sorted in place
  });

  it('freeSpot: (80, 80) on an empty board, else right of everything and level with the top', () => {
    expect(freeSpot(buildWorld([boardFile()]), B1)).toEqual({ x: 80, y: 80 });
    expect(freeSpot(buildWorld([]), B1)).toEqual({ x: 80, y: 80 });
    expect(freeSpot(buildWorld([boardFile(), ...cardFiles('c00000000001', 100, 300, 'l')]), B1)).toEqual({ x: 560, y: 300 });
    expect(freeSpot(buildWorld([boardFile(), ...cardFiles('c00000000001', 100, 300, 'l'), ...cardFiles('c00000000002', 0, -20, 's')]), B1)).toEqual({ x: 560, y: -20 });
    // Areas count too.
    expect(freeSpot(buildWorld([boardFile({ a00000000001: area(400, 50, 600, 100) }), ...cardFiles('c00000000001', 100, 300, 'l')]), B1)).toEqual({ x: 1080, y: 50 });
    // A removed area does not.
    expect(freeSpot(buildWorld([boardFile({ a00000000001: { ...area(400, 50, 600, 100), gone: reg(true) } })]), B1)).toEqual({ x: 80, y: 80 });
  });

  it('gridFrom lays several in 4 columns, 300 across and 280 down', () => {
    const grid = gridFrom({ x: 0, y: 0 }, 5);
    expect(grid).toHaveLength(5);
    expect(grid[3]).toEqual({ x: 900, y: 0 });
    expect(grid[4]).toEqual({ x: 0, y: 280 });
    expect(gridFrom({ x: 10, y: 20 }, 2)).toEqual([{ x: 10, y: 20 }, { x: 310, y: 20 }]);
    expect(gridFrom({ x: 0, y: 0 }, 0)).toEqual([]);
  });
});
