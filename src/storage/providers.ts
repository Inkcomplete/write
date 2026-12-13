// The storage providers the app uses, one instance each, and the writer-facing words about them.
import { create } from 'zustand';
import { getStore } from '../app/store';
import { InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import { bookExt, inNoteFolder, inShareFolder, isCardTextPath } from '../project/paths';
import type { ProviderId } from '../store/projectStore';
import { DriveError, GDriveProvider, type DuplicateReport } from './gdriveProvider';
import { GoogleAuth, GoogleAuthRequiredError } from './googleAuth';
import { MicrosoftAuth, MicrosoftAuthRequiredError } from './microsoftAuth';
import { GraphError, OneDriveProvider } from './onedriveProvider';
import {
  LocalProvider,
  isFolderStorageSupported,
  type DirectoryHandleLike,
  type HandleStore,
} from './localProvider';
import { AuthRequiredError, FileMissingError, OfflineError, RemoteGoneError, type StorageProvider } from './types';
import { S3Error, S3_TEXT } from './s3/s3Client';
import { S3Provider } from './s3/s3Provider';
import { getS3Connection, getStorageKeys, subscribeStorageKeys } from '../vault/storageKeys';

/** Shown on the storage screen and on the privacy page, word for word. */
export const OWNERSHIP_STATEMENT =
  'Your books are stored in your own storage and nowhere else, unless you share a copy: in your browser on this device, in a folder on your computer, or in your own Google Drive, OneDrive or S3-compatible storage. Inkcomplete has no server, so nobody but you has access to them. When you share a chapter or a book, anyone who has the copy or its link can read that copy.';

export interface StorageOption {
  id: ProviderId;
  name: string;
  /** One sentence under the name. */
  note: string;
  /**
   * For a storage the writer signs in to: what happens to that sign-in and who ends it, shown on
   * the storage's card at all times, so that being asked to sign in again is no surprise. The
   * card shows `short`, and `full` under it after "Read more".
   */
  signInNote?: SignInNote;
}

/** A sign-in storage's note: one short line, and the whole explanation behind "Read more". */
export interface SignInNote {
  short: string;
  full: string;
}

/**
 * Google ends the sign-in to Google Drive when its token runs out (`expires_in`, about an hour);
 * the app keeps the token for the tab (sessionStorage, see googleAuth.ts) and cannot renew it.
 * The two notes have the same shape, so neither storage reads as singled out.
 */
const GOOGLE_SIGN_IN_NOTE: SignInNote = {
  short: 'Google Drive ends a browser sign-in after about an hour, and you will need to sign in again.',
  full: 'A sign-in to Google Drive from a web app does not last. Google ends it after about an hour, and gives an app with no server no way to renew it without you. Inkcomplete keeps it in this browser tab only, so reloading the page does not end it, but each tab or window signs in for itself and closing the tab ends it. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost.',
};

/**
 * Microsoft ends the sign-in to OneDrive; the app keeps it for the tab (sessionStorage, see
 * microsoftAuth.ts), so a reload renews it quietly. No length of time is named: the code cannot
 * know when Microsoft will end it.
 */
const ONEDRIVE_SIGN_IN_NOTE: SignInNote = {
  short: 'OneDrive ends a browser sign-in after a while, and you will need to sign in again.',
  full: 'A sign-in to OneDrive from a web app does not last. Microsoft ends it after a while. Inkcomplete keeps it in this browser tab only, so reloading the page does not end it, but each tab or window signs in for itself and closing the tab ends it. When it ends, Inkcomplete keeps your work on this device and asks you to sign in again; nothing is lost.',
};

/** The places a book can be kept besides this device. A new provider is one more entry. */
export const STORAGE_OPTIONS: StorageOption[] = [
  {
    id: 'gdrive',
    name: 'Google Drive',
    note: 'Inkcomplete can only see the files it creates in your Drive, not your other files.',
    signInNote: GOOGLE_SIGN_IN_NOTE,
  },
  {
    id: 'onedrive',
    name: 'OneDrive',
    note: 'Inkcomplete can only see its own folder in your OneDrive (in Apps), not your other files.',
    signInNote: ONEDRIVE_SIGN_IN_NOTE,
  },
  { id: 'local', name: 'A folder on this computer', note: 'Chrome and Edge on a computer only.' },
  {
    id: 's3',
    name: 'S3-compatible storage',
    note: 'Amazon S3, Cloudflare R2, MinIO and others. For people who already have a bucket.',
  },
];

export function storageName(id: ProviderId): string {
  return STORAGE_OPTIONS.find((o) => o.id === id)?.name ?? 'storage';
}

const googleClientId = (): string => import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
const microsoftClientId = (): string => import.meta.env.VITE_MICROSOFT_CLIENT_ID ?? '';

/**
 * Where Microsoft sends the sign-in back: the static page public/auth.html beside the app
 * (https://inkcomplete.github.io/write/auth.html for the hosted copy). It must be registered as a
 * "Single-page application" redirect URI; see docs/microsoft-setup.md.
 */
export function microsoftRedirectUri(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}auth.html`;
}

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
      return microsoftClientId() ? null : 'OneDrive is not set up on this copy of Inkcomplete.';
    case 's3':
      return null; // the writer brings the storage and the keys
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

/**
 * Drive holds two copies of a path and the one not used has other words: keep those words in the
 * trash of the book linked to that folder (a scene file only; project.json holds no writing; a file
 * in notes/ as a loose note, never in the trash; a card's text as a card in the trash; a share
 * record is not writing either, nor a placing or board file, which merge), then
 * tell the writer. Answers false while no book on this device is linked to the folder yet (it is
 * being opened), so the provider offers the copies again on its next look.
 */
async function keepDuplicate(report: DuplicateReport): Promise<boolean> {
  const ext = bookExt(report.path);
  // A share record (step 11, F4) is not the writer's words and holds a link: its other copy is kept nowhere.
  if (report.differingTexts.length > 0 && ext && !inShareFolder(report.path)) {
    const store = getStore();
    let projectId: string | null = null;
    for (const p of await store.listProjects()) {
      const binding = await store.getBinding(p.id);
      if (binding?.provider === 'gdrive' && (binding.ref as { id?: string }).id === report.project.id) projectId = p.id;
    }
    if (!projectId) return false;
    for (const text of report.differingTexts) {
      // A file in notes/ is never a scene: its other text becomes a loose note (preflight F5).
      if (inNoteFolder(report.path)) await store.keepAsLooseNote(projectId, text, report.path);
      // A card's text (Rule the World) is kept as a card in the trash, never as a scene.
      else if (isCardTextPath(report.path)) await store.keepCardCopy(projectId, report.path, text, 'duplicate in Google Drive');
      else await store.keepTrashCopy(projectId, text, 'duplicate in Google Drive', ext);
    }
  }
  reportDuplicate(report.project.id, report.path);
  return true;
}

// ---- Folder handles, kept in the book's binding ----

/** The writer closed the folder picker without choosing: not an error, nothing to say. */
export class PickCancelledError extends Error {
  constructor() {
    super('No folder was chosen');
    this.name = 'PickCancelledError';
  }
}

/** The folder chosen for a linked book holds another book under its folder name. */
export class DifferentBookError extends Error {
  constructor() {
    super('That folder holds a different book');
    this.name = 'DifferentBookError';
  }
}

/**
 * Opens the browser's folder picker. The typed assignment checks that a real handle fits what the
 * folder provider needs (with the permission calls declared in fileSystemAccess.d.ts).
 */
async function pickFolder(): Promise<DirectoryHandleLike> {
  if (!window.showDirectoryPicker) throw new Error('Folder storage is not supported here');
  try {
    const handle: DirectoryHandleLike = await window.showDirectoryPicker({ mode: 'readwrite' });
    return handle;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new PickCancelledError();
    throw error;
  }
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

  /**
   * A linked book never takes a newly picked folder here: its stored revisions belong to its old
   * folder, and syncing them against another one could pull older text over newer. A new folder
   * for a linked book goes through the checked move (unlink, link again, adoptFolder).
   */
  async save(handle: DirectoryHandleLike): Promise<void> {
    if (this.projectId && (await getStore().getBinding(this.projectId))?.provider === 'local') {
      throw new AuthRequiredError('A linked book changes folder only through "Choose another folder"');
    }
    this.picked = handle;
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
/** Set by setGoogleAuth (tests); otherwise made from the client id on first use. */
let googleAuth: GoogleAuth | null = null;
let drive: GDriveProvider | null = null;
let microsoftAuth: MicrosoftAuth | null = null;
let onedrive: OneDriveProvider | null = null;
let s3: S3Provider | null = null;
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

/** Test-only: the GoogleAuth the Drive provider and preloadGoogleSignIn use (null: made afresh). */
export function setGoogleAuth(auth: GoogleAuth | null): void {
  googleAuth = auth;
  drive = null;
}

/**
 * Loads Google's sign-in script ahead of a click that will need it, so the click can open the
 * sign-in window at once. Call it only once the writer points at or chooses Google Drive (or opens
 * a book kept there): until then nothing is requested from Google.
 */
export function preloadGoogleSignIn(): void {
  if (!googleClientId()) return;
  void getGoogleAuth().preload();
}

export function getMicrosoftAuth(): MicrosoftAuth {
  microsoftAuth ??= new MicrosoftAuth(microsoftClientId(), microsoftRedirectUri());
  return microsoftAuth;
}

/**
 * Gets the sign-in for `id` ready ahead of a click that will need it, so the click can open the
 * sign-in window at once: Google's script is loaded; for Microsoft the PKCE values are made (no
 * request leaves the browser). Call it only once the writer points at or chooses that storage
 * (or opens a book kept there).
 */
export function preloadSignIn(id: ProviderId): void {
  if (id === 'gdrive') preloadGoogleSignIn();
  else if (id === 'onedrive' && microsoftClientId()) void getMicrosoftAuth().preload();
  // S3: nothing to get ready, and no request before the writer acts.
}

/** A book's binding names a storage this version does not know (linked by a newer version). */
export class UnknownStorageError extends Error {
  constructor(readonly id: string) {
    super(`Unknown storage: ${id}`);
    this.name = 'UnknownStorageError';
  }
}

/** Every storage this version knows. A Record, so a new ProviderId does not compile until it is here (review M4b-1). */
const KNOWN: Record<ProviderId, true> = { gdrive: true, onedrive: true, local: true, s3: true };
const PROVIDER_IDS: readonly string[] = Object.keys(KNOWN);

/** Whether this version knows the storage a binding names. */
export function isKnownProvider(id: string): id is ProviderId {
  return PROVIDER_IDS.includes(id);
}

/** Ends the S3 provider's following of the keys, when setProviders drops it (review M4b-2). */
let stopS3Follow: (() => void) | null = null;

/** One S3 provider for the device's one connection (G7), its keys read from this device's record. */
function makeS3(): S3Provider {
  const provider = new S3Provider({ connection: getS3Connection, keys: getStorageKeys });
  // Locked, unlocked, removed or replaced, here or in another tab: isConnected() follows.
  stopS3Follow = subscribeStorageKeys(() => void provider.refresh().catch(() => undefined));
  return provider;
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
        onDuplicate: keepDuplicate,
        onDiagnostic: (code) => console.info('Google Drive:', code),
      });
      return drive;
    case 'local':
      return folder(projectId).provider;
    case 'onedrive':
      onedrive ??= new OneDriveProvider(getMicrosoftAuth());
      return onedrive;
    case 's3':
      s3 ??= makeS3();
      return s3;
    default: {
      // A new ProviderId without a case here does not compile (review M4b-1).
      const unknown: never = id;
      throw new UnknownStorageError(String(unknown));
    }
  }
}

/** Test-only: replace providers (null puts the real ones back, made afresh). */
export function setProviders(map: Partial<Record<ProviderId, StorageProvider>> | null): void {
  overrides = map;
  googleAuth = null;
  drive = null;
  microsoftAuth = null;
  onedrive = null;
  stopS3Follow?.();
  stopS3Follow = null;
  s3 = null;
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

/**
 * After a checked move (the book is now linked to the folder picked with chooseAnotherFolder(null)),
 * stores that folder with the book and makes the book's provider afresh, so it uses it.
 */
export async function adoptFolder(projectId: string): Promise<void> {
  await rememberFolder(projectId, null);
  forgetFolder(projectId);
}

/** Drops the book's folder provider, with the folder it had in memory (stop syncing, a move). */
export function forgetFolder(projectId: string): void {
  folders.delete(folderKey(projectId));
}

/**
 * Opens the folder picker even though a folder was chosen before (it was refused, or moved).
 * For a linked book use `null` (the unbound picker), then check and adopt the folder.
 */
export function chooseAnotherFolder(projectId: string | null): Promise<void> {
  const provider = getProvider('local', projectId);
  if (provider instanceof LocalProvider) folder(projectId).handles.forgetOnce();
  return provider.connect();
}

// ---- Words ----

export const REMOTE_FORMAT_TEXT = 'This book was saved by a newer version of Inkcomplete. Update the app on this device.';
export const REMOTE_CORRUPT_TEXT = 'The book’s file in storage could not be read. Your copy on this device is safe.';
/**
 * What a cloud storage's refusal is called in its sentence: the storage's own short code (letters,
 * digits, `_` and `-`, at most 40), or the HTTP status. Never the response's free text.
 */
function refusalName(status: number, code: string): string {
  return /^[A-Za-z0-9_-]{1,40}$/.test(code) ? code : String(status);
}
/** OneDrive's 403 (not the full-drive case): most often a work or school account, or a OneDrive never opened. */
export const onedriveForbiddenText = (status: number, code: string) =>
  `OneDrive refused the request (${refusalName(status, code)}). Your copy on this device is safe. A work or school account may not allow apps to keep files in OneDrive; try a personal Microsoft account, or ask your administrator. If it is a personal account, open onedrive.com once and check your files load.`;
const onedriveRefusedText = (status: number, code: string) =>
  `OneDrive refused the request (${refusalName(status, code)}). Your copy on this device is safe. If it keeps happening, open onedrive.com once and check your files load, then choose OneDrive again.`;
const gdriveForbiddenText = (status: number, reason: string) =>
  `Google Drive refused the request (${refusalName(status, reason)}). Your copy on this device is safe. A Google Workspace account may not allow apps to keep files in Drive; try a personal Google account, or ask your administrator.`;
const gdriveRefusedText = (status: number, reason: string) =>
  `Google Drive refused the request (${refusalName(status, reason)}). Your copy on this device is safe. If it keeps happening, stop syncing and choose Google Drive again.`;
export const REMOTE_GONE_TEXT = 'The book’s folder is no longer in storage. Your copy on this device is safe.';
export const UNKNOWN_STORAGE_TEXT = 'This book is kept in a storage this version of Inkcomplete does not know. Reload the page to update.';

/** S3 has no sign-in: what to say when its keys are locked on this device, or not saved here. */
export const S3_AUTH_TEXT = {
  /** The top bar's status. */
  label: { locked: 'Unlock to keep saving', none: 'Enter your storage keys to keep saving' },
  /** The line on the storage card. */
  again: { locked: 'Unlock your storage keys to keep saving there.', none: 'Enter your storage keys again to keep saving there.' },
} as const;

/**
 * The top bar's warning when a book's storage has no sign-in in this tab (it ended, the page was
 * reloaded, or this tab never signed in); null for a
 * storage with no sign-in (a folder, S3). It names the storage and says the work is safe; the
 * button beside it says what to do.
 */
export function signedOutText(provider: ProviderId): string | null {
  if (provider !== 'gdrive' && provider !== 'onedrive') return null;
  return `Not signed in to ${storageName(provider)}. Your work is saved on this device.`;
}

/** Said under a refusal from Microsoft, with the "Sign in to OneDrive again" button. */
export const ONEDRIVE_SIGN_IN_AGAIN_TEXT =
  'Sign in to OneDrive again, or reload the page and try once more. If it works in a private window but not here, this tab is running an older copy of Inkcomplete: reload it.';

/**
 * Whether a failed OneDrive connection is a refusal from Microsoft that signing in again (or a
 * reload) may fix: Graph's 400, 401 or 403, or a sign-in error. Not a blocked or closed window,
 * not being offline, not a full OneDrive.
 */
export function offersSignInAgain(error: unknown, provider: ProviderId): boolean {
  if (provider !== 'onedrive') return false;
  if (error instanceof MicrosoftAuthRequiredError) return !['popup_blocked', 'popup_closed', 'not_configured'].includes(error.reason);
  if (error instanceof GraphError) return [400, 401, 403].includes(error.status) && error.code !== 'quotaLimitReached';
  return error instanceof AuthRequiredError;
}

/**
 * "Sign in to OneDrive again": forgets the Microsoft sign-in this tab holds (its access token, and
 * its refresh token in memory and in the tab's sessionStorage) and the OneDrive app folder's id.
 * Google Drive and S3 are not touched.
 * Call it inside the click, just before connect(), which then shows the account chooser.
 */
export function forgetOneDriveSignIn(): void {
  const provider = getProvider('onedrive');
  if (provider instanceof OneDriveProvider) provider.forgetSignIn();
}

/** A plain sentence for a failed storage action. Shows at most a refusal's short code, never its free text. */
export function explainError(error: unknown, provider: ProviderId): string {
  if (error instanceof MicrosoftAuthRequiredError) {
    if (error.reason === 'popup_blocked') {
      return 'Your browser blocked the Microsoft sign-in window. Allow pop-ups for this site and try again.';
    }
    if (error.reason === 'popup_closed') return 'The sign-in window was closed.';
    if (error.reason === 'access_denied') return 'OneDrive access was not allowed. Try again and choose Accept.';
    return 'Microsoft sign-in did not finish. Try again.';
  }
  if (error instanceof GoogleAuthRequiredError) {
    if (error.reason === 'popup_failed_to_open') {
      return 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.';
    }
    if (error.reason === 'popup_closed') return 'The sign-in window was closed.';
    return 'Google sign-in did not finish. Try again.';
  }
  if (error instanceof UnknownStorageError) return UNKNOWN_STORAGE_TEXT;
  if (error instanceof S3Error) {
    // While in use (not at Connect): refused keys are to be entered again, and the copy here is safe.
    return error.message === S3_TEXT.keysRefused ? `${S3_TEXT.keysRefused} Enter them again. Your copy on this device is safe.` : error.message;
  }
  if (error instanceof AuthRequiredError) {
    if (provider === 'local') return 'Inkcomplete was not allowed to use that folder.';
    if (provider === 's3') return S3_AUTH_TEXT.again.locked;
    return provider === 'onedrive'
      ? 'Microsoft sign-in did not finish. Try again.'
      : 'Google sign-in did not finish. Try again.';
  }
  if (error instanceof OfflineError) return 'You seem to be offline. Try again when you are back online.';
  if (error instanceof FileMissingError) return 'That folder has no book in it yet.';
  if (error instanceof RemoteGoneError) return REMOTE_GONE_TEXT;
  if (error instanceof UnsupportedVersionError) return REMOTE_FORMAT_TEXT;
  if (error instanceof InvalidProjectError) return REMOTE_CORRUPT_TEXT;
  if (error instanceof DifferentBookError) return 'That folder holds a different book.';
  // A refusal is not a wait: say which one it was (the storage's short code) and what may help.
  if (error instanceof GraphError) {
    if (error.status === 507 || error.code === 'quotaLimitReached') return 'Your OneDrive is full.';
    return error.status === 403 ? onedriveForbiddenText(error.status, error.code) : onedriveRefusedText(error.status, error.code);
  }
  if (error instanceof DriveError) {
    if (error.status === 403 && error.reason === 'storageQuotaExceeded') return 'Your Google Drive is full.';
    return error.status === 403 ? gdriveForbiddenText(error.status, error.reason) : gdriveRefusedText(error.status, error.reason);
  }
  return 'Something went wrong. Try again.';
}
