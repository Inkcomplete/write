// OneDrive storage over Microsoft Graph v1.0, through fetch. Scope Files.ReadWrite.AppFolder:
// the app sees only its own folder, in `Apps` in the writer's OneDrive, named by OneDrive after the app
// (`/me/drive/special/approot`, looked up once and then addressed by its item id). Layout inside it: <book folder> / project.json and
// manuscript|bible|trash|notes/<id>.md, and the picture files (step 7) in images/ and trash/, each
// `<id>.jpg` or `<id>.png`. A book folder is identified by its Graph item id
// (ProjectRef.id), never by its name, so two books with the same title never share a folder.
//
// A picture is at most 4,000,000 bytes, under the 4 MiB simple-upload limit, so it always goes up
// in one PUT (image/jpeg or image/png) with the same conditions as a text; its bytes are never
// decoded as text.
//
// Files are found by path under the book's item id (`/me/drive/items/{book}:/manuscript/x.md`),
// which is direct: what this provider decides is absent was asked for by name, never inferred
// from a listing. Writes are conditional on OneDrive's side (If-Match with the item's eTag;
// creates with conflictBehavior=fail), so another device's change is never overwritten.
//
// App files (settings.json, vault.json) sit at the root of the app folder, beside the book
// folders; only folders count as books, so they never show up as one.
//
// The API details were written from memory of Graph v1.0 (the documentation could not be
// reached); every one is listed in the Task 12 report (and step 3 Task 4's) for a human to check.
import { parsePath, safeFolderName } from './gdriveProvider';
import { SYNCED_FOLDERS, bookExt, syncedFileKind } from '../project/paths';
import type { MicrosoftAuth } from './microsoftAuth';
import { isCopiesFolderName } from '../share/copiesFolder';
import type { ProviderId } from '../store/projectStore';
import {
  AppDataUnavailableError,
  AuthRequiredError,
  byteTimeoutMs,
  checkAppFileName,
  checkPictureWrite,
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

const GRAPH = 'https://graph.microsoft.com/v1.0';
const APPROOT = `${GRAPH}/me/drive/special/approot`;
/** Larger files go through an upload session. */
const SIMPLE_UPLOAD_LIMIT = 4 * 1024 * 1024;
/** Upload-session chunks must be multiples of 320 KiB. */
const CHUNK_BYTES = 10 * 320 * 1024;
const MAX_RETRIES = 4;
const RETRY_AFTER_CAP_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 30_000;
/** How many "Title (n)" names createProject tries before giving up. */
const MAX_NAME_TRIES = 100;

/** The part of MicrosoftAuth the provider uses (a MicrosoftAuth fits). */
export type GraphAuth = Pick<MicrosoftAuth, 'getToken' | 'invalidate'> & {
  hasToken?(): boolean;
  forget?(): void;
  signOut?(): void;
  subscribe?(listener: () => void): () => void;
};

export interface OneDriveOptions {
  /** Backoff wait; tests replace it. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Per-request timeout, body included (default 30 s); a request that takes longer is OfflineError.
   * A request carrying or fetching a picture's bytes gets this plus 1 s per 20 kB (byteTimeoutMs).
   */
  timeoutMs?: number;
  /** The folders listed, read and written (default SYNCED_FOLDERS). Tests give an earlier list to stand in for an older build. */
  folders?: readonly string[];
}

interface GraphItem {
  id: string;
  name: string;
  eTag?: string;
  lastModifiedDateTime: string;
  size?: number;
  folder?: { childCount?: number };
  file?: unknown;
  '@microsoft.graph.downloadUrl'?: string;
}

interface Reply {
  status: number;
  headers: Headers;
  body: ArrayBuffer;
}

interface SendInit {
  headers?: Record<string, string>;
  body?: BodyInit;
  /** false for pre-authenticated URLs (download and upload-session links): no token is sent. */
  auth?: boolean;
  /** Instead of the provider's timeout (a request carrying or fetching a picture's bytes). */
  timeoutMs?: number;
}

/** What an upload sends: the bytes and their media type; `timeoutMs` for a picture's (byteTimeoutMs). */
interface Content {
  bytes: Uint8Array;
  type: string;
  timeoutMs?: number;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A 429 or 5xx: worth running the whole operation again after a wait. */
class RetryableError extends Error {
  constructor(
    reason: string,
    readonly delayMs?: number,
  ) {
    super(reason);
  }
}

/** Any other refusal. The message holds the status and Graph's error code, never the body. */
export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`OneDrive refused the request (${status}${code ? ` ${code}` : ''}).`);
  }
}

