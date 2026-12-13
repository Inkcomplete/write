// What the parts of Rule the World's screen share (Tasks 5 and 6): the status line (with Undo),
// showing a card in the side panel, focus after a change, the view's undo stack, and the actions the
// Board, the side panel and the Outline all offer. Every change runs through useWorld.act: one store
// change, the world read again, a sync asked for; each one the writer can take back is a step on
// the undo stack (worldUndo.ts).
import { createContext } from 'react';
import { useWorld } from './useWorld';
import { cardsSaid, STATE_LABELS } from './worldWords';
import { createUndoStack, type UndoResult, type UndoStack } from './worldUndo';
import { newId } from '../project/ids';
import { CARD_W, areaOf, freeSpot } from '../world/layout';
import type { World, WorldArea, WorldBoard } from '../world/model';
import type { CardState, Rect } from '../world/types';
import type { ProjectStore } from '../store/projectStore';

export interface WorldUi {
  /** Says what happened on the status line; `undo` puts an Undo button beside it. */
  say(text: string, undo?: () => Promise<UndoResult>): void;
  /** Opens a card in the side panel (its board opened too); `fresh`: a new card, its title selected. */
  showCard(id: string, fresh?: boolean): void;
  /** Once the screen has drawn what changed, focuses the first of `selectors` that is there (never <body>). */
  focus(selectors: string[]): void;
  /** The view's undo stack. */
  undo: UndoStack;
}

export const WorldUiContext = createContext<WorldUi>({ say() {}, showCard() {}, focus() {}, undo: createUndoStack(0) });

/** The Outline's fold button of a board. */
export const foldOf = (boardId: string): string => `[data-world-fold="${boardId}"]`;

export const UNTITLED_AREA = 'Untitled area';

const act = useWorld.getState;
type Change<T> = (store: ProjectStore, projectId: string) => Promise<T>;

/**
 * Runs `change`; when it is done (not null), pushes a step that runs `back` to undo it and `change`
 * again to redo it. Resolves what `change` resolved, or null when it failed.
 */
export function withUndo<T>(ui: WorldUi, change: Change<T>, back: Change<unknown>): Promise<T | null> {
  // A Ctrl+Z pressed before the change is written waits for its step, and undoes that one.
  const pending = act()
    .act(change)
    .then((done) => {
      if (done !== null) {
        ui.undo.push({
          undo: async () => applied(await act().act(back)),
          redo: async () => applied(await act().act(change)),
        });
      }
      return done;
    });
  ui.undo.after(pending);
  return pending;
}

/** A step's half could be applied: it did not fail (null) or say it could not (false). */
const applied = (r: unknown): boolean => r !== null && r !== false;

/** The Undo beside a sentence on the status line: the step that sentence is about (the latest now), and only that one. */
const undoLatest = (ui: WorldUi) => {
  const step = ui.undo.latest();
  return async (): Promise<UndoResult> => (step ? ui.undo.undo(step) : false);
};

/** `3 cards` or `1 card`. */
export const cardsCount = (n: number): string => (n === 1 ? '1 card' : `${n.toLocaleString('en-US')} cards`);

/** Moves cards to the trash, saying so with an Undo that brings them back where they were. */
export async function trashCards(world: World, ids: string[], ui: WorldUi): Promise<boolean> {
  const said = ids.length === 1 ? `Moved ${cardsSaid(world, ids)} to the trash.` : `Moved ${cardsCount(ids.length)} to the trash.`;
  const done = await withUndo(
    ui,
    (s, p) => s.trashCards(p, ids).then(() => true),
    async (s, p) => {
      // Each card on its own: one that cannot come back (restored meanwhile) does not keep the rest away.
      let all = true;
      for (const id of ids) {
        try {
          await s.restoreCard(p, id);
        } catch {
          all = false;
        }
      }
      return all;
    },
  );
  if (!done) return false;
  ui.say(said, undoLatest(ui));
  return true;
}

