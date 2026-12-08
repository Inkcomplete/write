// The fake Drive's own tests for what sharing added (step 11 T5; plan Task 10, preflight F18): a
// Word upload converted to a Google Doc (multipart and resumable), `about`, permissions, the Word
// update of a Google Doc. The fake stays strict: anything else it is asked is refused, so a
// mistake in the sharing code shows up as a failed test, and the sync provider's rules stand.
import { describe, expect, it } from 'vitest';
import { DOC_MIME, FOLDER_MIME, WORD_MIME, fakeDrive, type FakeDrive } from './fakeDrive';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const encoder = new TextEncoder();
const WORD = new Uint8Array([0x50, 0x4b, 3, 4, 0, 255, 13, 10, 45, 45, 0x80, 0xfe]);

function setup() {
  const drive = fakeDrive();
  const token = drive.issueToken();
  const folder = drive.addFile({ name: 'Shared copies', mimeType: FOLDER_MIME, parents: ['my-drive-root'] });
  const call = (method: string, url: string, init: { headers?: Record<string, string>; body?: string | Uint8Array } = {}) =>
    drive.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...init.headers }, body: init.body as BodyInit | undefined });
  return { drive, token, folder, call };
}

function multipart(metadata: unknown, media: Uint8Array, mediaType: string) {
  const head = encoder.encode(`--b1\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--b1\r\nContent-Type: ${mediaType}\r\n\r\n`);
  const tail = encoder.encode('\r\n--b1--');
  const body = new Uint8Array(head.length + media.length + tail.length);
  body.set(head, 0);
  body.set(media, head.length);
  body.set(tail, head.length + media.length);
  return { headers: { 'Content-Type': 'multipart/related; boundary=b1' }, body };
}

