// In-memory stand-in for the parts of the Google Drive REST v3 API that GDriveProvider uses.
// It is deliberately strict: unknown query parameters, unknown `fields`, `q` syntax it does not
// know, a missing or stale Authorization header, wrong content types and malformed multipart
// bodies are all refused, so a mistake in the provider shows up as a test failure.
//
// Behaviours mimicked (from memory of Drive v3, see the Task 9 report):
// - every content change gives a new `headRevisionId` and a later `modifiedTime`;
// - folders have no headRevisionId, size or md5Checksum;
// - a file inside a trashed folder reads as trashed too;
// - `files.list` returns at most 100 files per page here (fewer than `pageSize`), with
//   `nextPageToken` while more remain; a page token only works with the same `q`;
// - `files/generateIds?count=n&space=drive` hands out ids a create may use as `id`; a create
//   with an id that already exists answers 409, one that was never handed out answers 400;
// - errors carry `{ error: { code, message, errors: [{ domain, reason, message }] } }`;
// - the hidden app-data folder: `'appDataFolder'` is accepted as its alias in `q` and in
//   `parents`; files.list sees only one space, `spaces=drive` (the default) or
//   `spaces=appDataFolder`; without the drive.appdata scope (`appDataAllowed = false`) every
//   request that touches it answers 403 insufficientPermissions.
//
// For sharing (step 11, plan Task 10, preflight F18), still strict:
// - a create whose metadata `mimeType` is the Google Docs type and whose media is a Word file is
//   stored as a Google Doc (no content to download; what it was made from is kept for tests);
//   any other conversion is still refused, so the sync provider's tests keep guarding against a
//   book file being converted; a client-chosen id is not taken for a Google Doc;
// - such a create is multipart up to 5,000,000 bytes of media, or resumable: a first request
//   with the metadata and `X-Upload-Content-Type` / `X-Upload-Content-Length` answers a session
//   address in `Location`, and one PUT of the bytes to it makes the file;
// - `about?fields=importFormats,maxImportSizes` (fields is required, as in Drive);
// - `webViewLink` is a known field; uploads may carry `appProperties`;
// - permissions: only "anyone with the link" as reader or commenter, not discoverable, can be
//   made (its id is `anyoneWithLink`), changed between those two roles, deleted and listed;
// - a Word file sent onto a Google Doc (media or resumable) replaces what it was made from.
// It runs in Node and in the browser (no Node-only APIs), so Playwright can use it too.

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DOC_MIME = 'application/vnd.google-apps.document';
export const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** Media larger than this is not taken in a multipart upload of a copy to convert (Google's guide: 5 MB, from memory). */
export const MULTIPART_LIMIT = 5_000_000;
/** The id Drive gives the "anyone with the link" permission (from memory). */
export const ANYONE_PERMISSION_ID = 'anyoneWithLink';
const OWNER_PERMISSION_ID = 'fake-owner-permission';
/** The real id of "My Drive"; `'root'` is accepted as its alias in `q` and in `parents`. */
export const MY_DRIVE_ID = 'my-drive-root';
/** The real id of the hidden app-data folder; `'appDataFolder'` is its alias. */
export const APP_DATA_ID = 'app-data-folder-root';

export interface FakeDriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  /** null for folders. */
  content: Uint8Array | null;
  headRevisionId: string | null;
  modifiedTime: string;
  createdTime: string;
  trashed: boolean;
  appProperties: Record<string, string>;
  /** A Google Doc only: the Word bytes it was made from (it has no content of its own to download). */
  importedFrom?: Uint8Array;
}

export interface FakePermission {
  id: string;
  type: 'anyone';
  role: 'reader' | 'commenter';
  allowFileDiscovery: boolean;
}

export interface RecordedRequest {
  method: string;
  url: string;
  authorization: string | null;
  contentType: string | null;
}

export interface FakeDriveAuth {
  getToken(interactive: boolean): Promise<string>;
  invalidate(): void;
}

const API = 'https://www.googleapis.com/drive/v3/files';
const ABOUT = 'https://www.googleapis.com/drive/v3/about';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const PAGE_LIMIT = 100;
const FILE_FIELDS = new Set([
  'kind',
  'id',
  'name',
  'mimeType',
  'parents',
  'headRevisionId',
  'modifiedTime',
  'createdTime',
  'trashed',
  'size',
  'md5Checksum',
  'appProperties',
  'webViewLink',
]);

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
  }
}

function bad(message: string): never {
  throw new HttpError(400, 'badRequest', message);
}

function errorResponse(status: number, reason: string, message: string): Response {
  return new Response(
    JSON.stringify({
      error: { code: status, message, errors: [{ domain: 'global', reason, message }] },
    }),
    { status, headers: { 'Content-Type': 'application/json; charset=UTF-8' } },
  );
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  });
}

/** Stand-in for md5 (the fake only needs "changes when the bytes change"). */
function checksum(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const b of bytes) {
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ b, 0x5bd1e995) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).repeat(2);
}

// ---------- fields ----------

interface FieldSpec {
  top: Set<string>;
  files: Set<string> | null;
}

function parseFields(raw: string | null, list: boolean): FieldSpec | null {
  if (raw === null) return null;
  const spec: FieldSpec = { top: new Set(), files: null };
  let rest = raw;
  if (list) {
    const match = /files\(([^()]*)\)/.exec(rest);
    if (match) {
      spec.files = new Set(match[1]!.split(',').map((f) => f.trim()));
      rest = rest.replace(match[0], 'files');
    }
  }
  for (const part of rest.split(',').map((f) => f.trim())) {
    if (part === '') bad(`Invalid field selection ${raw}`);
    spec.top.add(part);
  }
  const known = list
    ? new Set(['nextPageToken', 'files', 'kind', 'incompleteSearch'])
    : FILE_FIELDS;
  for (const f of spec.top) if (!known.has(f)) bad(`Invalid field selection ${f}`);
  for (const f of spec.files ?? []) if (!FILE_FIELDS.has(f)) bad(`Invalid field selection ${f}`);
  if (list && spec.top.has('files') && !spec.files) bad('Use files(...) to choose file fields');
  return spec;
}

