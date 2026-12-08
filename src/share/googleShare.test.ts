// Sharing as a Google Docs link, against the strict fake Drive (step 11 T5; plan Task 10,
// preflight C, F8, F18, F19, F20). No real request is made anywhere here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_SHARE_TEXT, googleShareTarget } from './googleShare';
import { ShareError, type LinkTarget } from './targets';
import type { ShareRecord } from './types';
import { DOC_MIME, FOLDER_MIME, MY_DRIVE_ID, fakeDrive, type FakeDrive } from '../storage/testing/fakeDrive';
import { GoogleAuthRequiredError } from '../storage/googleAuth';

const WORD = new Uint8Array([0x50, 0x4b, 3, 4, 0, 255, 13, 10, 45, 45, 0x80, 0xfe, 0, 1]);
const WORD_2 = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9]);
const SHARE = 'share0000001';
const BOOK = 'book00000001';

interface Setup {
  drive: FakeDrive;
  target: LinkTarget;
  auth: ReturnType<FakeDrive['auth']>;
  sleeps: number[];
  /** Every request the target made, in order: "METHOD path?query". */
  sent(): string[];
}

function setup(wrap?: (drive: FakeDrive) => typeof fetch): Setup {
  const drive = fakeDrive();
  const auth = drive.auth();
  const sleeps: number[] = [];
  const target = googleShareTarget(
    { getToken: auth.getToken, invalidate: auth.invalidate, isConfigured: () => true },
    { fetchImpl: wrap ? wrap(drive) : drive.fetch, sleep: async (ms) => void sleeps.push(ms) },
  );
  return { drive, target, auth, sleeps, sent: () => drive.requests.map((r) => `${r.method} ${r.url.replace('https://www.googleapis.com', '')}`) };
}

const input = (over: Partial<Parameters<LinkTarget['create']>[0]> = {}) => ({ shareId: SHARE, bookId: BOOK, name: 'The Salt Road - The Crossing', docx: WORD, access: 'view' as const, ...over });

function recordOf(made: { remoteId: string; permissionId: string | null; link: string | null }, over: Partial<ShareRecord> = {}): ShareRecord {
  const at = '2026-12-08T10:00:00.000Z';
  return {
    id: SHARE,
    what: { kind: 'book' },
    title: 'The Salt Road',
    where: 'gdocs',
    access: 'view',
    link: made.link,
    remoteId: made.remoteId,
    permissionId: made.permissionId,
    fileName: 'The Salt Road - The Crossing.docx',
    options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
    sharedAt: at,
    updatedAt: at,
    linkCreatedAt: at,
    accessChangedAt: at,
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  };
}

async function shared(s: Setup, access: 'view' | 'comment' = 'view') {
  const made = await s.target.create(input({ access }), () => {});
  if (made.link === null) throw new Error('no link');
  return { made, record: recordOf(made, { access }) };
}

const caught = async (p: Promise<unknown>): Promise<ShareError> => {
  const e = await p.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(e instanceof ShareError)) throw new Error(`Expected a ShareError, got ${String(e)}`);
  return e;
};
const docs = (drive: FakeDrive) => [...drive.files.values()].filter((f) => f.mimeType === DOC_MIME);
const folders = (drive: FakeDrive, name: string) => [...drive.files.values()].filter((f) => f.mimeType === FOLDER_MIME && f.name === name);

