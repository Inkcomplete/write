// Where a book is kept: link it to a storage, stop syncing it, or open a book from a storage.
import { useCallback, useEffect, useRef, useState } from 'react';
import BrandMark from './BrandMark';
import ConfirmDialog from './ConfirmDialog';
import { flushPendingSave } from './autosave';
import { withSyncPaused } from './bookSync';
import { bookHref, conflictsHref, navigate } from './router';
import { askToKeepStorage, getStore } from './store';
import { parseManifest, InvalidProjectError, UnsupportedVersionError } from '../project/manifest';
import {
  OWNERSHIP_STATEMENT,
  REMOTE_CORRUPT_TEXT,
  REMOTE_FORMAT_TEXT,
  REMOTE_GONE_TEXT,
  STORAGE_OPTIONS,
  chooseAnotherFolder,
  dismissDuplicate,
  explainError,
  getProvider,
  rememberFolder,
  unavailableReason,
  useStorageNotices,
  type StorageOption,
} from '../storage/providers';
import { AuthRequiredError, FileMissingError, type ProjectRef } from '../storage/types';
import type { ProviderId } from '../store/projectStore';
import { AlreadyHereError, linkProject, openRemoteProject } from '../sync/syncEngine';
import { requestSync, signIn, useSyncStatus, type SyncProblem } from '../sync/syncScheduler';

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
    where: (ref) => `Saved in Google Drive, in Inkcomplete / ${ref.title}.`,
  },
  local: {
    use: 'Use a folder',
    browse: 'Choose a folder',
    place: 'a folder on this computer',
    listName: 'Books in the folder',
    where: (ref) => `Saved in the folder you chose, in ${ref.title}.`,
  },
  onedrive: {
    use: 'Use OneDrive',
    browse: 'Look in OneDrive',
    place: 'OneDrive',
    listName: 'Books in OneDrive',
    where: (ref) => `Saved in OneDrive, in Apps / Inkcomplete / ${ref.title}.`,
  },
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
}

function failureOf(error: unknown, provider: ProviderId, prefix = ''): Failure {
  console.error(error);
  return {
    provider,
    text: `${prefix}${explainError(error, provider)}`,
    folderRefused: provider === 'local' && error instanceof AuthRequiredError,
  };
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
      <h2 id={`storage-${option.id}`}>{option.name}</h2>
      {inUse && <span className="storage-badge">In use</span>}
    </div>
  );
}

function FailureNote({ failure, onChooseAnother }: { failure: Failure; onChooseAnother(): void }) {
  return (
    <div className="storage-failure">
      <p role="alert">{failure.text}</p>
      {failure.folderRefused && (
        <button type="button" onClick={onChooseAnother}>
          Choose another folder
        </button>
      )}
    </div>
  );
}