const encoder = new TextEncoder();

function decode(body: ArrayBuffer | Uint8Array): string {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(body);
}

function itemUrl(id: string): string {
  return `${GRAPH}/me/drive/items/${encodeURIComponent(id)}`;
}

/** `/items/{id}:/a/b` — each segment encoded. */
function pathUrl(id: string, path: string): string {
  return `${itemUrl(id)}:/${path.split('/').map(encodeURIComponent).join('/')}`;
}

function jsonInit(body: unknown, headers: Record<string, string> = {}): SendInit {
  return { headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

/** A screenplay scene (.fountain) is plain text; a novel scene stays Markdown. */
function mediaType(name: string): string {
  return name.endsWith('.json') ? 'application/json' : bookExt(name) === 'fountain' ? 'text/plain' : 'text/markdown';
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retry-After in whole seconds, capped; undefined when absent. */
function retryAfterMs(headers: Headers): number | undefined {
  const raw = headers.get('Retry-After')?.trim() ?? '';
  return /^\d+$/.test(raw) ? Math.min(Number(raw) * 1000, RETRY_AFTER_CAP_MS) : undefined;
}

/** A body view the fetch API accepts (a copy of the range, so no shared buffer escapes). */
function chunk(bytes: Uint8Array, from: number, to: number): ArrayBuffer {
  return bytes.slice(from, to).buffer;
}

export class OneDriveProvider implements StorageProvider {
  readonly id: ProviderId = 'onedrive';
  private connected = false;
  /** `<book id>/<dir>` → sub-folder id, as last seen. */
  private readonly folders = new Map<string, string>();
  /** Book id → paths this provider wrote, read or listed this session. */
  private readonly seen = new Map<string, Set<string>>();
  /** `<book id>\n<path>` → every content (a text's UTF-8 bytes, or a picture's) sent by a create whose outcome is unknown. */
  private readonly pendingCreates = new Map<string, Uint8Array[]>();
  /** Folder names of createProject calls whose outcome is unknown. */
  private readonly pendingProjects = new Set<string>();
  /** The app folder's item id, once looked up (see appFolderUrl). */
  private appFolderId: string | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private readonly bookFolders: readonly string[];

  readonly appData: AppDataStore = {
    readAppFile: (name) => this.readAppFile(name),
    writeAppFile: (name, text, ifRevision) => this.writeAppFile(name, text, ifRevision),
  };

  constructor(
    private readonly auth: GraphAuth,
    fetchImpl?: typeof fetch,
    options: OneDriveOptions = {},
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
    this.sleep = options.sleep ?? defaultSleep;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.bookFolders = options.folders ?? SYNCED_FOLDERS;
  }

  /** The only place that may show Microsoft's sign-in (it needs the writer's click). */
  async connect(): Promise<void> {
    await this.auth.getToken(true);
    this.connected = true;
  }

  isConnected(): boolean {
    return this.connected;
  }

  /**
   * "Sign in to OneDrive again": forgets the sign-in held for this tab (in memory and in the tab's
   * sessionStorage) and the app folder's id
   * (another account may be chosen), so the next connect() shows Microsoft's account chooser.
   */
  forgetSignIn(): void {
    this.auth.forget?.();
    this.appFolderId = null;
    this.connected = false;
  }

  /** Whether a token is held, so a request now needs no sign-in. */
  hasToken(): boolean {
    return this.auth.hasToken?.() ?? false;
  }

  /** "Sign out in this tab" (see StorageProvider.signOutHere). */
  signOutHere(): void {
    this.auth.signOut?.();
    this.appFolderId = null;
    this.connected = false;
  }

  watchSignIn(listener: () => void): () => void {
    return this.auth.subscribe?.(listener) ?? (() => undefined);
  }

  /**
   * Every folder in the app folder is a book (the app folder is Inkcomplete's alone), but for the
   * folder sharing keeps its Word copies in (step 11, F21): a folder named as that one is
   * ("Shared copies", "Shared copies (2)", …) that holds no project.json is not a book. A book of
   * such a name holds one and is listed; only folders so named cost a request more.
   */
  async listProjects(): Promise<ProjectRef[]> {
    return this.retrying(async () => {
      const items = (await this.inAppFolder((root) => this.children(`${root}/children`), (r) => r === null)) ?? [];
      const books: ProjectRef[] = [];
      for (const folder of items.filter((i) => i.folder)) {
        if (isCopiesFolderName(folder.name) && !(await this.item(`${itemUrl(folder.id)}:/project.json`))) continue;
        books.push({ id: folder.id, title: folder.name });
      }
      return books;
    });
  }

  /**
   * Makes `<title>`, or `<title> (2)`, … when the name is taken, always with conflictBehavior=fail.
   * If an answer is lost, the next call finds its name taken; a folder under that name that is
   * still empty is the one the lost request made, and it is used instead of making another.
   */
  async createProject(title: string): Promise<ProjectRef> {
    const base = safeFolderName(title);
    return this.retrying(async () => {
      for (let n = 1; n <= MAX_NAME_TRIES; n++) {
        const name = n === 1 ? base : `${base} (${n})`;
        const wasPending = this.pendingProjects.has(name);
        this.pendingProjects.add(name);
        const reply = await this.inAppFolder((root) =>
          this.send('POST', `${root}/children`, jsonInit({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }), [409]),
        );
        if (reply.status !== 409) {
          this.pendingProjects.delete(name);
          const folder = this.parse<GraphItem>(reply);
          return { id: folder.id, title: folder.name };
        }
        if (wasPending) {
          const made = await this.inAppFolder((root) => this.item(`${root}:/${encodeURIComponent(name)}`));
          if (made?.folder && (made.folder.childCount ?? 0) === 0) {
            this.pendingProjects.delete(name);
            return { id: made.id, title: made.name };
          }
        }
        this.pendingProjects.delete(name);
      }
      throw new GraphError(409, 'nameAlreadyExists');
    });
  }

  async list(project: ProjectRef): Promise<RemoteFile[]> {
    return this.retrying(async () => {
      await this.checkBook(project);
      const found = new Map<string, GraphItem>();
      const top = await this.children(`${itemUrl(project.id)}/children`);
      if (!top) this.gone(project);
      for (const item of top) {
        if (item.folder && this.bookFolders.includes(item.name)) {
          this.folders.set(`${project.id}/${item.name}`, item.id);
          for (const file of (await this.children(`${itemUrl(item.id)}/children`)) ?? []) {
            const path = `${item.name}/${file.name}`;
            if (file.file && syncedFileKind(path, this.bookFolders) !== null) found.set(path, file);
          }
        } else if (item.file && item.name === 'project.json') {
          found.set(item.name, item);
        }
      }
      // A file this provider knows of that the listing does not show is asked for by path.
      const seen = this.seenIn(project.id);
      for (const path of [...seen]) {
        if (found.has(path)) continue;
        const item = await this.locate(project, path);
        if (item) found.set(path, item);
        else seen.delete(path);
      }
      const files: RemoteFile[] = [];
      for (const [path, item] of found) {
        seen.add(path);
        files.push({ path, revision: this.revisionOf(item), modified: item.lastModifiedDateTime });
      }
      return files;
    });
  }

  /** The metadata is read before the content, so the text is never older than the revision. */
  async read(project: ProjectRef, path: string): Promise<{ text: string; revision: string }> {
    const { bytes, revision } = await this.readFile(project, path, 'text');
    return { text: decode(bytes), revision };
  }

  /**
   * A picture's bytes as stored, never decoded; the download gets the byte timeout for its size.
   * A file over MAX_PICTURE_BYTES (put there by hand) is refused by the item's size, unread.
   */
  async readBytes(project: ProjectRef, path: string): Promise<{ bytes: Uint8Array; revision: string }> {
    return this.readFile(project, path, 'picture');
  }

  private async readFile(project: ProjectRef, path: string, kind: 'text' | 'picture'): Promise<{ bytes: Uint8Array; revision: string }> {
    parsePath(path, this.bookFolders, kind);
    return this.retrying(async () => {
      const item = await this.locate(project, path);
      if (!item) {
        await this.checkBook(project);
        throw new FileMissingError(`No such file: ${path}`);
      }
      const picture = kind === 'picture';
      if (picture && (item.size ?? 0) > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, item.size!);
      const bytes = await this.download(item, picture);
      if (picture && bytes.byteLength > MAX_PICTURE_BYTES) throw new PictureTooLargeError(path, bytes.byteLength);
      this.seenIn(project.id).add(path);
      return { bytes, revision: this.revisionOf(item) };
    });
  }

  /**
   * An update sends If-Match with `ifRevision`, so OneDrive itself refuses it (412) when another
   * device wrote in between. A create sends conflictBehavior=fail (409 when the name exists).
   * If a create's answer is lost, the next create of that path finds the file: when it holds a
   * text this provider sent it is used (and updated to the new text), otherwise it is a conflict.
   */
  async write(
    project: ProjectRef,
    path: string,
    text: string,
    ifRevision: string | null,
  ): Promise<{ revision: string }> {
    const { dir, name } = parsePath(path, this.bookFolders, 'text');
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
    const { dir, name } = parsePath(path, this.bookFolders, 'picture');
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
    return this.retrying(async () => {
      let written: GraphItem;
      if (ifRevision !== null) {
        const current = await this.locate(project, path);
        if (!current) {
          await this.checkBook(project);
          throw new ConflictError(`Revision mismatch for ${path}`);
        }
        if (this.revisionOf(current) !== ifRevision) throw new ConflictError(`Revision mismatch for ${path}`);
        const updated = await this.replace(current.id, content, ifRevision);
        if (!updated) throw new ConflictError(`Revision mismatch for ${path}`);
        written = updated;
      } else {
        written = await this.create(project, key, path, dir, name, content);
      }
      this.pendingCreates.delete(key);
      this.seenIn(project.id).add(path);
      return { revision: this.revisionOf(written) };
    });
  }

  /** Deletes with If-Match (OneDrive keeps it in its recycle bin). A missing path succeeds. */
  async remove(project: ProjectRef, path: string, ifRevision: string): Promise<void> {
    parsePath(path, this.bookFolders);
    return this.retrying(async () => {
      const current = await this.locate(project, path);
      if (!current) {
        await this.checkBook(project);
        this.seenIn(project.id).delete(path);
        return;
      }
      if (this.revisionOf(current) !== ifRevision) throw new ConflictError(`Revision mismatch for ${path}`);
      const reply = await this.send('DELETE', itemUrl(current.id), { headers: { 'If-Match': ifRevision } }, [404, 412]);
      if (reply.status === 412) throw new ConflictError(`Revision mismatch for ${path}`);
      this.seenIn(project.id).delete(path);
    });
  }

  // ---------- app files ----------

  private async readAppFile(name: string): Promise<{ text: string; revision: string } | null> {
    checkAppFileName(name);
    return this.retrying(() =>
      this.appFile(async () => {
        const item = await this.inAppFolder((root) => this.item(`${root}:/${encodeURIComponent(name)}`), (r) => r === null);
        if (!item?.file) return null;
        return { text: decode(await this.download(item)), revision: this.revisionOf(item) };
      }),
    );
  }

  /** Conditional on OneDrive's side, as `write`: If-Match for an update, conflictBehavior=fail for a create. */
  private async writeAppFile(name: string, text: string, ifRevision: string | null): Promise<{ revision: string }> {
    checkAppFileName(name);
    const bytes = encoder.encode(text);
    return this.retrying(() =>
      this.appFile(async () => {
        let written: GraphItem | null;
        if (ifRevision === null) {
          const reply = await this.inAppFolder((root) =>
            this.send(
              'PUT',
              `${root}:/${encodeURIComponent(name)}:/content?${encodeURIComponent('@microsoft.graph.conflictBehavior')}=fail`,
              { headers: { 'Content-Type': mediaType(name) }, body: chunk(bytes, 0, bytes.length) },
              [409],
            ),
          );
          written = reply.status === 409 ? null : this.parse<GraphItem>(reply);
        } else {
          const current = await this.inAppFolder((root) => this.item(`${root}:/${encodeURIComponent(name)}`), (r) => r === null);
          written =
            current?.file && this.revisionOf(current) === ifRevision
              ? await this.replace(current.id, { bytes, type: mediaType(name) }, ifRevision)
              : null;
        }
        if (!written) throw new ConflictError(`Revision mismatch for ${name}`);
        return { revision: this.revisionOf(written) };
      }),
    );
  }

  /** A 403 for an app file: this account may not use the app folder. Signing in again does not help. */
  private async appFile<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof GraphError && error.status === 403) throw new AppDataUnavailableError(error.message);
      throw error;
    }
  }

  // ---------- creates and updates ----------

  private async create(
    project: ProjectRef,
    key: string,
    path: string,
    dir: string | null,
    name: string,
    content: Content,
  ): Promise<GraphItem> {
    const { bytes } = content;
    const earlier = this.pendingCreates.get(key);
    const contents = earlier ?? [];
    if (!contents.some((c) => sameBytes(c, bytes))) contents.push(bytes);
    this.pendingCreates.set(key, contents);
    for (let attempt = 0; attempt < 2; attempt++) {
      const parent = dir === null ? project.id : await this.ensureSubFolder(project, dir);
      const target = `${itemUrl(parent)}:/${encodeURIComponent(name)}:`;
      const result =
        bytes.length <= SIMPLE_UPLOAD_LIMIT
          ? await this.send(
              'PUT',
              `${target}/content?${encodeURIComponent('@microsoft.graph.conflictBehavior')}=fail`,
              { headers: { 'Content-Type': content.type }, body: chunk(bytes, 0, bytes.length), timeoutMs: content.timeoutMs },
              [404, 409],
            )
          : await this.uploadLarge(`${target}/createUploadSession`, 'fail', null, bytes);
      if (result.status === 404) {
        // The folder went away since it was looked up: check the book, then make the folder again.
        this.folders.delete(`${project.id}/${dir}`);
        await this.checkBook(project);
        continue;
      }
      if (result.status !== 409) return this.parse<GraphItem>(result);
      if (!earlier) {
        this.pendingCreates.delete(key);
        throw new ConflictError(`Revision mismatch for ${path}`);
      }
      return this.adopt(project, key, path, content, contents);
    }
    throw new RetryableError('folder keeps disappearing');
  }

  /** The file an earlier create (whose answer was lost) made, compared byte for byte; see `write`. */
  private async adopt(
    project: ProjectRef,
    key: string,
    path: string,
    content: Content,
    contents: Uint8Array[],
  ): Promise<GraphItem> {
    const made = await this.locate(project, path);
    const remote = made ? await this.download(made, content.timeoutMs !== undefined) : null;
    if (made && remote !== null && sameBytes(remote, content.bytes)) return made;
    if (made && remote !== null && contents.some((c) => sameBytes(c, remote))) {
      const updated = await this.replace(made.id, content, this.revisionOf(made));
      if (updated) return updated;
    }
    this.pendingCreates.delete(key);
    throw new ConflictError(`Revision mismatch for ${path}`);
  }

  /** New content for an existing file, only if its eTag is still `eTag`; null on 412 or 404. */
  private async replace(id: string, content: Content, eTag: string): Promise<GraphItem | null> {
    const { bytes } = content;
    const result =
      bytes.length <= SIMPLE_UPLOAD_LIMIT
        ? await this.send(
            'PUT',
            `${itemUrl(id)}/content`,
            { headers: { 'Content-Type': content.type, 'If-Match': eTag }, body: chunk(bytes, 0, bytes.length), timeoutMs: content.timeoutMs },
            [404, 412],
          )
        : await this.uploadLarge(`${itemUrl(id)}/createUploadSession`, 'replace', eTag, bytes);
    if (result.status === 404 || result.status === 412 || result.status === 409) return null;
    return this.parse<GraphItem>(result);
  }

  /**
   * An upload session: the session is created on Graph (with If-Match for an update), then the
   * bytes go in 3.2 MB chunks to its pre-authenticated upload URL, without the token.
   * 404, 409 and 412 are returned to the caller.
   */
  private async uploadLarge(
    sessionUrl: string,
    behaviour: 'fail' | 'replace',
    ifMatch: string | null,
    bytes: Uint8Array,
  ): Promise<Reply> {
    const session = await this.send(
      'POST',
      sessionUrl,
      jsonInit({ item: { '@microsoft.graph.conflictBehavior': behaviour } }, ifMatch ? { 'If-Match': ifMatch } : {}),
      [404, 409, 412],
    );
    if (session.status !== 200) return session;
    const { uploadUrl } = this.parse<{ uploadUrl?: string }>(session);
    if (typeof uploadUrl !== 'string' || !uploadUrl.startsWith('https://')) throw new GraphError(session.status, 'noUploadUrl');
    let reply: Reply | null = null;
    for (let from = 0; from < bytes.length; from += CHUNK_BYTES) {
      const to = Math.min(from + CHUNK_BYTES, bytes.length);
      reply = await this.send(
        'PUT',
        uploadUrl,
        { auth: false, headers: { 'Content-Range': `bytes ${from}-${to - 1}/${bytes.length}` }, body: chunk(bytes, from, to) },
        [404, 409, 412],
      );
      if (reply.status !== 202) break;
    }
    if (!reply || reply.status === 202) throw new RetryableError('upload session did not finish');
    return reply;
  }

  // ---------- folders and lookups ----------

  private async ensureSubFolder(project: ProjectRef, dir: string): Promise<string> {
    const key = `${project.id}/${dir}`;
    const cached = this.folders.get(key);
    if (cached) return cached;
    let folder = await this.item(pathUrl(project.id, dir));
    if (!folder) {
      const reply = await this.send(
        'POST',
        `${itemUrl(project.id)}/children`,
        jsonInit({ name: dir, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
        [404, 409],
      );
      if (reply.status === 404) this.gone(project);
      folder = reply.status === 409 ? await this.item(pathUrl(project.id, dir)) : this.parse<GraphItem>(reply);
    }
    if (!folder?.folder) throw new GraphError(409, 'notAFolder');
    this.folders.set(key, folder.id);
    return folder.id;
  }

  /** Throws RemoteGoneError unless the book folder exists. */
  private async checkBook(project: ProjectRef): Promise<void> {
    const folder = await this.item(itemUrl(project.id));
    if (!folder?.folder) this.gone(project);
  }

  private gone(project: ProjectRef): never {
    for (const key of [...this.folders.keys()]) if (key.startsWith(`${project.id}/`)) this.folders.delete(key);
    throw new RemoteGoneError(`The book folder for ${project.title} is no longer in OneDrive.`);
  }

  /** The file at `path` in the book, asked for by path; null when there is none. */
  private async locate(project: ProjectRef, path: string): Promise<GraphItem | null> {
    const item = await this.item(pathUrl(project.id, path));
    return item?.file ? item : null;
  }

  /**
   * The app folder's address by item id. It is looked up once with a plain GET of
   * special/approot, which also makes the folder on an account that has none yet; writes are then
   * addressed by id (a personal OneDrive answered 400 invalidRequest to a POST under the special
   * path).
   */
  private async appFolderUrl(fresh = false): Promise<string> {
    if (fresh || !this.appFolderId) {
      const folder = await this.item(APPROOT);
      if (!folder) throw new GraphError(404, 'itemNotFound');
      this.appFolderId = folder.id;
    }
    return itemUrl(this.appFolderId);
  }

  /**
   * Runs `op` in the app folder. When the id was remembered from before and `op` finds nothing
   * there (`missed`, or a 404), the folder may have been made again: it is looked up once more,
   * and `op` runs again only if its id changed.
   */
  private async inAppFolder<T>(op: (root: string) => Promise<T>, missed: (result: T) => boolean = () => false): Promise<T> {
    const remembered = this.appFolderId !== null;
    let first: { result: T } | { error: unknown };
    try {
      first = { result: await op(await this.appFolderUrl()) };
    } catch (error) {
      first = { error };
    }
    const miss = 'result' in first ? missed(first.result) : first.error instanceof GraphError && first.error.status === 404;
    if (remembered && miss) {
      const before = this.appFolderId;
      await this.appFolderUrl(true);
      if (this.appFolderId !== before) return op(await this.appFolderUrl());
    }
    if ('error' in first) throw first.error;
    return first.result;
  }

  private async item(url: string): Promise<GraphItem | null> {
    const reply = await this.send('GET', url, {}, [404]);
    return reply.status === 404 ? null : this.parse<GraphItem>(reply);
  }

  /** Every page of a children listing; null when the folder is gone. */
  private async children(url: string): Promise<GraphItem[] | null> {
    const items: GraphItem[] = [];
    let next: string | undefined = url;
    while (next) {
      const reply = await this.send('GET', next, {}, [404]);
      if (reply.status === 404) return null;
      const page = this.parse<{ value?: GraphItem[]; '@odata.nextLink'?: string }>(reply);
      items.push(...(page.value ?? []));
      next = page['@odata.nextLink'];
      // The token is only ever sent to Graph.
      if (next && !next.startsWith(`${GRAPH}/`)) throw new GraphError(reply.status, 'unexpectedNextLink');
    }
    return items;
  }

  /**
   * The file's bytes, through its pre-authenticated https download URL (no token is sent there),
   * else /content. `picture`: the download gets the byte timeout for the item's size (F4).
   */
  private async download(item: GraphItem, picture = false): Promise<Uint8Array> {
    if (item.size === 0) return new Uint8Array();
    const given = item['@microsoft.graph.downloadUrl'];
    // Only an https link is used; anything else is read through Graph itself.
    const link = typeof given === 'string' && given.startsWith('https://') ? given : null;
    const timeoutMs = picture ? byteTimeoutMs(item.size ?? MAX_PICTURE_BYTES, this.timeoutMs) : undefined;
    const reply = link
      ? await this.send('GET', link, { auth: false, timeoutMs }, [404, 410])
      : await this.send('GET', `${itemUrl(item.id)}/content`, { timeoutMs }, [404, 410]);
    // Changed or removed since its metadata was read: look it up again.
    if (reply.status === 404 || reply.status === 410) throw new RetryableError('download link out of date');
    return new Uint8Array(reply.body);
  }

  private revisionOf(item: GraphItem): string {
    if (!item.eTag) throw new GraphError(200, 'noETag');
    return item.eTag;
  }

  private seenIn(bookId: string): Set<string> {
    let paths = this.seen.get(bookId);
    if (!paths) {
      paths = new Set();
      this.seen.set(bookId, paths);
    }
    return paths;
  }

  // ---------- HTTP ----------

  /**
   * Runs a whole operation again after a 429 or 5xx, waiting as Retry-After says (capped at 60 s)
   * or else 1 s, 2 s, 4 s, 8 s (plus a little jitter), then gives up with OfflineError. Re-running
   * the whole operation means every write looks the file up again first.
   */
  private async retrying<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof RetryableError)) throw error;
        if (attempt >= MAX_RETRIES) throw new OfflineError('OneDrive is not answering. Try again later.');
        await this.sleep(error.delayMs ?? 1000 * 2 ** attempt + Math.floor(Math.random() * 250));
      }
    }
  }

  private parse<T>(reply: Reply): T {
    try {
      return JSON.parse(decode(reply.body)) as T;
    } catch {
      throw new OfflineError('OneDrive’s answer could not be read.');
    }
  }

  /**
   * One request, with the access token in the Authorization header (never in the URL) unless it
   * goes to a pre-authenticated link. The whole answer, body included, must arrive within the
   * timeout (OfflineError). A 401 invalidates the token and tries once more with a new one; a
   * second 401 is AuthRequiredError. Statuses in `allow` are returned to the caller.
   */
  private async send(method: string, url: string, init: SendInit, allow: number[] = []): Promise<Reply> {
    const withToken = init.auth !== false;
    for (let attempt = 0; ; attempt++) {
      const headers = { ...init.headers };
      if (withToken) headers.Authorization = `Bearer ${await this.auth.getToken(false)}`;
      const reply = await this.fetchWithTimeout(url, { method, headers, body: init.body }, init.timeoutMs ?? this.timeoutMs);
      if ((reply.status >= 200 && reply.status < 300) || allow.includes(reply.status)) return reply;
      if (reply.status === 401 && withToken) {
        this.auth.invalidate();
        if (attempt === 0) continue;
        throw new AuthRequiredError('OneDrive needs you to sign in again.');
      }
      throw this.failure(reply);
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Reply> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new OfflineError('OneDrive did not answer in time.'));
      }, timeoutMs);
    });
    const request = (async (): Promise<Reply> => {
      const response = await this.fetchImpl(url, { ...init, signal: controller.signal });
      return { status: response.status, headers: response.headers, body: await response.arrayBuffer() };
    })();
    request.catch(() => undefined); // its rejection after a timeout is expected
    try {
      return await Promise.race([request, timedOut]);
    } catch (error) {
      if (error instanceof OfflineError) throw error;
      // fetch itself failing, or the body being cut off on the way.
      throw new OfflineError('OneDrive could not be reached.');
    } finally {
      clearTimeout(timer);
    }
  }

  /** The provider error for a failed response (401 is handled in `send`). */
  private failure(reply: Reply): Error {
    const status = reply.status;
    if (status === 429 || (status >= 500 && status !== 507)) return new RetryableError(String(status), retryAfterMs(reply.headers));
    if (status === 401) return new AuthRequiredError('OneDrive needs permission to keep saving.');
    // 403: this account may not use the app folder (work and school accounts): signing in again does not help.
    return new GraphError(status, codeOf(reply.body));
  }
}

/** Graph's error code (`error.code`); only a plain word is kept. */
function codeOf(body: ArrayBuffer): string {
  try {
    const code = (JSON.parse(decode(body)) as { error?: { code?: unknown } }).error?.code;
    return typeof code === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(code) ? code : '';
  } catch {
    return '';
  }
}
