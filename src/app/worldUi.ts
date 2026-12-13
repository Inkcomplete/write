// What the parts of Rule the World's screen share (Tasks 5 and 6): the status line (with Undo),
// showing a card in the side panel, focus after a change, the view's undo stack, and the actions the
// Board, the side panel and the Outline all offer. Every change runs through useWorld.act: one store
// change, the world read again, a sync asked for; each one the writer can take back is a step on
// the undo stack (worldUndo.ts).
import { createContext } from 'react';
import { useWorld } from './useWorld';
import { pendingCardSaveFor } from './autosave';
import { cardName, cardsSaid, STATE_LABELS } from './worldWords';
import { createUndoStack, type UndoResult, type UndoStack } from './worldUndo';
import { newId } from '../project/ids';
import { CARD_W, GRID, areaOf, cardMiddle, freeSpot } from '../world/layout';
import { buildWorld, cardsOn, type World, type WorldArea, type WorldBoard } from '../world/model';
import { orderWrites } from '../world/boardOrder';
import type { CardState, CardWidth, Rect } from '../world/types';
import type { MergeUndo, ProjectStore } from '../store/projectStore';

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
 * Runs `change`; when it is done (not null), pushes a step that runs `back` to undo it and `again`
 * (by default `change`) to redo it. Resolves what `change` resolved, or null when it failed. A half
 * that resolves null or false could not be applied; 'partly', only some of it.
 */
export function withUndo<T>(ui: WorldUi, change: Change<T>, back: Change<unknown>, again: Change<unknown> = change): Promise<T | null> {
  // A Ctrl+Z pressed before the change is written waits for its step, and undoes that one.
  const pending = act()
    .act(change)
    .then((done) => {
      if (done !== null) {
        ui.undo.push({
          undo: async () => applied(await act().act(back)),
          redo: async () => applied(await act().act(again)),
        });
      }
      return done;
    });
  ui.undo.after(pending);
  return pending;
}

/** A step's half could be applied: not when it failed (null) or said it could not (false); 'partly' as said. */
const applied = (r: unknown): boolean | 'partly' => (r === 'partly' ? 'partly' : r !== null && r !== false);

/**
 * What placeCardsChecked did, as a half of a step: every card as expected (true), none (false), or
 * some ('partly'). A card not as expected (moved or changed since, here or on another device) is
 * left as it is.
 */
export const checked = (r: { skipped: number }, n: number): boolean | 'partly' => (r.skipped === 0 ? true : r.skipped >= n ? false : 'partly');

/** A forward change by placeCardsChecked: nothing done (null) when every card was left as it is. */
export const doneIfAny = (r: { skipped: number }, n: number): true | null => (n > 0 && r.skipped >= n ? null : true);

/** The Undo beside a sentence on the status line: the step that sentence is about (the latest now), and only that one. */
const undoLatest = (ui: WorldUi) => {
  const step = ui.undo.latest();
  return async (): Promise<UndoResult> => (step ? ui.undo.undo(step) : false);
};

/** Said when a change to a board did nothing: what it was for changed meanwhile (a sync pass, another device). */
export const BOARD_CHANGED = 'That could not be done: the board has changed.';

/** `3 cards` or `1 card`. */
export const cardsCount = (n: number): string => (n === 1 ? '1 card' : `${n.toLocaleString('en-US')} cards`);

/** A card as a redo of Move to trash expects it: its words (typed and waiting to be saved count), board, place, width and state. */
type CardAsLeft = { title: string; body: string; boardId: string | null; x: number; y: number; width: CardWidth; state: CardState };

/** Each of `ids` that is live (not in the trash) as it is stored now. */
async function cardsAsLeft(s: ProjectStore, p: string, ids: string[]): Promise<Map<string, CardAsLeft>> {
  const world = buildWorld(await s.worldFiles(p));
  const out = new Map<string, CardAsLeft>();
  for (const id of ids) {
    const c = world.cards.get(id);
    if (!c || c.bin !== 'no') continue;
    const typed = pendingCardSaveFor(p, id);
    out.set(id, { title: typed?.meta.title ?? c.title, body: typed?.body ?? c.body, boardId: c.boardId, x: c.x, y: c.y, width: c.width, state: c.state });
  }
  return out;
}