let logged: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('create', () => {
  it('uploads the Word bytes as a Google Doc into Inkcomplete › Shared copies, makes the link, and returns it', async () => {
    const s = setup();
    const steps: string[] = [];
    const made = await s.target.create(input(), (step) => steps.push(step));
    expect(steps).toEqual(['upload', 'link']);
    const [doc] = docs(s.drive);
    expect(made).toEqual({ remoteId: doc!.id, permissionId: 'anyoneWithLink', link: `https://docs.google.com/document/d/${doc!.id}/edit?usp=drivesdk` });
    expect(doc!.name).toBe('The Salt Road - The Crossing');
    expect(doc!.appProperties).toEqual({ inkcompleteShare: SHARE, inkcompleteBook: BOOK });
    // Byte for byte, not as text: the multipart body carried the binary file whole.
    expect(s.drive.importedBytesOf(doc!.id)).toEqual(WORD);
    const [root] = folders(s.drive, 'Inkcomplete');
    const [copies] = folders(s.drive, 'Shared copies');
    expect(root!.parents).toEqual([MY_DRIVE_ID]);
    expect(copies!.parents).toEqual([root!.id]);
    expect(copies!.appProperties).toEqual({ inkcompleteShared: '1' });
    expect(doc!.parents).toEqual([copies!.id]);
    expect(s.drive.permissionsOf(doc!.id)).toEqual([{ id: 'anyoneWithLink', type: 'anyone', role: 'reader', allowFileDiscovery: false }]);
  });

  it('Comment makes a commenter permission; View a reader', async () => {
    const s = setup();
    const made = await s.target.create(input({ access: 'comment' }), () => {});
    expect(s.drive.permissionsOf(made.remoteId).map((p) => p.role)).toEqual(['commenter']);
  });

  it('every request goes to www.googleapis.com with the token in the header, and no address holds it', async () => {
    const s = setup();
    await s.target.create(input(), () => {});
    expect(s.drive.requests.length).toBeGreaterThan(4);
    for (const r of s.drive.requests) {
      expect(r.url.startsWith('https://www.googleapis.com/')).toBe(true);
      expect(r.authorization).toMatch(/^Bearer ya29\.fake-token-\d+$/);
      expect(r.url).not.toContain('fake-token');
      expect(r.url).not.toMatch(/access_token|oauth_token/);
    }
    expect(s.auth.interactiveCalls).toBe(0);
  });

  it('the requests of a first share, exactly', async () => {
    const s = setup();
    const made = await s.target.create(input(), () => {});
    const root = folders(s.drive, 'Inkcomplete')[0]!.id;
    // As the address is recorded: the browser writes an apostrophe in a query as %27.
    const q = (text: string) => encodeURIComponent(text).replace(/'/g, '%27');
    expect(s.sent()).toEqual([
      'GET /drive/v3/about?fields=importFormats%2CmaxImportSizes',
      `GET /drive/v3/files?q=${q("name = 'Inkcomplete' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false")}&fields=${q('nextPageToken,files(id)')}&pageSize=1000`,
      'POST /drive/v3/files?fields=id',
      `GET /drive/v3/files?q=${q(`'${root}' in parents and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='inkcompleteShared' and value='1' } and trashed = false`)}&fields=${q('nextPageToken,files(id)')}&pageSize=1000`,
      'POST /drive/v3/files?fields=id',
      `POST /upload/drive/v3/files?uploadType=multipart&fields=${q('id,name,mimeType,webViewLink')}`,
      `POST /drive/v3/files/${made.remoteId}/permissions?fields=id`,
    ]);
  });

  it('the folders are made once and reused, also while Drive’s search has not caught up', async () => {
    const s = setup();
    s.drive.hideNewFilesFromSearch = true;
    await s.target.create(input(), () => {});
    await s.target.create(input({ shareId: 'share0000002' }), () => {});
    expect(folders(s.drive, 'Inkcomplete')).toHaveLength(1);
    expect(folders(s.drive, 'Shared copies')).toHaveLength(1);
    expect(docs(s.drive)).toHaveLength(2);
    // Another tab, later (nothing remembered): found by search.
    s.drive.catchUpSearch();
    const other = googleShareTarget({ getToken: s.auth.getToken, invalidate: s.auth.invalidate, isConfigured: () => true }, { fetchImpl: s.drive.fetch });
    await other.create(input({ shareId: 'share0000003' }), () => {});
    expect(folders(s.drive, 'Inkcomplete')).toHaveLength(1);
    expect(folders(s.drive, 'Shared copies')).toHaveLength(1);
  });

  it('uses the Inkcomplete folder the books are in (the lowest id of several); a book called “Shared copies” is not the copies folder', async () => {
    const s = setup();
    const second = s.drive.addFile({ id: 'root-b', name: 'Inkcomplete', mimeType: FOLDER_MIME, parents: [MY_DRIVE_ID] });
    const first = s.drive.addFile({ id: 'root-a', name: 'Inkcomplete', mimeType: FOLDER_MIME, parents: [MY_DRIVE_ID] });
    const book = s.drive.addFile({ name: 'Shared copies', mimeType: FOLDER_MIME, parents: [first.id], appProperties: { inkcompleteBook: '1' } });
    const made = await s.target.create(input(), () => {});
    expect(folders(s.drive, 'Inkcomplete')).toHaveLength(2);
    const copies = folders(s.drive, 'Shared copies').filter((f) => f.id !== book.id);
    expect(copies).toHaveLength(1);
    expect(copies[0]!.parents).toEqual([first.id]);
    expect(s.drive.files.get(made.remoteId)!.parents).toEqual([copies[0]!.id]);
    expect(second.id).toBe('root-b');
  });

  it('a 401, then success with a fresh token', async () => {
    const s = setup();
    await s.auth.getToken(false);
    s.drive.expireTokens();
    const made = await s.target.create(input(), () => {});
    expect(s.auth.invalidations).toBe(1);
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('503 three times, then success', async () => {
    const s = setup();
    s.drive.failWith(503, 3);
    const made = await s.target.create(input(), () => {});
    expect(s.sleeps).toEqual([1000, 2000, 4000]);
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('Drive not answering (503 again and again) says so, and nothing is uploaded', async () => {
    const s = setup();
    s.drive.failWith(503, 10);
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('offline');
    expect(e.message).toBe('Google Drive is not answering. Try again later.');
    expect(e.left).toBeUndefined();
    expect(docs(s.drive)).toEqual([]);
  });

  it('offline: said plainly, nothing uploaded', async () => {
    const s = setup();
    s.drive.failNetwork(1);
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('offline');
    expect(e.message).toBe('You seem to be offline. Try again when you are back online.');
    expect(docs(s.drive)).toEqual([]);
  });

  it('a full Drive', async () => {
    const s = setup();
    s.drive.afterRequest('POST', '/drive/v3/files?', () => s.drive.failWith(403, 1, 'storageQuotaExceeded'));
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('full');
    expect(e.message).toBe('Your Google Drive is full.');
  });

  it('a sign-in window that was closed: signin, in the words of the storage screen, and nothing is sent', async () => {
    const drive = fakeDrive();
    const closed = new GoogleAuthRequiredError('Google sign-in was closed or blocked. Sign in to keep saving.', 'popup_closed');
    const interactive: boolean[] = [];
    const target = googleShareTarget(
      {
        getToken: (i) => {
          interactive.push(i);
          return Promise.reject(closed);
        },
        invalidate: () => {},
        isConfigured: () => true,
      },
      { fetchImpl: drive.fetch, explainSignIn: (error) => (error === closed ? 'The sign-in window was closed.' : 'other') },
    );
    const atClick = await caught(target.signIn!());
    expect(atClick.code).toBe('signin');
    expect(atClick.message).toBe('The sign-in window was closed.');
    expect(interactive).toEqual([true]);
    const e = await caught(target.create(input(), () => {}));
    expect(e.code).toBe('signin');
    expect(e.message).toBe('The sign-in window was closed.');
    expect(interactive).toEqual([true, false]);
    expect(drive.requests).toEqual([]);
  });

  it('signIn asks interactively, once, inside the call; preload is passed on and asks nothing', async () => {
    const drive = fakeDrive();
    const auth = drive.auth();
    const preload = vi.fn();
    const target = googleShareTarget({ getToken: auth.getToken, invalidate: auth.invalidate, isConfigured: () => false, preload }, { fetchImpl: drive.fetch });
    expect(target.isConfigured()).toBe(false);
    expect(target.where).toBe('gdocs');
    target.preload!();
    expect(preload).toHaveBeenCalledTimes(1);
    expect(auth.interactiveCalls).toBe(0);
    await target.signIn!();
    expect(auth.interactiveCalls).toBe(1);
    expect(drive.requests).toEqual([]);
  });

  it('Google forbids a link anyone can open: not-allowed, and the copy is left in Drive, private', async () => {
    const s = setup();
    s.drive.blockAnyoneLinks = true;
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('not-allowed');
    expect(e.message).toBe(
      'Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your Drive, not shared.',
    );
    const [doc] = docs(s.drive);
    expect(e.left).toEqual({ remoteId: doc!.id, link: `https://docs.google.com/document/d/${doc!.id}/edit?usp=drivesdk`, linkState: 'none' });
    expect(s.drive.permissionsOf(doc!.id)).toEqual([]);
    expect(doc!.trashed).toBe(false);
  });

  it('larger than Google says it imports: too-large before anything is uploaded or made', async () => {
    const s = setup();
    s.drive.about.maxImportSizes = { [DOC_MIME]: String(WORD.length - 1) };
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('too-large');
    expect(e.message).toBe('This copy is too large for Google Docs. Share one chapter at a time, or share by email.');
    expect(s.sent()).toEqual(['GET /drive/v3/about?fields=importFormats%2CmaxImportSizes']);
    expect(s.drive.files.size).toBe(0);
  });

  it('exactly the size Google names is taken; a Word file Google says it cannot import is refused the same way', async () => {
    const s = setup();
    s.drive.about.maxImportSizes = { [DOC_MIME]: String(WORD.length) };
    await s.target.create(input(), () => {});
    expect(docs(s.drive)).toHaveLength(1);
    s.drive.about.importFormats = { 'text/plain': [DOC_MIME] };
    const e = await caught(s.target.create(input({ shareId: 'share0000002' }), () => {}));
    expect(e.code).toBe('too-large');
    expect(docs(s.drive)).toHaveLength(1);
  });

  it('when Google names no sizes the upload is tried, and its own refusal (400) is the too-large sentence with its reason in front', async () => {
    const s = setup((drive) => async (input, init) => {
      const response = await drive.fetch(input, init);
      return String(input).includes('/about?') && response.ok ? new Response('{}', { status: 200 }) : response;
    });
    await s.target.create(input(), () => {});
    expect(docs(s.drive)).toHaveLength(1);
    s.drive.refuseImport = true;
    const e = await caught(s.target.create(input({ shareId: 'share0000002' }), () => {}));
    expect(e.code).toBe('too-large');
    expect(e.message).toBe('Google could not turn this copy into a Google Doc. This copy is too large for Google Docs. Share one chapter at a time, or share by email.');
    expect(e.left).toBeUndefined();
    expect(docs(s.drive)).toHaveLength(1);
  });

  it('a copy over 5,000,000 bytes goes up in a resumable upload, bytes intact', async () => {
    const s = setup();
    const big = new Uint8Array(5_000_001);
    for (let i = 0; i < big.length; i += 4099) big[i] = i % 251;
    const made = await s.target.create(input({ docx: big }), () => {});
    expect(s.sent().filter((r) => r.includes('/upload/'))).toEqual([
      `POST /upload/drive/v3/files?uploadType=resumable&fields=${encodeURIComponent('id,name,mimeType,webViewLink')}`,
      expect.stringMatching(/^PUT \/upload\/drive\/v3\/files\?uploadType=resumable&upload_id=fake-upload-session-1$/),
    ]);
    const stored = s.drive.importedBytesOf(made.remoteId);
    expect(stored.length).toBe(big.length);
    expect(stored.every((b, i) => b === big[i])).toBe(true);
    expect(s.drive.files.get(made.remoteId)!.appProperties).toEqual({ inkcompleteShare: SHARE, inkcompleteBook: BOOK });
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
    // Exactly 5,000,000 bytes is still one multipart request.
    const edge = await s.target.create(input({ shareId: 'share0000002', docx: new Uint8Array(5_000_000) }), () => {});
    expect(s.drive.importedBytesOf(edge.remoteId).length).toBe(5_000_000);
    expect(s.sent().filter((r) => r.includes('uploadType=multipart'))).toHaveLength(1);
  });

  it('a session address that is not Google’s upload address is never sent the copy or the token', async () => {
    const s = setup((drive) => async (input, init) => {
      const response = await drive.fetch(input, init);
      if (String(input).includes('uploadType=resumable') && init?.method === 'POST') {
        return new Response(null, { status: 200, headers: { Location: 'https://example.com/upload/drive/v3/files?upload_id=1' } });
      }
      return response;
    });
    const e = await caught(s.target.create(input({ docx: new Uint8Array(5_000_001) }), () => {}));
    expect(e.code).toBe('refused');
    expect(s.drive.requests.every((r) => r.url.startsWith('https://www.googleapis.com/'))).toBe(true);
    expect(s.sent().some((r) => r.startsWith('PUT'))).toBe(false);
  });

  it('the answer to the link request is lost, but Google made the link: found by asking, and returned as made', async () => {
    const s = setup((drive) => async (input, init) => {
      const response = await drive.fetch(input, init);
      if (init?.method === 'POST' && String(input).includes('/permissions')) throw new TypeError('Failed to fetch');
      return response;
    });
    const made = await s.target.create(input({ access: 'comment' }), () => {});
    expect(made.permissionId).toBe('anyoneWithLink');
    expect(s.drive.permissionsOf(made.remoteId).map((p) => p.role)).toEqual(['commenter']);
    expect(s.sent().at(-1)).toBe(`GET /drive/v3/files/${made.remoteId}/permissions?fields=${encodeURIComponent('nextPageToken,permissions(id,type,role)')}`);
  });

  it('the link request never arrived: the copy is left private and the error says where it is', async () => {
    const s = setup();
    s.drive.afterRequest('POST', '/upload/', () => s.drive.failNetwork(1));
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('offline');
    const [doc] = docs(s.drive);
    expect(e.left).toEqual({ remoteId: doc!.id, link: `https://docs.google.com/document/d/${doc!.id}/edit?usp=drivesdk`, linkState: 'none' });
    expect(s.drive.permissionsOf(doc!.id)).toEqual([]);
  });

  it('the connection is lost for good after the link request was sent: the link’s state is unknown, and the error says so', async () => {
    let lost = false;
    const s = setup((drive) => async (input, init) => {
      if (lost) throw new TypeError('Failed to fetch');
      const response = await drive.fetch(input, init);
      if (init?.method === 'POST' && String(input).includes('/permissions')) {
        lost = true;
        throw new TypeError('Failed to fetch');
      }
      return response;
    });
    const e = await caught(s.target.create(input(), () => {}));
    expect(e.code).toBe('offline');
    const [doc] = docs(s.drive);
    expect(e.left).toEqual({ remoteId: doc!.id, link: `https://docs.google.com/document/d/${doc!.id}/edit?usp=drivesdk`, linkState: 'unknown' });
    // In this run Google did make it: the caller must list it as shared.
    expect(s.drive.permissionsOf(doc!.id)).toHaveLength(1);
  });

  it('cancelled before the upload: nothing is sent; cancelled before the link: no link, and the copy goes to the trash', async () => {
    const s = setup();
    const early = await caught(s.target.create(input({ cancelled: () => true }), () => {}));
    expect(early.code).toBe('refused');
    expect(s.drive.requests).toEqual([]);
    let uploaded = false;
    s.drive.afterRequest('POST', '/upload/', () => (uploaded = true));
    const steps: string[] = [];
    await caught(s.target.create(input({ cancelled: () => uploaded }), (step) => steps.push(step)));
    expect(steps).toEqual(['upload']);
    const [doc] = docs(s.drive);
    expect(doc!.trashed).toBe(true);
    expect(s.drive.permissionsOf(doc!.id)).toEqual([]);
  });

  it('`uploaded` is told of the copy after the upload and before the link is asked for: nothing is public yet (T5 review I1)', async () => {
    const s = setup();
    const seen: Array<{ copy: { remoteId: string; link: string | null }; permissions: unknown[]; linkAsked: boolean }> = [];
    const made = await s.target.create(
      input({
        uploaded: async (copy) => {
          seen.push({ copy, permissions: s.drive.permissionsOf(copy.remoteId), linkAsked: s.sent().some((r) => r.startsWith('POST') && r.includes('/permissions')) });
        },
      }),
      () => {},
    );
    expect(seen).toEqual([{ copy: { remoteId: made.remoteId, link: made.link }, permissions: [], linkAsked: false }]);
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('when `uploaded` rejects (the copy could not be recorded) no link is made, the copy goes to the trash, and its error is passed on', async () => {
    const s = setup();
    const refusal = new ShareError('refused', 'Not recorded.');
    const steps: string[] = [];
    const error = await caught(s.target.create(input({ uploaded: () => Promise.reject(refusal) }), (step) => steps.push(step)));
    expect(error).toBe(refusal);
    expect(steps).toEqual(['upload']);
    const [doc] = docs(s.drive);
    expect(doc!.trashed).toBe(true);
    expect(s.drive.permissionsOf(doc!.id)).toEqual([]);
    expect(s.sent().some((r) => r.startsWith('POST') && r.includes('/permissions'))).toBe(false);
  });

  it('a share id the app could not have made is refused before any request; a book id of another shape is left out of the copy’s marks', async () => {
    const s = setup();
    await expect(s.target.create(input({ shareId: "x' or name = 'y" }), () => {})).rejects.toThrow();
    await expect(s.target.create(input({ name: '' }), () => {})).rejects.toThrow();
    expect(s.drive.requests).toEqual([]);
    const made = await s.target.create(input({ bookId: "../../etc' or 'x" }), () => {});
    expect(s.drive.files.get(made.remoteId)!.appProperties).toEqual({ inkcompleteShare: SHARE });
  });

  it('a link Google returns on a host that is not Google Docs is not passed on: the Docs address of the copy is', async () => {
    const s = setup((drive) => async (input, init) => {
      const response = await drive.fetch(input, init);
      if (!String(input).includes('uploadType=multipart')) return response;
      const body = (await response.json()) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...body, webViewLink: 'javascript:alert(1)' }), { status: 200 });
    });
    const made = await s.target.create(input(), () => {});
    expect(made.link).toBe(`https://docs.google.com/document/d/${made.remoteId}/edit`);
  });
});

describe('the ownership check (F8): nothing remote is changed unless the file is this record’s copy', () => {
  const actions: Array<[string, (t: LinkTarget, r: ShareRecord) => Promise<unknown>]> = [
    ['update', (t, r) => t.update(r, WORD_2)],
    ['setAccess', (t, r) => t.setAccess!(r, 'comment')],
    ['stop', (t, r) => t.stop(r)],
    ['deleteCopy', (t, r) => t.deleteCopy(r)],
  ];
  const GONE = 'Inkcomplete cannot find this shared copy in the Google Drive you are signed in to. It may have been deleted there, or shared from another account.';

  for (const [name, act] of actions) {
    it(`${name}: a record that points at a book’s own file changes nothing there`, async () => {
      const s = setup();
      const root = s.drive.addFile({ name: 'Inkcomplete', mimeType: FOLDER_MIME, parents: [MY_DRIVE_ID] });
      const scene = s.drive.addFile({ name: 'scene.md', parents: [root.id] }, 'The writer’s words.');
      const e = await caught(act(s.target, recordOf({ remoteId: scene.id, permissionId: 'anyoneWithLink', link: null })));
      expect(e.code).toBe('gone');
      expect(e.message).toBe(GONE);
      expect(s.drive.textOf(scene.id)).toBe('The writer’s words.');
      expect(scene.trashed).toBe(false);
      expect(s.sent()).toEqual([`GET /drive/v3/files/${scene.id}?fields=${encodeURIComponent('id,trashed,appProperties,webViewLink')}`]);
    });

    it(`${name}: another record’s copy is left alone`, async () => {
      const s = setup();
      const { made, record } = await shared(s);
      const before = s.drive.requests.length;
      const e = await caught(act(s.target, { ...record, id: 'share0000009' }));
      expect(e.code).toBe('gone');
      expect(s.drive.requests.length).toBe(before + 1);
      expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
      expect(s.drive.importedBytesOf(made.remoteId)).toEqual(WORD);
      expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
    });

    it(`${name}: a copy this account cannot see is “cannot find”, never done`, async () => {
      const s = setup();
      const e = await caught(act(s.target, recordOf({ remoteId: 'no-such-file', permissionId: 'anyoneWithLink', link: null })));
      expect(e.code).toBe('gone');
      expect(e.message).toBe(GONE);
    });

    it(`${name}: an id that is not an id, or a record of another place, makes no request at all`, async () => {
      const s = setup();
      for (const record of [
        recordOf({ remoteId: 'abc/permissions', permissionId: null, link: null }),
        recordOf({ remoteId: '../about', permissionId: null, link: null }),
        recordOf({ remoteId: 'a b', permissionId: null, link: null }),
        recordOf({ remoteId: null as unknown as string, permissionId: null, link: null }),
        recordOf({ remoteId: 'abc', permissionId: null, link: null }, { where: 'onedrive' }),
      ]) {
        expect((await caught(act(s.target, record))).code).toBe('gone');
      }
      expect(s.drive.requests).toEqual([]);
    });
  }
});

describe('update', () => {
  it('replaces the copy in place: the same id, the same link, the permission untouched', async () => {
    const s = setup();
    const { made, record } = await shared(s, 'comment');
    const result = await s.target.update(record, WORD_2);
    expect(result).toEqual({ remoteId: made.remoteId, permissionId: 'anyoneWithLink', link: made.link, linkChanged: false });
    expect(s.drive.importedBytesOf(made.remoteId)).toEqual(WORD_2);
    expect(docs(s.drive)).toHaveLength(1);
    expect(s.drive.permissionsOf(made.remoteId).map((p) => p.role)).toEqual(['commenter']);
    expect(s.sent().slice(-3)).toEqual([
      `GET /drive/v3/files/${made.remoteId}?fields=${encodeURIComponent('id,trashed,appProperties,webViewLink')}`,
      'GET /drive/v3/about?fields=importFormats%2CmaxImportSizes',
      `PATCH /upload/drive/v3/files/${made.remoteId}?uploadType=media&fields=${encodeURIComponent('id,webViewLink')}`,
    ]);
  });

  it('a copy over 5,000,000 bytes is replaced through a resumable upload', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    const big = new Uint8Array(5_000_001).fill(7);
    const result = await s.target.update(record, big);
    expect(result.linkChanged).toBe(false);
    expect(s.drive.importedBytesOf(made.remoteId).length).toBe(big.length);
    expect(s.sent().slice(-2)).toEqual([
      `PATCH /upload/drive/v3/files/${made.remoteId}?uploadType=resumable&fields=${encodeURIComponent('id,webViewLink')}`,
      expect.stringMatching(/^PUT \/upload\/drive\/v3\/files\?uploadType=resumable&upload_id=/),
    ]);
  });

  it('too large for Google now: refused before anything is changed', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.about.maxImportSizes = { [DOC_MIME]: '3' };
    expect((await caught(s.target.update(record, WORD_2))).code).toBe('too-large');
    expect(s.drive.importedBytesOf(made.remoteId)).toEqual(WORD);
  });

  it('a copy in the Drive trash is “cannot find”, and is not written to', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.files.get(made.remoteId)!.trashed = true;
    expect((await caught(s.target.update(record, WORD_2))).code).toBe('gone');
    expect(s.drive.importedBytesOf(made.remoteId)).toEqual(WORD);
  });

  describe('when Google will not replace a Google Doc in place (D16)', () => {
    it('makes a new copy with the same access behind a new link; the old link is removed first, then the old copy trashed', async () => {
      const s = setup();
      const { made, record } = await shared(s, 'comment');
      s.drive.refuseDocUpdate = true;
      const result = await s.target.update(record, WORD_2);
      expect(result.linkChanged).toBe(true);
      expect(result.remoteId).not.toBe(made.remoteId);
      expect(result.link).toBe(`https://docs.google.com/document/d/${result.remoteId}/edit?usp=drivesdk`);
      expect(result.permissionId).toBe('anyoneWithLink');
      const fresh = s.drive.files.get(result.remoteId)!;
      expect(fresh.name).toBe('The Salt Road - The Crossing');
      expect(fresh.appProperties).toEqual({ inkcompleteShare: SHARE, inkcompleteBook: BOOK });
      expect(fresh.parents).toEqual(s.drive.files.get(made.remoteId)!.parents);
      expect(s.drive.importedBytesOf(result.remoteId)).toEqual(WORD_2);
      expect(s.drive.permissionsOf(result.remoteId).map((p) => p.role)).toEqual(['commenter']);
      expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
      expect(s.drive.files.get(made.remoteId)!.trashed).toBe(true);
      // Stop first, then trash, then the new link (F20): never two working links, never a trashed copy whose link works.
      const sent = s.sent();
      const removed = sent.indexOf(`DELETE /drive/v3/files/${made.remoteId}/permissions/anyoneWithLink`);
      const trashed = sent.indexOf(`PATCH /drive/v3/files/${made.remoteId}?fields=${encodeURIComponent('id,trashed')}`);
      const linked = sent.indexOf(`POST /drive/v3/files/${result.remoteId}/permissions?fields=id`);
      expect(removed).toBeGreaterThan(-1);
      expect(trashed).toBeGreaterThan(removed);
      expect(linked).toBeGreaterThan(trashed);
      // The new record's copy passes the ownership check.
      await s.target.stop(recordOf(result));
      expect(s.drive.permissionsOf(result.remoteId)).toEqual([]);
    });

    it('`moved` is told of the new copy before it gets its link, when the old link is already gone (T5 review I2)', async () => {
      const s = setup();
      const { made, record } = await shared(s);
      s.drive.refuseDocUpdate = true;
      const seen: Array<{ copy: { remoteId: string; link: string | null }; fresh: unknown[]; old: unknown[] }> = [];
      const result = await s.target.update(record, WORD_2, async (copy) => {
        seen.push({ copy, fresh: s.drive.permissionsOf(copy.remoteId), old: s.drive.permissionsOf(made.remoteId) });
      });
      expect(seen).toEqual([{ copy: { remoteId: result.remoteId, link: result.link }, fresh: [], old: [] }]);
      expect(s.drive.permissionsOf(result.remoteId)).toHaveLength(1);
    });

    it('when `moved` rejects (the new copy could not be recorded) it gets no link: the error says the old link is gone and where the new copy is', async () => {
      const s = setup();
      const { made, record } = await shared(s);
      s.drive.refuseDocUpdate = true;
      const e = await caught(s.target.update(record, WORD_2, () => Promise.reject(new Error('not saved'))));
      expect(e.code).toBe('refused');
      expect(e.message).toBe(GOOGLE_SHARE_TEXT.notRecorded);
      expect(e.stopped).toEqual({ copyDeleted: true });
      const fresh = docs(s.drive).find((d) => d.id !== made.remoteId)!;
      expect(e.left).toEqual({ remoteId: fresh.id, link: `https://docs.google.com/document/d/${fresh.id}/edit?usp=drivesdk`, linkState: 'none' });
      expect(s.drive.permissionsOf(fresh.id)).toEqual([]);
      expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
    });

    it('`moved` is not called when the copy is replaced in place', async () => {
      const s = setup();
      const { record } = await shared(s);
      const moved = vi.fn(async () => {});
      await s.target.update(record, WORD_2, moved);
      expect(moved).not.toHaveBeenCalled();
    });

    it('the access is the one the old copy really has, not the one the record says', async () => {
      const s = setup();
      const { record } = await shared(s, 'comment');
      s.drive.refuseDocUpdate = true;
      const result = await s.target.update({ ...record, access: 'view' }, WORD_2);
      expect(s.drive.permissionsOf(result.remoteId).map((p) => p.role)).toEqual(['commenter']);
    });

    it('a copy whose link was already removed gets no new link: refused, the old copy as it was, no new copy made', async () => {
      const s = setup();
      const { made, record } = await shared(s);
      await s.target.stop(record);
      s.drive.refuseDocUpdate = true;
      const e = await caught(s.target.update(record, WORD_2));
      expect(e.code).toBe('refused');
      expect(e.message).toBe(GOOGLE_SHARE_TEXT.notShared);
      expect(e.stopped).toBeUndefined();
      for (const doc of docs(s.drive)) expect(s.drive.permissionsOf(doc.id)).toEqual([]);
      expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
    });

    it('a link whose role was changed in Google Docs (to editor) is not called “not shared”: said, nothing uploaded, the link left as it is (final review M4)', async () => {
      // The fake makes only reader and commenter links: the listing is read as Google would show an editor link.
      const s = setup((drive) => async (input, init) => {
        const response = await drive.fetch(input, init);
        if ((init?.method ?? 'GET') !== 'GET' || !String(input).includes('/permissions')) return response;
        const body = (await response.json()) as { permissions?: Array<{ type: string; role: string }> };
        for (const p of body.permissions ?? []) if (p.type === 'anyone') p.role = 'writer';
        return new Response(JSON.stringify(body), { status: response.status, headers: { 'Content-Type': 'application/json' } });
      });
      const { made, record } = await shared(s);
      s.drive.refuseDocUpdate = true;
      const before = docs(s.drive).length;
      const e = await caught(s.target.update(record, WORD_2));
      expect(e.code).toBe('refused');
      expect(e.message).toBe(GOOGLE_SHARE_TEXT.linkChanged);
      expect(e.message).toBe('This copy’s link was changed in Google Docs, so Inkcomplete did not update it. Check its sharing there.');
      expect(e.stopped).toBeUndefined();
      expect(docs(s.drive)).toHaveLength(before);
      expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
      expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
    });

    it('a copy with no link at all is still “not shared”, and nothing is uploaded for it', async () => {
      const s = setup();
      const { record } = await shared(s);
      await s.target.stop(record);
      s.drive.refuseDocUpdate = true;
      const before = docs(s.drive).length;
      expect((await caught(s.target.update(record, WORD_2))).message).toBe(GOOGLE_SHARE_TEXT.notShared);
      expect(docs(s.drive)).toHaveLength(before);
    });

    it('the old link cannot be removed: nothing is reported as changed, the old link still works, the new copy has none and is trashed', async () => {
      const s = setup((drive) => async (input, init) => {
        if (init?.method === 'DELETE') throw new TypeError('Failed to fetch');
        return drive.fetch(input, init);
      });
      const { made, record } = await shared(s);
      s.drive.refuseDocUpdate = true;
      const e = await caught(s.target.update(record, WORD_2));
      expect(e.code).toBe('offline');
      expect(e.stopped).toBeUndefined();
      expect(e.left).toBeUndefined();
      expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
      expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
      const fresh = docs(s.drive).find((d) => d.id !== made.remoteId)!;
      expect(s.drive.permissionsOf(fresh.id)).toEqual([]);
      expect(fresh.trashed).toBe(true);
    });

    it('the new link is refused after the old one was removed: the error says the old link is gone and where the new copy is', async () => {
      const s = setup();
      const { made, record } = await shared(s);
      s.drive.refuseDocUpdate = true;
      s.drive.afterRequest('DELETE', '/permissions/', () => (s.drive.blockAnyoneLinks = true));
      const e = await caught(s.target.update(record, WORD_2));
      expect(e.code).toBe('not-allowed');
      expect(e.stopped).toEqual({ copyDeleted: true });
      const fresh = docs(s.drive).find((d) => d.id !== made.remoteId)!;
      expect(e.left).toEqual({ remoteId: fresh.id, link: `https://docs.google.com/document/d/${fresh.id}/edit?usp=drivesdk`, linkState: 'none' });
      expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
      expect(s.drive.permissionsOf(fresh.id)).toEqual([]);
    });

    it('a full Drive or a lapsed sign-in is not taken for “will not replace”: no new copy is made', async () => {
      const s = setup();
      const { record } = await shared(s);
      s.drive.afterRequest('GET', '/about', () => s.drive.failWith(403, 1, 'storageQuotaExceeded'));
      expect((await caught(s.target.update(record, WORD_2))).code).toBe('full');
      s.drive.afterRequest('GET', '/about', () => s.drive.failWith(403, 1, 'insufficientPermissions'));
      expect((await caught(s.target.update(record, WORD_2))).code).toBe('signin');
      expect(docs(s.drive)).toHaveLength(1);
    });
  });
});

