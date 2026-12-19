// Plotris storylines: the board's records and a device still on the build before them. Its
// providers list manuscript/, bible/, trash/, notes/, images/, stats/, shares/ and world/ only, and
// it runs the sync engine of that build, frozen in ./testing/engineBeforePlot.ts. Such a device
// opens and syncs the book's text (and its world) as before, and neither lists, pulls, changes nor
// removes a file under plot/. Run over every storage. What is not the previous build's here: the
// store. The last case is the known limit, measured: a tab of the older build on a device where
// this build has already saved the board shares the database, and so holds files it cannot send.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { S3Provider } from '../storage/s3/s3Provider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef, StorageProvider } from '../storage/types';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { inPlotFolder, trashPath } from '../project/paths';
import { linkProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforePlot';

/** The folder list of the build before this step (SYNCED_FOLDERS before the storyline board). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats', 'shares', 'world'] as const;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
/** Each storage, and whether a provider with the older folder list refuses a path under plot/ (the folder and the in-memory provider write any path they are given). */
const storages: [string, () => Connect, { refusesPlot: boolean }][] = [
  [
    'the in-memory storage',
    () => {
      const backing: MemoryBacking = new Map();
      /** The in-memory provider has no folder list of its own: an older build's is laid over its listing. */
      class OlderMemory extends MemoryProvider {
        override async list(project: ProjectRef) {
          return (await super.list(project)).filter((f) => !inPlotFolder(f.path));
        }
      }
      return async (folders) => (folders ? new OlderMemory(backing) : new MemoryProvider(backing));
    },
    { refusesPlot: false },
  ],
  [
    'a local folder',
    () => {
      const { root } = createFakeDirectory();
      return async (folders) => {
        let saved: DirectoryHandleLike | null = null;
        const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) }, folders });
        await p.connect();
        return p;
      };
    },
    { refusesPlot: false },
  ],
  [
    'S3-compatible storage',
    () => {
      const s3 = createFakeS3();
      return async (folders) => {
        const p = new S3Provider({ connection: async () => S3_CONNECTION, keys: async () => FAKE_S3_KEYS, fetch: s3.fetch, sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
    { refusesPlot: true },
  ],
  [
    'Google Drive',
    () => {
      const drive = fakeDrive();
      return async (folders) => {
        const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
    { refusesPlot: true },
  ],
  [
    'OneDrive',
    () => {
      const graph = fakeGraph();
      return async (folders) => {
        const p = new OneDriveProvider(graph.auth(), (input, init) => graph.fetch(input, init), { sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
    { refusesPlot: true },
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`plot-older-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

/** Writes a board of two columns, a storyline and two happenings into a book, on this build's store. */
async function writeBoard(store: ProjectStore, id: string) {
  const c1 = await store.addPlotColumn(id, { name: 'Opening' });
  const c2 = await store.addPlotColumn(id, { name: 'The siege' });
  const s = await store.addStoryline(id, { name: 'Mira' });
  const h = await store.addHappening(id, { columnId: c1, storylineId: s, title: 'Leaves home', text: 'At dawn.' });
  await store.addHappening(id, { columnId: c2, storylineId: s, title: 'Returns' });
  return { c1, c2, s, h };
}

/** Every file under plot/ in the storage, as today's build sees it: revision and text. */
async function plotFiles(connect: Connect, ref: ProjectRef): Promise<Map<string, { revision: string; text: string }>> {
  const p = await connect();
  const out = new Map<string, { revision: string; text: string }>();
  for (const { path } of (await p.list(ref)).filter((f) => inPlotFolder(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1))) out.set(path, await p.read(ref, path));
  return out;
}
const localPlot = async (store: ProjectStore, id: string) => (await store.filePaths(id)).filter(inPlotFolder).sort();

describe('the storyline board and a device on the build before it', () => {
  it('the frozen engine is the one from before the board: it knows no rule for it', async () => {
    const source = (await import('./testing/engineBeforePlot?raw')).default as string;
    expect(source).not.toMatch(/isPlotRecordPath|inPlotFolder|plotSnapshot|saveMergedPlot|handlePlotRecord|syncPlotRecords|mergePlotRecord|parsePlotRecord/);
    expect(source).toContain('syncWorldRecords');
  });

  for (const [name, storage, { refusesPlot }] of storages) {
    it(`over ${name}: the older device opens and syncs the text; no file under plot/ is listed, pulled, changed or removed`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('The Salt Road', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      await A.writeScene(m.id, s2, 'The ferry left.');
      await writeBoard(A, m.id);
      const today = await connect();
      const { ref, result } = await linkProject(A, today, m.id);
      expect(result.outcome).toBe('ok');
      const stored = await plotFiles(connect, ref);
      expect(stored.size).toBe(5);

      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      expect((await old.list(ref)).filter((f) => f.path.startsWith('plot'))).toEqual([]);
      await before.openRemoteProject(B, old, ref);
      expect(await localPlot(B, m.id)).toEqual([]);
      expect((await B.readScene(m.id, s1.id)).body).toBe('The lighthouse was dark.');

      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      await B.trash(m.id, s2.id);
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      expect(await plotFiles(connect, ref)).toEqual(stored);
      expect((await today.list(ref)).some((f) => f.path === trashPath(s2.id, 'md'))).toBe(true);
      expect(await localPlot(B, m.id)).toEqual([]);
      expect(await B.listConflicts(m.id)).toEqual([]);
      void refusesPlot;
    });

    it(`over ${name}: a device on this build and an older one take turns; every file under plot/ and the text survive`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('The Salt Road', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      await before.openRemoteProject(B, old, ref);

      const board = await writeBoard(A, m.id);
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await B.createScene(m.id, null, 'Two');
      await B.writeScene(m.id, s2, 'The ferry left.');
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      for (let round = 1; round <= 3; round++) {
        await A.editHappening(m.id, board.h, { text: `At dawn, ${round}.` });
        await A.renameStoryline(m.id, board.s, `Mira ${round}`);
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      }
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      const stored = await plotFiles(connect, ref);
      expect(stored.size).toBe(5);
      for (const [path, { text }] of stored) expect(text, path).toBe((await A.db.files.get([m.id, path]))!.text);
      for (const store of [A, B]) {
        expect((await store.readScene(m.id, s1.id)).body).toBe('The lighthouse was lit.');
        expect((await store.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      }
      expect(await localPlot(B, m.id)).toEqual([]);
    });

    it(`known limit, over ${name}: an older version open in another tab of this device (the same database) ${refusesPlot ? 'cannot finish a pass while a board file waits; the scenes still go, nothing is lost, and this build’s tab finishes the job' : 'sends the board files itself, as text, and all is well'}`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('The Salt Road', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      await writeBoard(A, m.id);
      await A.writeScene(m.id, s1, 'The lighthouse was lit.');
      const old = await connect(OLD_FOLDERS);
      const pass = () => before.syncOnce(A, old, m.id).then((r) => r.outcome, (e: Error) => e.message);
      const ALL = await localPlot(A, m.id);
      if (refusesPlot) {
        for (let i = 0; i < 2; i++) expect(await pass()).toMatch(/^Invalid path: "plot\//);
        expect((await today.read(ref, `manuscript/${s1.id}.md`)).text).toContain('The lighthouse was lit.');
        expect([...(await plotFiles(connect, ref)).keys()]).toEqual([]);
      } else {
        expect(await pass()).toBe('ok');
        expect([...(await plotFiles(connect, ref)).keys()]).toEqual(ALL);
      }
      expect(await localPlot(A, m.id)).toEqual(ALL);
      expect(await A.listConflicts(m.id)).toEqual([]);
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
      const stored = await plotFiles(connect, ref);
      expect([...stored.keys()]).toEqual(ALL);
      for (const path of ALL) expect(stored.get(path)!.text, path).toBe((await A.db.files.get([m.id, path]))!.text);
    });

    if (refusesPlot)
      it(`known limit, over ${name}: once the board is in the storage, every pass of an older tab of this device fails, and the book's project.json waits for this build`, async () => {
        const connect = storage();
        const A = await newStore();
        const m = await A.createProject('The Salt Road', 'novel');
        await A.createScene(m.id, null, 'One');
        const today = await connect();
        const { ref } = await linkProject(A, today, m.id);
        await writeBoard(A, m.id);
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
        const ALL = await localPlot(A, m.id);
        expect([...(await plotFiles(connect, ref)).keys()]).toEqual(ALL);
        // The older tab (same database) adds a scene; its passes never finish.
        const s2 = await A.createScene(m.id, null, 'Two');
        const old = await connect(OLD_FOLDERS);
        for (let i = 0; i < 3; i++) expect(await before.syncOnce(A, old, m.id).then((r) => r.outcome, (e: Error) => e.message)).toMatch(/^Invalid path: "plot\//);
        expect((await today.read(ref, 'project.json')).text).not.toContain(s2.id);
        expect(await localPlot(A, m.id)).toEqual(ALL);
        // This build's tab (after a reload) sends it.
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        expect((await today.read(ref, 'project.json')).text).toContain(s2.id);
        expect([...(await plotFiles(connect, ref)).keys()]).toEqual(ALL);
      });
  }
});
