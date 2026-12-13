// Rule the World, Task 2 (constraint 1, D3): the world's files and a device still on the build
// before them. Its providers list manuscript/, bible/, trash/, notes/, images/, stats/ and shares/
// only, and it runs the sync engine of that build, frozen in ./testing/engineBeforeWorld.ts. Such a
// device opens and syncs the book's text as before, and neither lists, pulls, changes nor removes a
// world file. Run over every storage. What is not the previous build's here: the store.
// The last case is the known limit, measured: a tab of the older build on a device where this
// build has already saved world files shares the database, and so holds files it cannot send.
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
import { boardFilePath, cardPlacingPath, cardTextPath, inWorldFolder, trashPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';
import { newBoardFile, newPlacing, serializeWorldRecord } from '../world/records';
import { setReg } from '../world/registers';
import type { Placing } from '../world/types';
import { linkProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforeWorld';

/** The folder list of the build before this step (SYNCED_FOLDERS before Rule the World). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats', 'shares'] as const;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
/** Each storage, and whether a provider with the older folder list refuses a path under world/ (the folder and the in-memory provider write any path they are given). */
const storages: [string, () => Connect, { refusesWorld: boolean }][] = [
  [
    'the in-memory storage',
    () => {
      const backing: MemoryBacking = new Map();
      /** The in-memory provider has no folder list of its own: an older build's is laid over its listing. */
      class OlderMemory extends MemoryProvider {
        override async list(project: ProjectRef) {
          return (await super.list(project)).filter((f) => !inWorldFolder(f.path));
        }
      }
      return async (folders) => (folders ? new OlderMemory(backing) : new MemoryProvider(backing));
    },
    { refusesWorld: false },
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
    { refusesWorld: false },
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
    { refusesWorld: true },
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
    { refusesWorld: true },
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
    { refusesWorld: true },
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`world-older-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const BD = 'b0ard0000001';
const C1 = 'c1aaaaaaaaaa';
const C2 = 'c2aaaaaaaaaa';
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 12, h, m));
const cardText = (id: string, body: string) => serializeCardFile({ id, title: `Card ${id.slice(0, 2)}`, updated: at(9).toISOString() }, body);
const placingText = (p: Placing) => serializeWorldRecord({ kind: 'placing', value: p });
const placed = (id: string, x: number): Placing => ({ ...newPlacing(id, BD, at(9)), place: { v: { x, y: 80 }, at: at(9).toISOString() } });
const boardText = (name = 'Magic', when = at(9)) => serializeWorldRecord({ kind: 'board', value: { ...newBoardFile(BD, 'Magic', 1, at(9)), name: { v: name, at: when.toISOString() } } });

/** Writes a board with two cards and a line between them into a book, on this build's store. */
async function writeWorld(store: ProjectStore, id: string) {
  await store.writeRawFile(id, boardFilePath(BD), boardText());
  await store.writeRawFile(id, cardTextPath(C1), cardText(C1, 'Salt on the window.'));
  await store.writeRawFile(id, cardPlacingPath(C1), placingText({ ...placed(C1, 80), lines: { [C2]: { label: 'feeds', gone: false, at: at(9).toISOString() } } }));
  await store.writeRawFile(id, cardTextPath(C2), cardText(C2, 'Pepper on the sill.'));
  await store.writeRawFile(id, cardPlacingPath(C2), placingText(placed(C2, 380)));
}

/** Every world file in the storage, as today's build sees it: revision and text. */
async function worldFiles(connect: Connect, ref: ProjectRef): Promise<Map<string, { revision: string; text: string }>> {
  const p = await connect();
  const out = new Map<string, { revision: string; text: string }>();
  for (const { path } of (await p.list(ref)).filter((f) => inWorldFolder(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1))) out.set(path, await p.read(ref, path));
  return out;
}
const localWorld = async (store: ProjectStore, id: string) => (await store.filePaths(id)).filter(inWorldFolder);
const ALL = [boardFilePath(BD), cardTextPath(C1), cardPlacingPath(C1), cardTextPath(C2), cardPlacingPath(C2)].sort();

describe('world files and a device on the build before them', () => {
  it('the frozen engine is the one from before the world files: it knows no rule for them', async () => {
    const source = (await import('./testing/engineBeforeWorld?raw')).default as string;
    expect(source).not.toMatch(/isWorldRecordPath|inWorldFolder|isCardTextPath|worldSnapshot|saveMergedWorld|applyCardRemoved|handleWorldRecord|syncWorldRecords|mergeWorldRecord|parseWorldRecord/);
    expect(source).toContain('syncRecords');
    expect(source).toContain('handleShare');
  });

  for (const [name, storage, { refusesWorld }] of storages) {
    it(`over ${name}: the older device opens and syncs the text; no world file is listed, pulled, changed or removed`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('The Salt Road', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      await A.writeScene(m.id, s2, 'The ferry left.');
      await writeWorld(A, m.id);
      const today = await connect();
      const { ref, result } = await linkProject(A, today, m.id);
      expect(result.outcome).toBe('ok');
      const stored = await worldFiles(connect, ref);
      expect([...stored.keys()]).toEqual(ALL);

      // The older device opens the book: its text, and no world file.
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      expect((await old.list(ref)).filter((f) => f.path.startsWith('world'))).toEqual([]);
      await before.openRemoteProject(B, old, ref);
      expect(await localWorld(B, m.id)).toEqual([]);
      expect((await B.readScene(m.id, s1.id)).body).toBe('The lighthouse was dark.');

      // It edits a scene, trashes the other, and syncs twice.
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      await B.trash(m.id, s2.id);
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      expect(await worldFiles(connect, ref)).toEqual(stored);
      expect((await today.list(ref)).some((f) => f.path === trashPath(s2.id, 'md'))).toBe(true);
      expect(await localWorld(B, m.id)).toEqual([]);
      expect(await B.listConflicts(m.id)).toEqual([]);
      void refusesWorld;
    });

    it(`over ${name}: a device on this build and an older one take turns; every world file and the text survive`, async () => {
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

      // This build makes the world and changes it; the older device edits text and the binder in between.
      await writeWorld(A, m.id);
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await B.createScene(m.id, null, 'Two');
      await B.writeScene(m.id, s2, 'The ferry left.');
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      let placing = { ...placed(C1, 80), lines: { [C2]: { label: 'feeds', gone: false, at: at(9).toISOString() } } } as Placing;
      for (let round = 1; round <= 3; round++) {
        placing = { ...placing, place: setReg(placing.place, { x: 80 + round * 10, y: 80 }, at(10, round)) };
        await A.writeRawFile(m.id, cardPlacingPath(C1), placingText(placing));
        await A.writeRawFile(m.id, boardFilePath(BD), boardText(`Magic ${round}`, at(10, round)));
        await A.writeRawFile(m.id, cardTextPath(C2), cardText(C2, `Pepper on the sill, ${round}.`));
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      }
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });

      const stored = await worldFiles(connect, ref);
      expect([...stored.keys()]).toEqual(ALL);
      // Byte for byte what this build wrote last.
      const want = new Map([
        [boardFilePath(BD), boardText('Magic 3', at(10, 3))],
        [cardTextPath(C1), cardText(C1, 'Salt on the window.')],
        [cardPlacingPath(C1), placingText(placing)],
        [cardTextPath(C2), cardText(C2, 'Pepper on the sill, 3.')],
        [cardPlacingPath(C2), placingText(placed(C2, 380))],
      ]);
      for (const [path, text] of want) {
        expect(stored.get(path)!.text, path).toBe(text);
        expect((await A.db.files.get([m.id, path]))?.text, path).toBe(text);
      }
      for (const store of [A, B]) {
        expect((await store.readScene(m.id, s1.id)).body).toBe('The lighthouse was lit.');
        expect((await store.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      }
      expect(await localWorld(B, m.id)).toEqual([]);
    });

    it(`known limit, over ${name}: an older version open in another tab of this device (the same database) ${refusesWorld ? 'cannot finish a pass while a world file waits; the scenes still go, nothing is lost, and this build’s tab finishes the job' : 'sends the world files itself, as text, and all is well'}`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('The Salt Road', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      // Made in this build's tab, not yet synced, when the older tab runs its passes on the same database.
      await writeWorld(A, m.id);
      await A.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s2, 'The ferry left.');
      const old = await connect(OLD_FOLDERS);
      const pass = () => before.syncOnce(A, old, m.id).then((r) => r.outcome, (e: Error) => e.message);
      if (refusesWorld) {
        // Its provider refuses the path it does not know: the pass ends there, every time, after
        // the scenes (trash/, bible/ and manuscript/ come before world/) and before the notes and
        // project.json. The writer sees a failed sync until the tab reloads into this build.
        for (let i = 0; i < 2; i++) expect(await pass()).toBe(`Invalid path: ${JSON.stringify(boardFilePath(BD))}`);
        expect((await today.read(ref, `manuscript/${s1.id}.md`)).text).toContain('The lighthouse was lit.');
        expect((await today.read(ref, `manuscript/${s2.id}.md`)).text).toContain('The ferry left.');
        expect((await today.read(ref, 'project.json')).text).not.toContain(s2.id);
        expect([...(await worldFiles(connect, ref)).keys()]).toEqual([]);
      } else {
        expect(await pass()).toBe('ok');
        expect([...(await worldFiles(connect, ref)).keys()]).toEqual(ALL);
      }
      // Nothing was lost or changed on the device: the world files and the text are as they were.
      expect((await localWorld(A, m.id)).sort()).toEqual(ALL);
      expect((await A.db.files.get([m.id, cardPlacingPath(C1)]))?.text).toContain('"feeds"');
      expect((await A.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      expect(await A.listConflicts(m.id)).toEqual([]);
      // This build's tab then finishes the job.
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
      expect((await today.read(ref, 'project.json')).text).toContain(s2.id);
      const stored = await worldFiles(connect, ref);
      expect([...stored.keys()]).toEqual(ALL);
      for (const path of ALL) expect(stored.get(path)!.text, path).toBe((await A.db.files.get([m.id, path]))!.text);
    });
  }
});
