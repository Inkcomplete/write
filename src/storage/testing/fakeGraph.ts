// In-memory stand-in for the parts of Microsoft Graph v1.0 (OneDrive) and the Microsoft identity
// platform that OneDriveProvider and MicrosoftAuth use. It is deliberately strict: a missing or
// stale Authorization header, an Authorization header sent to a pre-authenticated URL, unknown
// query parameters, a wrong If-Match and malformed bodies are refused, so a mistake in the app
// shows up as a test failure.
//
// Behaviours mimicked (from memory of Graph v1.0 and the v2.0 endpoints; the documentation could
// not be reached, see the Task 12 report):
// - `/me/drive/special/approot` is the app's own folder; it is made on first use;
// - items are addressed by id (`/me/drive/items/{id}`) or by a path under an item
//   (`/me/drive/items/{id}:/a/b.md`, `/me/drive/special/approot:/name`);
// - every content change gives a new `eTag` (and `cTag`) and a later `lastModifiedDateTime`;
// - `If-Match` with another eTag answers 412; `@microsoft.graph.conflictBehavior=fail` on an
//   existing name answers 409;
// - `children` pages hold at most 200 items, with `@odata.nextLink` while more remain;
// - a file's `@microsoft.graph.downloadUrl` and an upload session's `uploadUrl` are
//   pre-authenticated: they refuse an Authorization header (the real ones live on other hosts;
//   here they are on graph.microsoft.com under /v1.0/__download and /v1.0/__upload);
// - errors carry `{ error: { code, message } }`; the token endpoint answers
//   `{ error, error_description }` with 400.
// For sharing (step 11 T6; preflight F1, F8, F21): `$select` on an item, `webUrl`,
// conflictBehavior=rename, `createLink` (only a view link anyone can open; refused with 403
// accessDenied unless `appFolderMayCreateLinks`, because whether the app-folder permission may
// make a link is not known), a copy's permissions (list, delete; one that is inherited cannot be
// deleted). Deleting an item takes its links with it.
// It runs in Node and in the browser (no Node-only APIs), so Playwright can use it too.

export const GRAPH = 'https://graph.microsoft.com/v1.0';
export const LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0';
export const APP_SCOPES = 'Files.ReadWrite.AppFolder offline_access';
const PAGE_LIMIT = 200;

export interface FakeGraphItem {
  id: string;
  name: string;
  /** null for the app folder itself. */
  parentId: string | null;
  /** null for folders. */
  content: Uint8Array | null;
  eTag: string;
  cTag: string;
  version: number;
  createdDateTime: string;
  lastModifiedDateTime: string;
}

/** A sharing link on an item. */
export interface FakeGraphLink {
  id: string;
  webUrl: string;
  /** It comes from the folder the item is in: listed with `inheritedFrom`, and it cannot be deleted on the item. */
  inherited: boolean;
  /** `link.scope` as listed: 'anonymous' unless a test says otherwise; null leaves the field out. */
  scope: string | null;
  /** A link of the item's own that is listed with `"inheritedFrom": {}`. */
  emptyInheritedFrom: boolean;
}

export interface GraphRequest {
  method: string;
  url: string;
  authorization: string | null;
  ifMatch: string | null;
  contentRange: string | null;
  contentType: string | null;
}

/** What the sign-in page does: `grant` signs in and allows; `deny` answers access_denied. */
export type AuthorizeMode = 'grant' | 'deny';
/** What a prompt=none request gets: a code, or `login_required` (no session, or cookies blocked). */
export type SilentMode = 'grant' | 'login_required';

export interface FakeGraphAuth {
  getToken(interactive: boolean): Promise<string>;
  invalidate(): void;
  interactiveCalls: number;
  invalidations: number;
}

