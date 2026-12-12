// The world's file types (Rule the World, plan D2). A card is two files: its text (CardMeta and a
// body, src/world/cardFile.ts) and its placing (Placing); a board is one (BoardFile). Placing and
// board files are sets of registers, each `{ v, at }`, merged field by field (src/world/registers.ts).

/** A card's state: Idea (the default), Settled or Open question. */
export type CardState = 'idea' | 'settled' | 'question';
/** A card's width on its board: small, medium (the default) or large. */
export type CardWidth = 's' | 'm' | 'l';
/** Where a card or board is: not in the trash, in the trash, or deleted for good. */
export type Bin = 'no' | 'trash' | 'gone';

/** One value and the time it was set (ISO 8601 with a zone); of two, the later wins. */
export interface Reg<T> {
  v: T;
  at: string;
}

/** The front matter of a card's text file; `extra` keeps keys this version does not know. */
export interface CardMeta {
  id: string;
  title: string;
  updated: string;
  extra?: Record<string, unknown>;
}

/** A line from a card to the card whose id keys it; `gone` remembers its removal. */
export interface LineRec {
  label: string;
  gone: boolean;
  at: string;
  extra?: Record<string, unknown>;
}

/** A card's placing file. */
export interface Placing {
  card: string;
  board: Reg<string>;
  place: Reg<{ x: number; y: number }>;
  width: Reg<CardWidth>;
  state: Reg<CardState>;
  bin: Reg<Bin>;
  sideworld: Reg<string | null>;
  lines: Record<string, LineRec>;
  extra?: Record<string, unknown>;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A named rectangle on a board; `gone` remembers its removal. */
export interface AreaRec {
  name: Reg<string>;
  rect: Reg<Rect>;
  gone: Reg<boolean>;
  extra?: Record<string, unknown>;
}

/** A board file. A board has no list of its cards: each card names its board. */
export interface BoardFile {
  board: string;
  name: Reg<string>;
  order: Reg<number>;
  bin: Reg<Bin>;
  areas: Record<string, AreaRec>;
  extra?: Record<string, unknown>;
}