describe('setAccess', () => {
  it('changes view to comment and back, on the permission the copy really has', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    await s.target.setAccess!(record, 'comment');
    expect(s.drive.permissionsOf(made.remoteId).map((p) => p.role)).toEqual(['commenter']);
    expect(s.sent().at(-1)).toBe(`PATCH /drive/v3/files/${made.remoteId}/permissions/anyoneWithLink?fields=${encodeURIComponent('id,role')}`);
    await s.target.setAccess!({ ...record, access: 'comment', permissionId: 'something-else' }, 'view');
    expect(s.drive.permissionsOf(made.remoteId).map((p) => p.role)).toEqual(['reader']);
  });

  it('already as asked: nothing is changed', async () => {
    const s = setup();
    const { record } = await shared(s);
    await s.target.setAccess!(record, 'view');
    expect(s.sent().some((r) => r.startsWith('PATCH'))).toBe(false);
  });

  it('a copy with no link is not given one: refused, and said', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    await s.target.stop(record);
    const e = await caught(s.target.setAccess!(record, 'comment'));
    expect(e.code).toBe('refused');
    expect(e.message).toBe(GOOGLE_SHARE_TEXT.notShared);
    expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
  });
});

describe('stop', () => {
  it('removes the link and asks Google again before it is done', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    await s.target.stop(record);
    expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
    const list = `GET /drive/v3/files/${made.remoteId}/permissions?fields=${encodeURIComponent('nextPageToken,permissions(id,type,role)')}`;
    const sent = s.sent().slice(-5);
    // Every file marked with this record's id is looked for (T5 review I2): here there is only the one.
    expect(decodeURIComponent(sent[1]!.replace(/\+/g, ' '))).toBe(
      `GET /drive/v3/files?q=appProperties has { key='inkcompleteShare' and value='${SHARE}' }&fields=nextPageToken,files(id)&pageSize=1000`,
    );
    expect([sent[0], ...sent.slice(2)]).toEqual([
      `GET /drive/v3/files/${made.remoteId}?fields=${encodeURIComponent('id,trashed,appProperties,webViewLink')}`,
      list,
      `DELETE /drive/v3/files/${made.remoteId}/permissions/anyoneWithLink`,
      list,
    ]);
    expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
  });

  it('a link already gone counts as done, and nothing is deleted', async () => {
    const s = setup();
    const { record } = await shared(s);
    await s.target.stop(record);
    const before = s.drive.requests.length;
    await s.target.stop(record);
    expect(s.sent().slice(before).some((r) => r.startsWith('DELETE'))).toBe(false);
  });

  it('does not depend on the permission id in the record, and works on a copy in the Drive trash (its link still works there)', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.files.get(made.remoteId)!.trashed = true;
    await s.target.stop({ ...record, permissionId: null });
    expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
  });

  it('finds the link’s permission on a later page, behind the people the writer added by name, and leaves theirs alone', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.addReaders(made.remoteId, 150);
    await s.target.stop(record);
    expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
    expect(s.sent().filter((r) => r.startsWith('DELETE'))).toEqual([`DELETE /drive/v3/files/${made.remoteId}/permissions/anyoneWithLink`]);
    expect(s.sent().filter((r) => r.includes('pageToken=fake-permissions-page-100'))).toHaveLength(2);
  });

  it('an update by new copy whose record was never saved, then Stop from the old record: the new copy’s link is removed too (T5 review I2)', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.refuseDocUpdate = true;
    // The tab died before the new copy's id reached the record: `record` still names the old copy.
    const result = await s.target.update(record, WORD_2);
    expect(s.drive.permissionsOf(result.remoteId)).toHaveLength(1);
    await s.target.stop(record);
    expect(s.drive.permissionsOf(result.remoteId)).toEqual([]);
    expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
  });

  it('a second copy of the same record whose link cannot be removed: not reported as stopped', async () => {
    const s = setup((drive) => async (input, init) => {
      if (init?.method === 'DELETE' && drive.requests.filter((r) => r.method === 'DELETE').length >= 1) return new Response(null, { status: 204 });
      return drive.fetch(input, init);
    });
    const { record } = await shared(s);
    s.drive.refuseDocUpdate = true;
    const result = await s.target.update(record, WORD_2);
    const e = await caught(s.target.stop(record));
    expect(e.message).toBe('The link could not be removed, so it still works. Try again.');
    expect(s.drive.permissionsOf(result.remoteId)).toHaveLength(1);
  });

  it('another record’s copies are not touched by Stop', async () => {
    const s = setup();
    const { record } = await shared(s);
    const other = await s.target.create(input({ shareId: 'share0000002' }), () => {});
    await s.target.stop(record);
    expect(s.drive.permissionsOf(other.remoteId)).toHaveLength(1);
  });

  it('a failure on the way is thrown, and the link still works', async () => {
    const s = setup((drive) => async (input, init) => {
      if (init?.method === 'DELETE') throw new TypeError('Failed to fetch');
      return drive.fetch(input, init);
    });
    const { made, record } = await shared(s);
    expect((await caught(s.target.stop(record))).code).toBe('offline');
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('Google says “deleted” but the link is still listed: not reported as stopped', async () => {
    const s = setup((drive) => async (input, init) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return drive.fetch(input, init);
    });
    const { made, record } = await shared(s);
    const e = await caught(s.target.stop(record));
    expect(e.code).toBe('refused');
    expect(e.message).toBe('The link could not be removed, so it still works. Try again.');
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('the answer to the removal is lost, but it was removed: confirmed by asking, done', async () => {
    let failed = false;
    const s = setup((drive) => async (input, init) => {
      const response = await drive.fetch(input, init);
      if (init?.method === 'DELETE' && !failed) {
        failed = true;
        throw new TypeError('Failed to fetch');
      }
      return response;
    });
    const { made, record } = await shared(s);
    await s.target.stop(record);
    expect(s.drive.permissionsOf(made.remoteId)).toEqual([]);
  });
});

describe('deleteCopy', () => {
  it('after stop: the copy goes to the Drive trash', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    await s.target.stop(record);
    await s.target.deleteCopy(record);
    expect(s.drive.files.get(made.remoteId)!.trashed).toBe(true);
    expect(s.sent().at(-1)).toBe(`PATCH /drive/v3/files/${made.remoteId}?fields=${encodeURIComponent('id,trashed')}`);
  });

  it('never trashes a copy whose link works (F20)', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    const e = await caught(s.target.deleteCopy(record));
    expect(e.code).toBe('refused');
    expect(e.message).toBe(GOOGLE_SHARE_TEXT.stillShared);
    // Marked, so that the Sharing page offers Stop sharing (final review M2).
    expect(e.linkWorks).toBe(true);
    expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('never trashes the record’s copy while a newer copy of the same record is public (T5 review I2)', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.refuseDocUpdate = true;
    const result = await s.target.update(record, WORD_2);
    s.drive.files.get(made.remoteId)!.trashed = false;
    const e = await caught(s.target.deleteCopy(record));
    expect(e.message).toBe(GOOGLE_SHARE_TEXT.stillShared);
    expect(s.drive.files.get(made.remoteId)!.trashed).toBe(false);
    expect(s.drive.permissionsOf(result.remoteId)).toHaveLength(1);
  });

  it('a copy in the trash whose link still works is not “done” (T5 review M2)', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.files.get(made.remoteId)!.trashed = true;
    const e = await caught(s.target.deleteCopy(record));
    expect(e.code).toBe('refused');
    expect(e.message).toBe(GOOGLE_SHARE_TEXT.stillShared);
    expect(s.drive.permissionsOf(made.remoteId)).toHaveLength(1);
  });

  it('a copy already in the trash counts as done', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    await s.target.stop(record);
    s.drive.files.get(made.remoteId)!.trashed = true;
    const before = s.drive.requests.length;
    await s.target.deleteCopy(record);
    expect(s.sent().slice(before).some((r) => r.startsWith('PATCH'))).toBe(false);
  });
});

describe('what is said', () => {
  it('holds the plan’s and the pre-flight’s sentences', () => {
    expect(GOOGLE_SHARE_TEXT.full).toBe('Your Google Drive is full.');
    expect(GOOGLE_SHARE_TEXT.tooLarge).toBe('This copy is too large for Google Docs. Share one chapter at a time, or share by email.');
    expect(GOOGLE_SHARE_TEXT.stopFailed).toBe('The link could not be removed, so it still works. Try again.');
  });

  it('no error holds a token, a link or an id', async () => {
    const s = setup();
    const { made, record } = await shared(s);
    s.drive.failWith(400, 1, 'invalidSharingRequest');
    const e = await caught(s.target.stop(record));
    expect(e.code).toBe('refused');
    expect(e.message).toBe('Google Drive refused the request (invalidSharingRequest). Try again.');
    for (const text of [e.message, String(e.stack)]) {
      expect(text).not.toContain('fake-token');
      expect(text).not.toContain(made.remoteId);
      expect(text).not.toContain('docs.google.com');
    }
  });
});
