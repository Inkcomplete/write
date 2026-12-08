// Where a book is kept: link it to a storage, stop syncing it, or open a book from a storage.
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react';
import BrandMark from './BrandMark';
import ConfirmDialog from './ConfirmDialog';
import { flushPendingSave } from './autosave';
import { keepSyncStopped, withSyncPaused } from './bookSync';
import { syncLabel } from './SyncStatus';
import { pictureTroubleLine } from './pictureSource';
import { bookHref, conflictsHref, navigate } from './router';
import { askToKeepStorage, getStore } from './store';
import { parseManifest, InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import {
  ONEDRIVE_SIGN_IN_AGAIN_TEXT,
  OWNERSHIP_STATEMENT,
  REMOTE_CORRUPT_TEXT,
  REMOTE_FORMAT_TEXT,
  REMOTE_GONE_TEXT,
  S3_AUTH_TEXT,
  STORAGE_OPTIONS,
  UNKNOWN_STORAGE_TEXT,
  DifferentBookError,
  PickCancelledError,
  adoptFolder,
  chooseAnotherFolder,
  forgetFolder,
  preloadSignIn,
  dismissDuplicate,
  explainError,
  forgetOneDriveSignIn,
  getProvider,
  offersSignInAgain,
  rememberFolder,
  unavailableReason,
  useStorageNotices,
  type SignInNote as SignInNoteText,
  type StorageOption,
} from '../storage/providers';
import { AuthRequiredError, FileMissingError, type ProjectRef, type StorageProvider } from '../storage/types';
import type { ProviderId } from '../store/projectStore';
import type { S3BookRef } from '../storage/s3/s3Provider';
import { AlreadyHereError, linkProject, openRemoteProject, type SyncResult } from '../sync/syncEngine';
import { signIn, syncNow, useSyncStatus, type SyncProblem } from '../sync/syncScheduler';
import { useStorageKeys, type StorageKeysView } from '../vault/storageKeys';
import { S3_FORM_TEXT, S3_GUIDE_URL, storageKeysLine, useS3Access } from './S3Form';
import ExternalLink from './ExternalLink';
import { isSharePath, isStatsPath } from '../project/paths';

/** What the screen says about each option, besides its name and note. */
const WORDS: Record<
  ProviderId,
  { use: string; browse: string; place: string; listName: string; where: (ref: ProjectRef) => string }
> = {
  gdrive: {
    use: 'Use Google Drive',
    browse: 'Look in Google Drive',
    place: 'Google Drive',
    listName: 'Books in Google Drive',
    where: (ref) => `In your Google Drive: Inkcomplete / ${ref.title}.`,
  },
  local: {
    use: 'Use a folder',
    browse: 'Choose a folder',
    place: 'a folder on this computer',
    listName: 'Books in the folder',
    where: (ref) => `In the folder you chose: ${ref.title}.`,
  },
  onedrive: {
    use: 'Use OneDrive',
    browse: 'Look in OneDrive',
    place: 'OneDrive',
    listName: 'Books in OneDrive',
    // OneDrive names the app's folder itself, after the app's registration (the owner's reads
    // `Inkcomplete app`): the sentence says where it is without claiming a name for it.
    where: (ref) => `In your OneDrive: Apps / Inkcomplete’s own folder / ${ref.title}.`,
  },
  s3: {
    use: 'Use S3 storage',
    browse: 'Look in S3 storage',
    place: 'S3 storage',
    listName: 'Books in S3 storage',
    where: (ref) => {
      const { bucket, prefix } = ref as S3BookRef;
      return `In your bucket ${bucket}: ${prefix} / ${ref.id}.`;
    },
  },
};

/** The words for a binding's storage; a generic place for one this version does not know (F12). */
const UNKNOWN_WORDS = { use: '', browse: '', place: 'storage', listName: '', where: () => UNKNOWN_STORAGE_TEXT };
const wordsOf = (id: ProviderId) => WORDS[id] ?? UNKNOWN_WORDS;

const SIGN_IN_AGAIN: Record<ProviderId, string> = {
  gdrive: 'Sign in to Google again to keep saving there.',
  onedrive: 'Sign in to Microsoft again to keep saving there.',
  local: 'Inkcomplete needs your permission to use the folder again.',
  // With no keys saved here, S3_AUTH_TEXT.again.none (the S3 card, step 6 Task 5a).
  s3: S3_AUTH_TEXT.again.locked,
};

const PROBLEM_TEXT: Record<SyncProblem, string> = {
  'remote-format': REMOTE_FORMAT_TEXT,
  'remote-corrupt': REMOTE_CORRUPT_TEXT,
  'remote-gone': REMOTE_GONE_TEXT,
  failed: 'The last save to storage did not finish. Your copy on this device is safe; Inkcomplete will try again.',
};

interface Failure {
  provider: ProviderId;
  text: string;
  /** The folder was refused: offer another one. */
  folderRefused: boolean;
  /** Microsoft refused: offer to sign in to OneDrive again. */
  signInAgain?: boolean;
}

function failureOf(error: unknown, provider: ProviderId, prefix = ''): Failure {
  console.error(error);
  return {
    provider,
    text: `${prefix}${explainError(error, provider)}`,
    folderRefused: provider === 'local' && error instanceof AuthRequiredError,
    signInAgain: offersSignInAgain(error, provider),
  };
}

interface Outcome {
  text: string;
  /** Show the link to the conflict screen. */
  attention: boolean;
}

/** Undoing a failed link failed too: the book may be half-linked, so its sync stays stopped. */
class UndoFailedError extends Error {
  constructor() {
    super('The book was not linked, and the link could not be undone. Reload the page before you go on.');
    this.name = 'UndoFailedError';
  }
}

/** What the first pass of a link achieved, in the writer's words. Never claims a save that did not happen. */
async function outcomeOf(projectId: string, result: SyncResult, place: string): Promise<Outcome> {
  if (result.outcome === 'offline') return { text: `Linked. It will be saved to ${place} when you are back online.`, attention: false };
  if (result.outcome === 'auth') return { text: `Linked. Sign in to save it to ${place}.`, attention: false };
  const store = getStore();
  // The link pushes the text only: the book's pictures (the cover too) go up in the passes after,
  // and the book is not saved while one still waits. Read first, before those passes get far.
  let pictures = false;
  try {
    const p = await store.pictureSyncSnapshot(projectId);
    pictures = p.files.some((f) => f.dirty) || p.tombstones.length > 0;
  } catch (e) {
    console.error(e); // the picture database is out of reach: the text's outcome is told without it
  }
  const open = (await store.listConflicts(projectId)).length;
  if (result.outcome === 'gone' || result.problem || result.conflicts > 0 || result.clashes.length > 0 || open > 0) {
    return { text: 'Linked. Some things need your attention.', attention: true };
  }
  const snap = await store.syncSnapshot(projectId);
  // A word record or a share record still to go up is not the book's text: it does not make the book
  // "not saved yet" (the top bar leaves both out the same way).
  const record = (path: string): boolean => isStatsPath(path) || isSharePath(path);
  const waiting = pictures || snap.files.some((f) => f.dirty && !record(f.path)) || snap.tombstones.some((t) => !record(t.path));
  return waiting
    ? { text: `Linked. It will be saved to ${place} in a moment.`, attention: false }
    : { text: `This book is now saved to ${place}.`, attention: false };
}

/**
 * Before moving a book to a newly picked folder: refuse when a folder there under this book's
 * folder name holds another book. (A folder holding this book, older or newer, is fine: linking
 * turns differing text into conflicts.)
 */
async function refuseDifferentBook(provider: StorageProvider, bookId: string, folderName: string): Promise<void> {
  for (const ref of await provider.listProjects()) {
    if (ref.id !== folderName) continue;
    let id: string;
    try {
      id = parseManifest((await provider.read(ref, 'project.json')).text).id;
    } catch (e) {
      if (e instanceof FileMissingError || e instanceof InvalidProjectError || e instanceof UnsupportedVersionError) continue;
      throw e;
    }
    if (id !== bookId) throw new DifferentBookError();
  }
}

function useFocusOnArrival() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return heading;
}

