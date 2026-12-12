// Rule the World, Task 2: the world's files in the store as sync sees them. A placing or a board
// file is merged by rule, never a conflict, never kept in History and never deleted; a card's text
// is the writer's text: kept in History, a conflict like an entry's, and removed only when another
// device deleted the card for good, keeping its text as a version first.
import { describe, expect, it, vi } from 'vitest';
import { ProjectStore } from './projectStore';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';
import { newBoardFile, newPlacing, serializeWorldRecord } from '../world/records';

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
    // A card is not an item of the trash list: it is not offered as a scene to restore.
    expect(await store.removedFromTrash(id)).toEqual([]);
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

describe('a card’s conflict settled', () => {
  it('“Keep this device” keeps the other device’s text in the card’s History (no trash copy is made of a card)', async () => {
    const { store, id, row, pushed } = await fresh();
    await store.writeRawFile(id, CT, cardText('Salt on the window.'));
    await pushed(CT);
    await store.writeRawFile(id, CT, cardText('Salt on the window. Mine.'));
    await store.recordConflict(id, CT, cardText('Salt on the window. Theirs.'), 'r2');
    expect(await store.resolveConflict(id, CT, 'local', { localText: (await row(CT))!.text, remoteRev: 'r2' })).toBe('resolved');
    expect((await row(CT))!.text).toBe(cardText('Salt on the window. Mine.'));
    const versions = await store.history.listVersions(id, CARD);
    const texts = await Promise.all(versions.map(async (v) => (await store.history.readVersion(v.id))!.text));
    expect(texts).toContain(cardText('Salt on the window. Theirs.'));
    expect((await store.filePaths(id)).filter((p) => p.startsWith('trash/'))).toEqual([]);
  });

  it('“Keep other device” keeps this device’s text in the card’s History first', async () => {
    const { store, id, row, pushed } = await fresh();
    await store.writeRawFile(id, CT, cardText('Salt on the window.'));
    await pushed(CT);
    await store.writeRawFile(id, CT, cardText('Salt on the window. Mine.'));
    await store.recordConflict(id, CT, cardText('Salt on the window. Theirs.'), 'r2');
    expect(await store.resolveConflict(id, CT, 'remote', { localText: (await row(CT))!.text, remoteRev: 'r2' })).toBe('resolved');
    expect((await row(CT))!.text).toBe(cardText('Salt on the window. Theirs.'));
    const versions = await store.history.listVersions(id, CARD);
    const texts = await Promise.all(versions.map(async (v) => (await store.history.readVersion(v.id))!.text));
    expect(texts).toContain(cardText('Salt on the window. Mine.'));
  });
});
