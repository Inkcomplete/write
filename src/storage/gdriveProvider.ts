// Google Drive storage over the Drive REST v3 API, through fetch. Scope drive.file only: the
// app sees the files it created itself. Layout: My Drive / "Inkcomplete" / <book folder> /
// project.json and manuscript|bible|trash/<id>.md. A book folder is identified by its Drive id
// (ProjectRef.id), never by its name, so two books with the same title never share a folder.
//
// The API details here were written from memory of Drive v3 (the reference could not be
// reached); every one is listed in the Task 9 report for a human to check.
import type { GoogleAuth } from './googleAuth';
import type { ProviderId } from '../store/projectStore';
import {
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  OfflineError,
  RemoteGoneError,
  type ProjectRef,
  type RemoteFile,
  type StorageProvider,
} from './types';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const ROOT_NAME = 'Inkcomplete';
const BOOK_PROPERTY = 'inkcompleteBook';
const BOOK_FOLDERS = ['manuscript', 'bible', 'trash'];
const META_FIELDS = 'id,name,mimeType,parents,headRevisionId,modifiedTime,trashed,size,md5Checksum';
const LIST_FIELDS = `nextPageToken,files(${META_FIELDS})`;
const MAX_RETRIES = 4;
const RATE_LIMIT_REASONS = ['userRateLimitExceeded', 'rateLimitExceeded'];
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** The part of GoogleAuth the provider uses (a GoogleAuth fits). */
export type DriveAuth = Pick<GoogleAuth, 'getToken' | 'invalidate'>;

/** Two Drive files share one path; `keptId` (the most recently modified) is the one used. */
export interface DuplicateReport {
  project: ProjectRef;
  path: string;
  keptId: string;
  ignoredIds: string[];
}

