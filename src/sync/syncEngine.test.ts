import { describe, it, expect } from 'vitest';
import { takeUnkept } from '../testing/keepGuard';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AuthRequiredError, OfflineError, type ProjectRef } from '../storage/types';
import { serializeSceneFile } from '../project/sceneFile';
import { moveNode, sceneIds } from '../project/binder';
import type { BinderNode, SceneMeta } from '../project/types';
import { LABEL_COLOURS } from '../project/types';
import { labelsOf } from '../project/manifest';
import { GDriveProvider } from '../storage/gdriveProvider';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { OneDriveProvider } from '../storage/onedriveProvider';
import type { StorageProvider } from '../storage/types';
import * as before from './testing/engineBeforePictures';
import { syncOnceBeforeTrash } from './testing/picturePhaseBeforeTrash';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { AlreadyHereError, clashesOf, linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { foldNotes } from '../notes/fold';
import { parseNoteFile } from '../notes/noteFile';
import { POSTIT_COLOURS, type NoteEvent, type NoteTarget } from '../notes/types';
import { isNotePath, isPicturePath, picturePath, pictureTrashPath } from '../project/paths';
import { picturesOf } from '../project/manifest';
import { pictureDigest } from '../store/picturesDb';
import { BOOK_MARKER, S3Provider } from '../storage/s3/s3Provider';
import { bareEtag } from '../storage/s3/s3Client';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3 } from '../storage/testing/fakeS3';

/** Settles a conflict as the writer would, after being shown its current versions. */
async function resolve(store: ProjectStore, projectId: string, path: string, choice: 'local' | 'remote' | 'both') {
  const c = (await store.listConflicts(projectId)).find((x) => x.path === path)!;
  return store.resolveConflict(projectId, path, choice, { localText: c.localText, remoteRev: c.remoteRev });
}


/**
 * A MemoryProvider that counts calls and can step in: `hook` runs before every call (1-based
 * `calls` already counts it), `onWrite` before the nth write, `onRead` after the first read of a path.
 */
class TestProvider extends MemoryProvider {
  calls = 0;
  writes = 0;
  removes = 0;
  hook: ((op: string, path?: string) => Promise<void> | void) | null = null;
  onWrite: { at: number; run: () => Promise<void> | void } | null = null;
  onRead: { path: string; run: () => Promise<void> } | null = null;
  /** Called when a write landed but its answer was lost (failAfterNext fired on it). */
  onLost: ((path: string, text: string) => void) | null = null;
  /**
   * Runs before every call on a picture file (readBytes, writeBytes, and remove of a picture path).
   * These calls are not counted in `calls`, so the text pass's failures land where they always did.
   */
  pictureHook: PictureHook | null = null;

  override async readBytes(project: ProjectRef, path: string) {
    await this.pictureHook?.('readBytes', path);
    return super.readBytes(project, path);
  }

  override async writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, contentType: string, ifRevision: string | null) {
    const lose = await this.pictureHook?.('writeBytes', path);
    const done = await super.writeBytes(project, path, bytes, contentType, ifRevision);
    if (lose) throw lose;
    return done;
  }

  private armed(): boolean {
    return (this as unknown as { afterError: Error | null }).afterError !== null;
  }

  private async pre(op: string, path?: string) {
    this.calls++;
    if (this.hook) await this.hook(op, path);
  }

  override async listProjects() {
    await this.pre('listProjects');
    return super.listProjects();
  }

  override async createProject(title: string) {
    await this.pre('createProject');
    return super.createProject(title);
  }

  override async list(project: ProjectRef) {
    await this.pre('list');
    return super.list(project);
  }

  override async read(project: ProjectRef, path: string) {
    await this.pre('read', path);
    const got = await super.read(project, path);
    if (this.onRead?.path === path) {
      const { run } = this.onRead;
      this.onRead = null;
      await run();
    }
    return got;
  }

  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    await this.pre('write', path);
    this.writes++;
    if (this.onWrite && this.onWrite.at === this.writes) {
      const { run } = this.onWrite;
      this.onWrite = null;
      await run();
    }
    const armed = this.armed();
    try {
      return await super.write(project, path, text, ifRevision);
    } catch (e) {
      if (armed && !this.armed()) this.onLost?.(path, text);
      throw e;
    }
  }

  override async remove(project: ProjectRef, path: string, ifRevision: string) {
    if (isPicturePath(path)) {
      const lose = await this.pictureHook?.('remove', path);
      await super.remove(project, path, ifRevision);
      if (lose) throw lose;
      return;
    }
    await this.pre('remove', path);
    this.removes++;
    return super.remove(project, path, ifRevision);
  }
}

interface Device {
  store: ProjectStore;
  provider: TestProvider;
}

/** What the convergence run needs of a provider: the call count, the hooks and the failure hooks. */
interface Hooked extends StorageProvider {
  calls: number;
  hook: ((op: string, path?: string) => Promise<void> | void) | null;
  onLost: ((path: string, text: string) => void) | null;
  pictureHook: PictureHook | null;
  failNext(error: Error): void;
  failAfterNext(error: Error): void;
}

/**
 * Runs before a call on a picture file. Throwing fails the call before it reaches the storage; an
 * Error returned lets a write or a removal land and then loses its answer (the call rejects with it).
 */
type PictureHook = (op: 'readBytes' | 'writeBytes' | 'remove', path: string) => Promise<Error | void> | Error | void;

/** A book's picture files in the storage, as the convergence run reads them and changes them by hand. */
interface RemotePictures {
  paths(): string[];
  bytes(path: string): Uint8Array | undefined;
  revision(path: string): string | undefined;
  /** Puts bytes at the path as someone outside the app would, under a new revision (also for the same bytes). */
  put(path: string, bytes: Uint8Array): void;
  delete(path: string): void;
}

/** A book's files in the storage, as the convergence run reads them and removes one by hand. */
interface RemoteFiles extends Iterable<[string, { text: string; revision: string }]> {
  keys(): Iterable<string>;
  get(path: string): { text: string; revision: string } | undefined;
  delete(path: string): boolean;
}

/** A storage for the convergence run: per run, providers over one storage, its files, and a last check of what was sent. */
interface ConvergeStorage {
  make(): { provider: () => Hooked; remote: (ref: ProjectRef) => RemoteFiles; pictures: (ref: ProjectRef) => RemotePictures; check: () => string | null };
}

/**
 * An S3Provider over the fake S3 with the convergence run's hooks (pre-flight F23). `failNext` fails
 * the next call before any request; `failAfterNext` lets the next PUT or DELETE reach the storage,
 * then loses its answer and the call rejects with the error given (as MemoryProvider does).
 */
class TestS3Provider extends S3Provider implements Hooked {
  calls = 0;
  hook: ((op: string, path?: string) => Promise<void> | void) | null = null;
  onLost: ((path: string, text: string) => void) | null = null;
  pictureHook: PictureHook | null = null;
  private nextError: Error | null = null;
  private box: { lose: Error | null; lost: Error | null };

  constructor(fake: FakeS3, conditionalDelete: boolean) {
    const box: { lose: Error | null; lost: Error | null } = { lose: null, lost: null };
    const lossy: typeof fetch = async (input, init) => {
      const method = init?.method ?? 'GET';
      if (box.lose && (method === 'PUT' || method === 'DELETE')) {
        await fake.fetch(input, init); // carried out; its answer never comes back
        [box.lost, box.lose] = [box.lose, null];
        throw new TypeError('Failed to fetch');
      }
      return fake.fetch(input, init);
    };
    super({
      connection: async () => ({ endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete }),
      keys: async () => FAKE_S3_KEYS,
      fetch: lossy,
      sleep: async () => {},
    });
    this.box = box;
  }

  failNext(error: Error): void {
    this.nextError = error;
  }

  failAfterNext(error: Error): void {
    this.box.lose = error;
  }

  /** Drops a failNext that never fired (what a listProjects call would do, without its requests). */
  disarm(): void {
    this.nextError = null;
  }

  private async pre(op: string, path?: string) {
    this.calls++;
    if (this.hook) await this.hook(op, path);
    if (this.nextError) {
      const error = this.nextError;
      this.nextError = null;
      throw error;
    }
  }

  /** The error a lost answer stands for, once. */
  private takeLost(): Error | null {
    const lost = this.box.lost;
    this.box.lost = null;
    return lost;
  }

  override async listProjects() {
    await this.pre('listProjects');
    return super.listProjects();
  }

  override async createProject(title: string, hint?: { bookId?: string }) {
    await this.pre('createProject');
    return super.createProject(title, hint);
  }

  override async list(project: ProjectRef) {
    await this.pre('list');
    return super.list(project);
  }

  override async read(project: ProjectRef, path: string) {
    await this.pre('read', path);
    return super.read(project, path);
  }

  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    await this.pre('write', path);
    try {
      return await super.write(project, path, text, ifRevision);
    } catch (e) {
      const lost = this.takeLost();
      if (!lost) throw e;
      this.onLost?.(path, text);
      throw lost;
    }
  }

  override async remove(project: ProjectRef, path: string, ifRevision: string) {
    const lose = isPicturePath(path) ? await this.pictureHook?.('remove', path) : await this.pre('remove', path);
    try {
      await super.remove(project, path, ifRevision);
    } catch (e) {
      throw this.takeLost() ?? e;
    }
    if (lose) throw lose;
  }

  override async readBytes(project: ProjectRef, path: string) {
    await this.pictureHook?.('readBytes', path);
    return super.readBytes(project, path);
  }

  override async writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, contentType: string, ifRevision: string | null) {
    const lose = await this.pictureHook?.('writeBytes', path);
    let done: { revision: string };
    try {
      done = await super.writeBytes(project, path, bytes, contentType, ifRevision);
    } catch (e) {
      throw this.takeLost() ?? e;
    }
    if (lose) throw lose;
    return done;
  }
}

/** The fake S3 as a convergence storage; signatures are not checked here (Task 3 proves them), to keep 300 seeds quick. */
function s3Storage(conditionalDelete: boolean): ConvergeStorage {
  return {
    make() {
      const fake = createFakeS3({ conditionalDelete, checkSignatures: false });
      const remote = (ref: ProjectRef): RemoteFiles => {
        const book = `inkcomplete/${ref.id}/`;
        const paths = () =>
          [...fake.objects.keys()]
            .filter((k) => k.startsWith(book) && k !== `${book}${BOOK_MARKER}`)
            .map((k) => k.slice(book.length))
            .filter((path) => !isPicturePath(path));
        const get = (path: string) => {
          const o = fake.objects.get(`${book}${path}`);
          return o && { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(o.body), revision: bareEtag(o.etag) };
        };
        return {
          keys: paths,
          get,
          delete: (path) => fake.objects.delete(`${book}${path}`),
          *[Symbol.iterator]() {
            for (const path of paths()) yield [path, get(path)!] as [string, { text: string; revision: string }];
          },
        };
      };
      let hand = 0;
      const pictures = (ref: ProjectRef): RemotePictures => {
        const book = `inkcomplete/${ref.id}/`;
        return {
          paths: () => [...fake.objects.keys()].filter((k) => k.startsWith(book) && isPicturePath(k.slice(book.length))).map((k) => k.slice(book.length)),
          bytes: (path) => fake.objects.get(`${book}${path}`)?.body,
          revision: (path) => {
            const o = fake.objects.get(`${book}${path}`);
            return o && bareEtag(o.etag);
          },
          // An ETag of its own, as an object written by another tool (or encrypted with SSE-KMS) has.
          put: (path, bytes) => void fake.objects.set(`${book}${path}`, { body: bytes.slice(), etag: `"hand${hand++}"`, modified: new Date().toISOString() }),
          delete: (path) => void fake.objects.delete(`${book}${path}`),
        };
      };
      const check = () => {
        const sent = fake.requests;
        for (let i = 0; i < sent.length; i++) {
          const r = sent[i]!;
          if (r.method === 'PUT' && r.headers['if-none-match'] !== '*' && r.headers['if-match'] === undefined) return `a PUT without a condition: ${r.url}`;
          if (r.method !== 'DELETE') continue;
          if (r.headers['if-match'] === undefined) return `a DELETE without If-Match: ${r.url}`;
          const before = sent[i - 1];
          if (!conditionalDelete && !(before?.method === 'HEAD' && before.url === r.url && before.status === 200)) return `a DELETE not after a HEAD that found the file: ${r.url}`;
        }
        return null;
      };
      return { provider: () => new TestS3Provider(fake, conditionalDelete), remote, pictures, check };
    },
  };
}

let n = 0;
async function device(backing: MemoryBacking): Promise<Device> {
  const store = new ProjectStore(`sync-${Date.now()}-${n++}`);
  await store.open();
  return { store, provider: new TestProvider(backing) };
}

const scenePath = (id: string) => `manuscript/${id}.md`;
const biblePath = (id: string) => `bible/${id}.md`;

/** Device A with a linked book (a novel unless `kind` says otherwise) of `scenes` scenes; device B has opened it. */
async function twoDevices(scenes = 2, kind: 'novel' | 'screenplay' = 'novel') {
  const backing: MemoryBacking = new Map();
  return { backing, ...(await twoDevicesOn(() => new TestProvider(backing), (ref) => backing.get(ref.id)!.files, scenes, kind)) };
}

/** As twoDevices, over any storage: `make` gives each device its provider, `remoteOf` the book's remote files. */
async function twoDevicesOn<P extends StorageProvider, R>(
  make: () => P,
  remoteOf: (ref: ProjectRef) => R,
  scenes: number,
  kind: 'novel' | 'screenplay',
) {
  const newDevice = async () => {
    const store = new ProjectStore(`sync-${Date.now()}-${n++}`);
    await store.open();
    return { store, provider: make() };
  };
  const A = await newDevice();
  const B = await newDevice();
  const m = await A.store.createProject('The Salt Road', kind);
  const metas: SceneMeta[] = [];
  for (let i = 0; i < scenes; i++) {
    const s = await A.store.createScene(m.id, null, `Scene ${i + 1}`);
    await A.store.writeScene(m.id, s, `Opening words of scene ${i + 1}.`);
    metas.push(s);
  }
  const ref = (await linkProject(A.store, A.provider, m.id)).ref;
  const id = await openRemoteProject(B.store, B.provider, ref);
  const sync = (d: { store: ProjectStore; provider: StorageProvider }) => syncOnce(d.store, d.provider, m.id);
  const remoteFiles = () => remoteOf(ref);
  return { A, B, id: m.id, ref, metas, sync, remoteFiles, bId: id };
}

const sorted = (files: { path: string; text: string }[]) => [...files].sort((a, b) => a.path.localeCompare(b.path));
const body = async (d: { store: ProjectStore }, projectId: string, sceneId: string) => (await d.store.readScene(projectId, sceneId)).body;
const row = (d: { store: ProjectStore }, projectId: string, path: string) => d.store.db.files.get([projectId, path]);
const binderScenes = async (d: { store: ProjectStore }, projectId: string) => sceneIds((await d.store.loadManifest(projectId)).binder);