export interface FakeGraph {
  fetch: typeof fetch;
  items: Map<string, FakeGraphItem>;
  requests: GraphRequest[];
  /** Token endpoint requests, with their form fields. */
  tokenRequests: Array<Record<string, string>>;
  /** The app folder's id (made on first access). */
  approotId(): string;
  /** Every access token issued so far stops working (the next request with one gets 401). */
  expireTokens(): void;
  /** Every refresh token stops working (a refresh answers invalid_grant). */
  revokeRefreshTokens(): void;
  /** The next `times` Graph requests answer `status`, with Retry-After when given. */
  failWith(status: number, times: number, retryAfterSeconds?: number, code?: string): void;
  /** The next `times` requests fail as a network error. */
  failNetwork(times: number): void;
  /** Runs once, after the next request of `method` to a URL containing `urlPart` was handled. */
  afterRequest(method: string, urlPart: string, hook: () => void): void;
  /** The client id the token endpoint accepts. */
  clientId: string;
  authorizeMode: AuthorizeMode;
  silentMode: SilentMode;
  /** Scopes granted to new tokens. */
  grantedScopes: string;
  /** Lifetime of new access tokens, in seconds. */
  expiresIn: number;
  /**
   * Whether Microsoft lets the app-folder sign-in make a sharing link. Not known for the real
   * service (preflight C); false here, so the hand-over is the path a test gets unless it asks.
   */
  appFolderMayCreateLinks: boolean;
  /** An organisation that forbids links anyone can open: createLink answers 403 invalidRequest. */
  blockAnonymousLinks: boolean;
  /** Test setup: deleting a permission answers 204 and removes nothing. */
  deleteLeavesPermissions: boolean;
  /** The addresses of the links anyone can open on an item (scope anonymous, or none named), its own and inherited. */
  linksOf(itemId: string): string[];
  /**
   * Test setup: a link the writer made in OneDrive itself, or (inherited) one that comes from the
   * folder. `scope` is how it is listed (null: without the field); `emptyInheritedFrom`: a link
   * of the item's own listed with `"inheritedFrom": {}`.
   */
  addLink(itemId: string, options?: { inherited?: boolean; scope?: string | null; emptyInheritedFrom?: boolean }): FakeGraphLink;
  /**
   * The sign-in page: given the authorize URL the app opened, where it sends the browser
   * (the redirect URI with `code` and `state`, or with `error` and `state`).
   */
  authorize(authorizeUrl: string): string;
  /** A valid access token. */
  issueToken(): string;
  /** A MicrosoftAuth stand-in that caches one token until invalidate(). */
  auth(): FakeGraphAuth;
  /** Test setup: put an item straight into the store (`content`: its text, or its bytes as they are; none for a folder). */
  addItem(name: string, parentId: string, content?: string | Uint8Array): FakeGraphItem;
  /**
   * Test setup: a new eTag (and cTag) for an item whose bytes stay the same, as OneDrive may give
   * a picture after it reads the photo's metadata (preflight F36).
   */
  touchItem(id: string): void;
  /** Test setup: change a file as another app would. */
  setContent(id: string, text: string): void;
  /** Deletes an item and everything under it. */
  remove(id: string): void;
  children(id: string): FakeGraphItem[];
  textOf(id: string): string;
  /** A file's bytes exactly as stored (a copy). */
  bytesOf(id: string): Uint8Array;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function s256(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
}

function allowParams(url: URL, allowed: string[]): void {
  for (const key of url.searchParams.keys()) {
    if (!allowed.includes(key)) throw new HttpError(400, 'invalidRequest', `Unknown query parameter ${key}`);
  }
}

export function fakeGraph(): FakeGraph {
  const items = new Map<string, FakeGraphItem>();
  const requests: GraphRequest[] = [];
  const tokenRequests: Array<Record<string, string>> = [];
  const validTokens = new Set<string>();
  const refreshTokens = new Set<string>();
  const codes = new Map<string, { challenge: string; redirectUri: string; clientId: string }>();
  const sessions = new Map<string, { parentId: string; name: string; targetId: string | null; ifMatch: string | null; behaviour: 'fail' | 'rename' | 'replace'; total: number | null; received: Uint8Array[]; next: number }>();
  const hooks: Array<{ method: string; urlPart: string; hook: () => void }> = [];
  const links = new Map<string, FakeGraphLink[]>();
  /** The ids of the links createLink made (the app's own), as against one the writer made in OneDrive. */
  const appLinks = new Set<string>();
  let failures: { status: number; times: number; retryAfter?: number; code?: string } | null = null;
  let networkFailures = 0;
  let counter = 0;
  let clock = Date.parse('2026-12-05T10:00:00Z');
  let approot: string | null = null;

  const nextId = () => `ITEM${String(++counter).padStart(6, '0')}`;
  const now = () => new Date((clock += 1000)).toISOString();
  const isFolder = (item: FakeGraphItem) => item.content === null;

  function touch(item: FakeGraphItem): void {
    item.version += 1;
    item.eTag = `"{${item.id}},${item.version}"`;
    item.cTag = `"c:{${item.id}},${item.version}"`;
    item.lastModifiedDateTime = now();
  }

  function create(name: string, parentId: string | null, content: Uint8Array | null): FakeGraphItem {
    const at = now();
    const item: FakeGraphItem = {
      id: nextId(),
      name,
      parentId,
      content,
      eTag: '',
      cTag: '',
      version: 0,
      createdDateTime: at,
      lastModifiedDateTime: at,
    };
    touch(item);
    item.lastModifiedDateTime = at;
    items.set(item.id, item);
    return item;
  }

  function approotId(): string {
    if (!approot || !items.has(approot)) approot = create('Inkcomplete', null, null).id;
    return approot;
  }

  const childrenOf = (id: string) =>
    [...items.values()].filter((i) => i.parentId === id).sort((a, b) => (a.id < b.id ? -1 : 1));

  function childNamed(parentId: string, name: string): FakeGraphItem | undefined {
    const lower = name.toLowerCase(); // OneDrive names are case-insensitive
    return childrenOf(parentId).find((i) => i.name.toLowerCase() === lower);
  }

  function getItem(id: string): FakeGraphItem {
    const item = items.get(id);
    if (!item) throw new HttpError(404, 'itemNotFound', 'Item not found');
    return item;
  }

  function resolvePath(start: string, path: string): FakeGraphItem {
    let item = getItem(start);
    for (const raw of path.split('/')) {
      if (raw === '') throw new HttpError(400, 'invalidRequest', 'Empty path segment');
      const child = childNamed(item.id, decodeURIComponent(raw));
      if (!child) throw new HttpError(404, 'itemNotFound', 'Item not found');
      item = child;
    }
    return item;
  }

  function removeTree(id: string): void {
    for (const child of childrenOf(id)) removeTree(child.id);
    items.delete(id);
    links.delete(id);
  }

  function newLink(itemId: string, inherited: boolean, scope: string | null = 'anonymous', emptyInheritedFrom = false): FakeGraphLink {
    const n = ++counter;
    const link: FakeGraphLink = { id: `PERM${String(n).padStart(6, '0')}`, webUrl: `https://1drv.ms/w/s!fake-link-${n}`, inherited, scope, emptyInheritedFrom };
    links.set(itemId, [...(links.get(itemId) ?? []), link]);
    return link;
  }

  function permissionView(item: FakeGraphItem, link: FakeGraphLink): Record<string, unknown> {
    const body: Record<string, unknown> = { id: link.id, roles: ['read'], link: { type: 'view', ...(link.scope === null ? {} : { scope: link.scope }), webUrl: link.webUrl } };
    if (link.inherited) body.inheritedFrom = { driveId: 'drive1', id: item.parentId };
    else if (link.emptyInheritedFrom) body.inheritedFrom = {};
    return body;
  }

  function view(item: FakeGraphItem): Record<string, unknown> {
    const body: Record<string, unknown> = {
      id: item.id,
      name: item.name,
      eTag: item.eTag,
      cTag: item.cTag,
      createdDateTime: item.createdDateTime,
      lastModifiedDateTime: item.lastModifiedDateTime,
      size: item.content?.length ?? 0,
      parentReference: item.parentId ? { driveId: 'drive1', id: item.parentId } : { driveId: 'drive1' },
    };
    if (isFolder(item)) body.folder = { childCount: childrenOf(item.id).length };
    else {
      const ext = /\.([a-z]+)$/.exec(item.name)?.[1];
      const types: Record<string, string> = {
        json: 'application/json',
        jpg: 'image/jpeg',
        png: 'image/png',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
      body.file = { mimeType: (ext && types[ext]) ?? 'text/markdown' };
      body['@microsoft.graph.downloadUrl'] = `${GRAPH}/__download/${item.id}?v=${item.version}`;
    }
    if (item.id === approot) body.specialFolder = { name: 'approot' };
    body.webUrl = `https://onedrive.live.com/?id=${encodeURIComponent(item.id)}`;
    return body;
  }

  /** The item as `$select` asks for it: only the named fields, and only fields the fake knows. */
  function selected(url: URL, item: FakeGraphItem): Record<string, unknown> {
    allowParams(url, ['$select']);
    const all = view(item);
    const select = url.searchParams.get('$select');
    if (select === null) return all;
    const known = ['id', 'name', 'eTag', 'cTag', 'size', 'parentReference', 'webUrl', 'file', 'folder', 'createdDateTime', 'lastModifiedDateTime'];
    const body: Record<string, unknown> = {};
    for (const field of select.split(',')) {
      if (!known.includes(field)) throw new HttpError(400, 'invalidRequest', `Unknown field ${field}`);
      if (field in all) body[field] = all[field];
    }
    return body;
  }

  function checkIfMatch(request: Request, item: FakeGraphItem): void {
    const ifMatch = request.headers.get('if-match');
    if (ifMatch !== null && ifMatch !== item.eTag && ifMatch !== item.cTag) {
      throw new HttpError(412, 'preconditionFailed', 'ETag does not match');
    }
  }

  async function bodyJson(request: Request): Promise<Record<string, unknown>> {
    if (!/^application\/json/i.test(request.headers.get('content-type') ?? '')) {
      throw new HttpError(400, 'invalidRequest', 'Content-Type must be application/json');
    }
    try {
      const parsed = JSON.parse(await request.text()) as unknown;
      if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
      return parsed as Record<string, unknown>;
    } catch {
      throw new HttpError(400, 'invalidRequest', 'Body is not JSON');
    }
  }

  function page(url: URL, all: FakeGraphItem[]): Response {
    allowParams(url, ['$skiptoken']);
    const start = Number(url.searchParams.get('$skiptoken') ?? '0');
    const slice = all.slice(start, start + PAGE_LIMIT);
    const body: Record<string, unknown> = { value: slice.map(view) };
    if (start + PAGE_LIMIT < all.length) {
      const next = new URL(url);
      next.searchParams.set('$skiptoken', String(start + PAGE_LIMIT));
      body['@odata.nextLink'] = next.toString();
    }
    return json(body);
  }

  function newFolder(parentId: string, body: Record<string, unknown>): Response {
    const name = body.name;
    if (typeof name !== 'string' || name === '' || /[\\/:*?"<>|]/.test(name)) {
      throw new HttpError(400, 'invalidRequest', 'Invalid name');
    }
    if (typeof body.folder !== 'object' || body.folder === null) throw new HttpError(400, 'invalidRequest', 'folder facet required');
    const behaviour = body['@microsoft.graph.conflictBehavior'];
    if (behaviour !== 'fail') throw new HttpError(400, 'invalidRequest', 'The app always sends conflictBehavior fail');
    getItem(parentId);
    if (childNamed(parentId, name)) throw new HttpError(409, 'nameAlreadyExists', 'Name already exists');
    return json(view(create(name, parentId, null)), 201);
  }

  function writeContent(item: FakeGraphItem, bytes: Uint8Array): void {
    item.content = bytes;
    touch(item);
  }

  /** `name`, or with conflictBehavior=rename and the name taken, "name 1.ext", "name 2.ext", … */
  function freeName(parentId: string, name: string): string {
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let free = name;
    for (let n = 1; childNamed(parentId, free); n++) free = `${stem} ${n}${ext}`;
    return free;
  }

  function behaviourOf(value: unknown): 'fail' | 'rename' | 'replace' {
    if (value === undefined || value === null || value === 'replace') return 'replace';
    if (value === 'fail' || value === 'rename') return value;
    throw new HttpError(400, 'invalidRequest', 'Unknown conflictBehavior');
  }

  function putNew(parentId: string, wanted: string, bytes: Uint8Array, behaviour: 'fail' | 'rename' | 'replace'): Response {
    const parent = getItem(parentId);
    if (isFolder(parent) === false) throw new HttpError(400, 'invalidRequest', 'Parent is a file');
    const fail = behaviour === 'fail';
    const name = behaviour === 'rename' ? freeName(parentId, wanted) : wanted;
    const existing = childNamed(parentId, name);
    if (existing) {
      if (fail) throw new HttpError(409, 'nameAlreadyExists', 'Name already exists');
      if (isFolder(existing)) throw new HttpError(409, 'nameAlreadyExists', 'A folder has that name');
      writeContent(existing, bytes);
      return json(view(existing));
    }
    return json(view(create(name, parentId, bytes)), 201);
  }

  function checkAuth(request: Request): void {
    const header = request.headers.get('authorization');
    const token = /^Bearer (.+)$/.exec(header ?? '')?.[1];
    if (!token || !validTokens.has(token)) throw new HttpError(401, 'InvalidAuthenticationToken', 'Access token is missing or expired');
  }

  async function handleToken(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'invalid_request' }, 405);
    if (!/^application\/x-www-form-urlencoded/i.test(request.headers.get('content-type') ?? '')) {
      return json({ error: 'invalid_request', error_description: 'form body required' }, 400);
    }
    const form = Object.fromEntries(new URLSearchParams(await request.text()));
    tokenRequests.push(form);
    const fail = (error: string) => json({ error, error_description: `${error} (fake)` }, 400);
    if ('client_secret' in form) return fail('invalid_request');
    if (form.client_id !== graph.clientId) return fail('unauthorized_client');
    if (form.scope !== APP_SCOPES) return fail('invalid_scope');
    if (form.grant_type === 'authorization_code') {
      const issued = codes.get(form.code ?? '');
      codes.delete(form.code ?? '');
      if (!issued || issued.redirectUri !== form.redirect_uri || issued.clientId !== form.client_id) return fail('invalid_grant');
      if (!form.code_verifier || (await s256(form.code_verifier)) !== issued.challenge) return fail('invalid_grant');
    } else if (form.grant_type === 'refresh_token') {
      if (!refreshTokens.delete(form.refresh_token ?? '')) return fail('invalid_grant');
    } else {
      return fail('unsupported_grant_type');
    }
    const refresh = `M.R3_fake-refresh-${++counter}`;
    refreshTokens.add(refresh);
    const body: Record<string, unknown> = {
      token_type: 'Bearer',
      scope: graph.grantedScopes,
      expires_in: graph.expiresIn,
      access_token: graph.issueToken(),
    };
    if (graph.grantedScopes.split(' ').includes('offline_access')) body.refresh_token = refresh;
    return json(body);
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.url.startsWith(`${LOGIN}/token`)) return handleToken(request);
    if (!request.url.startsWith(`${GRAPH}/`)) throw new HttpError(404, 'notFound', `Not a Graph URL: ${request.url}`);
    const method = request.method;
    const path = url.pathname.slice('/v1.0'.length);

    // Pre-authenticated URLs: no Authorization header allowed.
    const download = /^\/__download\/([^/]+)$/.exec(path);
    const upload = /^\/__upload\/([^/]+)$/.exec(path);
    if (download || upload) {
      if (request.headers.get('authorization')) throw new HttpError(401, 'unauthenticated', 'Pre-authenticated URLs refuse an Authorization header');
      if (download && method === 'GET') {
        const item = getItem(download[1]!);
        if (Number(url.searchParams.get('v')) !== item.version) throw new HttpError(404, 'itemNotFound', 'Download link out of date');
        return new Response(item.content!.slice(), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (upload && method === 'PUT') return uploadChunk(request, upload[1]!);
      throw new HttpError(405, 'invalidRequest', 'Method not allowed');
    }

    checkAuth(request);

    // Resolve the addressed item: /me/drive/special/approot[:/path][:/rest] or /me/drive/items/{id}[:/path][:/rest]
    let rest: string;
    let target: () => FakeGraphItem;
    let pathPart: string | null = null;
    let startId: string;
    const special = /^\/me\/drive\/special\/approot(.*)$/.exec(path);
    const byId = /^\/me\/drive\/items\/([^/:]+)(.*)$/.exec(path);
    if (special) {
      // The owner's personal OneDrive answered 400 invalidRequest to a POST under the special path:
      // the app looks the folder up once (a plain GET, which also makes it) and then uses its id.
      if (method !== 'GET' || special[1] !== '') throw new HttpError(400, 'invalidRequest', 'Invalid request');
      startId = approotId();
      rest = special[1]!;
    } else if (byId) {
      startId = decodeURIComponent(byId[1]!);
      rest = byId[2]!;
    } else {
      throw new HttpError(404, 'notFound', `No route for ${method} ${path}`);
    }
    // Use the raw (still encoded) path so names with ':' or '/' cannot be confused.
    const rawPath = url.pathname.slice(url.pathname.length - rest.length);
    if (rawPath.startsWith(':/')) {
      const end = rawPath.indexOf(':', 2);
      pathPart = end < 0 ? rawPath.slice(2) : rawPath.slice(2, end);
      rest = end < 0 ? '' : rawPath.slice(end + 1);
    }
    const sid = startId;
    const pp = pathPart;
    target = () => (pp === null ? getItem(sid) : resolvePath(sid, pp));

    if (method === 'GET' && rest === '') return json(selected(url, target()));
    if (method === 'POST' && rest === '/createLink' && pp === null) {
      allowParams(url, []);
      const item = target();
      const body = await bodyJson(request);
      // Only what sharing asks for: a view link that anyone who has it can open.
      if (Object.keys(body).sort().join() !== 'scope,type' || body.type !== 'view' || body.scope !== 'anonymous') {
        throw new HttpError(400, 'invalidRequest', 'The app only asks for a view link with scope anonymous');
      }
      if (!graph.appFolderMayCreateLinks) throw new HttpError(403, 'accessDenied', 'Access denied');
      if (graph.blockAnonymousLinks) throw new HttpError(403, 'invalidRequest', 'Anonymous links are disabled');
      // The link the app already made for this item is returned again, not a second one.
      const existing = (links.get(item.id) ?? []).find((l) => !l.inherited && appLinks.has(l.id));
      if (existing) return json(permissionView(item, existing));
      const made = newLink(item.id, false);
      appLinks.add(made.id);
      return json(permissionView(item, made), 201);
    }
    if (method === 'GET' && rest === '/permissions' && pp === null) {
      allowParams(url, []);
      const item = target();
      return json({ value: (links.get(item.id) ?? []).map((l) => permissionView(item, l)) });
    }
    const permission = pp === null ? /^\/permissions\/([^/]+)$/.exec(rest) : null;
    if (method === 'DELETE' && permission) {
      allowParams(url, []);
      const item = target();
      const held = links.get(item.id) ?? [];
      const link = held.find((l) => l.id === decodeURIComponent(permission[1]!));
      if (!link) throw new HttpError(404, 'itemNotFound', 'Permission not found');
      if (link.inherited) throw new HttpError(403, 'accessDenied', 'Only sharing permissions that are not inherited can be deleted');
      if (!graph.deleteLeavesPermissions) links.set(item.id, held.filter((l) => l !== link));
      return json(null, 204);
    }
    if (method === 'GET' && rest === '/children') {
      const item = target();
      if (!isFolder(item)) throw new HttpError(400, 'invalidRequest', 'Not a folder');
      return page(url, childrenOf(item.id));
    }
    if (method === 'POST' && rest === '/children') {
      allowParams(url, []);
      return newFolder(target().id, await bodyJson(request));
    }
    if (method === 'GET' && rest === '/content') {
      allowParams(url, []);
      const item = target();
      if (isFolder(item)) throw new HttpError(400, 'invalidRequest', 'Not a file');
      return new Response(item.content!.slice(), { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    }
    if (method === 'PUT' && rest === '/content') {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > 4 * 1024 * 1024) throw new HttpError(413, 'requestTooLarge', 'Use an upload session above 4 MB');
      if (pp === null) {
        allowParams(url, []);
        const item = getItem(sid);
        if (isFolder(item)) throw new HttpError(400, 'invalidRequest', 'Cannot write to a folder');
        checkIfMatch(request, item);
        writeContent(item, bytes);
        return json(view(item));
      }
      allowParams(url, ['@microsoft.graph.conflictBehavior']);
      const segments = pp.split('/');
      const name = decodeURIComponent(segments.pop()!);
      const parent = segments.length === 0 ? getItem(sid) : resolvePath(sid, segments.join('/'));
      const behaviour = behaviourOf(url.searchParams.get('@microsoft.graph.conflictBehavior'));
      if (request.headers.get('if-match')) throw new HttpError(400, 'invalidRequest', 'The app sends If-Match only by id');
      return putNew(parent.id, name, bytes, behaviour);
    }
    if (method === 'DELETE' && rest === '') {
      allowParams(url, []);
      const item = target();
      checkIfMatch(request, item);
      removeTree(item.id);
      return json(null, 204);
    }
    if (method === 'POST' && rest === '/createUploadSession') {
      allowParams(url, []);
      const body = await bodyJson(request);
      const behaviour = behaviourOf((body.item as Record<string, unknown> | undefined)?.['@microsoft.graph.conflictBehavior']);
      const id = `S${++counter}`;
      if (pp === null) {
        const item = getItem(sid);
        checkIfMatch(request, item);
        sessions.set(id, { parentId: item.parentId!, name: item.name, targetId: item.id, ifMatch: request.headers.get('if-match'), behaviour: 'replace', total: null, received: [], next: 0 });
      } else {
        const segments = pp.split('/');
        const name = decodeURIComponent(segments.pop()!);
        const parent = segments.length === 0 ? getItem(sid) : resolvePath(sid, segments.join('/'));
        if (behaviour === 'fail' && childNamed(parent.id, name)) throw new HttpError(409, 'nameAlreadyExists', 'Name already exists');
        sessions.set(id, { parentId: parent.id, name, targetId: null, ifMatch: null, behaviour, total: null, received: [], next: 0 });
      }
      return json({ uploadUrl: `${GRAPH}/__upload/${id}`, expirationDateTime: new Date(clock + 3600_000).toISOString() });
    }
    throw new HttpError(404, 'notFound', `No route for ${method} ${path}`);
  }

  async function uploadChunk(request: Request, id: string): Promise<Response> {
    const session = sessions.get(id);
    if (!session) throw new HttpError(404, 'itemNotFound', 'Upload session not found');
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers.get('content-range') ?? '');
    if (!range) throw new HttpError(400, 'invalidRange', 'Content-Range required');
    const [from, to, total] = [Number(range[1]), Number(range[2]), Number(range[3])];
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (from !== session.next || to - from + 1 !== bytes.length) throw new HttpError(416, 'invalidRange', 'Unexpected range');
    if (bytes.length % (320 * 1024) !== 0 && to + 1 !== total) throw new HttpError(400, 'invalidRange', 'Chunks must be multiples of 320 KiB');
    if (bytes.length > 60 * 1024 * 1024) throw new HttpError(413, 'invalidRange', 'Chunk too large');
    session.total ??= total;
    session.received.push(bytes);
    session.next = to + 1;
    if (session.next < total) return json({ nextExpectedRanges: [`${session.next}-`] }, 202);
    sessions.delete(id);
    const all = new Uint8Array(total);
    let at = 0;
    for (const part of session.received) {
      all.set(part, at);
      at += part.length;
    }
    if (session.targetId) {
      const item = getItem(session.targetId);
      if (session.ifMatch && session.ifMatch !== item.eTag) throw new HttpError(412, 'preconditionFailed', 'ETag does not match');
      writeContent(item, all);
      return json(view(item));
    }
    return putNew(session.parentId, session.name, all, session.behaviour);
  }

  const graph: FakeGraph = {
    items,
    requests,
    tokenRequests,
    clientId: 'test',
    authorizeMode: 'grant',
    silentMode: 'login_required',
    grantedScopes: APP_SCOPES,
    expiresIn: 3599,
    appFolderMayCreateLinks: false,
    blockAnonymousLinks: false,
    deleteLeavesPermissions: false,
    linksOf: (itemId) => (links.get(itemId) ?? []).filter((l) => l.scope === null || l.scope === 'anonymous').map((l) => l.webUrl),
    addLink(itemId, options = {}) {
      return newLink(getItem(itemId).id, options.inherited === true, options.scope === undefined ? 'anonymous' : options.scope, options.emptyInheritedFrom === true);
    },
    approotId,
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const request = new Request(input, init);
      requests.push({
        method: request.method,
        url: request.url,
        authorization: request.headers.get('authorization'),
        ifMatch: request.headers.get('if-match'),
        contentRange: request.headers.get('content-range'),
        contentType: request.headers.get('content-type'),
      });
      if (networkFailures > 0) {
        networkFailures--;
        throw new TypeError('Failed to fetch');
      }
      let response: Response;
      if (failures && failures.times > 0 && request.url.startsWith(GRAPH)) {
        failures.times--;
        const headers: Record<string, string> = failures.retryAfter !== undefined ? { 'Retry-After': String(failures.retryAfter) } : {};
        response = json({ error: { code: failures.code ?? 'serviceNotAvailable', message: 'Fake failure', innerError: { 'request-id': 'fake-request-0001' } } }, failures.status, headers);
      } else {
        try {
          response = await handle(request);
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          response = json({ error: { code: error.code, message: error.message, innerError: { 'request-id': 'fake-request-0000', date: '2026-12-07T00:00:00' } } }, error.status);
        }
      }
      const index = hooks.findIndex((h) => h.method === request.method && request.url.includes(h.urlPart));
      if (index >= 0) hooks.splice(index, 1)[0]!.hook();
      return response;
    },
    expireTokens() {
      validTokens.clear();
    },
    revokeRefreshTokens() {
      refreshTokens.clear();
    },
    failWith(status, times, retryAfter, code) {
      failures = { status, times, retryAfter, code };
    },
    failNetwork(times) {
      networkFailures = times;
    },
    afterRequest(method, urlPart, hook) {
      hooks.push({ method, urlPart, hook });
    },
    authorize(authorizeUrl) {
      const url = new URL(authorizeUrl);
      if (!authorizeUrl.startsWith(`${LOGIN}/authorize?`)) throw new Error(`Not the authorize endpoint: ${authorizeUrl}`);
      const p = url.searchParams;
      const redirect = new URL(p.get('redirect_uri') ?? '');
      const state = p.get('state') ?? '';
      const answer = (params: Record<string, string>) => {
        for (const [k, v] of Object.entries({ ...params, state })) redirect.searchParams.set(k, v);
        return redirect.toString();
      };
      if (p.get('client_id') !== graph.clientId || p.get('response_type') !== 'code' || p.get('scope') !== APP_SCOPES) {
        return answer({ error: 'invalid_request' });
      }
      if (p.get('code_challenge_method') !== 'S256' || !p.get('code_challenge') || !state) return answer({ error: 'invalid_request' });
      const silent = p.get('prompt') === 'none';
      // The visible sign-in must always ask which account (a second account is never picked silently).
      if (!silent && p.get('prompt') !== 'select_account') return answer({ error: 'invalid_request' });
      if (silent ? graph.silentMode === 'login_required' : graph.authorizeMode === 'deny') {
        return answer({ error: silent ? 'login_required' : 'access_denied' });
      }
      const code = `M.C5_fake-code-${++counter}`;
      codes.set(code, { challenge: p.get('code_challenge')!, redirectUri: redirect.origin + redirect.pathname, clientId: p.get('client_id')! });
      return answer({ code });
    },
    issueToken() {
      const token = `EwB-fake-access-${++counter}`;
      validTokens.add(token);
      return token;
    },
    auth() {
      let token: string | null = null;
      const stub: FakeGraphAuth = {
        interactiveCalls: 0,
        invalidations: 0,
        getToken: async (interactive: boolean) => {
          if (interactive) stub.interactiveCalls++;
          token ??= graph.issueToken();
          return token;
        },
        invalidate: () => {
          stub.invalidations++;
          token = null;
        },
      };
      return stub;
    },
    addItem(name, parentId, content) {
      return create(name, parentId, content === undefined ? null : typeof content === 'string' ? encoder.encode(content) : content.slice());
    },
    touchItem(id) {
      touch(getItem(id));
    },
    setContent(id, text) {
      writeContent(getItem(id), encoder.encode(text));
    },
    remove(id) {
      removeTree(id);
    },
    children: childrenOf,
    textOf(id) {
      const content = getItem(id).content;
      if (!content) throw new Error('No content');
      return decoder.decode(content);
    },
    bytesOf(id) {
      const content = getItem(id).content;
      if (!content) throw new Error('No content');
      return content.slice();
    },
  };
  return graph;
}
