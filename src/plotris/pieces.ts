// Plotris, the game (the easter egg): its own set of eight pieces, clusters of scene cards. Written
// for Inkcomplete; no piece set, colours or rules of any other game (decisions/plotris-game.md).

/** A cell of a shape: [row, column] inside its bounding box. */
export type Cell = readonly [number, number];

/** A piece's cells in its bounding box, `h` rows by `w` columns. */
export interface Shape {
  readonly cells: readonly Cell[];
  readonly w: number;
  readonly h: number;
}

export const PIECE_KINDS = ['one', 'two', 'three', 'corner', 'square', 'step', 'plus', 'u'] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];

/** A shape from rows of `#` (a card) and `.` (none). */
function shape(...rows: string[]): Shape {
  const cells: Cell[] = [];
  rows.forEach((row, r) => [...row].forEach((ch, c) => ch === '#' && cells.push([r, c])));
  return { cells, w: rows[0]!.length, h: rows.length };
}

export const PIECES: Readonly<Record<PieceKind, Shape>> = {
  one: shape('#'),
  two: shape('##'),
  three: shape('###'),
  corner: shape('#.', '##'),
  square: shape('##', '##'),
  step: shape('.##', '##.'),
  plus: shape('.#.', '###', '.#.'),
  u: shape('#.#', '###'),
};

/** A quarter turn clockwise: the box turns with it (`h` by `w`). Cells are kept in reading order. */
export function rotateShape(s: Shape): Shape {
  const cells = s.cells
    .map(([r, c]) => [c, s.h - 1 - r] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { cells, w: s.h, h: s.w };
}
