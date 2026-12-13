// Undo and redo halves never write over a newer change from another device (Task 8 review): the
// redo of Move to board, the undo of Move to board (its board and its place), and the undo of Add a
// card (refused once the card's title or text changed since the step made it).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { freshStore } from './testing';
import { useWorld } from './useWorld';
import { flushPendingSave, scheduleSave } from './autosave';
import { addArea, addCard, deleteArea, mergeBoard, moveCardsToBoard, setCardsState, trashCards, type WorldUi } from './worldUi';
import { createUndoStack } from './worldUndo';
import { buildWorld } from '../world/model';
import { cardTextPath } from '../project/paths';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let magic: string;
let places: string;
let ui: WorldUi;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  magic = await store.createBoard(pid, 'Magic');
  places = await store.createBoard(pid, 'Places');
  await useWorld.getState().load(pid);
  ui = { say: vi.fn(), showCard() {}, focus() {}, undo: createUndoStack() };
});

afterEach(() => {
  useWorld.setState({ projectId: null });
});

const world = async () => buildWorld(await store.worldFiles(pid));
const current = () => useWorld.getState().world!;

describe('Move to board, undone and redone', () => {
  it('undo leaves a card another device moved on its new board (same board, new place)', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    await moveCardsToBoard(current(), [a], places, ui);
    expect((await world()).cards.get(a)!.boardId).toBe(places);
    // Another device moves it on the board it went to.
    await store.placeCards(pid, [{ id: a, x: 1234, y: 777 }]);
    expect(await ui.undo.undo()).toBe('failed');
    expect((await world()).cards.get(a)).toMatchObject({ boardId: places, x: 1234, y: 777 });
  });

  it('redo leaves a card another device moved after the undo where it is', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    await moveCardsToBoard(current(), [a], places, ui);
    expect(await ui.undo.undo()).toBe(true);
    expect((await world()).cards.get(a)).toMatchObject({ boardId: magic, x: 100, y: 100 });
    // Another device moves it on its old board.
    await store.placeCards(pid, [{ id: a, x: 500, y: 500 }]);
    expect(await ui.undo.redo()).toBe('failed');
    expect((await world()).cards.get(a)).toMatchObject({ boardId: magic, x: 500, y: 500 });
  });

  it('undo then redo with nothing else changed moves the card again', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    await moveCardsToBoard(current(), [a], places, ui);
    expect(await ui.undo.undo()).toBe(true);
    expect(await ui.undo.redo()).toBe(true);
    expect((await world()).cards.get(a)!.boardId).toBe(places);
    expect(await ui.undo.undo()).toBe(true);
    expect((await world()).cards.get(a)).toMatchObject({ boardId: magic, x: 100, y: 100 });
  });
});

describe('Move to board, undone onto a board no longer there', () => {
  it('undo refuses when the card’s old board went to the trash since', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    await moveCardsToBoard(current(), [a], places, ui);
    await store.trashBoard(pid, magic);
    expect(await ui.undo.undo()).toBe('failed');
    expect((await world()).cards.get(a)!.boardId).toBe(places);
  });
});

describe('Add a card, undone', () => {
  it('undo leaves a new card whose title another device changed since', async () => {
    const id = (await addCard(ui, magic, { x: 80, y: 80 }))!;
    const { meta, body } = await store.readCard(pid, id);
    await store.writeCard(pid, { ...meta, title: 'Devourers' }, body);
    expect(await ui.undo.undo()).toBe('failed');
    expect((await world()).cards.get(id)!.bin).toBe('no');
  });

  it('undo leaves a new card whose text was written since', async () => {
    const id = (await addCard(ui, magic, { x: 80, y: 80 }))!;
    const { meta } = await store.readCard(pid, id);
    await store.writeCard(pid, meta, 'They eat salt.');
    expect(await ui.undo.undo()).toBe('failed');
    expect((await world()).cards.get(id)!.bin).toBe('no');
  });

  it('undo leaves a new card whose title was typed within the autosave delay', async () => {
    const id = (await addCard(ui, magic, { x: 80, y: 80 }))!;
    const { meta, body } = await store.readCard(pid, id);
    scheduleSave({ kind: 'card', projectId: pid, meta: { ...meta, title: 'Devourers' }, body });
    expect(await ui.undo.undo()).toBe('failed');
    expect((await world()).cards.get(id)!.bin).toBe('no');
    await flushPendingSave();
    expect((await store.readCard(pid, id)).meta.title).toBe('Devourers');
  });

  it('undo of an untouched new card moves it to the trash, and redo brings it back', async () => {
    const id = (await addCard(ui, magic, { x: 80, y: 80 }))!;
    expect(await ui.undo.undo()).toBe(true);
    expect((await world()).cards.get(id)!.bin).not.toBe('no');
    expect(await ui.undo.redo()).toBe(true);
    expect((await world()).cards.get(id)!.bin).toBe('no');
  });
});

