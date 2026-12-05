// The storage providers the app uses, one instance each, and the writer-facing words about them.
import { create } from 'zustand';
import { getStore } from '../app/store';
import { InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import type { ProviderId } from '../store/projectStore';
import { DriveError, GDriveProvider } from './gdriveProvider';
import { GoogleAuth, GoogleAuthRequiredError } from './googleAuth';
import {
  LocalProvider,
  isFolderStorageSupported,
  type DirectoryHandleLike,
  type HandleStore,
} from './localProvider';
import { AuthRequiredError, FileMissingError, OfflineError, RemoteGoneError, type StorageProvider } from './types';

/** Shown on the storage screen and on the privacy page, word for word. */
export const OWNERSHIP_STATEMENT =
  'Your books are stored in your own storage and nowhere else: in your browser on this device, in a folder on your computer, or in your own Google Drive. Inkcomplete has no server, so nobody but you has access to them.';

export interface StorageOption {
  id: ProviderId;
  name: string;
  /** One sentence under the name. */
  note: string;
}

/** The places a book can be kept besides this device. A new provider is one more entry. */
export const STORAGE_OPTIONS: StorageOption[] = [
  {
    id: 'gdrive',
    name: 'Google Drive',
    note: 'Inkcomplete can only see the files it creates in your Drive, not your other files.',
  },
  { id: 'local', name: 'A folder on this computer', note: 'Chrome and Edge on a computer only.' },
];

export function storageName(id: ProviderId): string {
  return STORAGE_OPTIONS.find((o) => o.id === id)?.name ?? 'storage';
}

const googleClientId = (): string => import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

/** Why an option cannot be used in this browser or copy of the app, or null when it can. */
export function unavailableReason(id: ProviderId): string | null {
  switch (id) {
    case 'gdrive':
      return googleClientId() ? null : 'Google Drive is not set up on this copy of Inkcomplete.';
    case 'local':
      return isFolderStorageSupported()
        ? null
        : 'Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export.';
    case 'onedrive':
      return 'OneDrive is not set up on this copy of Inkcomplete.';
  }
}

// ---- Notices from the Drive provider ----

interface StorageNotices {
  /** Book folder id (ProjectRef.id) → the sentence to show on that book's storage screen. */
  duplicates: Record<string, string>;
  /** Book folder ids already told once this session. */
  seen: string[];
}

export const useStorageNotices = create<StorageNotices>()(() => ({ duplicates: {}, seen: [] }));

/** Drive holds two copies of a path in a book: tell the writer once per book. */
export function reportDuplicate(refId: string, path: string): void {
  const { duplicates, seen } = useStorageNotices.getState();
  if (seen.includes(refId)) return;
  useStorageNotices.setState({
    duplicates: { ...duplicates, [refId]: `Google Drive holds two copies of ${path}. Inkcomplete uses the newer one.` },
    seen: [...seen, refId],
  });
}

export function dismissDuplicate(refId: string): void {
  const { [refId]: _gone, ...rest } = useStorageNotices.getState().duplicates;
  useStorageNotices.setState({ duplicates: rest });
}

// ---- Folder handles, kept in the book's binding ----

/**
 * Opens the browser's folder picker. The typed assignment checks that a real handle fits what the
 * folder provider needs (with the permission calls declared in fileSystemAccess.d.ts).
 */
async function pickFolder(): Promise<DirectoryHandleLike> {
  if (!window.showDirectoryPicker) throw new Error('Folder storage is not supported here');
  const handle: DirectoryHandleLike = await window.showDirectoryPicker({ mode: 'readwrite' });
  return handle;
}

type FolderRef = { id: string; title: string; handle?: DirectoryHandleLike };

/**
 * The chosen folder of one book (or, with no book, of the "open a book" screen). A linked book
 * keeps its handle in its binding (`ref.handle`, beside the book's folder name); until then it
 * is held in memory. No second database.
 */
class BindingHandles implements HandleStore {
  private picked: DirectoryHandleLike | null = null;
  private ignoreStored = false;

  constructor(private readonly projectId: string | null) {}

  async load(): Promise<DirectoryHandleLike | null> {
    if (this.ignoreStored) {
      this.ignoreStored = false;
      return null;
    }
    return (await this.stored()) ?? this.picked;
  }

  async save(handle: DirectoryHandleLike): Promise<void> {
    this.picked = handle;
    if (this.projectId) await writeHandle(this.projectId, handle);
  }

  /** The next load() answers nothing, so connect() opens the picker. */
  forgetOnce(): void {
    this.ignoreStored = true;
  }

  /** The folder chosen in this session, if any. */
  current(): DirectoryHandleLike | null {
    return this.picked;
  }

  private async stored(): Promise<DirectoryHandleLike | null> {
    if (!this.projectId) return null;
    const binding = await getStore().getBinding(this.projectId);
    return binding?.provider === 'local' ? ((binding.ref as FolderRef).handle ?? null) : null;
  }
}

/** Adds the handle to a folder binding, keeping its book reference. */
async function writeHandle(projectId: string, handle: DirectoryHandleLike): Promise<void> {
  const store = getStore();
  const binding = await store.getBinding(projectId);
  if (binding?.provider !== 'local') return;
  await store.setBinding(projectId, 'local', { ...(binding.ref as FolderRef), handle });
}

// ---- Instances ----

let overrides: Partial<Record<ProviderId, StorageProvider>> | null = null;
let googleAuth: GoogleAuth | null = null;
let drive: GDriveProvider | null = null;
const folders = new Map<string, { provider: LocalProvider; handles: BindingHandles }>();

const folderKey = (projectId: string | null) => projectId ?? '';

function folder(projectId: string | null) {
  const key = folderKey(projectId);
  let entry = folders.get(key);
  if (!entry) {
    const handles = new BindingHandles(projectId);
    entry = { handles, provider: new LocalProvider({ pick: pickFolder, handles }) };
    folders.set(key, entry);
  }
  return entry;
}

export function getGoogleAuth(): GoogleAuth {
  googleAuth ??= new GoogleAuth(googleClientId());
  return googleAuth;
}

/**
 * The provider for `id`. Google Drive is one instance. A folder is per book (`projectId`), since
 * each book remembers its own folder; with no book it is the one the "open a book" screen uses.
 */
export function getProvider(id: ProviderId, projectId: string | null = null): StorageProvider {
  const override = overrides?.[id];
  if (override) return override;
  switch (id) {
    case 'gdrive':
      drive ??= new GDriveProvider(getGoogleAuth(), undefined, {
        onDuplicate: (report) => reportDuplicate(report.project.id, report.path),
        onDiagnostic: (code) => console.info('Google Drive:', code),
      });
      return drive;
    case 'local':
      return folder(projectId).provider;
    case 'onedrive':
      throw new Error('OneDrive is not available yet');
  }
}

/** Test-only: replace providers (null puts the real ones back, made afresh). */
export function setProviders(map: Partial<Record<ProviderId, StorageProvider>> | null): void {
  overrides = map;
  googleAuth = null;
  drive = null;
  folders.clear();
}

/**
 * After linking (`from` = the book) or opening a book from a folder (`from` = null), stores the
 * folder chosen in this session with the book's binding, so later visits find it.
 */
export async function rememberFolder(projectId: string, from: string | null): Promise<void> {
  const handle = folders.get(folderKey(from))?.handles.current();
  if (handle) await writeHandle(projectId, handle);
}

/** Opens the folder picker even though a folder was chosen before (it was refused, or moved). */
export function chooseAnotherFolder(projectId: string | null): Promise<void> {
  const provider = getProvider('local', projectId);
  if (provider instanceof LocalProvider) folder(projectId).handles.forgetOnce();
  return provider.connect();
}

// ---- Words ----

export const REMOTE_FORMAT_TEXT = 'This book was saved by a newer version of Inkcomplete. Update the app on this device.';
export const REMOTE_CORRUPT_TEXT = 'The book’s file in storage could not be read. Your copy on this device is safe.';
export const REMOTE_GONE_TEXT = 'The book’s folder is no longer in storage. Your copy on this device is safe.';

/** A plain sentence for a failed storage action. Never shows a raw Google reason code. */
export function explainError(error: unknown, provider: ProviderId): string {
  if (error instanceof GoogleAuthRequiredError) {
    if (error.reason === 'popup_failed_to_open') {
      return 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.';
    }
    if (error.reason === 'popup_closed') return 'The sign-in window was closed.';
    return 'Google sign-in did not finish. Try again.';
  }
  if (error instanceof AuthRequiredError) {
    return provider === 'local'
      ? 'Inkcomplete was not allowed to use that folder.'
      : 'Google sign-in did not finish. Try again.';
  }
  if (error instanceof OfflineError) return 'You seem to be offline. Try again when you are back online.';
  if (error instanceof FileMissingError) return 'That folder has no book in it yet.';
  if (error instanceof RemoteGoneError) return REMOTE_GONE_TEXT;
  if (error instanceof UnsupportedVersionError) return REMOTE_FORMAT_TEXT;
  if (error instanceof InvalidProjectError) return REMOTE_CORRUPT_TEXT;
  if (error instanceof DriveError) return error.message;
  return 'Something went wrong. Try again.';
}
