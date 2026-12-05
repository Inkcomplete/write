import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseAnotherFolder,
  explainError,
  getProvider,
  rememberFolder,
  reportDuplicate,
  dismissDuplicate,
  setProviders,
  unavailableReason,
  useStorageNotices,
  STORAGE_OPTIONS,
} from './providers';
import { GDriveProvider } from './gdriveProvider';
import { GoogleAuthRequiredError } from './googleAuth';
import { LocalProvider, type DirectoryHandleLike } from './localProvider';
import { MemoryProvider } from './memoryProvider';
import { AuthRequiredError, FileMissingError, OfflineError } from './types';
import { InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import { setStore } from '../app/store';
import { ProjectStore } from '../store/projectStore';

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

  it('lists Google Drive and the folder as the storage options, in that order', () => {
    expect(STORAGE_OPTIONS.map((o) => [o.id, o.name])).toEqual([
      ['gdrive', 'Google Drive'],
      ['local', 'A folder on this computer'],
    ]);
  });
});

describe('unavailableReason', () => {
  it('Google Drive is not set up without a client id', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    expect(unavailableReason('gdrive')).toBe('Google Drive is not set up on this copy of Inkcomplete.');
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
    expect(unavailableReason('gdrive')).toBeNull();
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
    drive.options.onDuplicate({ project: { id: 'ref-2', title: 'T' }, path: 'project.json', keptId: 'a', ignoredIds: ['b'] });
    drive.options.onDiagnostic('generateIds-unavailable');
    expect(useStorageNotices.getState().duplicates['ref-2']).toBe(
      'Google Drive holds two copies of project.json. Inkcomplete uses the newer one.',
    );
    expect(info).toHaveBeenCalledWith('Google Drive:', 'generateIds-unavailable');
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

  it('"choose another folder" asks for a new folder and stores it for a linked book', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const picker = withPicker(handle('Old'), handle('New'));
    await getProvider('local', pid).connect();
    await store.setBinding(pid, 'local', { id: 'The Salt Road', title: 'The Salt Road' });
    await rememberFolder(pid, pid);
    await chooseAnotherFolder(pid);
    expect(picker).toHaveBeenCalledTimes(2);
    expect(((await store.getBinding(pid))!.ref as { handle: { name: string } }).handle.name).toBe('New');
  });

  it('a book without a remembered folder asks for one again', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    await store.setBinding(pid, 'local', { id: 'The Salt Road', title: 'The Salt Road' });
    await expect(getProvider('local', pid).listProjects()).rejects.toBeInstanceOf(AuthRequiredError);
  });
});