/** The book's storage screen, `#/p/<id>/storage`. */
export function BookStorage({ projectId, title }: { projectId: string; title: string }) {
  const [binding, setBinding] = useState<{ provider: ProviderId; ref: ProjectRef } | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const stopButton = useRef<HTMLButtonElement>(null);
  const heading = useFocusOnArrival();
  const sync = useSyncStatus();
  const duplicates = useStorageNotices((s) => s.duplicates);

  const reload = useCallback(async () => {
    const b = await getStore().getBinding(projectId);
    setBinding(b ? { provider: b.provider, ref: b.ref as ProjectRef } : null);
  }, [projectId]);

  useEffect(() => {
    void reload().catch((e: unknown) => console.error(e));
  }, [reload]);

  const link = (option: StorageOption, another = false) => {
    const id = option.id;
    const provider = getProvider(id, projectId);
    // Connect inside the click: Google's sign-in window and the folder picker need it.
    const connecting = another ? chooseAnotherFolder(projectId) : provider.connect();
    setBusy(`Saving the book to ${WORDS[id].place}…`);
    setFailure(null);
    setDone(null);
    void (async () => {
      try {
        try {
          await connecting;
        } catch (e) {
          setFailure(failureOf(e, id));
          return;
        }
        askToKeepStorage();
        const linked = await withSyncPaused(projectId, async () => {
          await flushPendingSave();
          const store = getStore();
          // Already linked (the screen was out of date): leave that link alone.
          if (await store.getBinding(projectId)) return false;
          try {
            await linkProject(store, provider, projectId);
            if (id === 'local') await rememberFolder(projectId, projectId);
          } catch (e) {
            // Never leave the book half-linked: unbind it, and make its files new to any storage.
            if (await store.getBinding(projectId)) {
              await store.clearBinding(projectId);
              await store.resetSyncState(projectId);
            }
            throw e;
          }
          return true;
        });
        if (linked) setDone(`This book is now saved to ${WORDS[id].place}.`);
      } catch (e) {
        setFailure(failureOf(e, id, 'The book was not linked. '));
      } finally {
        setBusy(null);
        await reload().catch((e: unknown) => console.error(e));
      }
    })();
  };

  const stopSyncing = async () => {
    setConfirmStop(false);
    if (!binding) return;
    const place = WORDS[binding.provider].place;
    setFailure(null);
    setDone(null);
    try {
      await withSyncPaused(projectId, async () => {
        await flushPendingSave();
        const store = getStore();
        // Unbind first: a book left bound with every file marked new would clash with its own copy.
        await store.clearBinding(projectId);
        await store.resetSyncState(projectId);
      });
      setDone(`This book is kept on this device only now. Its copy in ${place} was left as it was.`);
    } catch (e) {
      console.error(e);
      setFailure({ provider: binding.provider, text: 'Could not stop syncing. Try again.', folderRefused: false });
    }
    await reload().catch((e: unknown) => console.error(e));
    heading.current?.focus();
  };

  const reconnect = async (another: boolean) => {
    if (!binding) return;
    const provider = binding.provider;
    setFailure(null);
    const error = another
      ? await chooseAnotherFolder(projectId).then(
          () => null,
          (e: unknown) => e,
        )
      : await signIn();
    if (error) setFailure(failureOf(error, provider));
    else requestSync('now');
  };

  const duplicate = binding ? duplicates[binding.ref.id] : undefined;
  const linked = binding ?? null;
  const confirmText = linked
    ? `Stop syncing “${title}”? The book stays on this device, and its files in ${WORDS[linked.provider].place} are left where they are. New changes are saved on this device only.`
    : '';

  return (
    <main className="storage" aria-labelledby="storage-title">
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
          {PROBLEM_TEXT[sync.problem]}
        </p>
      )}
      {linked && sync.state === 'attention' && (
        <p className="storage-more">
          <a href={conflictsHref(projectId)}>See changes that need your choice</a>
        </p>
      )}
      <p className="storage-status" role="status">
        {busy ?? done ?? ''}
      </p>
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
                  {inUse && linked ? (
                    <>
                      <p>{words.where(linked.ref)}</p>
                      {sync.state === 'auth' && (
                        <p className="storage-warn">
                          {option.id === 'local'
                            ? 'Inkcomplete needs your permission to use the folder again.'
                            : 'Sign in to Google again to keep saving there.'}
                        </p>
                      )}
                      <div className="storage-actions">
                        {sync.state === 'auth' ? (
                          <button type="button" className="btn-primary" onClick={() => void reconnect(false)}>
                            {option.id === 'local' ? 'Allow access' : 'Sign in'}
                          </button>
                        ) : (
                          <button type="button" onClick={() => requestSync('now')}>
                            Sync now
                          </button>
                        )}
                        {option.id === 'local' && sync.state === 'auth' && (
                          <button type="button" onClick={() => void reconnect(true)}>
                            Choose another folder
                          </button>
                        )}
                        <button ref={stopButton} type="button" onClick={() => setConfirmStop(true)}>
                          Stop syncing
                        </button>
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
                          onClick={() => link(option)}
                        >
                          {words.use}
                        </button>
                      </div>
                    </>
                  )}
                  {failure?.provider === option.id && (
                    <FailureNote failure={failure} onChooseAnother={() => link(option, true)} />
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
        <a href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy</a>
      </p>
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
  | { kind: 'here'; ref: ProjectRef; title: string; projectId: string }
  | { kind: 'note'; ref: ProjectRef; title: string; note: string };

/** Reads each remote book's project.json to tell new books from ones already on this device. */
async function readBooks(provider: ReturnType<typeof getProvider>, local: Set<string>): Promise<RemoteBook[]> {
  const books: RemoteBook[] = [];
  for (const ref of await provider.listProjects()) {
    try {
      const manifest = parseManifest((await provider.read(ref, 'project.json')).text);
      books.push(
        local.has(manifest.id)
          ? { kind: 'here', ref, title: manifest.title, projectId: manifest.id }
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

  const browse = (option: StorageOption, another = false) => {
    const id = option.id;
    const provider = getProvider(id);
    // Connect inside the click: Google's sign-in window and the folder picker need it.
    const connecting = another ? chooseAnotherFolder(null) : provider.connect();
    setBusy(`Looking in ${WORDS[id].place}…`);
    setFailure(null);
    setBooks(null);
    setSource(id);
    void (async () => {
      try {
        await connecting;
        const local = new Set((await getStore().listProjects()).map((p) => p.id));
        setBooks(await readBooks(provider, local));
        setTimeout(() => listHeading.current?.focus());
      } catch (e) {
        setFailure(failureOf(e, id));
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
      if (e instanceof AlreadyHereError) replace({ kind: 'here', ref: book.ref, title: book.title, projectId: e.projectId });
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
                    onClick={() => browse(option)}
                  >
                    {WORDS[option.id].browse}
                  </button>
                </div>
                {failure?.provider === option.id && (
                  <FailureNote failure={failure} onChooseAnother={() => browse(option, true)} />
                )}
              </section>
            </li>
          );
        })}
      </ul>
      <p className="storage-status" role="status">
        {busy ?? ''}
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
                  {book.kind === 'here' && <a href={bookHref(book.projectId)}>Already here</a>}
                  {book.kind === 'note' && <span className="storage-note">{book.note}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="storage-more">
        <a href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy</a>
      </p>
    </main>
  );
}

export default OpenFromStorage;
