import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseAnotherFolder,
  PickCancelledError,
  preloadGoogleSignIn,
  preloadSignIn,
  setGoogleAuth,
  getMicrosoftAuth,
  microsoftRedirectUri,
  OWNERSHIP_STATEMENT,
  explainError,
  getProvider,
  rememberFolder,
  forgetFolder,
  adoptFolder,
  reportDuplicate,
  dismissDuplicate,
  setProviders,
  unavailableReason,
  useStorageNotices,
  STORAGE_OPTIONS,
  isKnownProvider,
  S3_AUTH_TEXT,
  UNKNOWN_STORAGE_TEXT,
  UnknownStorageError,
} from './providers';
import { S3Provider } from './s3/s3Provider';
import { resetStorageKeysForTests } from '../vault/storageKeys';
import { S3Error } from './s3/s3Client';
import type { ProviderId } from '../store/db';
import { DriveError, GDriveProvider } from './gdriveProvider';
import { GoogleAuth, GoogleAuthRequiredError } from './googleAuth';
import { MicrosoftAuth, MicrosoftAuthRequiredError } from './microsoftAuth';
import { GraphError, OneDriveProvider } from './onedriveProvider';
import { LocalProvider, type DirectoryHandleLike } from './localProvider';
import { MemoryProvider } from './memoryProvider';
import { AuthRequiredError, FileMissingError, OfflineError } from './types';
import { InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import { setStore } from '../app/store';
import { ProjectStore } from '../store/projectStore';
import { cardTextPath } from '../project/paths';

let store: ProjectStore;
let n = 0;

beforeEach(async () => {
  store = new ProjectStore(`providers-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  setProviders(null);
});

afterEach(() => {
  setProviders(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  useStorageNotices.setState({ duplicates: {}, seen: [] });
});

describe('getProvider', () => {
  it('keeps one Google Drive provider', () => {
    const a = getProvider('gdrive');
    expect(a).toBeInstanceOf(GDriveProvider);
    expect(getProvider('gdrive')).toBe(a);
  });

  it('keeps one folder provider per book, and one for browsing', () => {
    const a = getProvider('local', 'book-a');
    expect(a).toBeInstanceOf(LocalProvider);
    expect(getProvider('local', 'book-a')).toBe(a);
    expect(getProvider('local', 'book-b')).not.toBe(a);
    expect(getProvider('local')).not.toBe(a);
  });

  it('tests can replace the providers', () => {
    const memory = new MemoryProvider(new Map(), 'gdrive');
    setProviders({ gdrive: memory });
    expect(getProvider('gdrive')).toBe(memory);
    setProviders(null);
    expect(getProvider('gdrive')).toBeInstanceOf(GDriveProvider);
  });

  it('keeps one OneDrive provider', () => {
    const a = getProvider('onedrive');
    expect(a).toBeInstanceOf(OneDriveProvider);
    expect(getProvider('onedrive')).toBe(a);
  });

  it('keeps one S3 provider, made again after setProviders(null)', () => {
    const a = getProvider('s3');
    expect(a).toBeInstanceOf(S3Provider);
    expect(a.id).toBe('s3');
    expect(getProvider('s3', 'book-a')).toBe(a);
    setProviders(null);
    expect(getProvider('s3')).not.toBe(a);
  });

  it('setProviders(null) also stops the old S3 provider following the keys (review M4b-2)', async () => {
    const refresh = vi.spyOn(S3Provider.prototype, 'refresh').mockResolvedValue(undefined);
    getProvider('s3');
    await resetStorageKeysForTests();
    expect(refresh).toHaveBeenCalledTimes(1);
    setProviders(null);
    await resetStorageKeysForTests();
    expect(refresh).toHaveBeenCalledTimes(1);
    refresh.mockRestore();
  });

  it('a storage this version does not know is refused by name, never as another storage (F12)', () => {
    expect(() => getProvider('dropbox' as ProviderId)).toThrow(UnknownStorageError);
    expect(isKnownProvider('dropbox')).toBe(false);
    for (const id of ['gdrive', 'onedrive', 'local', 's3']) expect(isKnownProvider(id)).toBe(true);
    expect(UNKNOWN_STORAGE_TEXT).toBe(
      'This book is kept in a storage this version of Inkcomplete does not know. Reload the page to update.',
    );
  });

  it('lists Google Drive, OneDrive, the folder and S3-compatible storage as the storage options, in that order', () => {
    expect(STORAGE_OPTIONS.map((o) => [o.id, o.name])).toEqual([
      ['gdrive', 'Google Drive'],
      ['onedrive', 'OneDrive'],
      ['local', 'A folder on this computer'],
      ['s3', 'S3-compatible storage'],
    ]);
    expect(STORAGE_OPTIONS.find((o) => o.id === 's3')!.note).toBe(
      'Amazon S3, Cloudflare R2, MinIO and others. For people who already have a bucket.',
    );
    expect(STORAGE_OPTIONS.find((o) => o.id === 'onedrive')!.note).toBe(
      'Inkcomplete can only see its own folder in your OneDrive (in Apps), not your other files.',
    );
  });

  it('the ownership statement names every storage', () => {
    expect(OWNERSHIP_STATEMENT).toBe(
      'Your books are stored in your own storage and nowhere else, unless you share a copy: in your browser on this device, in a folder on your computer, or in your own Google Drive, OneDrive or S3-compatible storage. Inkcomplete has no server, so nobody but you has access to them. When you share a chapter or a book, anyone who has the copy or its link can read that copy.',
    );
  });

  it('Microsoft sends the sign-in back to auth.html beside the app', () => {
    expect(microsoftRedirectUri()).toBe(`${window.location.origin}${import.meta.env.BASE_URL}auth.html`);
    expect(microsoftRedirectUri()).toMatch(/\/auth\.html$/);
  });
});

describe('unavailableReason', () => {
  it('Google Drive is not set up without a client id', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    expect(unavailableReason('gdrive')).toBe('Google Drive is not set up on this copy of Inkcomplete.');
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
    expect(unavailableReason('gdrive')).toBeNull();
  });

  it('OneDrive is not set up without a client id', () => {
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', '');
    expect(unavailableReason('onedrive')).toBe('OneDrive is not set up on this copy of Inkcomplete.');
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
    expect(unavailableReason('onedrive')).toBeNull();
  });

  it('S3 storage needs no set-up in this copy', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', '');
    expect(unavailableReason('s3')).toBeNull();
  });

  it('the folder needs the File System Access API', () => {
    expect(unavailableReason('local')).toBe(
      'Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export.',
    );
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => undefined;
    expect(unavailableReason('local')).toBeNull();
  });
});

describe('explainError', () => {
  it.each([
    ['popup_failed_to_open', 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.'],
    ['popup_closed', 'The sign-in window was closed.'],
    ['missing_scope', 'Google sign-in did not finish. Try again.'],
    ['unknown', 'Google sign-in did not finish. Try again.'],
  ])('words Google sign-in failure %s in its own words', (reason, text) => {
    const said = explainError(new GoogleAuthRequiredError('raw message', reason), 'gdrive');
    expect(said).toBe(text);
    expect(said).not.toContain(reason);
  });

  it.each([
    ['popup_blocked', 'Your browser blocked the Microsoft sign-in window. Allow pop-ups for this site and try again.'],
    ['popup_closed', 'The sign-in window was closed.'],
    ['access_denied', 'OneDrive access was not allowed. Try again and choose Accept.'],
    ['missing_scope', 'Microsoft sign-in did not finish. Try again.'],
    ['invalid_grant', 'Microsoft sign-in did not finish. Try again.'],
  ])('words Microsoft sign-in failure %s in its own words', (reason, text) => {
    const said = explainError(new MicrosoftAuthRequiredError('raw message', reason), 'onedrive');
    expect(said).toBe(text);
    expect(said).not.toContain(reason);
  });

  it('words OneDrive failures plainly', () => {
    expect(explainError(new AuthRequiredError('x'), 'onedrive')).toBe('Microsoft sign-in did not finish. Try again.');
    expect(explainError(new GraphError(507, 'quotaLimitReached'), 'onedrive')).toBe('Your OneDrive is full.');
    const refused403 = (code: string) =>
      `OneDrive refused the request (${code}). Your copy on this device is safe. A work or school account may not allow apps to keep files in OneDrive; try a personal Microsoft account, or ask your administrator. If it is a personal account, open onedrive.com once and check your files load.`;
    expect(explainError(new GraphError(403, 'accessDenied'), 'onedrive')).toBe(refused403('accessDenied'));
    expect(explainError(new GraphError(403, ''), 'onedrive')).toBe(refused403('403'));
    expect(explainError(new GraphError(403, 'quotaLimitReached'), 'onedrive')).toBe('Your OneDrive is full.');
    // A refusal is not a wait: no "try again later", and the code says which refusal it was.
    expect(explainError(new GraphError(400, 'invalidRequest'), 'onedrive')).toBe(
      'OneDrive refused the request (invalidRequest). Your copy on this device is safe. If it keeps happening, open onedrive.com once and check your files load, then choose OneDrive again.',
    );
    expect(explainError(new GraphError(404, ''), 'onedrive')).toContain('(404)');
    for (const e of [new GraphError(403, 'accessDenied'), new GraphError(400, 'x'), new DriveError(403, 'forbidden'), new DriveError(400, 'badRequest')]) {
      expect(explainError(e, e instanceof GraphError ? 'onedrive' : 'gdrive')).not.toMatch(/try again later/i);
    }
  });

  it('shows only a short code from the response, never free text, a URL or a token', () => {
    for (const code of ['https://graph.microsoft.com/x', 'Bearer EwB-secret', 'a b', 'x'.repeat(41), '<b>', 'déjà']) {
      const said = explainError(new GraphError(403, code), 'onedrive');
      expect(said).not.toContain(code);
      expect(said).toContain('(403)');
      expect(explainError(new DriveError(403, code), 'gdrive')).not.toContain(code);
    }
    expect(explainError(new GraphError(403, 'access_denied-2'), 'onedrive')).toContain('(access_denied-2)');
  });

  it('words Google Drive refusals with Google’s reason and advice that fits', () => {
    expect(explainError(new DriveError(403, 'storageQuotaExceeded'), 'gdrive')).toBe('Your Google Drive is full.');
    expect(explainError(new DriveError(403, 'domainPolicy'), 'gdrive')).toBe(
      'Google Drive refused the request (domainPolicy). Your copy on this device is safe. A Google Workspace account may not allow apps to keep files in Drive; try a personal Google account, or ask your administrator.',
    );
    expect(explainError(new DriveError(403, ''), 'gdrive')).toContain('Google Drive refused the request (403).');
    expect(explainError(new DriveError(404, 'notFound'), 'gdrive')).toBe(
      'Google Drive refused the request (notFound). Your copy on this device is safe. If it keeps happening, stop syncing and choose Google Drive again.',
    );
  });

  it('words the other failures plainly', () => {
    expect(explainError(new AuthRequiredError('x'), 'gdrive')).toBe('Google sign-in did not finish. Try again.');
    expect(explainError(new AuthRequiredError('x'), 'local')).toBe('Inkcomplete was not allowed to use that folder.');
    expect(explainError(new OfflineError('x'), 'gdrive')).toBe(
      'You seem to be offline. Try again when you are back online.',
    );
    expect(explainError(new FileMissingError('x'), 'gdrive')).toBe('That folder has no book in it yet.');
    expect(explainError(new UnsupportedVersionError(2), 'gdrive')).toBe(
      'This book was saved by a newer version of Inkcomplete. Update the app on this device.',
    );
    expect(explainError(new InvalidProjectError('x'), 'gdrive')).toBe(
      'The book’s file in storage could not be read. Your copy on this device is safe.',
    );
    expect(explainError(new Error('socket hang up at 0x1f'), 'gdrive')).toBe('Something went wrong. Try again.');
    expect(explainError(new DriveError(403, 'storageQuotaExceeded'), 'gdrive')).toBe('Your Google Drive is full.');
    expect(explainError(new DriveError(400, 'badRequest'), 'gdrive')).toBe(
      'Google Drive refused the request (badRequest). Your copy on this device is safe. If it keeps happening, stop syncing and choose Google Drive again.',
    );
  });
});

describe('explainError for S3 storage', () => {
  it('says the storage\u2019s own sentence, never a Google or Microsoft one', () => {
    const denied = new S3Error(403, 'AccessDenied');
    expect(explainError(denied, 's3')).toBe(denied.message);
    expect(explainError(new S3Error(403, 'SignatureDoesNotMatch'), 's3')).toBe(
      'The storage refused these keys. Enter them again. Your copy on this device is safe.',
    );
    expect(explainError(new AuthRequiredError('x'), 's3')).toBe('Unlock your storage keys to keep saving there.');
    expect(S3_AUTH_TEXT.again.none).toBe('Enter your storage keys again to keep saving there.');
    for (const e of [denied, new S3Error(403, 'InvalidAccessKeyId'), new AuthRequiredError('x')]) {
      expect(explainError(e, 's3')).not.toMatch(/Google|Microsoft|OneDrive|sign-in/);
    }
  });

  it('a storage this version does not know is explained the same everywhere', () => {
    expect(explainError(new UnknownStorageError('dropbox'), 'gdrive')).toBe(UNKNOWN_STORAGE_TEXT);
  });
});

describe('duplicate notices', () => {
  it('keeps the first report per book only, and not again once dismissed', () => {
    reportDuplicate('ref-1', 'manuscript/a.md');
    reportDuplicate('ref-1', 'manuscript/b.md');
    expect(useStorageNotices.getState().duplicates).toEqual({
      'ref-1': 'Google Drive holds two copies of manuscript/a.md. Inkcomplete uses the newer one.',
    });
    dismissDuplicate('ref-1');
    reportDuplicate('ref-1', 'manuscript/c.md');
    expect(useStorageNotices.getState().duplicates).toEqual({});
  });

  it('the Drive provider reports duplicates there and diagnostics to the console only', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const drive = getProvider('gdrive') as unknown as {
      options: { onDuplicate(r: unknown): void; onDiagnostic(c: string): void };
    };
    drive.options.onDuplicate({ project: { id: 'ref-2', title: 'T' }, path: 'project.json', keptId: 'a', ignoredIds: ['b'], differingTexts: [] });
    drive.options.onDiagnostic('generateIds-unavailable');
    expect(useStorageNotices.getState().duplicates['ref-2']).toBe(
      'Google Drive holds two copies of project.json. Inkcomplete uses the newer one.',
    );
    expect(info).toHaveBeenCalledWith('Google Drive:', 'generateIds-unavailable');
  });
});

describe('Drive duplicates with other text', () => {
  type Handler = (r: unknown) => Promise<boolean | void> | boolean | void;
  const handler = () => (getProvider('gdrive') as unknown as { options: { onDuplicate: Handler } }).options.onDuplicate;
  const trashTexts = async (id: string) =>
    (await store.listFiles(id)).filter((f) => f.path.startsWith('trash/')).map((f) => f.text);

  it('keeps the other text in the bound book’s trash and says so', async () => {
    const m = await store.createProject('Dup', 'novel');
    const s = await store.createScene(m.id, null, 'One');
    await store.setBinding(m.id, 'gdrive', { id: 'ref-3', title: 'Dup' });
    const other = `---\nid: ${s.id}\ntitle: One\n---\nOnly in the other copy.`;
    const handled = await handler()({
      project: { id: 'ref-3', title: 'Dup' },
      path: `manuscript/${s.id}.md`,
      keptId: 'a',
      ignoredIds: ['b'],
      differingTexts: [other],
    });
    expect(handled).toBe(true);
    const trash = await trashTexts(m.id);
    expect(trash).toHaveLength(1);
    expect(trash[0]).toContain('Only in the other copy.');
    expect(trash[0]).toContain('(duplicate in Google Drive)');
    expect(useStorageNotices.getState().duplicates['ref-3']).toBeDefined();
  });

  it('a share record’s other copy is never put in the trash or made a note: it holds a link, not the writer’s words (step 11, F4)', async () => {
    const m = await store.createProject('Dup', 'novel');
    await store.setBinding(m.id, 'gdrive', { id: 'ref-5', title: 'Dup' });
    const before = await store.filePaths(m.id);
    const handled = await handler()({
      project: { id: 'ref-5', title: 'Dup' },
      path: 'shares/k3j4h5g6f7d8.md',
      keptId: 'a',
      ignoredIds: ['b'],
      differingTexts: ['---\nid: k3j4h5g6f7d8\nlink: https://docs.google.com/document/d/fake-doc-1/edit\n---\nShared copy.\n'],
    });
    expect(handled).toBe(true);
    expect(await store.filePaths(m.id)).toEqual(before);
    expect(JSON.stringify(await store.history.db.texts.toArray())).not.toContain('fake-doc');
    expect(useStorageNotices.getState().duplicates['ref-5']).toBeDefined();
  });

  it('a card’s other text is kept as a card in the trash, on the card’s board, never as a scene (Rule the World)', async () => {
    const m = await store.createProject('Dup', 'novel');
    const board = await store.createBoard(m.id, 'Magic');
    const card = await store.createCard(m.id, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 0, y: 0 });
    await store.setBinding(m.id, 'gdrive', { id: 'ref-6', title: 'Dup' });
    const other = `---\nid: ${card}\ntitle: Devourers\nupdated: 2026-12-12T10:00:00.000Z\n---\nThey eat salt and iron.`;
    const handled = await handler()({ project: { id: 'ref-6', title: 'Dup' }, path: cardTextPath(card), keptId: 'a', ignoredIds: ['b'], differingTexts: [other, other] });
    expect(handled).toBe(true);
    expect(await trashTexts(m.id)).toEqual([]);
    const rows = await store.trashIndex(m.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'card', title: 'Devourers (duplicate in Google Drive)' });
    expect(await store.readTrashText(m.id, rows[0]!.path)).toContain('They eat salt and iron.');
    const r = await store.restoreFromTrash(m.id, rows[0]!.path);
    expect(r).toMatchObject({ kind: 'card', where: 'board', boardId: board });
    expect((await store.readCard(m.id, r.id)).body).toBe('They eat salt and iron.');
    expect(useStorageNotices.getState().duplicates['ref-6']).toBeDefined();
  });

  it('answers false while no book on this device is linked to that folder, so it is offered again', async () => {
    const handled = await handler()({
      project: { id: 'ref-unbound', title: 'X' },
      path: 'manuscript/abcdefabcdef.md',
      keptId: 'a',
      ignoredIds: ['b'],
      differingTexts: ['---\ntitle: X\n---\nWords.'],
    });
    expect(handled).toBe(false);
  });
});

describe('folder handles kept in the book binding', () => {
  /**
   * A stand-in handle. Its methods sit on the prototype, so IndexedDB clones it as plain data
   * (a real handle is cloneable too); a stored copy is checked by name only.
   */
  class Handle {
    readonly kind = 'directory';
    constructor(readonly name: string) {}
    async queryPermission() {
      return 'granted' as const;
    }
    async requestPermission() {
      return 'granted' as const;
    }
  }
  const handle = (name: string) => new Handle(name) as unknown as DirectoryHandleLike;

  function withPicker(...handles: DirectoryHandleLike[]) {
    const picker = vi.fn(async () => handles.shift()!);
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = picker;
    return picker;
  }

  it('a folder chosen while linking is stored with the binding, keeping the book reference', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    withPicker(handle('Books'));
    await getProvider('local', pid).connect();
    await store.setBinding(pid, 'local', { id: 'The Salt Road', title: 'The Salt Road' });
    await rememberFolder(pid, pid);
    const ref = (await store.getBinding(pid))!.ref as { id: string; title: string; handle: { name: string } };
    expect(ref.id).toBe('The Salt Road');
    expect(ref.title).toBe('The Salt Road');
    expect(ref.handle.name).toBe('Books');
  });

  it('a folder chosen to open a book is stored with the new book', async () => {
    withPicker(handle('Books'));
    await getProvider('local').connect();
    await store.setBinding('opened1', 'local', { id: 'Opened', title: 'Opened' });
    await rememberFolder('opened1', null);
    expect(((await store.getBinding('opened1'))!.ref as { handle: { name: string } }).handle.name).toBe('Books');
  });

  it('a linked book never takes a newly picked folder on its own; a checked move adopts it', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const picker = withPicker(handle('Old'), handle('Unchecked'), handle('New'));
    const book = getProvider('local', pid);
    await book.connect();
    await store.setBinding(pid, 'local', { id: 'The Salt Road', title: 'The Salt Road' });
    await rememberFolder(pid, pid);
    const stored = async () => ((await store.getBinding(pid))!.ref as { handle: { name: string } }).handle.name;
    // Picking straight into a linked book would sync it against unchecked revisions: refused.
    await expect(chooseAnotherFolder(pid)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(await stored()).toBe('Old');
    // The move picks with the unbound picker, and adopts the folder once the book is linked to it.
    await chooseAnotherFolder(null);
    await adoptFolder(pid);
    expect(picker).toHaveBeenCalledTimes(3);
    expect(await stored()).toBe('New');
    expect(getProvider('local', pid)).not.toBe(book);
  });

  it('a book without a remembered folder asks for one again', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    await store.setBinding(pid, 'local', { id: 'The Salt Road', title: 'The Salt Road' });
    await expect(getProvider('local', pid).listProjects()).rejects.toBeInstanceOf(AuthRequiredError);
  });
});

describe('fix round 1', () => {
  it('cancelling the folder picker is PickCancelledError, not a refusal', async () => {
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    };
    await expect(getProvider('local', 'book-a').connect()).rejects.toBeInstanceOf(PickCancelledError);
  });

  it('preloadGoogleSignIn loads Google\'s script only when Drive is set up', async () => {
    const preload = vi.spyOn(GoogleAuth.prototype, 'preload').mockResolvedValue();
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    preloadGoogleSignIn();
    expect(preload).not.toHaveBeenCalled();
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
    setGoogleAuth(null);
    preloadGoogleSignIn();
    expect(preload).toHaveBeenCalledTimes(1);
  });

  it('preloadSignIn prepares Microsoft sign-in only when OneDrive is set up, and asks nothing of the network', async () => {
    const preload = vi.spyOn(MicrosoftAuth.prototype, 'preload').mockResolvedValue();
    const google = vi.spyOn(GoogleAuth.prototype, 'preload').mockResolvedValue();
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', '');
    preloadSignIn('onedrive');
    expect(preload).not.toHaveBeenCalled();
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
    setProviders(null);
    preloadSignIn('onedrive');
    preloadSignIn('local');
    const fetch = vi.spyOn(globalThis, 'fetch');
    preloadSignIn('s3');
    expect(fetch).not.toHaveBeenCalled();
    expect(preload).toHaveBeenCalledTimes(1);
    expect(google).not.toHaveBeenCalled();
    expect(getMicrosoftAuth().isConfigured()).toBe(true);
  });

  it('a linked folder book forgets its folder provider when told to', async () => {
    const a = getProvider('local', 'book-a');
    forgetFolder('book-a');
    expect(getProvider('local', 'book-a')).not.toBe(a);
  });
});
