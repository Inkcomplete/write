// Google Drive storage over the Drive REST v3 API, through fetch. Scope drive.file only: the
// app sees the files it created itself. Layout: My Drive / "Inkcomplete" / <book folder> /
// project.json, manuscript|bible|trash|notes/<id>.md and the picture files (step 7) in images/ and
// trash/, each `<id>.jpg` or `<id>.png`. A book folder is identified by its Drive id
// (ProjectRef.id), never by its name, so two books with the same title never share a folder.
//
// A picture is at most 4,000,000 bytes, so it goes up in the same multipart (create) or simple
// media (update) upload as a text, never the resumable form (preflight F5), with the same checks,
// client-chosen ids and lost-answer handling. Its bytes are never decoded as text.
//
// App files (settings.json, vault.json) live in the hidden app-data folder (`appDataFolder`,
// scope drive.appdata), a space of its own: books and the "Inkcomplete" folder never see them.
//
// The API details here were written from memory of Drive v3 (the reference could not be
// reached); every one is listed in the Task 9 and step 3 Task 4 reports for a human to check.
import type { GoogleAuth } from './googleAuth';
import { SYNCED_FOLDERS, bookExt, syncedFileKind } from '../project/paths';
import type { ProviderId } from '../store/projectStore';
import {
  AppDataUnavailableError,
  AuthRequiredError,
  byteTimeoutMs,
  checkAppFileName,
  checkPicturePath,
  checkPictureWrite,
  checkTextPath,
  ConflictError,
  FileMissingError,
  MAX_PICTURE_BYTES,
  OfflineError,
  PictureTooLargeError,
  RemoteGoneError,
  type AppDataStore,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from './types';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const ROOT_NAME = 'Inkcomplete';
/** Alias of the hidden app-data folder, in `parents` and in `q`. */
const APP_DATA = 'appDataFolder';
const BOOK_PROPERTY = 'inkcompleteBook';
const META_FIELDS = 'id,name,mimeType,parents,headRevisionId,modifiedTime,trashed,size,md5Checksum';
const LIST_FIELDS = `nextPageToken,files(${META_FIELDS})`;
const MAX_RETRIES = 4;
const RETRY_AFTER_CAP_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 30_000;
/** A verified book or sub-folder id is trusted this long without asking Drive again. */
const VERIFIED_TTL_MS = 30_000;
/** Client-chosen ids are fetched this many at a time, and not kept longer than ID_POOL_MAX_AGE_MS. */
const ID_BATCH = 100;
const ID_POOL_MAX_AGE_MS = 10 * 60_000;
const RATE_LIMIT_REASONS = ['userRateLimitExceeded', 'rateLimitExceeded'];
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** The part of GoogleAuth the provider uses (a GoogleAuth fits). */
export type DriveAuth = Pick<GoogleAuth, 'getToken' | 'invalidate'> & {
  hasToken?(): boolean;
  signOut?(): void;
  subscribe?(listener: () => void): () => void;
};

/** Two Drive files share one path; `keptId` (the most recently modified) is the one used. */
export interface DuplicateReport {
  project: ProjectRef;
  path: string;
  keptId: string;
  ignoredIds: string[];
  /** Texts of ignored copies that differ from the kept one (empty when every copy is identical). */
  differingTexts: string[];
}

export interface GDriveOptions {
  /**
   * Called once per distinct set of duplicates (see DuplicateReport). When it answers `false`
   * for a report with differing texts (the texts could not be kept yet), it is called again the
   * next time the duplicates are seen.
   */
  onDuplicate?: (report: DuplicateReport) => void | boolean | Promise<void | boolean>;
  /**
   * Something worth knowing about but not an error. `generateIds-unavailable`: Drive's id
   * generator (or creating with a chosen id) did not work, so creates fall back to name lookups.
   * Called once per provider.
   */
  onDiagnostic?: (code: 'generateIds-unavailable') => void;
  /** Backoff wait; tests replace it. */
  sleep?: (ms: number) => Promise<void>;
  /** Clock for the verified-folder cache; tests replace it. */
  now?: () => number;
  /**
   * Per-request timeout (default 30 s); a request that takes longer is OfflineError. A request
   * carrying a picture's bytes gets this plus 1 s per 20 kB (byteTimeoutMs).
   */
  timeoutMs?: number;
  /** The folders listed, read and written (default SYNCED_FOLDERS). Tests give an earlier list to stand in for an older build. */
  folders?: readonly string[];
}

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  headRevisionId?: string;
  modifiedTime: string;
  trashed?: boolean;
  size?: string;
  md5Checksum?: string;
}

/** A 429, a 5xx or a rate-limit 403: worth trying the whole operation again after a wait. */
class RetryableError extends Error {
  constructor(
    reason: string,
    /** From Retry-After, when Drive sent one. */
    readonly delayMs?: number,
  ) {
    super(reason);
  }
}

/** Something looked absent while trusting a cached folder id: verify afresh and run again. */
class StaleCacheError extends Error {}

/** Any other refusal. The message holds the status and Google's reason code, never the body. */
export class DriveError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`Google Drive refused the request (${status}${reason ? ` ${reason}` : ''}).`);
  }
}

/**
 * The revision is `headRevisionId`. Some responses (a zero-byte or just-created file) may not
 * carry one; then it is derived from modifiedTime, size and md5Checksum, which all change when
 * the content does, so it is never empty and still changes on every write.
 */
function revisionOf(file: DriveFile): string {
  if (file.headRevisionId) return file.headRevisionId;
  return `~${file.modifiedTime}/${file.size ?? ''}/${file.md5Checksum ?? ''}`;
}

/** A string literal for the `q` parameter: backslashes and single quotes are escaped. */
function quote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function inParents(ids: string[]): string {
  return `(${ids.map((id) => `${quote(id)} in parents`).join(' or ')})`;
}