// ---------- q ----------

type Token =
  | { kind: 'str'; value: string }
  | { kind: 'word'; value: string }
  | { kind: 'sym'; value: string };

function tokenize(q: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < q.length) {
    const c = q[i]!;
    if (c === ' ') {
      i++;
    } else if (c === "'") {
      let value = '';
      i++;
      for (;;) {
        if (i >= q.length) bad('Unterminated string in q');
        const d = q[i]!;
        if (d === '\\') {
          const e = q[i + 1];
          if (e !== "'" && e !== '\\') bad('Invalid escape in q');
          value += e;
          i += 2;
        } else if (d === "'") {
          i++;
          break;
        } else {
          value += d;
          i++;
        }
      }
      tokens.push({ kind: 'str', value });
    } else if (c === '!' && q[i + 1] === '=') {
      tokens.push({ kind: 'sym', value: '!=' });
      i += 2;
    } else if ('()={}'.includes(c)) {
      tokens.push({ kind: 'sym', value: c });
      i++;
    } else if (/[A-Za-z]/.test(c)) {
      let value = '';
      while (i < q.length && /[A-Za-z]/.test(q[i]!)) value += q[i++];
      tokens.push({ kind: 'word', value });
    } else {
      bad(`Invalid character in q: ${c}`);
    }
  }
  return tokens;
}

type Predicate = (file: FakeDriveFile) => boolean;

function parseQuery(q: string, isTrashed: (f: FakeDriveFile) => boolean): Predicate {
  const tokens = tokenize(q);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => {
    const t = tokens[pos++];
    if (!t) bad('Unexpected end of q');
    return t;
  };
  const expect = (kind: Token['kind'], value?: string): Token => {
    const t = next();
    if (t.kind !== kind || (value !== undefined && t.value !== value))
      bad(`Unexpected ${t.value} in q`);
    return t;
  };
  const isWord = (t: Token | undefined, value: string) => t?.kind === 'word' && t.value === value;

  function expr(): Predicate {
    const parts = [term()];
    while (isWord(peek(), 'or')) {
      pos++;
      parts.push(term());
    }
    return (f) => parts.some((p) => p(f));
  }
  function term(): Predicate {
    const parts = [factor()];
    while (isWord(peek(), 'and')) {
      pos++;
      parts.push(factor());
    }
    return (f) => parts.every((p) => p(f));
  }
  function factor(): Predicate {
    const t = next();
    if (t.kind === 'sym' && t.value === '(') {
      const inner = expr();
      expect('sym', ')');
      return inner;
    }
    if (t.kind === 'word' && t.value === 'not') {
      const inner = factor();
      return (f) => !inner(f);
    }
    if (t.kind === 'str') {
      expect('word', 'in');
      expect('word', 'parents');
      const id = t.value === 'root' ? MY_DRIVE_ID : t.value === 'appDataFolder' ? APP_DATA_ID : t.value;
      return (f) => f.parents.includes(id);
    }
    if (t.kind === 'word' && (t.value === 'name' || t.value === 'mimeType')) {
      const op = expect('sym').value;
      if (op !== '=' && op !== '!=') bad(`Invalid operator ${op} for ${t.value}`);
      const value = expect('str').value;
      const field = t.value as 'name' | 'mimeType';
      return (f) => (f[field] === value) === (op === '=');
    }
    if (t.kind === 'word' && t.value === 'trashed') {
      const op = expect('sym').value;
      if (op !== '=' && op !== '!=') bad(`Invalid operator ${op} for trashed`);
      const word = expect('word').value;
      if (word !== 'true' && word !== 'false') bad('trashed takes true or false');
      const want = (word === 'true') === (op === '=');
      return (f) => isTrashed(f) === want;
    }
    if (t.kind === 'word' && t.value === 'appProperties') {
      expect('word', 'has');
      expect('sym', '{');
      expect('word', 'key');
      expect('sym', '=');
      const key = expect('str').value;
      expect('word', 'and');
      expect('word', 'value');
      expect('sym', '=');
      const value = expect('str').value;
      expect('sym', '}');
      return (f) => f.appProperties[key] === value;
    }
    bad(`Unsupported q term ${t.value}`);
  }

  const predicate = expr();
  if (pos !== tokens.length) bad('Trailing input in q');
  return predicate;
}

// ---------- multipart ----------

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function parsePartHeaders(raw: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of raw.split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) bad('Malformed multipart part header');
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return headers;
}