export interface GDriveOptions {
  /** Called once per distinct set of duplicates (see DuplicateReport). */
  onDuplicate?: (report: DuplicateReport) => void;
  /** Backoff wait; tests replace it. */
  sleep?: (ms: number) => Promise<void>;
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
class RetryableError extends Error {}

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

function isOwnFile(name: string): boolean {
  return name.endsWith('.md') && !/^[.~#]/.test(name);
}

function isContentFile(file: DriveFile): boolean {
  return !file.mimeType.startsWith('application/vnd.google-apps.');
}

/** The book format only: `project.json` or `manuscript|bible|trash/<name>.md`. */
function parsePath(path: string): { dir: string | null; name: string } {
  const segments = path.split('/');
  if (segments.length === 1 && path === 'project.json') return { dir: null, name: path };
  if (segments.length === 2 && BOOK_FOLDERS.includes(segments[0]!) && isOwnFile(segments[1]!)) {
    return { dir: segments[0]!, name: segments[1]! };
  }
  throw new Error(`Invalid path: ${JSON.stringify(path)}`);
}

function mediaType(name: string): string {
  return name.endsWith('.json')
    ? 'application/json; charset=UTF-8'
    : 'text/markdown; charset=UTF-8';
}

/** The title without characters that trouble other systems when the folder is synced to disk. */
function safeFolderName(title: string): string {
  let name = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100)
    .trim();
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

/** What the last `list` (or lookup) saw for a book: per-pass cache, verified before use. */
interface BookCache {
  /** Sub-folder name → ids of every folder with that name (usually one). */
  folders: Map<string, string[]>;
  /** Path → file id. */
  files: Map<string, string>;
}

export class GDriveProvider implements StorageProvider {
  readonly id: ProviderId = 'gdrive';
  private connected = false;
  private rootId: string | null = null;
  private readonly books = new Map<string, BookCache>();
  private readonly reported = new Set<string>();
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly auth: DriveAuth,
    fetchImpl?: typeof fetch,
    private readonly options: GDriveOptions = {},
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** The only place that may show Google's sign-in (it needs the writer's click). */
  async connect(): Promise<void> {
    await this.auth.getToken(true);
    this.connected = true;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async listProjects(): Promise<ProjectRef[]> {
    return this.retrying(async () => {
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
   * Not idempotent: if Drive fails with a 5xx after making the folder, the retry makes a second,
   * empty book folder. Drive's client-generated ids (files.generateIds) would close this; they
   * are not used because the API could not be checked (see the Task 9 report).
   */
  async createProject(title: string): Promise<ProjectRef> {
    return this.retrying(async () => {
      const root = await this.ensureRoot();
      const name = safeFolderName(title);
      const folder = await this.createFolder(name, root, { [BOOK_PROPERTY]: '1' });
      this.books.set(folder.id, { folders: new Map(), files: new Map() });
      return { id: folder.id, title: folder.name };
    });
  }

  async list(project: ProjectRef): Promise<RemoteFile[]> {
    return this.retrying(async () => {
      await this.checkBook(project);
      const cache: BookCache = { folders: new Map(), files: new Map() };
      const found = new Map<string, DriveFile[]>();
      const add = (path: string, file: DriveFile) =>
        found.set(path, [...(found.get(path) ?? []), file]);

      const subFolders = new Map<string, string>(); // folder id → name
      for (const child of await this.search(
        `${quote(project.id)} in parents and trashed = false`,
      )) {
        if (child.mimeType === FOLDER_MIME) {
          if (BOOK_FOLDERS.includes(child.name)) {
            subFolders.set(child.id, child.name);
            cache.folders.set(child.name, [...(cache.folders.get(child.name) ?? []), child.id]);
          }
        } else if (child.name === 'project.json' && isContentFile(child)) {
          add(child.name, child);
        }
      }
      if (subFolders.size > 0) {
        const children = await this.search(
          `${inParents([...subFolders.keys()])} and trashed = false`,
        );
        for (const child of children) {
          if (child.mimeType === FOLDER_MIME || !isContentFile(child) || !isOwnFile(child.name))
            continue;
          const dir = (child.parents ?? [])
            .map((p) => subFolders.get(p))
            .find((n) => n !== undefined);
          if (dir) add(`${dir}/${child.name}`, child);
        }
      }

      const files: RemoteFile[] = [];
      for (const [path, candidates] of found) {
        const file = this.pick(project, path, candidates);
        cache.files.set(path, file.id);
        files.push({ path, revision: revisionOf(file), modified: file.modifiedTime });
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
    const { dir, name } = parsePath(path);
    return this.retrying(async () => {
      await this.checkBook(project);
      const file = await this.locate(project, path, dir, name);
      if (!file) throw new FileMissingError(`No such file: ${path}`);
      if (file.size === '0') return { text: '', revision: revisionOf(file) };
      const response = await this.send(
        'GET',
        fileUrl(API, file.id, { alt: 'media' }),
        {},
        { notFound: true },
      );
      if (!response) throw new FileMissingError(`No such file: ${path}`);
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(
        await response.arrayBuffer(),
      );
      return { text, revision: revisionOf(file) };
    });
  }

  /**
   * Drive has no conditional upload, so this is check-then-write: the file's current revision is
   * read from Drive immediately before the upload (never taken from the last `list`), and the
   * revision returned is the one Drive reports for the new content. The window left open is the
   * time between that read and the upload being applied: a change saved by another device in
   * that instant is overwritten in the head revision (Drive keeps it in the file's revision
   * history). A retried operation re-runs the whole check, so an upload that went through but
   * whose response was lost comes back as ConflictError, and the engine then compares texts.
   *
   * A create first looks the name up in the folder (so a create whose response was lost is not
   * made twice). Drive's search can lag behind a create made a moment ago on another device; if
   * that ever lets two files with one name exist, `list` uses the most recent and reports the
   * other (see DuplicateReport), so no text is lost.
   */
  async write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    const { dir, name } = parsePath(path);
    return this.retrying(async () => {
      await this.checkBook(project);
      const current = await this.locate(project, path, dir, name);
      if (
        ifRevision === null
          ? current !== null
          : current === null || revisionOf(current) !== ifRevision
      ) {
        throw new ConflictError(`Revision mismatch for ${path}`);
      }
      let written: DriveFile;
      if (current) {
        const response = await this.send(
          'PATCH',
          fileUrl(UPLOAD, current.id, { uploadType: 'media', fields: META_FIELDS }),
          { headers: { 'Content-Type': mediaType(name) }, body: text },
          { notFound: true },
        );
        // Deleted since the check: the revision no longer matches.
        if (!response) throw new ConflictError(`Revision mismatch for ${path}`);
        written = (await response.json()) as DriveFile;
      } else {
        const parent = dir === null ? project.id : await this.ensureSubFolder(project, dir);
        const created = await this.upload(name, parent, text);
        if (!created) {
          // The folder went away since it was looked up: forget it and run the whole write again.
          this.books.delete(project.id);
          throw new RetryableError('folder gone');
        }
        written = created;
      }
      if (!written.headRevisionId) {
        written = (await this.metadata(written.id)) ?? written;
      }
      this.cache(project.id).files.set(path, written.id);
      return { revision: revisionOf(written) };
    });
  }

  /** Moves the file to the Drive trash (recoverable there), after the same check as write. */
  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    const { dir, name } = parsePath(path);
    return this.retrying(async () => {
      await this.checkBook(project);
      const current = await this.locate(project, path, dir, name);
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
        { notFound: true },
      );
      this.cache(project.id).files.delete(path);
    });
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
    this.rootId = found ?? (await this.createFolder(ROOT_NAME, null)).id;
    return this.rootId;
  }

  private async ensureSubFolder(project: ProjectRef, dir: string): Promise<string> {
    const ids = await this.subFolderIds(project, dir);
    if (ids.length > 0) return ids[0]!;
    const folder = await this.createFolder(dir, project.id);
    this.cache(project.id).folders.set(dir, [folder.id]);
    return folder.id;
  }

  private async subFolderIds(project: ProjectRef, dir: string): Promise<string[]> {
    const cached = this.cache(project.id).folders.get(dir);
    if (cached && cached.length > 0) {
      const first = await this.metadata(cached[0]!);
      if (first && !first.trashed && first.parents?.includes(project.id) && first.name === dir)
        return cached;
    }
    const found = await this.search(
      `${quote(project.id)} in parents and name = ${quote(dir)} and mimeType = ${quote(FOLDER_MIME)} and trashed = false`,
    );
    const ids = found.map((f) => f.id).sort();
    this.cache(project.id).folders.set(dir, ids);
    return ids;
  }

  private async createFolder(
    name: string,
    parent: string | null,
    appProperties?: Record<string, string>,
  ): Promise<DriveFile> {
    const metadata: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
    if (parent) metadata.parents = [parent];
    if (appProperties) metadata.appProperties = appProperties;
    return this.json<DriveFile>('POST', `${API}?${query({ fields: META_FIELDS })}`, {
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(metadata),
    });
  }

  // ---------- files ----------

  /** Throws RemoteGoneError unless the book folder exists and is not in the trash. */
  private async checkBook(project: ProjectRef): Promise<void> {
    const folder = await this.metadata(project.id);
    if (!folder || folder.trashed || folder.mimeType !== FOLDER_MIME) {
      this.books.delete(project.id);
      throw new RemoteGoneError(
        `The book folder for ${project.title} is no longer in Google Drive.`,
      );
    }
  }

  /**
   * The current file at `path`, read fresh from Drive. A cached id is checked with files.get
   * (which sees changes at once); otherwise the name is looked up in the folder(s).
   */
  private async locate(
    project: ProjectRef,
    path: string,
    dir: string | null,
    name: string,
  ): Promise<DriveFile | null> {
    const cache = this.cache(project.id);
    const cachedId = cache.files.get(path);
    const parents = dir === null ? [project.id] : await this.subFolderIds(project, dir);
    if (parents.length === 0) {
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
        return file;
      }
      cache.files.delete(path);
    }
    const candidates = (
      await this.search(`${inParents(parents)} and name = ${quote(name)} and trashed = false`)
    ).filter((f) => f.mimeType !== FOLDER_MIME && isContentFile(f));
    if (candidates.length === 0) return null;
    const file = this.pick(project, path, candidates);
    cache.files.set(path, file.id);
    return file;
  }

  /** The most recently modified of files sharing a path; reports the others once. */
  private pick(project: ProjectRef, path: string, candidates: DriveFile[]): DriveFile {
    const [kept, ...ignored] = [...candidates].sort(newestFirst) as [DriveFile, ...DriveFile[]];
    if (ignored.length > 0) {
      const ignoredIds = ignored.map((f) => f.id).sort();
      const key = JSON.stringify([project.id, path, kept.id, ignoredIds]);
      if (!this.reported.has(key)) {
        this.reported.add(key);
        this.options.onDuplicate?.({ project, path, keptId: kept.id, ignoredIds });
      }
    }
    return kept;
  }

  /** files.create with media in one multipart/related request. */
  private async upload(name: string, parent: string, text: string): Promise<DriveFile | null> {
    let boundary = '';
    do {
      boundary = `inkcomplete_${crypto.randomUUID().replace(/-/g, '')}`;
    } while (text.includes(boundary));
    const type = mediaType(name);
    const metadata = { name, parents: [parent], mimeType: type.split(';')[0] };
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${type}\r\n\r\n${text}\r\n--${boundary}--`;
    const response = await this.send(
      'POST',
      `${UPLOAD}?${query({ uploadType: 'multipart', fields: META_FIELDS })}`,
      { headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body },
      { notFound: true },
    );
    return response ? ((await response.json()) as DriveFile) : null;
  }

  private async metadata(id: string): Promise<DriveFile | null> {
    const response = await this.send(
      'GET',
      fileUrl(API, id, { fields: META_FIELDS }),
      {},
      { notFound: true },
    );
    return response ? ((await response.json()) as DriveFile) : null;
  }

  /** Every page of a files.list query. */
  private async search(q: string): Promise<DriveFile[]> {
    const files: DriveFile[] = [];
    let pageToken: string | undefined;
    do {
      const params: Record<string, string> = { q, fields: LIST_FIELDS, pageSize: '1000' };
      if (pageToken) params.pageToken = pageToken;
      const page = await this.json<{ files?: DriveFile[]; nextPageToken?: string }>(
        'GET',
        `${API}?${query(params)}`,
      );
      files.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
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
   * Runs a whole operation again after a 429, 5xx or rate-limit 403, waiting 1 s, 2 s, 4 s, 8 s
   * (plus a little jitter), then gives up with OfflineError. Re-running the whole operation,
   * rather than the one request, means every write re-checks the revision first.
   */
  private async retrying<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof RetryableError)) throw error;
        if (attempt >= MAX_RETRIES)
          throw new OfflineError('Google Drive is not answering. Try again later.');
        await this.sleep(1000 * 2 ** attempt + Math.floor(Math.random() * 250));
      }
    }
  }

  private async json<T>(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: string } = {},
  ): Promise<T> {
    const response = (await this.send(method, url, init))!;
    return (await response.json()) as T;
  }

  /**
   * One request with the access token in the Authorization header (never in the URL). A 401
   * invalidates the token and tries once more with a new one; a second 401 is AuthRequiredError.
   * With `notFound`, a 404 returns null.
   */
  private async send(
    method: string,
    url: string,
    init: { headers?: Record<string, string>; body?: string },
    { notFound = false }: { notFound?: boolean } = {},
  ): Promise<Response | null> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.auth.getToken(false);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: { ...init.headers, Authorization: `Bearer ${token}` },
          body: init.body,
        });
      } catch (error) {
        if (error instanceof TypeError)
          throw new OfflineError('Google Drive could not be reached.');
        throw error;
      }
      if (response.ok) return response;
      if (response.status === 401) {
        this.auth.invalidate();
        if (attempt === 0) continue;
        throw new AuthRequiredError('Google Drive needs you to sign in again.');
      }
      const reason = await reasonOf(response);
      if (response.status === 404 && notFound) return null;
      if (response.status === 429 || response.status >= 500)
        throw new RetryableError(String(response.status));
      if (response.status === 403 && RATE_LIMIT_REASONS.includes(reason))
        throw new RetryableError(reason);
      if (
        response.status === 403 &&
        (reason === 'insufficientPermissions' || reason === 'authError')
      ) {
        throw new AuthRequiredError('Google Drive needs permission to keep saving.');
      }
      throw new DriveError(response.status, reason);
    }
  }
}

/** Google's machine-readable reason (`error.errors[0].reason`); only a plain word is kept. */
async function reasonOf(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { errors?: Array<{ reason?: unknown }> } };
    const reason = body.error?.errors?.[0]?.reason;
    return typeof reason === 'string' && /^[A-Za-z]{1,64}$/.test(reason) ? reason : '';
  } catch {
    return '';
  }
}
