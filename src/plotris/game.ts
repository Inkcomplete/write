// Plotris, the game: the rules as pure functions over an immutable state. No React, no timers, no
// storage; the random numbers come in (`rng`), so a test gets the same game every time. The theme:
// the plot grid comes loose. Scene cards fall into a grid of plot lines; a full row is a plot line
// tied up and clears. Rules and values: docs/superpowers/decisions/plotris-game.md.
import { PIECES, PIECE_KINDS, rotateShape, type Cell, type PieceKind, type Shape } from './pieces';

export const COLS = 8;
export const ROWS = 14;
/** The label colours (app.css `--label-*`), one picked at random for each piece; it means nothing. */
export const COLOURS = ['teal', 'amber', 'red', 'blue', 'violet'] as const;
export type Colour = (typeof COLOURS)[number];
/** A board square: a card's colour, `loose` for a loose end (the handicap, in grey), or empty. */
export type Square = Colour | 'loose' | null;
export type Board = readonly (readonly Square[])[];
/** Random numbers from 0 up to 1, like Math.random. */
export type Rng = () => number;

export interface Falling {
  readonly kind: PieceKind;
  readonly shape: Shape;
  /** The top left of the shape's box; the row can be above the board (negative). */
  readonly row: number;
  readonly col: number;
  readonly colour: Colour;
}

export interface Game {
  readonly board: Board;
  /** Null once the game is over. */
  readonly piece: Falling | null;
  readonly next: { readonly kind: PieceKind; readonly colour: Colour };
  /** What is left of the shuffled bag of eight. */
  readonly bag: readonly PieceKind[];
  /** Words. */
  readonly score: number;
  /** Lines tied up. */
  readonly lines: number;
  /** Lines tied up by the last change (0 for any change that tied none). */
  readonly cleared: number;
  readonly over: boolean;
}

/** One row every 800 ms at the start. */
export const START_MS = 800;
export const FASTEST_MS = 120;
/** Soft drop: a row every 50 ms while Down is held. */
export const SOFT_DROP_MS = 50;
/** Each 5 lines tied up make it 10% faster. */
const LINES_PER_STEP = 5;

/** The time between rows after `lines` lines tied up: 10% less for each 5, never under 120 ms. */
export function fallInterval(lines: number): number {
  return Math.max(FASTEST_MS, Math.round(START_MS * 0.9 ** Math.floor(lines / LINES_PER_STEP)));
}

/** Words for `n` lines tied up at once: 100 × n × n (100, 400, 900). */
export const lineScore = (n: number): number => 100 * n * n;

/** A small seeded generator (mulberry32), for tests and for a game that should repeat. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (rng: Rng, n: number): number => Math.min(n - 1, Math.floor(rng() * n));

function shuffled(rng: Rng): PieceKind[] {
  const bag = [...PIECE_KINDS];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = pick(rng, i + 1);
    [bag[i], bag[j]] = [bag[j]!, bag[i]!];
  }
  return bag;
}

/** The next piece from the bag (a new shuffled bag of eight when it is empty), with a colour. */
function draw(bag: readonly PieceKind[], rng: Rng): { kind: PieceKind; colour: Colour; bag: PieceKind[] } {
  const rest = bag.length ? [...bag] : shuffled(rng);
  const kind = rest.shift()!;
  return { kind, colour: COLOURS[pick(rng, COLOURS.length)]!, bag: rest };
}

/** The board squares a piece covers. */
export function cellsOf(p: Falling): Cell[] {
  return p.shape.cells.map(([r, c]) => [p.row + r, p.col + c] as const);
}

/** Whether a shape fits at (row, col): inside the walls and floor, on empty squares. Above the top is open. */
function fits(board: Board, shape: Shape, row: number, col: number): boolean {
  return shape.cells.every(([r, c]) => {
    const y = row + r;
    const x = col + c;
    return x >= 0 && x < COLS && y < ROWS && (y < 0 || board[y]![x] === null);
  });
}

function emptyRow(): Square[] {
  return Array<Square>(COLS).fill(null);
}