/** multipart/related with exactly two parts: JSON metadata, then the media. */
function parseMultipart(
  body: Uint8Array,
  contentType: string,
): { metadata: unknown; media: Uint8Array; mediaType: string } {
  const match = /^multipart\/related;\s*boundary=("?)([^";]+)\1$/i.exec(contentType);
  if (!match) bad('Expected Content-Type multipart/related with a boundary');
  const boundary = match[2]!;
  const delimiter = encoder.encode(`--${boundary}`);
  const crlf = encoder.encode('\r\n');
  const parts: Uint8Array[] = [];
  if (indexOf(body, delimiter, 0) !== 0) bad('Multipart body must start with the boundary');
  let pos = delimiter.length;
  for (;;) {
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) {
      const after = pos + 2;
      if (
        after !== body.length &&
        !(after + 2 === body.length && body[after] === 0x0d && body[after + 1] === 0x0a)
      ) {
        bad('Unexpected data after the closing boundary');
      }
      break;
    }
    if (body[pos] !== 0x0d || body[pos + 1] !== 0x0a) bad('Boundary must be followed by CRLF');
    pos += 2;
    const end = indexOf(body, encoder.encode(`\r\n--${boundary}`), pos);
    if (end < 0) bad('Missing closing boundary');
    parts.push(body.slice(pos, end));
    pos = end + crlf.length + delimiter.length;
  }
  if (parts.length !== 2) bad('Multipart upload needs exactly two parts');
  const split = (part: Uint8Array) => {
    const sep = indexOf(part, encoder.encode('\r\n\r\n'), 0);
    if (sep < 0) bad('Multipart part has no header block');
    return {
      headers: parsePartHeaders(decoder.decode(part.slice(0, sep))),
      body: part.slice(sep + 4),
    };
  };
  const meta = split(parts[0]!);
  const media = split(parts[1]!);
  if (!/^application\/json(;\s*charset=utf-8)?$/i.test(meta.headers.get('content-type') ?? '')) {
    bad('First multipart part must be application/json');
  }
  const mediaType = media.headers.get('content-type');
  if (!mediaType) bad('Media part needs a Content-Type');
  let metadata: unknown;
  try {
    metadata = JSON.parse(decoder.decode(meta.body));
  } catch {
    bad('Metadata part is not JSON');
  }
  return { metadata, media: media.body, mediaType };
}

// ---------- the fake ----------

export interface FakeDrive {
  fetch: typeof fetch;
  files: Map<string, FakeDriveFile>;
  requests: RecordedRequest[];
  /** Every token issued so far stops working (the next request with one gets 401). */
  expireTokens(): void;
  /**
   * The next `times` requests answer `status` (403 uses `reason`, default userRateLimitExceeded),
   * with a `Retry-After` header when `retryAfterSeconds` is given.
   */
  failWith(status: number, times: number, reason?: string, retryAfterSeconds?: number): void;
  /** The next `times` requests fail as a network error (fetch rejects with TypeError). */
  failNetwork(times: number): void;
  /** Runs once, after the next request of `method` to a URL containing `urlPart` has been handled. */
  afterRequest(method: string, urlPart: string, hook: () => void): void;
  /** When true, upload responses leave out headRevisionId (files.get still has it). */
  omitRevisionInUploadResponses: boolean;
  /** When true, files and folders created through the API stay invisible to files.list (search lag). */
  hideNewFilesFromSearch: boolean;
  /** When set, files/generateIds answers this status (as if the endpoint were wrong). */
  generateIdsStatus: number | null;
  /** When true, a create that carries an `id` answers 400. */
  rejectClientIds: boolean;
  /** When false (the drive.appdata scope was not granted), the app-data folder answers 403. */
  appDataAllowed: boolean;
  /** What `about` answers; a test may change it. */
  about: { importFormats: Record<string, string[]>; maxImportSizes: Record<string, string> };
  /** When true, making an "anyone with the link" permission answers 403 publishOutNotPermitted (a domain that forbids it). */
  blockAnyoneLinks: boolean;
  /** When true, a Word file sent onto a Google Doc answers 400 (Drive would not replace it in place). */
  refuseDocUpdate: boolean;
  /** When true, a Word upload to convert answers 400 (Google could not import it). */
  refuseImport: boolean;
  /** The permissions made on a file through the API (the owner's own is not among them). */
  permissionsOf(id: string): FakePermission[];
  /** A Google Doc's Word bytes as last uploaded (a copy). */
  importedBytesOf(id: string): Uint8Array;
  /** Test setup: `count` people the owner shared the file with by name; permissions.list gives 100 a page, the "anyone" one last. */
  addReaders(id: string, count: number): void;
  /** Test reading: whether the file is in the app-data folder. */
  inAppData(file: FakeDriveFile): boolean;
  /** Ends the search lag: every file becomes visible to files.list. */
  catchUpSearch(): void;
  /** A valid access token. */
  issueToken(): string;
  /** A GoogleAuth stand-in that caches one token until invalidate(). */
  auth(): FakeDriveAuth & { interactiveCalls: number; invalidations: number };
  /** Test setup: put a file straight into the store (`content`: its text, or its bytes as they are). */
  addFile(
    file: Partial<FakeDriveFile> & { name: string; parents: string[] },
    content?: string | Uint8Array,
  ): FakeDriveFile;
  /** Test setup: change a file's content as another app would. */
  setContent(id: string, text: string): void;
  isTrashed(file: FakeDriveFile): boolean;
  textOf(id: string): string;
  /** A file's bytes exactly as stored (a copy). */
  bytesOf(id: string): Uint8Array;
}