function Ownership() {
  return <p className="storage-lead">{OWNERSHIP_STATEMENT}</p>;
}

function OptionHead({ option, inUse }: { option: { id: string; name: string }; inUse: boolean }) {
  return (
    <div className="storage-card-head">
      <h2 id={`storage-${option.id}`} tabIndex={-1}>
        {option.name}
      </h2>
      {inUse && <span className="storage-badge">In use</span>}
    </div>
  );
}

/** Said on the S3 card while a book waits offline but the browser is online (ruling F25). */
export const S3_NOT_ANSWERING_TEXT = 'If you are online, the storage is not answering this browser. Check the bucket’s CORS settings.';

/** The S3 card's own lines: the saved keys' bucket and state, and the setup guide. */
function S3CardLines({ keys }: { keys: StorageKeysView }) {
  const line = storageKeysLine(keys);
  return (
    <>
      {line && <p className="storage-keys-line">{line}</p>}
      <p className="storage-more">
        <ExternalLink href={S3_GUIDE_URL}>{S3_FORM_TEXT.guide}</ExternalLink>
      </p>
    </>
  );
}

/** What the S3 card's button does first: unlock, or connect, or nothing (already unlocked). */
const s3Want = (keys: StorageKeysView) => (keys.state === 'none' ? 'form' : keys.state === 'locked' ? 'unlock' : undefined);

