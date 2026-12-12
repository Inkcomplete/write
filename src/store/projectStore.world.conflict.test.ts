// Rule the World, Task 4: a card's conflict settled. A card has no trash copy, so the side a
// choice leaves out becomes a new card in the trash on the same board ("<title> (other device)" or
// "<title> (this device)"); “Keep other device” also keeps this device's text as a `conflict`
// version. “Keep both” puts the other device's text on the board beside the original. The
// placing file is never touched. If the left-out words cannot be kept, the conflict is not settled.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from './projectStore';
import { cardPlacingPath, cardTextPath } from '../project/paths';
import { parseCardFile, serializeCardFile } from '../world/cardFile';
import { buildWorld, isLive } from '../world/model';
import { CARD_W } from '../world/layout';

let n = 0;
afterEach(() => vi.restoreAllMocks());

async function conflicted() {
  const store = new ProjectStore(`world-conflict-${Date.now()}-${n++}`);
  await store.open();
  const id = (await store.createProject('The Salt Road', 'novel')).id;
  const board = await store.createBoard(id, 'Creatures');
  const card = await store.createCard(id, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 120, y: 200 });
  await store.placeCards(id, [{ id: card, width: 'l' }]);
  const path = cardTextPath(card);
  const row = (p: string) => store.db.files.get([id, p]);
  const first = (await row(path))!;
  await store.markPushed(id, path, first.localRev, 'r1', first.text);
  const meta = (await store.readCard(id, card)).meta;
  await store.writeCard(id, meta, 'They eat salt. Mine.');
  const theirs = serializeCardFile({ ...meta, updated: '2026-12-12T11:00:00.000Z' }, 'They eat salt. Theirs.');
  await store.recordConflict(id, path, theirs, 'r2');
  const placing = (await row(cardPlacingPath(card)))!.text;
  const world = async () => buildWorld(await store.worldFiles(id));
  const others = async () => [...(await world()).cards.values()].filter((c) => c.id !== card);
  const settle = async (choice: 'local' | 'remote' | 'both') => store.resolveConflict(id, path, choice, { localText: (await row(path))!.text, remoteRev: 'r2' });
  return { store, id, board, card, path, row, theirs, placing, world, others, settle };
}