export function fakeDrive(): FakeDrive {
  const files = new Map<string, FakeDriveFile>();
  const requests: RecordedRequest[] = [];
  const validTokens = new Set<string>();
  let tokenCounter = 0;
  let idCounter = 0;
  let revCounter = 0;
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  let failures: { status: number; times: number; reason: string; retryAfter?: number } | null =
    null;
  const issuedIds = new Set<string>();
  const hiddenFromSearch = new Set<string>();
  let networkFailures = 0;
  const hooks: Array<{ method: string; urlPart: string; hook: () => void }> = [];
  const permissions = new Map<string, FakePermission[]>();
  const readers = new Map<string, number>();
  interface UploadSession {
    type: string;
    length: number;
    fields: Set<string> | null;
    /** A new Google Doc with this metadata, or new bytes for the Doc with this id. */
    create?: { name: string; parents: string[]; appProperties: Record<string, string> };
    update?: string;
  }
  const sessions = new Map<string, UploadSession>();
  let sessionCounter = 0;

  const now = () => new Date((clock += 1)).toISOString();
  const newId = () => `f${(++idCounter).toString(36).padStart(6, '0')}x`;
  const newRev = () => `0B${(++revCounter).toString(36)}rev`;

  function isTrashed(file: FakeDriveFile): boolean {
    const seen = new Set<string>();
    let current: FakeDriveFile | undefined = file;
    while (current && !seen.has(current.id)) {
      if (current.trashed) return true;
      seen.add(current.id);
      current = current.parents.map((p) => files.get(p)).find((p) => p !== undefined);
    }
    return false;
  }

  function inAppData(file: FakeDriveFile): boolean {
    const seen = new Set<string>();
    let current: FakeDriveFile | undefined = file;
    while (current && !seen.has(current.id)) {
      if (current.parents.includes(APP_DATA_ID)) return true;
      seen.add(current.id);
      current = current.parents.map((p) => files.get(p)).find((p) => p !== undefined);
    }
    return false;
  }

  function checkAppData(touches: boolean): void {
    if (touches && !drive.appDataAllowed) {
      throw new HttpError(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.');
    }
  }

  function setBytes(file: FakeDriveFile, bytes: Uint8Array) {
    file.content = bytes;
    file.headRevisionId = newRev();
    file.modifiedTime = now();
  }

  function addFile(
    partial: Partial<FakeDriveFile> & { name: string; parents: string[] },
    content?: string | Uint8Array,
  ): FakeDriveFile {
    const time = now();
    const isFolder = partial.mimeType === FOLDER_MIME;
    const file: FakeDriveFile = {
      id: partial.id ?? newId(),
      mimeType: 'text/markdown',
      content: isFolder ? null : typeof content === 'string' || content === undefined ? encoder.encode(content ?? '') : content.slice(),
      headRevisionId: isFolder ? null : newRev(),
      modifiedTime: time,
      createdTime: time,
      trashed: false,
      appProperties: {},
      ...partial,
    };
    files.set(file.id, file);
    return file;
  }

  function project(file: FakeDriveFile, fields: Set<string> | null): Record<string, unknown> {
    const isFolder = file.mimeType === FOLDER_MIME;
    const all: Record<string, unknown> = {
      kind: 'drive#file',
      webViewLink: isFolder
        ? `https://drive.google.com/drive/folders/${file.id}`
        : file.mimeType === DOC_MIME
          ? `https://docs.google.com/document/d/${file.id}/edit?usp=drivesdk`
          : `https://drive.google.com/file/d/${file.id}/view?usp=drivesdk`,
      id: file.id,
      name: file.name,
      mimeType: file.mimeType,
      parents: [...file.parents],
      modifiedTime: file.modifiedTime,
      createdTime: file.createdTime,
      trashed: isTrashed(file),
      appProperties: { ...file.appProperties },
    };
    if (!isFolder && file.content) {
      if (file.headRevisionId) all.headRevisionId = file.headRevisionId;
      all.size = String(file.content.byteLength);
      all.md5Checksum = checksum(file.content);
    }
    const chosen = fields ?? new Set(['kind', 'id', 'name', 'mimeType']);
    return Object.fromEntries(Object.entries(all).filter(([k]) => chosen.has(k)));
  }

  function allowParams(url: URL, allowed: string[]) {
    for (const key of url.searchParams.keys()) {
      if (!allowed.includes(key)) bad(`Unknown parameter ${key}`);
    }
    for (const key of allowed)
      if (url.searchParams.getAll(key).length > 1) bad(`Repeated parameter ${key}`);
  }

  function getFile(id: string): FakeDriveFile {
    const file = files.get(id);
    if (!file) throw new HttpError(404, 'notFound', `File not found: ${id}.`);
    return file;
  }

  function checkContentType(request: Request, pattern: RegExp, what: string): string {
    const type = request.headers.get('content-type') ?? '';
    if (!pattern.test(type)) bad(`Expected Content-Type ${what}, got ${type || 'none'}`);
    return type;
  }

  async function bytesOf(request: Request): Promise<Uint8Array> {
    return new Uint8Array(await request.arrayBuffer());
  }

  function checkMetadata(raw: unknown, allowed: string[]): Record<string, unknown> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
      bad('Metadata must be an object');
    const meta = raw as Record<string, unknown>;
    for (const key of Object.keys(meta))
      if (!allowed.includes(key)) bad(`Unknown metadata field ${key}`);
    if ('name' in meta && (typeof meta.name !== 'string' || meta.name === ''))
      bad('name must be a non-empty string');
    if ('parents' in meta) {
      const parents = meta.parents;
      if (!Array.isArray(parents) || parents.length !== 1 || typeof parents[0] !== 'string') {
        bad('parents must be an array with one id');
      }
      const parent = parents[0] === 'root' ? MY_DRIVE_ID : parents[0] === 'appDataFolder' ? APP_DATA_ID : parents[0];
      checkAppData(parent === APP_DATA_ID);
      if (parent !== MY_DRIVE_ID && parent !== APP_DATA_ID) {
        const folder = getFile(parent);
        if (folder.mimeType !== FOLDER_MIME) bad('Parent is not a folder');
      }
      meta.parents = [parent];
    }
    if ('appProperties' in meta) {
      const props = meta.appProperties;
      if (typeof props !== 'object' || props === null) bad('appProperties must be an object');
      for (const v of Object.values(props))
        if (typeof v !== 'string') bad('appProperties values are strings');
    }
    return meta;
  }

  /** The `id` a create asked for, checked; undefined when none was given. */
  function clientId(meta: Record<string, unknown>): string | undefined {
    if (!('id' in meta)) return undefined;
    const id = meta.id;
    if (drive.rejectClientIds) bad('Client ids are not accepted');
    if (typeof id !== 'string' || !issuedIds.has(id)) bad('The provided file ID is not usable.');
    if (files.has(id)) {
      throw new HttpError(409, 'duplicate', 'A file already exists with the provided ID.');
    }
    return id;
  }

  function created(file: FakeDriveFile): FakeDriveFile {
    if (drive.hideNewFilesFromSearch) hiddenFromSearch.add(file.id);
    return file;
  }

  /** The metadata of a Word upload that becomes a Google Doc, checked. */
  function docMetadata(raw: unknown, mediaType: string, length: number): { name: string; parents: string[]; appProperties: Record<string, string> } {
    const meta = checkMetadata(raw, ['id', 'name', 'mimeType', 'parents', 'appProperties']);
    if (meta.mimeType !== DOC_MIME || mediaType !== WORD_MIME) bad('Uploads must not convert to Google formats');
    if ('id' in meta) bad('Generated IDs are not supported for Docs Editors formats');
    if (typeof meta.name !== 'string') bad('name is required');
    if (!meta.parents) bad('This fake requires parents for uploads');
    if (!(drive.about.importFormats[WORD_MIME] ?? []).includes(DOC_MIME)) bad('This format cannot be imported');
    const limit = Number(drive.about.maxImportSizes[DOC_MIME] ?? Infinity);
    if (length > limit) bad('The file is too large to import');
    if (drive.refuseImport) bad('The file could not be imported');
    return { name: meta.name, parents: meta.parents as string[], appProperties: (meta.appProperties as Record<string, string> | undefined) ?? {} };
  }

  function makeDoc(meta: { name: string; parents: string[]; appProperties: Record<string, string> }, media: Uint8Array): FakeDriveFile {
    const file = created(addFile({ name: meta.name, mimeType: DOC_MIME, parents: meta.parents, appProperties: { ...meta.appProperties } }));
    file.content = null;
    file.headRevisionId = null;
    file.importedFrom = media.slice();
    return file;
  }

  function replaceDoc(file: FakeDriveFile, media: Uint8Array): void {
    file.importedFrom = media.slice();
    file.modifiedTime = now();
  }

  /** The declared type and length of a resumable upload, checked. */
  function uploadHeaders(request: Request): { type: string; length: number } {
    const type = request.headers.get('x-upload-content-type');
    const length = Number(request.headers.get('x-upload-content-length') ?? 'none');
    if (!type) bad('A resumable upload needs X-Upload-Content-Type');
    if (!Number.isInteger(length) || length < 0) bad('A resumable upload needs X-Upload-Content-Length');
    return { type, length };
  }

  function startSession(session: UploadSession): Response {
    const id = `fake-upload-session-${++sessionCounter}`;
    sessions.set(id, session);
    return new Response(null, { status: 200, headers: { Location: `${UPLOAD}?uploadType=resumable&upload_id=${id}` } });
  }

  async function jsonBody(request: Request): Promise<unknown> {
    checkContentType(request, /^application\/json(;\s*charset=utf-8)?$/i, 'application/json');
    try {
      return JSON.parse(decoder.decode(await bytesOf(request)));
    } catch {
      bad('Body is not JSON');
    }
  }

  const ROLES = ['reader', 'commenter'];

  /** permissions.create / list / update / delete, for "anyone with the link" only. */
  async function permissionRoute(request: Request, url: URL, fileId: string, permissionId: string | null): Promise<Response> {
    const method = request.method;
    const file = getFile(fileId);
    checkAppData(inAppData(file));
    const held = permissions.get(file.id) ?? [];
    const fieldsOf = (known: string[]): Set<string> => {
      const raw = url.searchParams.get('fields');
      const chosen = new Set((raw ?? 'id,type,role').split(',').map((f) => f.trim()));
      for (const f of chosen) if (!known.includes(f)) bad(`Invalid field selection ${f}`);
      return chosen;
    };
    const pick = (p: Record<string, unknown>, chosen: Set<string>) => Object.fromEntries(Object.entries(p).filter(([k]) => chosen.has(k)));
    if (permissionId === null && method === 'GET') {
      allowParams(url, ['fields', 'pageToken']);
      const match = /^(?:nextPageToken,)?permissions\(([^()]*)\)$/.exec(url.searchParams.get('fields') ?? '');
      if (!match) bad('This fake requires fields=permissions(...) for permissions.list');
      const chosen = new Set(match[1]!.split(',').map((f) => f.trim()));
      for (const f of chosen) if (!['id', 'type', 'role', 'allowFileDiscovery'].includes(f)) bad(`Invalid field selection ${f}`);
      const people = Array.from({ length: readers.get(file.id) ?? 0 }, (_, i) => ({ id: `fake-reader-${i + 1}`, type: 'user', role: 'reader' }));
      const all: Array<Record<string, unknown>> = [{ id: OWNER_PERMISSION_ID, type: 'user', role: 'owner' }, ...people, ...held.map((p) => ({ ...p }))];
      const token = url.searchParams.get('pageToken');
      const offset = token === null ? 0 : Number(/^fake-permissions-page-(\d+)$/.exec(token)?.[1] ?? NaN);
      if (!Number.isInteger(offset)) bad('Invalid pageToken');
      const end = offset + PAGE_LIMIT;
      return json({ permissions: all.slice(offset, end).map((p) => pick(p, chosen)), ...(end < all.length ? { nextPageToken: `fake-permissions-page-${end}` } : {}) });
    }
    if (permissionId === null && method === 'POST') {
      allowParams(url, ['fields']);
      const chosen = fieldsOf(['id', 'type', 'role']);
      const body = await jsonBody(request);
      if (typeof body !== 'object' || body === null || Array.isArray(body)) bad('A permission must be an object');
      const p = body as Record<string, unknown>;
      for (const key of Object.keys(p)) if (!['type', 'role', 'allowFileDiscovery'].includes(key)) bad(`Unknown permission field ${key}`);
      if (p.type !== 'anyone') bad('This fake makes only permissions of type anyone');
      if (typeof p.role !== 'string' || !ROLES.includes(p.role)) bad('role must be reader or commenter');
      if (p.allowFileDiscovery !== false) bad('allowFileDiscovery must be false');
      if (drive.blockAnyoneLinks) throw new HttpError(403, 'publishOutNotPermitted', 'Publishing out is not permitted.');
      const made: FakePermission = { id: ANYONE_PERMISSION_ID, type: 'anyone', role: p.role as FakePermission['role'], allowFileDiscovery: false };
      permissions.set(file.id, [made]);
      return json(pick({ ...made }, chosen));
    }
    if (permissionId !== null && (method === 'PATCH' || method === 'DELETE')) {
      if (permissionId === OWNER_PERMISSION_ID) throw new HttpError(403, 'cannotModifyOwnerPermission', 'The owner of a file cannot be removed.');
      const found = held.find((p) => p.id === permissionId);
      if (method === 'DELETE') {
        allowParams(url, []);
        if (!found) throw new HttpError(404, 'notFound', `Permission not found: ${permissionId}.`);
        permissions.set(file.id, held.filter((p) => p !== found));
        return new Response(null, { status: 204 });
      }
      allowParams(url, ['fields']);
      const chosen = fieldsOf(['id', 'type', 'role']);
      const body = await jsonBody(request);
      if (typeof body !== 'object' || body === null || Array.isArray(body)) bad('A permission must be an object');
      const p = body as Record<string, unknown>;
      if (Object.keys(p).length !== 1 || typeof p.role !== 'string' || !ROLES.includes(p.role)) bad('Only role, reader or commenter, can be changed');
      if (!found) throw new HttpError(404, 'notFound', `Permission not found: ${permissionId}.`);
      found.role = p.role as FakePermission['role'];
      return json(pick({ ...found }, chosen));
    }
    throw new HttpError(404, 'notFound', `No route for ${method} ${url.pathname}`);
  }

  function list(url: URL): Response {
    allowParams(url, ['q', 'fields', 'pageSize', 'pageToken', 'spaces']);
    const q = url.searchParams.get('q');
    if (q === null) bad('This fake requires q');
    const space = url.searchParams.get('spaces') ?? 'drive';
    if (space !== 'drive' && space !== 'appDataFolder') bad('spaces must be drive or appDataFolder');
    checkAppData(space === 'appDataFolder');
    const pageSizeRaw = url.searchParams.get('pageSize');
    const pageSize = pageSizeRaw === null ? 100 : Number(pageSizeRaw);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000)
      bad('pageSize must be 1..1000');
    const fields = parseFields(url.searchParams.get('fields'), true);
    const predicate = parseQuery(q, isTrashed);
    let offset = 0;
    const token = url.searchParams.get('pageToken');
    if (token !== null) {
      let parsed: { q: string; offset: number };
      try {
        parsed = JSON.parse(atob(token)) as { q: string; offset: number };
      } catch {
        bad('Invalid pageToken');
      }
      if (parsed.q !== q) bad('pageToken used with a different q');
      offset = parsed.offset;
    }
    const matches = [...files.values()].filter(
      (f) => !hiddenFromSearch.has(f.id) && inAppData(f) === (space === 'appDataFolder') && predicate(f),
    );
    const page = matches.slice(offset, offset + Math.min(pageSize, PAGE_LIMIT));
    const end = offset + page.length;
    const body: Record<string, unknown> = {
      kind: 'drive#fileList',
      incompleteSearch: false,
      files: page.map((f) =>
        project(f, fields?.files ?? new Set(['kind', 'id', 'name', 'mimeType'])),
      ),
    };
    if (end < matches.length) body.nextPageToken = btoa(JSON.stringify({ q, offset: end }));
    const top = fields?.top ?? new Set(['kind', 'nextPageToken', 'incompleteSearch', 'files']);
    return json(Object.fromEntries(Object.entries(body).filter(([k]) => top.has(k))));
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method;
    const auth = request.headers.get('authorization');
    requests.push({
      method,
      url: request.url,
      authorization: auth,
      contentType: request.headers.get('content-type'),
    });

    if (networkFailures > 0) {
      networkFailures--;
      throw new TypeError('Failed to fetch');
    }
    if (failures && failures.times > 0) {
      failures.times--;
      const { status, reason, retryAfter } = failures;
      const response = errorResponse(status, reason, `Simulated ${status}`);
      if (retryAfter !== undefined) response.headers.set('Retry-After', String(retryAfter));
      return response;
    }
    if (url.protocol !== 'https:' || url.host !== 'www.googleapis.com')
      bad(`Unexpected host ${url.host}`);
    const match = /^Bearer (\S+)$/.exec(auth ?? '');
    if (!match || !validTokens.has(match[1]!)) {
      return errorResponse(401, 'authError', 'Invalid Credentials');
    }
    for (const value of url.searchParams.values()) {
      if (validTokens.has(value) || value.includes(match[1]!)) bad('Token found in the URL');
    }

    const href = `${url.origin}${url.pathname}`;
    const fileId = (base: string) => {
      if (!href.startsWith(`${base}/`)) return null;
      const id = decodeURIComponent(href.slice(base.length + 1));
      return id.includes('/') ? null : id;
    };

    // about (fields is required, as in Drive)
    if (method === 'GET' && href === ABOUT) {
      allowParams(url, ['fields']);
      const raw = url.searchParams.get('fields');
      if (raw === null) bad('The fields parameter is required for this method.');
      const chosen = raw.split(',').map((f) => f.trim());
      for (const f of chosen) if (f !== 'importFormats' && f !== 'maxImportSizes') bad(`Invalid field selection ${f}`);
      return json(Object.fromEntries(chosen.map((f) => [f, structuredClone(drive.about[f as 'importFormats' | 'maxImportSizes'])])));
    }

    // permissions
    const permissionPath = new RegExp(`^${API.replace(/[.]/g, '\\.')}/([^/]+)/permissions(?:/([^/]+))?$`).exec(href);
    if (permissionPath) {
      return permissionRoute(request, url, decodeURIComponent(permissionPath[1]!), permissionPath[2] ? decodeURIComponent(permissionPath[2]) : null);
    }

    // The second request of a resumable upload: the bytes, to the session's address.
    if (method === 'PUT' && href === UPLOAD) {
      allowParams(url, ['uploadType', 'upload_id']);
      if (url.searchParams.get('uploadType') !== 'resumable') bad('uploadType must be resumable');
      const sessionId = url.searchParams.get('upload_id') ?? '';
      const session = sessions.get(sessionId);
      if (!session) throw new HttpError(404, 'notFound', 'Upload session not found.');
      const type = request.headers.get('content-type') ?? '';
      const media = await bytesOf(request);
      if (type !== session.type) bad('Content-Type is not the one the session was started with');
      if (media.byteLength !== session.length) bad('The bytes sent are not the length the session was started with');
      sessions.delete(sessionId);
      const file = session.create ? makeDoc(session.create, media) : getFile(session.update!);
      if (session.update) replaceDoc(file, media);
      return json(project(file, session.fields));
    }

    // files.list
    if (method === 'GET' && href === API) return list(url);

    // files.generateIds
    if (method === 'GET' && href === `${API}/generateIds`) {
      if (drive.generateIdsStatus !== null) {
        throw new HttpError(drive.generateIdsStatus, 'notFound', 'Simulated generateIds failure');
      }
      allowParams(url, ['count', 'space']);
      const count = Number(url.searchParams.get('count') ?? '10');
      if (!Number.isInteger(count) || count < 1 || count > 1000) bad('count must be 1..1000');
      if (url.searchParams.get('space') !== 'drive') bad('space must be drive');
      const ids = Array.from({ length: count }, () => {
        const id = `g${newId()}`;
        issuedIds.add(id);
        return id;
      });
      return json({ kind: 'drive#generatedIds', space: 'drive', ids });
    }

    // files.get (metadata or alt=media)
    const getId = fileId(API);
    if (method === 'GET' && getId !== null) {
      allowParams(url, ['fields', 'alt']);
      const file = getFile(getId);
      checkAppData(inAppData(file));
      const alt = url.searchParams.get('alt');
      if (alt !== null) {
        if (alt !== 'media') bad('alt must be media');
        if (url.searchParams.has('fields')) bad('fields is not used with alt=media');
        if (file.content === null)
          throw new HttpError(
            403,
            'fileNotDownloadable',
            'Only files with binary content can be downloaded.',
          );
        return new Response(file.content.slice(), {
          status: 200,
          headers: { 'Content-Type': file.mimeType },
        });
      }
      return json(project(file, parseFields(url.searchParams.get('fields'), false)?.top ?? null));
    }

    // files.create, metadata only (folders)
    if (method === 'POST' && href === API) {
      allowParams(url, ['fields']);
      checkContentType(request, /^application\/json(;\s*charset=utf-8)?$/i, 'application/json');
      let raw: unknown;
      try {
        raw = JSON.parse(decoder.decode(await bytesOf(request)));
      } catch {
        bad('Body is not JSON');
      }
      const meta = checkMetadata(raw, ['id', 'name', 'mimeType', 'parents', 'appProperties']);
      if (meta.mimeType !== FOLDER_MIME) bad('This fake creates only folders without media');
      if (typeof meta.name !== 'string') bad('name is required');
      const id = clientId(meta);
      const file = addFile({
        ...(id ? { id } : {}),
        name: meta.name,
        mimeType: FOLDER_MIME,
        parents: (meta.parents as string[] | undefined) ?? [MY_DRIVE_ID],
        appProperties: (meta.appProperties as Record<string, string> | undefined) ?? {},
      });
      created(file);
      return json(project(file, parseFields(url.searchParams.get('fields'), false)?.top ?? null));
    }

    // files.create with media (multipart upload)
    if (method === 'POST' && href === UPLOAD) {
      allowParams(url, ['uploadType', 'fields']);
      if (url.searchParams.get('uploadType') === 'resumable') {
        const declared = uploadHeaders(request);
        const fields = parseFields(url.searchParams.get('fields'), false)?.top ?? null;
        const create = docMetadata(await jsonBody(request), declared.type, declared.length);
        return startSession({ ...declared, fields, create });
      }
      if (url.searchParams.get('uploadType') !== 'multipart') bad('uploadType must be multipart');
      const type = checkContentType(request, /^multipart\/related;/i, 'multipart/related');
      const { metadata, media, mediaType } = parseMultipart(await bytesOf(request), type);
      if (typeof metadata === 'object' && metadata !== null && (metadata as { mimeType?: unknown }).mimeType === DOC_MIME) {
        const fields = parseFields(url.searchParams.get('fields'), false)?.top ?? null;
        const doc = docMetadata(metadata, mediaType, media.byteLength);
        if (media.byteLength > MULTIPART_LIMIT) throw new HttpError(413, 'uploadTooLarge', 'The upload is too large for a multipart request.');
        return json(project(makeDoc(doc, media), fields));
      }
      const meta = checkMetadata(metadata, ['id', 'name', 'mimeType', 'parents', 'appProperties']);
      if (typeof meta.name !== 'string') bad('name is required');
      if (!meta.parents) bad('This fake requires parents for uploads');
      const id = clientId(meta);
      const mimeType = typeof meta.mimeType === 'string' ? meta.mimeType : mediaType.split(';')[0]!;
      if (mimeType.startsWith('application/vnd.google-apps.'))
        bad('Uploads must not convert to Google formats');
      const file = created(
        addFile({
          ...(id ? { id } : {}),
          name: meta.name,
          mimeType,
          parents: meta.parents as string[],
          appProperties: (meta.appProperties as Record<string, string> | undefined) ?? {},
        }),
      );
      setBytes(file, media);
      file.createdTime = file.modifiedTime;
      const fields = parseFields(url.searchParams.get('fields'), false)?.top ?? null;
      const body = project(file, fields);
      if (drive.omitRevisionInUploadResponses) delete body.headRevisionId;
      return json(body);
    }

    // files.update with media (simple upload)
    const uploadId = fileId(UPLOAD);
    if (method === 'PATCH' && uploadId !== null && files.get(uploadId)?.mimeType === DOC_MIME) {
      // A Word file onto a Google Doc (sharing's update in place): media, or the start of a resumable upload.
      allowParams(url, ['uploadType', 'fields']);
      const doc = getFile(uploadId);
      const fields = parseFields(url.searchParams.get('fields'), false)?.top ?? null;
      const uploadType = url.searchParams.get('uploadType');
      if (uploadType === 'resumable') {
        const declared = uploadHeaders(request);
        if (declared.type !== WORD_MIME) bad('Only a Word file can replace a Google Doc here');
        if (drive.refuseDocUpdate) bad('A Google Doc cannot be replaced by an upload');
        return startSession({ ...declared, fields, update: doc.id });
      }
      if (uploadType !== 'media') bad('uploadType must be media or resumable');
      if ((request.headers.get('content-type') ?? '') !== WORD_MIME) bad('Only a Word file can replace a Google Doc here');
      if (drive.refuseDocUpdate) bad('A Google Doc cannot be replaced by an upload');
      replaceDoc(doc, await bytesOf(request));
      return json(project(doc, fields));
    }
    if (method === 'PATCH' && uploadId !== null) {
      allowParams(url, ['uploadType', 'fields']);
      if (url.searchParams.get('uploadType') !== 'media') bad('uploadType must be media');
      checkContentType(
        request,
        /^((text\/markdown|text\/plain|application\/json); charset=UTF-8|image\/jpeg|image\/png)$/i,
        'text/markdown, text/plain or application/json with charset, or image/jpeg or image/png',
      );
      const file = getFile(uploadId);
      checkAppData(inAppData(file));
      if (file.mimeType === FOLDER_MIME) bad('Cannot upload into a folder');
      setBytes(file, await bytesOf(request));
      const fields = parseFields(url.searchParams.get('fields'), false)?.top ?? null;
      const body = project(file, fields);
      if (drive.omitRevisionInUploadResponses) delete body.headRevisionId;
      return json(body);
    }

    // files.update, metadata only (trash)
    const patchId = fileId(API);
    if (method === 'PATCH' && patchId !== null) {
      allowParams(url, ['fields']);
      checkContentType(request, /^application\/json(;\s*charset=utf-8)?$/i, 'application/json');
      let raw: unknown;
      try {
        raw = JSON.parse(decoder.decode(await bytesOf(request)));
      } catch {
        bad('Body is not JSON');
      }
      const meta = checkMetadata(raw, ['trashed']);
      if (typeof meta.trashed !== 'boolean') bad('trashed must be a boolean');
      const file = getFile(patchId);
      checkAppData(inAppData(file));
      file.trashed = meta.trashed;
      return json(project(file, parseFields(url.searchParams.get('fields'), false)?.top ?? null));
    }

    throw new HttpError(404, 'notFound', `No route for ${method} ${url.pathname}`);
  }

  const drive: FakeDrive = {
    files,
    requests,
    omitRevisionInUploadResponses: false,
    hideNewFilesFromSearch: false,
    generateIdsStatus: null,
    rejectClientIds: false,
    appDataAllowed: true,
    about: {
      importFormats: { [WORD_MIME]: [DOC_MIME], 'text/plain': [DOC_MIME] },
      maxImportSizes: { [DOC_MIME]: '52428800' },
    },
    blockAnyoneLinks: false,
    refuseDocUpdate: false,
    refuseImport: false,
    permissionsOf(id) {
      return (permissions.get(id) ?? []).map((p) => ({ ...p }));
    },
    addReaders(id, count) {
      readers.set(getFile(id).id, count);
    },
    importedBytesOf(id) {
      const from = getFile(id).importedFrom;
      if (!from) throw new Error('Not a Google Doc');
      return from.slice();
    },
    inAppData,
    catchUpSearch() {
      hiddenFromSearch.clear();
    },
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const request = new Request(input, init);
      let response: Response;
      try {
        response = await handle(request);
      } catch (error) {
        if (error instanceof HttpError)
          response = errorResponse(error.status, error.reason, error.message);
        else throw error;
      }
      const index = hooks.findIndex(
        (h) => h.method === request.method && request.url.includes(h.urlPart),
      );
      if (index >= 0) hooks.splice(index, 1)[0]!.hook();
      return response;
    },
    expireTokens() {
      validTokens.clear();
    },
    failWith(status, times, reason, retryAfterSeconds) {
      failures = {
        status,
        times,
        retryAfter: retryAfterSeconds,
        reason: reason ?? (status === 403 ? 'userRateLimitExceeded' : 'backendError'),
      };
    },
    failNetwork(times) {
      networkFailures = times;
    },
    afterRequest(method, urlPart, hook) {
      hooks.push({ method, urlPart, hook });
    },
    issueToken() {
      const token = `ya29.fake-token-${++tokenCounter}`;
      validTokens.add(token);
      return token;
    },
    auth() {
      let token: string | null = null;
      const stub = {
        interactiveCalls: 0,
        invalidations: 0,
        getToken: async (interactive: boolean) => {
          if (interactive) stub.interactiveCalls++;
          token ??= drive.issueToken();
          return token;
        },
        invalidate: () => {
          stub.invalidations++;
          token = null;
        },
      };
      return stub;
    },
    addFile,
    setContent(id, text) {
      setBytes(getFile(id), encoder.encode(text));
    },
    isTrashed,
    textOf(id) {
      const content = getFile(id).content;
      if (!content) throw new Error('No content');
      return decoder.decode(content);
    },
    bytesOf(id) {
      const content = getFile(id).content;
      if (!content) throw new Error('No content');
      return content.slice();
    },
  };
  return drive;
}
