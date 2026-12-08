// Step 11, T1 (constraint 4, preflight F12): the share records and a device still on the build
// before this step. Its providers list manuscript/, bible/, trash/, notes/, images/ and stats/
// only, and it runs the sync engine of that build, frozen in ./testing/engineBeforeShares.ts.
// Such a device opens and syncs the book's text as before, and neither lists, pulls, changes nor
// removes a share record. Run over every storage. What is not the previous build's here: the store.
// The last case is the known limit, measured: a tab of the older build on a device where this
// build has already saved a record shares the database, and so holds a record it cannot send.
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
import { isSharePath, sharePath, trashPath } from '../project/paths';
import { parseShareRecord, serializeShareRecord } from '../share/shareRecord';
import type { ShareRecord } from '../share/types';
import { linkProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforeShares';

/** The folder list of the build before this step (SYNCED_FOLDERS before step 11). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats'] as const;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
/** Each storage, and whether a provider with the older folder list refuses a path under shares/ (the folder and the in-memory provider write any path they are given). */
const storages: [string, () => Connect, { refusesRecords: boolean }][] = [
  [
    'the in-memory storage',
    () => {
      const backing: MemoryBacking = new Map();
      /** The in-memory provider has no folder list of its own: an older build's is laid over its listing. */
      class OlderMemory extends MemoryProvider {
        override async list(project: ProjectRef) {
          return (await super.list(project)).filter((f) => !isSharePath(f.path));
        }
      }
      return async (folders) => (folders ? new OlderMemory(backing) : new MemoryProvider(backing));
    },
    { refusesRecords: false },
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
  const store = new ProjectStore(`shares-older-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const S1 = 'k3j4h5g6f7d8';
const S2 = 'zz9yy8xx7ww6';
const t = (m: number) => `2026-12-05T10:${String(m).padStart(2, '0')}:00.000Z`;
function record(id: string, over: Partial<ShareRecord> = {}): ShareRecord {
  return {
    id,
    what: { kind: 'book' },
    title: 'Shared Book',
    where: 'gdocs',
    access: 'view',
    link: `https://docs.google.com/document/d/fake-doc-${id}/edit`,
    remoteId: `fake-doc-${id}`,
    permissionId: 'fake-perm-1',
    fileName: 'Shared Book.docx',
    options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
    sharedAt: t(0),
    updatedAt: t(0),
    linkCreatedAt: t(0),
    accessChangedAt: t(0),
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}

/** Every share record in the storage, as today's build sees it: revision and text. */
async function records(connect: Connect, ref: ProjectRef): Promise<Map<string, { revision: string; text: string }>> {
  const p = await connect();
  const out = new Map<string, { revision: string; text: string }>();
  for (const { path } of (await p.list(ref)).filter((f) => isSharePath(f.path))) out.set(path, await p.read(ref, path));
  return out;
}

describe('share records and a device on the build before them', () => {
  it('the frozen engine is the one from before the share records: it knows no rule for them', async () => {
    const source = (await import('./testing/engineBeforeShares?raw')).default as string;
    expect(source).not.toMatch(/isSharePath|inShareFolder|saveMergedShare|handleShare|mergeShareRecord|parseShareFile/);
    expect(source).toContain('syncRecords');
  });

  for (const [name, storage, { refusesRecords }] of storages) {
    it(`over ${name}: the older device opens and syncs the text; no share record is listed, pulled, changed or removed`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Shared Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      await A.writeScene(m.id, s2, 'The ferry left.');
      await A.saveShare(m.id, record(S1));
      const today = await connect();
      const { ref, result } = await linkProject(A, today, m.id);
      expect(result.outcome).toBe('ok');
      // A second record, as this build's providers write it (another device's share).
      await today.write(ref, sharePath(S2), serializeShareRecord(record(S2, { stoppedAt: t(3), updatedAt: t(3) })), null);
      const stored = await records(connect, ref);
      expect([...stored.keys()].sort()).toEqual([sharePath(S1), sharePath(S2)].sort());

      // The older device opens the book: its text, and no record.
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      expect((await old.list(ref)).filter((f) => f.path.startsWith('shares'))).toEqual([]);
      await before.openRemoteProject(B, old, ref);
      expect((await B.filePaths(m.id)).filter((p) => p.startsWith('shares'))).toEqual([]);
      expect((await B.readScene(m.id, s1.id)).body).toBe('The lighthouse was dark.');

      // It edits a scene, trashes the other, and syncs twice.
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      await B.trash(m.id, s2.id);
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      expect(await records(connect, ref)).toEqual(stored);
      expect((await today.list(ref)).some((f) => f.path === trashPath(s2.id, 'md'))).toBe(true);
      expect((await B.filePaths(m.id)).filter((p) => p.startsWith('shares'))).toEqual([]);
      expect(await B.listConflicts(m.id)).toEqual([]);
    });

    it(`over ${name}: a device on this build and an older one take turns; the records and the text all survive`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Shared Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      await before.openRemoteProject(B, old, ref);

      // This build shares, updates and stops; the older device edits text and the binder in between.
      await A.saveShare(m.id, record(S1));
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await B.createScene(m.id, null, 'Two');
      await B.writeScene(m.id, s2, 'The ferry left.');
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      for (let round = 1; round <= 3; round++) {
        await A.saveShare(m.id, record(S1, round < 3 ? { updatedAt: t(round) } : { updatedAt: t(round), stoppedAt: t(round) }));
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      }
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });

      const stored = await records(connect, ref);
      expect([...stored.keys()]).toEqual([sharePath(S1)]);
      const want = record(S1, { updatedAt: t(3), stoppedAt: t(3) });
      expect(parseShareRecord(stored.get(sharePath(S1))!.text)).toEqual(want);
      expect(await A.listShares(m.id)).toEqual([want]);
      for (const store of [A, B]) {
        expect((await store.readScene(m.id, s1.id)).body).toBe('The lighthouse was lit.');
        expect((await store.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      }
      expect((await B.filePaths(m.id)).filter((p) => p.startsWith('shares'))).toEqual([]);
    });

    it(`known limit, over ${name}: an older version open in another tab of this device (the same database) ${refusesRecords ? 'cannot finish a pass while a share record waits; the scenes still go, nothing is lost, and this build’s tab finishes the job' : 'sends the record itself, and all is well'}`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Shared Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      // Shared in this build's tab, not yet synced, when the older tab runs its passes on the same database.
      await A.saveShare(m.id, record(S1));
      await A.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s2, 'The ferry left.');
      const old = await connect(OLD_FOLDERS);
      const pass = () => before.syncOnce(A, old, m.id).then((r) => r.outcome, (e: Error) => e.message);
      if (refusesRecords) {
        // Its provider refuses the path it does not know: the pass ends there, every time, after
        // the scenes (trash/, bible/, manuscript/ and notes/ come before shares/) and before
        // project.json. The writer sees a failed sync until the tab reloads into this build.
        for (let i = 0; i < 2; i++) expect(await pass()).toBe(`Invalid path: ${JSON.stringify(sharePath(S1))}`);
        expect((await today.read(ref, `manuscript/${s1.id}.md`)).text).toContain('The lighthouse was lit.');
        expect((await today.read(ref, `manuscript/${s2.id}.md`)).text).toContain('The ferry left.');
        expect((await today.read(ref, 'project.json')).text).not.toContain(s2.id);
        expect([...(await records(connect, ref)).keys()]).toEqual([]);
      } else {
        expect(await pass()).toBe('ok');
        expect([...(await records(connect, ref)).keys()]).toEqual([sharePath(S1)]);
      }
      // Nothing was lost or changed on the device: the record and the text are as they were.
      expect(await A.listShares(m.id)).toEqual([record(S1)]);
      expect((await A.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      expect(await A.listConflicts(m.id)).toEqual([]);
      expect(JSON.stringify(await A.history.db.texts.toArray())).not.toContain('fake-doc');
      // This build's tab then finishes the job.
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
      expect((await today.read(ref, 'project.json')).text).toContain(s2.id);
      expect(parseShareRecord((await records(connect, ref)).get(sharePath(S1))!.text)).toEqual(record(S1));
    });
  }
});
