// The world as the screen sees it (plan: everything on screen is derived from the files by one pure
// function). buildWorld reads the files under world/ and gives boards, cards, lines and the trash;
// it writes nothing and never throws. A world may arrive in parts (Review Focus 1): a card's text
// without its placing, a placing without its text, a card whose board file is not here yet. Nothing
// is invented meanwhile: a card is shown once its text, its placing and its board are all here.
import { boardIdOf, cardIdOf, placingIdOf } from '../project/paths';
import { countWords } from '../project/wordCount';
import { parseCardFile } from './cardFile';
import { readingOrder } from './layout';
import { parseWorldRecord } from './records';
import type { Bin, BoardFile, CardState, CardWidth, Placing, Rect } from './types';

export interface WorldCard {
  id: string;
  title: string;
  body: string;
  words: number;
  /** The board its placing names; null with no placing (or one this version cannot read) or an empty one. */
  boardId: string | null;
  x: number;
  y: number;
  width: CardWidth;
  state: CardState;
  bin: Bin;
  /** When it went in the trash (or was deleted for good), or null when it is not. */
  binAt: string | null;
  sideworld: string | null;
}
export interface WorldArea extends Rect {
  id: string;
  name: string;
}
export interface WorldBoard {
  id: string;
  name: string;
  order: number;
  bin: Bin;
  binAt: string | null;
  areas: WorldArea[];
}
export interface WorldLine {
  from: string;
  to: string;
  label: string;
}
export interface World {
  /** Boards not in the trash, by order then id. */
  boards: WorldBoard[];
  /** Boards in the trash, by order then id. Boards deleted for good are in neither list. */
  trashedBoards: WorldBoard[];
  /** Every card with a text file, by id. */
  cards: Map<string, WorldCard>;
  /** Lines not removed between two live cards, by from then to. */
  lines: WorldLine[];
  /** Cards not in the trash with no placing yet, or whose board file is not here: ids in order. */
  unplaced: string[];
  /** Placing and board files that could not be read. */
  unreadable: number;
  /** Placing and board files a later version wrote (formatVersion above 1). */
  newer: number;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function boardOf(f: BoardFile): WorldBoard {
  const areas: WorldArea[] = Object.entries(f.areas)
    .filter(([, a]) => !a.gone.v)
    .map(([id, a]) => ({ id, name: a.name.v, ...a.rect.v }))
    .sort((a, b) => byId(a.id, b.id));
  return { id: f.board, name: f.name.v, order: f.order.v, bin: f.bin.v, binAt: f.bin.v === 'no' ? null : f.bin.at, areas };
}

/** Whether the card is on the screen: not in the trash, and on a board not in the trash. */
export function isLive(world: World, card: WorldCard): boolean {
  return card.bin === 'no' && card.boardId !== null && world.boards.some((b) => b.id === card.boardId);
}

export function buildWorld(files: readonly { path: string; text: string }[]): World {
  const texts = new Map<string, { title: string; body: string }>();
  const placings = new Map<string, Placing>();
  const boardFiles = new Map<string, BoardFile>();
  /** Ids of cards and boards whose record is here but cannot be read by this version. */
  const unreadPlacings = new Set<string>();
  const unreadBoards = new Set<string>();
  let unreadable = 0;
  let newer = 0;

  for (const { path, text } of files) {
    try {
      const cardId = cardIdOf(path);
      if (cardId !== null) {
        const { meta, body } = parseCardFile(text);
        texts.set(cardId, { title: meta.title, body });
        continue;
      }
      const placingId = placingIdOf(path);
      const boardId = boardIdOf(path);
      if (placingId === null && boardId === null) continue;
      const r = parseWorldRecord(path, text);
      if (r === null || r === 'newer') {
        if (r === null) unreadable++;
        else newer++;
        if (placingId !== null) unreadPlacings.add(placingId);
        if (boardId !== null) unreadBoards.add(boardId);
      } else if (r.kind === 'placing') placings.set(r.value.card, r.value);
      else boardFiles.set(r.value.board, r.value);
    } catch {
      // A file that breaks a reader is one that could not be read; the rest still builds.
      unreadable++;
    }
  }

  const allBoards = [...boardFiles.values()].map(boardOf).sort((a, b) => a.order - b.order || byId(a.id, b.id));
  const boards = allBoards.filter((b) => b.bin === 'no');
  const trashedBoards = allBoards.filter((b) => b.bin === 'trash');
  const liveBoards = new Set(boards.map((b) => b.id));

  const cards = new Map<string, WorldCard>();
  const unplaced: string[] = [];
  for (const id of [...texts.keys()].sort(byId)) {
    const { title, body } = texts.get(id)!;
    const p = placings.get(id);
    const bin = p?.bin.v ?? 'no';
    const card: WorldCard = {
      id,
      title,
      body,
      words: countWords(body),
      boardId: p && p.board.v !== '' ? p.board.v : null,
      x: p?.place.v.x ?? 0,
      y: p?.place.v.y ?? 0,
      width: p?.width.v ?? 'm',
      state: p?.state.v ?? 'idea',
      bin,
      binAt: p && bin !== 'no' ? p.bin.at : null,
      sideworld: p?.sideworld.v ?? null,
    };
    cards.set(id, card);
    // Unplaced: a card the writer would otherwise not see, that a placing made now cannot wrong.
    // Not one whose placing or board is here but unreadable: the real file would lose to nothing.
    if (bin !== 'no' || unreadPlacings.has(id)) continue;
    if (card.boardId === null ? !p || p.board.v === '' : !boardFiles.has(card.boardId) && !unreadBoards.has(card.boardId)) unplaced.push(id);
  }

  const live = (id: string): boolean => {
    const c = cards.get(id);
    return !!c && c.bin === 'no' && c.boardId !== null && liveBoards.has(c.boardId);
  };
  const lines: WorldLine[] = [];
  for (const from of [...placings.keys()].sort(byId)) {
    if (!live(from)) continue;
    const recs = placings.get(from)!.lines;
    for (const to of Object.keys(recs).sort(byId)) {
      const rec = recs[to]!;
      if (rec.gone || to === from || !live(to)) continue;
      lines.push({ from, to, label: rec.label });
    }
  }

  return { boards, trashedBoards, cards, lines, unplaced, unreadable, newer };
}

/** The live cards on a board, in reading order (D8). */
export function cardsOn(world: World, boardId: string): WorldCard[] {
  const on: WorldCard[] = [];
  for (const c of world.cards.values()) if (c.boardId === boardId && isLive(world, c)) on.push(c);
  return readingOrder(on);
}

/** The lines leaving and reaching a card, each with the card at its other end and its label, in the order of `lines`. */
export function connectionsOf(world: World, cardId: string): { out: { card: WorldCard; label: string }[]; in: { card: WorldCard; label: string }[] } {
  const out: { card: WorldCard; label: string }[] = [];
  const into: { card: WorldCard; label: string }[] = [];
  for (const l of world.lines) {
    if (l.from === cardId) out.push({ card: world.cards.get(l.to)!, label: l.label });
    if (l.to === cardId) into.push({ card: world.cards.get(l.from)!, label: l.label });
  }
  return { out, in: into };
}
