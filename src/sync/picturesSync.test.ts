// Step 7, Task 3b (preflight F4, F19, F20, F25): pictures in the sync engine. A pass is the text
// pass as it was, on text files and project.json only, then a picture phase of its own. A picture
// never stands between the writer's text and its storage, and no picture's bytes are lost or changed.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { pictureDigest } from '../store/picturesDb';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AuthRequiredError, OfflineError, type ProjectRef } from '../storage/types';
import { coverOf, parseManifest, picturesOf, serializeManifest } from '../project/manifest';
import { isPicturePath, picturePath, pictureTrashPath } from '../project/paths';
import { linkProject, openRemoteProject, syncOnce, syncText } from './syncEngine';
import { PICTURE_KEPT_BOTH, PICTURE_RETRY_WAITS_MIN, PictureRetries } from './syncPictures';

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`pictures-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0];
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Bytes that start as a JPEG does; `seed` makes them differ. */
export function jpeg(seed = 1, size = 256): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 31 + seed * 7) & 0xff);
  b.set(JPEG_HEAD);
  return b;
}
export function png(seed = 1, size = 256): Uint8Array {
  const b = Uint8Array.from({ length: size }, (_, i) => (i * 17 + seed * 5) & 0xff);
  b.set(PNG_HEAD);
  return b;
}

/** A MemoryProvider that logs every call and can fail the byte calls of chosen paths. */
class Logged extends MemoryProvider {
  log: string[] = [];
  /** Throws for a byte write or read of the path, before it reaches the storage. */
  failBytes: ((op: 'writeBytes' | 'readBytes', path: string) => Error | null) | null = null;
  /** Paths left out of the listing (a listing that lags). */
  hidden = new Set<string>();
  override async list(project: ProjectRef) {
    this.log.push('list');
    return (await super.list(project)).filter((f) => !this.hidden.has(f.path));
  }
  override async read(project: ProjectRef, path: string) {
    this.log.push(`read ${path}`);
    return super.read(project, path);
  }
  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    this.log.push(`write ${path}`);
    return super.write(project, path, text, ifRevision);
  }
  override async readBytes(project: ProjectRef, path: string) {
    this.log.push(`readBytes ${path}`);
    const error = this.failBytes?.('readBytes', path);
    if (error) throw error;
    return super.readBytes(project, path);
  }
  override async writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, contentType: string, ifRevision: string | null) {
    this.log.push(`writeBytes ${path}`);
    const error = this.failBytes?.('writeBytes', path);
    if (error) throw error;
    return super.writeBytes(project, path, bytes, contentType, ifRevision);
  }
  override async remove(project: ProjectRef, path: string, ifRevision: string) {
    this.log.push(`remove ${path}`);
    return super.remove(project, path, ifRevision);
  }
  count(op: string): number {
    return this.log.filter((l) => l.startsWith(`${op} `) || l === op).length;
  }
}

interface Device {
  store: ProjectStore;
  provider: Logged;
}

/** Device A with a linked novel of two scenes; device B has opened it. */
async function twoDevices() {
  const backing: MemoryBacking = new Map();
  const A: Device = { store: await newStore(), provider: new Logged(backing) };
  const B: Device = { store: await newStore(), provider: new Logged(backing) };
  const m = await A.store.createProject('The Salt Road', 'novel');
  const s1 = await A.store.createScene(m.id, null, 'One');
  await A.store.writeScene(m.id, s1, 'The lighthouse was dark.');
  const s2 = await A.store.createScene(m.id, null, 'Two');
  await A.store.writeScene(m.id, s2, 'The ferry left.');
  const { ref } = await linkProject(A.store, A.provider, m.id);
  await openRemoteProject(B.store, B.provider, ref);
  const sync = (d: Device) => syncOnce(d.store, d.provider, m.id);
  const remote = () => backing.get(ref.id)!.files;
  /** The picture files in the storage: path → bytes. */
  const remotePictures = () => new Map([...remote()].filter(([path]) => isPicturePath(path)).map(([path, f]) => [path, [...f.bytes!]]));
  return { A, B, id: m.id, ref, s1, s2, sync, remote, remotePictures, backing };
}

const add = (d: Device, id: string, bytes: Uint8Array, description = 'A lighthouse', ext: 'jpg' | 'png' = 'jpg') =>
  d.store.addPicture(id, { bytes, ext, width: 40, height: 30 }, description);
const rows = async (d: Device, id: string) => new Map((await d.store.pictureSyncSnapshot(id)).files.map((f) => [f.path, f]));
const tombs = async (d: Device, id: string) => (await d.store.pictureSyncSnapshot(id)).tombstones;
const bytesAt = async (d: Device, id: string, path: string) => [...((await d.store.pictureBytesAt(id, path)) ?? [])];
const list = async (d: Device, id: string) => picturesOf(await d.store.loadManifest(id));
/** Someone changes a file in the storage by hand: new bytes (or the same ones) under a new revision. */
function byHand(files: Map<string, { text: string; bytes?: Uint8Array; revision: string; modified: string }>, path: string, bytes: Uint8Array): void {
  files.set(path, { text: '', bytes, revision: crypto.randomUUID(), modified: new Date().toISOString() });
}

/** Puts a picture file in the storage as another device's upload would. */
async function put(d: Device, ref: ProjectRef, path: string, bytes: Uint8Array): Promise<string> {
  return (await d.provider.writeBytes(ref, path, bytes, path.endsWith('.png') ? 'image/png' : 'image/jpeg', null)).revision;
}

const P1 = picturePath('k3v9q2m8x1ab', 'jpg');
const T1 = pictureTrashPath('p4w8r2n6y0cd', 'png');

describe('the text pass and picture files in the storage', () => {
  it('a book with picture files in images/ and trash/ still syncs its text; no picture is read as text', async () => {
    const { A, B, id, ref, s1, sync } = await twoDevices();
    await put(A, ref, P1, jpeg(1));
    await put(A, ref, T1, png(2));
    await B.store.writeScene(id, s1, 'The lighthouse was lit.');
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    expect(await sync(A)).toMatchObject({ outcome: 'ok' });
    expect((await A.store.readScene(id, s1.id)).body).toBe('The lighthouse was lit.');
    for (const d of [A, B]) expect((await d.store.filePaths(id)).filter(isPicturePath)).toEqual([]);
  });

  it('a book with picture files opens: its text first, and no picture in the files table', async () => {
    const { A, ref, id, s1 } = await twoDevices();
    await put(A, ref, P1, jpeg(1));
    await put(A, ref, T1, png(2));
    const C = { store: await newStore(), provider: A.provider };
    const reads: string[] = [];
    const watched: MemoryProvider = Object.create(C.provider);
    watched.readBytes = async (project, path) => {
      reads.push(path);
      return C.provider.readBytes(project, path);
    };
    expect(await openRemoteProject(C.store, watched, ref)).toBe(id);
    expect(reads).toEqual([]); // pictures follow in the passes after (F25)
    expect((await C.store.readScene(id, s1.id)).body).toBe('The lighthouse was dark.');
    expect((await C.store.filePaths(id)).filter(isPicturePath)).toEqual([]);
  });

  it('linking a book to a folder that already holds its picture files pushes the text', async () => {
    const { A, B, id, ref, sync } = await twoDevices();
    await put(A, ref, P1, jpeg(1));
    // B starts again from nothing against the same folder.
    await B.store.clearBinding(id);
    await B.store.resetSyncState(id);
    const again = await linkProject(B.store, B.provider, id);
    expect(again.ref.id).toBe(ref.id);
    expect(again.result.outcome).toBe('ok');
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
  });
});

describe('pictures in a sync pass', () => {
  it('a picture added on A reaches B: the same bytes, the same entry; then nothing more is read or written', async () => {
    const { A, B, id, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 2 }); // project.json and the picture
    expect(remotePictures()).toEqual(new Map([[at, [...jpeg(1)]]]));
    expect(await sync(B)).toMatchObject({ outcome: 'ok', pulled: 2 });
    expect(await bytesAt(B, id, at)).toEqual([...jpeg(1)]);
    expect(await list(B, id)).toEqual([p]);
    expect((await rows(B, id)).get(at)).toMatchObject({ dirty: false, digest: await pictureDigest(jpeg(1)) });
    for (const d of [A, B]) {
      d.provider.log = [];
      expect(await sync(d)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
      expect(d.provider.log).toEqual(['list']);
    }
  });

  it('a book without pictures syncs with the calls it always made, and gets no pictures key', async () => {
    const { A, B, id, s1, sync, remote } = await twoDevices();
    await A.store.writeScene(id, s1, 'Edited.');
    A.provider.log = [];
    expect(await sync(A)).toEqual({ pushed: 1, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    expect(A.provider.log).toEqual(['list', `write manuscript/${s1.id}.md`]);
    B.provider.log = [];
    await sync(B);
    expect(B.provider.log).toEqual(['list', `read manuscript/${s1.id}.md`]);
    expect(remote().get('project.json')!.text).not.toContain('pictures');
  });

  it('text first: every text file and project.json is written before any picture’s bytes', async () => {
    const { A, id, s1, sync } = await twoDevices();
    await add(A, id, jpeg(1));
    await add(A, id, png(2), 'A map', 'png');
    await A.store.writeScene(id, s1, 'Edited.');
    A.provider.log = [];
    await sync(A);
    const writes = A.provider.log.filter((l) => l.startsWith('write'));
    const firstPicture = writes.findIndex((l) => l.startsWith('writeBytes'));
    expect(writes.slice(0, firstPicture).sort()).toEqual([`write manuscript/${s1.id}.md`, 'write project.json']);
    expect(writes.slice(firstPicture).every((l) => l.startsWith('writeBytes'))).toBe(true);
    expect(writes.length).toBe(4);
  });

  for (const [what, error, reason] of [
    ['offline (or timed out)', new OfflineError('x'), 'offline'],
    ['asking for a sign-in', new AuthRequiredError('x'), 'auth'],
  ] as const) {
    it(`one picture ${what}: recorded for that picture only; the text is saved, the other picture too, and the pass is ok`, async () => {
      const { A, B, id, s1, sync, remotePictures } = await twoDevices();
      const bad = await add(A, id, jpeg(1));
      const good = await add(A, id, jpeg(2));
      await A.store.writeScene(id, s1, 'Edited.');
      A.provider.failBytes = (_op, path) => (path === picturePath(bad.id, 'jpg') ? error : null);
      const result = await sync(A);
      expect(result.outcome).toBe('ok');
      expect(result.pictureFailures).toEqual([{ path: picturePath(bad.id, 'jpg'), reason }]);
      expect([...remotePictures().keys()]).toEqual([picturePath(good.id, 'jpg')]);
      await sync(B);
      expect((await B.store.readScene(id, s1.id)).body).toBe('Edited.');
      expect((await rows(A, id)).get(picturePath(bad.id, 'jpg'))).toMatchObject({ dirty: true, remoteRev: null });
      // The next pass finishes it.
      A.provider.failBytes = null;
      expect(await sync(A)).toEqual({ pushed: 1, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
      expect(remotePictures().size).toBe(2);
    });
  }

  it('when the storage is out of reach for three pictures in a row, the rest wait for the next pass', async () => {
    const { A, id, sync } = await twoDevices();
    for (let i = 0; i < 5; i++) await add(A, id, jpeg(i + 1));
    A.provider.failBytes = () => new OfflineError('x');
    const result = await sync(A);
    expect(result.outcome).toBe('ok');
    expect(result.pictureFailures).toHaveLength(3);
    expect(A.provider.count('writeBytes')).toBe(3);
  });

  it('a picture trashed on A leaves B’s pictures and lands in B’s trash; its entry goes on both', async () => {
    const { A, B, id, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const trash = pictureTrashPath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    await sync(A);
    expect(remotePictures()).toEqual(new Map([[trash, [...jpeg(1)]]]));
    expect(await tombs(A, id)).toEqual([]);
    await sync(B);
    expect([...(await rows(B, id)).keys()]).toEqual([trash]);
    expect(await bytesAt(B, id, trash)).toEqual([...jpeg(1)]);
    expect(await list(B, id)).toEqual([]);
    expect(await list(A, id)).toEqual([]);
    // Nothing is pushed back.
    expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 0 });
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0 });
    expect(remotePictures().size).toBe(1);
  });

  it('a trashed picture is removed from images/ in the storage only after its trash copy is there', async () => {
    const { A, id, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const [at, trash] = [picturePath(p.id, 'jpg'), pictureTrashPath(p.id, 'jpg')];
    await sync(A);
    await A.store.trashPicture(id, p.id);
    A.provider.failBytes = (_op, path) => (path === trash ? new OfflineError('x') : null);
    expect((await sync(A)).pictureFailures).toEqual([{ path: trash, reason: 'offline' }]);
    expect([...remotePictures().keys()]).toEqual([at]);
    expect(await tombs(A, id)).toHaveLength(1);
    A.provider.failBytes = null;
    await sync(A);
    expect([...remotePictures().keys()]).toEqual([trash]);
  });

  it('a picture removed from the storage by hand is pushed again, never deleted here', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    remote().delete(at);
    await sync(B);
    expect(await bytesAt(B, id, at)).toEqual([...jpeg(1)]);
    expect(remotePictures().get(at)).toEqual([...jpeg(1)]);
    expect(await list(B, id)).toEqual([p]);
  });

  it('a picture removed by hand is not deleted here because a trash copy with other bytes is around', async () => {
    const { A, id, ref, sync, remote } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const [at, trash] = [picturePath(p.id, 'jpg'), pictureTrashPath(p.id, 'jpg')];
    await sync(A);
    await put(A, ref, trash, jpeg(9));
    await sync(A); // the trash copy is here and in step, with other bytes
    remote().delete(at);
    await sync(A);
    expect(await bytesAt(A, id, at)).toEqual([...jpeg(1)]);
    expect([...remote().get(at)!.bytes!]).toEqual([...jpeg(1)]);
  });

  it('a picture removed by hand is pushed again although a twin with the same bytes is in the trash (task 8 review I-1)', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const x = await add(A, id, jpeg(1), 'The harbour');
    const y = await add(A, id, jpeg(1), 'The harbour again');
    const [atX, trashY] = [picturePath(x.id, 'jpg'), pictureTrashPath(y.id, 'jpg')];
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, y.id);
    await sync(A);
    await sync(B);
    expect(remotePictures().has(trashY)).toBe(true);
    remote().delete(atX);
    await sync(B);
    await sync(A);
    for (const d of [A, B]) {
      expect(await bytesAt(d, id, atX)).toEqual([...jpeg(1)]);
      expect(await list(d, id)).toEqual([x]);
    }
    expect(remotePictures().get(atX)).toEqual([...jpeg(1)]);
  });

  it('a create whose answer was lost: "mine landed" is told by the bytes; the picture is not written twice', async () => {
    const { A, id, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A).catch(() => undefined); // project.json first, so that the lost answer below is the picture's
    A.provider.log = [];
    await A.store.pictureDb.pictures.update([id, at], { remoteRev: null, dirty: true });
    remotePictures(); // (the picture is in the storage; this device does not know)
    const result = await sync(A);
    expect(result).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    expect(A.provider.count('writeBytes')).toBe(0);
    expect((await rows(A, id)).get(at)).toMatchObject({ dirty: false, remoteRev: [...(await A.provider.list((await A.store.getBinding(id))!.ref as ProjectRef))].find((f) => f.path === at)!.revision });
    expect(await list(A, id)).toEqual([p]);
  });

  it('a lost answer in the pass itself: the write landed, the pass records the picture as offline, the next pass adopts it', async () => {
    const { A, id, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    const real = A.provider.writeBytes.bind(A.provider);
    A.provider.writeBytes = async (...args) => {
      await real(...args);
      A.provider.writeBytes = real;
      throw new OfflineError('answer lost');
    };
    const first = await sync(A);
    expect(first.outcome).toBe('ok');
    expect(first.pictureFailures).toEqual([{ path: at, reason: 'offline' }]);
    expect(remotePictures().get(at)).toEqual([...jpeg(1)]);
    A.provider.log = [];
    expect(await sync(A)).toMatchObject({ pushed: 0, outcome: 'ok' });
    expect(A.provider.count('writeBytes')).toBe(0);
    expect((await rows(A, id)).get(at)).toMatchObject({ dirty: false });
  });

  it('a retried create that conflicts (the listing lagged) is adopted when the bytes there are this picture’s', async () => {
    const { A, id, sync } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await A.store.pictureDb.pictures.update([id, at], { remoteRev: null, dirty: true });
    A.provider.hidden.add(at);
    A.provider.log = [];
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pushed: 0 });
    expect(A.provider.log.filter((l) => l.includes(at))).toEqual([`writeBytes ${at}`, `readBytes ${at}`]);
    expect((await rows(A, id)).get(at)).toMatchObject({ dirty: false });
    expect((await rows(A, id)).size).toBe(1);
  });

  it('the same bytes under a new revision are not a change (OneDrive’s new eTag): no second picture, no sentence', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    byHand(remote(), at, jpeg(1));
    for (const d of [A, B]) {
      expect(await sync(d)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
      expect((await rows(d, id)).get(at)).toMatchObject({ dirty: false, remoteRev: remote().get(at)!.revision });
      expect((await rows(d, id)).size).toBe(1);
    }
    // And the trash move still goes through: the removal uses the revision the bytes were read at.
    byHand(remote(), at, jpeg(1));
    await A.store.trashPicture(id, p.id);
    await sync(A);
    expect([...remotePictures().keys()]).toEqual([pictureTrashPath(p.id, 'jpg')]);
    expect(await tombs(A, id)).toEqual([]);
  });

  it('a picture changed outside the app, clean here: the new bytes are taken', async () => {
    const { A, B, id, sync, remote } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    byHand(remote(), at, jpeg(7));
    expect(await sync(B)).toMatchObject({ pulled: 1, clashes: [] });
    expect(await bytesAt(B, id, at)).toEqual([...jpeg(7)]);
    expect((await rows(B, id)).size).toBe(1);
  });

  it('a picture changed in two places: both are kept, with the one sentence; no conflict is recorded', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1), 'A lighthouse');
    const at = picturePath(p.id, 'jpg');
    byHand(remote(), at, jpeg(7)); // other bytes at the path before this device's were pushed
    const result = await sync(A);
    expect(result.clashes).toEqual([PICTURE_KEPT_BOTH]);
    expect(PICTURE_KEPT_BOTH).toBe('A picture was changed in two places. Both are kept in Pictures.');
    expect(result.conflicts).toBe(0);
    expect(await A.store.listConflicts(id)).toEqual([]);
    const pictures = await list(A, id);
    expect(pictures).toHaveLength(2);
    expect(pictures.map((e) => e.description)).toEqual(['A lighthouse', 'A lighthouse']);
    const other = pictures.find((e) => e.id !== p.id)!;
    expect(await bytesAt(A, id, at)).toEqual([...jpeg(7)]);
    expect(await bytesAt(A, id, picturePath(other.id, 'jpg'))).toEqual([...jpeg(1)]);
    expect(remotePictures()).toEqual(new Map([[at, [...jpeg(7)]], [picturePath(other.id, 'jpg'), [...jpeg(1)]]]));
    // Said once: the next passes are quiet, and B gets both.
    expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    await sync(B);
    expect((await list(B, id)).map((e) => e.id).sort()).toEqual(pictures.map((e) => e.id).sort());
    expect(await B.store.listConflicts(id)).toEqual([]);
    expect((await rows(B, id)).size).toBe(2);
  });

  it('a picture trashed here and changed outside the app comes back with the changed bytes; the trash copy stays', async () => {
    const { A, id, sync, remote } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const [at, trash] = [picturePath(p.id, 'jpg'), pictureTrashPath(p.id, 'jpg')];
    await sync(A);
    await A.store.trashPicture(id, p.id);
    byHand(remote(), at, jpeg(7));
    await sync(A);
    expect(await bytesAt(A, id, at)).toEqual([...jpeg(7)]);
    expect(await bytesAt(A, id, trash)).toEqual([...jpeg(1)]);
    expect([...remote().get(at)!.bytes!]).toEqual([...jpeg(7)]);
    expect(await tombs(A, id)).toEqual([]);
    await sync(A);
    expect((await list(A, id)).map((e) => e.id)).toEqual([p.id]); // listed again on the pass after
  });

  it('a removed picture that shows up again with the same bytes (a second file on Google Drive) is removed again, not restored', async () => {
    const { A, B, id, ref, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const [at, trash] = [picturePath(p.id, 'jpg'), pictureTrashPath(p.id, 'jpg')];
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    await sync(A);
    await sync(B);
    await put(A, ref, at, jpeg(1)); // the duplicate becomes the file of that name
    for (const d of [A, B]) {
      await sync(d);
      expect([...(await rows(d, id)).keys()]).toEqual([trash]);
      expect(await list(d, id)).toEqual([]);
    }
    expect([...remotePictures().keys()]).toEqual([trash]);
  });

  it('a picture file with no bytes is absent: never stored, never a deletion; this device’s bytes go over it', async () => {
    const { A, B, id, sync, remote } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    // An interrupted create of another picture, and this picture emptied.
    byHand(remote(), P1, new Uint8Array(0));
    byHand(remote(), at, new Uint8Array(0));
    const result = await sync(B);
    expect(result.outcome).toBe('ok');
    expect(result.pictureFailures).toBeUndefined();
    expect([...(await rows(B, id)).keys()]).toEqual([at]);
    expect(await bytesAt(B, id, at)).toEqual([...jpeg(1)]);
    expect([...remote().get(at)!.bytes!]).toEqual([...jpeg(1)]);
    expect(remote().has(P1)).toBe(true); // left alone
  });

  it('bytes that are not the JPEG or PNG the name says are not stored; the file is left alone and the pass goes on', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const text = new TextEncoder().encode('<svg onload="x"/> not a picture at all');
    byHand(remote(), P1, text);
    byHand(remote(), T1, jpeg(3)); // JPEG bytes under a .png name
    const p = await add(A, id, jpeg(1));
    await sync(A);
    const result = await sync(B);
    expect(result.outcome).toBe('ok');
    expect(result.pictureFailures).toEqual([
      { path: T1, reason: 'not-a-picture' },
      { path: P1, reason: 'not-a-picture' },
    ]);
    expect([...(await rows(B, id)).keys()]).toEqual([picturePath(p.id, 'jpg')]);
    expect(remotePictures().get(P1)).toEqual([...text]);
    expect(remotePictures().get(T1)).toEqual([...jpeg(3)]);
    expect((await list(B, id)).map((e) => e.id)).toEqual([p.id]);
  });

  it('a file over 4,000,000 bytes is recorded for that picture, left alone, and the pass goes on', async () => {
    const { A, B, id, sync, remote } = await twoDevices();
    const huge = new Uint8Array(4_000_001);
    huge.set(JPEG_HEAD);
    byHand(remote(), P1, huge);
    const p = await add(A, id, jpeg(1));
    await sync(A);
    const result = await sync(B);
    expect(result.outcome).toBe('ok');
    expect(result.pictureFailures).toEqual([{ path: P1, reason: 'too-large' }]);
    expect([...(await rows(B, id)).keys()]).toEqual([picturePath(p.id, 'jpg')]);
    expect(remote().get(P1)!.bytes!.byteLength).toBe(4_000_001);
  });

  it('a picture that cannot be stored on this device is skipped; the text and the other pictures still arrive', async () => {
    const { A, B, id, s1, sync } = await twoDevices();
    const a = await add(A, id, jpeg(1));
    const b = await add(A, id, jpeg(2));
    await A.store.writeScene(id, s1, 'Edited.');
    await sync(A);
    const full: ProjectStore = Object.create(B.store);
    full.applyPicturePull = async (pid, path, ...rest) => {
      if (path === picturePath(a.id, 'jpg')) throw new Error('QuotaExceededError');
      return B.store.applyPicturePull(pid, path, ...rest);
    };
    const result = await syncOnce(full, B.provider, id);
    expect(result.outcome).toBe('ok');
    expect(result.pictureFailures).toEqual([{ path: picturePath(a.id, 'jpg'), reason: 'no-room' }]);
    expect((await B.store.readScene(id, s1.id)).body).toBe('Edited.');
    expect([...(await rows(B, id)).keys()]).toEqual([picturePath(b.id, 'jpg')]);
    expect((await list(B, id)).map((e) => e.id)).toEqual([a.id, b.id]); // listed: a placeholder meanwhile
  });

  it('the picture phase does not run when the text pass ended offline, and a failed text pass is not made worse by it', async () => {
    const { A, id } = await twoDevices();
    await add(A, id, jpeg(1));
    A.provider.setOffline(true);
    const { result, pictures } = await syncText(A.store, A.provider, id);
    expect(result.outcome).toBe('offline');
    expect(pictures).toBeNull();
  });

  it('the text pass alone never reads or writes a picture’s bytes; its picture phase can be run later', async () => {
    const { A, id, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    A.provider.log = [];
    const { result, pictures } = await syncText(A.store, A.provider, id);
    expect(result).toEqual({ pushed: 1, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    expect(A.provider.log).toEqual(['list', 'write project.json']);
    expect(await pictures!({ aborted: () => true })).toMatchObject({ pushed: 0, failures: [] }); // told to stop: nothing is sent
    expect(remotePictures().size).toBe(0);
    expect(await pictures!()).toMatchObject({ pushed: 1, pulled: 0, failures: [], manifestChanged: false });
    expect([...remotePictures().keys()]).toEqual([picturePath(p.id, 'jpg')]);
  });
});

describe('opening and linking a book with pictures', () => {
  it('opening: the text is there at once; the pictures arrive in the pass after, with their entries as they were', async () => {
    const { A, id, ref } = await twoDevices();
    const p = await add(A, id, jpeg(1), 'A lighthouse');
    const q = await add(A, id, png(2), 'A map', 'png');
    await A.store.setCover(id, q.id);
    await A.store.trashPicture(id, p.id);
    await syncOnce(A.store, A.provider, id);
    const C: Device = { store: await newStore(), provider: new Logged(A.provider['backing' as never] as MemoryBacking) };
    await openRemoteProject(C.store, C.provider, ref);
    expect(C.provider.count('readBytes')).toBe(0);
    expect(await list(C, id)).toEqual([q]);
    expect((await C.store.listPictures(id)).map((e) => e.here)).toEqual([false]);
    expect(await syncOnce(C.store, C.provider, id)).toMatchObject({ outcome: 'ok', pulled: 2, pushed: 0 });
    expect(await bytesAt(C, id, picturePath(q.id, 'png'))).toEqual([...png(2)]);
    expect(await bytesAt(C, id, pictureTrashPath(p.id, 'jpg'))).toEqual([...jpeg(1)]);
    expect(await list(C, id)).toEqual([q]);
    expect(coverOf(await C.store.loadManifest(id))).toBe(q.id);
  });

  it('opening a book under an id that was here before: picture rows and removals left under it are not acted on', async () => {
    const { A, id, ref, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await syncOnce(A.store, A.provider, id);
    const C: Device = { store: await newStore(), provider: new Logged(A.provider['backing' as never] as MemoryBacking) };
    // Left by a deletion made in a tab on a version before pictures.
    const rev = [...(await C.provider.list(ref))].find((f) => f.path === at)!.revision;
    await C.store.pictureDb.tombstones.put({ projectId: id, path: at, remoteRev: rev });
    await C.store.pictureDb.pictures.put({ projectId: id, path: P1, digest: 'x', size: 3, localRev: 1, remoteRev: null, dirty: true, pushing: null });
    await openRemoteProject(C.store, C.provider, ref);
    await syncOnce(C.store, C.provider, id);
    expect([...remotePictures().keys()]).toEqual([at]);
    expect([...(await rows(C, id)).keys()]).toEqual([at]);
  });

  it('linking: the first pass pushes the text and returns; the pictures follow, and a folder that already holds them is adopted by their bytes', async () => {
    const { A, B, id, ref, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    await syncOnce(A.store, A.provider, id);
    await syncOnce(B.store, B.provider, id);
    await B.store.clearBinding(id);
    await B.store.resetSyncState(id);
    B.provider.log = [];
    const again = await linkProject(B.store, B.provider, id);
    expect(again.ref.id).toBe(ref.id);
    expect(B.provider.count('writeBytes') + B.provider.count('readBytes')).toBe(0);
    expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ outcome: 'ok' });
    expect(B.provider.count('writeBytes')).toBe(0); // the same bytes are there: adopted, not written again
    expect((await rows(B, id)).get(picturePath(p.id, 'jpg'))).toMatchObject({ dirty: false });
    expect(remotePictures().size).toBe(1);
  });
});

describe('the picture list and the files', () => {
  it('a picture file that arrives with no entry gets one on a later pass, with its sizes read from the file', async () => {
    const { A, B, id, ref, sync } = await twoDevices();
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 128, 0, 0, 1, 224, 8, 6, 0, 0, 0];
    const bytes = Uint8Array.from([...head, 1, 2, 3]);
    const at = picturePath('q7w2e9r4t6y1', 'png');
    await put(A, ref, at, bytes);
    await sync(B);
    expect(await list(B, id)).toEqual([]); // just arrived: its entry may be on its way
    const second = await sync(B);
    expect(await list(B, id)).toEqual([{ id: 'q7w2e9r4t6y1', ext: 'png', description: '', width: 640, height: 480, bytes: bytes.byteLength }]);
    expect(second.pushed).toBe(1); // project.json, at once
    await sync(A);
    await sync(A);
    expect(await list(A, id)).toEqual(await list(B, id));
  });

  it('an entry mended in on one device does not take the description away from the device that added the picture', async () => {
    const { A, B, id, sync } = await twoDevices();
    const p = await add(A, id, jpeg(1), 'A lighthouse');
    // A's bytes reach the storage, its project.json does not yet.
    await put(A, (await A.store.getBinding(id))!.ref as ProjectRef, picturePath(p.id, 'jpg'), jpeg(1));
    await sync(B); // the file arrives
    const second = await syncText(B.store, B.provider, id);
    expect(await second.pictures!()).toMatchObject({ manifestChanged: true }); // B mends, and has not pushed it
    expect((await list(B, id)).map((e) => e.description)).toEqual(['']);
    await sync(A); // A's entry reaches the storage
    for (const d of [B, A, B]) await sync(d); // B merges the two entries: neither has a start in common
    expect(await list(B, id)).toEqual([p]);
    expect(await list(A, id)).toEqual([p]);
  });

  it('an entry whose file is nowhere yet is kept: the bytes may still be on their way', async () => {
    const { A, B, id, sync } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    A.provider.failBytes = () => new OfflineError('x');
    await sync(A); // the list is in the storage, the bytes are not
    for (let i = 0; i < 2; i++) expect(await sync(B)).toMatchObject({ pushed: 0 });
    expect(await list(B, id)).toEqual([p]);
    expect((await B.store.listPictures(id))[0]!.here).toBe(false);
    A.provider.failBytes = null;
    await sync(A);
    await sync(B);
    expect((await B.store.listPictures(id))[0]!.here).toBe(true);
    expect(await list(A, id)).toEqual([p]);
  });

  it('trashed here while the other device edits project.json: the entry does not come back', async () => {
    const { A, B, id, sync } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    await sync(A);
    await sync(B);
    await B.store.updateBinder(id, (b) => [...b].reverse());
    await sync(B);
    await A.store.trashPicture(id, p.id); // its file is still in images/ in the storage when A merges
    await sync(A);
    expect(await list(A, id)).toEqual([]);
    await sync(B);
    expect(await list(B, id)).toEqual([]);
    expect([...(await rows(B, id)).keys()]).toEqual([pictureTrashPath(p.id, 'jpg')]);
  });

  it('an entry kept by a merge for a picture another device trashed goes once the file is in the trash on both sides', async () => {
    const { A, B, id, sync } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    await sync(A);
    await B.store.updateBinder(id, (b) => [...b].reverse()); // B merges while its file is still here
    await sync(B);
    expect(await list(B, id)).toEqual([]);
    await sync(A);
    expect(await list(A, id)).toEqual([]);
    expect(await sync(B)).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('a cover naming a picture the list no longer has is cleared', async () => {
    const { A, B, id, sync } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const q = await add(A, id, jpeg(2));
    await sync(A);
    await sync(B);
    await B.store.setCover(id, p.id);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    for (const d of [A, B, A, B]) await sync(d);
    for (const d of [A, B]) {
      const m = await d.store.loadManifest(id);
      expect(picturesOf(m).map((e) => e.id)).toEqual([q.id]);
      expect(m.cover).toBeUndefined();
    }
  });

  it('a listed picture trashed before its bytes arrived goes to the trash in the storage too, and is not listed again', async () => {
    const { A, B, id, sync, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1), 'A lighthouse');
    const trash = pictureTrashPath(p.id, 'jpg');
    // B has the entry and not the bytes.
    const { pictures } = await syncText(A.store, A.provider, id);
    await syncText(B.store, B.provider, id);
    expect((await B.store.listPictures(id)).map((e) => e.here)).toEqual([false]);
    await B.store.trashPicture(id, p.id);
    await pictures!(); // now A's bytes arrive
    for (const d of [B, A, B, A]) await sync(d);
    expect([...remotePictures().keys()]).toEqual([trash]);
    for (const d of [A, B]) {
      expect(await list(d, id)).toEqual([]);
      expect([...(await rows(d, id)).keys()]).toEqual([trash]);
      expect(await bytesAt(d, id, trash)).toEqual([...jpeg(1)]);
      expect(await tombs(d, id)).toEqual([]);
    }
  });

  it('a project.json written by a version that drops the picture list takes neither the list nor the cover away', async () => {
    const { A, B, id, sync, remote } = await twoDevices();
    const p = await add(A, id, jpeg(1), 'A lighthouse');
    await A.store.setCover(id, p.id);
    await sync(A);
    await sync(B);
    // An older version merged project.json: it kept what it knows and wrote the rest away.
    const m = parseManifest(remote().get('project.json')!.text);
    delete m.pictures;
    delete m.cover;
    remote().set('project.json', { text: serializeManifest({ ...m, title: 'Renamed there' }), revision: crypto.randomUUID(), modified: '' });
    for (const d of [A, B]) {
      await sync(d);
      const mine = await d.store.loadManifest(id);
      expect(picturesOf(mine)).toEqual([p]);
      expect(coverOf(mine)).toBe(p.id);
      expect(mine.title).toBe('Renamed there');
    }
    expect(picturesOf(parseManifest(remote().get('project.json')!.text))).toEqual([p]);
  });
});

describe('a picture trashed again after it came back changed (3b review I1)', () => {
  /** The picture files of one area in the storage. */
  const inTrash = (pics: Map<string, number[]>) => [...pics.keys()].filter((p) => p.startsWith('trash/'));

  it('three rounds of "changed by hand, trashed again": it stays trashed on both devices each time, one trash copy per change', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    await sync(A);
    await sync(B);
    for (let round = 1; round <= 3; round++) {
      byHand(remote(), at, jpeg(10 + round)); // other bytes put back at images/<id> by hand
      await sync(A);
      await sync(B);
      expect(await bytesAt(B, id, at)).toEqual([...jpeg(10 + round)]); // came back changed (F20)
      await A.store.trashPicture(id, p.id);
      await sync(A);
      await sync(B);
      await sync(A);
      for (const d of [A, B]) {
        expect((await rows(d, id)).has(at)).toBe(false);
        expect(await list(d, id)).toEqual([]);
      }
      expect(remotePictures().has(at)).toBe(false);
      expect(inTrash(remotePictures())).toHaveLength(round + 1);
    }
  });

  it('convergence: passes in any order after the trashing change nothing, and the trash does not grow', async () => {
    const { A, B, id, sync, remote, remotePictures } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    await sync(A);
    await sync(B);
    await A.store.trashPicture(id, p.id);
    await sync(A);
    await sync(B);
    // The same bytes put back twice, and other bytes once.
    for (const seed of [7, 7, 8]) {
      byHand(remote(), at, jpeg(seed));
      await sync(B);
      await sync(A);
      await A.store.trashPicture(id, p.id);
      await sync(A);
      const before = remotePictures();
      for (const d of [B, A, B, B, A, A, B]) await sync(d);
      expect(remotePictures()).toEqual(before);
      for (const d of [A, B]) {
        expect([...(await rows(d, id)).keys()].sort()).toEqual(inTrash(before).sort());
        expect(await list(d, id)).toEqual([]);
      }
    }
    // One trash copy per distinct picture: jpeg(1), jpeg(7), jpeg(8).
    expect(inTrash(remotePictures())).toHaveLength(3);
  });
});

describe('a picture that failed waits before it is tried again (3b review I2)', () => {
  /** A clock the retry memory reads. */
  function clock() {
    let t = 1_000_000;
    return { now: () => t, advance: (minutes: number) => void (t += minutes * 60_000) };
  }

  it('a picture that cannot be stored here: five passes read it once; after the wait it is read again, then the wait grows', async () => {
    const { A, B, id, s1, sync } = await twoDevices();
    const a = await add(A, id, jpeg(1));
    const at = picturePath(a.id, 'jpg');
    await sync(A);
    const full: ProjectStore = Object.create(B.store);
    full.applyPicturePull = async () => {
      throw new Error('QuotaExceededError');
    };
    const time = clock();
    const retries = new PictureRetries(time.now);
    const passB = () => syncOnce(full, B.provider, id, { pictureRetries: retries });
    for (let i = 0; i < 5; i++) {
      await A.store.writeScene(id, s1, `Edit ${i}.`);
      await sync(A);
      const result = await passB();
      expect(result.outcome).toBe('ok');
      expect(result.pictureFailures).toEqual([{ path: at, reason: 'no-room' }]); // still shown
      expect((await B.store.readScene(id, s1.id)).body).toBe(`Edit ${i}.`); // the text is untouched
    }
    expect(B.provider.count(`readBytes ${at}`)).toBe(1);
    time.advance(1);
    await passB();
    expect(B.provider.count(`readBytes ${at}`)).toBe(2);
    time.advance(1.5); // the second wait is 2 minutes
    await passB();
    expect(B.provider.count(`readBytes ${at}`)).toBe(2);
    time.advance(0.5);
    await passB();
    expect(B.provider.count(`readBytes ${at}`)).toBe(3);
    // Room again, and the writer asks for a sync: it arrives at once.
    retries.clear();
    expect((await syncOnce(B.store, B.provider, id, { pictureRetries: retries })).pictureFailures).toBeUndefined();
    expect(await bytesAt(B, id, at)).toEqual([...jpeg(1)]);
  });

  it('the waits are 1, 2, 5, 15 and then 60 minutes', () => {
    expect(PICTURE_RETRY_WAITS_MIN).toEqual([1, 2, 5, 15, 60]);
  });

  it('an upload the storage refuses is sent once in five passes', async () => {
    const { A, id } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    A.provider.failBytes = (op, path) => (op === 'writeBytes' && path === at ? new Error('The storage is full') : null);
    const retries = new PictureRetries(clock().now);
    for (let i = 0; i < 5; i++) {
      const result = await syncOnce(A.store, A.provider, id, { pictureRetries: retries });
      expect(result.pictureFailures).toEqual([{ path: at, reason: 'failed' }]);
    }
    expect(A.provider.count(`writeBytes ${at}`)).toBe(1);
  });

  it('a file that is not a picture is read again at once when it changes in the storage', async () => {
    const { B, id, remote } = await twoDevices();
    byHand(remote(), P1, new TextEncoder().encode('not a picture'));
    const retries = new PictureRetries(clock().now);
    const passB = () => syncOnce(B.store, B.provider, id, { pictureRetries: retries });
    await passB();
    await passB();
    expect(B.provider.count(`readBytes ${P1}`)).toBe(1);
    byHand(remote(), P1, jpeg(4)); // a new revision: a picture now
    expect((await passB()).pictureFailures).toBeUndefined();
    expect(B.provider.count(`readBytes ${P1}`)).toBe(2);
    expect(await bytesAt(B, id, P1)).toEqual([...jpeg(4)]);
  });

  it('a picture changed here is tried again at once: the memory is of the bytes that failed', async () => {
    const { A, id } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    A.provider.failBytes = (op, path) => (op === 'writeBytes' && path === at ? new Error('refused') : null);
    const retries = new PictureRetries(clock().now);
    await syncOnce(A.store, A.provider, id, { pictureRetries: retries });
    A.provider.failBytes = null;
    // Another picture under the same path, as a keep-both or a re-add would make it.
    await A.store.pictureDb.pictures.update([id, at], { digest: 'f'.repeat(64) });
    await syncOnce(A.store, A.provider, id, { pictureRetries: retries });
    expect(A.provider.count(`writeBytes ${at}`)).toBe(2);
  });

  it('offline and sign-in failures are not remembered: every pass tries again', async () => {
    const { A, id } = await twoDevices();
    const p = await add(A, id, jpeg(1));
    const at = picturePath(p.id, 'jpg');
    A.provider.failBytes = () => new OfflineError('x');
    const retries = new PictureRetries(clock().now);
    for (let i = 0; i < 3; i++) await syncOnce(A.store, A.provider, id, { pictureRetries: retries });
    expect(A.provider.count(`writeBytes ${at}`)).toBe(3);
  });
});
