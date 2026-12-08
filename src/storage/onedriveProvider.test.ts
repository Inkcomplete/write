import { describe, expect, it, vi } from 'vitest';
import { GraphError, OneDriveProvider } from './onedriveProvider';
import { pictureBytes, providerContract } from './providerContract';
import { picturePath, pictureTrashPath } from '../project/paths';
import { GRAPH, fakeGraph, type FakeGraph, type FakeGraphItem } from './testing/fakeGraph';
import {
  AppDataUnavailableError,
  AuthRequiredError,
  ConflictError,
  FileMissingError,
  OfflineError,
  RemoteGoneError,
  type ProjectRef,
} from './types';

function setup(graph: FakeGraph = fakeGraph(), timeoutMs?: number) {
  const auth = graph.auth();
  const sleeps: number[] = [];
  const provider = new OneDriveProvider(auth, (input, init) => graph.fetch(input, init), {
    sleep: async (ms) => void sleeps.push(ms),
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  return { graph, auth, provider, sleeps };
}

async function connected(graph?: FakeGraph) {
  const s = setup(graph);
  await s.provider.connect();
  const project = await s.provider.createProject('My Book');
  return { ...s, project };
}

function child(graph: FakeGraph, parentId: string, name: string): FakeGraphItem | undefined {
  return graph.children(parentId).find((i) => i.name === name);
}

function fileAt(graph: FakeGraph, project: ProjectRef, path: string): FakeGraphItem | undefined {
  const parts = path.split('/');
  let id = project.id;
  for (const part of parts) {
    const next = child(graph, id, part);
    if (!next) return undefined;
    id = next.id;
  }
  return graph.items.get(id);
}

function loseNextResponse(graph: FakeGraph, method: string, urlPart: string) {
  // The request reaches OneDrive, but the answer never comes back.
  const original = graph.fetch;
  let armed = true;
  graph.fetch = async (input, init) => {
    const response = await original(input, init);
    const url = input instanceof Request ? input.url : String(input);
    const m = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (armed && m === method && url.includes(urlPart)) {
      armed = false;
      throw new TypeError('Failed to fetch');
    }
    return response;
  };
}

providerContract('onedrive', async () => {
  const graph = fakeGraph();
  const make = () => new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {} });
  return {
    a: make(),
    b: make(),
    deleteProject: async (ref) => graph.remove(ref.id),
    putRaw: async (ref, path, bytes) => {
      const [dir, name] = path.split('/') as [string, string];
      const folder = graph.children(ref.id).find((i) => i.name === dir) ?? graph.addItem(dir, ref.id);
      graph.addItem(name, folder.id, bytes);
    },
  };
}, { appData: true });