describe('a card’s conflict settled', () => {
  it('“Keep this device”: the card holds this device’s text; the other text is a new card “Devourers (other device)” in the trash on the same board', async () => {
    const { card, path, row, placing, world, others, settle, store, id } = await conflicted();
    expect(await settle('local')).toBe('resolved');
    expect(parseCardFile((await row(path))!.text).body).toBe('They eat salt. Mine.');
    const [copy, ...more] = await others();
    expect(more).toEqual([]);
    expect(copy).toMatchObject({ title: 'Devourers (other device)', body: 'They eat salt. Theirs.', bin: 'trash', boardId: (await world()).cards.get(card)!.boardId });
    expect((await row(cardPlacingPath(card)))!.text).toBe(placing);
    expect(await store.listConflicts(id)).toEqual([]);
    expect((await store.trashIndex(id)).map((t) => [t.kind, t.title])).toEqual([['card', 'Devourers (other device)']]);
  });

  it('“Keep other device”: the card holds the other text; “Devourers (this device)” is in the trash and a conflict version is kept', async () => {
    const { store, id, card, path, row, placing, world, others, settle } = await conflicted();
    expect(await settle('remote')).toBe('resolved');
    expect(parseCardFile((await row(path))!.text).body).toBe('They eat salt. Theirs.');
    const [copy, ...more] = await others();
    expect(more).toEqual([]);
    expect(copy).toMatchObject({ title: 'Devourers (this device)', body: 'They eat salt. Mine.', bin: 'trash', boardId: (await world()).cards.get(card)!.boardId });
    const versions = await store.history.listVersions(id, card);
    const kept = await Promise.all(versions.filter((v) => v.reason === 'conflict').map(async (v) => (await store.history.readVersion(v.id))!.text));
    expect(kept.map((t) => parseCardFile(t).body)).toContain('They eat salt. Mine.');
    expect((await row(cardPlacingPath(card)))!.text).toBe(placing);
  });

  it('“Keep both”: both live, the copy beside the original at x + CARD_W[width] + 40', async () => {
    const { card, path, row, placing, world, others, settle } = await conflicted();
    expect(await settle('both')).toBe('resolved');
    expect(parseCardFile((await row(path))!.text).body).toBe('They eat salt. Mine.');
    const w = await world();
    const original = w.cards.get(card)!;
    const [copy, ...more] = await others();
    expect(more).toEqual([]);
    expect(copy).toMatchObject({ title: 'Devourers (other device)', body: 'They eat salt. Theirs.', bin: 'no', boardId: original.boardId, x: 120 + CARD_W.l + 40, y: 200 });
    expect(isLive(w, copy!) && isLive(w, original)).toBe(true);
    expect((await row(cardPlacingPath(card)))!.text).toBe(placing);
  });

  it('when the left-out words cannot be written as a card, the conflict is not settled and nothing changes', async () => {
    for (const choice of ['local', 'remote', 'both'] as const) {
      const { store, id, path, row, others } = await conflicted();
      const before = await row(path);
      const files = await store.worldFiles(id);
      const put = (store as unknown as { putFile: (...a: unknown[]) => Promise<void> }).putFile.bind(store);
      vi.spyOn(store as unknown as { putFile: (...a: unknown[]) => Promise<void> }, 'putFile').mockImplementation(async (...a) => {
        if (typeof a[1] === 'string' && a[1] !== path) throw new Error('disk full');
        return put(...a);
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await expect(store.resolveConflict(id, path, choice, { localText: before!.text, remoteRev: 'r2' }), choice).rejects.toThrow();
      vi.restoreAllMocks();
      expect(await row(path)).toEqual(before);
      expect(await store.worldFiles(id)).toEqual(files);
      expect(await others()).toEqual([]);
      expect((await store.listConflicts(id)).map((c) => c.path)).toEqual([path]);
    }
  });

  it('the card’s text gone here and “Keep this device”: the deletion stands and the other text is a card in the trash', async () => {
    const { store, id, card, path, others } = await conflicted();
    await store.db.files.delete([id, path]);
    expect(await store.resolveConflict(id, path, 'local', { localText: '', remoteRev: 'r2' })).toBe('resolved');
    expect(await store.db.files.get([id, path])).toBeUndefined();
    const [copy] = await others();
    expect(copy).toMatchObject({ title: 'Devourers (other device)', body: 'They eat salt. Theirs.', bin: 'trash' });
    expect(copy!.id).not.toBe(card);
  });
});

describe('History of a card: restoreVersion', () => {
  it('brings back a version’s text under the card’s title as it is now, keeping the current text first', async () => {
    const store = new ProjectStore(`world-restore-${Date.now()}-${n++}`);
    await store.open();
    const id = (await store.createProject('The Salt Road', 'novel')).id;
    const board = await store.createBoard(id, 'Creatures');
    const card = await store.createCard(id, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    const path = cardTextPath(card);
    const older = (await store.history.keep(id, path, serializeCardFile({ id: card, title: 'Old name', updated: '2026-12-01T10:00:00.000Z' }, 'They ate sand once.'), 'writing', 'Old name'))!;
    expect(older).not.toBeNull();
    expect(await store.restoreVersion(id, older.id)).toEqual({ kind: 'card', id: card, changed: true });
    expect(await store.readCard(id, card)).toMatchObject({ meta: { title: 'Devourers' }, body: 'They ate sand once.' });
    const versions = await store.history.listVersions(id, card);
    const before = versions.find((v) => v.reason === 'restore')!;
    expect(parseCardFile((await store.history.readVersion(before.id))!.text).body).toBe('They eat salt.');
    expect(await store.restoreVersion(id, older.id)).toEqual({ kind: 'card', id: card, changed: false });
    await store.trashCards(id, [card]);
    const another = (await store.history.keep(id, path, 'Other words.', 'writing', 'x'))!;
    expect(await store.restoreVersion(id, another.id)).toBeNull();
    expect((await store.readCard(id, card)).body).toBe('They ate sand once.');
  });
});

describe('a card’s versions in History', () => {
  it('are titled with the card’s title', async () => {
    const store = new ProjectStore(`world-title-${Date.now()}-${n++}`);
    await store.open();
    const id = (await store.createProject('The Salt Road', 'novel')).id;
    const board = await store.createBoard(id, 'Creatures');
    const card = await store.createCard(id, { boardId: board, title: 'Devourers: a note', body: 'They eat salt.', x: 80, y: 80 });
    await store.writeCard(id, (await store.readCard(id, card)).meta, 'They eat iron.', { keep: 'restore' });
    const versions = await store.history.listVersions(id, card);
    expect(versions.map((v) => v.title)).toEqual(['Devourers: a note']);
  });
});
