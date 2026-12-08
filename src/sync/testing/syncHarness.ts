// What the syncEngine test files share: two devices over one storage, providers that count calls and can
// fail on cue, and small readers of a store. The seeded random runs are in convergeRun.ts.
import { ProjectStore } from '../../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../../storage/memoryProvider';
import { type ProjectRef } from '../../storage/types';
import { sceneIds } from '../../project/binder';
import type { SceneMeta } from '../../project/types';
import type { StorageProvider } from '../../storage/types';
import { linkProject, openRemoteProject, syncOnce } from '../syncEngine';
import { isPicturePath } from '../../project/paths';
import { BOOK_MARKER, S3Provider } from '../../storage/s3/s3Provider';
import { bareEtag } from '../../storage/s3/s3Client';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3 } from '../../storage/testing/fakeS3';

/** Settles a conflict as the writer would, after being shown its current versions. */
export async function resolve(store: ProjectStore, projectId: string, path: string, choice: 'local' | 'remote' | 'both') {
  const c = (await store.listConflicts(projectId)).find((x) => x.path === path)!;
  return store.resolveConflict(projectId, path, choice, { localText: c.localText, remoteRev: c.remoteRev });
}

/**
 * A MemoryProvider that counts calls and can step in: `hook` runs before every call (1-based
 * `calls` already counts it), `onWrite` before the nth write, `onRead` after the first read of a path.
 */
export class TestProvider extends MemoryProvider {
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

export interface Device {
  store: ProjectStore;
  provider: TestProvider;
}

/** What the convergence run needs of a provider: the call count, the hooks and the failure hooks. */
export interface Hooked extends StorageProvider {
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
export type PictureHook = (op: 'readBytes' | 'writeBytes' | 'remove', path: string) => Promise<Error | void> | Error | void;

/** A book's picture files in the storage, as the convergence run reads them and changes them by hand. */
export interface RemotePictures {
  paths(): string[];
  bytes(path: string): Uint8Array | undefined;
  revision(path: string): string | undefined;
  /** Puts bytes at the path as someone outside the app would, under a new revision (also for the same bytes). */
  put(path: string, bytes: Uint8Array): void;
  delete(path: string): void;
}

/** A book's files in the storage, as the convergence run reads them and removes one by hand. */
export interface RemoteFiles extends Iterable<[string, { text: string; revision: string }]> {
  keys(): Iterable<string>;
  get(path: string): { text: string; revision: string } | undefined;
  delete(path: string): boolean;
}

/** A storage for the convergence run: per run, providers over one storage, its files, and a last check of what was sent. */
export interface ConvergeStorage {
  make(): { provider: () => Hooked; remote: (ref: ProjectRef) => RemoteFiles; pictures: (ref: ProjectRef) => RemotePictures; check: () => string | null };
}

/**
 * An S3Provider over the fake S3 with the convergence run's hooks (pre-flight F23). `failNext` fails
 * the next call before any request; `failAfterNext` lets the next PUT or DELETE reach the storage,
 * then loses its answer and the call rejects with the error given (as MemoryProvider does).
 */
export class TestS3Provider extends S3Provider implements Hooked {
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
export function s3Storage(conditionalDelete: boolean): ConvergeStorage {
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
/** The next number for a store's name: every store of a test file gets its own database. */
export const nextStoreNumber = (): number => n++;
export async function device(backing: MemoryBacking): Promise<Device> {
  const store = new ProjectStore(`sync-${Date.now()}-${n++}`);
  await store.open();
  return { store, provider: new TestProvider(backing) };
}

export const scenePath = (id: string) => `manuscript/${id}.md`;
export const biblePath = (id: string) => `bible/${id}.md`;

/** Device A with a linked book (a novel unless `kind` says otherwise) of `scenes` scenes; device B has opened it. */
export async function twoDevices(scenes = 2, kind: 'novel' | 'screenplay' = 'novel') {
  const backing: MemoryBacking = new Map();
  return { backing, ...(await twoDevicesOn(() => new TestProvider(backing), (ref) => backing.get(ref.id)!.files, scenes, kind)) };
}

/** As twoDevices, over any storage: `make` gives each device its provider, `remoteOf` the book's remote files. */
export async function twoDevicesOn<P extends StorageProvider, R>(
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

export const sorted = (files: { path: string; text: string }[]) => [...files].sort((a, b) => a.path.localeCompare(b.path));
export const body = async (d: { store: ProjectStore }, projectId: string, sceneId: string) => (await d.store.readScene(projectId, sceneId)).body;
export const row = (d: { store: ProjectStore }, projectId: string, path: string) => d.store.db.files.get([projectId, path]);
export const binderScenes = async (d: { store: ProjectStore }, projectId: string) => sceneIds((await d.store.loadManifest(projectId)).binder);