/**
 * The box on a sign-in storage's card that says its sign-in ends, whose rule that is, and that
 * nothing is lost: one short line, with the whole explanation behind "Read more". Closed each
 * time the screen opens; each card's box opens on its own.
 */
function SignInNote({ note }: { note: SignInNoteText | undefined }) {
  const [open, setOpen] = useState(false);
  const fullId = useId();
  if (!note) return null;
  return (
    <div className="storage-info" role="note">
      <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="10" cy="10" r="7.6" />
        <path d="M10 9.2v4.6" />
        <path d="M10 6.2v.1" />
      </svg>
      <div className="storage-info-text">
        <p>
          {note.short}{' '}
          <button type="button" className="storage-info-more" aria-expanded={open} aria-controls={fullId} onClick={() => setOpen((o) => !o)}>
            {open ? 'Show less' : 'Read more'}
          </button>
        </p>
        <p id={fullId} hidden={!open}>
          {note.full}
        </p>
      </div>
    </div>
  );
}

/** Said on the Google Drive or OneDrive card after "Sign out in this tab". */
export const SIGNED_OUT_HERE_TEXT = 'Signed out in this tab. Your work is saved on this device.';

/** The storages whose card offers "Sign out in this tab": those the writer signs in to. */
const signsIn = (id: ProviderId): id is 'gdrive' | 'onedrive' => id === 'gdrive' || id === 'onedrive';

/**
 * "Sign out in this tab" for the screen's cards: whether this tab holds a sign-in for a storage
 * (followed as it starts and ends, so the button comes and goes without a reload), what to say
 * after signing out, and the signing out itself. Nothing is revoked and no request is made.
 */
function useSignOutHere(onSignedOut?: (id: ProviderId) => void) {
  const [, recheck] = useReducer((n: number) => n + 1, 0);
  const [said, setSaid] = useState<Partial<Record<ProviderId, string>>>({});
  const gdrive = getProvider('gdrive');
  const onedrive = getProvider('onedrive');
  useEffect(() => {
    const stops = [gdrive.watchSignIn?.(recheck), onedrive.watchSignIn?.(recheck)];
    // A sign-in also ends with time (Google's hour) without any event: look again now and then.
    const timer = setInterval(recheck, 30_000);
    return () => {
      for (const stop of stops) stop?.();
      clearInterval(timer);
    };
  }, [gdrive, onedrive]);
  const signedIn = (id: ProviderId) => signsIn(id) && (getProvider(id).hasToken?.() ?? false);
  return {
    signedIn,
    /** What the card's live region says: nothing again once signed in again. */
    said: (id: ProviderId) => (signedIn(id) ? '' : (said[id] ?? '')),
    /** The button goes: keyboard focus moves to the card's heading. */
    signOut(id: ProviderId, button: HTMLElement) {
      const heading = button.closest('section')?.querySelector<HTMLElement>('h2');
      getProvider(id).signOutHere?.();
      setSaid((now) => ({ ...now, [id]: SIGNED_OUT_HERE_TEXT }));
      heading?.focus();
      recheck();
      onSignedOut?.(id);
    },
  };
}

function SignOutButton({ id, here }: { id: ProviderId; here: ReturnType<typeof useSignOutHere> }) {
  if (!here.signedIn(id)) return null;
  return (
    <button type="button" onClick={(e) => here.signOut(id, e.currentTarget)}>
      Sign out in this tab
    </button>
  );
}

/** The card's polite live region for "Sign out in this tab", there before anything is said in it. */
function SignedOutSaid({ id, here }: { id: ProviderId; here: ReturnType<typeof useSignOutHere> }) {
  if (!signsIn(id)) return null;
  return (
    <p className="storage-said" role="status">
      {here.said(id)}
    </p>
  );
}