function query(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

function fileUrl(base: string, id: string, params: Record<string, string>): string {
  return `${base}/${encodeURIComponent(id)}?${query(params)}`;
}


function isContentFile(file: DriveFile): boolean {
  return !file.mimeType.startsWith('application/vnd.google-apps.');
}

/**
 * The book format only: `project.json`, `<folder>/<name>` with one of `folders` and a book file
 * name (.md or .fountain), or a picture file when `folders` holds images/ (syncedFileKind).
 * `kind` narrows it: text methods refuse a picture path and byte methods anything else (F7).
 */
export function parsePath(
  path: string,
  folders: readonly string[] = SYNCED_FOLDERS,
  kind?: 'text' | 'picture',
): { dir: string | null; name: string } {
  if (kind === 'text') checkTextPath(path);
  if (kind === 'picture') checkPicturePath(path);
  const found = syncedFileKind(path, folders);
  if (found === null || (kind !== undefined && found !== kind)) throw new Error(`Invalid path: ${JSON.stringify(path)}`);
  const slash = path.indexOf('/');
  return slash < 0 ? { dir: null, name: path } : { dir: path.slice(0, slash), name: path.slice(slash + 1) };
}

/** A screenplay scene (.fountain) is plain text to Drive; a novel scene stays Markdown. */
function mediaType(name: string): string {
  return name.endsWith('.json')
    ? 'application/json; charset=UTF-8'
    : bookExt(name) === 'fountain'
      ? 'text/plain; charset=UTF-8'
      : 'text/markdown; charset=UTF-8';
}

/** What an upload sends: the bytes and their media type; `timeoutMs` for a picture's (byteTimeoutMs). */
interface Content {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
  timeoutMs?: number;
}

const encoder = new TextEncoder();

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether `needle` occurs in `haystack`. */
function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i <= haystack.byteLength - needle.byteLength; i++) {
    for (let j = 0; j < needle.byteLength; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** The title without characters that trouble other systems when the folder is synced to disk. */
export function safeFolderName(title: string): string {
  let name = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  // Cut on code points (never half an emoji), then trim again: the cut may end on a dot or space.
  name = [...name].slice(0, 100).join('').replace(/[.\s]+$/, '');
  if (name === '') name = 'Untitled';
  return RESERVED_NAMES.test(name) ? `${name}_` : name;
}

/** Most recently modified first; ties broken by id so every device picks the same one. */
function newestFirst(a: DriveFile, b: DriveFile): number {
  if (a.modifiedTime !== b.modifiedTime) return a.modifiedTime < b.modifiedTime ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retry-After in whole seconds (the form Google sends), capped; undefined when absent. */
function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get('Retry-After')?.trim() ?? '';
  return /^\d+$/.test(raw) ? Math.min(Number(raw) * 1000, RETRY_AFTER_CAP_MS) : undefined;
}

/** What the last `list` (or lookup) saw for a book: per-pass cache, verified before use. */
interface BookCache {
  /** Sub-folder name → ids of every folder with that name (usually one). */
  folders: Map<string, string[]>;
  /** Path → file id. */
  files: Map<string, string>;
}

/**
 * Ids this provider created or saw for a book, kept for the session (unlike BookCache, which each
 * `list` replaces). Drive's search can lag behind its writes; a remembered id is confirmed with a
 * files.get before anything counts as absent, so a lagging search never makes a second copy.
 */
interface BookMemory {
  /** Sub-folder name → id. */
  folders: Map<string, string>;
  /** Path → file id. */
  files: Map<string, string>;
}

/** One run of an operation. `trusted`: it relied on a cached folder verification. */
interface Op {
  trusted: boolean;
}

/** A create that may have reached Drive without this provider hearing back. */
interface PendingCreate {
  id: string;
  /** Every content (a text's UTF-8 bytes, or a picture's) sent with this id. */
  contents: Uint8Array[];
}

interface SendInit {
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer>;
  /** Instead of the provider's timeout (a request carrying or fetching a picture's bytes). */
  timeoutMs?: number;
}

export class GDriveProvider implements StorageProvider {
  readonly id: ProviderId = 'gdrive';
  private connected = false;
  private rootId: string | null = null;
  private readonly books = new Map<string, BookCache>();
  private readonly memories = new Map<string, BookMemory>();
  /** Folder id → when Drive last confirmed it exists and is not trashed. */
  private readonly verified = new Map<string, number>();
  private readonly reported = new Set<string>();
  private idPool: { ids: string[]; fetchedAt: number } = { ids: [], fetchedAt: 0 };
  private idsUnavailable = false;
  /** `<book id>\n<path>` → a create whose outcome is unknown. */
  private readonly pendingCreates = new Map<string, PendingCreate>();
  /** Safe folder name → the id of a createProject whose outcome is unknown. */
  private readonly pendingProjects = new Map<string, string>();
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly folders: readonly string[];
  /** App file name → Drive id, as last found or written (confirmed with files.get before use). */
  private readonly appFileIds = new Map<string, string>();

  readonly appData: AppDataStore = {
    readAppFile: (name) => this.readAppFile(name),
    writeAppFile: (name, text, ifRevision) => this.writeAppFile(name, text, ifRevision),
  };

  constructor(
    private readonly auth: DriveAuth,
    fetchImpl?: typeof fetch,
    private readonly options: GDriveOptions = {},
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.folders = options.folders ?? SYNCED_FOLDERS;
  }

  /** The only place that may show Google's sign-in (it needs the writer's click). */
  async connect(): Promise<void> {
    await this.auth.getToken(true);
    this.connected = true;
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** Whether a token is held, so a request now cannot open Google's sign-in window. */
  hasToken(): boolean {
    return this.auth.hasToken?.() ?? false;
  }

  /** "Sign out in this tab" (see StorageProvider.signOutHere). */
  signOutHere(): void {
    this.auth.signOut?.();
    this.connected = false;
  }

  watchSignIn(listener: () => void): () => void {
    return this.auth.subscribe?.(listener) ?? (() => undefined);
  }

  async listProjects(): Promise<ProjectRef[]> {
    return this.retrying(null, async () => {
      const roots = await this.findRoots();
      if (roots.length === 0) return [];
      const folders = await this.search(
        `${inParents(roots)} and mimeType = ${quote(FOLDER_MIME)} and ` +
          `appProperties has { key=${quote(BOOK_PROPERTY)} and value='1' } and trashed = false`,
      );
      return folders.map((f) => ({ id: f.id, title: f.name }));
    });
  }

  /**
   * The folder is created with a client-chosen id. If the response is lost, a retry (within this
   * call, or a later call with the same title before any other succeeds) sends the same id, and
   * Drive's 409 means the folder was made: it is returned instead of making a second one.
   */
  async createProject(title: string): Promise<ProjectRef> {
    const name = safeFolderName(title);
    return this.retrying(null, async () => {
      const root = await this.ensureRoot();
      let folder: DriveFile | null = null;
      for (let attempt = 0; !folder; attempt++) {
        if (attempt > 1) throw new RetryableError('folder id unusable');
        const id = this.pendingProjects.get(name) ?? (await this.newId());
        if (id) this.pendingProjects.set(name, id);
        const response = await this.createFolderRequest(name, root, { [BOOK_PROPERTY]: '1' }, id);
        if (response.ok) {
          folder = (await jsonOf<DriveFile>(response));
        } else if (response.status === 409 && id) {
          const made = await this.metadata(id);
          if (
            made &&
            !made.trashed &&
            made.mimeType === FOLDER_MIME &&
            made.parents?.includes(root)
          ) {
            folder = made;
          } else {
            this.pendingProjects.delete(name); // not ours to reuse: try again with a new id
          }
        } else if (response.status === 404) {
          this.rootId = null; // "Inkcomplete" went away since it was looked up
          throw new RetryableError('root folder gone');
        } else {
          await this.refusedClientId(response, id);
          this.pendingProjects.delete(name);
        }
      }
      this.pendingProjects.delete(name);
      this.books.set(folder.id, { folders: new Map(), files: new Map() });
      this.verified.set(folder.id, this.now());
      return { id: folder.id, title: folder.name };
    });
  }

  /** Always verifies the book folder afresh: a list showing nothing must mean nothing is there. */
  async list(project: ProjectRef): Promise<RemoteFile[]> {
    return this.retrying(project.id, async (op) => {
      await this.checkBook(project, op, true);
      const cache: BookCache = { folders: new Map(), files: new Map() };
      const found = new Map<string, DriveFile[]>();
      const add = (path: string, file: DriveFile) =>
        found.set(path, [...(found.get(path) ?? []), file]);

      const subFolders = new Map<string, string>(); // folder id → name
      for (const child of await this.search(
        `${quote(project.id)} in parents and trashed = false`,
      )) {
        if (child.mimeType === FOLDER_MIME) {
          if (this.folders.includes(child.name)) {
            subFolders.set(child.id, child.name);
            cache.folders.set(child.name, [...(cache.folders.get(child.name) ?? []), child.id]);
          }
        } else if (child.name === 'project.json' && isContentFile(child)) {
          add(child.name, child);
        }
      }
      const memory = this.memory(project.id);
      for (const [dir, id] of memory.folders) {
        if ((cache.folders.get(dir) ?? []).includes(id)) continue;
        if (await this.liveFolder(project, dir, id)) {
          subFolders.set(id, dir);
          cache.folders.set(dir, [...(cache.folders.get(dir) ?? []), id]);
        }
      }
      if (subFolders.size > 0) {
        const children = await this.search(
          `${inParents([...subFolders.keys()])} and trashed = false`,
        );
        for (const child of children) {
          if (child.mimeType === FOLDER_MIME || !isContentFile(child)) continue;
          const dir = (child.parents ?? [])
            .map((p) => subFolders.get(p))
            .find((n) => n !== undefined);
          if (dir && syncedFileKind(`${dir}/${child.name}`, this.folders) !== null) add(`${dir}/${child.name}`, child);
        }
      }

      // Files this provider made or saw that the search missed: confirm each by id.
      for (const [path, id] of memory.files) {
        if (found.get(path)?.some((f) => f.id === id)) continue;
        const { dir, name } = parsePath(path, this.folders);
        const file = await this.metadata(id);
        const parentOk = (p: string) => (dir === null ? p === project.id : subFolders.get(p) === dir);
        if (file && !file.trashed && file.name === name && isContentFile(file) && file.parents?.some(parentOk)) {
          add(path, file);
        } else {
          memory.files.delete(path);
        }
      }

      const files: RemoteFile[] = [];
      for (const [path, candidates] of found) {
        const file = await this.pick(project, path, candidates);
        cache.files.set(path, file.id);
        memory.files.set(path, file.id);
        files.push({ path, revision: revisionOf(file), modified: file.modifiedTime });
      }
      for (const [dir, ids] of cache.folders) {
        ids.sort();
        for (const id of ids) this.verified.set(id, this.now());
        if (!memory.folders.has(dir)) memory.folders.set(dir, ids[0]!);
      }
      this.books.set(project.id, cache);
      return files;
    });
  }

  /**
   * The metadata is read before the content, so the text returned is never older than the
   * revision returned (at worst newer, which only makes a later conditional write fail safely).
   */
  async read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }> {
    const { revision, bytes } = await this.readFile(project, path, 'text');
    return { text: decodeText(bytes), revision };
  }

  /** A picture's bytes as stored, never decoded; the download gets the byte timeout for its size. */
  async readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }> {
    return this.readFile(project, path, 'picture');
  }

  private async readFile(
    project: ProjectRef,
    path: string,
    kind: 'text' | 'picture',
  ): Promise<{ bytes: Uint8Array; revision: string }> {
    const { dir, name } = parsePath(path, this.folders, kind);
    return this.retrying(project.id, async (op) => {
      await this.checkBook(project, op);
      const file = await this.locate(project, path, dir, name, op, false);
      if (!file) throw new FileMissingError(`No such file: ${path}`);
      // A picture larger than any the app writes (put there by hand) is refused by its size, unread.
      if (kind === 'picture' && Number(file.size) > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, Number(file.size));
      const bytes = await this.download(file, false, kind === 'picture');
      if (bytes === null) {
        this.stale(op);
        throw new FileMissingError(`No such file: ${path}`);
      }
      if (kind === 'picture' && bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, bytes.byteLength);
      return { bytes, revision: revisionOf(file) };
    });
  }

  /**
   * Drive has no conditional upload, so this is check-then-write: the file's current revision is
   * read from Drive immediately before the upload (never taken from the last `list`), and the
   * revision returned is the one Drive reports for the new content. The window left open is the
   * time between that read and the upload being applied: a change saved by another device in
   * that instant is replaced as the file's current content. Drive normally keeps earlier
   * versions of such files for 30 days or 100 versions, whichever comes first, so it can often
   * be recovered there, but that is not a guarantee. A retried operation re-runs the whole
   * check, so an update that went through but whose response was lost comes back as
   * ConflictError, and the engine then compares texts.
   *
   * A create first looks the name up in the folder (which catches files made by other devices)
   * and then creates with a client-chosen id, remembered until the outcome is known. If the
   * response is lost, the next create of the same path sends the same id: Drive's 409 (or the
   * lookup finding that id) means the file was made, and it is adopted if it still holds a text
   * this provider sent; anything else there is a ConflictError. Without client ids (see
   * onDiagnostic) only the name lookup protects against a repeat, and Drive's search can lag a
   * moment behind a create; if two files with one name ever exist, `list` uses the most recent
   * and reports the other (see DuplicateReport), so no text is lost.
   */
  async write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    const { dir, name } = parsePath(path, this.folders, 'text');
    return this.put(project, path, dir, name, { bytes: encoder.encode(text), type: mediaType(name) }, ifRevision);
  }

  /** As `write`, for a picture's bytes (`contentType` is the path's), with the byte timeout. */
  async writeBytes(
    project: ProjectRef,
    path: string,
    bytes: Uint8Array,
    contentType: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    checkPictureWrite(path, bytes, contentType);
    const { dir, name } = parsePath(path, this.folders, 'picture');
    // A copy: what is sent is what was asked for, whatever the caller does with its buffer meanwhile.
    const content = { bytes: bytes.slice(), type: contentType, timeoutMs: byteTimeoutMs(bytes.byteLength, this.timeoutMs) };
    return this.put(project, path, dir, name, content, ifRevision);
  }

  private async put(
    project: ProjectRef,
    path: string,
    dir: string | null,
    name: string,
    content: Content,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    const key = `${project.id}\n${path}`;
    return this.retrying(project.id, async (op) => {
      await this.checkBook(project, op);
      const current = await this.locate(project, path, dir, name, op, ifRevision === null);
      let written: DriveFile;
      if (ifRevision !== null) {
        if (!current || revisionOf(current) !== ifRevision) {
          throw new ConflictError(`Revision mismatch for ${path}`);
        }
        const updated = await this.update(current.id, content);
        // Deleted since the check: the revision no longer matches.
        if (!updated) throw new ConflictError(`Revision mismatch for ${path}`);
        written = updated;
      } else if (current) {
        const pending = this.pendingCreates.get(key);
        if (!pending || current.id !== pending.id) {
          throw new ConflictError(`Revision mismatch for ${path}`);
        }
        written = await this.adopt(key, path, current, content, pending);
      } else {
        const parent = dir === null ? project.id : await this.ensureSubFolder(project, dir, op);
        written = await this.create(op, key, path, name, parent, content);
      }
      if (written.trashed) {
        // Created or updated inside a folder that was trashed meanwhile.
        this.stale(op);
        this.forget(project.id);
        throw new RetryableError('folder trashed');
      }
      if (!written.headRevisionId) written = (await this.metadata(written.id)) ?? written;
      this.pendingCreates.delete(key);
      this.cache(project.id).files.set(path, written.id);
      this.memory(project.id).files.set(path, written.id);
      return { revision: revisionOf(written) };
    });
  }

  /** Moves the file to the Drive trash (recoverable there), after the same check as write. */
  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    const { dir, name } = parsePath(path, this.folders);
    return this.retrying(project.id, async (op) => {
      await this.checkBook(project, op);
      const current = await this.locate(project, path, dir, name, op, false);
      if (!current) return;
      if (revisionOf(current) !== ifRevision)
        throw new ConflictError(`Revision mismatch for ${path}`);
      await this.send(
        'PATCH',
        fileUrl(API, current.id, { fields: 'id' }),
        {
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify({ trashed: true }),
        },
        [404],
      );
      this.cache(project.id).files.delete(path);
      this.memory(project.id).files.delete(path);
    });
  }

  // ---------- app files ----------

  private async readAppFile(name: string): Promise<{ text: string; revision: string } | null> {
    checkAppFileName(name);
    return this.retrying(null, async () => {
      const file = await this.locateAppFile(name);
      if (!file) return null;
      const text = await this.downloadText(file, true);
      if (text === null) {
        this.appFileIds.delete(name);
        throw new RetryableError('app file gone');
      }
      return { text, revision: revisionOf(file) };
    });
  }

  /**
   * Check-then-write, as `write`: the current revision is read from Drive just before the upload.
   * A create carries no client id; if its answer is lost and a second copy is ever made, the most
   * recently modified one is used.
   */
  private async writeAppFile(name: string, text: string, ifRevision: string | null): Promise<{ revision: string }> {
    checkAppFileName(name);
    const content: Content = { bytes: encoder.encode(text), type: mediaType(name) };
    return this.retrying(null, async () => {
      const current = await this.locateAppFile(name);
      let written: DriveFile;
      if (ifRevision === null) {
        if (current) throw new ConflictError(`Revision mismatch for ${name}`);
        const response = await this.upload(name, APP_DATA, content, null, true);
        if (!response.ok) throw await this.failure(response, true);
        written = await jsonOf<DriveFile>(response);
      } else {
        if (!current || revisionOf(current) !== ifRevision) throw new ConflictError(`Revision mismatch for ${name}`);
        const updated = await this.update(current.id, content, true);
        if (!updated) throw new ConflictError(`Revision mismatch for ${name}`);
        written = updated;
      }
      if (!written.headRevisionId) written = (await this.metadata(written.id, true)) ?? written;
      this.appFileIds.set(name, written.id);
      return { revision: revisionOf(written) };
    });
  }

  /** The app file, read fresh: a remembered id is confirmed by files.get, else it is searched for. */
  private async locateAppFile(name: string): Promise<DriveFile | null> {
    const known = this.appFileIds.get(name);
    if (known) {
      const file = await this.metadata(known, true);
      if (file && !file.trashed && file.name === name) return file;
      this.appFileIds.delete(name);
    }
    const found = (
      await this.search(`name = ${quote(name)} and ${quote(APP_DATA)} in parents and trashed = false`, true)
    ).filter((f) => f.mimeType !== FOLDER_MIME && isContentFile(f));
    if (found.length === 0) return null;
    const [file] = found.sort(newestFirst) as [DriveFile, ...DriveFile[]];
    this.appFileIds.set(name, file.id);
    return file;
  }

  // ---------- creates ----------

  /** files.create with a client-chosen id when possible; see `write`. */
  private async create(
    op: Op,
    key: string,
    path: string,
    name: string,
    parent: string,
    content: Content,
  ): Promise<DriveFile> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const pending = this.pendingCreates.get(key);
      const id = pending?.id ?? (await this.newId());
      if (id) {
        const entry = pending ?? { id, contents: [] };
        if (!entry.contents.some((c) => sameBytes(c, content.bytes))) entry.contents.push(content.bytes);
        this.pendingCreates.set(key, entry);
      }
      const response = await this.upload(name, parent, content, id);
      if (response.ok) return (await jsonOf<DriveFile>(response));
      if (response.status === 404) {
        // The folder went away since it was looked up: verify again (RemoteGone if the book went).
        this.stale(op);
        this.forget(key.slice(0, key.indexOf('\n')));
        throw new RetryableError('folder gone');
      }
      if (response.status === 409 && id) {
        const made = await this.metadata(id);
        if (made && !made.trashed && made.parents?.includes(parent) && made.name === name) {
          return this.adopt(key, path, made, content, this.pendingCreates.get(key)!);
        }
        this.pendingCreates.delete(key); // that id is taken by something else: use a new one
        continue;
      }
      await this.refusedClientId(response, id);
      this.pendingCreates.delete(key);
    }
    throw new RetryableError('file id unusable');
  }

  /**
   * The file made by an earlier create whose response was lost. If it still holds the content
   * being written (byte for byte), that is the result; if it holds an earlier content this
   * provider sent, it is updated; otherwise someone else has written to it, which is a ConflictError.
   */
  private async adopt(
    key: string,
    path: string,
    file: DriveFile,
    content: Content,
    pending: PendingCreate,
  ): Promise<DriveFile> {
    const remote = await this.download(file, false, content.timeoutMs !== undefined);
    if (remote !== null && sameBytes(remote, content.bytes)) return file;
    if (remote !== null && pending.contents.some((c) => sameBytes(c, remote))) {
      const updated = await this.update(file.id, content);
      if (updated) return updated;
    }
    this.pendingCreates.delete(key);
    throw new ConflictError(`Revision mismatch for ${path}`);
  }

  /** One id from Drive's generator, or null when it does not work here (see onDiagnostic). */
  private async newId(): Promise<string | null> {
    if (this.idsUnavailable) return null;
    if (this.idPool.ids.length === 0 || this.now() - this.idPool.fetchedAt > ID_POOL_MAX_AGE_MS) {
      let ids: unknown;
      try {
        ({ ids } = await this.json<{ ids?: unknown }>(
          'GET',
          `${API}/generateIds?${query({ count: String(ID_BATCH), space: 'drive' })}`,
        ));
      } catch (error) {
        // Auth, offline and rate limits propagate; any other refusal means the API is not usable.
        if (!(error instanceof DriveError)) throw error;
        ids = null;
      }
      if (!Array.isArray(ids) || ids.length === 0 || !ids.every((i) => typeof i === 'string')) {
        this.disableClientIds();
        return null;
      }
      this.idPool = { ids: [...(ids as string[])], fetchedAt: this.now() };
    }
    return this.idPool.ids.shift()!;
  }

  /** A create carrying an id answered 400: stop using client ids. Other failures are thrown. */
  private async refusedClientId(response: Response, id: string | null): Promise<void> {
    if (response.status === 400 && id) {
      this.disableClientIds();
      return;
    }
    throw await this.failure(response);
  }

  private disableClientIds(): void {
    this.idPool = { ids: [], fetchedAt: 0 };
    if (this.idsUnavailable) return;
    this.idsUnavailable = true;
    this.options.onDiagnostic?.('generateIds-unavailable');
  }

  // ---------- folders ----------

  private async findRoots(): Promise<string[]> {
    const roots = await this.search(
      `name = ${quote(ROOT_NAME)} and mimeType = ${quote(FOLDER_MIME)} and 'root' in parents and trashed = false`,
    );
    return roots.map((f) => f.id).sort();
  }

  private async ensureRoot(): Promise<string> {
    if (this.rootId) {
      const known = await this.metadata(this.rootId);
      if (known && !known.trashed) return this.rootId;
      this.rootId = null;
    }
    // Lowest id when there are several, so every device picks the same one; listProjects reads all.
    const [found] = await this.findRoots();
    if (found) return (this.rootId = found);
    const response = await this.createFolderRequest(ROOT_NAME, null, undefined, null);
    if (!response.ok) throw await this.failure(response);
    this.rootId = ((await jsonOf<DriveFile>(response))).id;
    return this.rootId;
  }

  private async ensureSubFolder(project: ProjectRef, dir: string, op: Op): Promise<string> {
    const ids = await this.subFolderIds(project, dir, op);
    if (ids.length > 0) return ids[0]!;
    const response = await this.createFolderRequest(dir, project.id, undefined, null);
    if (response.status === 404) {
      this.stale(op);
      throw new RemoteGoneError(
        `The book folder for ${project.title} is no longer in Google Drive.`,
      );
    }
    if (!response.ok) throw await this.failure(response);
    const folder = (await jsonOf<DriveFile>(response));
    this.cache(project.id).folders.set(dir, [folder.id]);
    this.memory(project.id).folders.set(dir, folder.id);
    this.verified.set(folder.id, this.now());
    return folder.id;
  }

  private async subFolderIds(project: ProjectRef, dir: string, op: Op): Promise<string[]> {
    const cached = this.cache(project.id).folders.get(dir);
    if (cached && cached.length > 0) {
      if (this.isVerified(cached[0]!)) {
        op.trusted = true;
        return cached;
      }
      const first = await this.metadata(cached[0]!);
      if (first && !first.trashed && first.parents?.includes(project.id) && first.name === dir) {
        this.verified.set(first.id, this.now());
        return cached;
      }
    }
    const found = await this.search(
      `${quote(project.id)} in parents and name = ${quote(dir)} and mimeType = ${quote(FOLDER_MIME)} and trashed = false`,
    );
    const ids = found.map((f) => f.id);
    // The search may lag behind a folder this provider made or saw: confirm that one by id.
    const remembered = this.memory(project.id).folders.get(dir);
    if (remembered && !ids.includes(remembered) && (await this.liveFolder(project, dir, remembered))) {
      ids.push(remembered);
    }
    ids.sort();
    for (const id of ids) this.verified.set(id, this.now());
    this.cache(project.id).folders.set(dir, ids);
    if (ids.length > 0 && !remembered) this.memory(project.id).folders.set(dir, ids[0]!);
    return ids;
  }

  /** Whether the remembered sub-folder `id` is still the book's live `dir`; forgets it if not. */
  private async liveFolder(project: ProjectRef, dir: string, id: string): Promise<boolean> {
    const folder = await this.metadata(id);
    const live =
      !!folder &&
      !folder.trashed &&
      folder.mimeType === FOLDER_MIME &&
      folder.name === dir &&
      !!folder.parents?.includes(project.id);
    const memory = this.memory(project.id);
    if (!live && memory.folders.get(dir) === id) memory.folders.delete(dir);
    return live;
  }

  private createFolderRequest(
    name: string,
    parent: string | null,
    appProperties: Record<string, string> | undefined,
    id: string | null,
  ): Promise<Response> {
    const metadata: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
    if (id) metadata.id = id;
    if (parent) metadata.parents = [parent];
    if (appProperties) metadata.appProperties = appProperties;
    return this.send(
      'POST',
      `${API}?${query({ fields: META_FIELDS })}`,
      {
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(metadata),
      },
      [400, 404, 409],
    );
  }

  // ---------- files ----------

  /**
   * Throws RemoteGoneError unless the book folder exists and is not in the trash. A confirmation
   * less than 30 s old is trusted (the operation is then marked `trusted`, so anything that looks
   * absent makes it verify afresh and run again); `fresh` always asks Drive.
   */
  private async checkBook(project: ProjectRef, op: Op, fresh = false): Promise<void> {
    if (!fresh && this.isVerified(project.id)) {
      op.trusted = true;
      return;
    }
    const folder = await this.metadata(project.id);
    if (!folder || folder.trashed || folder.mimeType !== FOLDER_MIME) {
      this.forget(project.id);
      throw new RemoteGoneError(
        `The book folder for ${project.title} is no longer in Google Drive.`,
      );
    }
    this.verified.set(project.id, this.now());
  }

  private isVerified(id: string): boolean {
    const at = this.verified.get(id);
    return at !== undefined && this.now() - at < VERIFIED_TTL_MS;
  }

  /** Drops what is cached for a book (or, with null, every folder verification). */
  private forget(bookId: string | null): void {
    if (bookId === null) {
      this.verified.clear();
      return;
    }
    for (const ids of this.books.get(bookId)?.folders.values() ?? []) {
      for (const id of ids) this.verified.delete(id);
    }
    this.verified.delete(bookId);
    this.books.delete(bookId);
  }

  /** While trusting a cached verification, absence may just mean the cache is out of date. */
  private stale(op: Op): void {
    if (op.trusted) throw new StaleCacheError();
  }

  /**
   * The current file at `path`, read fresh from Drive. A cached id is checked with files.get
   * (which sees changes at once); otherwise the name is looked up in the folder(s). Unless the
   * file is expected to be absent (a create), absence is first double-checked (see `stale`).
   */
  private async locate(
    project: ProjectRef,
    path: string,
    dir: string | null,
    name: string,
    op: Op,
    expectAbsent: boolean,
  ): Promise<DriveFile | null> {
    const cache = this.cache(project.id);
    const memory = this.memory(project.id);
    const cachedId = cache.files.get(path) ?? memory.files.get(path);
    const parents = dir === null ? [project.id] : await this.subFolderIds(project, dir, op);
    if (parents.length === 0) {
      if (!expectAbsent) this.stale(op);
      cache.files.delete(path);
      return null;
    }
    if (cachedId) {
      const file = await this.metadata(cachedId);
      if (
        file &&
        !file.trashed &&
        file.name === name &&
        file.parents?.some((p) => parents.includes(p))
      ) {
        cache.files.set(path, file.id);
        memory.files.set(path, file.id);
        return file;
      }
      if (!expectAbsent) this.stale(op);
      cache.files.delete(path);
      if (memory.files.get(path) === cachedId) memory.files.delete(path);
    }
    const candidates = (
      await this.search(`${inParents(parents)} and name = ${quote(name)} and trashed = false`)
    ).filter((f) => f.mimeType !== FOLDER_MIME && isContentFile(f));
    if (candidates.length === 0) {
      if (!expectAbsent) this.stale(op);
      return null;
    }
    const file = await this.pick(project, path, candidates);
    cache.files.set(path, file.id);
    memory.files.set(path, file.id);
    return file;
  }

  /**
   * The most recently modified of files sharing a path; reports the others once, with the texts
   * of those that differ from the kept one, so the caller can keep them for the writer.
   */
  private async pick(project: ProjectRef, path: string, candidates: DriveFile[]): Promise<DriveFile> {
    const [kept, ...ignored] = [...candidates].sort(newestFirst) as [DriveFile, ...DriveFile[]];
    if (ignored.length === 0) return kept;
    const ignoredIds = ignored.map((f) => f.id).sort();
    const key = JSON.stringify([project.id, path, kept.id, ignoredIds]);
    if (this.reported.has(key)) return kept;
    const differingTexts: string[] = [];
    // A picture's copies are never read as text: they stay in Drive, and the report has no texts.
    const isText = syncedFileKind(path, this.folders) === 'text';
    let keptText: string | null | undefined;
    for (const file of isText ? ignored : []) {
      if (file.md5Checksum && file.md5Checksum === kept.md5Checksum && file.size === kept.size) continue;
      keptText ??= await this.downloadText(kept);
      const text = await this.downloadText(file);
      if (text !== null && text !== keptText && !differingTexts.includes(text)) differingTexts.push(text);
    }
    const handled = await this.options.onDuplicate?.({ project, path, keptId: kept.id, ignoredIds, differingTexts });
    if (handled !== false || differingTexts.length === 0) this.reported.add(key);
    return kept;
  }

  /**
   * The file's bytes as stored, or null if it is gone. Zero-byte files are not downloaded.
   * `picture`: the download gets the byte timeout for the file's size (preflight F4).
   */
  private async download(file: DriveFile, app = false, picture = false): Promise<Uint8Array | null> {
    if (file.size === '0') return new Uint8Array();
    const size = Number(file.size);
    const init: SendInit = picture
      ? { timeoutMs: byteTimeoutMs(Number.isFinite(size) ? size : MAX_PICTURE_BYTES, this.timeoutMs) }
      : {};
    const response = await this.send('GET', fileUrl(API, file.id, { alt: 'media' }), init, [404], app);
    if (response.status === 404) return null;
    return new Uint8Array(await response.arrayBuffer());
  }

  /** A text file's text, or null if it is gone. */
  private async downloadText(file: DriveFile, app = false): Promise<string | null> {
    const bytes = await this.download(file, app);
    return bytes === null ? null : decodeText(bytes);
  }

  /** files.update with the new content (simple media upload); null if the file is gone. */
  private async update(id: string, content: Content, app = false): Promise<DriveFile | null> {
    const response = await this.send(
      'PATCH',
      fileUrl(UPLOAD, id, { uploadType: 'media', fields: META_FIELDS }),
      { headers: { 'Content-Type': content.type }, body: content.bytes, timeoutMs: content.timeoutMs },
      [404],
      app,
    );
    return response.status === 404 ? null : ((await jsonOf<DriveFile>(response)));
  }

  /** files.create with media in one multipart/related request, built as bytes. 400/404/409 are returned. */
  private async upload(
    name: string,
    parent: string,
    content: Content,
    id: string | null,
    app = false,
  ): Promise<Response> {
    let boundary = '';
    do {
      boundary = `inkcomplete_${crypto.randomUUID().replace(/-/g, '')}`;
    } while (containsBytes(content.bytes, encoder.encode(boundary)));
    const metadata: Record<string, unknown> = {
      name,
      parents: [parent],
      mimeType: content.type.split(';')[0],
    };
    if (id) metadata.id = id;
    const head = encoder.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\nContent-Type: ${content.type}\r\n\r\n`,
    );
    const tail = encoder.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.byteLength + content.bytes.byteLength + tail.byteLength);
    body.set(head, 0);
    body.set(content.bytes, head.byteLength);
    body.set(tail, head.byteLength + content.bytes.byteLength);
    return this.send(
      'POST',
      `${UPLOAD}?${query({ uploadType: 'multipart', fields: META_FIELDS })}`,
      { headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body, timeoutMs: content.timeoutMs },
      [400, 404, 409],
      app,
    );
  }

  private async metadata(id: string, app = false): Promise<DriveFile | null> {
    const response = await this.send('GET', fileUrl(API, id, { fields: META_FIELDS }), {}, [404], app);
    return response.status === 404 ? null : ((await jsonOf<DriveFile>(response)));
  }

  /** Every page of a files.list query; `app` searches the app-data folder's space instead of My Drive. */
  private async search(q: string, app = false): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params: Record<string, string> = { q, fields: LIST_FIELDS, pageSize: '1000' };
      if (app) params.spaces = APP_DATA;
      if (pageToken) params.pageToken = pageToken;
      const page = await this.json<{ files?: DriveFile[]; nextPageToken?: string }>(
        'GET',
        `${API}?${query(params)}`,
        {},
        app,
      );
      files.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  private memory(bookId: string): BookMemory {
    let memory = this.memories.get(bookId);
    if (!memory) {
      memory = { folders: new Map(), files: new Map() };
      this.memories.set(bookId, memory);
    }
    return memory;
  }

  private cache(bookId: string): BookCache {
    let cache = this.books.get(bookId);
    if (!cache) {
      cache = { folders: new Map(), files: new Map() };
      this.books.set(bookId, cache);
    }
    return cache;
  }

  // ---------- HTTP ----------

  /**
   * Runs a whole operation again after a 429, 5xx or rate-limit 403, waiting as Retry-After says
   * (capped at 60 s) or else 1 s, 2 s, 4 s, 8 s (plus a little jitter), then gives up with
   * OfflineError. Re-running the whole operation, rather than the one request, means every write
   * re-checks the revision first. A StaleCacheError re-runs it once at once, with the book's
   * cached verifications dropped.
   */
  private async retrying<T>(bookId: string | null, run: (op: Op) => Promise<T>): Promise<T> {
    let staleRerun = false;
    for (let attempt = 0; ; ) {
      try {
        return await run({ trusted: false });
      } catch (error) {
        if (error instanceof StaleCacheError && !staleRerun) {
          staleRerun = true;
          this.forget(bookId);
          continue;
        }
        if (!(error instanceof RetryableError)) throw error;
        if (attempt >= MAX_RETRIES)
          throw new OfflineError('Google Drive is not answering. Try again later.');
        await this.sleep(error.delayMs ?? 1000 * 2 ** attempt + Math.floor(Math.random() * 250));
        attempt++;
      }
    }
  }

  private async json<T>(method: string, url: string, init: SendInit = {}, app = false): Promise<T> {
    const response = await this.send(method, url, init, [], app);
    return (await jsonOf<T>(response));
  }

  /**
   * One request with the access token in the Authorization header (never in the URL), aborted
   * after the timeout (OfflineError). A 401 invalidates the token and tries once more with a new
   * one; a second 401 is AuthRequiredError. Statuses in `allow` are returned to the caller;
   * other failures are thrown as the provider's errors (`app`: a request for an app file).
   */
  private async send(
    method: string,
    url: string,
    init: SendInit,
    allow: number[] = [],
    app = false,
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.auth.getToken(false);
      const response = await this.fetchWithTimeout(
        url,
        { method, headers: { ...init.headers, Authorization: `Bearer ${token}` }, body: init.body },
        init.timeoutMs ?? this.timeoutMs,
      );
      if (response.ok || allow.includes(response.status)) return response;
      if (response.status === 401) {
        this.auth.invalidate();
        if (attempt === 0) continue;
        throw new AuthRequiredError('Google Drive needs you to sign in again.');
      }
      throw await this.failure(response, app);
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new OfflineError('Google Drive did not answer in time.'));
      }, timeoutMs);
    });
    // The whole answer, body included, must arrive within the timeout; callers get it buffered.
    const request = (async (): Promise<Response> => {
      const response = await this.fetchImpl(url, { ...init, signal: controller.signal });
      const body = await response.arrayBuffer();
      const { status, statusText, headers } = response;
      return new Response(NULL_BODY_STATUSES.includes(status) ? null : body, { status, statusText, headers });
    })();
    request.catch(() => undefined); // its rejection after a timeout is expected
    try {
      return await Promise.race([request, timedOut]);
    } catch (error) {
      if (error instanceof OfflineError) throw error;
      // fetch itself failing, or the body being cut off on the way.
      throw new OfflineError('Google Drive could not be reached.');
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The provider error for a failed response (401 is handled in `send`). For an app file any other
   * 403 means the app-data folder was not allowed (the writer unticked it at sign-in): asking to
   * sign in again would not change that, so it is AppDataUnavailableError.
   */
  private async failure(response: Response, app = false): Promise<Error> {
    const reason = await reasonOf(response);
    const status = response.status;
    if (status === 429 || status >= 500)
      return new RetryableError(String(status), retryAfterMs(response));
    if (status === 403 && RATE_LIMIT_REASONS.includes(reason)) {
      return new RetryableError(reason, retryAfterMs(response));
    }
    if (app && status === 403) return new AppDataUnavailableError('Google Drive did not allow its app folder.');
    if (
      status === 401 ||
      (status === 403 && (reason === 'insufficientPermissions' || reason === 'authError'))
    ) {
      return new AuthRequiredError('Google Drive needs permission to keep saving.');
    }
    return new DriveError(status, reason);
  }
}

const NULL_BODY_STATUSES = [101, 103, 204, 205, 304];

/** The JSON of a buffered answer; unreadable JSON on an OK answer means it was garbled on the way. */
async function jsonOf<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new OfflineError('Google Drive sent an answer that could not be read.');
  }
}

/** Google's machine-readable reason (`error.errors[0].reason`); only a plain word is kept. */
async function reasonOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { errors?: Array<{ reason?: unknown }> } };
    const reason = body.error?.errors?.[0]?.reason;
    return typeof reason === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(reason) ? reason : '';
  } catch {
    return '';
  }
}
