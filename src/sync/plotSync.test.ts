// Plotris storylines: the board's records through sync. Each is merged per item and per field,
// never a conflict, never deleted; what clashed is said in a sentence for "Needs your attention".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { S3Provider } from '../storage/s3/s3Provider';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import type { StorageProvider } from '../storage/types';
import { happeningPath as happeningPathOf, inPlotFolder } from '../project/paths';
import { buildPlot, cellOf } from '../plot/model';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { twoDevices } from './testing/syncHarness';

afterEach(() => vi.restoreAllMocks());

type Connect = () => Promise<StorageProvider>;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };
const storages: [string, () => Connect][] = [
  ['the in-memory storage', () => {
    const backing: MemoryBacking = new Map();
    return async () => new MemoryProvider(backing);
  }],
  ['a local folder', () => {
    const { root } = createFakeDirectory();
    return async () => {
      let saved: DirectoryHandleLike | null = null;
      const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) } });
      await p.connect();
      return p;
    };
  }],
  ['S3-compatible storage', () => {
    const s3 = createFakeS3();
    return async () => {
      const p = new S3Provider({ connection: async () => S3_CONNECTION, keys: async () => FAKE_S3_KEYS, fetch: s3.fetch, sleep: async () => {} });
      await p.connect();
      return p;
    };
  }],
  ['Google Drive', () => {
    const drive = fakeDrive();
    return async () => {
      const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
      await p.connect();
      return p;
    };
  }],
  ['OneDrive', () => {
    const graph = fakeGraph();
    return async () => {
      const p = new OneDriveProvider(graph.auth(), (input, init) => graph.fetch(input, init), { sleep: async () => {} });
      await p.connect();
      return p;
    };
  }],
];