function FailureNote({
  failure,
  onChooseAnother,
  onSignInAgain,
}: {
  failure: Failure;
  onChooseAnother(): void;
  /** Runs inside the click: the sign-in window needs it. */
  onSignInAgain(): void;
}) {
  return (
    <div className="storage-failure">
      <p role="alert">{failure.text}</p>
      {failure.folderRefused && (
        <button type="button" onClick={onChooseAnother}>
          Choose another folder
        </button>
      )}
      {failure.signInAgain && (
        <>
          <p className="storage-note">{ONEDRIVE_SIGN_IN_AGAIN_TEXT}</p>
          <button
            type="button"
            onClick={onSignInAgain}
            onPointerEnter={() => preloadSignIn('onedrive')}
            onFocus={() => preloadSignIn('onedrive')}
          >
            Sign in to OneDrive again
          </button>
        </>
      )}
    </div>
  );
}

/**
 * "Sign in to OneDrive again": forgets this tab's Microsoft sign-in, then runs `retry` (which
 * connects, inside the click, so the sign-in window opens with the account chooser).
 */
function signInToOneDriveAgain(retry: () => void): void {
  forgetOneDriveSignIn();
  retry();
}

/** The book's storage screen, `#/p/<id>/storage`. */
export function BookStorage({ projectId, title }: { projectId: string; title: string }) {
  const [binding, setBinding] = useState<{ provider: ProviderId; ref: ProjectRef } | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Outcome | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmMove, setConfirmMove] = useState<StorageOption | null>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const [openConflicts, setOpenConflicts] = useState(0);
  const stopButton = useRef<HTMLButtonElement>(null);
  const heading = useFocusOnArrival();
  const sync = useSyncStatus();
  const duplicates = useStorageNotices((s) => s.duplicates);
  const keys = useStorageKeys();
  const s3 = useS3Access(heading);
  /** `Connected to <bucket>.` after the S3 form, said before the link's own words. */
  const [connected, setConnected] = useState<string | null>(null);
  // A pass now finds no sign-in and asks for none: the top bar says the work waits on this device.
  const here = useSignOutHere((id) => {
    if (binding?.provider === id) syncNow();
  });

  const reload = useCallback(async () => {
    const b = await getStore().getBinding(projectId);
    setBinding(b ? { provider: b.provider, ref: b.ref as ProjectRef } : null);
  }, [projectId]);

  useEffect(() => {
    void reload().catch((e: unknown) => console.error(e));
  }, [reload]);

  /**
   * Links the book with `provider` (already connected), inside withSyncPaused. `move`: the book is
   * linked to a folder and is moving to the one just picked; it is unlinked first, after checking the
   * new folder does not hold another book under this book's folder name. Any failure unbinds the
   * book: it is never left half-linked. Resolves to the first pass's result, or null when the book
   * was already linked (the screen was out of date) or is no longer linked to a folder (move).
   */
  const bind = (provider: StorageProvider, move: boolean, stage: { unlinked: boolean }) =>
    withSyncPaused(projectId, async (): Promise<SyncResult | null> => {
      await flushPendingSave();
      const store = getStore();
      const current = await store.getBinding(projectId);
      if (move) {
        if (current?.provider !== 'local') return null;
        const { id } = await store.loadManifest(projectId);
        await refuseDifferentBook(provider, id, (current.ref as ProjectRef).id);
        await store.clearBinding(projectId);
        stage.unlinked = true;
        await store.resetSyncState(projectId);
      } else if (current) {
        return null;
      }
      try {
        const { result } = await linkProject(store, provider, projectId);
        if (provider.id === 'local') {
          if (move) await adoptFolder(projectId);
          else await rememberFolder(projectId, projectId);
        }
        return result;
      } catch (e) {
        try {
          // Unbind, and make the book's files new to any storage.
          if (await store.getBinding(projectId)) {
            await store.clearBinding(projectId);
            await store.resetSyncState(projectId);
          }
        } catch (undoError) {
          console.error(undoError);
          keepSyncStopped(projectId);
          throw new UndoFailedError();
        }
        throw e;
      }
    });

  /** Connects (inside the click), then links; `how` is a new link, a retry with another folder, or a move. */
  const link = (option: StorageOption, how: 'connect' | 'another' | 'move' = 'connect') => {
    const id = option.id;
    const provider = how === 'move' ? getProvider('local') : getProvider(id, projectId);
    // Connect inside the click: the sign-in window and the folder picker need it.
    const connecting =
      how === 'connect' ? provider.connect() : chooseAnotherFolder(how === 'move' ? null : projectId);
    setBusy(`Saving the book to ${WORDS[id].place}…`);
    setFailure(null);
    setDone(null);
    setConnected(null);
    const stage = { unlinked: false };
    void (async () => {
      try {
        try {
          await connecting;
        } catch (e) {
          if (!(e instanceof PickCancelledError)) setFailure(failureOf(e, id));
          return;
        }
        askToKeepStorage();
        const result = await bind(provider, how === 'move', stage);
        if (result) setDone(await outcomeOf(projectId, result, WORDS[id].place));
      } catch (e) {
        const prefix =
          e instanceof DifferentBookError
            ? ''
            : how !== 'move'
              ? 'The book was not linked. '
              : stage.unlinked
                ? 'The book is no longer linked to its old folder; your text on this device is safe. '
                : 'The book was not moved. ';
        setFailure(e instanceof UndoFailedError ? { provider: id, text: e.message, folderRefused: false } : failureOf(e, id, prefix));
      } finally {
        setBusy(null);
        await reload().catch((e: unknown) => console.error(e));
      }
    })();
  };

  /**
   * "Choose another folder" for a linked book. A move starts the book afresh in the new folder, so
   * open conflicts are dropped from view: with any, ask first, as "Stop syncing" does. (Reading the
   * count takes a moment; the folder picker still opens within the click's activation.)
   */
  const askToMove = async (option: StorageOption) => {
    const open = (await getStore().listConflicts(projectId).catch(() => [])).length;
    if (open === 0) {
      link(option, 'move');
      return;
    }
    setOpenConflicts(open);
    setConfirmMove(option);
  };

  const askToStop = async () => {
    setOpenConflicts((await getStore().listConflicts(projectId).catch(() => [])).length);
    setConfirmStop(true);
  };

  const stopSyncing = async () => {
    setConfirmStop(false);
    if (!binding) return;
    const place = wordsOf(binding.provider).place;
    setFailure(null);
    setDone(null);
    setConnected(null);
    try {
      await withSyncPaused(projectId, async () => {
        await flushPendingSave();
        const store = getStore();
        // Unbind first: a book left bound with every file marked new would clash with its own copy.
        await store.clearBinding(projectId);
        await store.resetSyncState(projectId);
        forgetFolder(projectId);
      });
      setDone({ text: `This book is kept on this device only now. Its copy in ${place} was left as it was.`, attention: false });
    } catch (e) {
      console.error(e);
      setFailure({ provider: binding.provider, text: 'Could not stop syncing. Try again.', folderRefused: false });
    }
    await reload().catch((e: unknown) => console.error(e));
    heading.current?.focus();
  };

  const signInAgain = async () => {
    if (!binding) return;
    const provider = binding.provider;
    setFailure(null);
    const error = await signIn();
    if (error && !(error instanceof PickCancelledError)) setFailure(failureOf(error, provider));
  };

  const duplicate = binding ? duplicates[binding.ref.id] : undefined;
  const linked = binding ?? null;
  const conflictsWarning = (place: string) =>
    openConflicts > 0
      ? ` ${openConflicts} ${openConflicts === 1 ? 'scene still needs' : 'scenes still need'} your attention. The other version stays in ${place}, but the side-by-side view will be gone.`
      : '';
  const moveText = `Choose another folder for “${title}”? The book stays on this device and is saved to the folder you choose.${conflictsWarning('the old folder')}`;
  const confirmText = linked
    ? `Stop syncing “${title}”? The book stays on this device, and its files in ${wordsOf(linked.provider).place} are left where they are. New changes are saved on this device only.` +
      conflictsWarning(wordsOf(linked.provider).place)
    : '';

  return (
    <main className="storage" aria-labelledby="storage-title">
      <a href={bookHref(projectId)} className="back-to-book">
        Back to the book
      </a>
      <h1 id="storage-title" ref={heading} tabIndex={-1}>
        Where this book is kept
      </h1>
      <Ownership />
      {duplicate && binding && (
        <div className="storage-notice">
          <p>{duplicate}</p>
          <button type="button" onClick={() => dismissDuplicate(binding.ref.id)}>
            OK
          </button>
        </div>
      )}
      {linked && sync.state === 'attention' && sync.problem && (
        <p className="storage-problem" role="alert">
          {(sync.problem === 'failed' && sync.detail) || PROBLEM_TEXT[sync.problem]}
        </p>
      )}
      {linked && sync.state === 'attention' && (
        <p className="storage-more">
          <a href={conflictsHref(projectId)}>See changes that need your choice</a>
        </p>
      )}
      <p className="storage-status" role="status" data-testid="storage-status">
        {[connected, busy ?? done?.text].filter(Boolean).join(' ')}
      </p>
      {!busy && done?.attention && (
        <p className="storage-more">
          <a href={conflictsHref(projectId)}>See changes that need your choice</a>
        </p>
      )}
      {binding !== undefined && (
        <ul className="storage-options">
          {STORAGE_OPTIONS.map((option) => {
            const words = WORDS[option.id];
            const inUse = linked?.provider === option.id;
            const reason = unavailableReason(option.id);
            const reasonId = `storage-${option.id}-reason`;
            return (
              <li key={option.id}>
                <section className={`storage-card${inUse ? ' in-use' : ''}`} aria-labelledby={`storage-${option.id}`}>
                  <OptionHead option={option} inUse={inUse} />
                  <p className="storage-note">{option.note}</p>
                  <SignInNote note={option.signInNote} />
                  {option.id === 's3' && <S3CardLines keys={keys} />}
                  {inUse && linked ? (
                    <>
                      <p className="storage-live">{syncLabel(sync, keys.state)}</p>
                      <p>{words.where(linked.ref)}</p>
                      {pictureTroubleLine(sync.pictureProblems) && <p className="storage-warn">{pictureTroubleLine(sync.pictureProblems)}</p>}
                      {sync.state === 'auth' && (
                        <p className="storage-warn">
                          {option.id === 's3' && keys.state === 'none' ? S3_AUTH_TEXT.again.none : SIGN_IN_AGAIN[option.id]}
                        </p>
                      )}
                      {option.id === 's3' && sync.state === 'offline' && navigator.onLine && (
                        <p className="storage-warn">{S3_NOT_ANSWERING_TEXT}</p>
                      )}
                      <div className="storage-actions">
                        {sync.state === 'auth' && option.id === 's3' ? (
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={(e) =>
                              void s3.ensure(
                                (note) => {
                                  setConnected(note);
                                  void signInAgain();
                                },
                                e.currentTarget,
                                s3Want(keys),
                              )
                            }
                          >
                            {keys.state === 'none' ? 'Enter the keys' : 'Unlock'}
                          </button>
                        ) : sync.state === 'auth' ? (
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => void signInAgain()}
                            onPointerEnter={() => preloadSignIn(option.id)}
                            onFocus={() => preloadSignIn(option.id)}
                          >
                            {option.id === 'local' ? 'Allow access' : 'Sign in'}
                          </button>
                        ) : (
                          <button type="button" onClick={syncNow}>
                            Sync now
                          </button>
                        )}
                        {option.id === 'local' && sync.state === 'auth' && (
                          <button ref={moveButton} type="button" onClick={() => void askToMove(option)}>
                            Choose another folder
                          </button>
                        )}
                        <button ref={stopButton} type="button" onClick={() => void askToStop()}>
                          Stop syncing
                        </button>
                        <SignOutButton id={option.id} here={here} />
                      </div>
                    </>
                  ) : (
                    <>
                      {reason && (
                        <p className="storage-unavailable" id={reasonId}>
                          {reason}
                        </p>
                      )}
                      {!reason && linked && <p className="storage-note">To keep the book here instead, stop syncing first.</p>}
                      <div className="storage-actions">
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={reason !== null || linked !== null || busy !== null}
                          aria-describedby={reason ? reasonId : undefined}
                          onClick={(e) =>
                            option.id === 's3'
                              ? void s3.ensure((note) => {
                                  link(option);
                                  setConnected(note);
                                }, e.currentTarget)
                              : link(option)
                          }
                          onPointerEnter={() => preloadSignIn(option.id)}
                          onFocus={() => preloadSignIn(option.id)}
                        >
                          {words.use}
                        </button>
                        <SignOutButton id={option.id} here={here} />
                      </div>
                    </>
                  )}
                  <SignedOutSaid id={option.id} here={here} />
                  {failure?.provider === option.id && (
                    <FailureNote
                      failure={failure}
                      onChooseAnother={() => (linked ? void askToMove(option) : link(option, 'another'))}
                      onSignInAgain={() => signInToOneDriveAgain(() => (linked ? void signInAgain() : link(option)))}
                    />
                  )}
                </section>
              </li>
            );
          })}
          <li>
            <section className={`storage-card${linked ? '' : ' in-use'}`} aria-labelledby="storage-device">
              <OptionHead option={{ id: 'device', name: 'This device only' }} inUse={!linked} />
              <p className="storage-note">
                The book is kept in this browser on this device. Export a zip now and then as a backup.
              </p>
              {linked && <p>A copy is always kept on this device as well, so you can write offline.</p>}
            </section>
          </li>
        </ul>
      )}
      <p className="storage-more">
        <ExternalLink href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy</ExternalLink>
        <ExternalLink href={`${import.meta.env.BASE_URL}manual/`}>Manual</ExternalLink>
      </p>
      {s3.dialog}
      {confirmMove && linked && (
        <ConfirmDialog
          title="Choose another folder"
          text={moveText}
          confirmLabel="Choose another folder"
          onConfirm={() => {
            const option = confirmMove;
            setConfirmMove(null);
            link(option, 'move');
          }}
          onCancel={() => {
            setConfirmMove(null);
            moveButton.current?.focus();
          }}
        />
      )}
      {confirmStop && linked && (
        <ConfirmDialog
          title="Stop syncing"
          text={confirmText}
          confirmLabel="Stop syncing"
          onConfirm={() => void stopSyncing()}
          onCancel={() => {
            setConfirmStop(false);
            stopButton.current?.focus();
          }}
        />
      )}
    </main>
  );
}