describe('OneDriveProvider', () => {
  it('has the onedrive id and is connected only after connect(), which alone signs in interactively', async () => {
    const { provider, auth } = setup();
    expect(provider.id).toBe('onedrive');
    expect(provider.isConnected()).toBe(false);
    await provider.connect();
    expect(provider.isConnected()).toBe(true);
    const project = await provider.createProject('B');
    await provider.write(project, 'project.json', '{}', null);
    await provider.list(project);
    await provider.read(project, 'project.json');
    expect(auth.interactiveCalls).toBe(1);
  });

  it('stores books under the app folder (/me/drive/special/approot)', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'manuscript/abc.md', 'Text', null);
    const book = graph.items.get(project.id)!;
    expect(book.parentId).toBe(graph.approotId());
    expect(book.name).toBe('My Book');
    expect(graph.textOf(fileAt(graph, project, 'manuscript/abc.md')!.id)).toBe('Text');
    // Every Graph call stays inside the app folder: special/approot or items addressed by id.
    for (const r of graph.requests) {
      const path = new URL(r.url).pathname;
      expect(path, r.url).toMatch(/^\/v1\.0\/(me\/drive\/special\/approot|me\/drive\/items\/|__download\/)/);
    }
    expect(await provider.listProjects()).toEqual([project]);
  });

  it('looks the app folder up once with a plain GET of special/approot, then addresses it by its id', async () => {
    const { graph, provider, project } = await connected();
    await provider.listProjects();
    await provider.createProject('Second');
    await provider.appData.writeAppFile('settings.json', '{}', null);
    await provider.appData.readAppFile('settings.json');
    const special = graph.requests.filter((r) => new URL(r.url).pathname.includes('/special/approot'));
    // Only GETs of the folder itself, never a path or a POST under it (a personal OneDrive refused that).
    expect(special.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(['GET /v1.0/me/drive/special/approot']);
    const root = graph.approotId();
    expect(graph.requests.some((r) => r.method === 'POST' && new URL(r.url).pathname === `/v1.0/me/drive/items/${root}/children`)).toBe(true);
    expect(graph.items.get(project.id)!.parentId).toBe(root);
  });

  it('forgetSignIn() forgets the sign-in and the app folder, and is not connected until it connects again', async () => {
    const graph = fakeGraph();
    const auth = Object.assign(graph.auth(), { forget: vi.fn() });
    const provider = new OneDriveProvider(auth, (i, init) => graph.fetch(i, init), { sleep: async () => {} });
    await provider.connect();
    await provider.listProjects();
    provider.forgetSignIn();
    expect(auth.forget).toHaveBeenCalledTimes(1);
    expect(provider.isConnected()).toBe(false);
    await provider.connect();
    await provider.listProjects();
    // Another account may have been chosen: its app folder is looked up afresh.
    const special = graph.requests.filter((r) => new URL(r.url).pathname.endsWith('/special/approot'));
    expect(special).toHaveLength(2);
  });

  it('a remembered app folder id that is gone is looked up again once', async () => {
    const { graph, provider } = await connected();
    graph.remove(graph.approotId()); // the writer deleted the app's own folder in Apps
    expect(await provider.listProjects()).toEqual([]);
    const again = await provider.createProject('Again');
    expect(graph.items.get(again.id)!.parentId).toBe(graph.approotId());
    expect(await provider.listProjects()).toEqual([again]);
  });

  it('a 400 from Graph keeps its code, and nothing else from the answer', async () => {
    const { graph, provider, project } = await connected();
    graph.failWith(400, 1, undefined, 'invalidRequest');
    const error = (await provider.list(project).catch((e: unknown) => e)) as GraphError;
    expect(error).toBeInstanceOf(GraphError);
    expect(error.status).toBe(400);
    expect(error.code).toBe('invalidRequest');
    expect(error.message).not.toMatch(/request-id|fake-request|Invalid request/);
  });

  it('ignores files in the app folder and lists folders as books', async () => {
    const { graph, provider, project } = await connected();
    graph.addItem('stray.txt', graph.approotId(), 'x');
    expect(await provider.listProjects()).toEqual([project]);
  });

  it('the folder of shared copies is never a book; a book called “Shared copies” still is (step 11, F21)', async () => {
    const { graph, provider, project } = await connected();
    const root = graph.approotId();
    // Sharing's folder: Word copies, no project.json. And the name it takes when a book has the first.
    graph.addItem('The Salt Road.docx', graph.addItem('Shared copies', root).id, 'docx');
    expect(await provider.listProjects()).toEqual([project]);
    const book = await provider.createProject('Shared copies');
    expect(graph.items.get(book.id)!.name).toBe('Shared copies (2)');
    await provider.write(book, 'project.json', '{}', null);
    graph.addItem('Other.docx', graph.addItem('Shared copies (3)', root).id, 'docx');
    graph.addItem('Shared copies (4)', root); // empty: made by sharing, nothing in it yet
    graph.addItem('SHARED COPIES (20)', root); // OneDrive does not tell capitals from small letters
    expect(await provider.listProjects()).toEqual([project, { id: book.id, title: 'Shared copies (2)' }]);
    // The book is used as any other.
    await provider.write(book, 'manuscript/a.md', 'Text', null);
    expect((await provider.list(book)).map((f) => f.path).sort()).toEqual(['manuscript/a.md', 'project.json']);
  });

  it('only a folder named as the copies folder is looked into: one request more for each, none for any other book', async () => {
    const { graph, provider } = await connected();
    await provider.createProject('Second');
    graph.addItem('Shared copies', graph.approotId());
    const before = graph.requests.length;
    await provider.listProjects();
    const sent = graph.requests.slice(before).map((r) => `${r.method} ${decodeURIComponent(new URL(r.url).pathname)}`);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/^GET \/v1\.0\/me\/drive\/items\/[^/]+:\/project\.json$/);
  });

  it('a book whose title only starts like the copies folder is a book without being looked into', async () => {
    const { graph, provider, project } = await connected();
    const names = ['Shared copies of mine', 'Shared copies (x)', 'Shared copies (1)', 'Shared copies (21)', 'My Shared copies'];
    const made = names.map((name) => ({ id: graph.addItem(name, graph.approotId()).id, title: name }));
    const before = graph.requests.length;
    expect(await provider.listProjects()).toEqual([project, ...made]);
    expect(graph.requests.length - before).toBe(1);
  });

  it('gives a second book with the same title its own folder', async () => {
    const { graph, provider, project } = await connected();
    const twin = await provider.createProject('My Book');
    expect(graph.items.get(twin.id)!.name).toBe('My Book (2)');
    expect(twin.id).not.toBe(project.id);
  });

  it('makes a safe folder name from the title', async () => {
    const { graph, provider } = setup();
    await provider.connect();
    const ref = await provider.createProject('  A/B: "C"?  ');
    expect(graph.items.get(ref.id)!.name).toBe('AB C');
    const empty = await provider.createProject('***');
    expect(graph.items.get(empty.id)!.name).toBe('Untitled');
  });

  it('a book folder made but whose answer was lost is adopted, not made twice', async () => {
    const { graph, provider } = setup();
    await provider.connect();
    loseNextResponse(graph, 'POST', '/children');
    await expect(provider.createProject('Lost')).rejects.toBeInstanceOf(OfflineError);
    const ref = await provider.createProject('Lost');
    expect(graph.children(graph.approotId()).map((i) => i.name)).toEqual(['Lost']);
    expect(graph.items.get(ref.id)!.name).toBe('Lost');
  });

  it('revision is the item eTag; writes send If-Match and a 412 becomes ConflictError', async () => {
    const { graph, provider, project } = await connected();
    const { revision } = await provider.write(project, 'manuscript/a.md', 'one', null);
    const item = fileAt(graph, project, 'manuscript/a.md')!;
    expect(revision).toBe(item.eTag);
    expect((await provider.list(project))[0]!.revision).toBe(item.eTag);
    expect((await provider.read(project, 'manuscript/a.md')).revision).toBe(item.eTag);

    const next = await provider.write(project, 'manuscript/a.md', 'two', revision);
    const put = graph.requests.filter((r) => r.method === 'PUT' && r.url.endsWith(`/items/${item.id}/content`));
    expect(put.at(-1)!.ifMatch).toBe(revision);

    // Another device writes between the check and the upload: OneDrive's 412 is a conflict.
    graph.afterRequest('GET', 'manuscript/a.md', () => graph.setContent(item.id, 'other device'));
    await expect(provider.write(project, 'manuscript/a.md', 'three', next.revision)).rejects.toBeInstanceOf(ConflictError);
    expect(graph.textOf(item.id)).toBe('other device');
  });

  it('remove sends If-Match and a 412 becomes ConflictError', async () => {
    const { graph, provider, project } = await connected();
    const { revision } = await provider.write(project, 'trash/a.md', 'one', null);
    const item = fileAt(graph, project, 'trash/a.md')!;
    graph.afterRequest('GET', 'trash/a.md', () => graph.setContent(item.id, 'changed'));
    await expect(provider.remove(project, 'trash/a.md', revision)).rejects.toBeInstanceOf(ConflictError);
    expect(graph.textOf(item.id)).toBe('changed');
    const fresh = await provider.read(project, 'trash/a.md');
    await provider.remove(project, 'trash/a.md', fresh.revision);
    const del = graph.requests.filter((r) => r.method === 'DELETE');
    expect(del.at(-1)!.ifMatch).toBe(fresh.revision);
    expect(graph.items.has(item.id)).toBe(false);
  });

  it('create uses @microsoft.graph.conflictBehavior=fail and a 409 becomes ConflictError', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'project.json', 'mine', null);
    const create = graph.requests.find((r) => r.method === 'PUT' && r.url.includes('project.json'))!;
    expect(new URL(create.url).searchParams.get('@microsoft.graph.conflictBehavior')).toBe('fail');
    // Another device created the file first.
    const other = setup(graph).provider;
    await expect(other.write(project, 'project.json', 'theirs', null)).rejects.toBeInstanceOf(ConflictError);
    expect(graph.textOf(fileAt(graph, project, 'project.json')!.id)).toBe('mine');
  });

  it('a create whose answer was lost is adopted when the file holds the text sent', async () => {
    const { graph, provider, project } = await connected();
    loseNextResponse(graph, 'PUT', 'a.md');
    await expect(provider.write(project, 'manuscript/a.md', 'first', null)).rejects.toBeInstanceOf(OfflineError);
    const { revision } = await provider.write(project, 'manuscript/a.md', 'first', null);
    expect(revision).toBe(fileAt(graph, project, 'manuscript/a.md')!.eTag);
    // An earlier text this provider sent is updated to the new one.
    loseNextResponse(graph, 'PUT', 'b.md');
    await expect(provider.write(project, 'manuscript/b.md', 'v1', null)).rejects.toBeInstanceOf(OfflineError);
    await provider.write(project, 'manuscript/b.md', 'v2', null);
    expect(graph.textOf(fileAt(graph, project, 'manuscript/b.md')!.id)).toBe('v2');
  });

  it('a lost create whose file was changed since by someone else is a ConflictError', async () => {
    const { graph, provider, project } = await connected();
    loseNextResponse(graph, 'PUT', 'a.md');
    await expect(provider.write(project, 'manuscript/a.md', 'mine', null)).rejects.toBeInstanceOf(OfflineError);
    graph.setContent(fileAt(graph, project, 'manuscript/a.md')!.id, 'theirs');
    await expect(provider.write(project, 'manuscript/a.md', 'mine', null)).rejects.toBeInstanceOf(ConflictError);
    expect(graph.textOf(fileAt(graph, project, 'manuscript/a.md')!.id)).toBe('theirs');
  });

  it('lists more than 200 children by following @odata.nextLink', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'manuscript/first.md', 'x', null);
    const folder = child(graph, project.id, 'manuscript')!;
    for (let i = 0; i < 230; i++) graph.addItem(`s${i}.md`, folder.id, `t${i}`);
    for (let i = 0; i < 205; i++) graph.addItem(`b${i}`, graph.approotId());
    const files = await provider.list(project);
    expect(files).toHaveLength(231);
    expect((await provider.listProjects()).length).toBe(206);
    expect(graph.requests.some((r) => new URL(r.url).searchParams.has('$skiptoken'))).toBe(true);
  });

  it('lists only the book format: project.json and .md files in manuscript, bible and trash', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'project.json', '{}', null);
    await provider.write(project, 'bible/x.md', 'x', null);
    graph.addItem('notes.txt', project.id, 'n');
    graph.addItem('other', project.id);
    graph.addItem('.hidden.md', child(graph, project.id, 'bible')!.id, 'h');
    graph.addItem('pic.png', child(graph, project.id, 'bible')!.id, 'p');
    expect((await provider.list(project)).map((f) => f.path).sort()).toEqual(['bible/x.md', 'project.json']);
  });

  it('a file this session wrote that a listing misses is confirmed by its path, not treated as absent', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'kept', null);
    const folderId = child(graph, project.id, 'manuscript')!.id;
    // A listing that lags behind the write: children of the folder come back empty once.
    const original = graph.fetch;
    let lag = true;
    graph.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (lag && url.startsWith(`${GRAPH}/me/drive/items/${folderId}/children`)) {
        lag = false;
        return new Response(JSON.stringify({ value: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return original(input, init);
    };
    expect((await provider.list(project)).map((f) => f.path)).toEqual(['manuscript/a.md']);
  });

  it('reads through the pre-authenticated download URL without an Authorization header', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'é — 😀', null);
    expect((await provider.read(project, 'manuscript/a.md')).text).toBe('é — 😀');
    const download = graph.requests.find((r) => r.url.includes('/__download/'))!;
    expect(download.authorization).toBeNull();
    for (const r of graph.requests.filter((x) => !x.url.includes('/__'))) expect(r.authorization).toMatch(/^Bearer /);
  });

  it('a missing file is FileMissingError', async () => {
    const { provider, project } = await connected();
    await expect(provider.read(project, 'bible/none.md')).rejects.toBeInstanceOf(FileMissingError);
  });

  it('files above 4 MB go through an upload session, without the Authorization header', async () => {
    const { graph, provider, project } = await connected();
    const big = 'a'.repeat(4 * 1024 * 1024 + 10);
    const { revision } = await provider.write(project, 'manuscript/big.md', big, null);
    const item = fileAt(graph, project, 'manuscript/big.md')!;
    expect(item.content!.length).toBe(big.length);
    expect(revision).toBe(item.eTag);
    const chunks = graph.requests.filter((r) => r.url.includes('/__upload/'));
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.authorization).toBeNull();
    expect(graph.requests.some((r) => r.url.endsWith('big.md:/createUploadSession'))).toBe(true);

    const bigger = `${big}b`;
    const next = await provider.write(project, 'manuscript/big.md', bigger, revision);
    expect(graph.textOf(item.id)).toBe(bigger);
    const session = graph.requests.filter((r) => r.url.endsWith(`/items/${item.id}/createUploadSession`));
    expect(session.at(-1)!.ifMatch).toBe(revision);
    graph.setContent(item.id, 'changed elsewhere');
    await expect(provider.write(project, 'manuscript/big.md', big, next.revision)).rejects.toBeInstanceOf(ConflictError);
  });

  it('a 401 invalidates the token and retries once; a second 401 throws AuthRequiredError', async () => {
    const { graph, auth, provider, project } = await connected();
    graph.expireTokens();
    await provider.write(project, 'project.json', '{}', null);
    expect(auth.invalidations).toBe(1);
    graph.failWith(401, 2, undefined, 'InvalidAuthenticationToken');
    await expect(provider.list(project)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(auth.invalidations).toBe(3);
  });

  it('403 is a GraphError, never a sign-in; 507 is a GraphError for a full OneDrive; neither is retried', async () => {
    const { graph, provider, project, sleeps } = await connected();
    graph.failWith(403, 1, undefined, 'accessDenied');
    const refused = await provider.list(project).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(GraphError);
    expect(refused).not.toBeInstanceOf(AuthRequiredError);
    expect((refused as GraphError).status).toBe(403);
    graph.failWith(507, 1, undefined, 'quotaLimitReached');
    const error = await provider.write(project, 'project.json', '{}', null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GraphError);
    expect((error as GraphError).status).toBe(507);
    expect((error as GraphError).code).toBe('quotaLimitReached');
    expect(sleeps).toEqual([]);
  });

  it('429 honours Retry-After; 5xx is retried with backoff up to 4 times, then OfflineError', async () => {
    const { graph, provider, project, sleeps } = await connected();
    graph.failWith(429, 1, 7);
    await provider.list(project);
    expect(sleeps).toEqual([7000]);

    sleeps.length = 0;
    graph.failWith(503, 2);
    await provider.list(project);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).toBeGreaterThanOrEqual(1000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(2000);

    sleeps.length = 0;
    graph.failWith(500, 5);
    await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
    expect(sleeps).toHaveLength(4);
    expect(sleeps[3]).toBeGreaterThanOrEqual(8000);
  });

  it('a network failure, a request that takes over the timeout and a body cut off are OfflineError', async () => {
    const { graph, provider, project } = await connected();
    graph.failNetwork(1);
    await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);

    const slow = setup(graph, 50);
    const original = graph.fetch;
    graph.fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    await expect(slow.provider.list(project)).rejects.toBeInstanceOf(OfflineError);

    graph.fetch = async () =>
      new Response(new ReadableStream({ start: (c) => c.error(new TypeError('network error')) }), { status: 200 });
    await expect(provider.list(project)).rejects.toBeInstanceOf(OfflineError);
    graph.fetch = original;
  });

  it('a missing book folder throws RemoteGoneError', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'manuscript/a.md', 'x', null);
    graph.remove(project.id);
    await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
    await expect(provider.read(project, 'manuscript/a.md')).rejects.toBeInstanceOf(RemoteGoneError);
    await expect(provider.write(project, 'manuscript/b.md', 'y', null)).rejects.toBeInstanceOf(RemoteGoneError);
    await expect(provider.write(project, 'manuscript/a.md', 'y', 'rev')).rejects.toBeInstanceOf(RemoteGoneError);
    await expect(provider.remove(project, 'manuscript/a.md', 'rev')).rejects.toBeInstanceOf(RemoteGoneError);
  });

  it('a sub-folder removed by hand is made again on the next create', async () => {
    const { graph, provider, project } = await connected();
    await provider.write(project, 'bible/a.md', 'x', null);
    graph.remove(child(graph, project.id, 'bible')!.id);
    await provider.write(project, 'bible/b.md', 'y', null);
    expect(graph.textOf(fileAt(graph, project, 'bible/b.md')!.id)).toBe('y');
  });

  it('refuses paths outside the book format', async () => {
    const { provider, project } = await connected();
    await expect(provider.write(project, '../x.md', 'x', null)).rejects.toThrow('Invalid path');
    await expect(provider.read(project, 'manuscript/a.txt')).rejects.toThrow('Invalid path');
  });
});

