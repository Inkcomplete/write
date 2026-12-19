// The storyline board's record types (Plotris storylines; docs/superpowers/specs/2026-12-19-plotris-storylines-design.md).
// One small JSON file per thing two devices may change apart (src/plot/records.ts reads and writes
// them): a column, a storyline, a happening. Every field is a register that merges on its own
// (src/sync/mergePlot.ts), so a merge is per item and per field. The orders live in the items: a
// column's and a storyline's `order`, a happening's `cell` (its column and its rank there). Two
// devices adding or moving items each write only their own items, so no item is ever lost to an
// order; equal orders are told apart by id.
import type { Reg } from '../world/types';

export type { Reg } from '../world/types';

/**
 * Text the writer typed (a name, a title, a happening's text), with the stamps of the earlier
 * values it was made from (`past`, oldest first, at most PAST_MAX). Two copies where neither was
 * made from the other were changed on two devices apart: that is how a merge knows to keep both
 * (src/plot/textReg.ts).
 */
export interface TextReg {
  v: string;
  at: string;
  past: string[];
}

/**
 * Whether an item is removed (`gone`), and the time of every register of the item as the device
 * that removed it saw them (`seen`). A register set later than what the remover saw is a change it
 * did not know of: the item comes back (src/plot/model.ts `isRemoved`). An item never removed has
 * `{ gone: false, seen: {} }`.
 */
export interface Removal {
  gone: boolean;
  seen: Record<string, string>;
}

/** The colours a storyline can have: a small fixed set that the screen draws in light and dark. */
export const STORYLINE_COLOURS = ['teal', 'amber', 'red', 'blue', 'violet', 'green', 'pink', 'grey'] as const;
export type StorylineColour = (typeof STORYLINE_COLOURS)[number];

/** A column of the board: a span of the book, named by the writer. */
export interface ColumnRec {
  id: string;
  name: TextReg;
  /** Its place among the columns: lower first, equal ones by id. */
  order: Reg<number>;
  bin: Reg<Removal>;
  extra?: Record<string, unknown>;
}

/** A storyline: a row of the board. */
export interface StorylineRec {
  id: string;
  name: TextReg;
  /** One of STORYLINE_COLOURS, or a later build's colour, which is kept and shown as grey. */
  colour: Reg<string>;
  order: Reg<number>;
  bin: Reg<Removal>;
  extra?: Record<string, unknown>;
}

/** Where a happening is: its column, and its rank among the happenings of its cell (lower first, equal ones by id). */
export interface CellPlace {
  column: string;
  rank: number;
}

/** A happening: a card in one column, on one or more storylines. */
export interface HappeningRec {
  id: string;
  title: TextReg;
  text: TextReg;
  cell: Reg<CellPlace>;
  /** Each storyline it is or was on: true while on it. A storyline it never was on has no key. */
  on: Record<string, Reg<boolean>>;
  /** Its home row: the storyline it is drawn in (the first it was on, until taken off it). */
  home: Reg<string>;
  /** The scene it is linked to, or null. A scene that is in the trash or gone keeps its id here. */
  scene: Reg<string | null>;
  /** The happening it was merged into (Merge with…), or null: notes on it then show on that one. */
  into: Reg<string | null>;
  bin: Reg<Removal>;
  extra?: Record<string, unknown>;
}

export type PlotRecord =
  | { kind: 'column'; value: ColumnRec }
  | { kind: 'storyline'; value: StorylineRec }
  | { kind: 'happening'; value: HappeningRec };

/** The longest happening title (characters); a title is required. */
export const MAX_HAPPENING_TITLE = 200;
/** The longest happening text (characters). */
export const MAX_HAPPENING_TEXT = 2000;
/** The longest column or storyline name (characters). */
export const MAX_PLOT_NAME = 200;