describe('Merge, undone', () => {
  it('every card back: the undo is done', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    expect(await mergeBoard(ui, current(), magic, places)).toBe(true);
    expect(await ui.undo.undo()).toBe(true);
    expect((await world()).cards.get(a)!.boardId).toBe(magic);
    expect((await world()).boards.map((b) => b.id)).toContain(magic);
  });

  it('the board came back but no card did (each moved since): partly undone, not failed', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    expect(await mergeBoard(ui, current(), magic, places)).toBe(true);
    // Another device moves the card on the board it was merged into.
    await store.placeCards(pid, [{ id: a, x: 4321, y: 999 }]);
    expect(await ui.undo.undo()).toBe('partly');
    expect((await world()).boards.map((b) => b.id)).toContain(magic);
    expect((await world()).cards.get(a)).toMatchObject({ boardId: places, x: 4321, y: 999 });
  });
});

describe('Merge, redone', () => {
  it('a card added to the board since the undo: the redo refuses and sweeps nothing in', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    expect(await mergeBoard(ui, current(), magic, places)).toBe(true);
    expect(await ui.undo.undo()).toBe(true);
    const c = await store.createCard(pid, { boardId: magic, title: 'Quay', x: 500, y: 100 });
    expect(await ui.undo.redo()).toBe('failed');
    expect((await world()).boards.map((b) => b.id)).toContain(magic);
    expect((await world()).cards.get(a)!.boardId).toBe(magic);
    expect((await world()).cards.get(c)!.boardId).toBe(magic);
  });

  it('nothing else changed: the redo merges again', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    expect(await mergeBoard(ui, current(), magic, places)).toBe(true);
    expect(await ui.undo.undo()).toBe(true);
    expect(await ui.undo.redo()).toBe(true);
    expect((await world()).cards.get(a)!.boardId).toBe(places);
    expect((await world()).boards.map((b) => b.id)).not.toContain(magic);
  });
});

describe('Mark as', () => {
  it('says the cards actually marked, and nothing when none was', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    const b = await store.createCard(pid, { boardId: magic, title: 'Quay', x: 400, y: 100 });
    await useWorld.getState().load(pid);
    const gone = 'c99999999999';
    // One of three cannot be marked: the other two are said by number.
    expect(await setCardsState(current(), [a, b, gone], 'settled', ui)).toBe(true);
    expect(ui.say).toHaveBeenLastCalledWith('Marked 2 cards as Settled.');
    // One of two: that one, by name.
    expect(await setCardsState(current(), [a, gone], 'question', ui)).toBe(true);
    expect(ui.say).toHaveBeenLastCalledWith('Marked “Harbour” as Open question.');
    vi.mocked(ui.say).mockClear();
    expect(await setCardsState(current(), [gone], 'idea', ui)).toBe(false);
    expect(await setCardsState(current(), [], 'idea', ui)).toBe(false);
    expect(ui.say).not.toHaveBeenCalled();
  });
});

const areasOf = async (boardId: string) => (await world()).boards.find((b) => b.id === boardId)!.areas;

describe('Draw an area, undone and redone', () => {
  it('a rename since the area was drawn: undo refuses, and the area keeps its name and place', async () => {
    const board = current().boards.find((b) => b.id === magic)!;
    const id = (await addArea(ui, board, { x: 100, y: 100, w: 400, h: 300 }))!;
    // The writer renames it (not an undo step).
    await useWorld.getState().act((s, p) => s.setArea(p, magic, id, { name: 'Magic' }));
    expect(await ui.undo.undo()).toBe('failed');
    expect(await ui.undo.redo()).toBe(false);
    expect(await areasOf(magic)).toEqual([{ id, name: 'Magic', x: 100, y: 100, w: 400, h: 300 }]);
  });

  it('undo refuses an area moved or resized since', async () => {
    const board = current().boards.find((b) => b.id === magic)!;
    const id = (await addArea(ui, board, { x: 100, y: 100, w: 400, h: 300 }))!;
    await store.setArea(pid, magic, id, { rect: { x: 100, y: 100, w: 500, h: 300 } });
    expect(await ui.undo.undo()).toBe('failed');
    expect(await areasOf(magic)).toEqual([{ id, name: 'Untitled area', x: 100, y: 100, w: 500, h: 300 }]);
  });

  it('undo then redo with nothing else changed: the area comes back as it was', async () => {
    const board = current().boards.find((b) => b.id === magic)!;
    const id = (await addArea(ui, board, { x: 100, y: 100, w: 400, h: 300 }))!;
    expect(await ui.undo.undo()).toBe(true);
    expect(await areasOf(magic)).toEqual([]);
    expect(await ui.undo.redo()).toBe(true);
    expect(await areasOf(magic)).toEqual([{ id, name: 'Untitled area', x: 100, y: 100, w: 400, h: 300 }]);
  });

  it('redo only brings the area back: it never writes its name or place again', async () => {
    const board = current().boards.find((b) => b.id === magic)!;
    await addArea(ui, board, { x: 100, y: 100, w: 400, h: 300 });
    expect(await ui.undo.undo()).toBe(true);
    const spy = vi.spyOn(store, 'setArea');
    expect(await ui.undo.redo()).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![3]).not.toHaveProperty('name');
    expect(spy.mock.calls[0]![3]).not.toHaveProperty('rect');
    expect(spy.mock.calls[0]![3]).toMatchObject({ gone: false });
  });
});