let n = 0;
async function newStore() {
  const store = new ProjectStore(`plot-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}
const plotOf = async (store: ProjectStore, id: string) => buildPlot(await store.plotFiles(id));
const sortedFiles = async (store: ProjectStore, id: string) => JSON.stringify((await store.plotFiles(id)).sort((a, b) => (a.path < b.path ? -1 : 1)));

describe('the storyline board through sync', () => {
  for (const [name, storage] of storages) {
    it(`over ${name}: the board goes to the storage, a second device opens it, and its change comes back`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('The Salt Road', 'novel');
      const c = await A.addPlotColumn(m.id, { name: 'Opening' });
      const s = await A.addStoryline(m.id, { name: 'Mira' });
      const h = await A.addHappening(m.id, { columnId: c, storylineId: s, title: 'Leaves home' });
      const pa = await connect();
      const { ref, result } = await linkProject(A, pa, m.id);
      expect(result.outcome).toBe('ok');
      expect((await pa.list(ref)).filter((f) => inPlotFolder(f.path))).toHaveLength(3);
      const B = await newStore();
      const pb = await connect();
      await openRemoteProject(B, pb, ref);
      expect((await plotOf(B, m.id)).happenings.get(h)?.title).toBe('Leaves home');
      await B.editHappening(m.id, h, { text: 'At dawn.' });
      expect(await syncOnce(B, pb, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await syncOnce(A, pa, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect((await plotOf(A, m.id)).happenings.get(h)?.text).toBe('At dawn.');
      expect(await syncOnce(A, pa, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
    });
  }

  async function shared() {
    const t = await twoDevices(1);
    const c1 = await t.A.store.addPlotColumn(t.id, { name: 'Opening' });
    const c2 = await t.A.store.addPlotColumn(t.id, { name: 'The crossing' });
    const s = await t.A.store.addStoryline(t.id, { name: 'Mira' });
    const h = await t.A.store.addHappening(t.id, { columnId: c1, storylineId: s, title: 'Leaves home', text: 'At dawn.' });
    await t.sync(t.A);
    await t.sync(t.B);
    expect(await sortedFiles(t.B.store, t.id)).toBe(await sortedFiles(t.A.store, t.id));
    return { ...t, c1, c2, s, h };
  }
  const settle = async (t: Awaited<ReturnType<typeof shared>>) => {
    for (let i = 0; i < 2; i++) {
      await t.sync(t.A);
      await t.sync(t.B);
    }
    expect(await sortedFiles(t.B.store, t.id)).toBe(await sortedFiles(t.A.store, t.id));
  };

  it('the same happening changed on two devices keeps both texts and says so; no conflict', async () => {
    const t = await shared();
    await t.A.store.editHappening(t.id, t.h, { text: 'At dawn, alone.' });
    await t.B.store.editHappening(t.id, t.h, { text: 'In the rain.' });
    await t.sync(t.A);
    const r = await t.sync(t.B);
    expect(r).toMatchObject({ outcome: 'ok', conflicts: 0 });
    expect(r.clashes).toEqual(['The happening “Leaves home” was changed on both devices. It now holds both versions.']);
    await settle(t);
    expect((await plotOf(t.A.store, t.id)).happenings.get(t.h)?.text).toBe('At dawn, alone.\n\nIn the rain.');
    expect(await t.A.store.listConflicts(t.id)).toEqual([]);
  });

  it('a device that never touched a happening takes the other device\'s copy, however many edits it had', async () => {
    const t = await shared();
    await settle(t);
    for (let i = 1; i <= 40; i++) await t.A.store.editHappening(t.id, t.h, { text: `Draft ${i}: at dawn${'.'.repeat(i)}` });
    await t.sync(t.A);
    const r = await t.sync(t.B);
    expect(r.clashes).toEqual([]);
    expect((await plotOf(t.B.store, t.id)).happenings.get(t.h)?.text).toBe(`Draft 40: at dawn${'.'.repeat(40)}`);
  });

  it('a happening removed on both devices, one after an edit, stays removed and nothing is said', async () => {
    const t = await shared();
    await settle(t);
    await t.A.store.editHappening(t.id, t.h, { title: 'Leaves home at last' });
    await t.A.store.removeHappening(t.id, t.h);
    await t.B.store.removeHappening(t.id, t.h);
    const a = await t.sync(t.A);
    const b = await t.sync(t.B);
    expect([...a.clashes, ...b.clashes]).toEqual([]);
    await settle(t);
    for (const d of [t.A, t.B]) expect((await plotOf(d.store, t.id)).happenings.has(t.h)).toBe(false);
  });

  it('a storyline removed on one device and renamed on the other comes back, and says so', async () => {
    const t = await shared();
    await t.A.store.removeStoryline(t.id, t.s);
    await t.B.store.renameStoryline(t.id, t.s, 'Mira Vell');
    await t.sync(t.A);
    const r = await t.sync(t.B);
    expect(r.clashes).toEqual(['Storyline “Mira Vell” was removed on the other device but changed on this one, so it was kept.']);
    await settle(t);
    expect((await plotOf(t.A.store, t.id)).storylines.map((x) => x.name)).toEqual(['Mira Vell']);
  });

  it('a column removed on one device while the other adds a happening to it: the column comes back, nothing lost', async () => {
    const t = await shared();
    await t.A.store.removePlotColumn(t.id, t.c2);
    const added = await t.B.store.addHappening(t.id, { columnId: t.c2, storylineId: t.s, title: 'Crosses' });
    await settle(t);
    const p = await plotOf(t.A.store, t.id);
    expect(p.columns.map((c) => c.name)).toEqual(['Opening', 'The crossing']);
    expect(p.happenings.get(added)?.columnId).toBe(t.c2);
  });

  it('two devices adding and reordering at once never lose an item', async () => {
    const t = await shared();
    const a = await t.A.store.addHappening(t.id, { columnId: t.c1, storylineId: t.s, title: 'From A', index: 0 });
    const b = await t.B.store.addHappening(t.id, { columnId: t.c1, storylineId: t.s, title: 'From B', index: 0 });
    const ca = await t.A.store.addPlotColumn(t.id, { name: 'A’s column', index: 0 });
    const cb = await t.B.store.addPlotColumn(t.id, { name: 'B’s column', index: 0 });
    await t.A.store.movePlotColumn(t.id, t.c2, 0);
    await t.B.store.moveHappening(t.id, t.h, { columnId: t.c1, storylineId: t.s, index: 0 });
    await settle(t);
    const p = await plotOf(t.A.store, t.id);
    expect(new Set(cellOf(p, t.s, t.c1).map((x) => x.id))).toEqual(new Set([a, b, t.h]));
    expect(cellOf(p, t.s, t.c1)[0]!.id).toBe(t.h);
    expect(new Set(p.columns.map((c) => c.id))).toEqual(new Set([t.c1, t.c2, ca, cb]));
    expect(p.columns[0]!.id).toBe(t.c2);
  });

  it('a removed happening is not pushed back, and Undo on another device brings it back everywhere', async () => {
    const t = await shared();
    await t.A.store.removeHappening(t.id, t.h);
    await settle(t);
    expect((await plotOf(t.B.store, t.id)).happenings.has(t.h)).toBe(false);
    await t.B.store.restoreHappening(t.id, t.h);
    await settle(t);
    expect((await plotOf(t.A.store, t.id)).happenings.has(t.h)).toBe(true);
  });

  it('a storage copy too long for this version to read is left alone, not written over', async () => {
    const t = await shared();
    await settle(t);
    const path = happeningPathOf(t.h);
    const files = t.remoteFiles() as Map<string, { text: string; revision: string }>;
    const held = files.get(path)!;
    const long = held.text.replace('"At dawn."', JSON.stringify(`At dawn. ${'Long. '.repeat(40_000)}`));
    files.set(path, { text: long, revision: `${held.revision}-long` });
    await t.A.store.editHappening(t.id, t.h, { title: 'Leaves home at last' });
    await t.sync(t.A);
    expect(files.get(path)!.text).toBe(long);
    // A device whose copy is clean keeps its own readable copy too.
    await t.sync(t.B);
    expect(files.get(path)!.text).toBe(long);
    expect((await plotOf(t.B.store, t.id)).happenings.get(t.h)?.text).toBe('At dawn.');
  });

  it('two devices carrying the same old grid over apart have nothing to resolve', async () => {
    const t = await twoDevices(1);
    const line = await t.A.store.addPlotLine(t.id, 'Debt');
    await t.A.store.setCell(t.id, t.metas[0]!.id, line.id, 'Owes the ferryman.');
    await t.sync(t.A);
    await t.sync(t.B);
    expect(await t.A.store.carryOverPlotGrid(t.id)).toBe(true);
    expect(await t.B.store.carryOverPlotGrid(t.id)).toBe(true);
    await t.sync(t.A);
    const r = await t.sync(t.B);
    expect(r).toMatchObject({ outcome: 'ok', conflicts: 0, clashes: [] });
    expect(await sortedFiles(t.B.store, t.id)).toBe(await sortedFiles(t.A.store, t.id));
    expect(await t.sync(t.A)).toMatchObject({ pushed: 0, pulled: 0 });
  });
});
