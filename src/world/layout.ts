// Where things go on a board (plan D5, D6, D8). Pure: sizes, the middle of a card, the area it
// belongs to, reading order, free space and the grid that several arrivals are laid in.
import type { World, WorldArea, WorldBoard, WorldCard } from './model';
import type { CardWidth } from './types';

/** A card's width on the board, in pixels, by its size. */
export const CARD_W: Readonly<Record<CardWidth, number>> = { s: 180, m: 260, l: 380 };
/** A card on the board is at most this tall; the rest is shown when it is opened. */
export const CARD_MAX_H = 240;
/** Several cards arriving together: this many columns, this far apart across and down. */
export const GRID = { columns: 4, dx: 300, dy: 280 } as const;
/** New arrivals go this far to the right of everything on the board; an empty board starts here across and down. */
export const FREE_GAP = 80;

/** D6: the point that says which area a card belongs to: half its width across, 60 down (the same on every device, whatever its height). */
export function cardMiddle(c: { x: number; y: number; width: CardWidth }): { x: number; y: number } {
  return { x: c.x + CARD_W[c.width] / 2, y: c.y + 60 };
}

/** D6: the smallest of the board's areas holding the card's middle (then the first by id), or null. */
export function areaOf(board: WorldBoard, card: WorldCard): WorldArea | null {
  const m = cardMiddle(card);
  let best: WorldArea | null = null;
  for (const a of board.areas) {
    if (m.x < a.x || m.x >= a.x + a.w || m.y < a.y || m.y >= a.y + a.h) continue;
    if (!best || a.w * a.h < best.w * best.h || (a.w * a.h === best.w * best.h && a.id < best.id)) best = a;
  }
  return best;
}

/** D8: rows of 60 pixels (Math.round(y / 60)), then left to right, then by id. A new list; the one given is not changed. */
export function readingOrder<T extends { id: string; x: number; y: number }>(cards: T[]): T[] {
  return [...cards].sort((a, b) => Math.round(a.y / 60) - Math.round(b.y / 60) || a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * D5: where a new arrival goes on a board: FREE_GAP to the right of the right edge of everything on
 * it (its cards not in the trash and its areas), level with the top of everything; (80, 80) on an
 * empty board. The board may be in the trash (its cards are counted all the same) or unknown (empty).
 */
export function freeSpot(world: World, boardId: string): { x: number; y: number } {
  const board = world.boards.find((b) => b.id === boardId) ?? world.trashedBoards.find((b) => b.id === boardId);
  const boxes: { x: number; y: number; right: number }[] = [];
  for (const c of world.cards.values()) if (c.boardId === boardId && c.bin === 'no') boxes.push({ x: c.x, y: c.y, right: c.x + CARD_W[c.width] });
  for (const a of board?.areas ?? []) boxes.push({ x: a.x, y: a.y, right: a.x + a.w });
  if (!boxes.length) return { x: FREE_GAP, y: FREE_GAP };
  return { x: Math.max(...boxes.map((b) => b.right)) + FREE_GAP, y: Math.min(...boxes.map((b) => b.y)) };
}

/** D5: `count` places from `origin`, in GRID.columns columns, GRID.dx across and GRID.dy down. */
export function gridFrom(origin: { x: number; y: number }, count: number): { x: number; y: number }[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => ({
    x: origin.x + (i % GRID.columns) * GRID.dx,
    y: origin.y + Math.floor(i / GRID.columns) * GRID.dy,
  }));
}