/** A row of loose ends: 6 of the 8 squares filled, the two gaps chosen at random. Never full. */
function looseRow(rng: Rng): Square[] {
  const a = pick(rng, COLS);
  const b = (a + 1 + pick(rng, COLS - 1)) % COLS;
  return Array.from({ length: COLS }, (_, i) => (i === a || i === b ? null : 'loose'));
}

/** A piece entering at the top, in the middle. */
function enter(kind: PieceKind, colour: Colour): Falling {
  const shape = PIECES[kind];
  return { kind, shape, row: 0, col: Math.floor((COLS - shape.w) / 2), colour };
}

/** A new game: `handicap` rows of loose ends at the bottom (0–3), the first piece and the next. */
export function start(handicap: 0 | 1 | 2 | 3, rng: Rng): Game {
  let bag = shuffled(rng);
  const rows = Array.from({ length: ROWS - handicap }, emptyRow);
  for (let i = 0; i < handicap; i++) rows.push(looseRow(rng));
  const first = draw(bag, rng);
  const next = draw(first.bag, rng);
  bag = next.bag;
  return {
    board: rows,
    piece: enter(first.kind, first.colour),
    next: { kind: next.kind, colour: next.colour },
    bag,
    score: 0,
    lines: 0,
    cleared: 0,
    over: false,
  };
}

/** One column left (-1) or right (1), if it fits. */
export function move(g: Game, dx: -1 | 1): Game {
  const p = g.piece;
  if (g.over || !p || !fits(g.board, p.shape, p.row, p.col + dx)) return g;
  return { ...g, piece: { ...p, col: p.col + dx }, cleared: 0 };
}

/**
 * A quarter turn clockwise about the piece's box (its middle stays where it is, as near as whole
 * squares allow). A turn that does not fit is tried one column left, then one right, else refused.
 */
export function rotate(g: Game): Game {
  const p = g.piece;
  if (g.over || !p) return g;
  const shape = rotateShape(p.shape);
  const row = p.row + Math.trunc((p.shape.h - p.shape.w) / 2);
  const col = p.col + Math.trunc((p.shape.w - p.shape.h) / 2);
  for (const c of [col, col - 1, col + 1]) {
    if (fits(g.board, shape, row, c)) return { ...g, piece: { ...p, shape, row, col: c }, cleared: 0 };
  }
  return g;
}

/** The piece becomes part of the board; full rows are tied up; the next piece comes in. */
function land(g: Game, p: Falling, rng: Rng, bonus: number): Game {
  const cells = cellsOf(p);
  if (cells.some(([r]) => r < 0)) return { ...g, piece: null, score: g.score + bonus, cleared: 0, over: true };
  const rows = g.board.map((r) => [...r]);
  for (const [r, c] of cells) rows[r]![c] = p.colour;
  const kept = rows.filter((r) => r.some((s) => s === null));
  const cleared = ROWS - kept.length;
  const board = [...Array.from({ length: cleared }, emptyRow), ...kept];
  const after = draw(g.bag, rng);
  const piece = enter(g.next.kind, g.next.colour);
  const over = !fits(board, piece.shape, piece.row, piece.col);
  return {
    board,
    piece: over ? null : piece,
    next: { kind: after.kind, colour: after.colour },
    bag: after.bag,
    score: g.score + bonus + (cleared ? lineScore(cleared) : 0),
    lines: g.lines + cleared,
    cleared,
    over,
  };
}

/** The piece falls a row; one that cannot fall lands. A tick and a soft drop are the same step. */
export function tick(g: Game, rng: Rng): Game {
  const p = g.piece;
  if (g.over || !p) return g;
  if (fits(g.board, p.shape, p.row + 1, p.col)) return { ...g, piece: { ...p, row: p.row + 1 }, cleared: 0 };
  return land(g, p, rng, 0);
}

export const softDrop = tick;

/** Space: the piece falls as far as it goes and lands at once; a word for each row it fell. */
export function hardDrop(g: Game, rng: Rng): Game {
  const p = g.piece;
  if (g.over || !p) return g;
  let row = p.row;
  while (fits(g.board, p.shape, row + 1, p.col)) row++;
  return land(g, { ...p, row }, rng, row - p.row);
}