type RemoteBook =
  | { kind: 'new'; ref: ProjectRef; title: string }
  | { kind: 'here'; ref: ProjectRef; title: string; projectId: string; linkedHere: boolean }
  | { kind: 'note'; ref: ProjectRef; title: string; note: string };

/** Whether the local book is linked to this very remote folder. */
async function isLinkedTo(projectId: string, provider: StorageProvider, ref: ProjectRef): Promise<boolean> {
  const binding = await getStore().getBinding(projectId);
  return binding?.provider === provider.id && (binding.ref as ProjectRef).id === ref.id;
}

/** Reads each remote book's project.json to tell new books from ones already on this device. */
async function readBooks(provider: ReturnType<typeof getProvider>, local: Set<string>): Promise<RemoteBook[]> {
  const books: RemoteBook[] = [];
  for (const ref of await provider.listProjects()) {
    try {
      const manifest = parseManifest((await provider.read(ref, 'project.json')).text);
      books.push(
        local.has(manifest.id)
          ? { kind: 'here', ref, title: manifest.title, projectId: manifest.id, linkedHere: await isLinkedTo(manifest.id, provider, ref) }
          : { kind: 'new', ref, title: manifest.title },
      );
    } catch (e) {
      if (e instanceof FileMissingError || e instanceof InvalidProjectError || e instanceof UnsupportedVersionError) {
        books.push({ kind: 'note', ref, title: ref.title, note: explainError(e, provider.id) });
      } else {
        throw e;
      }
    }
  }
  return books.sort((a, b) => a.title.localeCompare(b.title));
}

