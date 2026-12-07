// Step 7, Task 2a (preflight F4, F7): picture files in a book's storage, and a device still on the
// build from before pictures (its providers list manuscript/, bible/, trash/ and notes/ only). Such
// a device opens and syncs the book's text as before, and neither loses nor changes any picture
// file, in images/ or in the trash. Run over every storage that carries pictures (2a and 2b).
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
import { isPicturePath, picturePath, pictureTrashPath, trashPath } from '../project/paths';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';

/** The folder list of the build before pictures (SYNCED_FOLDERS before step 7). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes'] as const;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
const storages: [string, () => Connect][] = [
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
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`pictures-older-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const JPG = picturePath('k3v9q2m8x1ab', 'jpg');
const TRASHED = pictureTrashPath('p4w8r2n6y0cd', 'png');
const bytesOf = (seed: number) => Uint8Array.from({ length: 2048 }, (_, i) => (i * 31 + seed) & 0xff);

/** Every picture file in the storage, as today's build sees it: revision and bytes. */
async function pictures(connect: Connect, ref: ProjectRef): Promise<Map<string, { revision: string; bytes: number[] }>> {
  const p = await connect();
  const out = new Map<string, { revision: string; bytes: number[] }>();
  for (const { path } of (await p.list(ref)).filter((f) => isPicturePath(f.path))) {
    const got = await p.readBytes(ref, path);
    out.set(path, { revision: got.revision, bytes: [...got.bytes] });
  }
  return out;
}

describe('picture files and a device on the build before pictures', () => {
  for (const [name, storage] of storages) {
    it(`over ${name}: the older device opens and syncs the text; no picture file is lost or changed`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Pictures Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      const s2 = await A.createScene(m.id, null, 'Two');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      await A.writeScene(m.id, s2, 'The ferry left.');
      const today = await connect();
      const { ref, result } = await linkProject(A, today, m.id);
      expect(result.outcome).toBe('ok');
      // Pictures put in the storage as this build's providers write them.
      await today.writeBytes(ref, JPG, bytesOf(1), 'image/jpeg', null);
      await today.writeBytes(ref, TRASHED, bytesOf(2), 'image/png', null);
      const before = await pictures(connect, ref);
      expect([...before.keys()].sort()).toEqual([TRASHED, JPG].sort());

      // The older device opens the book: its text, and no picture.
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      await openRemoteProject(B, old, ref);
      expect((await B.filePaths(m.id)).filter(isPicturePath)).toEqual([]);
      expect((await B.readScene(m.id, s1.id)).body).toBe('The lighthouse was dark.');

      // It edits a scene, trashes the other, and syncs twice.
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      await B.trash(m.id, s2.id);
      expect(await syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      expect(await syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      expect(await pictures(connect, ref)).toEqual(before);
      expect((await today.list(ref)).some((f) => f.path === trashPath(s2.id, 'md'))).toBe(true);
      expect((await B.filePaths(m.id)).filter(isPicturePath)).toEqual([]);
    });
  }
});
