// Step 10, T2 (preflight F10, F13, G7): the word records and the goals, and a device still on the
// build before this step. Its providers list manuscript/, bible/, trash/, notes/ and images/ only,
// and it runs the sync engine and the project.json merge of that build, frozen in
// ./testing/engineBeforeStats.ts and ./testing/mergeManifestBeforeGoals.ts. Such a device opens
// and syncs the book's text as before, and neither lists, pulls, changes nor removes a record; the
// goals come through its passes. Run over every storage. What is not the previous build's here:
// the store.
// The last case is the known limit, measured: a tab of the older build on a device where this
// build has already counted words shares the database, and so holds a record it cannot send.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { S3Provider } from '../storage/s3/s3Provider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeGraph } from '../storage/testing/fakeGraph';
import type { ProjectRef, StorageProvider } from '../storage/types';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { isStatsPath, trashPath } from '../project/paths';
import { goalsOf } from '../goals/goals';
import { parseStats, statsPath } from '../goals/stats';
import { linkProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforeStats';
import { countWords, recordOf } from './testing/countWords';

/** The folder list of the build before this step (SYNCED_FOLDERS before step 10). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images'] as const;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
/** Each storage, and whether a provider with the older folder list refuses a path under stats/ (the folder provider writes any path it is given). */
const storages: [string, () => Connect, { refusesRecords: boolean }][] = [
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
    { refusesRecords: false },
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
    { refusesRecords: true },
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
    { refusesRecords: true },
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
    { refusesRecords: true },
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`stats-older-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const DEV_A = 'k3j4h5g6f7d8';
const DEV_C = 'zz9yy8xx7ww6';
const D1 = '2026-12-07';
const D2 = '2026-12-08';

/** Every record in the storage, as today's build sees it: revision and text. */
async function records(connect: Connect, ref: ProjectRef): Promise<Map<string, { revision: string; text: string }>> {
  const p = await connect();
  const out = new Map<string, { revision: string; text: string }>();
  for (const { path } of (await p.list(ref)).filter((f) => isStatsPath(f.path))) out.set(path, await p.read(ref, path));
  return out;
}

describe('word records, goals and a device on the build before them', () => {
  it('the frozen engine is the one from before the records: it has no phase for them and may make a conflict of any file', async () => {
    const source = (await import('./testing/engineBeforeStats?raw')).default as string;
    expect(source).not.toMatch(/isStatsPath|saveMergedStats|syncRecords|mergeSameDevice/);
    expect(source).toContain("from './mergeManifestBeforeGoals'");
    const merge = (await import('./testing/mergeManifestBeforeGoals?raw')).default as string;
    expect(merge).not.toMatch(/goalsRecord|mergeGoals|GOAL_NAMES/);
  });

  for (const [name, storage, { refusesRecords }] of storages) {
    it(`over ${name}: the older device opens and syncs the text; no record is listed, pulled, changed or removed`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Counted Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      await A.writeScene(m.id, s2, 'The ferry left.');
      await A.setGoals(m.id, { target: 80000, daily: 500 }, D1);
      await countWords(A, m.id, DEV_A, D1, 412);
      const today = await connect();
      const { ref, result } = await linkProject(A, today, m.id);
      expect(result.outcome).toBe('ok');
      // A second device's record, as this build's providers write it.
      await today.write(ref, statsPath(DEV_C), '{\n  "formatVersion": 1,\n  "device": "zz9yy8xx7ww6",\n  "days": {\n    "2026-12-07": { "added": 9, "removed": 2 }\n  }\n}\n', null);
      const stored = await records(connect, ref);
      expect([...stored.keys()].sort()).toEqual([statsPath(DEV_A), statsPath(DEV_C)].sort());

      // The older device opens the book: its text and its goals (kept, unread), and no record.
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      expect((await old.list(ref)).filter((f) => f.path.startsWith('stats'))).toEqual([]);
      await before.openRemoteProject(B, old, ref);
      expect((await B.filePaths(m.id)).filter((p) => p.startsWith('stats'))).toEqual([]);
      expect((await B.readScene(m.id, s1.id)).body).toBe('The lighthouse was dark.');
      expect(goalsOf(await B.loadManifest(m.id))).toEqual({ target: 80000, daily: 500, dailySince: D1 });

      // It edits a scene, trashes the other, and syncs twice.
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      await B.trash(m.id, s2.id);
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      expect(await records(connect, ref)).toEqual(stored);
      expect((await today.list(ref)).some((f) => f.path === trashPath(s2.id, 'md'))).toBe(true);
      expect((await B.filePaths(m.id)).filter((p) => p.startsWith('stats'))).toEqual([]);
      expect(await B.listConflicts(m.id)).toEqual([]);
    });

    it(`over ${name}: a device on this build and an older one take turns; the records, the goals and the text all survive`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Counted Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      await before.openRemoteProject(B, old, ref);

      // This build sets goals and counts; the older device edits text and the binder in between.
      await A.setGoals(m.id, { target: 80000, deadline: '2027-03-01' }, D1);
      await countWords(A, m.id, DEV_A, D1, 412);
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await B.createScene(m.id, null, 'Two');
      await B.writeScene(m.id, s2, 'The ferry left.');
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      await A.setGoals(m.id, { daily: 500 }, D2);
      for (let round = 0; round < 3; round++) {
        await countWords(A, m.id, DEV_A, D2, 40);
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      }
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });

      const stored = await records(connect, ref);
      expect([...stored.keys()]).toEqual([statsPath(DEV_A)]);
      const days = { [D1]: { added: 412, removed: 0 }, [D2]: { added: 120, removed: 0 } };
      expect(parseStats(stored.get(statsPath(DEV_A))!.text).days).toEqual(days);
      expect((await recordOf(A, m.id, DEV_A))!.days).toEqual(days);
      // The goals came through the older device's merges and passes, on both.
      for (const store of [A, B]) {
        expect(goalsOf(await store.loadManifest(m.id))).toEqual({ target: 80000, deadline: '2027-03-01', daily: 500, dailySince: D2 });
        expect((await store.readScene(m.id, s1.id)).body).toBe('The lighthouse was lit.');
        expect((await store.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      }
      expect((await B.filePaths(m.id)).filter((p) => p.startsWith('stats'))).toEqual([]);
    });

    it(`known limit, over ${name}: an older version open in another tab of this device (the same database) ${refusesRecords ? 'cannot finish a pass while a record waits; the scenes still go, nothing is lost, and this build’s tab finishes the job' : 'sends the record itself, and all is well'}`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Counted Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      // Counted in this build's tab, not yet synced, when the older tab runs its passes on the same database.
      await countWords(A, m.id, DEV_A, D1, 412);
      await A.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s2, 'The ferry left.');
      const old = await connect(OLD_FOLDERS);
      const pass = () => before.syncOnce(A, old, m.id).then((r) => r.outcome, (e: Error) => e.message);
      if (refusesRecords) {
        // Its provider refuses the path it does not know: the pass ends there, every time, after
        // the scenes (trash/, bible/, manuscript/ and notes/ come before stats/) and before
        // project.json. The writer sees a failed sync until the tab reloads into this build.
        for (let i = 0; i < 2; i++) expect(await pass()).toBe(`Invalid path: ${JSON.stringify(statsPath(DEV_A))}`);
        expect((await today.read(ref, `manuscript/${s1.id}.md`)).text).toContain('The lighthouse was lit.');
        expect((await today.read(ref, `manuscript/${s2.id}.md`)).text).toContain('The ferry left.');
        expect((await today.read(ref, 'project.json')).text).not.toContain(s2.id);
        expect([...(await records(connect, ref)).keys()]).toEqual([]);
      } else {
        expect(await pass()).toBe('ok');
        expect([...(await records(connect, ref)).keys()]).toEqual([statsPath(DEV_A)]);
      }
      // Nothing was lost or changed on the device: the record and the text are as they were.
      expect((await recordOf(A, m.id, DEV_A))!.days).toEqual({ [D1]: { added: 412, removed: 0 } });
      expect((await A.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      expect(await A.listConflicts(m.id)).toEqual([]);
      // This build's tab then finishes the job.
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
      expect((await today.read(ref, 'project.json')).text).toContain(s2.id);
      expect(parseStats((await records(connect, ref)).get(statsPath(DEV_A))!.text).days).toEqual({ [D1]: { added: 412, removed: 0 } });
    });
  }
});
