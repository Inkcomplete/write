// Rule the World, Task 2: the world's files through sync. A card's placing and a board are records:
// handled before the text of the book, merged field by field, never a conflict, never deleted. A
// card's text is the writer's text: carried as a story bible entry's is, a conflict when both
// devices changed it, and removed here only when another device deleted the card for good.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { S3Provider } from '../storage/s3/s3Provider';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { OfflineError, type ProjectRef, type StorageProvider } from '../storage/types';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { parseCardFile, serializeCardFile } from '../world/cardFile';
import { buildWorld } from '../world/model';
import { newBoardFile, newPlacing, parseWorldRecord, serializeWorldRecord } from '../world/records';
import { setReg } from '../world/registers';
import type { Placing } from '../world/types';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { twoDevices, type TestProvider } from './testing/syncHarness';

afterEach(() => vi.restoreAllMocks());

const BD = 'b0ard0000001';
const C1 = 'c1aaaaaaaaaa';
const C2 = 'c2aaaaaaaaaa';
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 12, h, m));
const CT = cardTextPath;
const CP = cardPlacingPath;
const BF = boardFilePath(BD);

const cardText = (id: string, body: string) => serializeCardFile({ id, title: `Card ${id.slice(0, 2)}`, updated: at(9).toISOString() }, body);
const placingText = (p: Placing) => serializeWorldRecord({ kind: 'placing', value: p });
const boardText = () => serializeWorldRecord({ kind: 'board', value: newBoardFile(BD, 'Magic', 1, at(9)) });
const placed = (id: string, x: number, y: number): Placing => ({ ...newPlacing(id, BD, at(9)), place: { v: { x, y }, at: at(9).toISOString() } });

interface Dev {
  store: ProjectStore;
  provider: StorageProvider;
}
const fileText = async (d: Dev, id: string, path: string) => (await d.store.db.files.get([id, path]))?.text;
async function placingOf(d: Dev, id: string, card: string): Promise<Placing> {
  const r = parseWorldRecord(CP(card), (await fileText(d, id, CP(card)))!);
  if (r === null || r === 'newer' || r.kind !== 'placing') throw new Error(`no placing for ${card}`);
  return r.value;
}
const putPlacing = (d: Dev, id: string, p: Placing) => d.store.writeRawFile(id, CP(p.card), placingText(p));
const world = async (d: Dev, id: string) => buildWorld(await d.store.listFiles(id));
/** A new card: its text and its placing, written here. */
async function addCard(d: Dev, id: string, card: string, body: string, x = 100, y = 100) {
  await d.store.writeRawFile(id, CT(card), cardText(card, body));
  await putPlacing(d, id, placed(card, x, y));
}

