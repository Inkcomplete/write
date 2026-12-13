// Rule the World, Task 2: the world's files in the store as sync sees them. A placing or a board
// file is merged by rule, never a conflict, never kept in History and never deleted; a card's text
// is the writer's text: kept in History, a conflict like an entry's, and removed only when another
// device deleted the card for good, keeping its text as a version first.
import { describe, expect, it, vi } from 'vitest';
import { NotFoundError, NotInTrashError, ProjectStore } from './projectStore';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';
import { areaOf, freeSpot } from '../world/layout';
import { buildWorld, cardsOn } from '../world/model';
import { newBoardFile, newPlacing, parseWorldRecord, serializeWorldRecord } from '../world/records';

const CARD = 'k3j4h5g6f7d8';
const BOARD = 'b0ard0000001';
const AT = new Date('2026-12-12T10:00:00.000Z');
const CT = cardTextPath(CARD);
const CP = cardPlacingPath(CARD);
const BF = boardFilePath(BOARD);
const cardText = (body: string) => serializeCardFile({ id: CARD, title: 'The tide', updated: AT.toISOString() }, body);
const placingText = () => serializeWorldRecord({ kind: 'placing', value: newPlacing(CARD, BOARD, AT) });
const boardText = () => serializeWorldRecord({ kind: 'board', value: newBoardFile(BOARD, 'Magic', 1, AT) });

