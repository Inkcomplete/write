// The fake Graph's own tests for what sharing added (step 11 T6; plan Task 11 as cut down by
// preflight F1, with F8, F18, F21): `$select` and `webUrl`, conflictBehavior=rename, createLink,
// a copy's permissions, and the strictness of an upload session. The fake stays strict: anything
// else it is asked is refused, so a mistake in the sharing code shows up as a failed test.
import { describe, expect, it } from 'vitest';
import { GRAPH, fakeGraph } from './fakeGraph';

const WORD_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const WORD = new Uint8Array([0x50, 0x4b, 3, 4, 0, 255, 13, 10, 45, 45, 0x80, 0xfe]);
const CHUNK = 10 * 320 * 1024;

function setup() {
  const graph = fakeGraph();
  const token = graph.issueToken();
  const call = (method: string, url: string, init: { headers?: Record<string, string>; body?: string | Uint8Array; auth?: boolean } = {}) =>
    graph.fetch(url, {
      method,
      headers: { ...(init.auth === false ? {} : { Authorization: `Bearer ${token}` }), ...init.headers },
      body: init.body as BodyInit | undefined,
    });
  const json = (body: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const folder = graph.addItem('Shared copies', graph.approotId());
  const copy = graph.addItem('The Salt Road.docx', folder.id, WORD);
  const item = (id: string) => `${GRAPH}/me/drive/items/${id}`;
  return { graph, token, call, json, folder, copy, item };
}

const codeOf = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;
const VIEW_LINK = { type: 'view', scope: 'anonymous' };

describe('an item as sharing reads it', () => {
  it('$select answers the named fields only; a file has a webUrl on a OneDrive host and the Word type', async () => {
    const s = setup();
    const response = await s.call('GET', `${s.item(s.copy.id)}?$select=id,name,parentReference,webUrl,file`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['file', 'id', 'name', 'parentReference', 'webUrl']);
    expect(body.parentReference).toEqual({ driveId: 'drive1', id: s.folder.id });
    expect(body.file).toEqual({ mimeType: WORD_MIME });
    expect(new URL(body.webUrl as string).hostname).toBe('onedrive.live.com');
    expect(body.webUrl).not.toContain(s.token);
  });

  it('$select with a field the fake does not know, and any other query parameter, are refused', async () => {
    const s = setup();
    expect((await s.call('GET', `${s.item(s.copy.id)}?$select=id,permissions`)).status).toBe(400);
    expect((await s.call('GET', `${s.item(s.copy.id)}?$expand=permissions`)).status).toBe(400);
  });
});

describe('conflictBehavior=rename', () => {
  const put = (s: ReturnType<typeof setup>, name: string, behaviour: string) =>
    s.call('PUT', `${s.item(s.folder.id)}:/${encodeURIComponent(name)}:/content?${encodeURIComponent('@microsoft.graph.conflictBehavior')}=${behaviour}`, {
      headers: { 'Content-Type': WORD_MIME },
      body: WORD,
    });

  it('a simple upload onto a taken name makes a second file with a number, and leaves the first alone', async () => {
    const s = setup();
    const first = await put(s, 'The Salt Road.docx', 'rename');
    expect(first.status).toBe(201);
    const made = (await first.json()) as { id: string; name: string; webUrl: string };
    expect(made.id).not.toBe(s.copy.id);
    expect(made.name).toBe('The Salt Road 1.docx');
    expect(s.graph.bytesOf(made.id)).toEqual(WORD);
    const second = (await (await put(s, 'The Salt Road.docx', 'rename')).json()) as { name: string };
    expect(second.name).toBe('The Salt Road 2.docx');
    expect(s.graph.children(s.folder.id).map((i) => i.name)).toEqual(['The Salt Road.docx', 'The Salt Road 1.docx', 'The Salt Road 2.docx']);
  });

  it('a free name is used as it is; a behaviour the fake does not know is refused', async () => {
    const s = setup();
    expect(((await (await put(s, 'Other.docx', 'rename')).json()) as { name: string }).name).toBe('Other.docx');
    expect((await put(s, 'Third.docx', 'overwrite')).status).toBe(400);
  });

  it('an upload session with rename does the same', async () => {
    const s = setup();
    const start = await s.call('POST', `${s.item(s.folder.id)}:/${encodeURIComponent('The Salt Road.docx')}:/createUploadSession`, s.json({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }));
    expect(start.status).toBe(200);
    const { uploadUrl } = (await start.json()) as { uploadUrl: string };
    const done = await s.call('PUT', uploadUrl, { auth: false, headers: { 'Content-Range': `bytes 0-${WORD.length - 1}/${WORD.length}` }, body: WORD });
    expect(done.status).toBe(201);
    expect(((await done.json()) as { name: string }).name).toBe('The Salt Road 1.docx');
  });
});

describe('an upload session is strict', () => {
  async function session(s: ReturnType<typeof setup>) {
    const start = await s.call('POST', `${s.item(s.folder.id)}:/Big.docx:/createUploadSession`, s.json({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }));
    return ((await start.json()) as { uploadUrl: string }).uploadUrl;
  }
  const big = new Uint8Array(2 * CHUNK + 1000).map((_, i) => (i * 31) % 251);

  it('a request to the upload address that carries Authorization is refused, and nothing is stored', async () => {
    const s = setup();
    const url = await session(s);
    const refused = await s.call('PUT', url, { headers: { 'Content-Range': `bytes 0-${WORD.length - 1}/${WORD.length}` }, body: WORD });
    expect(refused.status).toBe(401);
    expect(s.graph.children(s.folder.id).map((i) => i.name)).toEqual(['The Salt Road.docx']);
  });

  it('three chunks, the last shorter: 202, 202, then the item with the bytes whole', async () => {
    const s = setup();
    const url = await session(s);
    const send = (from: number, to: number) => s.call('PUT', url, { auth: false, headers: { 'Content-Range': `bytes ${from}-${to - 1}/${big.length}` }, body: big.slice(from, to) });
    expect((await send(0, CHUNK)).status).toBe(202);
    expect((await send(CHUNK, 2 * CHUNK)).status).toBe(202);
    const last = await send(2 * CHUNK, big.length);
    expect(last.status).toBe(201);
    expect(s.graph.bytesOf(((await last.json()) as { id: string }).id)).toEqual(big);
  });

  it('a chunk that is not a multiple of 320 KiB, a range out of order, a range that does not match the bytes, and no Content-Range are refused', async () => {
    const s = setup();
    const url = await session(s);
    const send = (range: string | null, body: Uint8Array) => s.call('PUT', url, { auth: false, headers: range === null ? {} : { 'Content-Range': range }, body });
    expect((await send(`bytes 0-999/${big.length}`, big.slice(0, 1000))).status).toBe(400);
    expect((await send(`bytes ${CHUNK}-${2 * CHUNK - 1}/${big.length}`, big.slice(CHUNK, 2 * CHUNK))).status).toBe(416);
    expect((await send(`bytes 0-${CHUNK - 1}/${big.length}`, big.slice(0, CHUNK - 1))).status).toBe(416);
    expect((await send(null, big.slice(0, CHUNK))).status).toBe(400);
  });

  it('a simple upload over 4 MiB is refused', async () => {
    const s = setup();
    const response = await s.call('PUT', `${s.item(s.folder.id)}:/Big.docx:/content?${encodeURIComponent('@microsoft.graph.conflictBehavior')}=rename`, { body: new Uint8Array(4 * 1024 * 1024 + 1) });
    expect(response.status).toBe(413);
  });
});

describe('createLink', () => {
  const createLink = (s: ReturnType<typeof setup>, body: unknown = VIEW_LINK, id = s.copy.id) => s.call('POST', `${s.item(id)}/createLink`, s.json(body));

  it('is refused with 403 accessDenied for the app-folder sign-in, unless the fake is told Microsoft allows it', async () => {
    const s = setup();
    expect(s.graph.appFolderMayCreateLinks).toBe(false);
    const refused = await createLink(s);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe('accessDenied');
    expect(s.graph.linksOf(s.copy.id)).toEqual([]);
  });

  it('when allowed: 201 with the permission id and an https link on a OneDrive host; asked again, the same link with 200', async () => {
    const s = setup();
    s.graph.appFolderMayCreateLinks = true;
    const first = await createLink(s);
    expect(first.status).toBe(201);
    const made = (await first.json()) as { id: string; roles: string[]; link: { type: string; scope: string; webUrl: string } };
    expect(made.roles).toEqual(['read']);
    expect(made.link.type).toBe('view');
    expect(made.link.scope).toBe('anonymous');
    expect(new URL(made.link.webUrl).protocol).toBe('https:');
    expect(new URL(made.link.webUrl).hostname).toBe('1drv.ms');
    expect(made.link.webUrl).not.toContain(s.token);
    const again = await createLink(s);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(made.id);
    expect(s.graph.linksOf(s.copy.id)).toEqual([made.link.webUrl]);
  });

  it('an organisation that forbids links anyone can open: 403 with another code, and no link', async () => {
    const s = setup();
    s.graph.appFolderMayCreateLinks = true;
    s.graph.blockAnonymousLinks = true;
    const refused = await createLink(s);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe('invalidRequest');
    expect(s.graph.linksOf(s.copy.id)).toEqual([]);
  });

  it('only a view link that anyone can open may be asked for; a missing item is 404; no sign-in is 401', async () => {
    const s = setup();
    s.graph.appFolderMayCreateLinks = true;
    expect((await createLink(s, { type: 'edit', scope: 'anonymous' })).status).toBe(400);
    expect((await createLink(s, { type: 'view', scope: 'organization' })).status).toBe(400);
    expect((await createLink(s, { ...VIEW_LINK, password: 'x' })).status).toBe(400);
    expect((await createLink(s, VIEW_LINK, 'ITEM999999')).status).toBe(404);
    expect((await s.call('POST', `${s.item(s.copy.id)}/createLink`, { ...s.json(VIEW_LINK), auth: false })).status).toBe(401);
    expect(s.graph.linksOf(s.copy.id)).toEqual([]);
  });
});

describe('a copy’s permissions', () => {
  async function linked() {
    const s = setup();
    s.graph.appFolderMayCreateLinks = true;
    const made = (await (await s.call('POST', `${s.item(s.copy.id)}/createLink`, s.json(VIEW_LINK))).json()) as { id: string; link: { webUrl: string } };
    return { ...s, made };
  }
  const list = async (s: ReturnType<typeof setup>, id = s.copy.id) => {
    const response = await s.call('GET', `${s.item(id)}/permissions`);
    return { status: response.status, value: response.ok ? ((await response.json()) as { value: Array<Record<string, unknown>> }).value : [] };
  };

  it('are listed: the link the app made, and one the writer made in OneDrive (addLink)', async () => {
    const s = await linked();
    const own = s.graph.addLink(s.copy.id);
    const { status, value } = await list(s);
    expect(status).toBe(200);
    expect(value.map((p) => p.id)).toEqual([s.made.id, own.id]);
    expect(value[0]).toEqual({ id: s.made.id, roles: ['read'], link: { type: 'view', scope: 'anonymous', webUrl: s.made.link.webUrl } });
    expect(s.graph.linksOf(s.copy.id)).toHaveLength(2);
  });

  it('a permission that comes from the folder is listed with inheritedFrom and cannot be deleted', async () => {
    const s = await linked();
    const inherited = s.graph.addLink(s.copy.id, { inherited: true });
    const { value } = await list(s);
    expect(value.find((p) => p.id === inherited.id)!.inheritedFrom).toEqual({ driveId: 'drive1', id: s.folder.id });
    const refused = await s.call('DELETE', `${s.item(s.copy.id)}/permissions/${inherited.id}`);
    expect(refused.status).toBe(403);
    expect((await list(s)).value).toHaveLength(2);
  });

  it('DELETE removes one: 204, then 404; the link is gone from linksOf', async () => {
    const s = await linked();
    const url = `${s.item(s.copy.id)}/permissions/${encodeURIComponent(s.made.id)}`;
    expect((await s.call('DELETE', url)).status).toBe(204);
    expect((await s.call('DELETE', url)).status).toBe(404);
    expect(s.graph.linksOf(s.copy.id)).toEqual([]);
    expect((await list(s)).value).toEqual([]);
  });

  it('shapes the real service may send: a direct link listed with an empty inheritedFrom, one with no scope, one for the organisation', async () => {
    const s = await linked();
    const empty = s.graph.addLink(s.copy.id, { emptyInheritedFrom: true });
    const bare = s.graph.addLink(s.copy.id, { scope: null });
    const org = s.graph.addLink(s.copy.id, { scope: 'organization' });
    const value = ((await (await s.call('GET', `${s.item(s.copy.id)}/permissions`)).json()) as { value: Array<Record<string, any>> }).value;
    expect(value.find((p) => p.id === empty.id)!.inheritedFrom).toEqual({});
    expect('scope' in value.find((p) => p.id === bare.id)!.link).toBe(false);
    expect(value.find((p) => p.id === org.id)!.link.scope).toBe('organization');
    // They are the item's own: each can be deleted.
    expect((await s.call('DELETE', `${s.item(s.copy.id)}/permissions/${empty.id}`)).status).toBe(204);
    // Only links anyone can open (or that may be) are counted by linksOf.
    expect(s.graph.linksOf(s.copy.id)).toEqual([s.made.link.webUrl, bare.webUrl]);
  });

  it('deleteLeavesPermissions: a delete answers 204 and the permission is still listed', async () => {
    const s = await linked();
    s.graph.deleteLeavesPermissions = true;
    expect((await s.call('DELETE', `${s.item(s.copy.id)}/permissions/${s.made.id}`)).status).toBe(204);
    expect(s.graph.linksOf(s.copy.id)).toHaveLength(1);
  });

  it('deleting the item takes its links with it; its permissions then answer 404', async () => {
    const s = await linked();
    expect((await s.call('DELETE', s.item(s.copy.id))).status).toBe(204);
    expect(s.graph.linksOf(s.copy.id)).toEqual([]);
    expect((await list(s)).status).toBe(404);
  });

  it('nothing else can be done to a permission', async () => {
    const s = await linked();
    const url = `${s.item(s.copy.id)}/permissions/${s.made.id}`;
    expect((await s.call('PATCH', url, s.json({ roles: ['write'] }))).status).toBe(404);
    expect((await s.call('POST', `${s.item(s.copy.id)}/invite`, s.json({}))).status).toBe(404);
  });
});