describe('OneDriveProvider picture files', () => {
  const JPG = picturePath('k3v9q2m8x1ab', 'jpg');
  const PNG = picturePath('p4w8r2n6y0cd', 'png');
  const TRASHED = pictureTrashPath('t7v3n9q2w4ex', 'jpg');
  /** The folder list of the build before pictures (SYNCED_FOLDERS before step 7). */
  const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes'];
  const puts = (graph: FakeGraph) => graph.requests.filter((r) => r.method === 'PUT');

  it('creates a picture with a simple upload (conflictBehavior=fail, its image type), even at 4,000,000 bytes, and replaces it by id with If-Match', async () => {
    const { graph, provider, project } = await connected();
    const big = pictureBytes(4_000_000);
    const { revision } = await provider.writeBytes(project, PNG, big, 'image/png', null);
    const item = fileAt(graph, project, PNG)!;
    expect(graph.bytesOf(item.id)).toEqual(big);
    expect(revision).toBe(item.eTag);
    const [create] = puts(graph);
    expect(new URL(create!.url).pathname).toBe(`/v1.0/me/drive/items/${child(graph, project.id, 'images')!.id}:/p4w8r2n6y0cd.png:/content`);
    expect(new URL(create!.url).searchParams.get('@microsoft.graph.conflictBehavior')).toBe('fail');
    expect(create!.contentType).toBe('image/png');
    expect(create!.authorization).toMatch(/^Bearer /);
    expect(graph.requests.some((r) => r.url.includes('createUploadSession') || r.url.includes('/__upload/'))).toBe(false);

    const next = pictureBytes(1000, 3);
    const second = await provider.writeBytes(project, PNG, next, 'image/png', revision);
    const replace = puts(graph).at(-1)!;
    expect(new URL(replace.url).pathname).toBe(`/v1.0/me/drive/items/${item.id}/content`);
    expect(replace.ifMatch).toBe(revision);
    expect(replace.contentType).toBe('image/png');
    expect(graph.bytesOf(item.id)).toEqual(next);
    expect(second.revision).toBe(item.eTag);
  });

  it('reads a picture through the pre-authenticated download URL, without the token, byte for byte', async () => {
    const { graph, provider, project } = await connected();
    // Not valid UTF-8: a lone continuation byte, an overlong form, a cut-off sequence, a BOM.
    const bytes = new Uint8Array([0x80, 0xc0, 0xaf, 0xe2, 0x82, 0xff, 0xfe, 0xef, 0xbb, 0xbf, 0x00]);
    await provider.writeBytes(project, JPG, bytes, 'image/jpeg', null);
    expect((await setup(graph).provider.readBytes(project, JPG)).bytes).toEqual(bytes);
    const download = graph.requests.filter((r) => r.url.includes('/__download/')).at(-1)!;
    expect(download.authorization).toBeNull();
    for (const r of graph.requests.filter((x) => !x.url.includes('/__'))) {
      expect(new URL(r.url).origin).toBe('https://graph.microsoft.com');
      expect(r.authorization).toMatch(/^Bearer /);
    }
  });

  it('refuses a picture too large, empty, of the wrong type or at a text path before any request', async () => {
    const { graph, provider, project } = await connected();
    const before = graph.requests.length;
    await expect(provider.writeBytes(project, JPG, new Uint8Array(4_000_001), 'image/jpeg', null)).rejects.toThrow('at most 4,000,000 bytes');
    await expect(provider.writeBytes(project, JPG, new Uint8Array(), 'image/jpeg', null)).rejects.toThrow('cannot be empty');
    await expect(provider.writeBytes(project, JPG, pictureBytes(10), 'image/png', null)).rejects.toThrow('stored as image/jpeg');
    await expect(provider.writeBytes(project, 'manuscript/a.md', pictureBytes(10), 'image/jpeg', null)).rejects.toThrow('Not a picture file');
    await expect(provider.readBytes(project, 'project.json')).rejects.toThrow('Not a picture file');
    await expect(provider.read(project, JPG)).rejects.toThrow('Not a text file');
    await expect(provider.write(project, TRASHED, 'text', null)).rejects.toThrow('Not a text file');
    expect(graph.requests.length).toBe(before);
  });

  it('lists picture files in images/ and the trash, and nothing else there', async () => {
    const { graph, provider, project } = await connected();
    await provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null);
    await provider.writeBytes(project, TRASHED, pictureBytes(10), 'image/jpeg', null);
    await provider.write(project, 'manuscript/a.md', 'a', null);
    const images = child(graph, project.id, 'images')!;
    for (const name of ['.hidden.jpg', '~lock.png', 'a.webp', 'a.jpeg', 'a.md', 'IMG_2041.jpg', 'ABCDEFGHIJKL.png']) graph.addItem(name, images.id, pictureBytes(3));
    graph.addItem('x1x1x1x1x1x1.jpg', graph.addItem('sub', images.id).id, pictureBytes(3));
    graph.addItem('y1y1y1y1y1y1.jpg', child(graph, project.id, 'manuscript')!.id, pictureBytes(3));
    graph.addItem('z1z1z1z1z1z1.png', project.id, pictureBytes(3));
    expect((await setup(graph).provider.list(project)).map((f) => f.path).sort()).toEqual([TRASHED, JPG, 'manuscript/a.md'].sort());
  });

  it('a create whose answer was lost is adopted when the file holds the bytes sent; other bytes there are a conflict', async () => {
    const { graph, provider, project } = await connected();
    loseNextResponse(graph, 'PUT', 'k3v9q2m8x1ab.jpg');
    await expect(provider.writeBytes(project, JPG, pictureBytes(100), 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
    const { revision } = await provider.writeBytes(project, JPG, pictureBytes(100), 'image/jpeg', null);
    expect(revision).toBe(fileAt(graph, project, JPG)!.eTag);

    loseNextResponse(graph, 'PUT', 'p4w8r2n6y0cd.png');
    await expect(provider.writeBytes(project, PNG, pictureBytes(100), 'image/png', null)).rejects.toBeInstanceOf(OfflineError);
    graph.setContent(fileAt(graph, project, PNG)!.id, 'changed elsewhere');
    await expect(provider.writeBytes(project, PNG, pictureBytes(100), 'image/png', null)).rejects.toBeInstanceOf(ConflictError);
    expect(graph.textOf(fileAt(graph, project, PNG)!.id)).toBe('changed elsewhere');
  });

  it('a picture file over 4,000,000 bytes is refused by the item’s size, without downloading it, and left there', async () => {
    const { graph, provider, project } = await connected();
    await provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null);
    const big = graph.addItem('p4w8r2n6y0cd.png', child(graph, project.id, 'images')!.id, new Uint8Array(4_000_001));
    const downloads = () => graph.requests.filter((r) => r.url.includes('/__download/') || r.url.endsWith('/content')).length;
    const before = downloads();
    await expect(provider.readBytes(project, PNG)).rejects.toMatchObject({ name: 'PictureTooLargeError', path: PNG, size: 4_000_001 });
    expect(downloads()).toBe(before);
    expect(graph.items.has(big.id)).toBe(true);
  });

  it('OneDrive giving a picture a new eTag after the upload (F36) never leads to an overwrite: the old revision is a conflict, the bytes stay', async () => {
    const { graph, provider, project } = await connected();
    const { revision } = await provider.writeBytes(project, JPG, pictureBytes(200), 'image/jpeg', null);
    const item = fileAt(graph, project, JPG)!;
    graph.touchItem(item.id);
    expect(item.eTag).not.toBe(revision);
    await expect(provider.writeBytes(project, JPG, pictureBytes(300), 'image/jpeg', revision)).rejects.toBeInstanceOf(ConflictError);
    await expect(provider.remove(project, JPG, revision)).rejects.toBeInstanceOf(ConflictError);
    const listed = (await provider.list(project)).find((f) => f.path === JPG)!;
    expect(listed.revision).toBe(item.eTag);
    expect(await provider.readBytes(project, JPG)).toEqual({ bytes: pictureBytes(200), revision: item.eTag });
  });

  describe('the byte timeout (30 s plus 1 s per 20 kB, preflight F4)', () => {
    /** Answers every request matching `slow` after `ms`; the rest at once. */
    function slowGraph(slow: (url: URL, method: string) => boolean, ms: number) {
      const graph = fakeGraph();
      const provider = new OneDriveProvider(
        graph.auth(),
        async (input, init) => {
          const request = new Request(input, init);
          if (slow(new URL(request.url), request.method)) await new Promise((r) => setTimeout(r, ms));
          return graph.fetch(input, init);
        },
        { sleep: async () => {}, timeoutMs: 30 },
      );
      return { graph, provider };
    }
    const isUpload = (url: URL, method: string) => method === 'PUT' && url.pathname.endsWith('/content');
    const isDownload = (url: URL) => url.pathname.includes('/__download/');

    it('an upload or download of a picture gets its own allowance; text keeps the usual one', async () => {
      const up = slowGraph(isUpload, 300);
      await up.provider.connect();
      const project = await up.provider.createProject('B');
      await expect(up.provider.write(project, 'manuscript/a.md', 'a', null)).rejects.toBeInstanceOf(OfflineError);
      await expect(up.provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null)).resolves.toBeDefined();

      const down = slowGraph(isDownload, 300);
      const ref = await down.provider.createProject('C');
      down.graph.addItem('project.json', ref.id, '{}');
      down.graph.addItem('k3v9q2m8x1ab.jpg', down.graph.addItem('images', ref.id).id, pictureBytes(10));
      await expect(down.provider.read(ref, 'project.json')).rejects.toBeInstanceOf(OfflineError);
      expect((await down.provider.readBytes(ref, JPG)).bytes).toEqual(pictureBytes(10));
    });

    it('a picture upload that takes longer than its allowance is OfflineError', async () => {
      const { provider } = slowGraph(isUpload, 1300); // 10 bytes: 30 ms + 1 s
      await provider.connect();
      const project = await provider.createProject('B');
      await expect(provider.writeBytes(project, JPG, pictureBytes(10), 'image/jpeg', null)).rejects.toBeInstanceOf(OfflineError);
    });
  });

  describe('a device on the build before pictures (its folders without images)', () => {
    it('neither lists nor touches a picture file; its text goes on as before; every picture is left as it was', async () => {
      const { graph, provider: today, project } = await connected();
      await today.write(project, 'project.json', '{}', null);
      await today.writeBytes(project, JPG, pictureBytes(500), 'image/jpeg', null);
      await today.writeBytes(project, TRASHED, pictureBytes(600), 'image/jpeg', null);
      const snapshot = () =>
        [...graph.items.values()]
          .filter((i) => /\.(jpg|png)$/.test(i.name))
          .map((i) => ({ id: i.id, eTag: i.eTag, parent: i.parentId, bytes: [...graph.bytesOf(i.id)] }));
      const before = snapshot();
      expect(before).toHaveLength(2);

      const old = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {}, folders: OLD_FOLDERS });
      expect((await old.list(project)).map((f) => f.path)).toEqual(['project.json']);
      const requests = graph.requests.length;
      for (const call of [
        () => old.readBytes(project, JPG),
        () => old.writeBytes(project, JPG, pictureBytes(1), 'image/jpeg', null),
        () => old.remove(project, JPG, 'any'),
        () => old.remove(project, TRASHED, 'any'),
      ]) {
        await expect(call()).rejects.toThrow('Invalid path');
      }
      expect(graph.requests.length).toBe(requests);
      const scene = await old.write(project, 'manuscript/s.md', 'scene', null);
      await old.write(project, 'trash/s.md', 'scene', null);
      await old.remove(project, 'manuscript/s.md', scene.revision);
      expect((await old.list(project)).map((f) => f.path).sort()).toEqual(['project.json', 'trash/s.md']);
      expect(snapshot()).toEqual(before);
    });
  });
});