async function makeDoc(s: ReturnType<typeof setup>, extra: Record<string, unknown> = {}): Promise<string> {
  const response = await s.call(
    'POST',
    `${UPLOAD}?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
    multipart({ name: 'The Salt Road', mimeType: DOC_MIME, parents: [s.folder.id], ...extra }, WORD, WORD_MIME),
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { id: string }).id;
}

const reasonOf = async (r: Response) => ((await r.json()) as { error: { errors: Array<{ reason: string }> } }).error.errors[0]!.reason;

describe('a Word upload converted to a Google Doc', () => {
  it('multipart: stored as a Google Doc with its appProperties, the bytes as sent, and a docs.google.com link', async () => {
    const s = setup();
    const response = await s.call(
      'POST',
      `${UPLOAD}?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
      multipart({ name: 'The Salt Road', mimeType: DOC_MIME, parents: [s.folder.id], appProperties: { inkcompleteShare: 'abcdefghijkl' } }, WORD, WORD_MIME),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; name: string; mimeType: string; webViewLink: string };
    expect(body).toEqual({ id: body.id, name: 'The Salt Road', mimeType: DOC_MIME, webViewLink: `https://docs.google.com/document/d/${body.id}/edit?usp=drivesdk` });
    const file = s.drive.files.get(body.id)!;
    expect(file.appProperties).toEqual({ inkcompleteShare: 'abcdefghijkl' });
    expect(file.content).toBeNull();
    expect(s.drive.importedBytesOf(body.id)).toEqual(WORD);
  });

  it('any other conversion is still refused, and so is a client-chosen id for a Google Doc', async () => {
    const s = setup();
    const text = await s.call('POST', `${UPLOAD}?uploadType=multipart`, multipart({ name: 'x', mimeType: DOC_MIME, parents: [s.folder.id] }, encoder.encode('# words'), 'text/markdown; charset=UTF-8'));
    expect(text.status).toBe(400);
    const sheet = await s.call('POST', `${UPLOAD}?uploadType=multipart`, multipart({ name: 'x', mimeType: 'application/vnd.google-apps.spreadsheet', parents: [s.folder.id] }, WORD, WORD_MIME));
    expect(sheet.status).toBe(400);
    const ids = (await (await s.call('GET', `${API}/files/generateIds?count=1&space=drive`)).json()) as { ids: string[] };
    const withId = await s.call('POST', `${UPLOAD}?uploadType=multipart`, multipart({ id: ids.ids[0], name: 'x', mimeType: DOC_MIME, parents: [s.folder.id] }, WORD, WORD_MIME));
    expect(withId.status).toBe(400);
    expect([...s.drive.files.values()].filter((f) => f.mimeType === DOC_MIME)).toEqual([]);
  });

  it('a Google Doc cannot be downloaded with alt=media', async () => {
    const s = setup();
    const id = await makeDoc(s);
    const response = await s.call('GET', `${API}/files/${id}?alt=media`);
    expect(response.status).toBe(403);
    expect(await reasonOf(response)).toBe('fileNotDownloadable');
  });

  it('files.get gives appProperties, trashed and webViewLink', async () => {
    const s = setup();
    const id = await makeDoc(s, { appProperties: { inkcompleteShare: 'abcdefghijkl', inkcompleteBook: 'book00000001' } });
    const response = await s.call('GET', `${API}/files/${id}?fields=id,trashed,appProperties,webViewLink`);
    expect(await response.json()).toEqual({
      id,
      trashed: false,
      appProperties: { inkcompleteShare: 'abcdefghijkl', inkcompleteBook: 'book00000001' },
      webViewLink: `https://docs.google.com/document/d/${id}/edit?usp=drivesdk`,
    });
  });

  it('multipart over 5,000,000 bytes is refused; a copy over the import size is refused; refuseImport refuses any', async () => {
    const s = setup();
    const big = await s.call('POST', `${UPLOAD}?uploadType=multipart`, multipart({ name: 'x', mimeType: DOC_MIME, parents: [s.folder.id] }, new Uint8Array(5_000_001), WORD_MIME));
    expect(big.status).toBe(413);
    s.drive.about.maxImportSizes = { [DOC_MIME]: '4' };
    expect((await s.call('POST', `${UPLOAD}?uploadType=multipart`, multipart({ name: 'x', mimeType: DOC_MIME, parents: [s.folder.id] }, WORD, WORD_MIME))).status).toBe(400);
    s.drive.about.maxImportSizes = { [DOC_MIME]: '52428800' };
    s.drive.refuseImport = true;
    expect((await s.call('POST', `${UPLOAD}?uploadType=multipart`, multipart({ name: 'x', mimeType: DOC_MIME, parents: [s.folder.id] }, WORD, WORD_MIME))).status).toBe(400);
  });

  it('resumable: a session address in Location, then one PUT of the bytes makes the Google Doc', async () => {
    const s = setup();
    const start = await s.call('POST', `${UPLOAD}?uploadType=resumable&fields=id,webViewLink`, {
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': WORD_MIME, 'X-Upload-Content-Length': String(WORD.length) },
      body: JSON.stringify({ name: 'Long', mimeType: DOC_MIME, parents: [s.folder.id], appProperties: { inkcompleteShare: 'abcdefghijkl' } }),
    });
    expect(start.status).toBe(200);
    const session = start.headers.get('Location')!;
    expect(session.startsWith(`${UPLOAD}?uploadType=resumable&upload_id=`)).toBe(true);
    expect(session).not.toContain(s.token);
    expect([...s.drive.files.values()].filter((f) => f.mimeType === DOC_MIME)).toEqual([]);
    const done = await s.call('PUT', session, { headers: { 'Content-Type': WORD_MIME }, body: WORD });
    expect(done.status).toBe(200);
    const body = (await done.json()) as { id: string; webViewLink: string };
    expect(body.webViewLink).toBe(`https://docs.google.com/document/d/${body.id}/edit?usp=drivesdk`);
    expect(s.drive.importedBytesOf(body.id)).toEqual(WORD);
    expect(s.drive.files.get(body.id)!.appProperties).toEqual({ inkcompleteShare: 'abcdefghijkl' });
    // A session is used once.
    expect((await s.call('PUT', session, { headers: { 'Content-Type': WORD_MIME }, body: WORD })).status).toBe(404);
  });

  it('resumable: the declared type and length must be what is sent; only a Word file to a Google Doc is taken', async () => {
    const s = setup();
    const start = (length: number, meta: Record<string, unknown> = { name: 'Long', mimeType: DOC_MIME, parents: [s.folder.id] }, type = WORD_MIME) =>
      s.call('POST', `${UPLOAD}?uploadType=resumable`, {
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(length) },
        body: JSON.stringify(meta),
      });
    const wrongLength = (await start(WORD.length + 1)).headers.get('Location')!;
    expect((await s.call('PUT', wrongLength, { headers: { 'Content-Type': WORD_MIME }, body: WORD })).status).toBe(400);
    const wrongType = (await start(WORD.length)).headers.get('Location')!;
    expect((await s.call('PUT', wrongType, { headers: { 'Content-Type': 'text/plain' }, body: WORD })).status).toBe(400);
    expect((await start(WORD.length, { name: 'x', mimeType: 'text/markdown', parents: [s.folder.id] })).status).toBe(400);
    expect((await start(WORD.length, undefined, 'text/plain')).status).toBe(400);
    expect((await s.call('POST', `${UPLOAD}?uploadType=resumable`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ name: 'x', mimeType: DOC_MIME, parents: [s.folder.id] }) })).status).toBe(400);
  });
});