/** The home screen's "Open a book from storage", `#/storage`. */
export function OpenFromStorage() {
  const heading = useFocusOnArrival();
  const [source, setSource] = useState<ProviderId | null>(null);
  const [books, setBooks] = useState<RemoteBook[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const keys = useStorageKeys();
  const s3 = useS3Access(heading);
  const [connected, setConnected] = useState<string | null>(null);
  const here = useSignOutHere();

  const browse = (option: StorageOption, another = false) => {
    const id = option.id;
    const provider = getProvider(id);
    // Connect inside the click: the sign-in window and the folder picker need it.
    const connecting = another ? chooseAnotherFolder(null) : provider.connect();
    setBusy(`Looking in ${WORDS[id].place}…`);
    setFailure(null);
    setConnected(null);
    setBooks(null);
    setSource(id);
    void (async () => {
      try {
        await connecting;
        const local = new Set((await getStore().listProjects()).map((p) => p.id));
        setBooks(await readBooks(provider, local));
        setTimeout(() => listHeading.current?.focus());
      } catch (e) {
        if (!(e instanceof PickCancelledError)) setFailure(failureOf(e, id));
      } finally {
        setBusy(null);
      }
    })();
  };

  const open = async (book: RemoteBook) => {
    if (!source) return;
    const provider = getProvider(source);
    setBusy(`Opening “${book.title}”…`);
    setFailure(null);
    const replace = (next: RemoteBook) => setBooks((list) => list?.map((b) => (b.ref.id === book.ref.id ? next : b)) ?? null);
    try {
      askToKeepStorage();
      const id = await openRemoteProject(getStore(), provider, book.ref);
      if (source === 'local') await rememberFolder(id, null);
      navigate(bookHref(id));
    } catch (e) {
      if (e instanceof AlreadyHereError) {
        const linkedHere = await isLinkedTo(e.projectId, provider, book.ref);
        replace({ kind: 'here', ref: book.ref, title: book.title, projectId: e.projectId, linkedHere });
      }
      else if (e instanceof FileMissingError) replace({ kind: 'note', ref: book.ref, title: book.title, note: explainError(e, source) });
      else setFailure(failureOf(e, source, `Could not open “${book.title}”. `));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="home storage-page" aria-labelledby="open-title">
      <a href="#/" className="topbar-home storage-back">
        <BrandMark />
        All books
      </a>
      <h1 id="open-title" ref={heading} tabIndex={-1}>
        Open a book from storage
      </h1>
      <Ownership />
      <ul className="storage-options">
        {STORAGE_OPTIONS.map((option) => {
          const reason = unavailableReason(option.id);
          const reasonId = `open-${option.id}-reason`;
          return (
            <li key={option.id}>
              <section className="storage-card" aria-labelledby={`storage-${option.id}`}>
                <OptionHead option={option} inUse={false} />
                <p className="storage-note">{option.note}</p>
                <SignInNote note={option.signInNote} />
                {option.id === 's3' && <S3CardLines keys={keys} />}
                {reason && (
                  <p className="storage-unavailable" id={reasonId}>
                    {reason}
                  </p>
                )}
                <div className="storage-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={reason !== null || busy !== null}
                    aria-describedby={reason ? reasonId : undefined}
                    onClick={(e) =>
                      option.id === 's3'
                        ? void s3.ensure((note) => {
                            browse(option);
                            setConnected(note);
                          }, e.currentTarget)
                        : browse(option)
                    }
                    onPointerEnter={() => preloadSignIn(option.id)}
                    onFocus={() => preloadSignIn(option.id)}
                  >
                    {WORDS[option.id].browse}
                  </button>
                  <SignOutButton id={option.id} here={here} />
                </div>
                <SignedOutSaid id={option.id} here={here} />
                {failure?.provider === option.id && (
                  <FailureNote
                    failure={failure}
                    onChooseAnother={() => browse(option, true)}
                    onSignInAgain={() => signInToOneDriveAgain(() => browse(option))}
                  />
                )}
              </section>
            </li>
          );
        })}
      </ul>
      <p className="storage-status" role="status" data-testid="storage-status">
        {[connected, busy].filter(Boolean).join(' ')}
      </p>
      {books && source && (
        <section className="remote-books" aria-labelledby="remote-books-title">
          <h2 id="remote-books-title" ref={listHeading} tabIndex={-1}>
            {WORDS[source].listName}
          </h2>
          {books.length === 0 ? (
            <p className="muted">There are no books there yet.</p>
          ) : (
            <ul aria-labelledby="remote-books-title">
              {books.map((book) => (
                <li key={book.ref.id}>
                  <span className="book-name">{book.title}</span>
                  {book.kind === 'new' && (
                    <button
                      type="button"
                      aria-label={`Open ${book.title}`}
                      disabled={busy !== null}
                      onClick={() => void open(book)}
                    >
                      Open
                    </button>
                  )}
                  {book.kind === 'here' && (
                    <span className="remote-here">
                      <a href={bookHref(book.projectId)}>Already here</a>
                      {!book.linkedHere && (
                        <span className="storage-note">It is on this device but not linked to this storage.</span>
                      )}
                    </span>
                  )}
                  {book.kind === 'note' && <span className="storage-note">{book.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="storage-more">
        <ExternalLink href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy</ExternalLink>
        <ExternalLink href={`${import.meta.env.BASE_URL}manual/`}>Manual</ExternalLink>
      </p>
      {s3.dialog}
    </main>
  );
}

export default OpenFromStorage;
