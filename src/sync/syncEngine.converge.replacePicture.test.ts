// Replace picture… (2026-12-13) across two devices, over every storage that carries pictures. Device
// A replaces a picture used in two scenes (and as the cover) while device B, holding the book with
// the old picture, is offline. A replace is ordinary synced changes: two scene files and project.json
// written, a picture file added, the old one moved to the trash. So after both sync:
// - B with no edit of its own, or with an edit in a scene that does not show the picture: both
//   devices show the new picture everywhere, B's words are kept, the old picture is in the trash on
//   both and gone from images/, and every picture line names a picture that is there;
// - B with an edit in a scene that shows the picture: that scene is a conflict on B, as for any two
//   edits of one scene, and nothing is lost whichever way the writer settles it.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { S3Provider } from '../storage/s3/s3Provider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeGraph } from '../storage/testing/fakeGraph';
import type { StorageProvider } from '../storage/types';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { picturePath, pictureTrashPath } from '../project/paths';
import { pictureLinesIn, writePictureLine } from '../project/pictures';
import { picturesOf } from '../project/manifest';
import { parseSceneFile } from '../project/sceneFile';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { resolve } from './testing/syncHarness';

type Connect = () => Promise<StorageProvider>;
const s3 = (conditionalDelete: boolean) => () => {
  const fake = createFakeS3({ conditionalDelete });
  const connection = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete };
  return async () => {
    const p = new S3Provider({ connection: async () => connection, keys: async () => FAKE_S3_KEYS, fetch: fake.fetch, sleep: async () => {} });
    await p.connect();
    return p;
  };
};
const storages: [string, () => Connect][] = [
  [
    'the memory provider',
    () => {
      const backing: MemoryBacking = new Map();
      return async () => new MemoryProvider(backing);
    },
  ],
  [
    'a local folder',
    () => {
      const { root } = createFakeDirectory();
      return async () => {
        let saved: DirectoryHandleLike | null = null;
        const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) } });
        await p.connect();
        return p;
      };
    },
  ],
  ['S3-compatible storage (conditional delete)', s3(true)],
  ['S3-compatible storage (no conditional delete)', s3(false)],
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
  [
    'OneDrive',
    () => {
      const graph = fakeGraph();
      return async () => {
        const p = new OneDriveProvider(graph.auth(), (input, init) => graph.fetch(input, init), { sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`replace-picture-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

function png(seed: number, size = 300): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed * 7) & 0xff);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
}
function jpeg(seed: number, size = 260): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 17 + seed * 5) & 0xff);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}

interface Device {
  store: ProjectStore;
  provider: StorageProvider;
}

/** A linked novel on A, opened on B and settled: picture `old` (a PNG, the cover) in scenes One and Two; scene Three without it. */
async function setUp(connect: Connect) {
  const A: Device = { store: await newStore(), provider: await connect() };
  const B: Device = { store: await newStore(), provider: await connect() };
  const m = await A.store.createProject('The Salt Road', 'novel');
  const id = m.id;
  const old = await A.store.addPicture(id, { bytes: png(1), ext: 'png', width: 40, height: 30 }, 'A heron, in Pictures');
  await A.store.setCover(id, old.id);
  const one = await A.store.createScene(id, null, 'One');
  await A.store.writeScene(id, one, `The tide went out.\n\n${writePictureLine({ description: 'Heron [one]', caption: 'At dawn', id: old.id, ext: 'png' })}\n\nGulls.`);
  const two = await A.store.createScene(id, null, 'Two');
  await A.store.writeScene(id, two, `${writePictureLine({ description: 'Heron two', id: old.id, ext: 'png' })}\n\nThe ferry left.`);
  const three = await A.store.createScene(id, null, 'Three');
  await A.store.writeScene(id, three, 'No picture here.');
  const { ref } = await linkProject(A.store, A.provider, id);
  await openRemoteProject(B.store, B.provider, ref);
  const sync = async (d: Device) => expect(await syncOnce(d.store, d.provider, id)).toMatchObject({ outcome: 'ok' });
  const settle = async (order: Device[], rounds = 3) => {
    for (let r = 0; r < rounds; r++) for (const d of order) await sync(d);
  };
  await settle([A, B]);
  expect((await B.store.pictureSyncSnapshot(id)).files.map((f) => f.path)).toEqual([picturePath(old.id, 'png')]);
  return { A, B, id, ref, old, one, two, three, sync, settle };
}

/** The picture files on a device, sorted. */
const filesOn = async (d: Device, id: string) => (await d.store.pictureSyncSnapshot(id)).files.map((f) => f.path).sort();
const bytesOn = async (d: Device, id: string, path: string) => [...((await d.store.pictureBytesAt(id, path)) ?? [])];

/** Every picture line of every live text on a device (scenes, entries, cards), with the file it names. */
async function linesOn(d: Device, id: string): Promise<{ path: string; names: string }[]> {
  const out: { path: string; names: string }[] = [];
  for (const f of await d.store.listFiles(id)) {
    if (!/^(manuscript|bible|world)\/[a-z0-9]{12}\.md$/.test(f.path)) continue;
    for (const p of pictureLinesIn(parseSceneFile(f.text).body)) out.push({ path: f.path, names: picturePath(p.id, p.ext) });
  }
  return out;
}

/** What both devices must hold once a replace has settled with no conflict. */
async function expectReplacedEverywhere(t: Awaited<ReturnType<typeof setUp>>, now: { id: string }) {
  const { A, B, id, old } = t;
  const fresh = picturePath(now.id, 'jpg');
  for (const d of [A, B]) {
    expect(await filesOn(d, id)).toEqual([fresh, pictureTrashPath(old.id, 'png')].sort());
    expect(await bytesOn(d, id, fresh)).toEqual([...jpeg(2)]);
    expect(await bytesOn(d, id, pictureTrashPath(old.id, 'png'))).toEqual([...png(1)]);
    const m = await d.store.loadManifest(id);
    expect(picturesOf(m).map((p) => [p.id, p.description])).toEqual([[now.id, 'A heron, in Pictures']]);
    expect(m.cover).toBe(now.id);
    // Every picture line names a picture that is here, and each kept its own description.
    const lines = await linesOn(d, id);
    expect(lines.map((l) => l.names)).toEqual([fresh, fresh]);
    expect((await d.store.readScene(id, t.one.id)).body).toContain(`![Heron [one]](images/${now.id}.jpg "At dawn")`);
    expect((await d.store.readScene(id, t.two.id)).body).toContain(`![Heron two](images/${now.id}.jpg)`);
    expect(await d.store.listConflicts(id)).toEqual([]);
  }
}

for (const [name, storage] of storages) {
  describe(`Replace picture… while another device is offline, over ${name}`, () => {
    it('B made no edit: both show the new picture everywhere, the old one is in the trash on both', async () => {
      const t = await setUp(storage());
      const { A, B, id, old } = t;
      const done = await A.store.replacePicture(id, old.id, { bytes: jpeg(2), ext: 'jpg', width: 80, height: 60 });
      await t.settle([A, B]);
      await expectReplacedEverywhere(t, done.picture);
      expect((await B.store.readScene(id, t.three.id)).body).toBe('No picture here.');
    });

    it('B edited a scene without the picture: its words are kept, and both show the new picture everywhere', async () => {
      const t = await setUp(storage());
      const { A, B, id, old } = t;
      await B.store.writeScene(id, (await B.store.readScene(id, t.three.id)).meta, 'No picture here. Typed on B, offline.');
      const done = await A.store.replacePicture(id, old.id, { bytes: jpeg(2), ext: 'jpg', width: 80, height: 60 });
      await t.sync(A);
      await t.settle([B, A]);
      await expectReplacedEverywhere(t, done.picture);
      for (const d of [A, B]) expect((await d.store.readScene(id, t.three.id)).body).toBe('No picture here. Typed on B, offline.');
    });

    it('B edited a scene with the picture: that scene is a conflict on B, as any two edits of one scene; nothing is lost either way', async () => {
      for (const choice of ['remote', 'local', 'both'] as const) {
        const t = await setUp(storage());
        const { A, B, id, old, one } = t;
        const typed = 'The tide went out, far out.';
        const bBody = (await B.store.readScene(id, one.id)).body.replace('The tide went out.', typed);
        await B.store.writeScene(id, (await B.store.readScene(id, one.id)).meta, bBody);
        const done = await A.store.replacePicture(id, old.id, { bytes: jpeg(2), ext: 'jpg', width: 80, height: 60 });
        const fresh = picturePath(done.picture.id, 'jpg');
        await t.sync(A);
        await t.settle([B, A]);
        // The other scene, the list, the cover and the files have all moved on; scene One waits for the writer on B.
        const path = `manuscript/${one.id}.md`;
        expect((await B.store.listConflicts(id)).map((c) => c.path)).toEqual([path]);
        expect(await A.store.listConflicts(id)).toEqual([]);
        for (const d of [A, B]) {
          expect(await filesOn(d, id)).toEqual([fresh, pictureTrashPath(old.id, 'png')].sort());
          expect((await d.store.readScene(id, t.two.id)).body).toContain(`](images/${done.picture.id}.jpg)`);
          expect((await d.store.loadManifest(id)).cover).toBe(done.picture.id);
        }
        // B's text is still B's, with its words.
        expect((await B.store.readScene(id, one.id)).body).toBe(bBody);
        expect((await resolve(B.store, id, path, choice))).toBe('resolved');
        await t.settle([B, A]);
        for (const d of [A, B]) expect(await d.store.listConflicts(id)).toEqual([]);
        const texts = async (d: Device) => (await d.store.listFiles(id)).map((f) => f.text).join('\n');
        for (const d of [A, B]) {
          // Nothing is lost: B's words are in the book (in the scene, a copy of it, or the trash) on both devices.
          expect(await texts(d)).toContain(typed);
          // Both converge on the same scene One.
          expect((await d.store.readScene(id, one.id)).body).toBe((await A.store.readScene(id, one.id)).body);
          // The bytes of both pictures are still here: the new one live, the old one in the trash.
          expect(await bytesOn(d, id, fresh)).toEqual([...jpeg(2)]);
          expect(await bytesOn(d, id, pictureTrashPath(old.id, 'png'))).toEqual([...png(1)]);
        }
        const one_ = (await A.store.readScene(id, one.id)).body;
        const oldPath = picturePath(old.id, 'png');
        if (choice === 'remote') {
          // The new picture in scene One; B's words are in the trash as the copy “Keep other device” leaves.
          expect(one_).toContain(`](images/${done.picture.id}.jpg "At dawn")`);
          for (const d of [A, B]) expect((await linesOn(d, id)).every((l) => l.names === fresh)).toBe(true);
        } else {
          // B's own scene, with B's words and the old line: it shows an empty frame, as a picture moved to
          // the trash leaves it, until the old picture is restored from the trash. With “Keep both”, the
          // other device's scene One (the new picture) is kept beside it as a copy.
          expect(one_).toBe(bBody);
          for (const d of [A, B]) {
            const lines = await linesOn(d, id);
            expect(lines.filter((l) => l.path === path).map((l) => l.names)).toEqual([oldPath]);
            expect(lines.filter((l) => l.path !== path).every((l) => l.names === fresh)).toBe(true);
            expect(lines.filter((l) => l.names === fresh)).toHaveLength(choice === 'both' ? 2 : 1);
          }
        }
      }
    });
  });
}
