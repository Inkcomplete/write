// A book kept in S3-compatible storage (step 6). The writer's own bucket, reached from the browser
// with the keys kept encrypted on this device (src/vault/storageKeys.ts); no server in between.
//
// Layout (plan D2, pre-flight F10): `<folder>/<slug>-<id6>/` per book, made by writing the marker
// object `.inkcomplete-book` (`{"title": …, "made": …}`) first; the book's files under it as the
// other storages keep them; the app's own files at `<folder>/.inkcomplete/settings.json` and
// `vault.json` (G3). The provider never writes outside `<folder>/`.
//
// What the sync engine relies on, and how it is kept here:
// - every PUT is conditional (`If-None-Match: *` to create, `If-Match` to replace; the client has
//   no other PUT). A storage that does not honour them is refused at Connect (F3, G1), so there is
//   no read-then-compare mode for writes. A 412 (or 409, or a replace of a missing file) is
//   ConflictError: the engine's "changed elsewhere";
// - the revision is the ETag, a hash of the content (F2): the same text may keep its revision.
//   The engine tells a lost answer by its text, never by a new revision;
// - a delete carries `If-Match`. Where the storage ignores it (`conditionalDelete: false`) the file
//   is read first and deleted only if its ETag still matches (F3 accepts this narrow window: the
//   engine deletes only a file whose trash copy is in step);
// - listing is complete (every page, a failed page fails it all) and filtered as the other
//   providers filter (F11): `project.json` and `<folder>/<name>` for the synced folders and book
//   file names only, and picture files in images/ and trash/ (step 7, F7). Keys this provider
//   wrote or saw this session that a listing leaves out are asked about with a HEAD before they
//   count as gone (F45: some self-hosted storages may list late; Amazon S3 is said to be strongly
//   consistent — unverified);
// - the marker: `list` sees it for free; `read`, `write` and `remove` trust it for 60 s after it was
//   seen, else ask with a HEAD; a missing file, or a replace refused, looks again at once (F22). A
//   book removed between a listing and a create can get a stray file without a marker, which no
//   listing shows: nothing of the writer's is lost, and the next pass finds the book gone;
// - a picture's bytes go up and come back as they are (never through a text encoding), with the
//   content type of their extension, under the same conditional PUT and ETag revision as text;
//   more than MAX_PICTURE_BYTES, a wrong type or a path of the other kind is refused before any
//   request;
// - one key, one object: there are no duplicates to report (no onDuplicate);
// - a ref remembers its bucket, endpoint and folder; a book linked to another bucket throws
//   OtherBucketError and makes no request (F7, G7);
// - no request is made while the keys are locked or not saved: AuthRequiredError (F6). Errors
//   carry no key material (the client's S3Error holds a sentence, the status and the code only).
import type { ProviderId } from '../../store/projectStore';
import { SYNCED_FOLDERS, syncedFileKind } from '../../project/paths';
import type { S3Connection, StorageKeys } from '../../vault/storageKeys';
import {
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  RemoteGoneError,
  checkAppFileName,
  checkPicturePath,
  checkPictureWrite,
  PictureTooLargeError,
  checkTextPath,
  type AppDataStore,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from '../types';
import { S3Error, UnreadableListingError, createS3Client, normaliseEndpoint, type S3Client } from './s3Client';

/** A book in S3 storage: where it is, besides its folder name (`id`) and title. */
export interface S3BookRef extends ProjectRef {
  bucket: string;
  endpoint: string;
  prefix: string;
}

export interface S3ProviderOptions {
  /** The connection on this device, or null when none is saved. Asked for on every call. */
  connection(): Promise<S3Connection | null>;
  /** The keys, or null when locked or not saved. Asked for on every request, never kept. */
  keys(): Promise<StorageKeys | null>;
  fetch?: typeof fetch;
  /** The folders listed, read and written (default SYNCED_FOLDERS). Tests give an earlier list to stand in for an older build. */
  folders?: readonly string[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

/** The object that makes a folder a book. */
export const BOOK_MARKER = '.inkcomplete-book';
/** The folder of the app's own files, beside the books. */
const APP_FOLDER = '.inkcomplete';
/** How long a marker seen is trusted without asking again. */
const MARKER_TTL_MS = 60_000;
const MAX_SUFFIX = 50;
/** Unreadable listings in a row for one book before it needs the writer's attention (ruling, progress.md). */
const UNREADABLE_LIMIT = 3;

/**
 * The book is linked to a bucket, address or folder other than the one connected on this device.
 * The sentence names what differs: the bucket; or, when the bucket's name is the same, the folder
 * or the storage's address too, so it never names only the bucket that is connected (review M9).
 */
export class OtherBucketError extends S3Error {
  constructor(
    readonly bucket: string,
    where: { prefix?: string; host?: string } = {},
  ) {
    super(0, 'OtherBucket');
    this.name = 'OtherBucketError';
    const place =
      where.host !== undefined
        ? `another storage (${where.host} / ${bucket})`
        : where.prefix !== undefined
          ? `another folder (${bucket} / ${where.prefix || 'the bucket’s top level'})`
          : `another bucket (${bucket})`;
    this.message = `This book is kept in ${place}. To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.`;
  }
}

/** Lower-case ASCII letters and digits of the title, other runs a hyphen, at most 40 characters; `book` when nothing is left. */
export function slugOf(title: string): string {
  const ascii = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return slug || 'book';
}

function randomId6(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

function titleOf(markerText: string, fallback: string): string {
  try {
    const title = (JSON.parse(markerText) as { title?: unknown }).title;
    return typeof title === 'string' && title ? title : fallback;
  } catch {
    return fallback;
  }
}

interface Session {
  conn: S3Connection;
  client: S3Client;
  /** `<folder>/`, or '' for the bucket's root. */
  base: string;
}

export class S3Provider implements StorageProvider {
  readonly id: ProviderId = 's3';
  private ready = false;
  private current: { key: string; session: Session } | null = null;
  /** Book id → when its marker was last seen. */
  private readonly markers = new Map<string, number>();
  /** Book id → paths this provider wrote or saw this session. */
  private readonly known = new Map<string, Set<string>>();
  /** Book id → unreadable listings in a row. */
  private readonly unreadable = new Map<string, number>();
  private readonly folders: readonly string[];
  private readonly now: () => number;

  readonly appData: AppDataStore = {
    readAppFile: (name) => this.readAppFile(name),
    writeAppFile: (name, text, ifRevision) => this.writeAppFile(name, text, ifRevision),
  };

  constructor(private readonly options: S3ProviderOptions) {
    this.folders = options.folders ?? SYNCED_FOLDERS;
    this.now = options.now ?? Date.now;
  }

  /** Opens nothing: there is no sign-in. AuthRequiredError when no storage is connected here or the keys are locked. */
  async connect(): Promise<void> {
    await this.refresh();
    if (!this.ready) throw new AuthRequiredError('The storage keys are locked or not saved on this device.');
  }

  /** Looks again at whether a connection is saved and the keys are unlocked (call it when the keys change). */
  async refresh(): Promise<void> {
    const [conn, keys] = [await this.options.connection(), await this.options.keys()];
    this.ready = !!conn && !!keys;
  }

  isConnected(): boolean {
    return this.ready;
  }

  /** Whether a request now can be signed: a connection is saved and the keys are unlocked. */
  hasToken(): boolean {
    return this.ready;
  }

  // ---------- books ----------

  async listProjects(): Promise<S3BookRef[]> {
    return this.run(async ({ conn, client, base }) => {
      const { folders } = await client.list(base, '/');
      const refs: S3BookRef[] = [];
      for (const folder of folders) {
        const id = folder.slice(base.length, -1);
        if (!this.validId(id)) continue;
        const marker = await client.get(`${folder}${BOOK_MARKER}`);
        if (!marker) continue; // not a book (or one whose marker was deleted)
        this.markers.set(id, this.now());
        refs.push(this.refOf(conn, id, titleOf(marker.text, id)));
      }
      return refs;
    });
  }

  /**
   * Makes `<folder>/<slug>-<id6>/` by writing its marker (a create: never over an existing one).
   * With `hint.bookId`, id6 is its first six characters, and a folder already there is taken when
   * it holds no `project.json` or this book's (a retry after a lost answer); otherwise `-2`, `-3`…
   */
  async createProject(title: string, hint?: { bookId?: string }): Promise<S3BookRef> {
    return this.run(async ({ conn, client, base }) => {
      const fromBook = (hint?.bookId ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
      const stem = `${slugOf(title)}-${fromBook || randomId6()}`;
      const marker = JSON.stringify({ title, made: new Date(this.now()).toISOString() });
      for (let n = 1; n <= MAX_SUFFIX; n++) {
        const id = n === 1 ? stem : `${stem}-${n}`;
        try {
          await client.put(`${base}${id}/${BOOK_MARKER}`, marker, { ifNoneMatch: true });
        } catch (e) {
          if (!(e instanceof ConflictError)) throw e;
          if (fromBook && (await this.holdsBook(client, `${base}${id}/`, hint!.bookId!))) {
            this.markers.set(id, this.now());
            return this.refOf(conn, id, title);
          }
          continue;
        }
        this.markers.set(id, this.now());
        return this.refOf(conn, id, title);
      }
      throw new ConflictError('Too many books with this name.');
    });
  }

  /** Whether the folder has no project.json yet, or this book's. */
  private async holdsBook(client: S3Client, book: string, bookId: string): Promise<boolean> {
    const got = await client.get(`${book}project.json`);
    if (!got) return true;
    try {
      return (JSON.parse(got.text) as { id?: unknown }).id === bookId;
    } catch {
      return false;
    }
  }

  // ---------- files ----------

  async list(project: ProjectRef): Promise<RemoteFile[]> {
    return this.run(async (s) => {
      const book = this.bookKey(s, project);
      const { objects } = await this.listBook(s, project.id, book);
      let marked = false;
      const files: RemoteFile[] = [];
      const listed = new Set<string>();
      for (const o of objects) {
        const path = o.key.slice(book.length);
        if (path === BOOK_MARKER) marked = true;
        else if (this.isBookPath(path)) {
          files.push({ path, revision: o.etag, modified: o.modified || new Date(0).toISOString() });
          listed.add(path);
        }
      }
      if (!marked) this.gone(project);
      this.markers.set(project.id, this.now());
      const known = this.knownOf(project.id);
      for (const path of [...known]) {
        if (listed.has(path)) continue;
        // Written or seen here and missing from the listing: a storage that lists late, or gone.
        const found = await s.client.head(`${book}${path}`);
        if (found) files.push({ path, revision: found.etag, modified: found.modified || new Date(0).toISOString() });
        else known.delete(path);
      }
      for (const path of listed) known.add(path);
      return files;
    });
  }

  async read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }> {
    this.checkPath(path, 'text');
    return this.run(async (s) => {
      const book = this.bookKey(s, project);
      await this.checkMarker(s, project);
      const got = await s.client.get(`${book}${path}`);
      if (!got) {
        await this.checkMarker(s, project, true);
        throw new FileMissingError(`No such file: ${path}`);
      }
      this.knownOf(project.id).add(path);
      return { text: got.text, revision: got.etag };
    });
  }

  async write(project: ProjectRef, path: string, text: string, ifRevision: string | null): Promise<{ revision: string }> {
    this.checkPath(path, 'text');
    return this.putFile(project, path, ifRevision, (client, key, cond) => client.put(key, text, cond));
  }

  async readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }> {
    this.checkPath(path, 'picture');
    return this.run(async (s) => {
      const book = this.bookKey(s, project);
      await this.checkMarker(s, project);
      const got = await s.client.getBytes(`${book}${path}`).catch((e: unknown) => {
        throw e instanceof PictureTooLargeError ? new PictureTooLargeError(path, e.size) : e;
      });
      if (!got) {
        await this.checkMarker(s, project, true);
        throw new FileMissingError(`No such file: ${path}`);
      }
      this.knownOf(project.id).add(path);
      return { bytes: got.bytes, revision: got.etag };
    });
  }

  async writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, contentType: string, ifRevision: string | null): Promise<{ revision: string }> {
    checkPictureWrite(path, bytes, contentType);
    this.checkPath(path, 'picture');
    const copy = bytes.slice(); // what is signed is what is sent, whatever the caller does with its buffer meanwhile
    return this.putFile(project, path, ifRevision, (client, key, cond) => client.putBytes(key, copy, contentType, cond));
  }

  /** A conditional PUT of a book file: a create when `ifRevision` is null, else a replace of that ETag. */
  private async putFile(
    project: ProjectRef,
    path: string,
    ifRevision: string | null,
    put: (client: S3Client, key: string, cond: { ifNoneMatch: true } | { ifMatch: string }) => Promise<{ etag: string }>,
  ): Promise<{ revision: string }> {
    return this.run(async (s) => {
      const book = this.bookKey(s, project);
      await this.checkMarker(s, project);
      // Known before the answer: if the answer is lost, the file may be there.
      this.knownOf(project.id).add(path);
      try {
        const { etag } = await put(s.client, `${book}${path}`, ifRevision === null ? { ifNoneMatch: true } : { ifMatch: ifRevision });
        return { revision: etag };
      } catch (e) {
        // A replace refused: the file may be gone because the whole book is.
        if (e instanceof ConflictError && ifRevision !== null) await this.checkMarker(s, project, true);
        throw e;
      }
    });
  }

  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    this.checkPath(path);
    return this.run(async (s) => {
      const key = `${this.bookKey(s, project)}${path}`;
      await this.checkMarker(s, project);
      if (!s.conn.conditionalDelete) {
        // The storage ignores If-Match on DELETE: compare first (pre-flight F3).
        const found = await s.client.head(key);
        if (!found) {
          this.knownOf(project.id).delete(path);
          return;
        }
        if (found.etag !== ifRevision) throw new ConflictError(`The file changed: ${path}`);
      }
      await s.client.del(key, ifRevision);
      this.knownOf(project.id).delete(path);
    });
  }

  /**
   * A one-off unreadable listing is waited out (OfflineError: the pass tries again); the third in a
   * row for this book is an S3Error, so the book shows that it needs attention. A listing that
   * can be read starts the count afresh; no answer at all leaves it as it is.
   */
  private async listBook(s: Session, id: string, book: string) {
    try {
      const listing = await s.client.list(book);
      this.unreadable.delete(id);
      return listing;
    } catch (e) {
      if (!(e instanceof UnreadableListingError)) throw e;
      const count = (this.unreadable.get(id) ?? 0) + 1;
      this.unreadable.set(id, count);
      if (count >= UNREADABLE_LIMIT) throw new S3Error(0, 'UnreadableListing');
      throw e;
    }
  }

  // ---------- app files ----------

  private async readAppFile(name: string): Promise<{ text: string; revision: string } | null> {
    checkAppFileName(name);
    return this.run(async ({ client, base }) => {
      const got = await client.get(`${base}${APP_FOLDER}/${name}`);
      return got ? { text: got.text, revision: got.etag } : null;
    });
  }

  private async writeAppFile(name: string, text: string, ifRevision: string | null): Promise<{ revision: string }> {
    checkAppFileName(name);
    return this.run(async ({ client, base }) => {
      const { etag } = await client.put(`${base}${APP_FOLDER}/${name}`, text, ifRevision === null ? { ifNoneMatch: true } : { ifMatch: ifRevision });
      return { revision: etag };
    });
  }

  // ---------- helpers ----------

  /** Runs `op` with the connection of this device; keeps `ready` in step with what happened. */
  private async run<T>(op: (s: Session) => Promise<T>): Promise<T> {
    try {
      const result = await op(await this.session());
      this.ready = true;
      return result;
    } catch (e) {
      if (e instanceof AuthRequiredError) this.ready = false;
      throw e;
    }
  }

  private async session(): Promise<Session> {
    const conn = await this.options.connection();
    if (!conn) throw new AuthRequiredError('No S3-compatible storage is connected on this device.');
    const key = JSON.stringify([conn.endpoint, conn.region, conn.bucket, conn.prefix, conn.pathStyle]);
    if (this.current?.key !== key) {
      const client = createS3Client({
        config: { endpoint: conn.endpoint, region: conn.region, bucket: conn.bucket, prefix: conn.prefix, pathStyle: conn.pathStyle },
        keys: () => this.options.keys(),
        fetch: this.options.fetch,
        sleep: this.options.sleep,
        timeoutMs: this.options.timeoutMs,
      });
      this.current = { key, session: { conn, client, base: conn.prefix ? `${conn.prefix}/` : '' } };
      this.markers.clear();
      this.known.clear();
      this.unreadable.clear();
    }
    this.current.session.conn = conn; // conditionalDelete may have been found again
    return this.current.session;
  }

  private refOf(conn: S3Connection, id: string, title: string): S3BookRef {
    return { id, title, bucket: conn.bucket, endpoint: conn.endpoint, prefix: conn.prefix };
  }

  private validId(id: string): boolean {
    return id !== '' && !id.startsWith('.') && !id.includes('/');
  }

  /** `<folder>/<id>/` of a book in the connected bucket; OtherBucketError for a book kept elsewhere. */
  private bookKey(s: Session, project: ProjectRef): string {
    const ref = project as Partial<S3BookRef>;
    // Addresses are compared in their one normal form, so `https://S3.Example.com/` is `https://s3.example.com` (review M4a-5).
    const same = (field: 'bucket' | 'endpoint' | 'prefix', a: string, b: string) => (field === 'endpoint' ? sameEndpoint(a, b) : a === b);
    const differs = (field: 'bucket' | 'endpoint' | 'prefix') => ref[field] !== undefined && !same(field, ref[field], s.conn[field]);
    if (differs('bucket')) throw new OtherBucketError(ref.bucket!);
    if (differs('endpoint')) throw new OtherBucketError(s.conn.bucket, { host: hostOf(ref.endpoint!) });
    if (differs('prefix')) throw new OtherBucketError(s.conn.bucket, { prefix: ref.prefix! });
    if (!this.validId(project.id)) this.gone(project);
    return `${s.base}${project.id}/`;
  }

  /** Throws RemoteGoneError unless the marker was seen in the last minute or is there now. */
  private async checkMarker(s: Session, project: ProjectRef, fresh = false): Promise<void> {
    const seen = this.markers.get(project.id);
    if (!fresh && seen !== undefined && this.now() - seen < MARKER_TTL_MS) return;
    if (!(await s.client.head(`${this.bookKey(s, project)}${BOOK_MARKER}`))) this.gone(project);
    this.markers.set(project.id, this.now());
  }

  private gone(project: ProjectRef): never {
    this.markers.delete(project.id);
    this.known.delete(project.id);
    throw new RemoteGoneError(`The book folder for ${project.title} is no longer in the storage.`);
  }

  private knownOf(id: string): Set<string> {
    let paths = this.known.get(id);
    if (!paths) this.known.set(id, (paths = new Set()));
    return paths;
  }

  /** `project.json`, `<folder>/<name>` with a synced folder and a book file name, or a picture file (when this provider's folders hold images/). */
  private isBookPath(path: string): boolean {
    return syncedFileKind(path, this.folders) !== null;
  }

  /** Refuses, before any request, a path that is not a book file, or not of `kind`. */
  private checkPath(path: string, kind?: 'text' | 'picture'): void {
    if (kind === 'text') checkTextPath(path);
    if (kind === 'picture') checkPicturePath(path);
    const found = syncedFileKind(path, this.folders);
    if (found === null || (kind && found !== kind)) throw new Error(`Invalid path: ${JSON.stringify(path)}`);
  }
}

function normalOrAsIs(endpoint: string): string {
  try {
    return normaliseEndpoint(endpoint);
  } catch {
    return endpoint; // not an address the client would use: compared as written
  }
}

/** The host (and port) of an address, as the writer would recognise it. */
function hostOf(endpoint: string): string {
  try {
    return new URL(normalOrAsIs(endpoint)).host;
  } catch {
    return endpoint;
  }
}

function sameEndpoint(a: string, b: string): boolean {
  return normalOrAsIs(a) === normalOrAsIs(b);
}
