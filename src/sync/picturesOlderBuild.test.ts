// Step 7, Task 2a (preflight F4, F7): picture files in a book's storage, and a device still on the
// build from before pictures (its providers list manuscript/, bible/, trash/ and notes/ only). Such
// a device opens and syncs the book's text as before, and neither loses nor changes any picture
// file, in images/ or in the trash. Run over every storage that carries pictures (2a and 2b).
// The older device runs the sync engine as it was before the picture phase, frozen in
// ./testing/engineBeforePictures.ts (Task 3b), over providers with the older folder list; today's
// device runs today's engine. What is not the previous build's here: the store and mergeManifest.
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
import { linkProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforePictures';
import { picturesOf } from '../project/manifest';
import { pictureDigest } from '../store/picturesDb';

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
/** Bytes that start as a JPEG does (the store checks what it is given). */
function jpegOf(seed: number): Uint8Array {
  const b = bytesOf(seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}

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
  it('the frozen engine is the one from before pictures: it has no picture phase and reads every listed file as text', async () => {
    const source = (await import('./testing/engineBeforePictures?raw')).default as string;
    expect(source).not.toMatch(/readBytes|writeBytes|syncPictures|isPicturePath/);
    expect(source).toContain('got = await provider.read(ref, path);');
  });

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
      const stored = await pictures(connect, ref);
      expect([...stored.keys()].sort()).toEqual([TRASHED, JPG].sort());

      // The older device opens the book: its text, and no picture.
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      await before.openRemoteProject(B, old, ref);
      expect((await B.filePaths(m.id)).filter(isPicturePath)).toEqual([]);
      expect((await B.readScene(m.id, s1.id)).body).toBe('The lighthouse was dark.');

      // It edits a scene, trashes the other, and syncs twice.
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      await B.trash(m.id, s2.id);
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      expect(await pictures(connect, ref)).toEqual(stored);
      expect((await today.list(ref)).some((f) => f.path === trashPath(s2.id, 'md'))).toBe(true);
      expect((await B.filePaths(m.id)).filter(isPicturePath)).toEqual([]);
      expect(await B.pictureSyncSnapshot(m.id)).toEqual({ files: [], tombstones: [] });
    });

    it(`over ${name}: a device on this build and an older one take turns; pictures, their list and the text all survive`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Pictures Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      const B = await newStore();
      const old = await connect(OLD_FOLDERS);
      await before.openRemoteProject(B, old, ref);

      // This build adds two pictures, one the cover, and trashes a third; the older device edits
      // text and the binder in between, and each syncs in turn.
      const kept = await A.addPicture(m.id, { bytes: jpegOf(1), ext: 'jpg', width: 4, height: 3 }, 'A lighthouse');
      const cover = await A.addPicture(m.id, { bytes: jpegOf(2), ext: 'jpg', width: 4, height: 3 }, 'The cover');
      const gone = await A.addPicture(m.id, { bytes: jpegOf(3), ext: 'jpg', width: 4, height: 3 }, 'Dropped');
      await A.setCover(m.id, cover.id);
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
      await B.writeScene(m.id, s1, 'The lighthouse was lit.');
      const s2 = await B.createScene(m.id, null, 'Two');
      await B.writeScene(m.id, s2, 'The ferry left.');
      expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      await A.trashPicture(m.id, gone.id);
      await A.updateBinder(m.id, (b) => [...b]); // (no change)
      for (let round = 0; round < 3; round++) {
        expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
        expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok' });
      }
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });

      // Every picture's bytes are in the storage, unaltered, where this build put them.
      const stored = await pictures(connect, ref);
      expect([...stored.keys()].sort()).toEqual([picturePath(kept.id, 'jpg'), picturePath(cover.id, 'jpg'), pictureTrashPath(gone.id, 'jpg')].sort());
      expect(stored.get(picturePath(kept.id, 'jpg'))!.bytes).toEqual([...jpegOf(1)]);
      expect(stored.get(picturePath(cover.id, 'jpg'))!.bytes).toEqual([...jpegOf(2)]);
      expect(stored.get(pictureTrashPath(gone.id, 'jpg'))!.bytes).toEqual([...jpegOf(3)]);
      // The list and the cover came through the older device's passes.
      for (const store of [A, B]) {
        const manifest = await store.loadManifest(m.id);
        expect(picturesOf(manifest).map((p) => p.id)).toEqual([kept.id, cover.id]);
        expect(picturesOf(manifest)[0]!.description).toBe('A lighthouse');
        expect(manifest.cover).toBe(cover.id);
        expect((await store.readScene(m.id, s1.id)).body).toBe('The lighthouse was lit.');
        expect((await store.readScene(m.id, s2.id)).body).toBe('The ferry left.');
      }
      // The older device holds no picture and no picture bookkeeping.
      expect(await B.pictureSyncSnapshot(m.id)).toEqual({ files: [], tombstones: [] });
      expect((await B.filePaths(m.id)).filter(isPicturePath)).toEqual([]);
    });

    it(`over ${name}: an older version open in another tab of this device (the same database) pushes no picture and loses none`, async () => {
      const connect = storage();
      const A = await newStore();
      const m = await A.createProject('Pictures Book', 'novel');
      const s1 = await A.createScene(m.id, null, 'One');
      await A.writeScene(m.id, s1, 'The lighthouse was dark.');
      const today = await connect();
      const { ref } = await linkProject(A, today, m.id);
      const synced = await A.addPicture(m.id, { bytes: jpegOf(1), ext: 'jpg', width: 4, height: 3 }, 'Synced');
      await syncOnce(A, today, m.id);
      // Added and trashed in this build's tab, not yet synced, when the older tab runs its passes.
      const waiting = await A.addPicture(m.id, { bytes: jpegOf(2), ext: 'jpg', width: 4, height: 3 }, 'Waiting');
      await A.trashPicture(m.id, synced.id);
      await A.writeScene(m.id, s1, 'The lighthouse was lit.');
      const rows = await A.pictureSyncSnapshot(m.id);
      const old = await connect(OLD_FOLDERS);
      expect(await before.syncOnce(A, old, m.id)).toMatchObject({ outcome: 'ok' });
      expect(await before.syncOnce(A, old, m.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
      // The older tab pushed the text and project.json, and touched no picture, here or there.
      expect((await today.read(ref, `manuscript/${s1.id}.md`)).text).toContain('The lighthouse was lit.');
      expect(await A.pictureSyncSnapshot(m.id)).toEqual(rows);
      expect([...(await pictures(connect, ref)).keys()]).toEqual([picturePath(synced.id, 'jpg')]);
      // This build's tab then finishes the job: nothing was lost on the way.
      expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok' });
      const stored = await pictures(connect, ref);
      expect([...stored.keys()].sort()).toEqual([picturePath(waiting.id, 'jpg'), pictureTrashPath(synced.id, 'jpg')].sort());
      expect(await pictureDigest(Uint8Array.from(stored.get(pictureTrashPath(synced.id, 'jpg'))!.bytes))).toBe(await pictureDigest(jpegOf(1)));
      expect(picturesOf(await A.loadManifest(m.id)).map((p) => p.id)).toEqual([waiting.id]);
    });
  }
});