let n = 0;
async function fresh() {
  const store = new ProjectStore(`world-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const id = m.id;
  const row = (path: string) => store.db.files.get([id, path]);
  /** Marks the file as pushed at `rev`: clean and synced. */
  const pushed = async (path: string, rev = 'r1') => {
    const r = (await row(path))!;
    await store.markPushed(id, path, r.localRev, rev, r.text);
  };
  const history = async () => JSON.stringify([await store.history.db.versions.toArray(), await store.history.db.texts.toArray()]);
  return { store, id, row, pushed, history };
}

describe('worldSnapshot', () => {
  it('gives the files and removals under world/ and nothing else', async () => {
    const { store, id } = await fresh();
    await store.writeRawFile(id, CT, cardText('Salt.'));
    await store.writeRawFile(id, CP, placingText());
    await store.createScene(id, null, 'One');
    const snap = await store.worldSnapshot(id);
    expect(snap.files.map((f) => f.path).sort()).toEqual([CT, CP].sort());
    expect(snap.tombstones).toEqual([]);
  });
});

describe('saveMergedWorld', () => {
  it('saves over the storage’s revision: to be pushed when it differs from the storage’s text, clean when it is that text; refuses a row that changed', async () => {
    const { store, id, row, pushed, history } = await fresh();
    await store.writeRawFile(id, CP, placingText());
    await pushed(CP);
    const mine = (await row(CP))!;
    const theirs = placingText().replace('"idea"', '"settled"');
    const merged = theirs.replace('"m"', '"l"');
    expect(await store.saveMergedWorld(id, CP, merged, mine.localRev - 1, { text: theirs, remoteRev: 'r7' })).toBe(false);
    expect(await store.saveMergedWorld(id, CP, merged, mine.localRev, { text: theirs, remoteRev: 'r7' })).toBe(true);
    expect(await row(CP)).toMatchObject({ text: merged, dirty: true, remoteRev: 'r7', localRev: mine.localRev + 1 });
    const now = (await row(CP))!;
    expect(await store.saveMergedWorld(id, CP, theirs, now.localRev, { text: theirs, remoteRev: 'r8' })).toBe(true);
    expect(await row(CP)).toMatchObject({ text: theirs, dirty: false, remoteRev: 'r8' });
    expect(await history()).toBe('[[],[]]');
  });

  it('throws for a path that is not a world record (a card’s text included); refuses a record that is not here', async () => {
    const { store, id } = await fresh();
    await expect(store.saveMergedWorld(id, CT, 'x', 1, { text: 'x', remoteRev: 'r' })).rejects.toThrow();
    await expect(store.saveMergedWorld(id, 'shares/k3j4h5g6f7d8.md', 'x', 1, { text: 'x', remoteRev: 'r' })).rejects.toThrow();
    expect(await store.saveMergedWorld(id, BF, boardText(), 1, { text: boardText(), remoteRev: 'r' })).toBe(false);
  });
});

describe('a world record pulled', () => {
  it('keeps no version of the record it replaces; a card’s text pulled over other text is kept first', async () => {
    const { store, id, row, pushed, history } = await fresh();
    await store.writeRawFile(id, CP, placingText());
    await pushed(CP);
    expect(await store.applyPull(id, CP, placingText().replace('"idea"', '"settled"'), 'r2', (await row(CP))!.localRev)).toBe(true);
    expect(await history()).toBe('[[],[]]');

    await store.writeRawFile(id, CT, cardText('Salt on the window.'));
    await pushed(CT);
    expect(await store.applyPull(id, CT, cardText('Salt on the door.'), 'r2', (await row(CT))!.localRev)).toBe(true);
    const [v] = await store.history.listVersions(id, CARD);
    expect(v).toMatchObject({ reason: 'pull', path: CT, title: 'The tide' });
    expect((await store.history.readVersion(v!.id))!.text).toContain('Salt on the window.');
  });
});

describe('applyCardRemoved', () => {
  it('keeps the card’s text as “remote-delete”, then removes the clean synced file', async () => {
    const { store, id, row, pushed } = await fresh();
    await store.writeRawFile(id, CT, cardText('Salt on the window.'));
    await pushed(CT);
    expect(await store.applyCardRemoved(id, CT, (await row(CT))!.localRev)).toBe(true);
    expect(await row(CT)).toBeUndefined();
    const [v] = await store.history.listVersions(id, CARD);
    expect(v).toMatchObject({ reason: 'remote-delete', path: CT });
    expect((await store.history.readVersion(v!.id))!.text).toBe(cardText('Salt on the window.'));
    // It is listed as removed on another device, as a card (restored as a card: Task 3 tests below).
    expect((await store.removedFromTrash(id)).map((r) => [r.itemId, r.kind])).toEqual([[CARD, 'card']]);
    // Nor does Clear history take the only copy of its text.
    await store.clearBookHistory(id);
    expect(await store.history.listVersions(id, CARD)).toHaveLength(1);
  });

  it('refuses a dirty file, one never synced, one changed since; keeps nothing then; throws for any other path', async () => {
    const { store, id, row, pushed } = await fresh();
    await store.writeRawFile(id, CT, cardText('Salt.'));
    const never = (await row(CT))!;
    expect(await store.applyCardRemoved(id, CT, never.localRev)).toBe(false);
    await pushed(CT);
    const clean = (await row(CT))!;
    expect(await store.applyCardRemoved(id, CT, clean.localRev - 1)).toBe(false);
    await store.db.files.put({ ...clean, dirty: true });
    expect(await store.applyCardRemoved(id, CT, clean.localRev)).toBe(false);
    expect(await row(CT)).toBeDefined();
    expect(await store.history.db.versions.count()).toBe(0);
    await expect(store.applyCardRemoved(id, CP, 1)).rejects.toThrow();
    await expect(store.applyCardRemoved(id, 'bible/k3j4h5g6f7d8.md', 1)).rejects.toThrow();
  });

  it('refuses, and leaves the file, when its text could not be kept; a card with no text has nothing to keep and goes', async () => {
    const { store, id, row, pushed } = await fresh();
    await store.writeRawFile(id, CT, cardText('Salt.'));
    await pushed(CT);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.history, 'keep').mockResolvedValue(null);
    expect(await store.applyCardRemoved(id, CT, (await row(CT))!.localRev)).toBe(false);
    expect(await row(CT)).toBeDefined();
    await store.writeRawFile(id, CT, cardText('  \n'));
    await pushed(CT, 'r2');
    expect(await store.applyCardRemoved(id, CT, (await row(CT))!.localRev)).toBe(true);
    expect(await row(CT)).toBeUndefined();
  });
});

describe('conflicts', () => {
  it('a world record is never a conflict; a card’s text is', async () => {
    const { store, id } = await fresh();
    await store.writeRawFile(id, CP, placingText());
    await store.writeRawFile(id, CT, cardText('Salt.'));
    await store.recordConflict(id, CP, placingText(), 'r2');
    await store.recordConflict(id, BF, boardText(), 'r2');
    await store.db.conflicts.put({ projectId: id, path: BF, remoteText: boardText(), remoteRev: 'r3', detectedAt: AT.toISOString() });
    await store.recordConflict(id, CT, cardText('Pepper.'), 'r2');
    expect((await store.listConflicts(id)).map((c) => c.path)).toEqual([CT]);
  });
});

// A card's conflict settled: src/store/projectStore.world.conflict.test.ts (Task 4).

// ---- Rule the World, Task 3: boards, cards, lines, areas, the trash, restore, merge, move. ----

describe('the world API', () => {
  async function book() {
    const f = await fresh();
    const { store, id } = f;
    const world = async () => buildWorld(await store.worldFiles(id));
    const placing = async (card: string) => {
      const r = parseWorldRecord(cardPlacingPath(card), (await f.row(cardPlacingPath(card)))!.text);
      if (!r || r === 'newer' || r.kind !== 'placing') throw new Error('no placing');
      return r.value;
    };
    const boardRec = async (board: string) => {
      const r = parseWorldRecord(boardFilePath(board), (await f.row(boardFilePath(board)))!.text);
      if (!r || r === 'newer' || r.kind !== 'board') throw new Error('no board');
      return r.value;
    };
    const card = (boardId: string, title: string, x = 0, y = 0, body = `Words of ${title}.`) => store.createCard(id, { boardId, title, body, x, y });
    const rows = async () => (await store.db.files.where('projectId').equals(id).toArray()).map(({ path, text, localRev, remoteRev, dirty }) => ({ path, text, localRev, remoteRev, dirty }));
    return { ...f, world, placing, boardRec, card, rows };
  }

  it('a new board is last in the order; renaming and reordering keep the other', async () => {
    const { store, id, world } = await book();
    const a = await store.createBoard(id, 'Magic');
    const b = await store.createBoard(id, '  ');
    let w = await world();
    expect(w.boards.map((x) => [x.id, x.name])).toEqual([
      [a, 'Magic'],
      [b, 'Untitled board'],
    ]);
    expect(w.boards[1]!.order).toBeGreaterThan(w.boards[0]!.order);
    expect(await store.changeBoard(id, a, { name: 'Places\nand more' })).toBe(true);
    w = await world();
    expect(w.boards.find((x) => x.id === a)).toMatchObject({ name: 'Places and more', order: w.boards[0]!.order });
    expect(await store.changeBoard(id, a, { order: w.boards[1]!.order + 1 })).toBe(true);
    w = await world();
    expect(w.boards.map((x) => [x.id, x.name])).toEqual([
      [b, 'Untitled board'],
      [a, 'Places and more'],
    ]);
    expect(await store.changeBoard(id, 'nothere00000', { name: 'X' })).toBe(false);
  });

  it('changeBoardOrders writes several orders in one go; a board whose order is not the one expected is left alone', async () => {
    const { store, id, world } = await book();
    const a = await store.createBoard(id, 'A');
    const b = await store.createBoard(id, 'B');
    const c = await store.createBoard(id, 'C');
    expect(await store.changeBoardOrders(id, [{ boardId: c, order: 0.5 }, { boardId: a, order: 2.5 }])).toEqual({ written: 2, skipped: 0 });
    expect((await world()).boards.map((x) => x.name)).toEqual(['C', 'B', 'A']);
    // `was` guards each board: B is not at 7, so it stays; A is at 2.5, so it moves.
    expect(await store.changeBoardOrders(id, [{ boardId: b, order: 9, was: 7 }, { boardId: a, order: 0, was: 2.5 }])).toEqual({ written: 1, skipped: 1 });
    expect((await world()).boards.map((x) => x.name)).toEqual(['A', 'C', 'B']);
    // All or nothing: one board not as expected, and nothing is written.
    expect(await store.changeBoardOrders(id, [{ boardId: b, order: 9, was: 7 }, { boardId: a, order: 5, was: 0 }], { allOrNothing: true })).toEqual({ written: 0, skipped: 1 });
    expect((await world()).boards.map((x) => x.name)).toEqual(['A', 'C', 'B']);
    // A board not here is left alone.
    expect(await store.changeBoardOrders(id, [{ boardId: 'nothere00000', order: 1 }])).toEqual({ written: 0, skipped: 1 });
  });

  it('changeBoardOrders that fails part-way writes nothing', async () => {
    const { store, id, world } = await book();
    const a = await store.createBoard(id, 'A');
    const b = await store.createBoard(id, 'B');
    const c = await store.createBoard(id, 'C');
    const before = (await world()).boards.map((x) => [x.id, x.order]);
    const real = (store as unknown as { putFile: (...a: unknown[]) => Promise<void> }).putFile.bind(store);
    let calls = 0;
    const spy = vi.spyOn(store as unknown as { putFile: (...a: unknown[]) => Promise<void> }, 'putFile').mockImplementation(async (...args) => {
      if (++calls === 2) throw new Error('disk full');
      return real(...args);
    });
    await expect(store.changeBoardOrders(id, [{ boardId: c, order: 1 }, { boardId: a, order: 2 }, { boardId: b, order: 3 }])).rejects.toThrow('disk full');
    spy.mockRestore();
    expect((await world()).boards.map((x) => [x.id, x.order])).toEqual(before);
  });

  it('a new card has a text file and a placing file and nothing else changes', async () => {
    const { store, id, row, rows, world, card } = await book();
    await store.createScene(id, null, 'One', 'text', 'Words.');
    const board = await store.createBoard(id, 'Magic');
    const other = await card(board, 'Other');
    const before = (await rows()).filter((r) => !r.path.startsWith('world/'));
    const manifest = (await row('project.json'))!.text;
    const c = await store.createCard(id, { boardId: board, title: '  The tide\nturns  ', body: 'Salt.', x: 120, y: 40, width: 'l', state: 'settled' });
    expect((await rows()).map((r) => r.path).filter((p) => p.startsWith('world/')).sort()).toEqual(
      [boardFilePath(board), cardTextPath(other), cardPlacingPath(other), cardTextPath(c), cardPlacingPath(c)].sort(),
    );
    expect(await store.readCard(id, c)).toMatchObject({ meta: { id: c, title: 'The tide turns' }, body: 'Salt.' });
    expect((await world()).cards.get(c)).toMatchObject({ boardId: board, x: 120, y: 40, width: 'l', state: 'settled', bin: 'no' });
    await store.placeCards(id, [{ id: c, x: 300 }]);
    expect(await store.setLine(id, c, other, { label: 'needs' })).toBe('set');
    expect(await store.setArea(id, board, 'area00000001', { name: 'Shore', rect: { x: 0, y: 0, w: 500, h: 400 } })).toBe(true);
    await store.trashCards(id, [other]);
    expect((await rows()).filter((r) => !r.path.startsWith('world/'))).toEqual(before);
    expect((await row('project.json'))!.text).toBe(manifest);
    await expect(store.createCard(id, { boardId: 'nothere00000', title: 'X', x: 0, y: 0 })).rejects.toBeInstanceOf(NotFoundError);
    await expect(store.readCard(id, 'nothere00000')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('placeCards moves three cards in one write each and leaves their text files untouched', async () => {
    const { store, id, row, world, card } = await book();
    const board = await store.createBoard(id, 'Magic');
    const ids = [await card(board, 'A'), await card(board, 'B'), await card(board, 'C')];
    const texts = await Promise.all(ids.map(async (c) => (await row(cardTextPath(c)))!));
    const revs = await Promise.all(ids.map(async (c) => (await row(cardPlacingPath(c)))!.localRev));
    expect(await store.placeCards(id, ids.map((c, i) => ({ id: c, x: 100 * i, y: 50, width: 's' as const })))).toBe(3);
    for (const [i, c] of ids.entries()) {
      expect((await row(cardPlacingPath(c)))!.localRev).toBe(revs[i]! + 1);
      expect(await row(cardTextPath(c))).toEqual(texts[i]);
      expect((await world()).cards.get(c)).toMatchObject({ x: 100 * i, y: 50, width: 's' });
    }
    // The same again changes nothing and writes nothing.
    expect(await store.placeCards(id, ids.map((c, i) => ({ id: c, x: 100 * i, y: 50 })))).toBe(0);
    expect((await row(cardPlacingPath(ids[0]!)))!.localRev).toBe(revs[0]! + 1);
  });

  it('placeCardsChecked applies a change only to a card that is as `was` says, and counts the rest', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const a = await card(magic, 'A', 100, 100);
    const b = await card(magic, 'B', 400, 100);
    expect(await store.placeCardsChecked(id, [
      { id: a, x: 120, was: { x: 100, y: 100 } },
      { id: b, x: 420, state: 'settled', was: { x: 999 } },
      { id: 'nothere00001', x: 1 },
    ])).toEqual({ written: 1, skipped: 2, skippedIds: [b, 'nothere00001'] });
    const w = await world();
    expect(w.cards.get(a)).toMatchObject({ x: 120 });
    expect(w.cards.get(b)).toMatchObject({ x: 400, state: 'idea' });
  });

  it('setLine and flipLine with `was` change nothing when the line is not so', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const a = await card(magic, 'A', 100, 100);
    const b = await card(magic, 'B', 400, 100);
    expect(await store.setLine(id, a, b, { label: 'feeds', was: 'x' })).toBe('other');
    expect(await store.setLine(id, a, b, { label: 'feeds', was: null })).toBe('set');
    expect(await store.setLine(id, a, b, { gone: true, was: null })).toBe('other');
    expect(await store.setLine(id, a, b, { label: 'starves', was: 'feeds' })).toBe('set');
    expect(await store.flipLine(id, a, b, 'feeds')).toBe('other');
    expect((await world()).lines).toEqual([{ from: a, to: b, label: 'starves' }]);
    expect(await store.flipLine(id, a, b, 'starves')).toBe('flipped');
    expect(await store.setLine(id, b, a, { gone: true, was: 'starves' })).toBe('set');
    expect((await world()).lines).toEqual([]);
  });

  it('placeCards with onBoard leaves a card that is on another board or in the trash as it is', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    const moved = await card(magic, 'Moved');
    const trashed = await card(magic, 'Trashed');
    const stays = await card(magic, 'Stays');
    // Another device (a sync pass) moved one to Places and trashed another meanwhile.
    await store.placeCards(id, [{ id: moved, boardId: places, x: 900, y: 900 }]);
    await store.trashCards(id, [trashed]);
    const before = await world();
    expect(
      await store.placeCards(id, [
        { id: moved, x: 10, y: 10, onBoard: magic },
        { id: trashed, x: 10, y: 10, onBoard: magic },
        { id: stays, x: 10, y: 10, onBoard: magic },
      ]),
    ).toBe(1);
    const after = await world();
    expect(after.cards.get(moved)).toMatchObject({ boardId: places, x: before.cards.get(moved)!.x, y: before.cards.get(moved)!.y });
    expect(after.cards.get(trashed)).toMatchObject({ x: before.cards.get(trashed)!.x, bin: 'trash' });
    expect(after.cards.get(stays)).toMatchObject({ x: 10, y: 10 });
  });

  it('at most one line in each direction', async () => {
    const { store, id, world, card, row } = await book();
    const board = await store.createBoard(id, 'Magic');
    const [a, b] = [await card(board, 'A'), await card(board, 'B')];
    expect(await store.setLine(id, a, b, { label: 'feeds' })).toBe('set');
    expect(await store.setLine(id, a, b, { label: 'needs' })).toBe('set');
    expect(await store.setLine(id, a, b, { label: 'needs' })).toBe('same');
    expect((await world()).lines).toEqual([{ from: a, to: b, label: 'needs' }]);
    expect(await store.setLine(id, a, 'nothere00000', {})).toBe('no-card');
    expect(await store.setLine(id, a, a, {})).toBe('no-card');
    expect(await store.setLine(id, b, a, {})).toBe('set');
    expect((await world()).lines).toHaveLength(2);
    const before = [(await row(cardPlacingPath(a)))!.text, (await row(cardPlacingPath(b)))!.text];
    expect(await store.flipLine(id, a, b)).toBe('taken');
    expect([(await row(cardPlacingPath(a)))!.text, (await row(cardPlacingPath(b)))!.text]).toEqual(before);
    expect(await store.setLine(id, b, a, { gone: true })).toBe('set');
    expect(await store.flipLine(id, a, b)).toBe('flipped');
    expect((await world()).lines).toEqual([{ from: b, to: a, label: 'needs' }]);
    expect(await store.flipLine(id, a, b)).toBe('no-line');
  });

  it('a change over a stored time in the future still takes effect', async () => {
    const { store, id, world, card, placing, row } = await book();
    const board = await store.createBoard(id, 'Magic');
    const c = await card(board, 'A');
    const p = await placing(c);
    const tomorrow = new Date(Date.now() + 24 * 3600_000).toISOString();
    await store.writeRawFile(id, cardPlacingPath(c), serializeWorldRecord({ kind: 'placing', value: { ...p, state: { v: 'idea', at: tomorrow } } }));
    expect((await row(cardPlacingPath(c)))!.text).toContain(tomorrow);
    expect(await store.placeCards(id, [{ id: c, state: 'settled' }])).toBe(1);
    expect((await world()).cards.get(c)!.state).toBe('settled');
  });

  it('trash and restore a card', async () => {
    const { store, id, world, card } = await book();
    const board = await store.createBoard(id, 'Magic');
    const [a, b] = [await card(board, 'Devourers'), await card(board, 'Gate')];
    await store.setLine(id, a, b, { label: 'guards' });
    await store.setLine(id, b, a, {});
    await store.trashCards(id, [a]);
    const rows = await store.trashIndex(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'card', title: 'Devourers', path: cardTextPath(a), id: a, words: 3 });
    expect(rows[0]!.trashedAt).not.toBeNull();
    expect((await world()).lines).toEqual([]);
    const r = await store.restoreCard(id, a);
    expect(r).toMatchObject({ kind: 'card', id: a, where: 'board', boardId: board, boardTitle: 'Magic', title: 'Devourers' });
    expect((await world()).lines).toHaveLength(2);
    expect(await store.trashIndex(id)).toEqual([]);
    await expect(store.restoreCard(id, a)).rejects.toBeInstanceOf(NotInTrashError);
    // restoreFromTrash takes the card's text path too.
    await store.trashCards(id, [b]);
    expect(await store.restoreFromTrash(id, cardTextPath(b))).toMatchObject({ kind: 'card', where: 'board' });
    await expect(store.restoreFromTrash(id, cardTextPath(b))).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.restoreFromTrash(id, cardPlacingPath(b))).rejects.toBeInstanceOf(NotInTrashError);
  });

  it('trash a board', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const other = await store.createBoard(id, 'Places');
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await card(magic, `Card ${i}`, i * 300, 0, 'One two.'));
    const far = await card(other, 'Far');
    await store.setArea(id, magic, 'area00000001', { name: 'Shore', rect: { x: 0, y: 0, w: 900, h: 400 } });
    await store.setLine(id, ids[0]!, ids[1]!, { label: 'near' });
    await store.setLine(id, ids[2]!, far, { label: 'across' });
    await store.trashBoard(id, magic);
    const rows = await store.trashIndex(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'board', title: 'Magic', cards: 12, words: 24, path: boardFilePath(magic), id: magic });
    let w = await world();
    expect(w.boards.map((b) => b.id)).toEqual([other]);
    expect(w.lines).toEqual([]);
    const r = await store.restoreBoard(id, magic);
    expect(r).toMatchObject({ kind: 'board', id: magic, where: 'board', boardId: magic, boardTitle: 'Magic' });
    w = await world();
    expect(w.boards.map((b) => b.id)).toEqual([magic, other]);
    expect(w.boards[0]!.areas.map((a) => a.name)).toEqual(['Shore']);
    expect(cardsOn(w, magic)).toHaveLength(12);
    expect(w.lines).toEqual(
      expect.arrayContaining([
        { from: ids[0], to: ids[1], label: 'near' },
        { from: ids[2], to: far, label: 'across' },
      ]),
    );
    await expect(store.restoreBoard(id, magic)).rejects.toBeInstanceOf(NotInTrashError);
  });

  it('a card trashed on its own, its board then deleted for good', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    await card(places, 'Here', 80, 80);
    const a = await card(magic, 'Devourers');
    const b = await card(magic, 'Lost');
    await store.trashCards(id, [a, b]);
    await store.trashBoard(id, magic);
    await store.deleteForGood(id, boardFilePath(magic));
    // The cards trashed on their own are still in the trash.
    expect((await store.trashIndex(id)).map((r) => r.id).sort()).toEqual([a, b].sort());
    const spot = freeSpot(await world(), places);
    const r = await store.restoreCard(id, a);
    expect(r).toMatchObject({ kind: 'card', where: 'other-board', boardId: places, boardTitle: 'Places' });
    expect((await world()).cards.get(a)).toMatchObject({ boardId: places, ...spot, bin: 'no' });
    await store.trashBoard(id, places);
    await store.deleteForGood(id, boardFilePath(places));
    const r2 = await store.restoreCard(id, b);
    expect(r2).toMatchObject({ kind: 'card', where: 'new-board', boardTitle: 'Restored cards' });
    const w = await world();
    expect(w.boards.map((x) => x.name)).toEqual(['Restored cards']);
    expect(w.cards.get(b)).toMatchObject({ boardId: r2.boardId, x: 80, y: 80, bin: 'no' });
  });

  it('delete a card for good', async () => {
    const { store, id, row, world, card, pushed, placing } = await book();
    const board = await store.createBoard(id, 'Magic');
    const [a, b] = [await card(board, 'A'), await card(board, 'B')];
    await store.writeCard(id, (await store.readCard(id, a)).meta, 'A, rewritten.');
    expect((await store.history.listVersions(id, a)).length).toBe(1);
    await pushed(cardTextPath(a), 'r7');
    await expect(store.deleteForGood(id, cardTextPath(a))).rejects.toBeInstanceOf(NotInTrashError);
    expect(await row(cardTextPath(a))).toBeDefined();
    expect((await store.syncSnapshot(id)).tombstones).toEqual([]);
    await store.trashCards(id, [a, b]);
    await store.deleteForGood(id, cardTextPath(a));
    expect(await row(cardTextPath(a))).toBeUndefined();
    expect((await store.worldSnapshot(id)).tombstones).toEqual([{ path: cardTextPath(a), remoteRev: 'r7' }]);
    expect((await placing(a)).bin.v).toBe('gone');
    expect(await store.history.listVersions(id, a)).toEqual([]);
    expect((await world()).cards.has(a)).toBe(false);
    // Never pushed: no tombstone.
    await store.deleteForGood(id, cardTextPath(b));
    expect((await store.worldSnapshot(id)).tombstones).toHaveLength(1);
    expect(await store.trashIndex(id)).toEqual([]);
  });

  it('delete a board for good takes its cards', async () => {
    const { store, id, row, world, card, boardRec, placing } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const [a, b] = [await card(magic, 'A'), await card(magic, 'B')];
    await store.trashBoard(id, magic);
    await expect(store.deleteForGood(id, boardFilePath('nothere00000'))).rejects.toBeInstanceOf(NotInTrashError);
    await store.deleteForGood(id, boardFilePath(magic));
    expect(await row(cardTextPath(a))).toBeUndefined();
    expect(await row(cardTextPath(b))).toBeUndefined();
    expect((await placing(a)).bin.v).toBe('gone');
    expect((await boardRec(magic)).bin.v).toBe('gone');
    expect(await row(boardFilePath(magic))).toBeDefined();
    const w = await world();
    expect([w.boards, w.trashedBoards, [...w.cards.keys()]]).toEqual([[], [], []]);
    expect(await store.trashIndex(id)).toEqual([]);
  });

  it('emptyTrash takes cards and boards', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    await card(magic, 'A');
    await card(magic, 'B');
    const c = await card(places, 'C');
    const keep = await card(places, 'Kept');
    const s = await store.createScene(id, null, 'Cut', 'text', 'Gone.');
    await store.trash(id, s.id);
    await store.trashBoard(id, magic);
    await store.trashCards(id, [c]);
    expect(await store.emptyTrash(id)).toEqual({ removed: 3 });
    expect(await store.trashIndex(id)).toEqual([]);
    const w = await world();
    expect([...w.cards.keys()]).toEqual([keep]);
    expect(w.boards.map((b) => b.id)).toEqual([places]);
  });

  it('mergeBoards', async () => {
    const { store, id, world, card, boardRec } = await book();
    const from = await store.createBoard(id, 'Magic');
    const into = await store.createBoard(id, 'Places');
    await card(into, 'Here', 80, 80);
    const a = await card(from, 'A', 100, 100);
    const b = await card(from, 'B', 500, 340);
    await store.placeCards(id, [{ id: b, width: 'l' }]);
    await store.setLine(id, a, b, { label: 'pulls' });
    const lines = (await world()).lines;
    const spot = freeSpot(await world(), into);
    const undo = await store.mergeBoards(id, from, into);
    expect(undo).not.toBeNull();
    let w = await world();
    const [ca, cb] = [w.cards.get(a)!, w.cards.get(b)!];
    expect([ca.boardId, cb.boardId]).toEqual([into, into]);
    expect([cb.x - ca.x, cb.y - ca.y]).toEqual([400, 240]);
    const area = w.boards.find((x) => x.id === into)!.areas.find((x) => x.id === undo!.areaId)!;
    expect(area).toMatchObject({ name: 'Magic', x: spot.x, y: spot.y });
    for (const c of [ca, cb]) expect(areaOf(w.boards.find((x) => x.id === into)!, c)?.id).toBe(area.id);
    expect(w.lines).toEqual(lines);
    expect((await boardRec(from)).bin.v).toBe('gone');
    expect([...w.boards, ...w.trashedBoards].map((x) => x.id)).toEqual([into]);
    expect(undo!.cards).toEqual(
      expect.arrayContaining([
        { id: a, x: 100, y: 100 },
        { id: b, x: 500, y: 340 },
      ]),
    );
    await store.undoMerge(id, undo!);
    w = await world();
    expect(w.cards.get(a)).toMatchObject({ boardId: from, x: 100, y: 100 });
    expect(w.cards.get(b)).toMatchObject({ boardId: from, x: 500, y: 340 });
    expect(w.boards.find((x) => x.id === into)!.areas).toEqual([]);
    expect(w.boards.map((x) => x.id).sort()).toEqual([from, into].sort());
    expect(await store.mergeBoards(id, into, into)).toBeNull();
    await store.trashBoard(id, from);
    expect(await store.mergeBoards(id, from, into)).toBeNull();
    expect(await store.mergeBoards(id, into, from)).toBeNull();
  });

  it('undoMerge leaves a card moved or trashed since the merge where it is now', async () => {
    const { store, id, world, card } = await book();
    const from = await store.createBoard(id, 'Magic');
    const into = await store.createBoard(id, 'Places');
    const a = await card(from, 'A', 100, 100);
    const b = await card(from, 'B', 500, 100);
    const c = await card(from, 'C', 900, 100);
    const undo = await store.mergeBoards(id, from, into);
    // Another device (or the writer) moved A after the merge, and trashed C.
    await store.placeCards(id, [{ id: a, x: 2000, y: 2000 }]);
    await store.trashCards(id, [c]);
    await store.undoMerge(id, undo!);
    const w = await world();
    expect(w.cards.get(a)).toMatchObject({ boardId: into, x: 2000, y: 2000 });
    expect(w.cards.get(b)).toMatchObject({ boardId: from, x: 500, y: 100 });
    expect(w.cards.get(c)).toMatchObject({ boardId: into, bin: 'trash' });
  });

  it('mergeBoards moves a card whose placing is here and whose text is not yet, and undoMerge puts it back', async () => {
    const { store, id, world, placing, boardRec } = await book();
    const from = await store.createBoard(id, 'Magic');
    const into = await store.createBoard(id, 'Places');
    const late = 'late00000001';
    const p = newPlacing(late, from, AT);
    await store.writeRawFile(id, cardPlacingPath(late), serializeWorldRecord({ kind: 'placing', value: { ...p, place: { v: { x: 200, y: 120 }, at: p.place.at } } }));
    const undo = await store.mergeBoards(id, from, into);
    expect(undo!.cards).toEqual([{ id: late, x: 200, y: 120 }]);
    expect(undo!.areaId).not.toBe('');
    const moved = await placing(late);
    expect(moved.board.v).toBe(into);
    const area = (await boardRec(into)).areas[undo!.areaId]!;
    expect(area.gone.v).toBe(false);
    const r = area.rect.v;
    expect(moved.place.v.x).toBeGreaterThanOrEqual(r.x);
    expect(moved.place.v.y).toBeGreaterThanOrEqual(r.y);
    expect(moved.place.v.x + 260).toBeLessThanOrEqual(r.x + r.w);
    // Its text arrives: it is on `into`, inside the area.
    await store.writeRawFile(id, cardTextPath(late), serializeCardFile({ id: late, title: 'Late', updated: AT.toISOString() }, 'Here now.'));
    const w = await world();
    expect(areaOf(w.boards.find((x) => x.id === into)!, w.cards.get(late)!)?.id).toBe(undo!.areaId);
    await store.undoMerge(id, undo!);
    expect((await placing(late)).board.v).toBe(from);
    expect((await placing(late)).place.v).toEqual({ x: 200, y: 120 });
  });

  it('emptyTrash: when the world part fails, the texts already removed still leave History, and the failure is reported', async () => {
    const { store, id, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    await store.trashCards(id, [await card(magic, 'A')]);
    const s = await store.createScene(id, null, 'Cut', 'text', 'Gone for good.');
    await store.trash(id, s.id);
    const inner = store as unknown as { forgetTrashed: (p: string, paths: string[]) => Promise<void>; removeWorldFromTrash: () => Promise<unknown> };
    const forget = vi.spyOn(inner, 'forgetTrashed');
    vi.spyOn(inner, 'removeWorldFromTrash').mockRejectedValue(new Error('world failed'));
    await expect(store.emptyTrash(id)).rejects.toThrow('world failed');
    expect(forget.mock.calls.flatMap((c) => c[1]).some((p) => p.startsWith('trash/'))).toBe(true);
    expect((await store.listFiles(id)).some((f) => f.path.startsWith('trash/'))).toBe(false);
  });

  it('a removed line drawn again without a label keeps its old label; with one, takes it', async () => {
    const { store, id, world, card } = await book();
    const board = await store.createBoard(id, 'Magic');
    const [a, b] = [await card(board, 'A'), await card(board, 'B')];
    await store.setLine(id, a, b, { label: 'feeds' });
    await store.setLine(id, a, b, { gone: true });
    expect((await world()).lines).toEqual([]);
    expect(await store.setLine(id, a, b, {})).toBe('set');
    expect((await world()).lines).toEqual([{ from: a, to: b, label: 'feeds' }]);
    await store.setLine(id, a, b, { gone: true });
    await store.setLine(id, a, b, { label: 'starves' });
    expect((await world()).lines).toEqual([{ from: a, to: b, label: 'starves' }]);
  });

  it('setArea removing an area that does not exist writes nothing', async () => {
    const { store, id, row } = await book();
    const board = await store.createBoard(id, 'Magic');
    const before = await row(boardFilePath(board));
    expect(await store.setArea(id, board, 'area00000009', { gone: true })).toBe(true);
    expect(await row(boardFilePath(board))).toEqual(before);
  });

  it('a card with text and no placing yet can be trashed: its placing is written with bin trash', async () => {
    const { store, id, placing } = await book();
    await store.writeRawFile(id, CT, cardText('Salt.'));
    await store.trashCards(id, [CARD]);
    expect((await placing(CARD)).bin.v).toBe('trash');
  });

  it('moveCardToBoard puts the card in free space on the other board; lines kept', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    await card(places, 'Here', 80, 80);
    const [a, b] = [await card(magic, 'A'), await card(magic, 'B')];
    await store.setLine(id, a, b, { label: 'x' });
    const spot = freeSpot(await world(), places);
    expect(await store.moveCardToBoard(id, a, places)).toEqual(spot);
    const w = await world();
    expect(w.cards.get(a)).toMatchObject({ boardId: places, ...spot });
    expect(w.lines).toEqual([{ from: a, to: b, label: 'x' }]);
    expect(await store.moveCardToBoard(id, a, 'nothere00000')).toBe(false);
    expect(await store.moveCardToBoard(id, 'nothere00000', magic)).toBe(false);
  });

  it('moveCardToBoard with `was` leaves a card that is not where `was` says (a newer change) as it is', async () => {
    const { store, id, world, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    const a = await card(magic, 'A', 100, 100);
    expect(await store.moveCardToBoard(id, a, places, { boardId: magic, x: 300, y: 100 })).toBe(false);
    expect((await world()).cards.get(a)).toMatchObject({ boardId: magic, x: 100, y: 100 });
    expect(await store.moveCardToBoard(id, a, places, { boardId: places, x: 100, y: 100 })).toBe(false);
    expect(await store.moveCardToBoard(id, a, places, { boardId: magic, x: 100, y: 100 })).toBeTruthy();
    expect((await world()).cards.get(a)!.boardId).toBe(places);
  });

  it('writeCard keeps the stored text as a version', async () => {
    const { store, id, card } = await book();
    const board = await store.createBoard(id, 'Magic');
    const a = await card(board, 'A', 0, 0, 'First words.');
    const { meta } = await store.readCard(id, a);
    await store.writeCard(id, meta, 'Second words.');
    const versions = await store.history.listVersions(id, a);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ reason: 'writing', title: 'A', path: cardTextPath(a) });
    expect((await store.history.readVersion(versions[0]!.id))!.text).toContain('First words.');
    expect((await store.readCard(id, a)).body).toBe('Second words.');
  });

  it('writeCard refuses a card whose text file is gone', async () => {
    const { store, id, card, row } = await book();
    const board = await store.createBoard(id, 'Magic');
    const a = await card(board, 'A');
    const { meta } = await store.readCard(id, a);
    await store.trashCards(id, [a]);
    await store.deleteForGood(id, cardTextPath(a));
    await expect(store.writeCard(id, meta, 'Late words.')).rejects.toBeInstanceOf(NotFoundError);
    expect(await row(cardTextPath(a))).toBeUndefined();
  });

  it('worldWordCount counts live cards only', async () => {
    const { store, id, card } = await book();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    await card(magic, 'A', 0, 0, 'one two three');
    const b = await card(magic, 'B', 0, 0, 'four five');
    await card(places, 'C', 0, 0, 'six');
    expect(await store.worldWordCount(id)).toBe(6);
    await store.trashCards(id, [b]);
    expect(await store.worldWordCount(id)).toBe(4);
    await store.trashBoard(id, places);
    expect(await store.worldWordCount(id)).toBe(3);
  });

  it('setArea makes an area when new, changes it, removes it', async () => {
    const { store, id, world } = await book();
    const board = await store.createBoard(id, 'Magic');
    expect(await store.setArea(id, board, 'area00000001', { name: 'Shore', rect: { x: 10, y: 20, w: 300, h: 200 } })).toBe(true);
    expect((await world()).boards[0]!.areas).toEqual([{ id: 'area00000001', name: 'Shore', x: 10, y: 20, w: 300, h: 200 }]);
    expect(await store.setArea(id, board, 'area00000001', { name: 'Coast' })).toBe(true);
    expect((await world()).boards[0]!.areas[0]!.name).toBe('Coast');
    expect(await store.setArea(id, board, 'area00000001', { gone: true })).toBe(true);
    expect((await world()).boards[0]!.areas).toEqual([]);
    expect(await store.setArea(id, 'nothere00000', 'area00000001', { name: 'X' })).toBe(false);
  });

  it('setArea with `was` changes the area only while its place and size are what `was` says', async () => {
    const { store, id, world } = await book();
    const board = await store.createBoard(id, 'Magic');
    await store.setArea(id, board, 'area00000001', { name: 'Shore', rect: { x: 10, y: 20, w: 300, h: 200 } });
    expect(await store.setArea(id, board, 'area00000001', { rect: { x: 0, y: 0, w: 50, h: 50 }, was: { x: 10, y: 20, w: 300, h: 999 } })).toBe(false);
    expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 10, y: 20, w: 300, h: 200 });
    expect(await store.setArea(id, board, 'area00000009', { rect: { x: 0, y: 0, w: 50, h: 50 }, was: { x: 0, y: 0, w: 0, h: 0 } })).toBe(false);
    expect((await world()).boards[0]!.areas).toHaveLength(1);
    expect(await store.setArea(id, board, 'area00000001', { rect: { x: 0, y: 0, w: 50, h: 50 }, was: { x: 10, y: 20, w: 300, h: 200 } })).toBe(true);
    expect((await world()).boards[0]!.areas[0]).toMatchObject({ x: 0, y: 0, w: 50, h: 50 });
  });
});

describe('a card removed on another device', () => {
  it('is listed as removed and comes back as a new Idea card on the first board', async () => {
    const { store, id, row, pushed } = await fresh();
    const board = await store.createBoard(id, 'Magic');
    const c = await store.createCard(id, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0, state: 'settled' });
    await pushed(cardTextPath(c));
    expect(await store.applyCardRemoved(id, cardTextPath(c), (await row(cardTextPath(c)))!.localRev)).toBe(true);
    const removed = await store.removedFromTrash(id);
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ itemId: c, kind: 'card', title: 'Devourers' });
    const r = await store.restoreRemoved(id, removed[0]!.versionId);
    expect(r).toMatchObject({ kind: 'card', where: 'other-board', boardId: board, boardTitle: 'Magic', asNew: true });
    const w = buildWorld(await store.worldFiles(id));
    expect(w.cards.get(r!.id)).toMatchObject({ title: 'Devourers', body: 'They eat salt.', state: 'idea', boardId: board, bin: 'no' });
    expect(await store.removedFromTrash(id)).toEqual([]);
  });

  it('with no board left, comes back on a new board named Restored cards', async () => {
    const { store, id, row, pushed } = await fresh();
    const board = await store.createBoard(id, 'Magic');
    const c = await store.createCard(id, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0 });
    await pushed(cardTextPath(c));
    await store.applyCardRemoved(id, cardTextPath(c), (await row(cardTextPath(c)))!.localRev);
    await store.trashBoard(id, board);
    const [item] = await store.removedFromTrash(id);
    const r = await store.restoreRemoved(id, item!.versionId);
    expect(r).toMatchObject({ kind: 'card', where: 'new-board', boardTitle: 'Restored cards' });
  });
});

describe('a card deleted for good whose text comes back (another device pushed it back)', () => {
  it('is listed in the trash with its words, and can be restored or deleted again', async () => {
    const { store, id, row } = await fresh();
    const board = await store.createBoard(id, 'Magic');
    const c = await store.createCard(id, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0 });
    const text = (await row(cardTextPath(c)))!.text;
    await store.trashCards(id, [c]);
    await store.deleteForGood(id, cardTextPath(c));
    expect(await store.trashIndex(id)).toEqual([]);
    // The other device's copy of the text arrives; the placing still reads bin: gone.
    await store.writeRawFile(id, cardTextPath(c), text);
    const rows = await store.trashIndex(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'card', id: c, title: 'Devourers', words: 3 });
    expect(await store.readTrashText(id, cardTextPath(c))).toBe(text);
    expect(await store.restoreCard(id, c)).toMatchObject({ where: 'board', boardId: board });
    expect(buildWorld(await store.worldFiles(id)).cards.get(c)).toMatchObject({ bin: 'no', boardId: board });
    await store.trashCards(id, [c]);
    await store.deleteForGood(id, cardTextPath(c));
    await store.writeRawFile(id, cardTextPath(c), text);
    await store.deleteForGood(id, cardTextPath(c));
    expect(await row(cardTextPath(c))).toBeUndefined();
  });

  it('a card left on a board deleted for good (its text arrived after) is listed too', async () => {
    const { store, id, row } = await fresh();
    const magic = await store.createBoard(id, 'Magic');
    const places = await store.createBoard(id, 'Places');
    const c = await store.createCard(id, { boardId: magic, title: 'Late', body: 'Typed elsewhere.', x: 0, y: 0 });
    const text = (await row(cardTextPath(c)))!.text;
    const placing = (await row(cardPlacingPath(c)))!.text;
    await store.trashBoard(id, magic);
    await store.deleteForGood(id, boardFilePath(magic));
    // Another device's copy, still on the board and not in the trash, arrives.
    await store.writeRawFile(id, cardPlacingPath(c), placing.replace('"gone"', '"no"'));
    await store.writeRawFile(id, cardTextPath(c), text);
    const rows = await store.trashIndex(id);
    expect(rows.map((r) => [r.kind, r.id])).toEqual([['card', c]]);
    expect(await store.restoreCard(id, c)).toMatchObject({ where: 'other-board', boardId: places });
  });
});