describe('syncEngine', () => {
  it('link on A, open on B: B has the same files and binder', async () => {
    const { A, B, id, bId, ref, remoteFiles } = await twoDevices();
    expect(bId).toBe(id);
    expect(sorted(await B.store.listFiles(id))).toEqual(sorted(await A.store.listFiles(id)));
    expect((await B.store.loadManifest(id)).binder).toEqual((await A.store.loadManifest(id)).binder);
    expect(await B.store.sceneIndex(id)).toHaveLength(2);
    expect(await B.store.getBinding(id)).toEqual({ provider: 'local', ref });
    expect(await A.store.getBinding(id)).toEqual({ provider: 'local', ref });
    for (const d of [A, B]) {
      for (const f of (await d.store.syncSnapshot(id)).files) {
        expect(f).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(f.path)!.revision });
      }
    }
    expect([...remoteFiles().keys()].sort()).toEqual((await A.store.listFiles(id)).map((f) => f.path).sort());
  });

  it('openRemoteProject refuses a book that is already on this device', async () => {
    const { B, ref } = await twoDevices();
    await expect(openRemoteProject(B.store, B.provider, ref)).rejects.toBeInstanceOf(AlreadyHereError);
  });

  it('linkProject refuses a book that is already linked', async () => {
    const { A, id } = await twoDevices();
    await expect(linkProject(A.store, A.provider, id)).rejects.toThrow();
  });

  it('linking a book that was linked before to another storage pushes everything there and deletes nothing locally', async () => {
    const { A, id } = await twoDevices();
    await A.store.trash(id, (await binderScenes(A, id))[1]!);
    const before = sorted(await A.store.listFiles(id));
    await A.store.clearBinding(id);
    const elsewhere: MemoryBacking = new Map();
    const other = new TestProvider(elsewhere);
    const ref2 = (await linkProject(A.store, other, id)).ref;
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(await syncOnce(A.store, other, id)).toMatchObject({ pushed: 0, pulled: 0, outcome: 'ok' });
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    // A third device opening the new folder gets the whole book.
    const C = await device(elsewhere);
    const cId = await openRemoteProject(C.store, C.provider, ref2);
    expect(sorted(await C.store.listFiles(cId))).toEqual(before);
  });

  it('linking again to the same storage reuses the folder that holds the book', async () => {
    const { A, id, backing, ref } = await twoDevices();
    const before = sorted(await A.store.listFiles(id));
    await A.store.clearBinding(id);
    expect((await linkProject(A.store, A.provider, id)).ref.id).toBe(ref.id);
    expect(backing.size).toBe(1);
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect((await A.store.syncSnapshot(id)).files.every((f) => !f.dirty)).toBe(true);
  });

  it('an edit on A reaches B after A syncs then B syncs', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'The tide came in.');
    expect(await sync(A)).toMatchObject({ pushed: 1, outcome: 'ok' });
    expect(await sync(B)).toMatchObject({ pulled: 1, pushed: 0, conflicts: 0, outcome: 'ok' });
    expect(await body(B, id, metas[0]!.id)).toBe('The tide came in.');
    expect(await row(B, id, scenePath(metas[0]!.id))).toMatchObject({ dirty: false });
  });

  it('edits to different scenes on A and B both survive', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'A wrote this.');
    await B.store.writeScene(id, metas[1]!, 'B wrote this.');
    await sync(A);
    expect(await sync(B)).toMatchObject({ pushed: 1, pulled: 1, conflicts: 0 });
    await sync(A);
    for (const d of [A, B]) {
      expect(await body(d, id, metas[0]!.id)).toBe('A wrote this.');
      expect(await body(d, id, metas[1]!.id)).toBe('B wrote this.');
    }
  });

  it('edits to the same scene on A and B: B records a conflict, neither text is lost, remote still has A', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A version.');
    await B.store.writeScene(id, metas[0]!, 'B version.');
    await sync(A);
    const result = await sync(B);
    expect(result).toMatchObject({ conflicts: 1, outcome: 'ok' });
    const conflicts = await B.store.listConflicts(id);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ path, remoteRev: remoteFiles().get(path)!.revision });
    expect(conflicts[0]!.localText).toContain('B version.');
    expect(conflicts[0]!.remoteText).toContain('A version.');
    expect(await body(B, id, metas[0]!.id)).toBe('B version.');
    expect(await row(B, id, path)).toMatchObject({ dirty: true });
    expect(remoteFiles().get(path)!.text).toContain('A version.');
    // The same unresolved conflict is not recorded again on the next pass.
    expect(await sync(B)).toMatchObject({ conflicts: 0, pushed: 0 });
    expect(remoteFiles().get(path)!.text).toContain('A version.');
  });

  it('identical edits on both sides are not a conflict', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    const text = serializeSceneFile({ ...metas[0]!, updated: '2026-12-05T10:00:00.000Z' }, 'Same words.');
    await A.store.writeRawFile(id, path, text);
    await B.store.writeRawFile(id, path, text);
    takeUnkept(); // both devices are written by hand here, as the editor never does: it keeps the old text first
    await sync(A);
    const writesBefore = B.provider.writes;
    expect(await sync(B)).toMatchObject({ conflicts: 0, outcome: 'ok' });
    expect(B.provider.writes).toBe(writesBefore);
    expect(await B.store.listConflicts(id)).toEqual([]);
    expect(await row(B, id, path)).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(path)!.revision });
  });

  it('scenes added on both sides: both binders end with both scenes', async () => {
    const { A, B, id, sync } = await twoDevices();
    const sa = await A.store.createScene(id, null, 'From A');
    const sb = await B.store.createScene(id, null, 'From B');
    await sync(A);
    expect(await sync(B)).toMatchObject({ clashes: [] });
    await sync(A);
    for (const d of [A, B]) {
      const ids = await binderScenes(d, id);
      expect(ids).toEqual(expect.arrayContaining([sa.id, sb.id]));
      expect(new Set(ids).size).toBe(ids.length);
      expect((await d.store.readScene(id, sa.id)).meta.title).toBe('From A');
      expect((await d.store.readScene(id, sb.id)).meta.title).toBe('From B');
    }
    expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
  });

  it('a scene trashed on A disappears from B manuscript and appears in B trash', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    await sync(A);
    expect(remoteFiles().has(scenePath(sceneId))).toBe(false);
    expect(remoteFiles().has(`trash/${sceneId}.md`)).toBe(true);
    await sync(B);
    expect(await row(B, id, scenePath(sceneId))).toBeUndefined();
    expect((await row(B, id, `trash/${sceneId}.md`))!.text).toContain('Opening words of scene 1.');
    expect(await binderScenes(B, id)).toEqual([metas[1]!.id]);
    expect((await B.store.sceneIndex(id)).map((e) => e.id)).toEqual([metas[1]!.id]);
  });

  it('a scene trashed on A but edited on B comes back on A with the edit', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    await sync(A);
    await B.store.writeScene(id, metas[0]!, 'B kept writing.');
    await sync(B);
    expect(await body(B, id, sceneId)).toBe('B kept writing.');
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('B kept writing.');
    await sync(A);
    expect(await body(A, id, sceneId)).toBe('B kept writing.');
    expect(await binderScenes(A, id)).toContain(sceneId);
    expect(await sync(B)).toMatchObject({ pushed: 0 });
    expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
  });

  it('a scene edited on B and synced before A trashed it comes back on A with the edit', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const sceneId = metas[0]!.id;
    await B.store.writeScene(id, metas[0]!, 'B kept writing.');
    await sync(B);
    await A.store.trash(id, sceneId);
    await sync(A);
    expect(await body(A, id, sceneId)).toBe('B kept writing.');
    expect(await binderScenes(A, id)).toContain(sceneId);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    await sync(B);
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(await body(B, id, sceneId)).toBe('B kept writing.');
  });

  it('a pass interrupted halfway (provider fails on the 3rd write) is completed by the next pass with no duplicates', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices(0);
    for (let i = 0; i < 4; i++) {
      const s = await A.store.createScene(id, null, `New ${i}`);
      await A.store.writeScene(id, s, `Words ${i}.`);
    }
    // The third write reaches the remote, but its response is lost.
    A.provider.onWrite = { at: A.provider.writes + 3, run: () => A.provider.failAfterNext(new OfflineError('lost')) };
    expect(await sync(A)).toMatchObject({ pushed: 2, outcome: 'offline' });
    expect(await sync(A)).toMatchObject({ conflicts: 0, clashes: [], outcome: 'ok' });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect((await A.store.syncSnapshot(id)).files.every((f) => !f.dirty)).toBe(true);
    expect(remoteFiles().size).toBe(5);
    await sync(B);
    const ids = await binderScenes(B, id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(sorted(await B.store.listFiles(id))).toEqual(sorted(await A.store.listFiles(id)));
  });

  it('offline: outcome offline, dirty files stay dirty', async () => {
    const { A, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Unsent.');
    A.provider.setOffline(true);
    expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'offline' });
    expect(await row(A, id, scenePath(metas[0]!.id))).toMatchObject({ dirty: true });
    A.provider.setOffline(false);
    expect(await sync(A)).toMatchObject({ pushed: 1, outcome: 'ok' });
  });

  it('auth failure mid-pass: outcome auth, already pushed files are clean, the rest stay dirty', async () => {
    const { A, id, metas, sync } = await twoDevices(3);
    for (const s of metas) await A.store.writeScene(id, s, `Edited ${s.id}.`);
    A.provider.onWrite = { at: A.provider.writes + 2, run: () => A.provider.failNext(new AuthRequiredError('sign in')) };
    expect(await sync(A)).toMatchObject({ pushed: 1, outcome: 'auth' });
    const states = await Promise.all(metas.map(async (s) => (await row(A, id, scenePath(s.id)))!.dirty));
    expect(states.filter((dirty) => !dirty)).toHaveLength(1);
    expect(states.filter((dirty) => dirty)).toHaveLength(2);
    expect(await sync(A)).toMatchObject({ pushed: 2, outcome: 'ok' });
  });

  it('remote folder gone: outcome gone, local book untouched', async () => {
    const { A, id, metas, sync, backing, ref } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Still mine.');
    const before = await A.store.syncSnapshot(id);
    backing.delete(ref.id);
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0, outcome: 'gone' });
    expect(await A.store.syncSnapshot(id)).toEqual(before);
    expect(await A.store.getBinding(id)).toEqual({ provider: 'local', ref });
  });

  it('a write rejected with ConflictError is retried as a pull or conflict on the next pass', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await B.store.writeScene(id, metas[0]!, 'B version.');
    // A pushes its own edit after B listed the folder and before B writes.
    B.provider.onWrite = {
      at: B.provider.writes + 1,
      run: async () => {
        await A.store.writeScene(id, metas[0]!, 'A version.');
        await sync(A);
      },
    };
    expect(await sync(B)).toMatchObject({ pushed: 0, conflicts: 0, outcome: 'ok' });
    expect(await row(B, id, path)).toMatchObject({ dirty: true });
    expect(remoteFiles().get(path)!.text).toContain('A version.');
    expect(await sync(B)).toMatchObject({ conflicts: 1 });
    expect((await B.store.listConflicts(id))[0]!.remoteText).toContain('A version.');
    expect(await body(B, id, metas[0]!.id)).toBe('B version.');
  });

  it('a write whose response was lost is neither pushed twice nor a conflict', async () => {
    const { A, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Sent once.');
    A.provider.failAfterNext(new OfflineError('lost'));
    expect(await sync(A)).toMatchObject({ outcome: 'offline' });
    const writes = A.provider.writes;
    expect(await sync(A)).toMatchObject({ pushed: 0, conflicts: 0, outcome: 'ok' });
    expect(A.provider.writes).toBe(writes);
    expect(await row(A, id, scenePath(metas[0]!.id))).toMatchObject({ dirty: false });
  });

  it('a manifest merge with a clash reports it and keeps the local position', async () => {
    const backing: MemoryBacking = new Map();
    const A = await device(backing);
    const B = await device(backing);
    const m = await A.store.createProject('Two Rivers', 'novel');
    const f1 = await A.store.createFolder(m.id, null, 'Part One');
    const f2 = await A.store.createFolder(m.id, null, 'Part Two');
    const s = await A.store.createScene(m.id, null, 'Wanderer');
    const ref = (await linkProject(A.store, A.provider, m.id)).ref;
    await openRemoteProject(B.store, B.provider, ref);
    await A.store.updateBinder(m.id, (b) => moveNode(b, s.id, f1, 0));
    await B.store.updateBinder(m.id, (b) => moveNode(b, s.id, f2, 0));
    await syncOnce(A.store, A.provider, m.id);
    const result = await syncOnce(B.store, B.provider, m.id);
    expect(result.clashes).toEqual([expect.stringContaining('moved on both devices')]);
    expect(result.conflicts).toBe(0);
    const inFolder = async (d: Device, folder: string) => {
      const node = (await d.store.loadManifest(m.id)).binder.find((x) => x.id === folder);
      return node?.type === 'folder' ? node.children.map((c) => c.id) : null;
    };
    expect(await inFolder(B, f2)).toEqual([s.id]);
    expect(await inFolder(B, f1)).toEqual([]);
    expect(await row(B, m.id, 'project.json')).toMatchObject({ dirty: false });
    await syncOnce(A.store, A.provider, m.id);
    expect(await inFolder(A, f2)).toEqual([s.id]);
    expect((await A.store.loadManifest(m.id)).binder).toEqual((await B.store.loadManifest(m.id)).binder);
  });

  it('a binder change made while a manifest merge is in flight is kept', async () => {
    const { A, B, id, sync, remoteFiles } = await twoDevices();
    await A.store.createFolder(id, null, 'From A');
    await B.store.createFolder(id, null, 'From B');
    await sync(A);
    // While B reads the remote manifest, the writer adds another folder on B.
    B.provider.onRead = { path: 'project.json', run: async () => void (await B.store.createFolder(id, null, 'Added mid-pass')) };
    await sync(B);
    await sync(B);
    const titles = async (d: Device) =>
      (await d.store.loadManifest(id)).binder.flatMap((node) => (node.type === 'folder' ? [node.title] : []));
    expect(await titles(B)).toEqual(expect.arrayContaining(['From A', 'From B', 'Added mid-pass']));
    expect(remoteFiles().get('project.json')!.text).toContain('Added mid-pass');
    expect(await row(B, id, 'project.json')).toMatchObject({ dirty: false });
  });

  it('a file written again at a path deleted here wins over the deletion', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    const text = (await row(A, id, path))!.text;
    await A.store.trash(id, metas[0]!.id);
    await A.store.writeRawFile(id, path, text.replace('Opening words', 'Restored words'));
    await A.store.updateBinder(id, (b) => [...b, { id: metas[0]!.id, type: 'scene' }]);
    await sync(A);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(remoteFiles().get(path)!.text).toContain('Restored words');
    expect(await row(A, id, path)).toMatchObject({ dirty: false });
  });

  it('a scene the other device dropped from the binder while this device edited it stays in the binder', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const sceneId = metas[0]!.id;
    // B edits the scene; A's binder loses it without the file being deleted remotely.
    await B.store.writeScene(id, metas[0]!, 'B kept writing.');
    await A.store.updateBinder(id, (b) => b.filter((node) => node.id !== sceneId));
    await sync(A);
    await sync(B);
    expect(await binderScenes(B, id)).toContain(sceneId);
    expect(await body(B, id, sceneId)).toBe('B kept writing.');
    await sync(A);
    expect(await binderScenes(A, id)).toContain(sceneId);
  });

  it('a remote folder emptied by hand: every file is pushed again and nothing is deleted locally', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const before = sorted(await A.store.listFiles(id));
    remoteFiles().clear();
    expect(await sync(A)).toMatchObject({ pulled: 0, pushed: before.length, outcome: 'ok' });
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(await binderScenes(A, id)).toEqual(metas.map((m) => m.id));
    expect(sorted([...remoteFiles()].map(([path, f]) => ({ path, text: f.text })))).toEqual(before);
    expect(await sync(A)).toMatchObject({ pushed: 0, pulled: 0 });
  });

  it('one scene file deleted remotely by hand is pushed again and stays in the binder', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    remoteFiles().delete(path);
    expect(await sync(A)).toMatchObject({ pushed: 1, pulled: 0 });
    expect(await body(A, id, metas[0]!.id)).toBe('Opening words of scene 1.');
    expect(await binderScenes(A, id)).toContain(metas[0]!.id);
    expect(remoteFiles().get(path)!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect(await body(B, id, metas[0]!.id)).toBe('Opening words of scene 1.');
  });

  it('a trashed scene is removed remotely only after its trash copy is there: a pass stopped at the first write loses nothing', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    A.provider.hook = (op) => {
      if (op === 'write') A.provider.setOffline(true);
    };
    expect(await sync(A)).toMatchObject({ outcome: 'offline' });
    A.provider.hook = null;
    A.provider.setOffline(false);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect(await body(B, id, sceneId)).toBe('Opening words of scene 1.');
    await sync(A);
    expect(remoteFiles().has(scenePath(sceneId))).toBe(false);
    expect(remoteFiles().get(`trash/${sceneId}.md`)!.text).toContain('Opening words of scene 1.');
    await sync(B);
    expect((await row(B, id, `trash/${sceneId}.md`))!.text).toContain('Opening words of scene 1.');
    expect(await row(B, id, scenePath(sceneId))).toBeUndefined();
  });

  it('a scene is not removed remotely while its trash copy failed to arrive', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    await A.store.trash(id, sceneId);
    // Another trash copy lands just before A writes its own, so A's write is refused.
    A.provider.onWrite = {
      at: A.provider.writes + 1,
      run: () => void remoteFiles().set(`trash/${sceneId}.md`, { text: 'other', revision: 'o1', modified: '' }),
    };
    await sync(A);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toContain('Opening words of scene 1.');
    expect((await A.store.syncSnapshot(id)).tombstones).toHaveLength(1);
  });

  it('a deletion kept by resolving a conflict is carried out remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await B.store.writeScene(id, metas[0]!, 'B text.');
    await sync(B);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await sync(A);
    await A.store.trash(id, metas[0]!.id);
    await resolve(A.store, id, path, 'local');
    await A.store.db.files.delete([id, `trash/${metas[0]!.id}.md`]);
    takeUnkept(); // the test takes the trash copy away itself, as no code path does
    await sync(A);
    expect(remoteFiles().has(path)).toBe(false);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a clean scene with a trash copy of its own is pushed again, not deleted, when the remote folder is emptied', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    const text = (await row(A, id, scenePath(sceneId)))!.text;
    await A.store.trash(id, sceneId);
    await sync(A);
    await A.store.writeRawFile(id, scenePath(sceneId), text);
    await A.store.updateBinder(id, (b) => [...b, { id: sceneId, type: 'scene' }]);
    await sync(A);
    const before = sorted(await A.store.listFiles(id));
    remoteFiles().clear();
    await sync(A);
    expect(sorted(await A.store.listFiles(id))).toEqual(before);
    expect(remoteFiles().get(scenePath(sceneId))!.text).toBe(text);
    // The trash copy too (step 8, D6): with no project.json listed the folder was emptied, not the
    // trash file removed on another device, so it is pushed again and stays here.
    expect(remoteFiles().get(`trash/${sceneId}.md`)!.text).toBe(text);
    expect((await A.store.removedFromTrash(id))).toEqual([]);
  });

  /** A edits scene 1 and syncs; B, behind, trashes it: it comes back with A's text, and an older trash copy stays everywhere. */
  async function staleTrash() {
    const t = await twoDevices();
    const { A, B, id, metas, sync } = t;
    await A.store.writeScene(id, metas[0]!, 'T2 newer words.');
    await sync(A);
    await B.store.trash(id, metas[0]!.id);
    await sync(B);
    return t;
  }

  it('a scene removed remotely by hand is not deleted because an older trash copy of it is around', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await staleTrash();
    const X = metas[0]!;
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await body(A, id, X.id)).toBe('T2 newer words.');
    expect(await body(B, id, X.id)).toBe('T2 newer words.');
    expect(remoteFiles().get(`trash/${X.id}.md`)!.text).toContain('Opening words of scene 1.');
    remoteFiles().delete(scenePath(X.id));
    // Since step 8 a trash copy that arrived after this device last wrote the scene counts as "trashed
    // elsewhere" (the copy and the removal can come in different passes), so A, which pulled the trash
    // copy after writing T2, takes the removal for a trashing: it keeps its text in the trash and as a
    // version. B, which made that trash copy itself, pushes the scene again, and A gets it back.
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    for (const d of [A, B]) expect(await body(d, id, X.id)).toBe('T2 newer words.');
    expect(remoteFiles().get(scenePath(X.id))!.text).toContain('T2 newer words.');
    expect((await A.store.listFiles(id)).filter((f) => f.path.startsWith('trash/') && f.text.includes('T2 newer words.'))).toHaveLength(1);
  });

  it('a trashed scene is not removed remotely while this device\'s trash copy conflicts with the remote one', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await staleTrash();
    const X = metas[0]!;
    const trash = `trash/${X.id}.md`;
    // A has not pulled B's trash copy; it edits the scene and trashes it.
    await A.store.writeScene(id, X, 'T3 newest words.');
    await A.store.trash(id, X.id);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    expect((await A.store.listConflicts(id)).map((c) => c.path)).toEqual([trash]);
    expect(remoteFiles().get(scenePath(X.id))!.text).toContain('T2 newer words.');
    await sync(B);
    expect(await body(B, id, X.id)).toBe('T2 newer words.');
    // Whatever the writer picks for the trash conflict, T3 is kept.
    await resolve(A.store, id, trash, 'remote');
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    for (const d of [A, B]) expect((await d.store.listFiles(id)).some((f) => f.path.startsWith('trash/') && f.text.includes('T3 newest words.'))).toBe(true);
    expect([...remoteFiles().values()].some((f) => f.text.includes('T3 newest words.'))).toBe(true);
  });

  const everywhereHas = async (devices: Device[], projectId: string, remote: Map<string, { text: string }>, words: string) => [
    ...(await Promise.all(devices.map(async (d) => (await d.store.listFiles(projectId)).some((f) => f.text.includes(words))))),
    [...remote.values()].some((f) => f.text.includes(words)),
  ];

  it('a scene edited and trashed, brought back with older text and trashed again keeps the edited text', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'T2 edited then trashed.');
    await A.store.trash(id, X.id);
    A.provider.hook = (op) => {
      if (op === 'remove') throw new OfflineError('off');
    };
    await sync(A);
    A.provider.hook = null;
    for (let i = 0; i < 2; i++) {
      await sync(B);
      await sync(A);
    }
    await A.store.trash(id, X.id).catch(() => undefined); // the writer wanted it gone
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await everywhereHas([A, B], id, remoteFiles(), 'T2 edited then trashed.')).toEqual([true, true, true]);
  });

  it('a newer local text is kept in the trash when a trash copy with other text arrives for a scene removed remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'T2 newer words.');
    await sync(A);
    await B.store.trash(id, X.id); // B is behind: its trash copy holds the old text
    remoteFiles().delete(scenePath(X.id)); // by hand
    await sync(B);
    await sync(A);
    for (let i = 0; i < 2; i++) {
      await sync(A);
      await sync(B);
    }
    expect(await everywhereHas([A, B], id, remoteFiles(), 'T2 newer words.')).toEqual([true, true, true]);
    expect(await A.store.listConflicts(id)).toEqual([]);
  });

  it('a conflict holding the only copy of the other text is kept when the path is pushed again', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await B.store.writeScene(id, metas[0]!, 'B text.');
    await sync(A);
    expect(await sync(B)).toMatchObject({ conflicts: 1 });
    remoteFiles().delete(path); // by hand
    await sync(B); // B's text goes back into the empty path
    await sync(A); // A, clean, takes it
    expect(await body(A, id, metas[0]!.id)).toBe('B text.');
    const conflicts = await B.store.listConflicts(id);
    expect(conflicts.map((c) => c.path)).toEqual([path]);
    expect(conflicts[0]!.remoteText).toContain('A text.');
  });

  it('a conflict whose local text now equals the remote text is retired on the next pass', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await B.store.writeScene(id, metas[0]!, 'B text.');
    await sync(B);
    await sync(A);
    const [conflict] = await A.store.listConflicts(id);
    await A.store.writeRawFile(id, path, conflict!.remoteText);
    expect(await sync(A)).toMatchObject({ conflicts: 0, pushed: 0 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(await row(A, id, path)).toMatchObject({ dirty: false });
  });

  it('a lost write response followed by more typing is not a conflict', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    await A.store.writeScene(id, metas[0]!, 'Draft one.');
    A.provider.failAfterNext(new OfflineError('lost'));
    expect(await sync(A)).toMatchObject({ outcome: 'offline' });
    const { meta } = await A.store.readScene(id, metas[0]!.id);
    await A.store.writeScene(id, meta, 'Draft one. And more.');
    // The next pass also dies at its write; the one after must still see its own text.
    A.provider.hook = (op) => {
      if (op === 'write') A.provider.setOffline(true);
    };
    expect(await sync(A)).toMatchObject({ outcome: 'offline', conflicts: 0 });
    A.provider.hook = null;
    A.provider.setOffline(false);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 1 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(remoteFiles().get(path)!.text).toContain('Draft one. And more.');
    expect(await row(A, id, path)).toMatchObject({ dirty: false, pushing: null });
  });

  it('a conflict is retired when the other device then trashes the scene; the local text is pushed back', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const s = metas[0]!;
    await A.store.writeScene(id, s, 'A text.');
    await B.store.writeScene(id, s, 'B text.');
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    await B.store.trash(id, s.id);
    await sync(B);
    await sync(A);
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(remoteFiles().get(scenePath(s.id))!.text).toContain('A text.');
    expect(remoteFiles().get(`trash/${s.id}.md`)!.text).toContain('B text.');
    expect(await body(A, id, s.id)).toBe('A text.');
  });

  it('a conflict whose remote side changes again is updated, not duplicated; it is retired once both sides agree', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    const s = metas[0]!;
    const path = scenePath(s.id);
    await A.store.writeScene(id, s, 'A text.');
    await B.store.writeScene(id, s, 'B text.');
    await sync(B);
    await sync(A);
    const { meta } = await B.store.readScene(id, s.id);
    await B.store.writeScene(id, meta, 'B again.');
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 1 });
    const conflicts = await A.store.listConflicts(id);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.remoteText).toContain('B again.');
    // B adopts A's exact text: the two sides agree and the conflict goes away.
    await B.store.writeRawFile(id, path, (await row(A, id, path))!.text);
    await sync(B);
    expect(await sync(A)).toMatchObject({ conflicts: 0 });
    expect(await A.store.listConflicts(id)).toEqual([]);
    expect(await row(A, id, path)).toMatchObject({ dirty: false });
  });

  it('a scene file that arrives without its manifest is added to the binder on a later pass', async () => {
    const { A, B, id, sync } = await twoDevices();
    const s = await B.store.createScene(id, null, 'Orphan');
    await B.store.writeScene(id, s, 'Orphan words.');
    B.provider.hook = (op, path) => {
      if (op === 'write' && path === 'project.json') B.provider.setOffline(true);
    };
    expect(await sync(B)).toMatchObject({ outcome: 'offline' });
    await sync(A);
    expect((await A.store.listFiles(id)).some((f) => f.path === scenePath(s.id))).toBe(true);
    await sync(A);
    expect(await binderScenes(A, id)).toContain(s.id);
    expect(await body(A, id, s.id)).toBe('Orphan words.');
  });

  it('a corrupt remote project.json is refused before anything is pulled; local pushes go on', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    remoteFiles().set('project.json', { text: '{oops', revision: 'x1', modified: '' });
    remoteFiles().set('manuscript/zzzzzzzzzzzz.md', { text: 'stray', revision: 'y1', modified: '' });
    await A.store.writeScene(id, metas[0]!, 'Still writing.');
    const before = await A.store.loadManifest(id);
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, pushed: 1, problem: 'remote-corrupt' });
    expect(remoteFiles().get(scenePath(metas[0]!.id))!.text).toContain('Still writing.');
    expect(await A.store.loadManifest(id)).toEqual(before);
    expect(await row(A, id, 'manuscript/zzzzzzzzzzzz.md')).toBeUndefined();
    expect(remoteFiles().get('project.json')!.text).toBe('{oops');
  });

  it('a newer-format remote project.json is refused before any other file of the book is pulled', async () => {
    const { A, id, sync, remoteFiles } = await twoDevices();
    const newer = { ...(await A.store.loadManifest(id)), formatVersion: 2 };
    remoteFiles().set('project.json', { text: JSON.stringify(newer), revision: 'x2', modified: '' });
    remoteFiles().set('manuscript/zzzzzzzzzzzz.md', { text: 'v2 scene', revision: 'y2', modified: '' });
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, problem: 'remote-format' });
    expect(await row(A, id, 'manuscript/zzzzzzzzzzzz.md')).toBeUndefined();
    expect((await A.store.loadManifest(id)).formatVersion).toBe(1);
  });

  describe('an empty or unreadable remote file', () => {
    it('a zero-byte remote scene never replaces clean local text: the local text is pushed over it', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const path = scenePath(metas[0]!.id);
      remoteFiles().set(path, { text: '', revision: 'e1', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 0, outcome: 'ok' });
      expect(await body(A, id, metas[0]!.id)).toBe('Opening words of scene 1.');
      expect(remoteFiles().get(path)!.text).toContain('Opening words of scene 1.');
      expect(await A.store.listConflicts(id)).toEqual([]);
      expect(await row(A, id, path)).toMatchObject({ dirty: false, remoteRev: remoteFiles().get(path)!.revision });
    });

    it('a whitespace-only remote scene under a local edit: the edit is pushed over it, no conflict', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const path = scenePath(metas[0]!.id);
      await A.store.writeScene(id, metas[0]!, 'Newer words.');
      remoteFiles().set(path, { text: ' \n', revision: 'e2', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 0, outcome: 'ok' });
      expect(remoteFiles().get(path)!.text).toContain('Newer words.');
      expect(await A.store.listConflicts(id)).toEqual([]);
    });

    it('a zero-byte remote project.json is not a problem: the local manifest is pushed over it', async () => {
      const { A, id, sync, remoteFiles } = await twoDevices();
      remoteFiles().set('project.json', { text: '', revision: 'e3', modified: '' });
      const result = await sync(A);
      expect(result.problem).toBeUndefined();
      expect(result.outcome).toBe('ok');
      const local = (await A.store.listFiles(id)).find((f) => f.path === 'project.json')!.text;
      expect(remoteFiles().get('project.json')!.text).toBe(local);
      expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    });

    it('a remote scene without front matter over a clean local scene is a conflict, recorded once', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const path = scenePath(metas[0]!.id);
      remoteFiles().set(path, { text: 'Words with no card at all.', revision: 'n1', modified: '' });
      expect(await sync(A)).toMatchObject({ conflicts: 1, pulled: 0 });
      expect(await sync(A)).toMatchObject({ conflicts: 0, pulled: 0 });
      expect(await body(A, id, metas[0]!.id)).toBe('Opening words of scene 1.');
      const conflicts = await A.store.listConflicts(id);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({ path, remoteText: 'Words with no card at all.', remoteRev: 'n1' });
      expect(remoteFiles().get(path)!.text).toBe('Words with no card at all.');
    });

    it('a scene trashed here whose remote file became empty is not brought back; the empty file is removed', async () => {
      const { A, id, metas, sync, remoteFiles } = await twoDevices();
      const sceneId = metas[0]!.id;
      const path = scenePath(sceneId);
      await A.store.trash(id, sceneId);
      remoteFiles().set(path, { text: '', revision: 'e5', modified: '' });
      await sync(A);
      expect(await row(A, id, path)).toBeUndefined();
      expect(await binderScenes(A, id)).not.toContain(sceneId);
      expect(remoteFiles().has(path)).toBe(false);
      expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    });

    it('an empty remote file with no local file creates nothing here', async () => {
      const { A, id, sync, remoteFiles } = await twoDevices();
      const stray = 'manuscript/zzzzzzzzzzzz.md';
      remoteFiles().set(stray, { text: '', revision: 'e4', modified: '' });
      expect(await sync(A)).toMatchObject({ pulled: 0, conflicts: 0, outcome: 'ok' });
      expect(await row(A, id, stray)).toBeUndefined();
      expect(await binderScenes(A, id)).not.toContain('zzzzzzzzzzzz');
    });
  });

  it('a remote project.json of another book is refused: nothing pulled, nothing pushed', async () => {
    const { A, id, metas, sync, remoteFiles } = await twoDevices();
    const other = { ...(await A.store.loadManifest(id)), id: 'otherbook123', title: 'Another Book' };
    remoteFiles().set('project.json', { text: JSON.stringify(other), revision: 'f1', modified: '' });
    remoteFiles().set('manuscript/zzzzzzzzzzzz.md', { text: 'stray', revision: 'y1', modified: '' });
    await A.store.writeScene(id, metas[0]!, 'Not for that folder.');
    const before = await A.store.loadManifest(id);
    const writes = A.provider.writes;
    expect(await sync(A)).toMatchObject({ outcome: 'ok', pulled: 0, pushed: 0, problem: 'remote-corrupt' });
    expect(await A.store.loadManifest(id)).toEqual(before);
    expect(A.provider.writes).toBe(writes);
    expect(A.provider.removes).toBe(0);
    expect(await row(A, id, 'manuscript/zzzzzzzzzzzz.md')).toBeUndefined();
    expect(remoteFiles().get(scenePath(metas[0]!.id))!.text).not.toContain('Not for that folder.');
  });

  it('a manifest row written by an older version (no baseText field) still merges', async () => {
    const { A, B, id, metas, sync } = await twoDevices(3);
    await A.store.updateBinder(id, (b) => moveNode(b, metas[2]!.id, null, 0));
    await B.store.updateBinder(id, (b) => moveNode(b, metas[1]!.id, null, 0));
    await sync(B);
    const manifestRow = (await A.store.db.files.get([id, 'project.json']))!;
    const { baseText: _dropped, ...older } = manifestRow;
    await A.store.db.files.put(older as typeof manifestRow);
    expect(await sync(A)).toMatchObject({ outcome: 'ok' });
    expect(await binderScenes(A, id)).toHaveLength(3);
  });

  it('"keep it removed" keeps the other device\'s text in the trash and on remote, while the scene is removed remotely', async () => {
    const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
    const sceneId = metas[0]!.id;
    const path = scenePath(sceneId);
    await B.store.writeScene(id, metas[0]!, 'B text only.');
    await sync(B);
    await A.store.writeScene(id, metas[0]!, 'A text.');
    await sync(A);
    await A.store.trash(id, sceneId);
    await resolve(A.store, id, path, 'local');
    await sync(A);
    await sync(A);
    expect(remoteFiles().has(path)).toBe(false);
    const remoteTrash = [...remoteFiles()].filter(([p]) => p.startsWith('trash/')).map(([, f]) => f.text);
    expect(remoteTrash.some((t) => t.includes('B text only.') && t.includes('(other device)'))).toBe(true);
    const localTrash = (await A.store.listFiles(id)).filter((f) => f.path.startsWith('trash/')).map((f) => f.text);
    expect(localTrash.some((t) => t.includes('B text only.'))).toBe(true);
  });

  it('openRemoteProject drops binder entries whose file is not in the folder at all', async () => {
    const { A, id, ref, backing, remoteFiles } = await twoDevices();
    const s = await A.store.createScene(id, null, 'Lost');
    await syncOnce(A.store, A.provider, id);
    remoteFiles().delete(scenePath(s.id));
    const C = await device(backing);
    await openRemoteProject(C.store, C.provider, ref);
    expect(await binderScenes(C, id)).not.toContain(s.id);
    expect(await binderScenes(C, id)).toHaveLength(2);
  });

  it('openRemoteProject: a listed file that vanishes before it is read leaves no dangling entry after the first pass', async () => {
    const { metas, ref, backing, remoteFiles, id } = await twoDevices();
    const path = scenePath(metas[0]!.id);
    const C = await device(backing);
    C.provider.hook = (op, p) => {
      if (op === 'read' && p === path) remoteFiles().delete(path);
    };
    await openRemoteProject(C.store, C.provider, ref);
    C.provider.hook = null;
    await syncOnce(C.store, C.provider, id);
    expect(await binderScenes(C, id)).toEqual([metas[1]!.id]);
  });

  it('linkProject after a lost createProject response reuses the folder it made', async () => {
    const backing: MemoryBacking = new Map();
    const C = await device(backing);
    const m = await C.store.createProject('Other', 'novel');
    await C.store.createScene(m.id, null, 'One');
    C.provider.hook = (op) => {
      if (op === 'createProject') C.provider.failAfterNext(new OfflineError('lost'));
    };
    await expect(linkProject(C.store, C.provider, m.id)).rejects.toBeInstanceOf(OfflineError);
    C.provider.hook = null;
    expect(await C.store.getBinding(m.id)).toBeNull();
    // The lost call made an empty folder; write the book's project.json into it as a partial first push would.
    const [made] = [...backing.keys()];
    backing.get(made!)!.files.set('project.json', { text: (await C.store.listFiles(m.id)).find((f) => f.path === 'project.json')!.text, revision: 'p1', modified: '' });
    const ref = (await linkProject(C.store, C.provider, m.id)).ref;
    expect(ref.id).toBe(made);
    expect(backing.size).toBe(1);
    expect((await syncOnce(C.store, C.provider, m.id)).conflicts).toBe(0);
    expect([...backing.get(made!)!.files.keys()].sort()).toEqual((await C.store.listFiles(m.id)).map((f) => f.path).sort());
  });

  it('running syncOnce twice with no changes does zero provider writes', async () => {
    const { A, B, id, metas, sync } = await twoDevices();
    await A.store.writeScene(id, metas[0]!, 'Once.');
    await sync(A);
    await sync(B);
    const before = [A.provider.writes, A.provider.removes, B.provider.writes, B.provider.removes];
    for (let i = 0; i < 2; i++) {
      expect(await sync(A)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
      expect(await sync(B)).toEqual({ pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' });
    }
    expect([A.provider.writes, A.provider.removes, B.provider.writes, B.provider.removes]).toEqual(before);
  });

  describe('story bible entries', () => {
    /** Two devices with one story bible entry, written on A and synced to B. */
    async function withEntry() {
      const t = await twoDevices();
      const entry = await t.A.store.createBibleEntry(t.id, 'character', 'Mara');
      await t.A.store.writeBibleEntry(t.id, entry, 'Mara keeps the lighthouse.');
      await t.sync(t.A);
      await t.sync(t.B);
      return { ...t, entry, path: biblePath(entry.id) };
    }

    it('an entry created on A reaches B, as a bible entry outside the binder', async () => {
      const { A, B, id, metas, entry, remoteFiles, path } = await withEntry();
      expect(remoteFiles().has(path)).toBe(true);
      expect(await B.store.readBibleEntry(id, entry.id)).toMatchObject({
        meta: { title: 'Mara', type: 'character' },
        body: 'Mara keeps the lighthouse.',
      });
      for (const d of [A, B]) expect(await binderScenes(d, id)).toEqual(metas.map((s) => s.id));
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('edits to different entries on A and B both survive', async () => {
      const { A, B, id, sync, entry } = await withEntry();
      const other = await A.store.createBibleEntry(id, 'place', 'The Point');
      await sync(A);
      await sync(B);
      await A.store.writeBibleEntry(id, (await A.store.readBibleEntry(id, entry.id)).meta, 'Edited on A.');
      await B.store.writeBibleEntry(id, (await B.store.readBibleEntry(id, other.id)).meta, 'Edited on B.');
      await sync(A);
      await sync(B);
      await sync(A);
      for (const d of [A, B]) {
        expect((await d.store.readBibleEntry(id, entry.id)).body).toBe('Edited on A.');
        expect((await d.store.readBibleEntry(id, other.id)).body).toBe('Edited on B.');
        expect(await d.store.listConflicts(id)).toEqual([]);
      }
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('edits to the same entry on A and B: B records a conflict for bible/<id>.md and neither text is lost', async () => {
      const { A, B, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.writeBibleEntry(id, entry, 'A says she is forty.');
      await B.store.writeBibleEntry(id, entry, 'B says she is fifty.');
      await sync(A);
      expect(await sync(B)).toMatchObject({ conflicts: 1 });
      const [conflict] = await B.store.listConflicts(id);
      expect(conflict).toMatchObject({ path });
      expect(conflict!.localText).toContain('B says she is fifty.');
      expect(conflict!.remoteText).toContain('A says she is forty.');
      expect(remoteFiles().get(path)!.text).toContain('A says she is forty.');
      expect((await B.store.readBibleEntry(id, entry.id)).body).toBe('B says she is fifty.');
    });

    it('an entry trashed on A leaves B’s story bible and lands in B’s trash, and is not pushed back', async () => {
      const { A, B, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.trashBibleEntry(id, entry.id);
      await sync(A);
      expect(remoteFiles().has(path)).toBe(false);
      expect(remoteFiles().has(`trash/${entry.id}.md`)).toBe(true);
      await sync(B);
      expect(await row(B, id, path)).toBeUndefined();
      expect(await B.store.bibleIndex(id)).toEqual([]);
      expect((await row(B, id, `trash/${entry.id}.md`))!.text).toContain('Mara keeps the lighthouse.');
      expect(remoteFiles().has(path)).toBe(false);
      await sync(A);
      expect(await row(A, id, path)).toBeUndefined();
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('a trashed entry is not removed remotely while its trash copy failed to arrive', async () => {
      const { A, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.trashBibleEntry(id, entry.id);
      // Another trash copy lands just before A writes its own, so A's write is refused.
      A.provider.onWrite = {
        at: A.provider.writes + 1,
        run: () => void remoteFiles().set(`trash/${entry.id}.md`, { text: 'other', revision: 'o1', modified: '' }),
      };
      await sync(A);
      expect(remoteFiles().get(path)!.text).toContain('Mara keeps the lighthouse.');
      expect((await A.store.syncSnapshot(id)).tombstones).toEqual([{ path, remoteRev: expect.any(String) }]);
    });

    it('an entry trashed on A while B edits it comes back on A with B’s text; A’s trash copy stays', async () => {
      const { A, B, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.trashBibleEntry(id, entry.id);
      await sync(A);
      await B.store.writeBibleEntry(id, entry, 'B kept writing about Mara.');
      await sync(B);
      expect((await B.store.readBibleEntry(id, entry.id)).body).toBe('B kept writing about Mara.');
      expect(remoteFiles().get(path)!.text).toContain('B kept writing about Mara.');
      await sync(A);
      expect(await A.store.readBibleEntry(id, entry.id)).toMatchObject({
        meta: { title: 'Mara', type: 'character' },
        body: 'B kept writing about Mara.',
      });
      expect((await row(A, id, `trash/${entry.id}.md`))!.text).toContain('Mara keeps the lighthouse.');
      expect(await binderScenes(A, id)).not.toContain(entry.id);
      expect(await sync(B)).toMatchObject({ pushed: 0 });
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('the binder repair never adds a story bible entry to the binder', async () => {
      const { A, B, id, sync, metas } = await withEntry();
      await B.store.createBibleEntry(id, 'note', 'Weather');
      for (let i = 0; i < 2; i++) for (const d of [A, B]) await sync(d);
      for (const d of [A, B]) {
        expect(await binderScenes(d, id)).toEqual(metas.map((s) => s.id));
        expect((await d.store.loadManifest(id)).binder.every((node) => node.type === 'scene')).toBe(true);
        expect(await d.store.bibleIndex(id)).toHaveLength(2);
      }
    });
  });

  describe('the plot grid', () => {
    const trashedNote = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';
    /** Fails every write of project.json from `d` during its next sync. */
    const failManifestWrites = (d: Device) => {
      d.provider.hook = (op, path) => {
        if (op === 'write' && path === 'project.json') d.provider.failNext(new OfflineError('x'));
      };
    };

    it('a note typed on B for a scene A trashed is kept with the scene, and B is told', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      await sync(A);
      const result = await sync(B);
      expect(result.clashes).toEqual([trashedNote]);
      await sync(A);
      for (const d of [A, B]) {
        const m = await d.store.loadManifest(id);
        expect(sceneIds(m.binder)).toEqual([metas[1]!.id]);
        expect(m.cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'Owes Kell.' });
      }
    });

    it('the same when the scene leaves the binder without a manifest merge (A’s project.json never arrived)', async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      failManifestWrites(A);
      expect((await sync(A)).outcome).toBe('offline');
      A.provider.hook = null;
      expect(remoteFiles().has(`trash/${metas[0]!.id}.md`)).toBe(true);
      const result = await sync(B);
      expect(result.clashes).toEqual([trashedNote]);
      expect(await binderScenes(B, id)).toEqual([metas[1]!.id]);
      expect((await B.store.loadManifest(id)).cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'Owes Kell.' });
    });

    it('a scene the other device made, noted and trashed while this pass’s listing was older keeps its note on both devices', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.renamePlotLine(id, line.id, 'Debts'); // remote project.json changes before B lists: B merges
      await sync(A);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Mine.');
      let sceneId = '';
      // B lists first; then A makes, notes and trashes a scene and pushes trash/S.md and project.json,
      // so B reads a project.json naming a scene its listing has no file for.
      B.provider.calls = 0;
      const ops: string[] = [];
      B.provider.hook = async (op) => {
        ops.push(op);
        if (B.provider.calls !== 2) return;
        const s = await A.store.createScene(id, null, 'Brief');
        sceneId = s.id;
        await A.store.setCell(id, s.id, line.id, 'Their note.');
        await A.store.setBeat(id, s.id, 'setup');
        await A.store.trash(id, s.id);
        await sync(A);
      };
      await sync(B);
      B.provider.hook = null;
      expect(ops[0]).toBe('list');
      expect(sceneId).not.toBe('');
      for (let i = 0; i < 2; i++) {
        await sync(A);
        await sync(B);
      }
      for (const d of [A, B]) {
        const m = await d.store.loadManifest(id);
        expect(m.cells[`${sceneId}:${line.id}`]).toBe('Their note.');
        expect(m.cells[`${metas[0]!.id}:${line.id}`]).toBe('Mine.');
        expect(m.beats).toEqual({ [sceneId]: 'setup' });
        expect(m.plotLines.map((p) => p.title)).toEqual(['Debts']);
      }
    });

    it('the sentences of a merge whose push then fails with an error that ends the pass still reach the writer', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.setCell(id, metas[0]!.id, line.id, 'From A.');
      await sync(A);
      await B.store.setCell(id, metas[0]!.id, line.id, 'From B.');
      B.provider.hook = (op, path) => {
        if (op === 'write' && path === 'project.json') B.provider.failNext(new Error('quota exceeded'));
      };
      const error = await sync(B).catch((e: unknown) => e);
      B.provider.hook = null;
      expect(error).toBeInstanceOf(Error);
      expect(clashesOf(error)).toEqual(['A note on the plot grid was changed on both devices. It now holds both versions.']);
      expect(clashesOf(new Error('plain'))).toEqual([]);
      expect(clashesOf('not an error')).toEqual([]);
    });

    it('says the trash sentence once when both the merge and the binder repair find it', async () => {
      const { A, B, id, metas, sync } = await twoDevices(3);
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, null, 2));
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      await sync(A);
      const result = await sync(B);
      expect(result.clashes.filter((c) => c === trashedNote)).toHaveLength(1);
      expect(await binderScenes(B, id)).not.toContain(metas[0]!.id);
      expect((await B.store.loadManifest(id)).cells[`${metas[0]!.id}:${line.id}`]).toBe('Owes Kell.');
    });

    it('a scene moved here and trashed on the other device is said to be in the trash, and is', async () => {
      const { A, B, id, metas, sync } = await twoDevices(3);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await sync(A);
      await sync(B);
      await A.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, ch, 0));
      await B.store.trash(id, metas[0]!.id);
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toEqual(['A scene was moved on this device but moved to the trash on the other device. It is now in the book’s trash.']);
      expect(await binderScenes(A, id)).not.toContain(metas[0]!.id);
      const paths = (await A.store.listFiles(id)).map((f) => f.path);
      expect(paths).toContain(`trash/${metas[0]!.id}.md`);
      expect(paths).not.toContain(`manuscript/${metas[0]!.id}.md`);
    });

    it('a scene moved out of a section here while the section was removed on the other device is said to be in the trash', async () => {
      const { A, B, id, metas, sync } = await twoDevices(1);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      const sec = await A.store.createFolder(id, ch, 'Storm', 'section');
      await A.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, sec, 0));
      await sync(A);
      await sync(B);
      await A.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, ch, 0));
      await B.store.trash(id, sec);
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toContain('A scene in “Storm” was moved on this device but moved to the trash on the other device. It is now in the book’s trash.');
      expect(await binderScenes(A, id)).not.toContain(metas[0]!.id);
      expect((await A.store.listFiles(id)).map((f) => f.path)).toContain(`trash/${metas[0]!.id}.md`);
    });

    it('a scene trashed here and moved on the other device is said to be in the trash, and is', async () => {
      const { A, B, id, metas, sync } = await twoDevices(3);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, ch, 0));
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toEqual(['A scene was moved on the other device but moved to the trash on this device. It is now in the book’s trash.']);
      await sync(A);
      expect(await binderScenes(A, id)).not.toContain(metas[0]!.id);
      const paths = (await A.store.listFiles(id)).map((f) => f.path);
      expect(paths).toContain(`trash/${metas[0]!.id}.md`);
      expect(paths).not.toContain(`manuscript/${metas[0]!.id}.md`);
    });

    it('scenes reordered inside a chapter here while the other device trashed the chapter are said to be in the trash, once', async () => {
      const { A, B, id, metas, sync } = await twoDevices(2);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.updateBinder(id, (b) => moveNode(moveNode(b, metas[0]!.id, ch, 0), metas[1]!.id, ch, 1));
      await sync(A);
      await sync(B);
      await A.store.trash(id, ch);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[1]!.id, ch, 0));
      await sync(A);
      const result = await sync(B);
      expect(result.clashes).toEqual(['A scene in “One” was moved on this device but moved to the trash on the other device. It is now in the book’s trash.']);
      await sync(B);
      for (const m of metas) {
        expect(await binderScenes(B, id)).not.toContain(m.id);
        const paths = (await B.store.listFiles(id)).map((f) => f.path);
        expect(paths).toContain(`trash/${m.id}.md`);
        expect(paths).not.toContain(`manuscript/${m.id}.md`);
      }
    });

    it('a chapter trashed here while the other device reordered scenes inside it is said to have its scenes in the trash, once', async () => {
      const { A, B, id, metas, sync } = await twoDevices(2);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.updateBinder(id, (b) => moveNode(moveNode(b, metas[0]!.id, ch, 0), metas[1]!.id, ch, 1));
      await sync(A);
      await sync(B);
      await A.store.trash(id, ch);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[1]!.id, ch, 0));
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toEqual(['A scene in “One” was moved on the other device but moved to the trash on this device. It is now in the book’s trash.']);
      await sync(A);
      for (const m of metas) {
        expect(await binderScenes(A, id)).not.toContain(m.id);
        const paths = (await A.store.listFiles(id)).map((f) => f.path);
        expect(paths).toContain(`trash/${m.id}.md`);
        expect(paths).not.toContain(`manuscript/${m.id}.md`);
      }
    });

    it('a merged project.json whose push failed is pushed on the next pass, not merged and reported again', async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.setCell(id, metas[0]!.id, line.id, 'From A.');
      await sync(A);
      await B.store.setCell(id, metas[0]!.id, line.id, 'From B.');
      failManifestWrites(B);
      const first = await sync(B);
      B.provider.hook = null;
      expect(first.clashes).toEqual(['A note on the plot grid was changed on both devices. It now holds both versions.']);
      const second = await sync(B);
      expect(second.clashes).toEqual([]);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'From B.\n\nFrom A.' });
    });
  });

  describe('labels', () => {
    it('a project.json from an older version that dropped the labels list does not take the labels away', async () => {
      const { A, B, id, sync, remoteFiles } = await twoDevices(1);
      const mine = await A.store.addLabel(id, 'Ask Sam', 'violet');
      await sync(A);
      await sync(B);
      expect((await B.store.loadManifest(id)).labels).toContainEqual(mine);
      // B runs an older version of the app: its manifest merge rebuilt project.json without `labels`.
      const m = await B.store.loadManifest(id);
      delete m.labels;
      await B.store.saveManifest(id, { ...m, title: 'Renamed on the old app' });
      await sync(B);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).labels).toBeUndefined();

      // A has no change of its own: it still keeps its labels and takes the rename.
      await sync(A);
      const a = await A.store.loadManifest(id);
      expect(a.title).toBe('Renamed on the old app');
      expect(a.labels).toContainEqual(mine);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).labels).toContainEqual(mine);
      await sync(B);
      expect((await B.store.loadManifest(id)).labels).toContainEqual(mine);
    });

    it('a project.json from an older version that dropped the beats and the chapter marks takes neither away', async () => {
      const { A, B, id, ref, sync, metas, remoteFiles } = await twoDevices(2);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.setBeat(id, metas[0]!.id, 'setup');
      await sync(A);
      await sync(B);
      // Set on A after B last synced: B's older version never sees them.
      await A.store.setBeat(id, metas[1]!.id, 'crisis');
      await A.store.setLabel(id, ch, 'rework', true);
      await A.store.setDone(id, ch, true);
      await A.store.setFolderLabelNote(id, ch, 'rework', 'why');
      await sync(A);
      // B runs an older version: it merges with its own copy of each folder and rebuilds project.json
      // from the keys it knows, so no labels, no beats and no marks on the chapter, and pushes a rename.
      const m = await B.store.loadManifest(id);
      const older: Record<string, unknown> = { ...m, title: 'Renamed on the old app' };
      delete older.labels;
      delete older.beats;
      older.binder = m.binder.map((n) => (n.id === ch && n.type === 'folder' ? { id: n.id, type: 'folder', title: n.title, level: n.level, children: n.children } : n));
      const remote = remoteFiles().get('project.json')!;
      await B.provider.write(ref, 'project.json', JSON.stringify(older, null, 2) + '\n', remote.revision);

      // A has no change of its own since: it keeps its beats and marks, and takes the rename.
      const result = await sync(A);
      expect(result.clashes).toEqual([]);
      for (const a of [await A.store.loadManifest(id), JSON.parse(remoteFiles().get('project.json')!.text)]) {
        expect(a.title).toBe('Renamed on the old app');
        expect(a.beats).toEqual({ [metas[0]!.id]: 'setup', [metas[1]!.id]: 'crisis' });
        expect(a.binder.find((n: BinderNode) => n.id === ch)).toMatchObject({ labels: ['rework'], done: true, labelNotes: { rework: 'why' } });
      }
    });

    it('in a book written before labels existed, a project.json from an older version that dropped the beats does not take them away', async () => {
      const backing: MemoryBacking = new Map();
      const [A, B] = [await device(backing), await device(backing)];
      const m0 = await A.store.createProject('The Salt Road', 'novel');
      const id = m0.id;
      delete m0.labels;
      await A.store.saveManifest(id, m0);
      const scene = await A.store.createScene(id, null, 'Scene 1');
      const ref = (await linkProject(A.store, A.provider, id)).ref;
      await openRemoteProject(B.store, B.provider, ref);
      const sync = (d: Device) => syncOnce(d.store, d.provider, id);
      const remoteFiles = () => backing.get(ref.id)!.files;
      const metas = [scene];
      await A.store.setBeat(id, metas[0]!.id, 'setup');
      await sync(A);
      await sync(B);
      const older: Record<string, unknown> = { ...(await B.store.loadManifest(id)), title: 'Renamed on the old app' };
      delete older.beats;
      await B.provider.write(ref, 'project.json', JSON.stringify(older, null, 2) + '\n', remoteFiles().get('project.json')!.revision);
      expect((await sync(A)).clashes).toEqual([]);
      const a = await A.store.loadManifest(id);
      expect(a.title).toBe('Renamed on the old app');
      expect(a.beats).toEqual({ [metas[0]!.id]: 'setup' });
      expect('labels' in a).toBe(false);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).beats).toEqual({ [metas[0]!.id]: 'setup' });
    });

    it('every beat cleared and a chapter unmarked on a device of this version still reach the other device', async () => {
      const { A, B, id, sync, metas } = await twoDevices(1);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.setBeat(id, metas[0]!.id, 'setup');
      await A.store.setLabel(id, ch, 'rework', true);
      await A.store.setDone(id, ch, true);
      await sync(A);
      await sync(B);
      await B.store.setBeat(id, metas[0]!.id, null);
      await B.store.setLabel(id, ch, 'rework', false);
      await B.store.setDone(id, ch, false);
      await sync(B);
      await sync(A);
      const a = await A.store.loadManifest(id);
      expect(a.beats).toEqual({});
      expect(Object.keys(a.binder.find((n) => n.id === ch)!).sort()).toEqual(['children', 'id', 'level', 'title', 'type']);
    });

    it('a scene marked differently on each device, with the same text, merges its marks without a conflict', async () => {
      const { A, B, id, sync, metas, remoteFiles } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setLabel(id, scene, 'rework', true);
      await B.store.setLabel(id, scene, 'needs-review', true);
      await B.store.setDone(id, scene, true);
      await sync(A);
      const r = await sync(B);
      expect(r.conflicts).toBe(0);
      expect(r.clashes).toEqual(['A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it.']);
      await sync(A);
      for (const d of [A, B]) {
        expect(await d.store.listConflicts(id)).toEqual([]);
        const { meta, body: text } = await d.store.readScene(id, scene);
        expect(meta.labels).toEqual(['needs-review', 'rework']);
        expect(meta.done).toBe(true);
        expect(text).toBe('Opening words of scene 1.');
      }
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
      expect(remoteFiles().get(`manuscript/${scene}.md`)!.text).toBe((await A.store.listFiles(id)).find((f) => f.path === `manuscript/${scene}.md`)!.text);
    });

    it('a mark on one device and a text edit of the same scene on the other still go to the conflict screen', async () => {
      const { A, B, id, sync, metas } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setDone(id, scene, true);
      const { meta } = await B.store.readScene(id, scene);
      await B.store.writeScene(id, meta, 'Other words.');
      await sync(A);
      expect((await sync(B)).conflicts).toBe(1);
    });

    it('a scene made a note page on one device and marked on the other is a conflict, not a marks merge', async () => {
      const { A, B, id, sync, metas } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setDone(id, scene, true);
      const { meta, body: text } = await B.store.readScene(id, scene);
      await B.store.writeScene(id, { ...meta, page: 'note' }, text);
      await sync(A);
      expect((await sync(B)).conflicts).toBe(1);
    });

    it('a label put on a chapter on one device and the chapter renamed on the other both land', async () => {
      const { A, B, id, sync } = await twoDevices(1);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await sync(A);
      await sync(B);
      await A.store.setLabel(id, ch, 'rework', true);
      await A.store.setDone(id, ch, true);
      await B.store.updateBinder(id, (b) => b.map((n) => (n.id === ch && n.type === 'folder' ? { ...n, title: 'First' } : n)));
      await sync(A);
      await sync(B);
      await sync(A);
      for (const d of [A, B]) {
        expect((await d.store.loadManifest(id)).binder.find((n) => n.id === ch)).toMatchObject({ title: 'First', labels: ['rework'], done: true });
      }
    });
  });

  // A seed takes up to about a quarter of a second: the time allowed grows with SEEDS.
  const seeds = Number(process.env.SEEDS ?? 300);
  it('converges: after random edits on A and B and alternating syncs with no conflicts pending, both stores hold identical files', async () => {
    const failures: string[] = [];
    for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
      const failure = await convergeRun(seed);
      if (failure) failures.push(failure);
    }
    expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
  }, Math.max(120_000, seeds * 400));

  it('converges with a screenplay too: the same random runs over .fountain scenes', async () => {
    const failures: string[] = [];
    for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
      const failure = await convergeRun(seed, 'screenplay');
      if (failure) failures.push(`screenplay ${failure}`);
    }
    expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
  }, Math.max(120_000, seeds * 400));

  // Step 8 (constraint 6, F27): device B still runs an older build (the engine frozen before step 7). It pushes a clean
  // trash file back, so a deletion need not stick; the book must converge all the same, without loss.
  it('converges with one device on an older build: the same random runs, the Trash screen used on the newer device only', async () => {
    const failures: string[] = [];
    for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
      const failure = await convergeRun(seed, 'novel', undefined, false, true);
      if (failure) failures.push(`older build ${failure}`);
    }
    expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
  }, Math.max(120_000, seeds * 400));

  // Step 6 (pre-flight F2, F3, F23): the same random runs over S3-compatible storage, whose
  // revision is a hash of the content, with and without conditional DELETE. Also checked: every PUT
  // carried a condition, and without conditional DELETE every DELETE came right after a HEAD that
  // found the file.
  for (const conditionalDelete of [true, false]) {
    it(`converges over S3 storage (${conditionalDelete ? 'conditional delete' : 'no conditional delete'}): the same random runs`, async () => {
      const failures: string[] = [];
      for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
        const failure = await convergeRun(seed, 'novel', s3Storage(conditionalDelete));
        if (failure) failures.push(`s3 ${failure}`);
      }
      expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
      // A seed over the fake S3 takes about twice as long as over memory (jsdom's XML parser reads every listing).
    }, Math.max(240_000, seeds * 800));
  }
});