describe('the download link', () => {
  it('a link that is not https is never fetched: the file is read through /content with the token', async () => {
    const graph = fakeGraph();
    const fetched: string[] = [];
    const provider = new OneDriveProvider(
      graph.auth(),
      async (input, init) => {
        const url = new Request(input, init).url;
        fetched.push(url);
        const response = await graph.fetch(input, init);
        const type = response.headers.get('Content-Type') ?? '';
        if (!type.includes('json')) return response;
        const text = (await response.text()).replaceAll(`${GRAPH}/__download/`, 'http://graph.microsoft.com/v1.0/__download/');
        return new Response(text, { status: response.status, headers: response.headers });
      },
      { sleep: async () => {} },
    );
    await provider.connect();
    const project = await provider.createProject('My Book');
    await provider.write(project, 'manuscript/a.md', 'text', null);
    expect((await provider.read(project, 'manuscript/a.md')).text).toBe('text');
    expect(fetched.filter((u) => u.startsWith('http:'))).toEqual([]);
  });
});

describe('OneDriveProvider app files', () => {
  it('keeps them at the root of the app folder, where they never count as books', async () => {
    const { graph, provider, project } = await connected();
    await provider.appData.writeAppFile('settings.json', '{"version":1}', null);
    expect(child(graph, graph.approotId(), 'settings.json')?.content).not.toBeNull();
    expect(await provider.listProjects()).toEqual([project]);
  });

  it('an update sends If-Match, so OneDrive itself refuses a stale one', async () => {
    const { graph, provider } = await connected();
    const first = await provider.appData.writeAppFile('vault.json', 'v1', null);
    await provider.appData.writeAppFile('vault.json', 'v2', first.revision);
    const puts = graph.requests.filter((r) => r.method === 'PUT' && r.url.includes('/content'));
    expect(puts.at(-1)?.ifMatch).toBe(first.revision);
  });

  it('a 403 for an app file is AppDataUnavailableError', async () => {
    const { graph, provider } = await connected();
    graph.failWith(403, 1, undefined, 'accessDenied');
    await expect(provider.appData.readAppFile('settings.json')).rejects.toBeInstanceOf(AppDataUnavailableError);
  });
});
