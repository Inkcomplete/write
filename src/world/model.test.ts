import { describe, expect, it } from 'vitest';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { serializeCardFile } from './cardFile';
import { buildWorld, cardsOn, connectionsOf, isLive } from './model';
import { newBoardFile, newPlacing, serializeWorldRecord } from './records';
import type { BoardFile, Placing } from './types';

const AT = new Date('2026-12-12T10:00:00.000Z');
const ISO = AT.toISOString();
const B1 = 'b00000000001';
const B2 = 'b00000000002';
const C1 = 'c00000000001';
const C2 = 'c00000000002';
const C3 = 'c00000000003';

type File = { path: string; text: string };
const text = (id: string, title = `Card ${id}`, body = 'Some words here.'): File => ({
  path: cardTextPath(id),
  text: serializeCardFile({ id, title, updated: ISO }, body),
});
const placing = (id: string, boardId: string, over: Partial<Placing> = {}): File => ({
  path: cardPlacingPath(id),
  text: serializeWorldRecord({ kind: 'placing', value: { ...newPlacing(id, boardId, AT), ...over } }),
});
const board = (id: string, name = `Board ${id}`, order = 0, over: Partial<BoardFile> = {}): File => ({
  path: boardFilePath(id),
  text: serializeWorldRecord({ kind: 'board', value: { ...newBoardFile(id, name, order, AT), ...over } }),
});
const reg = <T,>(v: T) => ({ v, at: ISO });
const line = (label: string, gone = false) => ({ label, gone, at: ISO });
const card = (id: string, boardId = B1, x = 0, y = 0, over: Partial<Placing> = {}): File[] => [
  text(id),
  placing(id, boardId, { place: reg({ x, y }), ...over }),
];