type Connect = () => Promise<StorageProvider>;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };
const storages: [string, () => Connect][] = [
  [
    'the in-memory storage',
    () => {
      const backing: MemoryBacking = new Map();
      return async () => new MemoryProvider(backing);
    },
  ],
  [
    'S3-compatible storage',
    () => {
      const s3 = createFakeS3();
      return async () => {
        const p = new S3Provider({ connection: async () => S3_CONNECTION, keys: async () => FAKE_S3_KEYS, fetch: s3.fetch, sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'Google Drive',
    () => {
      const drive = fakeDrive();
      return async () => {
        const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`world-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

/** Device A with a linked book holding a board (and card C1 unless `card` is false); device B has opened it. Both in step. */
async function devicesOver(connect: Connect, card = true) {
  const A: Dev = { store: await newStore(), provider: await connect() };
  const B: Dev = { store: await newStore(), provider: await connect() };
  const m = await A.store.createProject('The Salt Road', 'novel');
  const s = await A.store.createScene(m.id, null, 'One');
  await A.store.writeScene(m.id, s, 'The lighthouse was dark.');
  await A.store.writeRawFile(m.id, BF, boardText());
  if (card) await addCard(A, m.id, C1, 'Salt on the window.');
  const { ref } = await linkProject(A.store, A.provider, m.id);
  await openRemoteProject(B.store, B.provider, ref);
  const sync = (d: Dev) => syncOnce(d.store, d.provider, m.id);
  return { A, B, id: m.id, ref, sync };
}

for (const [name, storage] of storages) {
  describe(`over ${name}`, () => {
    it('moving a card on one device while its text is edited on another never reaches the conflict screen', async () => {
      const { A, B, id, sync } = await devicesOver(storage());
      expect(await fileText(B, id, CT(C1))).toBe(cardText(C1, 'Salt on the window.'));
      const p = await placingOf(A, id, C1);
      await putPlacing(A, id, { ...p, place: setReg(p.place, { x: 400, y: 260 }, at(10)) });
      await B.store.writeRawFile(id, CT(C1), cardText(C1, 'Salt on the window, and on the door.'));
      for (let round = 0; round < 2; round++) {
        expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      }
      for (const d of [A, B]) {
        expect((await placingOf(d, id, C1)).place.v).toEqual({ x: 400, y: 260 });
        expect(parseCardFile((await fileText(d, id, CT(C1)))!).body).toBe('Salt on the window, and on the door.');
        expect(await d.store.listConflicts(id)).toEqual([]);
      }
    });

    it('two devices adding cards to one board both keep their cards', async () => {
      const { A, B, id, sync } = await devicesOver(storage(), false);
      await addCard(A, id, C1, 'Salt.', 100, 100);
      await addCard(B, id, C2, 'Pepper.', 400, 100);
      expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      for (const d of [A, B]) {
        const w = await world(d, id);
        expect([...w.cards.values()].map((c) => [c.id, c.boardId, c.x])).toEqual([
          [C1, BD, 100],
          [C2, BD, 400],
        ]);
        expect(w.unplaced).toEqual([]);
        expect(await d.store.listConflicts(id)).toEqual([]);
      }
    });

    it('a line removed here is not brought back by the other device’s older copy', async () => {
      const { A, B, id, sync } = await devicesOver(storage());
      await addCard(A, id, C2, 'Pepper.', 400, 100);
      const p = await placingOf(A, id, C1);
      await putPlacing(A, id, { ...p, lines: { [C2]: { label: 'feeds', gone: false, at: at(10).toISOString() } } });
      await sync(A);
      await sync(B);
      expect((await world(B, id)).lines).toEqual([{ from: C1, to: C2, label: 'feeds' }]);
      // A removes the line; B, not having seen that, changes the card's state over its own copy.
      const a = await placingOf(A, id, C1);
      await putPlacing(A, id, { ...a, lines: { [C2]: { label: 'feeds', gone: true, at: at(10, 5).toISOString() } } });
      const b = await placingOf(B, id, C1);
      await putPlacing(B, id, { ...b, state: setReg(b.state, 'settled' as const, at(10, 6)) });
      await sync(A);
      expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      await sync(A);
      for (const d of [A, B]) {
        const w = await world(d, id);
        expect(w.lines).toEqual([]);
        expect(w.cards.get(C1)!.state).toBe('settled');
        expect(await d.store.listConflicts(id)).toEqual([]);
      }
    });
  });
}

describe('a card’s text', () => {
  it('both devices edit one card’s text: a conflict, as for a story bible entry', async () => {
    const { A, B, id, sync } = await devicesOver(storage0());
    await A.store.writeRawFile(id, CT(C1), cardText(C1, 'Salt on the window.\n\nA.'));
    await B.store.writeRawFile(id, CT(C1), cardText(C1, 'Salt on the window.\n\nB.'));
    await sync(A);
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 1 });
    expect((await B.store.listConflicts(id)).map((c) => c.path)).toEqual([CT(C1)]);
    expect((await B.store.listConflicts(id))[0]!.remoteText).toBe(cardText(C1, 'Salt on the window.\n\nA.'));
  });

  it('Review Focus 1: text and placing in different passes', async () => {
    const all = await twoDevices(1);
    const { A, B, id, ref, sync } = all;
    await A.store.writeRawFile(id, BF, boardText());
    await sync(A);
    await sync(B);
    // The text alone reaches the storage (another device's pass cut off between the two files).
    await A.provider.write(ref, CT(C1), cardText(C1, 'Salt.'), null);
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    const first = await world(B, id);
    expect(first.unplaced).toEqual([C1]);
    expect(first.cards.get(C1)!.boardId).toBeNull();
    expect(await fileText(B, id, CP(C1))).toBeUndefined();
    expect([...all.backing.get(ref.id)!.files.keys()]).not.toContain(CP(C1));
    // The placing follows.
    await A.provider.write(ref, CP(C1), placingText(placed(C1, 300, 200)), null);
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    const second = await world(B, id);
    expect(second.unplaced).toEqual([]);
    expect(second.cards.get(C1)).toMatchObject({ boardId: BD, x: 300, y: 200, bin: 'no' });
  });
});

/** The in-memory storage, as a connector of its own. */
function storage0(): Connect {
  return storages[0]![1]();
}

describe('deleted for good elsewhere', () => {
  /** A deletes C1 for good: its placing says `bin: gone` (synced), its text file is gone from A and from the storage. */
  async function deletedOnA() {
    const all = await devicesOver(storage0());
    const { A, id, ref, sync } = all;
    const p = await placingOf(A, id, C1);
    await putPlacing(A, id, { ...p, bin: setReg(p.bin, 'gone' as const, at(11)) });
    await sync(A);
    const listed = (await A.provider.list(ref)).find((f) => f.path === CT(C1))!;
    await A.provider.remove(ref, CT(C1), listed.revision);
    await A.store.db.files.delete([id, CT(C1)]);
    return all;
  }

  it('a clean, synced card here is removed, its text kept as a “remote-delete” version, its placing kept', async () => {
    const { A, B, id, ref, sync } = await deletedOnA();
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await fileText(B, id, CT(C1))).toBeUndefined();
    const [v] = await B.store.history.listVersions(id, C1);
    expect(v).toMatchObject({ reason: 'remote-delete', path: CT(C1) });
    expect((await B.store.history.readVersion(v!.id))!.text).toBe(cardText(C1, 'Salt on the window.'));
    expect((await placingOf(B, id, C1)).bin.v).toBe('gone');
    expect((await A.provider.list(ref)).map((f) => f.path)).toContain(CP(C1));
    expect((await A.provider.list(ref)).map((f) => f.path)).not.toContain(CT(C1));
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
  });

  it('a card changed here and not yet pushed keeps its text, pushes it back, and the other device gets it again', async () => {
    const { A, B, id, ref, sync } = await deletedOnA();
    await B.store.writeRawFile(id, CT(C1), cardText(C1, 'Salt on the window. Kept.'));
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    expect(parseCardFile((await fileText(B, id, CT(C1)))!).body).toBe('Salt on the window. Kept.');
    expect((await A.provider.read(ref, CT(C1))).text).toBe(cardText(C1, 'Salt on the window. Kept.'));
    await sync(A);
    expect(parseCardFile((await fileText(A, id, CT(C1)))!).body).toBe('Salt on the window. Kept.');
    // Its placing still says deleted for good: a card with text and that placing is in the trash's reach, not on a board.
    const card = (await world(A, id)).cards.get(C1)!;
    expect(card.bin).toBe('gone');
  });

  it('a card whose placing does not say deleted for good is pushed back, as any file the storage lost', async () => {
    const { A, B, id, ref, sync } = await devicesOver(storage0());
    const listed = (await A.provider.list(ref)).find((f) => f.path === CT(C1))!;
    await A.provider.remove(ref, CT(C1), listed.revision);
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    expect(await fileText(B, id, CT(C1))).toBe(cardText(C1, 'Salt on the window.'));
    expect((await A.provider.read(ref, CT(C1))).text).toBe(cardText(C1, 'Salt on the window.'));
    expect(await B.store.history.listVersions(id, C1)).toEqual([]);
    void A;
  });
});

describe('world records', () => {
  it('Review Focus 3: a change made on the device whose clock is three hours behind is the one both hold', async () => {
    const { A, B, id, sync } = await devicesOver(storage0());
    const a = await placingOf(A, id, C1);
    await putPlacing(A, id, { ...a, state: setReg(a.state, 'settled' as const, at(10)) });
    await sync(A);
    await sync(B);
    const b = await placingOf(B, id, C1);
    expect(b.state.v).toBe('settled');
    await putPlacing(B, id, { ...b, state: setReg(b.state, 'question' as const, at(7)) });
    await sync(B);
    await sync(A);
    for (const d of [A, B]) expect((await placingOf(d, id, C1)).state.v).toBe('question');
  });

  it('a world record in a newer format is left alone: neither merged nor written over, on either side', async () => {
    const { A, B, id, ref, sync } = await devicesOver(storage0());
    const later = placingText(placed(C1, 9, 9)).replace('"formatVersion": 1', '"formatVersion": 2');
    // In the storage, while B has a change of its own.
    const listed = (await A.provider.list(ref)).find((f) => f.path === CP(C1))!;
    await A.provider.write(ref, CP(C1), later, listed.revision);
    const b = await placingOf(B, id, C1);
    const mine = placingText({ ...b, width: setReg(b.width, 'l' as const, at(10)) });
    await B.store.writeRawFile(id, CP(C1), mine);
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await sync(B)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect((await A.provider.read(ref, CP(C1))).text).toBe(later);
    expect(await fileText(B, id, CP(C1))).toBe(mine);
    // Here, while the storage's copy changes: A's own newer copy is kept and nothing is pushed over the storage's.
    const C = await devicesOver(storage0());
    const laterHere = placingText(placed(C1, 7, 7)).replace('"formatVersion": 1', '"formatVersion": 2');
    await C.A.store.writeRawFile(C.id, CP(C1), laterHere);
    const cb = await placingOf(C.B, C.id, C1);
    const theirs = placingText({ ...cb, state: setReg(cb.state, 'settled' as const, at(10)) });
    await C.B.store.writeRawFile(C.id, CP(C1), theirs);
    await C.sync(C.B);
    expect(await C.sync(C.A)).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(await fileText(C.A, C.id, CP(C1))).toBe(laterHere);
    expect((await C.A.provider.read(C.ref, CP(C1))).text).toBe(theirs);
    expect(await C.A.store.listConflicts(C.id)).toEqual([]);
  });

  it('a record the storage lost is put back', async () => {
    const all = await twoDevices(1);
    const { A, B, id, ref, sync, backing } = all;
    await A.store.writeRawFile(id, BF, boardText());
    await addCard(A, id, C1, 'Salt.');
    await sync(A);
    await sync(B);
    backing.get(ref.id)!.files.delete(CP(C1));
    backing.get(ref.id)!.files.delete(BF);
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    expect(backing.get(ref.id)!.files.get(CP(C1))?.text).toBe(placingText(placed(C1, 100, 100)));
    expect(backing.get(ref.id)!.files.get(BF)?.text).toBe(boardText());
  });

  it('a record that fails to write fails the pass as a text file would, and still waits to go', async () => {
    const all = await twoDevices(1);
    const { A, id, sync } = all;
    await A.store.writeRawFile(id, BF, boardText());
    await sync(A);
    (A.provider as TestProvider).hook = (op, path) => {
      if (op === 'write' && path === BF) throw new OfflineError('offline');
    };
    const board = serializeWorldRecord({ kind: 'board', value: { ...newBoardFile(BD, 'Magic', 1, at(9)), name: { v: 'Magic system', at: at(10).toISOString() } } });
    await A.store.writeRawFile(id, BF, board);
    const result = await sync(A);
    expect(result.outcome).not.toBe('ok');
    expect(await A.store.db.files.get([id, BF])).toMatchObject({ text: board, dirty: true });
    (A.provider as TestProvider).hook = null;
    expect(await sync(A)).toMatchObject({ outcome: 'ok' });
    expect(await A.store.db.files.get([id, BF])).toMatchObject({ dirty: false });
  });

  it('a removal noted for a world record is dropped: nothing is removed from the storage', async () => {
    const all = await twoDevices(1);
    const { A, id, ref, sync, backing } = all;
    await A.store.writeRawFile(id, BF, boardText());
    await sync(A);
    const rev = backing.get(ref.id)!.files.get(BF)!.revision;
    await A.store.db.files.delete([id, BF]);
    await A.store.db.tombstones.put({ projectId: id, path: BF, remoteRev: rev });
    expect(await sync(A)).toMatchObject({ outcome: 'ok' });
    expect(backing.get(ref.id)!.files.get(BF)?.text).toBe(boardText());
    expect(await A.store.db.tombstones.get([id, BF])).toBeUndefined();
    expect(await fileText(A, id, BF)).toBe(boardText());
  });

  it('opening the book on a new device brings its world; a record that cannot be fetched never stops the book from opening', async () => {
    const all = await twoDevices(1);
    const { A, id, ref, sync, backing } = all;
    await A.store.writeRawFile(id, BF, boardText());
    await addCard(A, id, C1, 'Salt.');
    await sync(A);
    const C: Dev = { store: await newStore(), provider: new MemoryProvider(backing) };
    const failing = new MemoryProvider(backing);
    const read = failing.read.bind(failing);
    failing.read = async (project: ProjectRef, path: string) => {
      if (path === CP(C1)) throw new Error('the storage could not send this file');
      return read(project, path);
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const D: Dev = { store: await newStore(), provider: failing };
    await openRemoteProject(C.store, C.provider, ref);
    expect((await world(C, id)).cards.get(C1)).toMatchObject({ boardId: BD, x: 100 });
    await openRemoteProject(D.store, D.provider, ref);
    expect(await fileText(D, id, CT(C1))).toBe(cardText(C1, 'Salt.'));
    expect(await fileText(D, id, CP(C1))).toBeUndefined();
    expect(await syncOnce(D.store, new MemoryProvider(backing), id)).toMatchObject({ outcome: 'ok' });
    expect(await fileText(D, id, CP(C1))).toBe(placingText(placed(C1, 100, 100)));
  });
});
