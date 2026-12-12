// What the parts of Rule the World's screen share (Task 5): the status line (with Undo), showing a
// card in the side panel, and the actions the side panel and the Outline's selection bar both offer.
// Every change runs through useWorld.act: one store change, the world read again, a sync asked for.
import { createContext } from 'react';
import { useWorld } from './useWorld';
import { cardName, cardsSaid, STATE_LABELS } from './WorldDialogs';
import { CARD_W, areaOf, freeSpot } from '../world/layout';
import type { World, WorldArea } from '../world/model';
import type { CardState } from '../world/types';

export interface WorldUi {
  /** Says what happened on the status line; `undo` puts an Undo button beside it. */
  say(text: string, undo?: () => Promise<void>): void;
  /** Opens a card in the side panel (its board opened too). */
  showCard(id: string): void;
  /** Once the screen has drawn what changed, focuses the first of `selectors` that is there (never <body>). */
  focus(selectors: string[]): void;
}

export const WorldUiContext = createContext<WorldUi>({ say() {}, showCard() {}, focus() {} });

/** The Outline's fold button of a board. */
export const foldOf = (boardId: string): string => `[data-world-fold="${boardId}"]`;

const act = useWorld.getState;

/** `3 cards` or `1 card`. */
export const cardsCount = (n: number): string => (n === 1 ? '1 card' : `${n.toLocaleString('en-US')} cards`);

/** Moves cards to the trash, saying so with an Undo that brings them back where they were. */
export async function trashCards(world: World, ids: string[], ui: WorldUi): Promise<void> {
  const said = ids.length === 1 ? `Moved ${cardsSaid(world, ids)} to the trash.` : `Moved ${cardsCount(ids.length)} to the trash.`;
  const done = await act().act((s, p) => s.trashCards(p, ids).then(() => true));
  if (!done) return;
  ui.say(said, async () => {
    await act().act(async (s, p) => {
      for (const id of ids) await s.restoreCard(p, id);
    });
  });
}

/** Puts cards on another board, in free space; their lines are kept. */
export async function moveCardsToBoard(world: World, ids: string[], boardId: string, ui: WorldUi): Promise<void> {
  const name = world.boards.find((b) => b.id === boardId)?.name ?? '';
  const done = await act().act(async (s, p) => {
    let all = true;
    for (const id of ids) all = (await s.moveCardToBoard(p, id, boardId)) && all;
    return all;
  });
  if (done) ui.say(`Moved ${cardsSaid(world, ids)} to the board “${name}”.`);
}

/** D6: a place for the i-th of several cards whose middle is inside `area`. */
function placeIn(area: WorldArea, width: number, i: number): { x: number; y: number } {
  const mx = area.x + Math.min(area.w - 1, width / 2 + 20 + 24 * i);
  const my = area.y + Math.min(area.h - 1, 80 + 24 * i);
  return { x: Math.round(mx - width / 2), y: Math.round(my - 60) };
}

/** Moves cards of one board into one of its areas (`''`: out of every area, into free space). */
export async function moveCardsToArea(world: World, ids: string[], boardId: string, areaId: string, ui: WorldUi): Promise<void> {
  const board = world.boards.find((b) => b.id === boardId);
  if (!board) return;
  const area = board.areas.find((a) => a.id === areaId) ?? null;
  const cards = ids.map((id) => world.cards.get(id)).filter((c) => !!c);
  const moving = cards.filter((c) => (areaOf(board, c)?.id ?? '') !== areaId);
  if (moving.length) {
    const spot = freeSpot(world, boardId);
    await act().act((s, p) =>
      s.placeCards(
        p,
        moving.map((c, i) => ({ id: c.id, ...(area ? placeIn(area, CARD_W[c.width], i) : { x: spot.x + i * 300, y: spot.y }) })),
      ),
    );
  }
  ui.say(`Moved ${cardsSaid(world, ids)} ${area ? `to the area “${area.name || 'Untitled area'}”` : ids.length === 1 ? 'out of its area' : 'out of their areas'}.`);
}

/** Changes the state of cards (their placing files only). */
export async function setCardsState(world: World, ids: string[], state: CardState, ui: WorldUi): Promise<void> {
  const done = await act().act((s, p) => s.placeCards(p, ids.map((id) => ({ id, state }))));
  if (done !== null) ui.say(`Marked ${cardsSaid(world, ids)} as ${STATE_LABELS[state]}.`);
}

export { cardName };
