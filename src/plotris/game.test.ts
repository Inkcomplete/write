import { describe, expect, it } from 'vitest';
import {
  COLS,
  COLOURS,
  ROWS,
  SOFT_DROP_MS,
  cellsOf,
  fallInterval,
  hardDrop,
  lineScore,
  move,
  rotate,
  seededRng,
  softDrop,
  start,
  tick,
  type Board,
  type Game,
  type Square,
} from './game';
import { PIECES, PIECE_KINDS, rotateShape, type PieceKind } from './pieces';

const zero = () => 0;

/** A board from rows of `#` (filled) and `.`, bottom rows last; rows above are empty. */
function board(...rows: string[]): Board {
  const empty = Array.from({ length: ROWS - rows.length }, () => Array<Square>(COLS).fill(null));
  return [...empty, ...rows.map((r) => [...r].map((ch) => (ch === '#' ? ('teal' as const) : null)))];
}

/** A game with this board and this piece at (row, col). */
function game(b: Board, kind: PieceKind, row: number, col: number, shape = PIECES[kind]): Game {
  return { ...start(0, zero), board: b, piece: { kind, shape, row, col, colour: 'blue' } };
}

const drawBoard = (g: Game) => g.board.map((r) => r.map((s) => (s === null ? '.' : s === 'loose' ? 'x' : '#')).join(''));

describe('start', () => {
  it('an 8 by 14 board, a piece at the top in the middle, the next piece, no score', () => {
    const g = start(0, seededRng(1));
    expect(g.board).toHaveLength(14);
    expect(g.board.every((r) => r.length === 8 && r.every((s) => s === null))).toBe(true);
    expect(g.piece!.row).toBe(0);
    expect(g.piece!.col).toBe(Math.floor((8 - g.piece!.shape.w) / 2));
    expect(PIECE_KINDS).toContain(g.next.kind);
    expect(g).toMatchObject({ score: 0, lines: 0, over: false, cleared: 0 });
  });

  it('colours come from the label colours at random, never the loose ends’ grey', () => {
    const seen = new Set<string>();
    let g = start(0, seededRng(7));
    const rng = seededRng(8);
    for (let i = 0; i < 60; i++) {
      seen.add(g.piece!.colour);
      g = { ...hardDrop(g, rng), board: start(0, zero).board };
    }
    expect([...seen].sort()).toEqual([...COLOURS].sort());
  });
});

describe('the bag', () => {
  it('deals each of the eight pieces once before any comes again', () => {
    const rng = seededRng(42);
    let g = start(0, rng);
    const dealt: PieceKind[] = [g.piece!.kind];
    for (let i = 0; i < 23; i++) {
      g = { ...hardDrop(g, rng), board: start(0, zero).board };
      dealt.push(g.piece!.kind);
    }
    for (const part of [dealt.slice(0, 8), dealt.slice(8, 16), dealt.slice(16, 24)]) expect([...part].sort()).toEqual([...PIECE_KINDS].sort());
  });

  it('is the same order for the same random numbers', () => {
    const deal = (seed: number) => {
      const rng = seededRng(seed);
      let g = start(0, rng);
      const out = [g.piece!.kind, g.next.kind];
      for (let i = 0; i < 6; i++) {
        g = { ...hardDrop(g, rng), board: start(0, zero).board };
        out.push(g.next.kind);
      }
      return out;
    };
    expect(deal(3)).toEqual(deal(3));
    expect(deal(3)).not.toEqual(deal(4));
  });

  it('the next piece shown is the one that comes', () => {
    const rng = seededRng(5);
    const g = start(0, rng);
    expect(hardDrop(g, rng).piece!.kind).toBe(g.next.kind);
  });
});

describe('moving and turning', () => {
  it('moves left and right, never through the walls or a card', () => {
    const g = game(board(), 'two', 0, 3);
    expect(move(g, -1).piece!.col).toBe(2);
    expect(move(g, 1).piece!.col).toBe(4);
    expect(move(game(board(), 'two', 0, 0), -1).piece!.col).toBe(0);
    expect(move(game(board(), 'two', 0, 6), 1).piece!.col).toBe(6);
    const blocked = game(board('##......'), 'one', 13, 2);
    expect(move(blocked, -1).piece!.col).toBe(2);
  });

  it('turns a quarter about its box', () => {
    const g = rotate(game(board(), 'three', 5, 3));
    expect(g.piece!.shape).toEqual(rotateShape(PIECES.three));
    expect(cellsOf(g.piece!)).toEqual([
      [4, 4],
      [5, 4],
      [6, 4],
    ]);
    expect(cellsOf(rotate(g).piece!)).toEqual([
      [5, 3],
      [5, 4],
      [5, 5],
    ]);
  });

  it('a turn that does not fit is tried one cell left', () => {
    const upright = rotateShape(PIECES.three);
    const g = rotate(game(board(), 'three', 5, 7, upright));
    expect(cellsOf(g.piece!)).toEqual([
      [6, 5],
      [6, 6],
      [6, 7],
    ]);
  });

  it('then one cell right', () => {
    const upright = rotateShape(PIECES.three);
    const g = rotate(game(board(), 'three', 5, 0, upright));
    expect(cellsOf(g.piece!)).toEqual([
      [6, 0],
      [6, 1],
      [6, 2],
    ]);
  });

  it('else it is refused and the piece stays as it was', () => {
    const upright = rotateShape(PIECES.three);
    const walls = board('...#.#..', '...#.#..', '...#.#..', '...#.#..');
    const g = game(walls, 'three', 10, 4, upright);
    expect(rotate(g)).toBe(g);
  });

  it('the left try comes before the right one', () => {
    // A flat two at row 11, columns 3–4, turns upright into column 3 (rows 11–12), which is blocked
    // at row 12. Columns 2 and 4 would both fit: the left one is taken.
    const g = rotate(game(board('...#....', '........'), 'two', 11, 3));
    expect(cellsOf(g.piece!)).toEqual([
      [11, 2],
      [12, 2],
    ]);
  });

  it('a move after the game is over changes nothing', () => {
    const g = { ...game(board(), 'one', 0, 3), over: true };
    expect(move(g, 1)).toBe(g);
    expect(rotate(g)).toBe(g);
  });
});