describe('about', () => {
  it('needs fields, knows importFormats and maxImportSizes, and answers what the test set', async () => {
    const s = setup();
    expect((await s.call('GET', `${API}/about`)).status).toBe(400);
    expect((await s.call('GET', `${API}/about?fields=user`)).status).toBe(400);
    const response = await s.call('GET', `${API}/about?fields=importFormats,maxImportSizes`);
    const body = (await response.json()) as { importFormats: Record<string, string[]>; maxImportSizes: Record<string, string> };
    expect(body.importFormats[WORD_MIME]).toContain(DOC_MIME);
    expect(Number(body.maxImportSizes[DOC_MIME])).toBeGreaterThan(5_000_000);
    s.drive.about.maxImportSizes = { [DOC_MIME]: '1000' };
    const next = (await (await s.call('GET', `${API}/about?fields=maxImportSizes`)).json()) as Record<string, unknown>;
    expect(next).toEqual({ maxImportSizes: { [DOC_MIME]: '1000' } });
  });
});

describe('permissions', () => {
  const permission = (s: ReturnType<typeof setup>, id: string, body: unknown) =>
    s.call('POST', `${API}/files/${id}/permissions?fields=id`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) });
  const listed = async (s: ReturnType<typeof setup>, id: string) =>
    ((await (await s.call('GET', `${API}/files/${id}/permissions?fields=nextPageToken,permissions(id,type,role)`)).json()) as { permissions: unknown[] }).permissions;

  it('anyone with the link, reader or commenter: made, listed beside the owner, changed, deleted', async () => {
    const s = setup();
    const id = await makeDoc(s);
    expect(s.drive.permissionsOf(id)).toEqual([]);
    const made = await permission(s, id, { type: 'anyone', role: 'reader', allowFileDiscovery: false });
    expect(made.status).toBe(200);
    expect(await made.json()).toEqual({ id: 'anyoneWithLink' });
    expect(s.drive.permissionsOf(id)).toEqual([{ id: 'anyoneWithLink', type: 'anyone', role: 'reader', allowFileDiscovery: false }]);
    expect(await listed(s, id)).toEqual([
      { id: 'fake-owner-permission', type: 'user', role: 'owner' },
      { id: 'anyoneWithLink', type: 'anyone', role: 'reader' },
    ]);
    const changed = await s.call('PATCH', `${API}/files/${id}/permissions/anyoneWithLink?fields=id,role`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ role: 'commenter' }) });
    expect(await changed.json()).toEqual({ id: 'anyoneWithLink', role: 'commenter' });
    expect(s.drive.permissionsOf(id)[0]!.role).toBe('commenter');
    const gone = await s.call('DELETE', `${API}/files/${id}/permissions/anyoneWithLink`);
    expect(gone.status).toBe(204);
    expect(s.drive.permissionsOf(id)).toEqual([]);
    expect((await s.call('DELETE', `${API}/files/${id}/permissions/anyoneWithLink`)).status).toBe(404);
    expect((await s.call('PATCH', `${API}/files/${id}/permissions/anyoneWithLink?fields=id`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ role: 'reader' }) })).status).toBe(404);
  });

  it('refuses any other permission: another type or role, a discoverable one, an unknown key, the owner’s', async () => {
    const s = setup();
    const id = await makeDoc(s);
    for (const body of [
      { type: 'user', role: 'reader', emailAddress: 'reader@example.com' },
      { type: 'anyone', role: 'writer', allowFileDiscovery: false },
      { type: 'anyone', role: 'reader', allowFileDiscovery: true },
      { type: 'anyone', role: 'reader' },
      { type: 'anyone', role: 'reader', allowFileDiscovery: false, expirationTime: '2027-01-01T00:00:00Z' },
    ]) {
      expect((await permission(s, id, body)).status).toBe(400);
    }
    expect((await s.call('PATCH', `${API}/files/${id}/permissions/anyoneWithLink?fields=id`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ role: 'writer' }) })).status).toBe(400);
    expect((await s.call('DELETE', `${API}/files/${id}/permissions/fake-owner-permission`)).status).toBe(403);
    expect(s.drive.permissionsOf(id)).toEqual([]);
    expect((await permission(s, 'no-such-file', { type: 'anyone', role: 'reader', allowFileDiscovery: false })).status).toBe(404);
  });

  it('lists 100 a page: people the owner added by name first, the link’s permission last', async () => {
    const s = setup();
    const id = await makeDoc(s);
    await permission(s, id, { type: 'anyone', role: 'reader', allowFileDiscovery: false });
    s.drive.addReaders(id, 120);
    const url = `${API}/files/${id}/permissions?fields=nextPageToken,permissions(id,type,role)`;
    const first = (await (await s.call('GET', url)).json()) as { permissions: Array<{ type: string }>; nextPageToken?: string };
    expect(first.permissions).toHaveLength(100);
    expect(first.permissions.some((p) => p.type === 'anyone')).toBe(false);
    const second = (await (await s.call('GET', `${url}&pageToken=${first.nextPageToken}`)).json()) as { permissions: Array<{ type: string }>; nextPageToken?: string };
    expect(second.permissions).toHaveLength(22);
    expect(second.permissions.at(-1)).toEqual({ id: 'anyoneWithLink', type: 'anyone', role: 'reader' });
    expect(second.nextPageToken).toBeUndefined();
    expect((await s.call('GET', `${url}&pageToken=nonsense`)).status).toBe(400);
  });

  it('blockAnyoneLinks: 403 publishOutNotPermitted, nothing made', async () => {
    const s = setup();
    const id = await makeDoc(s);
    s.drive.blockAnyoneLinks = true;
    const response = await permission(s, id, { type: 'anyone', role: 'reader', allowFileDiscovery: false });
    expect(response.status).toBe(403);
    expect(await reasonOf(response)).toBe('publishOutNotPermitted');
    expect(s.drive.permissionsOf(id)).toEqual([]);
  });

  it('a request without a valid token is refused before anything else', async () => {
    const s = setup();
    const id = await makeDoc(s);
    const response = await s.drive.fetch(`${API}/files/${id}/permissions?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'anyone', role: 'reader', allowFileDiscovery: false }) });
    expect(response.status).toBe(401);
    expect(s.drive.permissionsOf(id)).toEqual([]);
  });
});

describe('a Word file sent onto a Google Doc (update in place)', () => {
  const update = (s: ReturnType<typeof setup>, id: string, bytes: Uint8Array, type = WORD_MIME) =>
    s.call('PATCH', `${UPLOAD}/${id}?uploadType=media&fields=id,webViewLink`, { headers: { 'Content-Type': type }, body: bytes });

  it('replaces what the Doc was made from and keeps its id and link', async () => {
    const s = setup();
    const id = await makeDoc(s);
    const next = new Uint8Array([9, 8, 7, 0, 255]);
    const response = await update(s, id, next);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id, webViewLink: `https://docs.google.com/document/d/${id}/edit?usp=drivesdk` });
    expect(s.drive.importedBytesOf(id)).toEqual(next);
    expect(s.drive.files.get(id)!.mimeType).toBe(DOC_MIME);
  });

  it('refuseDocUpdate answers 400 and changes nothing; another type onto a Doc is refused; Word onto a text file is refused', async () => {
    const s = setup();
    const id = await makeDoc(s);
    expect((await update(s, id, encoder.encode('words'), 'text/markdown; charset=UTF-8')).status).toBe(400);
    s.drive.refuseDocUpdate = true;
    expect((await update(s, id, new Uint8Array([1]))).status).toBe(400);
    expect(s.drive.importedBytesOf(id)).toEqual(WORD);
    const text = s.drive.addFile({ name: 'scene.md', parents: [s.folder.id] }, 'words');
    expect((await update(s, text.id, WORD)).status).toBe(400);
    expect(s.drive.textOf(text.id)).toBe('words');
  });

  it('resumable: a session for the Doc, then one PUT', async () => {
    const s = setup();
    const id = await makeDoc(s);
    const next = new Uint8Array([4, 4, 4, 4]);
    const start = await s.call('PATCH', `${UPLOAD}/${id}?uploadType=resumable&fields=id,webViewLink`, { headers: { 'X-Upload-Content-Type': WORD_MIME, 'X-Upload-Content-Length': '4' } });
    expect(start.status).toBe(200);
    const done = await s.call('PUT', start.headers.get('Location')!, { headers: { 'Content-Type': WORD_MIME }, body: next });
    expect(await done.json()).toEqual({ id, webViewLink: `https://docs.google.com/document/d/${id}/edit?usp=drivesdk` });
    expect(s.drive.importedBytesOf(id)).toEqual(next);
    s.drive.refuseDocUpdate = true;
    expect((await s.call('PATCH', `${UPLOAD}/${id}?uploadType=resumable`, { headers: { 'X-Upload-Content-Type': WORD_MIME, 'X-Upload-Content-Length': '4' } })).status).toBe(400);
  });
});

describe('what the sync provider relies on is as it was', () => {
  it('a text upload is stored as text and a Google Doc is trashed like any file', async () => {
    const s = setup();
    const drive: FakeDrive = s.drive;
    const response = await s.call('POST', `${UPLOAD}?uploadType=multipart&fields=id,headRevisionId`, multipart({ name: 'a.md', parents: [s.folder.id], mimeType: 'text/markdown' }, encoder.encode('words'), 'text/markdown; charset=UTF-8'));
    const { id } = (await response.json()) as { id: string };
    expect(drive.textOf(id)).toBe('words');
    const doc = await makeDoc(s);
    const trashed = await s.call('PATCH', `${API}/files/${doc}?fields=id`, { headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ trashed: true }) });
    expect(trashed.status).toBe(200);
    expect(drive.files.get(doc)!.trashed).toBe(true);
  });
});