/** Where cards are now: their board and place, for a step that puts them back. */
const placesOf = (world: World, ids: string[]) =>
  ids.flatMap((id) => {
    const c = world.cards.get(id);
    return c ? [{ id, x: c.x, y: c.y, ...(c.boardId ? { boardId: c.boardId } : {}) }] : [];
  });

/** Puts cards on another board, in free space; their lines are kept. */
export async function moveCardsToBoard(world: World, ids: string[], boardId: string, ui: WorldUi): Promise<void> {
  const name = world.boards.find((b) => b.id === boardId)?.name ?? '';
  const before = placesOf(world, ids);
  const done = await withUndo(
    ui,
    async (s, p) => {
      let all = true;
      for (const id of ids) all = (await s.moveCardToBoard(p, id, boardId)) && all;
      return all;
    },
    (s, p) => s.placeCards(p, before),
  );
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
    const after = moving.map((c, i) => ({ id: c.id, ...(area ? placeIn(area, CARD_W[c.width], i) : { x: spot.x + i * 300, y: spot.y }) }));
    const before = moving.map((c) => ({ id: c.id, x: c.x, y: c.y }));
    await withUndo(ui, (s, p) => s.placeCards(p, after), (s, p) => s.placeCards(p, before));
  }
  ui.say(`Moved ${cardsSaid(world, ids)} ${area ? `to the area “${area.name || UNTITLED_AREA}”` : ids.length === 1 ? 'out of its area' : 'out of their areas'}.`);
}

/** Changes the state of cards (their placing files only). */
export async function setCardsState(world: World, ids: string[], state: CardState, ui: WorldUi): Promise<boolean> {
  const before = ids.flatMap((id) => {
    const c = world.cards.get(id);
    return c ? [{ id, state: c.state }] : [];
  });
  const done = await withUndo(ui, (s, p) => s.placeCards(p, ids.map((id) => ({ id, state }))), (s, p) => s.placeCards(p, before));
  if (done !== null) ui.say(`Marked ${cardsSaid(world, ids)} as ${STATE_LABELS[state]}.`);
  return done !== null;
}

/** Adds `Untitled card` to a board at a place; undoing it moves it to the trash, redoing brings it back. Resolves its id. */
export function addCard(ui: WorldUi, boardId: string, at: { x: number; y: number }): Promise<string | null> {
  const pending = act()
    .act((s, p) => s.createCard(p, { boardId, title: 'Untitled card', x: Math.round(at.x), y: Math.round(at.y) }))
    .then((id) => {
      if (!id) return null;
      ui.undo.push({
        undo: async () => void (await act().act((s, p) => s.trashCards(p, [id]))),
        redo: async () => void (await act().act((s, p) => s.restoreCard(p, id))),
      });
      return id;
    });
  ui.undo.after(pending);
  return pending;
}

/** Adds `Untitled area` to a board; resolves its id. */
export async function addArea(ui: WorldUi, board: WorldBoard, rect: Rect): Promise<string | null> {
  const id = newId();
  const done = await withUndo(
    ui,
    (s, p) => s.setArea(p, board.id, id, { name: UNTITLED_AREA, rect, gone: false }),
    (s, p) => s.setArea(p, board.id, id, { gone: true }),
  );
  if (!done) return null;
  ui.say(`Added the area “${UNTITLED_AREA}” to “${board.name}”.`);
  return id;
}

/** Deletes an area; its cards stay where they are. */
export async function deleteArea(ui: WorldUi, board: WorldBoard, area: WorldArea): Promise<boolean> {
  const done = await withUndo(
    ui,
    (s, p) => s.setArea(p, board.id, area.id, { gone: true }),
    (s, p) => s.setArea(p, board.id, area.id, { gone: false }),
  );
  if (done) ui.say(`Deleted the area “${area.name || UNTITLED_AREA}”. Its cards stay where they are.`, undoLatest(ui));
  return !!done;
}