describe('Delete an area, undone and redone', () => {
  const rect = { x: 100, y: 100, w: 400, h: 300 };
  const setUp = async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Shore', rect });
    await useWorld.getState().load(pid);
    const board = current().boards.find((b) => b.id === magic)!;
    expect(await deleteArea(ui, board, board.areas[0]!)).toBe(true);
  };

  it('undo refuses an area another device brought back and moved since', async () => {
    await setUp();
    await store.setArea(pid, magic, 'area00000001', { gone: false, rect: { x: 900, y: 900, w: 400, h: 300 } });
    expect(await ui.undo.undo()).toBe('failed');
    expect(await areasOf(magic)).toEqual([{ id: 'area00000001', name: 'Shore', x: 900, y: 900, w: 400, h: 300 }]);
  });

  it('redo refuses an area renamed since the undo', async () => {
    await setUp();
    expect(await ui.undo.undo()).toBe(true);
    await store.setArea(pid, magic, 'area00000001', { name: 'Coast' });
    expect(await ui.undo.redo()).toBe('failed');
    expect(await areasOf(magic)).toEqual([{ id: 'area00000001', name: 'Coast', ...rect }]);
  });

  it('undo and redo with nothing else changed', async () => {
    await setUp();
    expect(await ui.undo.undo()).toBe(true);
    expect(await areasOf(magic)).toEqual([{ id: 'area00000001', name: 'Shore', ...rect }]);
    expect(await ui.undo.redo()).toBe(true);
    expect(await areasOf(magic)).toEqual([]);
  });
});

describe('Move to trash, undone and redone', () => {
  it('undo brings back the cards it can and says partly when one was deleted for good meanwhile', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    const b = await store.createCard(pid, { boardId: magic, title: 'Quay', x: 400, y: 100 });
    await useWorld.getState().load(pid);
    expect(await trashCards(current(), [a, b], ui)).toBe(true);
    await store.deleteForGood(pid, cardTextPath(b));
    expect(await ui.undo.undo()).toBe('partly');
    expect((await world()).cards.get(a)!.bin).toBe('no');
  });

  it('redo leaves a card moved since the undo where it is', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    await trashCards(current(), [a], ui);
    expect(await ui.undo.undo()).toBe(true);
    await store.placeCards(pid, [{ id: a, x: 700, y: 700 }]);
    expect(await ui.undo.redo()).toBe('failed');
    expect((await world()).cards.get(a)).toMatchObject({ bin: 'no', x: 700, y: 700 });
  });

  it('redo trashes only the cards not edited since the undo: partly', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    const b = await store.createCard(pid, { boardId: magic, title: 'Quay', x: 400, y: 100 });
    await useWorld.getState().load(pid);
    await trashCards(current(), [a, b], ui);
    expect(await ui.undo.undo()).toBe(true);
    const { meta } = await store.readCard(pid, b);
    await store.writeCard(pid, meta, 'Salt on the steps.');
    expect(await ui.undo.redo()).toBe('partly');
    expect((await world()).cards.get(a)!.bin).toBe('trash');
    expect((await world()).cards.get(b)!.bin).toBe('no');
    // Undoing that redo brings back the one card it trashed.
    expect(await ui.undo.undo()).toBe(true);
    expect((await world()).cards.get(a)!.bin).toBe('no');
  });

  it('undo and redo with nothing else changed', async () => {
    const a = await store.createCard(pid, { boardId: magic, title: 'Harbour', x: 100, y: 100 });
    await useWorld.getState().load(pid);
    await trashCards(current(), [a], ui);
    expect(await ui.undo.undo()).toBe(true);
    expect(await ui.undo.redo()).toBe(true);
    expect((await world()).cards.get(a)!.bin).toBe('trash');
  });
});

describe('Add a card, redone', () => {
  it('a card deleted for good since the undo: the redo says it could not be done', async () => {
    const id = (await addCard(ui, magic, { x: 80, y: 80 }))!;
    expect(await ui.undo.undo()).toBe(true);
    await store.deleteForGood(pid, cardTextPath(id));
    expect(await ui.undo.redo()).toBe('failed');
  });
});