describe('falling and landing', () => {
  it('a tick moves the piece down a row', () => {
    const g = game(board(), 'one', 3, 3);
    expect(tick(g, zero).piece!.row).toBe(4);
    expect(softDrop(g, zero).piece!.row).toBe(4);
  });

  it('a piece that cannot fall lands, and the next one comes', () => {
    const g = game(board(), 'square', 12, 0);
    const after = tick(g, zero);
    expect(drawBoard(after).slice(12)).toEqual(['##......', '##......']);
    expect(after.piece!.kind).toBe(g.next.kind);
    expect(after.piece!.row).toBe(0);
  });

  it('a hard drop lands it at once and scores a word a row', () => {
    const g = game(board(), 'one', 3, 3);
    const after = hardDrop(g, zero);
    expect(drawBoard(after)[13]).toBe('...#....');
    expect(after.score).toBe(10);
  });
});

describe('tying up plot lines', () => {
  it('a full row clears, the rows above move down, 100 words', () => {
    const g = game(board('#.......', '###.####'), 'one', 13, 3);
    const after = tick(g, zero);
    expect(drawBoard(after).slice(12)).toEqual(['........', '#.......']);
    expect(after).toMatchObject({ lines: 1, cleared: 1, score: 100 });
  });

  it('two at once 400, three at once 900', () => {
    const two = tick(game(board('###.####', '###.####'), 'two', 12, 3, rotateShape(PIECES.two)), zero);
    expect(two).toMatchObject({ lines: 2, cleared: 2, score: 400 });
    const three = tick(game(board('.###.###', '####.###', '####.###', '####.###'), 'three', 11, 4, rotateShape(PIECES.three)), zero);
    expect(three).toMatchObject({ lines: 3, cleared: 3, score: 900 });
    expect(drawBoard(three).slice(13)).toEqual(['.###.###']);
  });

  it('the score per clear is 100 words × lines × lines', () => {
    expect([1, 2, 3].map(lineScore)).toEqual([100, 400, 900]);
  });

  it('a landing that ties nothing up says so', () => {
    const after = tick(game(board('#.......', '###.####'), 'one', 13, 3), zero);
    expect(tick(after, zero).cleared).toBe(0);
  });

  it('a hard drop that ties up a line scores both', () => {
    const after = hardDrop(game(board('###.####'), 'one', 0, 3), zero);
    expect(after.score).toBe(13 + 100);
  });
});

describe('the speed', () => {
  it('800 ms a row, 10% faster every 5 lines tied up, never under 120 ms', () => {
    expect(fallInterval(0)).toBe(800);
    expect(fallInterval(4)).toBe(800);
    expect(fallInterval(5)).toBe(720);
    expect(fallInterval(10)).toBe(648);
    expect(fallInterval(15)).toBe(583);
    expect(fallInterval(500)).toBe(120);
    for (let n = 0; n < 200; n++) expect(fallInterval(n + 1)).toBeLessThanOrEqual(fallInterval(n));
  });

  it('a soft drop is 50 ms a row', () => {
    expect(SOFT_DROP_MS).toBe(50);
  });
});

describe('loose ends (the handicap)', () => {
  it('n rows at the bottom, each with 6 of 8 cells, never full, in the muted colour', () => {
    for (const n of [0, 1, 2, 3] as const) {
      for (let seed = 1; seed < 40; seed++) {
        const g = start(n, seededRng(seed));
        const rows = drawBoard(g);
        expect(rows.slice(0, 14 - n).every((r) => r === '........')).toBe(true);
        for (const r of rows.slice(14 - n)) expect([...r].filter((c) => c === 'x')).toHaveLength(6);
      }
    }
  });

  it('the places come from the random numbers', () => {
    expect(drawBoard(start(3, seededRng(1)))).toEqual(drawBoard(start(3, seededRng(1))));
    const many = new Set(Array.from({ length: 20 }, (_, i) => drawBoard(start(1, seededRng(i + 1)))[13]));
    expect(many.size).toBeGreaterThan(3);
  });
});

describe('game over', () => {
  it('a new piece that cannot be placed ends the game', () => {
    // Every piece starts with a card in column 3 or 4 of the top row, both taken here.
    const full = board('...##...', ...Array.from({ length: 13 }, () => '#######.'));
    const after = tick(game(full, 'one', 0, 0), zero);
    expect(drawBoard(after)[0]).toBe('#..##...');
    expect(after.over).toBe(true);
    expect(after.piece).toBeNull();
    expect(tick(after, zero)).toBe(after);
    expect(hardDrop(after, zero)).toBe(after);
  });

  it('a piece that lands above the top ends the game', () => {
    const full = board('........', ...Array.from({ length: 13 }, () => '#######.'));
    const g = game(full, 'two', -1, 0, rotateShape(PIECES.two));
    expect(tick(g, zero).over).toBe(true);
  });
});

describe('seededRng', () => {
  it('gives numbers from 0 up to 1, the same for the same seed', () => {
    const a = seededRng(9);
    const b = seededRng(9);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});