describe('buildWorld', () => {
  it('one board, two cards, one line', () => {
    const world = buildWorld([
      board(B1, 'Magic'),
      text(C1, 'Devourers', 'They eat.'),
      placing(C1, B1, { place: reg({ x: 400, y: 70 }), lines: { [C2]: line('feeds') } }),
      text(C2, 'The Emptiness', 'Nothing at all here.'),
      placing(C2, B1, { place: reg({ x: 100, y: 50 }), state: reg('settled'), width: reg('l') }),
    ]);
    expect(world.boards.map((b) => [b.id, b.name, b.bin, b.binAt])).toEqual([[B1, 'Magic', 'no', null]]);
    expect(world.trashedBoards).toEqual([]);
    expect(cardsOn(world, B1).map((c) => c.id)).toEqual([C2, C1]);
    expect(world.lines).toEqual([{ from: C1, to: C2, label: 'feeds' }]);
    const conn = connectionsOf(world, C2);
    expect(conn.in.map((c) => [c.card.id, c.label])).toEqual([[C1, 'feeds']]);
    expect(conn.out).toEqual([]);
    expect(connectionsOf(world, C1).out.map((c) => [c.card.id, c.label])).toEqual([[C2, 'feeds']]);
    expect(world.cards.get(C2)).toEqual({
      id: C2, title: 'The Emptiness', body: 'Nothing at all here.', words: 4, boardId: B1, x: 100, y: 50, width: 'l', state: 'settled', bin: 'no', binAt: null, sideworld: null,
    });
    expect(world.unplaced).toEqual([]);
    expect(world.unreadable).toBe(0);
    expect(world.newer).toBe(0);
    expect(isLive(world, world.cards.get(C1)!)).toBe(true);
  });

  it('an empty folder is an empty world', () => {
    expect(buildWorld([])).toEqual({ boards: [], trashedBoards: [], cards: new Map(), lines: [], unplaced: [], unreadable: 0, newer: 0 });
  });

  describe('Review Focus 1: a world that arrives in parts', () => {
    it('a text file with no placing: the card is known, on no board, and unplaced', () => {
      const world = buildWorld([board(B1), text(C1)]);
      expect(world.cards.get(C1)).toMatchObject({ id: C1, boardId: null, x: 0, y: 0, width: 'm', state: 'idea', bin: 'no' });
      expect(world.unplaced).toEqual([C1]);
      expect(isLive(world, world.cards.get(C1)!)).toBe(false);
      expect(cardsOn(world, B1)).toEqual([]);
    });

    it('a placing with no text file: no card', () => {
      const world = buildWorld([board(B1), placing(C1, B1)]);
      expect(world.cards.size).toBe(0);
      expect(world.unplaced).toEqual([]);
    });

    it('a card whose board file is not here yet: unplaced, keeping the board it names', () => {
      const world = buildWorld(card(C1, B2));
      expect(world.cards.get(C1)!.boardId).toBe(B2);
      expect(world.unplaced).toEqual([C1]);
      expect(isLive(world, world.cards.get(C1)!)).toBe(false);
    });

    it('a card whose board is gone for good: not unplaced, not live', () => {
      const world = buildWorld([board(B1, 'X', 0, { bin: reg('gone') }), ...card(C1, B1)]);
      expect(world.unplaced).toEqual([]);
      expect(world.boards).toEqual([]);
      expect(world.trashedBoards).toEqual([]);
      expect(isLive(world, world.cards.get(C1)!)).toBe(false);
    });

    it('a trashed card is not unplaced, even with its board absent', () => {
      const world = buildWorld(card(C1, B2, 0, 0, { bin: reg('trash') }));
      expect(world.unplaced).toEqual([]);
      expect(world.cards.get(C1)).toMatchObject({ bin: 'trash', binAt: ISO });
    });

    it('lines to a card that does not exist, to a trashed card, or marked gone are not drawn', () => {
      const world = buildWorld([
        board(B1),
        ...card(C1, B1, 0, 0, { lines: { c00000000009: line('ghost'), [C2]: line('trashed'), [C3]: line('removed', true) } }),
        ...card(C2, B1, 0, 0, { bin: reg('trash') }),
        ...card(C3, B1),
      ]);
      expect(world.lines).toEqual([]);
      expect(connectionsOf(world, C1)).toEqual({ out: [], in: [] });
    });

    it('a file that does not read is counted, a newer one too, and the rest still builds', () => {
      const newer = JSON.parse(placing(C2, B1).text);
      newer.formatVersion = 2;
      const world = buildWorld([
        board(B1),
        ...card(C1, B1),
        { path: boardFilePath(B2), text: 'not json' },
        text(C2),
        { path: cardPlacingPath(C2), text: JSON.stringify(newer) },
        { path: 'world/notes.txt', text: 'mine' },
        { path: 'manuscript/c00000000001.md', text: 'a scene' },
      ]);
      expect(world.unreadable).toBe(1);
      expect(world.newer).toBe(1);
      expect(cardsOn(world, B1).map((c) => c.id)).toEqual([C1]);
      // A card whose placing this version cannot read is known but not put anywhere, and not offered as unplaced:
      // a placing made for it now would later stand against the real one.
      expect(world.cards.get(C2)!.boardId).toBeNull();
      expect(world.unplaced).toEqual([]);
    });

    it('a card on a board this version cannot read is not unplaced', () => {
      const world = buildWorld([{ path: boardFilePath(B2), text: '{' }, ...card(C1, B2)]);
      expect(world.unplaced).toEqual([]);
      expect(world.unreadable).toBe(1);
    });
  });

  it('a card not in the trash on a trashed board is not live and not listed; the board is in trashedBoards', () => {
    const world = buildWorld([board(B1, 'Magic', 0, { bin: reg('trash') }), ...card(C1, B1), board(B2), ...card(C2, B2)]);
    expect(isLive(world, world.cards.get(C1)!)).toBe(false);
    expect(cardsOn(world, B1)).toEqual([]);
    expect(world.trashedBoards.map((b) => [b.id, b.bin, b.binAt])).toEqual([[B1, 'trash', ISO]]);
    expect(world.boards.map((b) => b.id)).toEqual([B2]);
    expect(world.unplaced).toEqual([]);
  });

  it('lines run across boards between live cards', () => {
    const world = buildWorld([board(B1), board(B2), ...card(C1, B1, 0, 0, { lines: { [C2]: line('becomes') } }), ...card(C2, B2)]);
    expect(world.lines).toEqual([{ from: C1, to: C2, label: 'becomes' }]);
  });

  it('a line to a card on a trashed board is not drawn', () => {
    const world = buildWorld([board(B1), board(B2, 'T', 0, { bin: reg('trash') }), ...card(C1, B1, 0, 0, { lines: { [C2]: line('x') } }), ...card(C2, B2)]);
    expect(world.lines).toEqual([]);
  });

  it('boards sort by order, then id; areas not removed are kept', () => {
    const world = buildWorld([
      board('b0000000000c', 'C', 1),
      board(B2, 'B', 0, {
        areas: {
          a00000000002: { name: reg('Places'), rect: reg({ x: 1, y: 2, w: 3, h: 4 }), gone: reg(false) },
          a00000000001: { name: reg('Old'), rect: reg({ x: 0, y: 0, w: 1, h: 1 }), gone: reg(true) },
        },
      }),
      board(B1, 'A', 1),
    ]);
    expect(world.boards.map((b) => b.id)).toEqual([B2, B1, 'b0000000000c']);
    expect(world.boards[0]!.areas).toEqual([{ id: 'a00000000002', name: 'Places', x: 1, y: 2, w: 3, h: 4 }]);
  });

  it('the card text file names the card by its path, not by its header', () => {
    const world = buildWorld([board(B1), { path: cardTextPath(C1), text: serializeCardFile({ id: C2, title: 'T', updated: ISO }, '') }, placing(C1, B1)]);
    expect([...world.cards.keys()]).toEqual([C1]);
  });

  it('300 cards and 500 lines build in under 200 ms', () => {
    const files: File[] = [board(B1)];
    const ids = Array.from({ length: 300 }, (_, i) => `c${String(i).padStart(11, '0')}`);
    ids.forEach((id, i) => {
      const lines: Placing['lines'] = {};
      for (let k = 1; k <= 2 && i * 2 + k <= 500; k++) lines[ids[(i + k * 7) % 300]!] = line('feeds');
      files.push(text(id, `Card ${i}`, 'word '.repeat(200)), placing(id, B1, { place: reg({ x: (i % 20) * 300, y: Math.floor(i / 20) * 280 }), lines }));
    });
    buildWorld(files);
    const start = performance.now();
    const world = buildWorld(files);
    const ms = performance.now() - start;
    expect(world.cards.size).toBe(300);
    expect(world.lines.length).toBe(500);
    expect(ms).toBeLessThan(200);
  });
});