const sameCard = (a: CardAsLeft, b: CardAsLeft) =>
  a.title === b.title && a.body === b.body && a.boardId === b.boardId && a.x === b.x && a.y === b.y && a.width === b.width && a.state === b.state;

/**
 * Moves cards to the trash, saying so with an Undo that brings them back where they were (each on
 * its own: 'partly' when only some could come back). Redoing trashes again only a card still as the
 * undo left it, never one edited or moved since.
 */
export async function trashCards(world: World, ids: string[], ui: WorldUi): Promise<boolean> {
  const said = ids.length === 1 ? `Moved ${cardsSaid(world, ids)} to the trash.` : `Moved ${cardsCount(ids.length)} to the trash.`;
  // The cards the latest change (or redo) trashed, and how the latest undo left the ones it brought back.
  let trashed = ids;
  let left = new Map<string, CardAsLeft>();
  const done = await withUndo(
    ui,
    (s, p) => s.trashCards(p, ids).then(() => true),
    async (s, p) => {
      // Each card on its own: one that cannot come back (restored meanwhile) does not keep the rest away.
      const back: string[] = [];
      for (const id of trashed) {
        try {
          await s.restoreCard(p, id);
          back.push(id);
        } catch {
          // left where it is
        }
      }
      left = await cardsAsLeft(s, p, back);
      return back.length === trashed.length ? true : back.length > 0 ? 'partly' : false;
    },
    async (s, p) => {
      const now = await cardsAsLeft(s, p, [...left.keys()]);
      const still = [...left].filter(([id, was]) => {
        const is = now.get(id);
        return !!is && sameCard(is, was);
      });
      if (still.length === 0) return false;
      trashed = still.map(([id]) => id);
      await s.trashCards(p, trashed);
      return still.length === left.size ? true : 'partly';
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
  // Where the latest move (or redo) put each card: its undo applies only to a card still there.
  let after = new Map<string, { x: number; y: number }>();
  const move = async (s: ProjectStore, p: string, guarded: boolean) => {
    after = new Map();
    let moved = 0;
    for (const b of before) {
      // A redo moves only a card still where the undo put it (a card that had no board stays on this one).
      const was = guarded ? { boardId: b.boardId ?? boardId, x: b.x, y: b.y } : undefined;
      const spot = await s.moveCardToBoard(p, b.id, boardId, was);
      if (spot) {
        after.set(b.id, spot);
        moved++;
      }
    }
    return moved;
  };
  const done = await withUndo(
    ui,
    async (s, p) => (await move(s, p, false)) === before.length,
    async (s, p) => {
      // Never onto a board that is in the trash or gone now: such a card stays where it is.
      const live = new Set(buildWorld(await s.worldFiles(p)).boards.map((b) => b.id));
      const back = before.filter((b) => after.has(b.id) && (b.boardId === undefined || live.has(b.boardId)));
      const r = await s.placeCardsChecked(p, back.map((b) => ({ ...b, was: { boardId, ...after.get(b.id)! } })));
      return checked({ skipped: r.skipped + before.length - back.length }, before.length);
    },
    async (s, p) => checked({ skipped: before.length - (await move(s, p, true)) }, before.length),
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
    const n = moving.length;
    const done = await withUndo(
      ui,
      async (s, p) => doneIfAny(await s.placeCardsChecked(p, after.map((a) => ({ ...a, onBoard: boardId }))), n),
      async (s, p) => checked(await s.placeCardsChecked(p, before.map((b, i) => ({ ...b, onBoard: boardId, was: { x: after[i]!.x, y: after[i]!.y } }))), n),
      async (s, p) => checked(await s.placeCardsChecked(p, after.map((a, i) => ({ ...a, onBoard: boardId, was: { x: before[i]!.x, y: before[i]!.y } }))), n),
    );
    if (!done) {
      ui.say(BOARD_CHANGED);
      return;
    }
  }
  ui.say(`Moved ${cardsSaid(world, ids)} ${area ? `to the area “${area.name || UNTITLED_AREA}”` : ids.length === 1 ? 'out of its area' : 'out of their areas'}.`);
}

/**
 * One undo step that gives cards `state`: undoing puts back each card's own state, and redoing sets
 * it again, each only on a card whose state is still what the step left (never over a newer change).
 * `onBoard`: only cards still live on that board.
 */
function stateStep(ui: WorldUi, before: { id: string; state: CardState }[], state: CardState, onBoard?: string): Promise<string[] | null> {
  const on = onBoard === undefined ? {} : { onBoard };
  const n = before.length;
  // The cards it marked: its undo and redo are about those alone, not one it left as it was.
  let marked = before;
  // Resolves the cards it marked (null: none of them, or there were none to mark).
  return withUndo(
    ui,
    async (s, p) => {
      const r = await s.placeCardsChecked(p, before.map((b) => ({ id: b.id, state, ...on })));
      const left = new Set(r.skippedIds);
      marked = before.filter((b) => !left.has(b.id));
      return n > 0 && doneIfAny(r, n) ? marked.map((b) => b.id) : null;
    },
    async (s, p) => checked(await s.placeCardsChecked(p, marked.map((b) => ({ id: b.id, state: b.state, ...on, was: { state } }))), marked.length),
    async (s, p) => checked(await s.placeCardsChecked(p, marked.map((b) => ({ id: b.id, state, ...on, was: { state: b.state } }))), marked.length),
  );
}

/** Changes the state of cards (their placing files only). */
export async function setCardsState(world: World, ids: string[], state: CardState, ui: WorldUi): Promise<boolean> {
  const before = ids.flatMap((id) => {
    const c = world.cards.get(id);
    return c ? [{ id, state: c.state }] : [];
  });
  const marked = await stateStep(ui, before, state);
  if (!marked?.length) return false;
  ui.say(`Marked ${cardsSaid(world, marked)} as ${STATE_LABELS[state]}.`);
  return true;
}

// ---- Whole boards (Task 8): each is one undo step --------------------------------------------

/**
 * Moves a board to place `to` (0 is the first) in the list of boards: the column of miniatures and
 * the tabs, by dragging or by Move up and Move down. Writes only the moved board's order where there
 * is room between its new neighbours, else numbers them all again (orderWrites), in one transaction
 * (store.changeBoardOrders), so it syncs and merges as registers. Nothing is written if a board's
 * order is no longer the one shown (a sync meanwhile). One undo step: undo puts back each order it
 * changed, and redo writes them again, each only while that board's order is still as the move (or
 * the undo) left it; a newer change, here or from another device, is never written over.
 */
export async function moveBoard(ui: WorldUi, world: World, boardId: string, to: number): Promise<boolean> {
  const board = world.boards.find((b) => b.id === boardId);
  if (!board) return false;
  const writes = orderWrites(world.boards, boardId, to);
  if (writes.length === 0) return false;
  const was = new Map(world.boards.map((b) => [b.id, b.order]));
  const forward = writes.map((w) => ({ boardId: w.id, order: w.order, was: was.get(w.id)! }));
  const back = writes.map((w) => ({ boardId: w.id, order: was.get(w.id)!, was: w.order }));
  let changed = false;
  const done = await withUndo(
    ui,
    async (s, p) => {
      const r = await s.changeBoardOrders(p, forward, { allOrNothing: true });
      changed = r.skipped > 0;
      return changed ? null : true;
    },
    async (s, p) => checked(await s.changeBoardOrders(p, back), back.length),
    async (s, p) => checked(await s.changeBoardOrders(p, forward), forward.length),
  );
  if (!done) {
    ui.say(changed ? BOARD_CHANGED : `The board “${board.name}” could not be moved.`);
    return false;
  }
  ui.say(`Moved the board “${board.name}” to place ${to + 1} of ${world.boards.length}.`, undoLatest(ui));
  return true;
}

/**
 * Merges a board into another (store.mergeBoards): its cards move together into a new area named
 * after it, its lines kept, and the board is removed. Undoing it brings the board back with every
 * card still where the merge put it (store.undoMerge); redoing merges again, only while the board's
 * cards are those the undo left there, where it left them. Resolves whether it merged.
 */
export async function mergeBoard(ui: WorldUi, world: World, fromId: string, intoId: string): Promise<boolean> {
  const name = (id: string) => world.boards.find((b) => b.id === id)?.name ?? '';
  // The latest merge's own record: a redo makes a new area, and its undo takes that one away.
  let last: MergeUndo | null = null;
  // The board's cards (id and place) as the latest undo left them: a redo merges only those, never a card added or moved since.
  let left = '';
  const cardsOf = async (s: ProjectStore, p: string) =>
    JSON.stringify(
      [...buildWorld(await s.worldFiles(p)).cards.values()]
        .filter((c) => c.boardId === fromId && c.bin === 'no')
        .map((c) => [c.id, c.x, c.y])
        .sort(),
    );
  const merge = async (s: ProjectStore, p: string) => {
    last = await s.mergeBoards(p, fromId, intoId);
    return last;
  };
  const done = await withUndo(
    ui,
    merge,
    async (s, p) => {
      if (!last) return false;
      // Every card back (true), or some or none of them ('partly': the board always comes back).
      const { left: stayed } = await s.undoMerge(p, last);
      left = await cardsOf(s, p);
      return stayed === 0 ? true : 'partly';
    },
    async (s, p) => ((await cardsOf(s, p)) === left ? merge(s, p) : false),
  );
  if (!done) {
    ui.say(BOARD_CHANGED);
    return false;
  }
  ui.say(`Merged “${name(fromId)}” into “${name(intoId)}”.`, undoLatest(ui));
  return true;
}

/** Marks every live card of a board with one state, saying how many, with an Undo that puts each card's own state back. */
export async function markAllCards(ui: WorldUi, world: World, boardId: string, state: CardState): Promise<boolean> {
  const cards = cardsOn(world, boardId);
  if (cards.length === 0) return false; // nothing to mark, and nothing to say
  const done = await stateStep(
    ui,
    cards.map((c) => ({ id: c.id, state: c.state })),
    state,
    boardId,
  );
  if (done === null) {
    ui.say(BOARD_CHANGED);
    return false;
  }
  ui.say(`Marked ${cardsCount(done.length)} as ${STATE_LABELS[state]}.`, undoLatest(ui));
  return true;
}

/** Adds `Untitled card` to a board at a place; undoing it moves it to the trash, redoing brings it back. Resolves its id. */
export function addCard(ui: WorldUi, boardId: string, at: { x: number; y: number }): Promise<string | null> {
  const pending = act()
    .act((s, p) => s.createCard(p, { boardId, title: 'Untitled card', x: Math.round(at.x), y: Math.round(at.y) }))
    .then((id) => {
      if (!id) return null;
      ui.undo.push({
        // Only the card as the step made it: once its title or text changed (here or on another
        // device, or typed and waiting to be saved), undoing would trash the writer's words, so it is refused.
        undo: async () =>
          applied(
            await act().act(async (s, p) => {
              // What is typed and not yet saved counts as written.
              const { meta, body } = pendingCardSaveFor(p, id) ?? (await s.readCard(p, id));
              if (meta.title !== 'Untitled card' || body !== '') return false;
              await s.trashCards(p, [id]);
              return true;
            }),
          ),
        // A card deleted for good meanwhile cannot come back: restoreCard rejects, and the redo says so.
        redo: async () => applied(await act().act((s, p) => s.restoreCard(p, id))),
      });
      return id;
    });
  ui.undo.after(pending);
  return pending;
}

/**
 * Adds `Untitled area` to a board; resolves its id. Undoing removes it and redoing brings it back,
 * each only while the area is as the step drew it (never over a rename, a move or a resize since),
 * and the redo writes nothing but bringing it back.
 */
export async function addArea(ui: WorldUi, board: WorldBoard, rect: Rect): Promise<string | null> {
  const id = newId();
  const drawn = { name: UNTITLED_AREA, rect };
  const done = await withUndo(
    ui,
    (s, p) => s.setArea(p, board.id, id, { ...drawn, gone: false }),
    (s, p) => s.setArea(p, board.id, id, { gone: true, wasArea: { ...drawn, gone: false } }),
    (s, p) => s.setArea(p, board.id, id, { gone: false, wasArea: { ...drawn, gone: true } }),
  );
  if (!done) return null;
  ui.say(`Added the area “${UNTITLED_AREA}” to “${board.name}”.`);
  return id;
}

/**
 * Deletes an area; its cards stay where they are. Undoing brings it back and redoing deletes it
 * again, each only while the area is as the step left it (its name, place and size).
 */
export async function deleteArea(ui: WorldUi, board: WorldBoard, area: WorldArea): Promise<boolean> {
  const was = { name: area.name, rect: { x: area.x, y: area.y, w: area.w, h: area.h } };
  const done = await withUndo(
    ui,
    (s, p) => s.setArea(p, board.id, area.id, { gone: true }),
    (s, p) => s.setArea(p, board.id, area.id, { gone: false, wasArea: { ...was, gone: true } }),
    (s, p) => s.setArea(p, board.id, area.id, { gone: true, wasArea: { ...was, gone: false } }),
  );
  if (done) ui.say(`Deleted the area “${area.name || UNTITLED_AREA}”. Its cards stay where they are.`, undoLatest(ui));
  return !!done;
}

// ---- Lines (Task 7): each change is an undo step ------------------------------------------------

/** A line half was applied: the line is as asked now ('set' or 'same'), not refused or found otherwise. */
const lineSet = (r: 'set' | 'same' | 'no-card' | 'other') => r === 'set' || r === 'same';

/** The two ends' names, quoted: `“Devourers”`. */
const quoted = (world: World, id: string) => `“${cardName(world.cards.get(id) ?? { title: '' })}”`;

/**
 * Draws the line from `from` to `to` with `label`, or relabels the one there (saying nothing was
 * added). Undoing a new line removes it; undoing a relabel puts the old label back. Resolves
 * whether a line is there now.
 */
export async function linkCards(ui: WorldUi, world: World, from: string, to: string, label = ''): Promise<boolean> {
  const existing = world.lines.find((l) => l.from === from && l.to === to);
  const clean = label.trim();
  const [me, other] = [quoted(world, from), quoted(world, to)];
  if (existing && existing.label === clean) {
    ui.say(`${me} was already linked to ${other}, so nothing was added.`);
    return true;
  }
  const was = existing ? existing.label : null;
  const done = await withUndo(
    ui,
    async (s, p) => (lineSet(await s.setLine(p, from, to, { label })) ? true : null),
    async (s, p) => lineSet(await (existing ? s.setLine(p, from, to, { label: existing.label, was: clean }) : s.setLine(p, from, to, { gone: true, was: clean }))),
    async (s, p) => lineSet(await s.setLine(p, from, to, { label, was })),
  );
  if (!done) return false;
  if (!existing) ui.say(`Linked ${me} to ${other}.`);
  else ui.say(`${me} was already linked to ${other}, so nothing was added. ${clean ? `The label is now “${clean}”.` : 'The line has no label now.'}`);
  return true;
}

/** Gives the line a new label (nothing when it is the same); undone like any change. */
export async function relabelLine(ui: WorldUi, world: World, from: string, to: string, label: string): Promise<void> {
  const line = world.lines.find((l) => l.from === from && l.to === to);
  if (!line || line.label === label.trim()) return;
  await withUndo(
    ui,
    async (s, p) => (lineSet(await s.setLine(p, from, to, { label })) ? true : null),
    async (s, p) => lineSet(await s.setLine(p, from, to, { label: line.label, was: label })),
    async (s, p) => lineSet(await s.setLine(p, from, to, { label, was: line.label })),
  );
}

/** Removes the line, saying so; undoing it draws it again with its label. */
export async function removeLine(ui: WorldUi, world: World, from: string, to: string): Promise<boolean> {
  const line = world.lines.find((l) => l.from === from && l.to === to);
  const label = line?.label ?? '';
  const done = await withUndo(
    ui,
    async (s, p) => ((await s.setLine(p, from, to, { gone: true })) === 'set' ? true : null),
    async (s, p) => lineSet(await s.setLine(p, from, to, { label, was: null })),
    async (s, p) => lineSet(await s.setLine(p, from, to, { gone: true, was: label })),
  );
  if (done) ui.say(`Removed the line from ${quoted(world, from)} to ${quoted(world, to)}.`);
  return !!done;
}

/** Turns the line round, label and all, saying which way it runs now, or that a line the other way is already there. */
export async function flipLine(ui: WorldUi, world: World, from: string, to: string): Promise<'flipped' | 'taken' | 'no-line' | 'other' | null> {
  const seen: { result: 'flipped' | 'taken' | 'no-line' | 'other' | null } = { result: null };
  const label = world.lines.find((l) => l.from === from && l.to === to)?.label ?? '';
  await withUndo(
    ui,
    async (s, p) => {
      seen.result = await s.flipLine(p, from, to);
      return seen.result === 'flipped' ? true : null;
    },
    async (s, p) => (await s.flipLine(p, to, from, label)) === 'flipped',
    async (s, p) => (await s.flipLine(p, from, to, label)) === 'flipped',
  );
  if (seen.result === 'taken') ui.say(`There is already a line from ${quoted(world, to)} to ${quoted(world, from)}.`);
  else if (seen.result === 'flipped') ui.say(`The line now runs from ${quoted(world, to)} to ${quoted(world, from)}.`);
  return seen.result;
}

// ---- Keep as a card (Task 10): one undo step ---------------------------------------------------

/** The label of the line from a kept answer to the card it is about. */
export const KEPT_LABEL = 'about';

/**
 * Where a kept answer goes: 60 px to the right of the card it is about, level with it, moved down
 * GRID.dy at a time while another live card's middle is within 140 px of its own.
 */
function keptSpot(world: World, about: { id: string; boardId: string | null; x: number; y: number; width: CardWidth }): { x: number; y: number } {
  const x = about.x + CARD_W[about.width] + 60;
  let y = about.y;
  const others = about.boardId ? cardsOn(world, about.boardId).map(cardMiddle) : [];
  const near = (spot: { x: number; y: number }) => others.some((m) => Math.hypot(m.x - spot.x, m.y - spot.y) <= 140);
  for (let i = 0; i <= others.length && near(cardMiddle({ x, y, width: 'm' })); i++) y += GRID.dy;
  return { x, y };
}

/**
 * Keep as a card: a new Idea card with Claude's answer on the board of the card it is about, and a
 * line from it to that card labelled `about`; the card asked about is never changed. Undoing it
 * moves the new card to the trash, only while it is as the step left it (title, text, board, place,
 * state, and its line); redoing brings it back. Resolves the new card's id and whether the line is
 * there, or null when nothing was made.
 */
export function keepAsCard(ui: WorldUi, world: World, aboutId: string, kept: { title: string; body: string }): Promise<{ id: string; linked: boolean } | null> {
  const about = world.cards.get(aboutId);
  if (!about?.boardId) return Promise.resolve(null);
  const boardId = about.boardId;
  const spot = keptSpot(world, about);
  // What the step wrote, read back once written: its undo applies only while the card still has it.
  let wrote: { title: string; body: string; x: number; y: number } | null = null;
  const pending = act()
    .act(async (s, p) => {
      const id = await s.createCard(p, { boardId, title: kept.title, body: kept.body, x: spot.x, y: spot.y, state: 'idea' });
      const linked = (await s.setLine(p, id, aboutId, { label: KEPT_LABEL })) === 'set';
      const { meta, body } = await s.readCard(p, id);
      const now = buildWorld(await s.worldFiles(p)).cards.get(id);
      wrote = { title: meta.title, body, x: now?.x ?? spot.x, y: now?.y ?? spot.y };
      return { id, linked };
    })
    .then((made) => {
      if (!made) return null;
      const { id } = made;
      const unchanged = async (s: ProjectStore, p: string, bin: 'no' | 'trash'): Promise<boolean> => {
        if (!wrote) return false;
        const { meta, body } = pendingCardSaveFor(p, id) ?? (await s.readCard(p, id));
        const card = buildWorld(await s.worldFiles(p)).cards.get(id);
        if (!card || meta.title !== wrote.title || body !== wrote.body) return false;
        if (card.boardId !== boardId || card.x !== wrote.x || card.y !== wrote.y || card.state !== 'idea' || card.bin !== bin) return false;
        // The line: still there with its label ('same' writes nothing), or its other end deleted for good.
        if (!made.linked) return true;
        const line = await s.setLine(p, id, aboutId, { label: KEPT_LABEL, was: KEPT_LABEL });
        return line === 'same' || line === 'no-card';
      };
      ui.undo.push({
        undo: async () =>
          applied(
            await act().act(async (s, p) => {
              if (!(await unchanged(s, p, 'no'))) return false;
              await s.trashCards(p, [id]);
              return true;
            }),
          ),
        redo: async () =>
          applied(
            await act().act(async (s, p) => {
              if (!(await unchanged(s, p, 'trash'))) return false;
              await s.restoreCard(p, id);
              return true;
            }),
          ),
      });
      return made;
    });
  ui.undo.after(pending);
  return pending;
}