/** Every folder id in a binder, at any depth. */
describe('convergence with pictures (step 7): the same random runs, with pictures added, trashed and changed by hand', () => {
  // The oracle is in convergeRun: no picture's bytes are ever lost or altered, the text converges as before.
  const seeds = Number(process.env.SEEDS ?? 300);
  const from = Number(process.env.FROM ?? 1);
  const storages: [string, ConvergeStorage | undefined][] = [
    ['the memory provider', undefined],
    ['S3 storage (conditional delete)', s3Storage(true)],
    ['S3 storage (no conditional delete)', s3Storage(false)],
  ];
  for (const [name, storage] of storages) {
    it(`converges over ${name}`, async () => {
      const failures: string[] = [];
      for (let seed = from; seed < from + seeds; seed++) {
        const failure = await convergeRun(seed, 'novel', storage, true);
        if (failure) failures.push(failure);
      }
      expect(failures).toEqual([]);
    }, Math.max(360_000, seeds * 1600));
  }

  // Step 8 (constraint 6, F27): device B still runs the step 7 build. It knows pictures but none of the picture trash's
  // rules: it pushes a clean trash copy back and removes a restored picture as a leftover of its trash copy. A restore or
  // a deletion need not stick; the book must converge all the same, and no picture's bytes may be lost that way.
  it('converges with one device on the step 7 build: the Trash screen used on the newer device only', async () => {
    const failures: string[] = [];
    for (let seed = from; seed < from + seeds; seed++) {
      const failure = await convergeRun(seed, 'novel', undefined, true, 'step7');
      if (failure) failures.push(`step 7 build ${failure}`);
    }
    expect(failures).toEqual([]);
  }, Math.max(360_000, seeds * 1600));
});

function folderIdsOf(nodes: BinderNode[]): string[] {
  return nodes.flatMap((n) => (n.type === 'folder' ? [n.id, ...folderIdsOf(n.children)] : []));
}

/** mulberry32: a small seeded generator, so a failure can be replayed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One seeded run: random edits, creates, trashes and moves on both devices; each sync may get
 * a provider failure at a random call (before or after the change lands) and a store edit in
 * the middle of the pass. Then conflicts are resolved by a fixed rule and both devices sync
 * until quiet. Returns a description of the first broken promise, or null.
 */
async function convergeRun(
  seed: number,
  kind: 'novel' | 'screenplay' = 'novel',
  storage?: ConvergeStorage,
  withPictures = false,
  /**
   * Device B syncs as an older build does and does nothing from the Trash screen: `true` is the
   * engine frozen before step 7 (it knows no pictures); `'step7'` is today's text pass with the
   * picture phase frozen as step 7 shipped it (it knows pictures, and none of the picture trash's rules).
   */
  olderB: boolean | 'step7' = false,
): Promise<string | null> {
  // A scene's file in this run's book: manuscript/<id>.md in a novel, manuscript/<id>.fountain in a screenplay.
  const scenePath = (sceneId: string) => `manuscript/${sceneId}.${kind === 'screenplay' ? 'fountain' : 'md'}`;
  const rand = prng(seed);
  const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;
  const over = storage?.make();
  const memory: MemoryBacking = new Map();
  const { A, B, id, ref, sync: syncNow, remoteFiles: allRemoteFiles } = over
    ? await twoDevicesOn(over.provider, over.remote, 3, kind)
    : await twoDevicesOn(() => new TestProvider(memory), (r) => memory.get(r.id)!.files as RemoteFiles, 3, kind);
  const sync = (d: { store: ProjectStore; provider: StorageProvider }) =>
    olderB && d === B ? (olderB === 'step7' ? syncOnceBeforeTrash(d.store, d.provider, id) : before.syncOnce(d.store, d.provider, id)) : syncNow(d);
  /** The book's text files in the storage (a picture file is never text). */
  const remoteFiles = (): RemoteFiles => {
    const all = allRemoteFiles();
    if (over) return all;
    const paths = () => [...all.keys()].filter((p) => !isPicturePath(p));
    return {
      keys: paths,
      get: (path) => all.get(path),
      delete: (path) => all.delete(path),
      *[Symbol.iterator]() {
        for (const path of paths()) yield [path, all.get(path)!] as [string, { text: string; revision: string }];
      },
    };
  };
  const remotePictures: RemotePictures = over
    ? over.pictures(ref)
    : (() => {
        const files = memory.get(ref.id)!.files;
        return {
          paths: () => [...files.keys()].filter(isPicturePath),
          bytes: (path) => files.get(path)?.bytes,
          revision: (path) => files.get(path)?.revision,
          put: (path, bytes) => void files.set(path, { text: '', bytes: bytes.slice(), revision: crypto.randomUUID(), modified: new Date().toISOString() }),
          delete: (path) => void files.delete(path),
        };
      })();
  type Device = { store: ProjectStore; provider: Hooked };
  const name = (d: Device) => (d === A ? 'A' : 'B');
  /** Bodies written and not yet superseded on their own device or deliberately discarded. */
  const live = new Set(['Opening words of scene 1.', 'Opening words of scene 2.', 'Opening words of scene 3.']);
  const log: string[] = [];
  /**
   * Per story bible entry: which devices edited it, which trashed it, and whether its file was
   * removed from the storage by hand or had a write or removal whose answer was lost.
   */
  const entryOps = new Map<string, { edited: Set<string>; trashed: Set<string>; unclear: boolean }>();
  const opsOf = (entryId: string) => {
    if (!entryOps.has(entryId)) entryOps.set(entryId, { edited: new Set(), trashed: new Set(), unclear: false });
    return entryOps.get(entryId)!;
  };
  const entryOfPath = (path: string | undefined) => (path && /^(?:bible|trash)\/(.+)\.md$/.exec(path)?.[1]) || null;
  /** Plot grid notes written and not yet replaced or removed on the device that wrote them: scene and writer. */
  const liveCells = new Map<string, { scene: string; by: string }>();
  const forgetCells = (text: string | undefined) => {
    for (const t of text?.match(/C\d+_\d+_[AB]/g) ?? []) liveCells.delete(t);
  };
  /**
   * Per plot line: the devices that removed it, those that renamed it or wrote a note in it, and
   * whether a project.json holding it was written with its answer lost (the device then takes its
   * own earlier push for the other device's change, as for story bible entries).
   */
  const lineOps = new Map<string, { removed: Set<string>; touched: Set<string>; unclear: boolean }>();
  const lineOpsOf = (line: string) => {
    if (!lineOps.has(line)) lineOps.set(line, { removed: new Set(), touched: new Set(), unclear: false });
    return lineOps.get(line)!;
  };
  /**
   * Labels and complete marks. Per chapter mark (`folder|label` or `folder|done`) and per scene: the
   * devices that changed it and the last value. Per label: the devices that removed it (with the
   * chapters that carried it there and then) and those that renamed or recoloured it. Per scene
   * file: the devices that wrote it. A project.json or scene file written with its answer lost
   * leaves the marks it holds unclear (the device takes its own earlier push for the other's change).
   */
  const markOps = new Map<string, { by: Set<string>; last: boolean | string }>();
  /** Folders trashed, by the devices that trashed them. */
  const foldersRemoved = new Map<string, Set<string>>();
  /** Per section removed: who removed it, and the marks it carried on that device then. */
  const sectionRemovals = new Map<string, { by: string; done: boolean; labels: Set<string> }[]>();
  /** Per scene: the devices that moved it in the binder. */
  const movers = new Map<string, Set<string>>();
  const movedScene = (sceneId: string, d: Device) => movers.set(sceneId, (movers.get(sceneId) ?? new Set()).add(name(d)));
  /** Marks some device took off (a label unticked, complete unmarked). */
  const offOps = new Set<string>();
  const markOf = (key: string, d: Device, value: boolean | string) => {
    if (value === false) offOps.add(key);
    const ops = markOps.get(key) ?? { by: new Set<string>(), last: false };
    markOps.set(key, { by: ops.by.add(name(d)), last: value });
  };
  const labelRemovals = new Map<string, { by: string; seen: Set<string> }[]>();
  const labelTouched = new Map<string, Set<string>>();
  const sceneWriters = new Map<string, Set<string>>();
  const wroteScene = (sceneId: string, d: Device) => sceneWriters.set(sceneId, (sceneWriters.get(sceneId) ?? new Set()).add(name(d)));
  /** Scenes whose text was edited or that were trashed (anything but a mark, after creation). */
  const textChanged = new Set<string>();
  /** Scene files that were ever in conflict. */
  const conflicted = new Set<string>();
  const noteConflicts = async (d: Device) => {
    for (const c of await d.store.listConflicts(id)) conflicted.add(c.path);
  };
  let manifestUnclear = false;
  const unclearScenes = new Set<string>();
  for (const d of [A, B])
    d.provider.onLost = (path, text) => {
      const scene = /^manuscript\/(.+)\.(?:md|fountain)$/.exec(path)?.[1];
      if (scene) unclearScenes.add(scene);
      if (path !== 'project.json') return;
      log.push(`LOST ${name(d)} project.json`);
      manifestUnclear = true;
      for (const line of JSON.parse(text).plotLines as { id: string }[]) lineOpsOf(line.id).unclear = true;
    };
  /** Per scene: the devices that set or cleared its beat, and the last choice made. */
  const beatOps = new Map<string, { by: Set<string>; last: string | null }>();
  /** Per scene: the devices that trashed it, and the notes the trashing device had for it then. */
  const trashOps = new Map<string, { by: Set<string>; seen: Set<string> }>();
  const clashesSeen: string[] = [];
  let uid = 0;
  const fail = (what: string) => `seed ${seed}: ${what}\n  ${log.slice(-Number(process.env.LOGLINES ?? 25)).join('\n  ')}`;

  /** A label or complete-mark change: on the book's labels, a chapter or a scene. */
  const markOp = async (d: Device, tag: string, scenes: string[]) => {
    const m = await d.store.loadManifest(id);
    const labels = labelsOf(m).map((l) => l.id);
    const folders = m.binder.flatMap((n) => (n.type === 'folder' ? [n] : []));
    const p = rand();
    if (p < 0.08 || !labels.length) {
      const l = await d.store.addLabel(id, `Lab${uid++}`);
      log.push(`${tag}${name(d)} label add ${l.id}`);
    } else if (p < 0.16) {
      const l = pick(labels);
      if (rand() < 0.5) await d.store.renameLabel(id, l, `Lab${uid++}`);
      else await d.store.setLabelColour(id, l, pick([...LABEL_COLOURS]));
      labelTouched.set(l, (labelTouched.get(l) ?? new Set()).add(name(d)));
      log.push(`${tag}${name(d)} label change ${l}`);
    } else if (p < 0.22) {
      const l = pick(labels);
      const seen = new Set(folders.filter((f) => f.labels?.includes(l) || f.labelNotes?.[l]).map((f) => f.id));
      labelRemovals.set(l, [...(labelRemovals.get(l) ?? []), { by: name(d), seen }]);
      await d.store.removeLabel(id, l);
      log.push(`${tag}${name(d)} label remove ${l} seen ${[...seen]}`);
    } else if (p < 0.3 || (!folders.length && p < 0.6)) {
      const f = await d.store.createFolder(id, null, `Ch${uid++}`, 'chapter');
      log.push(`${tag}${name(d)} folder add ${f}`);
    } else if (p < 0.6) {
      const f = pick(folders);
      const q = rand();
      if (q < 0.6) {
        const [l, on] = [pick(labels), rand() < 0.7];
        await d.store.setLabel(id, f.id, l, on);
        markOf(`${f.id}|${l}`, d, on);
        log.push(`${tag}${name(d)} folder label ${f.id} ${l} ${on}`);
      } else if (q < 0.85) {
        const done = rand() < 0.6;
        await d.store.setDone(id, f.id, done);
        markOf(`${f.id}|done`, d, done);
        log.push(`${tag}${name(d)} folder done ${f.id} ${done}`);
      } else {
        const l = pick(labels);
        const text = rand() < 0.2 ? '' : `LN${uid++}${name(d)}`;
        await d.store.setFolderLabelNote(id, f.id, l, text);
        labelTouched.set(l, (labelTouched.get(l) ?? new Set()).add(name(d)));
        log.push(`${tag}${name(d)} folder note ${f.id} ${l} ${text}`);
      }
    } else if (scenes.length) {
      const sceneId = pick(scenes);
      const before = (await d.store.readScene(id, sceneId)).body;
      if (rand() < 0.6) {
        const [l, on] = [pick(labels), rand() < 0.7];
        await d.store.setLabel(id, sceneId, l, on);
        markOf(`${sceneId}|${l}`, d, on);
        log.push(`${tag}${name(d)} scene label ${sceneId} ${l} ${on}`);
      } else {
        const done = rand() < 0.6;
        await d.store.setDone(id, sceneId, done);
        markOf(`${sceneId}|done`, d, done);
        log.push(`${tag}${name(d)} scene done ${sceneId} ${done}`);
      }
      wroteScene(sceneId, d);
      const after = (await d.store.readScene(id, sceneId)).body;
      if (after !== before) throw new Error(`a mark changed the text of ${sceneId}`);
    }
  };

  /** Per scene: the devices that set its page kind (scene or note page) and the last choice. */
  const pageOps = new Map<string, { by: Set<string>; last: boolean }>();
  const sectionsMade = new Set<string>();
  /** Sections: created, scenes moved into and out of them, removed; and scenes turned into note pages and back. */
  const sectionOp = async (d: Device, tag: string, scenes: string[]) => {
    const m = await d.store.loadManifest(id);
    const folders: Extract<BinderNode, { type: 'folder' }>[] = [];
    const walk = (nodes: BinderNode[]) =>
      nodes.forEach((n) => {
        if (n.type === 'folder') {
          folders.push(n);
          walk(n.children);
        }
      });
    walk(m.binder);
    const sections = folders.filter((f) => f.level === 'section');
    const chapters = folders.filter((f) => f.level === 'chapter');
    const p = rand();
    if (p < 0.25 || (!sections.length && p < 0.7)) {
      const parent = pick([null, ...chapters.map((c) => c.id)]);
      const sec = await d.store.createFolder(id, parent, `Sec${uid++}`, 'section');
      sectionsMade.add(sec);
      log.push(`${tag}${name(d)} section add ${sec} in ${parent}`);
    } else if (p < 0.55 && scenes.length) {
      const sceneId = pick(scenes);
      const to = rand() < 0.65 && sections.length ? pick(sections).id : pick([null, ...chapters.map((c) => c.id)]);
      await d.store.updateBinder(id, (b) => moveNode(b, sceneId, to, Math.floor(rand() * 3)));
      movedScene(sceneId, d);
      log.push(`${tag}${name(d)} scene ${sceneId} into ${to}`);
    } else if (p < 0.65 && sections.length) {
      const sec = pick(sections);
      const cells = Object.entries((await d.store.loadManifest(id)).cells);
      for (const sceneId of sceneIds(sec.children)) {
        const ops = trashOps.get(sceneId) ?? { by: new Set<string>(), seen: new Set<string>() };
        // As for a scene trashed alone: the notes the remover had for it then were seen.
        for (const [key, text] of cells) if (key.startsWith(`${sceneId}:`)) for (const t of text.match(/C\d+_\d+_[AB]/g) ?? []) ops.seen.add(t);
        trashOps.set(sceneId, { by: ops.by.add(name(d)), seen: ops.seen });
        wroteScene(sceneId, d);
        textChanged.add(sceneId);
      }
      await d.store.trash(id, sec.id);
      foldersRemoved.set(sec.id, (foldersRemoved.get(sec.id) ?? new Set<string>()).add(name(d)));
      sectionRemovals.set(sec.id, [...(sectionRemovals.get(sec.id) ?? []), { by: name(d), done: sec.done === true, labels: new Set(sec.labels ?? []) }]);
      log.push(`${tag}${name(d)} section remove ${sec.id}`);
    } else if (scenes.length) {
      const sceneId = pick(scenes);
      const note = rand() < 0.6;
      const before = (await d.store.readScene(id, sceneId)).body;
      await d.store.setPageKind(id, sceneId, note ? 'note' : 'text');
      const ops = pageOps.get(sceneId) ?? { by: new Set<string>(), last: false };
      pageOps.set(sceneId, { by: ops.by.add(name(d)), last: note });
      wroteScene(sceneId, d);
      textChanged.add(sceneId); // a page change is a real difference (ruling 10A-1): it may conflict
      if ((await d.store.readScene(id, sceneId)).body !== before) throw new Error(`turning ${sceneId} into a note page changed its text`);
      log.push(`${tag}${name(d)} page ${sceneId} ${note ? 'note' : 'text'}`);
    }
  };

  const randomOp = async (d: Device, tag = '') => {
    const have = new Set((await d.store.listFiles(id)).map((f) => f.path));
    const scenes = (await binderScenes(d, id)).filter((s) => have.has(scenePath(s)));
    const entries = (await d.store.bibleIndex(id)).map((e) => e.id);
    if (rand() < 0.2) return markOp(d, tag, scenes);
    if (rand() < 0.15) return sectionOp(d, tag, scenes);
    if (rand() < 0.25) {
      // The plot grid: plot lines, cells, the beat template and beats, all in project.json.
      const m = await d.store.loadManifest(id);
      const lines = m.plotLines.map((l) => l.id);
      const p = rand();
      if (p < 0.15 || !lines.length) {
        const line = await d.store.addPlotLine(id, `L${uid++}`);
        log.push(`${tag}${name(d)} plot add ${line.id}`);
      } else if (p < 0.25) {
        const line = pick(lines);
        await d.store.renamePlotLine(id, line, `L${uid++}`);
        lineOpsOf(line).touched.add(name(d));
        log.push(`${tag}${name(d)} plot rename ${line}`);
      } else if (p < 0.32) {
        const line = pick(lines);
        const to = Math.floor(rand() * lines.length);
        await d.store.movePlotLine(id, line, to);
        log.push(`${tag}${name(d)} plot move ${line} ${to}`);
      } else if (p < 0.4) {
        const line = pick(lines);
        for (const [key, text] of Object.entries(m.cells)) if (key.endsWith(`:${line}`)) forgetCells(text);
        await d.store.removePlotLine(id, line);
        lineOpsOf(line).removed.add(name(d));
        log.push(`${tag}${name(d)} plot remove ${line}`);
      } else if (p < 0.8 && scenes.length) {
        const [sceneId, line] = [pick(scenes), pick(lines)];
        const key = `${sceneId}:${line}`;
        const old = m.cells[key];
        const text = rand() < 0.15 ? '' : `C${seed}_${uid++}_${name(d)}`;
        await d.store.setCell(id, sceneId, line, text);
        forgetCells(old);
        if (text) {
          liveCells.set(text, { scene: sceneId, by: name(d) });
          lineOpsOf(line).touched.add(name(d));
        }
        log.push(`${tag}${name(d)} cell ${key} ${JSON.stringify(old)} -> ${text}`);
      } else if (p < 0.88) {
        const template = pick([null, 'three-acts', 'save-the-cat', 'heros-journey'] as const);
        await d.store.setBeatTemplate(id, template);
        log.push(`${tag}${name(d)} beat template ${template}`);
      } else if (scenes.length) {
        const sceneId = pick(scenes);
        const beat = pick([null, 'setup', 'midpoint', 'climax']);
        await d.store.setBeat(id, sceneId, beat);
        const ops = beatOps.get(sceneId) ?? { by: new Set<string>(), last: null };
        beatOps.set(sceneId, { by: ops.by.add(name(d)), last: beat });
        log.push(`${tag}${name(d)} beat ${sceneId} ${beat}`);
      }
      return;
    }
    if (rand() < 0.3) {
      // A story bible entry: created, edited or trashed.
      const b = rand();
      if (b < 0.3 || !entries.length) {
        const e = await d.store.createBibleEntry(id, pick(['character', 'place', 'note', 'research'] as const), 'Entry');
        const text = `BN${seed}_${uid++}_${name(d)}.`;
        await d.store.writeBibleEntry(id, e, text);
        live.add(text);
        log.push(`${tag}${name(d)} bible create ${e.id} ${text}`);
      } else if (b < 0.8) {
        const entryId = pick(entries);
        const { meta, body: old } = await d.store.readBibleEntry(id, entryId);
        const text = `BW${seed}_${uid++}_${name(d)}.`;
        await d.store.writeBibleEntry(id, meta, text);
        live.delete(old);
        live.add(text);
        opsOf(entryId).edited.add(name(d));
        log.push(`${tag}${name(d)} bible edit ${entryId} ${old} -> ${text}`);
      } else {
        const entryId = pick(entries);
        await d.store.trashBibleEntry(id, entryId);
        opsOf(entryId).trashed.add(name(d));
        log.push(`${tag}${name(d)} bible trash ${entryId}`);
      }
      return;
    }
    const r = rand();
    if (r < 0.45 && scenes.length) {
      const sceneId = pick(scenes);
      const { meta, body: old } = await d.store.readScene(id, sceneId);
      const text = `W${seed}_${uid++}_${name(d)}.`;
      await d.store.writeScene(id, meta, text);
      wroteScene(sceneId, d);
      textChanged.add(sceneId);
      live.delete(old);
      live.add(text);
      log.push(`${tag}${name(d)} edit ${sceneId} ${old} -> ${text}`);
    } else if (r < 0.6) {
      const s = await d.store.createScene(id, null, 'New');
      const text = `N${seed}_${uid++}_${name(d)}.`;
      await d.store.writeScene(id, s, text);
      wroteScene(s.id, d);
      live.add(text);
      log.push(`${tag}${name(d)} create ${s.id} ${text}`);
    } else if (r < 0.8 && scenes.length > 1) {
      const sceneId = pick(scenes);
      const cellsBefore = Object.entries((await d.store.loadManifest(id)).cells)
        .filter(([key]) => key.startsWith(`${sceneId}:`))
        .map(([, text]) => text)
        .join('\n');
      const ops = trashOps.get(sceneId) ?? { by: new Set<string>(), seen: new Set<string>() };
      ops.by.add(name(d));
      for (const t of cellsBefore.match(/C\d+_\d+_[AB]/g) ?? []) ops.seen.add(t);
      trashOps.set(sceneId, ops);
      await d.store.trash(id, sceneId);
      wroteScene(sceneId, d);
      textChanged.add(sceneId);
      log.push(`${tag}${name(d)} trash ${sceneId}`);
    } else if (scenes.length > 1) {
      const sceneId = pick(scenes);
      await d.store.updateBinder(id, (b) => moveNode(b, sceneId, null, Math.floor(rand() * scenes.length)));
      movedScene(sceneId, d);
      log.push(`${tag}${name(d)} move ${sceneId}`);
    }
  };

  /**
   * Notes (step 5b): events written on either device from their own generator, so the book's
   * random run above is drawn as before. Every note, reply and edit text written is remembered.
   */
  const nrand = prng(seed + 1_000_003);
  const npick = <T,>(list: T[]): T => list[Math.floor(nrand() * list.length)]!;
  const noteTexts = new Set<string>();
  let noteUid = 0;
  let lastAt = '';
  const noteOp = async (d: Device) => {
    const eventId = `n${seed.toString(36).padStart(4, '0')}${(noteUid++).toString(36).padStart(7, '0')}`;
    // Now, or now and then the same instant as the last event (ties are settled by id).
    const at = lastAt && nrand() < 0.15 ? lastAt : new Date(Date.now() + noteUid).toISOString();
    lastAt = at;
    const base = { id: eventId, source: 'writer' as const, at, text: '' };
    const have = new Set((await d.store.listFiles(id)).map((f) => f.path));
    const scenes = (await binderScenes(d, id)).filter((sc) => have.has(scenePath(sc)));
    const target = (): NoteTarget | null => (scenes.length && nrand() < 0.7 ? { kind: 'scene', id: npick(scenes) } : null);
    const notes = foldNotes((await d.store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? [])).filter((x) => !x.missingNote);
    const p = nrand();
    let event: NoteEvent;
    if (p < 0.25 || !notes.length) {
      event = { ...base, kind: 'note', note: eventId, target: target(), on: '', text: `NOTE${seed}_${eventId}_${name(d)}` };
    } else {
      const note = npick(notes);
      if (p < 0.4) event = { ...base, kind: 'reply', note: note.id, text: `REPLY${seed}_${eventId}_${name(d)}` };
      else if (p < 0.55) {
        const reply = note.replies.length && nrand() < 0.3 ? npick(note.replies) : null;
        const leaves = reply ? reply.leaves : note.leaves;
        event = { ...base, kind: 'edit', note: note.id, ...(reply ? { about: reply.id } : {}), base: leaves, text: `EDIT${seed}_${eventId}_${name(d)}` };
      } else if (p < 0.65) event = { ...base, kind: note.status === 'open' ? 'resolve' : 'reopen', note: note.id };
      else if (p < 0.75) event = { ...base, kind: note.trashed ? 'restore' : 'trash', note: note.id };
      else if (p < 0.9) event = { ...base, kind: 'attach', note: note.id, target: target(), on: '' };
      else event = { ...base, kind: 'colour', note: note.id, colour: npick([...POSTIT_COLOURS]) };
    }
    await d.store.addNoteEvent(id, event);
    if (event.text) noteTexts.add(event.text);
    log.push(`${name(d)} note ${event.kind} ${event.note} ${event.id}`);
  };

  /**
   * Pictures (step 7): added, trashed and made the cover on either device, and changed in the
   * storage by hand, from their own generator, so the book's random run above is drawn as before.
   * The oracle: no picture's bytes are ever lost or altered. Every picture a device added is, at
   * every moment, in the storage (images/ or trash/) or on a device, byte for byte, unless someone
   * replaced its file by hand after both devices had it in step, or (step 8, constraint 6) a device
   * deleted it for good from the trash, or its trash copy was removed from the storage by hand.
   */
  const prand = prng(seed + 2_000_003);
  const ppick = <T,>(list: T[]): T => list[Math.floor(prand() * list.length)]!;
  /** digest → what it is, for every picture added on a device or put in the storage by hand. */
  const pictureBytes = new Map<string, string>();
  /** Digests whose file was replaced by hand while both devices held it in step: no longer owed. */
  const replacedByHand = new Set<string>();
  /** Digests a device deleted for good from the trash, or whose trash copy was removed from the storage by hand: no longer owed (F4, G7). */
  const deletedPictures = new Set<string>();
  /** Files put in the storage by hand that are no picture (no bytes, or other bytes): path → digest. Left alone. */
  const junk = new Map<string, string>();
  let pictureUid = 0;
  const pictureOf = (ext: 'jpg' | 'png', tag: string): Uint8Array => {
    const head = ext === 'jpg' ? [0xff, 0xd8, 0xff, 0xe0] : [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const filler = Array.from({ length: 20 + Math.floor(prand() * 300) }, () => Math.floor(prand() * 256));
    return Uint8Array.from([...head, ...new TextEncoder().encode(tag), ...filler]);
  };
  const freshPictureId = () => `h${seed.toString(36).padStart(4, '0')}${(pictureUid++).toString(36).padStart(7, '0')}`;
  const pictureRows = async (d: Device) => new Map((await d.store.pictureSyncSnapshot(id)).files.map((f) => [f.path, f]));
  const pictureOp = async (d: Device, tag = '') => {
    const listed = (await d.store.listPictures(id)).filter((e) => e.here);
    const p = prand();
    if (p < 0.55 || !listed.length) {
      const ext = prand() < 0.7 ? 'jpg' : 'png';
      const what = `PIC${seed}_${pictureUid++}_${name(d)}`;
      const bytes = pictureOf(ext, what);
      pictureBytes.set(await pictureDigest(bytes), what);
      const added = await d.store.addPicture(id, { bytes, ext, width: 4, height: 3 }, what);
      log.push(`${tag}${name(d)} picture add ${added.id}.${ext}`);
    } else if (p < 0.85) {
      const { picture } = ppick(listed);
      await d.store.trashPicture(id, picture.id);
      log.push(`${tag}${name(d)} picture trash ${picture.id}`);
    } else {
      const { picture } = ppick(listed);
      // A picture here whose entry has not arrived (or was merged away) cannot be the cover yet.
      const named = picturesOf(await d.store.loadManifest(id)).some((e) => e.id === picture.id);
      const on = prand() < 0.7 && named;
      await d.store.setCover(id, on ? picture.id : null);
      log.push(`${tag}${name(d)} cover ${on ? picture.id : 'none'}`);
    }
  };
  /** Someone changes the storage by hand. */
  const pictureByHand = async () => {
    const [rowsA, rowsB] = [await pictureRows(A), await pictureRows(B)];
    const inStep = (path: string) =>
      [rowsA, rowsB].every((rows) => {
        const r = rows.get(path);
        return !!r && !r.dirty && r.remoteRev === remotePictures.revision(path);
      });
    const there = remotePictures.paths().filter((path) => !junk.has(path));
    const p = prand();
    if (p < 0.25 && there.length) {
      // The same bytes under a new revision (OneDrive's new eTag, an S3 object written again): not a change.
      const path = ppick(there);
      remotePictures.put(path, remotePictures.bytes(path)!);
      log.push(`HAND same bytes, new revision ${path}`);
    } else if (p < 0.45) {
      // Other bytes over a picture both devices have in step: the new bytes are taken.
      const both = there.filter((path) => path.startsWith('images/') && inStep(path));
      if (!both.length) return;
      const path = ppick(both);
      replacedByHand.add(await pictureDigest(remotePictures.bytes(path)!));
      const what = `HANDPIC${seed}_${pictureUid++}`;
      const bytes = pictureOf(path.endsWith('.png') ? 'png' : 'jpg', what);
      pictureBytes.set(await pictureDigest(bytes), what);
      remotePictures.put(path, bytes);
      log.push(`HAND change ${path}`);
    } else if (p < 0.6) {
      // Other bytes at the path of a picture a device has not pushed yet: changed in two places, both kept.
      const d = prand() < 0.5 ? A : B;
      const waiting = [...(await pictureRows(d)).values()].filter((r) => r.dirty && r.remoteRev === null && remotePictures.bytes(r.path) === undefined);
      if (!waiting.length) return;
      const { path } = ppick(waiting);
      const what = `HANDTWIN${seed}_${pictureUid++}`;
      const bytes = pictureOf(path.endsWith('.png') ? 'png' : 'jpg', what);
      pictureBytes.set(await pictureDigest(bytes), what);
      remotePictures.put(path, bytes);
      log.push(`HAND twin of ${name(d)}'s ${path}`);
    } else if (p < 0.75) {
      // A file that is no picture: a create cut off (no bytes), or other bytes under a picture's name.
      const path = prand() < 0.5 ? picturePath(freshPictureId(), 'jpg') : pictureTrashPath(freshPictureId(), 'png');
      const bytes = prand() < 0.5 ? new Uint8Array(0) : new TextEncoder().encode(`not a picture ${pictureUid++}`);
      junk.set(path, await pictureDigest(bytes));
      remotePictures.put(path, bytes);
      log.push(`HAND junk ${path} (${bytes.length} bytes)`);
    } else {
      // A picture file removed by hand: one both devices hold in step. It is pushed again.
      const both = there.filter(inStep);
      if (!both.length) return;
      const path = ppick(both);
      // Out of images/ it is pushed again; out of the trash it is as good as deleted for good (G7).
      if (path.startsWith('trash/')) deletedPictures.add(await pictureDigest(remotePictures.bytes(path)!));
      remotePictures.delete(path);
      log.push(`HAND remove ${path}`);
    }
  };
  /** The oracle, and that every stored copy is byte for byte what its row says. */
  const picturesSurvive = async (): Promise<string | null> => {
    const held = new Set<string>();
    for (const path of remotePictures.paths()) held.add(await pictureDigest(remotePictures.bytes(path)!));
    for (const d of [A, B]) {
      const rows = await pictureRows(d);
      const stored = await d.store.pictureDb.pictureBytes.where('projectId').equals(id).toArray();
      if (stored.length !== rows.size) return `${name(d)} holds ${stored.length} pictures' bytes for ${rows.size} rows`;
      for (const { path, bytes } of stored) {
        const digest = await pictureDigest(bytes);
        if (rows.get(path)?.digest !== digest) return `${name(d)} ${path}: the bytes are not the row's`;
        if (!pictureBytes.has(digest)) return `${name(d)} ${path} holds bytes nobody made`;
        held.add(digest);
      }
      if ((await d.store.filePaths(id)).some(isPicturePath)) return `${name(d)} has a picture in the files table`;
    }
    for (const [digest, what] of pictureBytes) if (!held.has(digest) && !replacedByHand.has(digest) && !deletedPictures.has(digest)) return `picture lost: ${what}`;
    for (const [path, digest] of junk) {
      const bytes = remotePictures.bytes(path);
      if (!bytes || (await pictureDigest(bytes)) !== digest) return `a file that is no picture was changed or removed: ${path}`;
    }
    return null;
  };

  /**
   * The Trash screen (step 8): a text restored, deleted for good, or the trash emptied, on either
   * device (never on a device of the older build), and a trash file removed from the storage by
   * hand, from their own generator, so the book's random run above is drawn as before. The oracle
   * (constraint 6): every text a device wrote is in a live file, a trash file or a version on a
   * device, unless a device deleted that item for good. In a run with pictures the trash list
   * holds the trashed pictures too, and the same three actions fall on them.
   */
  const trand = prng(seed + 3_000_003);
  const tpick = <T,>(list: T[]): T => list[Math.floor(trand() * list.length)]!;
  /** Scenes and entries that were restored from the trash, or whose trash file was deleted for good or by hand. */
  const outOfTrash = new Set<string>();
  /** The texts a trash file holds are no longer owed: the writer deleted them for good. */
  const forgetTexts = (text: string) => {
    for (const t of [...live]) if (text.includes(t)) live.delete(t);
  };
  const trashOp = async (d: Device, tag = '') => {
    const items = await d.store.trashIndex(id);
    if (!items.length) return;
    const texts = new Map((await d.store.listFiles(id)).map((f) => [f.path, f.text]));
    const p = trand();
    const picturesBefore = await pictureRows(d);
    const trashedPictures = new Map([...picturesBefore].filter(([path]) => path.startsWith('trash/')));
    /** The picture's bytes are no longer owed: the writer deleted them for good. */
    const forgetPicture = (path: string) => deletedPictures.add(trashedPictures.get(path)!.digest);
    if (withPictures && p < 0.85 && tpick(items).kind === 'picture') {
      // A picture drawn from the list: restored (same id, or a new one beside a changed picture), or deleted for good.
      const item = tpick(items.filter((i) => i.kind === 'picture'));
      const [digest, lineIds] = [trashedPictures.get(item.path)!.digest, new Set((await d.store.listPictures(id)).map((e) => e.picture.id))];
      if (p < 0.5) {
        const r = await d.store.restoreFromTrash(id, item.path);
        const rows = await pictureRows(d);
        if (r.kind !== 'picture' || rows.has(item.path)) throw new Error(`restoring ${item.path} left it in the trash`);
        if (rows.get(r.restoredTo)?.digest !== digest && r.where !== 'already-there') throw new Error(`restoring ${item.path} did not put its bytes at ${r.restoredTo}`);
        if (r.asNew ? lineIds.has(r.id) : r.id !== item.id) throw new Error(`restoring ${item.path} gave it the id ${r.id}`);
        if (!(await d.store.listPictures(id)).some((e) => e.picture.id === r.id && e.here)) throw new Error(`restoring ${item.path} left ${r.id} out of the pictures`);
        log.push(`${tag}${name(d)} restore ${item.path} -> ${r.restoredTo} (${r.where}${r.asNew ? ', as new' : ''})`);
      } else {
        forgetPicture(item.path);
        await d.store.deleteForGood(id, item.path);
        if ((await pictureRows(d)).has(item.path)) throw new Error(`deleting ${item.path} for good left it in the trash`);
        log.push(`${tag}${name(d)} delete for good ${item.path}`);
      }
    } else if (p < 0.5) {
      const item = tpick(items.filter((i) => i.kind !== 'picture'));
      if (!item) return;
      const r = await d.store.restoreFromTrash(id, item.path);
      for (const one of [r.id, r.restoredTo]) {
        outOfTrash.add(one);
        if (r.kind === 'bible') opsOf(one).unclear = true;
        else {
          wroteScene(one, d);
          textChanged.add(one);
          unclearScenes.add(one);
        }
      }
      if (!texts.has(item.path) || (await d.store.filePaths(id)).includes(item.path)) throw new Error(`restoring ${item.path} left it in the trash`);
      log.push(`${tag}${name(d)} restore ${item.path} -> ${r.restoredTo} (${r.where}${r.asNew ? ', as new' : ''})`);
    } else if (p < 0.85) {
      const item = tpick(items.filter((i) => i.kind !== 'picture'));
      if (!item) return;
      forgetTexts(texts.get(item.path)!);
      outOfTrash.add(item.id);
      await d.store.deleteForGood(id, item.path);
      log.push(`${tag}${name(d)} delete for good ${item.path}`);
    } else {
      for (const item of items) {
        if (item.kind === 'picture') {
          forgetPicture(item.path);
          continue;
        }
        forgetTexts(texts.get(item.path)!);
        outOfTrash.add(item.id);
      }
      const { removed } = await d.store.emptyTrash(id);
      if (removed !== items.length) throw new Error(`emptying the trash removed ${removed} of ${items.length}`);
      if ((await d.store.trashIndex(id)).length) throw new Error('emptying the trash left something in it');
      log.push(`${tag}${name(d)} empty the trash (${removed})`);
    }
    // Nothing from the Trash screen changes a live file; only a restore changes project.json; no live picture is touched.
    const after = new Map((await d.store.listFiles(id)).map((f) => [f.path, f.text]));
    const picturesAfter = await pictureRows(d);
    for (const [path, row] of picturesBefore) {
      if (!path.startsWith('trash/') && picturesAfter.get(path)?.digest !== row.digest) throw new Error(`a Trash screen action changed ${path}`);
    }
    for (const [path, text] of texts) {
      if (path.startsWith('trash/') || (path === 'project.json' && p < 0.5)) continue; // a restore puts the scene in the binder
      if (after.get(path) !== text) throw new Error(`a Trash screen action changed ${path}`);
    }
  };
  const trashDevices = olderB ? [A] : [A, B];

  for (let round = 0; round < 12; round++) {
    for (const d of [A, B]) {
      const ops = Math.floor(rand() * 3);
      for (let i = 0; i < ops; i++) await randomOp(d);
      if (trashDevices.includes(d) && trand() < 0.3) await trashOp(d);
      const notes = Math.floor(nrand() * 3);
      for (let i = 0; i < notes; i++) await noteOp(d);
      if (withPictures) {
        const pictures = Math.floor(prand() * 2.4);
        for (let i = 0; i < pictures; i++) await pictureOp(d);
      }
    }
    if (withPictures && prand() < 0.45) await pictureByHand();
    if (rand() < 0.25) {
      // Both devices mark the same scene before they sync (ruling 10A-1: merged, never a conflict).
      const onBoth = async (d: Device) => {
        const have = new Set((await d.store.listFiles(id)).map((f) => f.path));
        return (await binderScenes(d, id)).filter((sc) => have.has(scenePath(sc)));
      };
      const bScenes = new Set(await onBoth(B));
      const shared = (await onBoth(A)).filter((sc) => bScenes.has(sc));
      if (shared.length) {
        const sceneId = pick(shared);
        for (const d of [A, B]) {
          const labels = labelsOf(await d.store.loadManifest(id)).map((l) => l.id);
          const before = (await d.store.readScene(id, sceneId)).body;
          if (rand() < 0.6 && labels.length) {
            const [l, on] = [pick(labels), rand() < 0.75];
            await d.store.setLabel(id, sceneId, l, on);
            markOf(`${sceneId}|${l}`, d, on);
            log.push(`${name(d)} both scene label ${sceneId} ${l} ${on}`);
          } else {
            const done = rand() < 0.75;
            await d.store.setDone(id, sceneId, done);
            markOf(`${sceneId}|done`, d, done);
            log.push(`${name(d)} both scene done ${sceneId} ${done}`);
          }
          wroteScene(sceneId, d);
          if ((await d.store.readScene(id, sceneId)).body !== before) return fail(`a mark changed the text of ${sceneId}`);
        }
      }
    }
    if (rand() < 0.15) {
      // Someone removes a scene file from the remote folder by hand. Only a file both devices
      // hold unchanged at its remote revision: a change made elsewhere on an older copy (an edit,
      // or a trash) and pushed after the removal cannot be told from a normal one (see the report).
      const inStepOn = async (d: Device, path: string) => {
        const r = await row(d, id, path);
        return !!r && !r.dirty && r.remoteRev === remoteFiles().get(path)!.revision;
      };
      const scenes: string[] = [];
      for (const p of remoteFiles().keys()) if (/^(manuscript|bible)\//.test(p) && (await inStepOn(A, p)) && (await inStepOn(B, p))) scenes.push(p);
      if (scenes.length) {
        const gone = pick(scenes);
        remoteFiles().delete(gone);
        const handScene = /^manuscript\/(.+)\.(?:md|fountain)$/.exec(gone)?.[1];
        if (handScene) unclearScenes.add(handScene);
        const handEntry = entryOfPath(gone);
        if (handEntry) opsOf(handEntry).unclear = true;
        log.push(`HAND remove ${gone}`);
      }
    }
    if (trand() < 0.08) {
      // Someone removes a text file from the storage's trash by hand: one both devices hold in step.
      // Each device takes it out of its own trash and keeps the text as a version (an older build pushes it back).
      const both: string[] = [];
      for (const p of remoteFiles().keys()) {
        if (!/^trash\/.+\.(?:md|fountain)$/.test(p)) continue;
        const rows = [await row(A, id, p), await row(B, id, p)];
        if (rows.every((r) => !!r && !r.dirty && r.remoteRev === remoteFiles().get(p)!.revision)) both.push(p);
      }
      if (both.length) {
        const gone = tpick(both);
        remoteFiles().delete(gone);
        const item = /^trash\/([a-z0-9]+)/.exec(gone)?.[1];
        if (item) outOfTrash.add(item);
        log.push(`HAND remove ${gone}`);
      }
    }
    for (const d of rand() < 0.5 ? [A, B] : [B, A]) {
      d.provider.calls = 0;
      const trashAt = trashDevices.includes(d) && trand() < 0.15 ? 1 + Math.floor(trand() * 8) : -1;
      const failAt = rand() < 0.4 ? 1 + Math.floor(rand() * 8) : -1;
      const failErr = rand() < 0.8 ? new OfflineError('x') : new AuthRequiredError('x');
      const failAfter = rand() < 0.5;
      const editAt = rand() < 0.4 ? 1 + Math.floor(rand() * 8) : -1;
      d.provider.hook = async (op, path) => {
        if (d.provider.calls === editAt) await randomOp(d, 'MID ');
        if (d.provider.calls === trashAt) await trashOp(d, 'MID ');
        if (d.provider.calls === failAt) {
          if (failAfter && (op === 'write' || op === 'remove')) {
            d.provider.failAfterNext(failErr);
            const lostScene = path && /^manuscript\/(.+)\.(?:md|fountain)$/.exec(path)?.[1];
            if (lostScene) unclearScenes.add(lostScene);
            // This call lands but its answer is lost: the device cannot tell its own change from another's.
            const lost = entryOfPath(path);
            if (lost) opsOf(lost).unclear = true;
          } else d.provider.failNext(failErr);
        }
      };
      if (withPictures) {
        // The picture phase gets failures of its own: before a call, or after it landed (its answer lost).
        let pictureCalls = 0;
        const pFailAt = prand() < 0.4 ? 1 + Math.floor(prand() * 6) : -1;
        const pFailErr = prand() < 0.8 ? new OfflineError('picture') : new AuthRequiredError('picture');
        const pFailAfter = prand() < 0.5;
        const pEditAt = prand() < 0.3 ? 1 + Math.floor(prand() * 6) : -1;
        const pTrashAt = prand() < 0.25 ? 1 + Math.floor(prand() * 6) : -1;
        d.provider.pictureHook = async (op) => {
          pictureCalls++;
          if (pictureCalls === pEditAt) await pictureOp(d, 'MID ');
          // The Trash screen used while the picture phase is under way (never on a device of the older build).
          if (pictureCalls === pTrashAt && trashDevices.includes(d)) await trashOp(d, 'MID ');
          if (pictureCalls !== pFailAt) return;
          if (pFailAfter && op !== 'readBytes') return pFailErr;
          throw pFailErr;
        };
      }
      const result = await sync(d).catch((e: unknown) => String(e));
      if (typeof result !== 'string') clashesSeen.push(...result.clashes);
      d.provider.hook = null;
      d.provider.pictureHook = null;
      if (withPictures) {
        const lost = await picturesSurvive();
        if (lost) return fail(lost);
      }
      log.push(`${name(d)} sync ${JSON.stringify(result)}`);
      await noteConflicts(d);
      if (typeof result === 'string') return fail(`sync threw ${result}`);
      await disarm(d);
    }
  }

  // Settle: manuscript conflicts keep both texts; story bible and trash conflicts take any choice
  // (the store keeps the side not chosen in the trash).
  let quiet = 0;
  for (let i = 0; i < 30 && quiet < 2; i++) {
    let moved = false;
    for (const d of [A, B]) {
      for (const c of await d.store.listConflicts(id)) {
        conflicted.add(c.path);
        const choice = c.path.startsWith('manuscript/') ? 'both' : pick(['local', 'remote', 'both'] as const);
        log.push(`${name(d)} resolve ${c.path} ${choice}`);
        await resolve(d.store, id, c.path, choice);
        moved = true;
      }
      const r = await sync(d).catch((e: unknown) => String(e));
      if (typeof r !== 'string') clashesSeen.push(...r.clashes);
      log.push(`${name(d)} settle ${JSON.stringify(r)}`);
      if (typeof r === 'string') return fail(`settle threw ${r}`);
      if (r.pushed || r.pulled || r.conflicts) moved = true;
    }
    quiet = moved ? 0 : quiet + 1;
  }
  if (quiet < 2) return fail('never settled');

  for (const d of [A, B]) {
    const snap = await d.store.syncSnapshot(id);
    if (snap.tombstones.length) return fail(`${name(d)} tombstones left: ${JSON.stringify(snap.tombstones)}`);
    if ((await d.store.listConflicts(id)).length) return fail(`${name(d)} conflicts left`);
    const dirty = snap.files.filter((f) => f.dirty).map((f) => f.path);
    if (dirty.length) return fail(`${name(d)} dirty rows left: ${dirty}`);
    const files = snap.files.map((f) => f.path).filter((p) => p.startsWith('manuscript/')).sort();
    const named = (await binderScenes(d, id)).map(scenePath).sort();
    if (JSON.stringify(files) !== JSON.stringify(named)) return fail(`${name(d)} binder ${named} != files ${files}`);
    // A story bible entry, kept or in the trash, keeps the bible shape: never turned into a scene card.
    for (const f of snap.files) {
      if (f.path.startsWith('bible/') && /\nstatus:/.test(f.text)) return fail(`${name(d)} ${f.path} became a scene`);
      if (f.path.startsWith('trash/') && /\ntype: /.test(f.text) && /\nstatus:/.test(f.text)) return fail(`${name(d)} ${f.path}: an entry became a scene`);
    }
  }
  // An entry trashed on one device and never edited stays trashed. Left out: a file removed from the
  // storage by hand (ruling T4-a), and one whose write or removal lost its answer, where the device
  // takes its own earlier push for an edit made elsewhere and keeps it. Also left out: an entry
  // edited before it was trashed. If the other device pulled the newer trash copy in a pass that
  // then failed, its older clean copy no longer matches the trash copy, and the next pass pushes it
  // back (as for scenes): no text is lost, but the entry returns (task-4a-report.md).
  const bibleFiles = new Set((await A.store.listFiles(id)).map((f) => f.path).filter((p) => p.startsWith('bible/')));
  for (const [entryId, ops] of entryOps) {
    const [trasher, ...more] = [...ops.trashed];
    // Since step 8 (carry-forward (a)) the same holds for an entry only its trasher edited: the trash
    // copy counts when it arrived after this device last wrote or pulled the entry, in whichever pass.
    // A device on the older build compares texts only, so there the entry must never have been edited.
    const editedElsewhere = olderB ? ops.edited.size > 0 : [...ops.edited].some((d) => d !== trasher);
    if (trasher && !more.length && !editedElsewhere && !ops.unclear && !outOfTrash.has(entryId) && bibleFiles.has(`bible/${entryId}.md`)) {
      return fail(`entry ${entryId} trashed on ${trasher} and ${olderB ? 'never edited' : 'edited by no other device'} came back`);
    }
  }
  const key = (files: { path: string; text: string }[]) => JSON.stringify(sorted(files));
  const a = key(await A.store.listFiles(id));
  if (key(await B.store.listFiles(id)) !== a) return fail('A and B differ');
  if (key([...remoteFiles()].map(([path, f]) => ({ path, text: f.text }))) !== a) return fail('A and remote differ');
  // Notes: the same note files on both devices, folded alike, and every text written is in some event file.
  const noteFilesOf = async (d: Device) => (await d.store.listNoteFiles(id)).sort((x, y) => x.path.localeCompare(y.path));
  const [notesA, notesB] = [await noteFilesOf(A), await noteFilesOf(B)];
  if (JSON.stringify(notesA.map((f) => f.path)) !== JSON.stringify(notesB.map((f) => f.path))) return fail('A and B hold different note files');
  const fold = (files: { path: string; text: string }[]) => JSON.stringify(foldNotes(files.flatMap((f) => parseNoteFile(f.path, f.text) ?? [])));
  if (fold(notesA) !== fold(notesB)) return fail('A and B fold their notes differently');
  const eventTexts = new Set(notesA.flatMap((f) => parseNoteFile(f.path, f.text)?.text ?? []));
  for (const t of noteTexts) if (!eventTexts.has(t)) return fail(`note text lost: ${t}`);
  if (notesA.some((f) => !isNotePath(f.path) || parseNoteFile(f.path, f.text) === null)) return fail('an unreadable note file');
  // Constraint 6: a text is in a live file, a trash file or a version on a device (no conflict
  // record is left by now), unless a device deleted that item for good.
  const versions: string[] = [];
  for (const d of [A, B]) for (const v of await d.store.history.db.texts.where('projectId').equals(id).toArray()) versions.push(v.text);
  const kept = [...(await A.store.listFiles(id)).filter((f) => /^(manuscript|bible|trash)\//.test(f.path)).map((f) => f.text), ...versions].join('\n');
  for (const t of live) if (!kept.includes(t)) return fail(`text lost: ${t}`);
  // The plot grid. Every note still live is in its cell, also for a scene in no binder and no file
  // (notes are never dropped with their scene), and every cell's plot line is in the book.
  const manifest = await A.store.loadManifest(id);
  const inBinder = new Set(sceneIds(manifest.binder));
  const paths = new Set((await A.store.listFiles(id)).map((f) => f.path));
  const inTrash = (scene: string) => !inBinder.has(scene) && paths.has(`trash/${scene}.${kind === 'screenplay' ? 'fountain' : 'md'}`);
  const lineIds = new Set(manifest.plotLines.map((l) => l.id));
  for (const key of Object.keys(manifest.cells)) {
    if (!lineIds.has(key.split(':')[1]!)) return fail(`cell ${key} has no plot line`);
  }
  for (const [t, { scene }] of liveCells) {
    if (!Object.entries(manifest.cells).some(([key, text]) => key.startsWith(`${scene}:`) && text.includes(t)))
      return fail(`plot note lost: ${t} (scene ${scene})`);
  }
  // A scene trashed on one device stays trashed when no other device wrote, marked or moved it
  // (carry-forward (a): also when its trash copy and its removal arrive in different passes).
  // Left out, as for entries: a file removed by hand or whose answer was lost, and anything the
  // Trash screen touched; and a book with a device on the older build.
  if (!olderB && !manifestUnclear) {
    for (const [scene, { by }] of trashOps) {
      const [trasher, ...more] = [...by];
      if (more.length || unclearScenes.has(scene) || outOfTrash.has(scene) || !inBinder.has(scene)) continue;
      const others = (set: Set<string> | undefined) => [...(set ?? [])].some((d) => d !== trasher);
      if (others(sceneWriters.get(scene)) || others(movers.get(scene)) || others(pageOps.get(scene)?.by) || others(beatOps.get(scene)?.by)) continue;
      if ([...liveCells.values()].some((c) => c.scene === scene && c.by !== trasher)) continue;
      return fail(`scene ${scene} trashed on ${trasher} and touched by no other device came back`);
    }
  }
  // A note typed for a scene the other device trashed without seeing that note: the writer was told.
  const trashedNote = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';
  for (const [t, { scene, by }] of liveCells) {
    const ops = trashOps.get(scene);
    if (!inTrash(scene) || !ops || ops.by.has(by) || ops.seen.has(t)) continue;
    if (!clashesSeen.includes(trashedNote)) return fail(`note ${t} for a scene trashed on the other device, and no sentence`);
  }
  // A line removed on one device stays removed unless the other device renamed it or wrote in it (T7-b).
  for (const [line, { removed, touched, unclear }] of lineOps) {
    const stays = [...removed].some((dev) => !touched.has(dev === 'A' ? 'B' : 'A'));
    if (stays && !unclear && lineIds.has(line)) return fail(`plot line ${line} removed on ${[...removed]} came back`);
  }
  // A beat set by one device only, for a scene still in the binder, is that device's last choice.
  const beats = manifest.beats ?? {};
  for (const [scene, { by, last }] of beatOps) {
    if (by.size === 1 && inBinder.has(scene) && (beats[scene] ?? null) !== last) return fail(`beat of ${scene}: ${beats[scene]} != ${last}`);
  }
  // Sections and note pages. No scene or folder appears twice in the binder (none is lost: the
  // binder-and-files check above), and a scene whose file only one device wrote keeps that device's
  // last page kind (the text never changes: checked as each change is made).
  const allIds = [...sceneIds(manifest.binder), ...[...folderIdsOf(manifest.binder)]];
  if (new Set(allIds).size !== allIds.length) return fail('a scene or folder is in the binder twice');
  for (const [node, { by, last }] of pageOps) {
    if (by.size !== 1 || !inBinder.has(node) || sceneWriters.get(node)?.size !== 1 || unclearScenes.has(node) || trashOps.has(node)) continue;
    if (((await A.store.readScene(id, node)).meta.page === 'note') !== last) return fail(`page kind of ${node}: not ${last ? 'note' : 'text'}`);
  }
  // Labels and complete marks.
  const labelIds = new Set(labelsOf(manifest).map((l) => l.id));
  const folderById = new Map<string, Extract<BinderNode, { type: 'folder' }>>();
  const walkFolders = (nodes: BinderNode[]) =>
    nodes.forEach((n) => {
      if (n.type === 'folder') {
        folderById.set(n.id, n);
        walkFolders(n.children);
      }
    });
  walkFolders(manifest.binder);
  for (const f of folderById.values()) {
    for (const l of [...(f.labels ?? []), ...Object.keys(f.labelNotes ?? {})])
      if (!labelIds.has(l)) return fail(`chapter ${f.id} carries ${l}, which the book no longer has`);
  }
  const neverRemoved = (l: string) => !labelRemovals.has(l);
  for (const [key, { by, last }] of markOps) {
    if (by.size !== 1) continue;
    const [node, what] = key.split('|') as [string, string];
    const folder = folderById.get(node);
    if (folder) {
      // Left out only when the device that marked the chapter also trashed it; a chapter another
      // device trashed and this one marked is still checked (F44).
      if ([...by].some((d) => foldersRemoved.get(node)?.has(d))) continue;
      // A chapter mark changed on one device only is that device's last choice, unless a label
      // removal took it off (a label removed on the device that did not use it: checked below).
      if (manifestUnclear) continue;
      if (what === 'done') {
        if ((folder.done === true) !== last) return fail(`done of chapter ${node}: ${folder.done} != ${last}`);
      } else if (neverRemoved(what) && (folder.labels ?? []).includes(what) !== last) {
        return fail(`label ${what} on chapter ${node}: ${!last} != ${last}`);
      }
    } else if (inBinder.has(node) && sceneWriters.get(node)?.size === 1 && !unclearScenes.has(node) && !trashOps.has(node)) {
      // A scene whose file only one device wrote keeps that device's marks. Left out: a scene that
      // was trashed, which can come back with an older copy while the newer one (marks and text)
      // is kept in the trash (task-4a-report.md).
      const meta = (await A.store.readScene(id, node)).meta;
      const has = what === 'done' ? meta.done === true : (meta.labels ?? []).includes(what);
      if (has !== last) return fail(`${what} on scene ${node}: ${has} != ${last}`);
    }
  }
  // Marks alone never make a scene conflict (ruling 10A-1), and a scene only marked keeps every
  // mark that no device took off: labels joined, complete if marked and never unmarked.
  for (const scene of sceneWriters.keys()) {
    if (textChanged.has(scene) || unclearScenes.has(scene)) continue;
    if (conflicted.has(scenePath(scene))) return fail(`scene ${scene} was only marked but went to the conflict screen`);
    if (!inBinder.has(scene)) continue;
    const meta = (await A.store.readScene(id, scene)).meta;
    for (const [key, { last }] of markOps) {
      const [node, what] = key.split('|') as [string, string];
      if (node !== scene) continue;
      const everOff = offOps.has(key);
      const has = what === 'done' ? meta.done === true : (meta.labels ?? []).includes(what);
      if (last === true && !everOff && !has) return fail(`${what} on scene ${scene}, only ever set, was lost`);
    }
  }
  // A label removed once, on one device, while the other device (and only it) put it on a chapter
  // the remover did not see it on: the label is kept, and so is its place on that chapter.
  if (!manifestUnclear) {
    for (const [l, removals] of labelRemovals) {
      if (removals.length !== 1) continue;
      const { by: remover, seen } = removals[0]!;
      for (const [key, { by, last }] of markOps) {
        const [node, what] = key.split('|') as [string, string];
        if (what !== l || !folderById.has(node) || [...by].some((d) => foldersRemoved.get(node)?.has(d)) || seen.has(node) || by.size !== 1 || by.has(remover) || last !== true) continue;
        if (!labelIds.has(l)) return fail(`label ${l} removed on ${remover} while used on ${node} by the other device: lost`);
        if (!folderById.get(node)!.labels?.includes(l)) return fail(`label ${l} removed on ${remover}: gone from ${node}`);
      }
    }
    // A label removed on one device and never changed or used on the other stays removed.
    for (const [l, removals] of labelRemovals) {
      const remover = removals[0]!.by;
      const other = remover === 'A' ? 'B' : 'A';
      const usedByOther = [...markOps].some(([key, { by }]) => key.endsWith(`|${l}`) && by.has(other));
      if (removals.every((r) => r.by === remover) && !labelTouched.get(l)?.has(other) && !usedByOther && labelIds.has(l)) {
        return fail(`label ${l} removed on ${remover} came back`);
      }
    }
  }
  // A section removed once, on one device, while the other device (and only it) set a mark on it
  // that the remover did not have then: the section is kept, with the mark (carry-forward (e)).
  if (!manifestUnclear) {
    for (const [key, { by, last }] of markOps) {
      const [node, what] = key.split('|') as [string, string];
      const removals = sectionRemovals.get(node);
      if (!removals || removals.length !== 1 || by.size !== 1 || last !== true) continue;
      const { by: remover, done, labels } = removals[0]!;
      if (by.has(remover) || (what === 'done' ? done : labels.has(what) || !neverRemoved(what))) continue;
      const folder = folderById.get(node);
      if (!folder) return fail(`section ${node} removed on ${remover} while the other device marked it (${what}): gone`);
      if (!(what === 'done' ? folder.done === true : folder.labels?.includes(what))) return fail(`section ${node} removed on ${remover}: kept, without the other device's mark (${what})`);
    }
  }
  if (withPictures) {
    const lost = await picturesSurvive();
    if (lost) return fail(lost);
    if ([...conflicted].some(isPicturePath)) return fail('a picture went to the conflict screen');
    // Both devices and the storage hold the same picture files; nothing waits; the list names the files.
    const there = new Map<string, string>();
    for (const path of remotePictures.paths()) if (!junk.has(path)) there.set(path, await pictureDigest(remotePictures.bytes(path)!));
    const same = (rows: Map<string, { digest: string }>) => rows.size === there.size && [...rows].every(([path, r]) => there.get(path) === r.digest);
    for (const d of [A, B]) {
      const snap = await d.store.pictureSyncSnapshot(id);
      if (snap.tombstones.length) return fail(`${name(d)} picture tombstones left: ${JSON.stringify(snap.tombstones)}`);
      const dirtyPictures = snap.files.filter((f) => f.dirty).map((f) => f.path);
      if (dirtyPictures.length) return fail(`${name(d)} pictures left waiting: ${dirtyPictures}`);
      if (!same(new Map(snap.files.map((f) => [f.path, f])))) return fail(`${name(d)} and the storage hold different pictures: ${snap.files.map((f) => f.path)} / ${[...there.keys()]}`);
      const inImages = snap.files.filter((f) => f.path.startsWith('images/')).map((f) => f.path).sort();
      const m = await d.store.loadManifest(id);
      const listedPaths = picturesOf(m).map((e) => picturePath(e.id, e.ext)).sort();
      if (JSON.stringify(inImages) !== JSON.stringify(listedPaths)) return fail(`${name(d)} picture list ${listedPaths} != files ${inImages}`);
      if (typeof m.cover === 'string' && !picturesOf(m).some((e) => e.id === m.cover)) return fail(`${name(d)} cover names a picture not in the list`);
      // A device on the step 7 build pushes a clean trash copy back after the picture was restored here: the picture can
      // then be live and in the trash at once, the same on both devices and in the storage (F27: accepted, nothing is lost).
      for (const f of olderB === 'step7' ? [] : snap.files) {
        const twin = f.path.startsWith('images/') ? snap.files.find((t) => t.path === f.path.replace('images/', 'trash/')) : undefined;
        if (twin && twin.digest === f.digest) return fail(`${name(d)} ${f.path} is in images/ and in the trash with the same bytes`);
      }
    }
  }
  const broken = over?.check();
  if (broken) return fail(broken);
  return null;
}

/**
 * Consumes a failNext that was armed but never fired, so it does not leak into the next pass.
 * (An unfired failAfterNext stays armed and hits a later write: one more lost response.)
 */
async function disarm(d: { provider: Hooked }): Promise<void> {
  if (d.provider instanceof TestS3Provider) return d.provider.disarm(); // the same, without listing the bucket
  await d.provider.listProjects().catch(() => undefined);
}

describe('over Google Drive while one device’s search lags', () => {
  /** A on one GDriveProvider, B on another, one fake Drive; B's listings leave out `hidden` ids. */
  async function driveDevices() {
    const drive = fakeDrive();
    const hidden = new Set<string>();
    const lagging: typeof fetch = async (input, init) => {
      const response = await drive.fetch(input, init);
      const url = new URL(new Request(input, init).url);
      if ((init?.method ?? 'GET') !== 'GET' || url.pathname !== '/drive/v3/files' || !response.ok) return response;
      const page = (await response.json()) as { files?: Array<{ id: string }> };
      page.files = page.files?.filter((f) => !hidden.has(f.id));
      return new Response(JSON.stringify(page), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const make = async (fetchImpl: typeof fetch) => {
      const store = new ProjectStore(`drive-lag-${Date.now()}-${n++}`);
      await store.open();
      const provider = new GDriveProvider(drive.auth(), fetchImpl, { sleep: async () => {} });
      await provider.connect();
      return { store, provider };
    };
    const A = await make(drive.fetch);
    const B = await make(lagging);
    const m = await A.store.createProject('Lagging', 'novel');
    const scene = await A.store.createScene(m.id, null, 'One');
    await A.store.writeScene(m.id, scene, 'Older words.');
    const ref = (await linkProject(A.store, A.provider, m.id)).ref;
    await openRemoteProject(B.store, B.provider, ref);
    const path = `manuscript/${scene.id}.md`;
    const copies = () => [...drive.files.values()].filter((f) => f.name === `${scene.id}.md` && !drive.isTrashed(f));
    return { drive, hidden, A, B, id: m.id, scene, path, copies };
  }

  it('B, with no edit of its own, does not upload its older text over A’s newer edit', async () => {
    const { hidden, A, B, id, scene, copies } = await driveDevices();
    await A.store.writeScene(id, scene, 'Newer words from A.');
    await syncOnce(A.store, A.provider, id);
    for (const f of copies()) hidden.add(f.id);

    await syncOnce(B.store, B.provider, id);
    hidden.clear();
    await syncOnce(B.store, B.provider, id);
    await syncOnce(A.store, A.provider, id);
    expect(copies()).toHaveLength(1);
    expect((await A.store.readScene(id, scene.id)).body).toBe('Newer words from A.');
    expect((await B.store.readScene(id, scene.id)).body).toBe('Newer words from A.');
  });

  it('B, with its own edit, gets a conflict instead of a second file that wins as newest', async () => {
    const { drive, hidden, A, B, id, scene, path, copies } = await driveDevices();
    await A.store.writeScene(id, scene, 'Newer words from A.');
    await syncOnce(A.store, A.provider, id);
    await B.store.writeScene(id, scene, 'B edited the older words.');
    for (const f of copies()) hidden.add(f.id);

    await syncOnce(B.store, B.provider, id);
    hidden.clear();
    await syncOnce(B.store, B.provider, id);
    await syncOnce(A.store, A.provider, id);
    expect(copies()).toHaveLength(1);
    expect(drive.textOf(copies()[0]!.id)).toContain('Newer words from A.');
    expect((await A.store.readScene(id, scene.id)).body).toBe('Newer words from A.');
    const conflict = (await B.store.listConflicts(id)).find((c) => c.path === path);
    expect(conflict?.localText).toContain('B edited the older words.');
    expect(conflict?.remoteText).toContain('Newer words from A.');
  });
});

describe('a Drive duplicate with this device’s text', () => {
  it('keeps this device’s newer text in the trash when an older copy wins as newest, once', async () => {
    const drive = fakeDrive();
    const store = new ProjectStore(`drive-dup-${Date.now()}-${n++}`);
    await store.open();
    const m = await store.createProject('Duplicated', 'novel');
    const provider = new GDriveProvider(drive.auth(), drive.fetch, {
      sleep: async () => {},
      onDuplicate: async (report) => {
        for (const text of report.differingTexts) await store.keepTrashCopy(m.id, text, 'duplicate in Google Drive');
      },
    });
    await provider.connect();
    const scene = await store.createScene(m.id, null, 'One');
    await store.writeScene(m.id, scene, 'Older words on B.');
    await linkProject(store, provider, m.id);
    await store.writeScene(m.id, scene, 'Newer words on A.');
    await syncOnce(store, provider, m.id);

    // Another device (an older build, or one reloaded while its search lagged) adds a newer-dated copy with older text.
    const mine = [...drive.files.values()].find((f) => f.name === `${scene.id}.md`)!;
    drive.addFile({ name: mine.name, parents: [...mine.parents] }, drive.textOf(mine.id).replace('Newer words on A.', 'Older words on B.'));

    const trash = async () => (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    await syncOnce(store, provider, m.id);
    expect(await trash()).toHaveLength(1);
    expect((await trash())[0]!.text).toContain('Newer words on A.');
    expect((await trash())[0]!.text).toContain('title: One (duplicate in Google Drive)');

    await syncOnce(store, provider, m.id);
    expect(await trash()).toHaveLength(1);
  });
});

describe('over Google Drive when an answer is cut off on the way', () => {
  it('the pass ends offline, not failed', async () => {
    const drive = fakeDrive();
    let armed = false;
    const cut: typeof fetch = async (input, init) => {
      const response = await drive.fetch(input, init);
      if (!armed) return response;
      const body = new ReadableStream<Uint8Array>({ start: (c) => c.error(new TypeError('network error')) });
      return new Response(body, { status: response.status, headers: response.headers });
    };
    const store = new ProjectStore(`drive-cut-${Date.now()}-${n++}`);
    await store.open();
    const provider = new GDriveProvider(drive.auth(), cut, { sleep: async () => {} });
    await provider.connect();
    const m = await store.createProject('Cut', 'novel');
    const scene = await store.createScene(m.id, null, 'One');
    await linkProject(store, provider, m.id);
    await store.writeScene(m.id, scene, 'Typed while the line was bad.');
    armed = true;
    expect(await syncOnce(store, provider, m.id)).toMatchObject({ outcome: 'offline' });
    expect((await store.syncSnapshot(m.id)).files.find((f) => f.path === `manuscript/${scene.id}.md`)?.dirty).toBe(true);
  });
});

describe('a book with story bible entries over each storage', () => {
  /** Per storage: a factory of connected providers that all reach the same fake storage. */
  const storages: [string, () => () => Promise<StorageProvider>][] = [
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
          const p = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {} });
          await p.connect();
          return p;
        };
      },
    ],
    [
      'S3-compatible storage',
      () => {
        const s3 = createFakeS3();
        return async () => {
          const p = new S3Provider({
            connection: async () => ({ endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true }),
            keys: async () => FAKE_S3_KEYS,
            fetch: s3.fetch,
            sleep: async () => {},
          });
          await p.connect();
          return p;
        };
      },
    ],
  ];

  for (const [name, storage] of storages) {
    it(`over ${name}: the bible folder is made, listed, pulled and trashed`, async () => {
      const connect = storage();
      const make = async () => {
        const store = new ProjectStore(`bible-${Date.now()}-${n++}`);
        await store.open();
        return { store, provider: await connect() };
      };
      const A = await make();
      const B = await make();
      const m = await A.store.createProject('Bible Book', 'novel');
      const scene = await A.store.createScene(m.id, null, 'One');
      const mara = await A.store.createBibleEntry(m.id, 'character', 'Mara');
      await A.store.writeBibleEntry(m.id, { ...mara, aliases: ['Mar'] }, 'Keeps the lighthouse.');
      const quay = await A.store.createBibleEntry(m.id, 'place', 'The Quay');
      const ref = (await linkProject(A.store, A.provider, m.id)).ref;
      const listed = async () => (await A.provider.list(ref)).map((f) => f.path).sort();
      expect(await listed()).toEqual(
        [`bible/${mara.id}.md`, `bible/${quay.id}.md`, `manuscript/${scene.id}.md`, 'project.json'].sort(),
      );

      await openRemoteProject(B.store, B.provider, ref);
      expect(await B.store.readBibleEntry(m.id, mara.id)).toMatchObject({
        meta: { title: 'Mara', type: 'character', aliases: ['Mar'] },
        body: 'Keeps the lighthouse.',
      });
      await B.store.writeBibleEntry(m.id, (await B.store.readBibleEntry(m.id, quay.id)).meta, 'Wet stones.');
      await syncOnce(B.store, B.provider, m.id);
      await syncOnce(A.store, A.provider, m.id);
      expect((await A.store.readBibleEntry(m.id, quay.id)).body).toBe('Wet stones.');

      await A.store.trashBibleEntry(m.id, mara.id);
      await syncOnce(A.store, A.provider, m.id);
      expect(await listed()).toEqual([`bible/${quay.id}.md`, `manuscript/${scene.id}.md`, 'project.json', `trash/${mara.id}.md`].sort());
      await syncOnce(B.store, B.provider, m.id);
      expect((await B.store.bibleIndex(m.id)).map((e) => e.id)).toEqual([quay.id]);
      expect((await B.store.listFiles(m.id)).find((f) => f.path === `trash/${mara.id}.md`)!.text).toContain('Keeps the lighthouse.');
      expect(await syncOnce(B.store, B.provider, m.id)).toMatchObject({ pushed: 0, pulled: 0 });
      expect(await listed()).not.toContain(`bible/${mara.id}.md`);
      expect(sorted(await A.store.listFiles(m.id))).toEqual(sorted(await B.store.listFiles(m.id)));
    });
  }
});
