import { create } from 'zustand';
import { getStore } from '../app/store';
import { editCount, editOpenScene, flushPendingSave, hasPendingSave, lastEditSeq } from '../app/autosave';
import { bibleJournalEntry, journalDrop, journalEntry, journalHas, type DraftKind } from '../app/unsavedJournal';
import { useProject } from '../app/useProject';
import { parseSceneFile } from '../project/sceneFile';
import { parseBibleFile } from '../project/bibleFile';
import { parsePath } from '../project/paths';
import { AuthRequiredError, OfflineError, type StorageProvider } from '../storage/types';
import { DriveError } from '../storage/gdriveProvider';
import { GraphError } from '../storage/onedriveProvider';
import { S3Error } from '../storage/s3/s3Client';
import { UNKNOWN_STORAGE_TEXT, explainError } from '../storage/providers';
import type { ProjectStore, ProviderId } from '../store/projectStore';
import { clashesOf, syncOnce, type SyncResult } from './syncEngine';
import { subscribeStorageKeys } from '../vault/storageKeys';

/** Push once the writer has stopped for this long… */
export const PUSH_IDLE_MS = 5_000;
/** …and at least this often while they keep going. */
export const PUSH_MAX_MS = 30_000;
/** Pull this often while the book is open (also on open, window focus and coming back online). */
export const PULL_EVERY_MS = 120_000;

export type SyncState = 'device' | 'saved' | 'saving' | 'offline' | 'auth' | 'attention';

export interface SyncStatusState {
  /** `device`: the book is not linked to a storage. */
  state: SyncState;
  /** Local changes not yet in the storage (files changed or deleted here). */
  waiting: number;
  provider: ProviderId | null;
  /** Sentences from project.json merges, kept until the writer dismisses them. */
  clashes: string[];
  /**
   * Why the last pass needs attention, besides conflicts and clashes: the remote project.json
   * is newer or unreadable, the remote folder is gone, or the pass failed. Null otherwise.
   */
  problem: SyncProblem | null;
  /**
   * With problem `failed`: a plain sentence for a refusal from Google Drive or OneDrive that trying
   * again will not fix (shown on the storage screen). Null otherwise.
   */
  detail: string | null;
}

export type SyncProblem = 'remote-format' | 'remote-corrupt' | 'remote-gone' | 'failed';

const unlinked: SyncStatusState = { state: 'device', waiting: 0, provider: null, clashes: [], problem: null, detail: null };

export const useSyncStatus = create<SyncStatusState>()(() => ({ ...unlinked }));

interface Session {
  projectId: string;
  provider: StorageProvider;
  /** null until the binding has been read. */
  linked: boolean | null;
  stopped: boolean;
  /** A pass is queued or running for this session. */
  running: boolean;
  /** A request came in while a pass ran: run one more after it. */
  again: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
  maxTimer: ReturnType<typeof setTimeout> | null;
  removeListeners: () => void;
}

let session: Session | null = null;
/** Every pass of every session, one after another: two passes never overlap. */
let passChain: Promise<void> = Promise.resolve();

/** A file the writer can have open: its kind and id, and its path. */
interface OpenableFile {
  kind: DraftKind;
  id: string;
  path: string;
}

/**
 * The scene (`manuscript/<id>.md`), screenplay scene (`manuscript/<id>.fountain`) or story bible
 * entry (`bible/<id>.md`) a path holds, if any (preflight F3: every kind is guarded alike).
 */
function fileOf(path: string): OpenableFile | null {
  const p = parsePath(path);
  if (!p || p.area === 'trash') return null;
  return { kind: p.area === 'bible' ? 'bible' : p.ext === 'fountain' ? 'script' : 'scene', id: p.id, path };
}

/**
 * Keeps the open book in step with its storage until the returned function is called
 * (when the writer leaves the book). An unlinked book never calls the provider.
 */
export function startSync(projectId: string, provider: StorageProvider): () => void {
  if (session) stopSession(session);
  const s: Session = {
    projectId,
    provider,
    linked: null,
    stopped: false,
    running: false,
    again: false,
    idleTimer: null,
    maxTimer: null,
    removeListeners: () => {},
  };
  session = s;
  useSyncStatus.setState({ ...unlinked });
  s.running = true;
  enqueue(async () => {
    const binding = await getStore().getBinding(projectId);
    if (s.stopped || !binding) {
      s.linked = false;
      return;
    }
    s.linked = true;
    useSyncStatus.setState({ state: 'saving', provider: provider.id });
    const pull = () => runPass(s);
    const interval = setInterval(pull, PULL_EVERY_MS);
    window.addEventListener('focus', pull);
    window.addEventListener('online', pull);
    // S3 keys unlocked here or in another tab: the waiting work goes at once, not at the next
    // edit, focus or pull (review M6).
    const stopKeys =
      provider.id === 's3'
        ? subscribeStorageKeys((view, before) => {
            if (view.state === 'unlocked' && before.state !== 'unlocked') pull();
          })
        : () => {};
    s.removeListeners = () => {
      clearInterval(interval);
      window.removeEventListener('focus', pull);
      window.removeEventListener('online', pull);
      stopKeys();
    };
    await passes(s);
  }, s);
  return () => stopSession(s);
}

/**
 * `edit`: something changed here; push once the writer pauses (5 s), at most 30 s later.
 * `now`: run a pass at once. Ignored when no linked book is open.
 */
export function requestSync(reason: 'edit' | 'now'): void {
  const s = session;
  if (!s || s.stopped || s.linked === false) return;
  if (reason === 'now') {
    clearPushTimers(s);
    runPass(s);
    return;
  }
  const { state } = useSyncStatus.getState();
  if (state === 'saved') useSyncStatus.setState({ state: 'saving' });
  if (s.idleTimer !== null) clearTimeout(s.idleTimer);
  s.idleTimer = setTimeout(() => pushNow(s), PUSH_IDLE_MS);
  if (s.maxTimer === null) s.maxTimer = setTimeout(() => pushNow(s), PUSH_MAX_MS);
}

/**
 * Signs in again after `auth`, then syncs at once. Call it from the writer's click: connect()
 * starts at once, inside the click, so a sign-in window or permission prompt may open.
 * Resolves to the error when connecting failed (for the caller to word), else null.
 */
export async function signIn(): Promise<unknown> {
  const s = session;
  if (!s || s.stopped) return null;
  try {
    await s.provider.connect();
  } catch (e) {
    console.error(e);
    return e;
  }
  requestSync('now');
  return null;
}

/**
 * Drops a project.json clash sentence the writer has read. With the book synced, the next pass
 * settles the status; otherwise it is worked out here from the clashes and conflicts left.
 */
export async function dismissClash(projectId: string, sentence: string): Promise<void> {
  const clashes = useSyncStatus.getState().clashes.filter((c) => c !== sentence);
  useSyncStatus.setState({ clashes });
  const s = session;
  if (s && !s.stopped && s.linked !== false) {
    requestSync('now');
    return;
  }
  if (clashes.length > 0 || useSyncStatus.getState().state !== 'attention') return;
  const open = (await getStore().listConflicts(projectId)).length;
  const { state, provider } = useSyncStatus.getState();
  if (open === 0 && state === 'attention') useSyncStatus.setState({ state: provider ? 'saved' : 'device' });
}

type PassListener = (provider: StorageProvider, reachedStorage: boolean) => void;
const passListeners = new Set<PassListener>();

/**
 * Calls `listener` after each pass, with the session's provider and whether the pass reached the
 * storage (signed in and online). Listeners run after the status is set and must not throw or wait.
 */
export function onPassDone(listener: PassListener): () => void {
  passListeners.add(listener);
  return () => passListeners.delete(listener);
}

/** Whether a sync pass is queued or running for this book (it may pull new text into the open scene). */
export function syncPassRunning(projectId: string): boolean {
  return session !== null && session.projectId === projectId && !session.stopped && session.running;
}

/** Resolves once no pass is queued or running. */
export async function whenSyncIdle(): Promise<void> {
  let seen: Promise<void>;
  do {
    seen = passChain;
    await seen;
  } while (seen !== passChain);
}

/**
 * The open book is kept in a storage this version does not know (a newer version linked it):
 * nothing syncs and nothing is changed; the top bar says it needs attention and the storage screen
 * says why. Returns the function that clears it when the book is left.
 */
export function showUnknownStorage(): () => void {
  if (session) stopSession(session);
  useSyncStatus.setState({ ...unlinked, state: 'attention', problem: 'failed', detail: UNKNOWN_STORAGE_TEXT });
  return () => {
    if (!session && useSyncStatus.getState().detail === UNKNOWN_STORAGE_TEXT) useSyncStatus.setState({ ...unlinked });
  };
}

function stopSession(s: Session): void {
  s.stopped = true;
  clearPushTimers(s);
  s.removeListeners();
  if (session === s) {
    session = null;
    useSyncStatus.setState({ ...unlinked });
  }
}

function clearPushTimers(s: Session): void {
  if (s.idleTimer !== null) clearTimeout(s.idleTimer);
  if (s.maxTimer !== null) clearTimeout(s.maxTimer);
  s.idleTimer = s.maxTimer = null;
}

function pushNow(s: Session): void {
  clearPushTimers(s);
  runPass(s);
}

function runPass(s: Session): void {
  if (s.stopped || s.linked === false) return;
  if (s.running) {
    s.again = true;
    return;
  }
  s.running = true;
  enqueue(() => passes(s), s);
}

function enqueue(work: () => Promise<void>, s: Session): void {
  passChain = passChain
    .then(work)
    .catch((e: unknown) => console.error(e))
    .finally(() => {
      s.running = false;
    });
}

async function passes(s: Session): Promise<void> {
  do {
    s.again = false;
    if (s.stopped) return;
    await onePass(s);
  } while (s.again);
}

/** The scene or story bible entry open in the editor, if it belongs to this book. */
function openFileOf(projectId: string, kind: DraftKind): string | null {
  const { manifest, openSceneId, openBibleId } = useProject.getState();
  if (manifest?.id !== projectId) return null;
  return kind === 'bible' ? openBibleId : openSceneId;
}

async function syncRow(store: ProjectStore, projectId: string, path: string) {
  return (await store.syncSnapshot(projectId)).files.find((f) => f.path === path);
}

/** Scenes and story bible entries whose file a pass removed (trashed on another device), by `<projectId>/<id>`. */
const removed = new Set<string>();

/** Whether sync removed this scene's (or entry's) file: a save that finds it gone keeps its text in the trash. */
export function removedBySync(projectId: string, id: string): boolean {
  return removed.has(`${projectId}/${id}`);
}

/**
 * One pass: pending autosaves first, then syncOnce, then the views and the status.
 * Scenes and story bible entries the writer has open or is editing are guarded (ruling P4):
 * pulled text reaches the editor only when the writer has no edit waiting; otherwise the
 * local edit wins and becomes a conflict. Which file is open is read when the engine touches
 * it, since the writer may open another while the pass runs.
 */
async function onePass(s: Session): Promise<void> {
  const { projectId } = s;
  const store = getStore();
  await flushPendingSave();

  const startCount = editCount();
  /** The writer has typed in the scene (or entry) since this pass began, or has typed text not yet stored. */
  const typedIn = (id: string) => lastEditSeq(projectId, id) > startCount || hasPendingSave(projectId, id);
  const busy = (id: string) => typedIn(id) || journalHas(projectId, id);
  /**
   * The open or typed-in scene (or entry). For a scene, only its own file: a twin of the other
   * extension (F22) goes straight to the store and never reaches the editor or the draft.
   */
  const guarded = async (file: OpenableFile) =>
    (file.id === openFileOf(projectId, file.kind) || busy(file.id)) && (file.kind === 'bible' || (await store.isSceneFile(projectId, file.path)));

  // The engine sees the store through this view, so the pass can settle what it does to guarded files.
  const watched: ProjectStore = Object.create(store);
  watched.applyPull = async (pid, path, text, remoteRev, expectedLocalRev) => {
    const file = fileOf(path);
    if (!file || !(await guarded(file))) return store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    const before = await syncRow(store, pid, path);
    const baseRev = before?.remoteRev ?? null;
    const applied = await store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    // The scene's own file arriving while the writer types in it (it had only its twin): there is no
    // earlier revision to make a conflict of, so the typing would replace this text unseen. Keep it.
    if (applied && !before && file.kind !== 'bible' && busy(file.id)) await store.keepPulledCopy(pid, path, text);
    // At once, not when the pass ends: the editor must never hold older text over a clean pulled row.
    if (applied) await settleFile(store, projectId, file, baseRev, typedIn);
    return applied;
  };
  watched.saveMergedScene = async (pid, path, text, expectedLocalRev, remoteRev) => {
    const file = fileOf(path);
    if (!file || !(await guarded(file))) return store.saveMergedScene(pid, path, text, expectedLocalRev, remoteRev);
    // Another tab's unsaved words for this scene: leave it for a later pass (they reach the store first).
    if (!typedIn(file.id) && journalHas(projectId, file.id)) return false;
    // Typed in and then left (a pending save for a scene that is not open): the save would overwrite
    // the merged marks, and no card is there to join them into. Wait for the save, then merge.
    if (typedIn(file.id) && file.id !== openFileOf(projectId, 'scene')) return false;
    if (!(await store.saveMergedScene(pid, path, text, expectedLocalRev, remoteRev))) return false;
    if (file.id !== openFileOf(projectId, 'scene')) return true;
    const merged = parseSceneFile(text);
    // From this check on nothing is awaited. Typing since the pass began: the joined marks go into
    // the draft, so its next save keeps them; otherwise the editor shows the merged card at once.
    // Marks are only ever joined here, never replaced: a mark changed in the card meanwhile survives.
    if (typedIn(file.id)) {
      editOpenScene(projectId, file.id, (m) => {
        const labels = [...new Set([...(m.labels ?? []), ...(merged.meta.labels ?? [])])];
        const done = Boolean(m.done || merged.meta.done);
        const same = labels.length === (m.labels ?? []).length && done === Boolean(m.done);
        return same ? null : { labels, done };
      });
    } else useProject.getState().showPulledScene(projectId, file.id, { meta: { ...merged.meta, id: file.id }, body: merged.body, ext: extOf(file) });
    return true;
  };
  watched.applyRemoteDelete = async (pid, path, expectedLocalRev) => {
    const file = fileOf(path);
    if (!file || !(await guarded(file))) return store.applyRemoteDelete(pid, path, expectedLocalRev);
    const { kind, id } = file;
    // Trashed on another device while typed in here: keep it; the edit is pushed back next pass.
    if (busy(id)) return false;
    removed.add(`${projectId}/${id}`); // before the delete: a keystroke during it is kept (autosave)
    const gone = await store.applyRemoteDelete(pid, path, expectedLocalRev);
    if (!gone) removed.delete(`${projectId}/${id}`);
    else if (kind === 'bible') useProject.getState().closeBibleEntry(projectId, id);
    else useProject.getState().closeScene(projectId, id);
    return gone;
  };

  let result: SyncResult | null = null;
  let failure: unknown = null;
  try {
    result = await syncOnce(watched, s.provider, projectId);
  } catch (e) {
    failure = e;
  }

  try {
    // Also for a stopped session: the writer may be back in the book (refreshBook checks which is loaded).
    // A pass that failed after saving a merge carries that merge's clash sentences on the error.
    if ((result && result.pulled + result.pushed + result.conflicts + result.clashes.length > 0) || clashesOf(failure).length) {
      await useProject.getState().refreshBook(projectId);
    }
    if (s.stopped) return;
    await updateStatus(store, s, result, failure);
    if (s.stopped) return;
    const reached = !failure && result?.outcome === 'ok';
    for (const listener of passListeners) {
      try {
        listener(s.provider, reached);
      } catch (e) {
        console.error(e);
      }
    }
  } catch (e) {
    if (!s.stopped) {
      console.error(e);
      useSyncStatus.setState({ state: 'attention', problem: 'failed', detail: null });
    }
  }
}

/**
 * The pass pulled new text into a guarded scene or story bible entry. With no edit from the
 * writer it is shown at once (if it is open). Otherwise the file keeps the base it was edited
 * from, so the writer's text (stored now or soon) is a local edit over that base and the next
 * pass makes it a conflict instead of pushing it over the pulled text. A journal entry left with
 * no edit behind it (another tab's) is stored the same way, once, and leaves the journal.
 */
async function settleFile(
  store: ProjectStore,
  projectId: string,
  file: OpenableFile,
  baseRev: string | null,
  typedIn: (id: string) => boolean,
): Promise<void> {
  const { kind, id, path } = file;
  const row = await syncRow(store, projectId, path);
  if (!row) return;
  const keepBase = async () => {
    if (baseRev !== null) await store.adoptRemoteRev(projectId, path, baseRev);
  };
  const project = useProject.getState();
  // From this check to the reload below nothing is awaited, so no keystroke can come in between.
  if (typedIn(id) || row.dirty) return keepBase();
  if (kind === 'bible') {
    const leftover = bibleJournalEntry(projectId, id);
    if (leftover) {
      await keepBase();
      await store.writeBibleEntry(projectId, leftover.meta, leftover.body);
      // As for a scene below: typing during those writes leaves the journal and the editor alone.
      if (typedIn(id)) return;
      const now = bibleJournalEntry(projectId, id);
      if (now && sameText(now, leftover)) journalDrop(projectId, id, 'bible');
      useProject.getState().showPulledBibleEntry(projectId, id, leftover);
      return;
    }
    // The id is the file name, whatever the front matter says (as readBibleEntry does).
    const pulled = parseBibleFile(row.text);
    project.showPulledBibleEntry(projectId, id, { meta: { ...pulled.meta, id }, body: pulled.body });
    return;
  }
  const ext = extOf(file);
  const leftover = journalEntry(projectId, id, kind);
  if (leftover) {
    await keepBase();
    await store.writeScene(projectId, leftover.meta, leftover.body);
    // The writer may have typed during those writes: their text is in the journal and on its way to
    // the store, so neither the journal nor the editor is touched.
    if (typedIn(id)) return;
    const now = journalEntry(projectId, id, kind);
    if (now && sameText(now, leftover)) journalDrop(projectId, id, kind);
    useProject.getState().showPulledScene(projectId, id, { ...leftover, ext });
    return;
  }
  project.showPulledScene(projectId, id, { ...parseSceneFile(row.text), ext });
}

/** The extension of a scene's file, for the open scene's state. */
const extOf = (file: OpenableFile) => (file.kind === 'script' ? 'fountain' : 'md');

const sameText = (a: { meta: object; body: string }, b: { meta: object; body: string }) =>
  a.body === b.body && JSON.stringify(a.meta) === JSON.stringify(b.meta);

async function updateStatus(store: ProjectStore, s: Session, result: SyncResult | null, failure: unknown): Promise<void> {
  const snap = await store.syncSnapshot(s.projectId);
  const waiting = snap.files.filter((f) => f.dirty).length + snap.tombstones.length;
  const conflicts = (await store.listConflicts(s.projectId)).length;
  if (s.stopped) return;
  const clashes = [...new Set([...useSyncStatus.getState().clashes, ...(result?.clashes ?? []), ...clashesOf(failure)])];

  let state: SyncState;
  let problem: SyncProblem | null = null;
  let detail: string | null = null;
  if (failure instanceof OfflineError || result?.outcome === 'offline') state = 'offline';
  else if (failure instanceof AuthRequiredError || result?.outcome === 'auth') state = 'auth';
  else if (failure || !result) {
    console.error(failure);
    state = 'attention';
    problem = 'failed';
    // A refusal trying again will not fix, worded for the storage screen (never Google's sign-in words for S3).
    if (failure instanceof GraphError || failure instanceof DriveError || failure instanceof S3Error) detail = explainError(failure, s.provider.id);
  } else if (result.outcome === 'gone' || result.problem) {
    state = 'attention';
    problem = result.problem ?? 'remote-gone';
  } else if (waiting > 0) state = 'saving';
  else state = 'saved';
  // Open conflicts and unread clashes always need the writer, whatever the pass reported.
  if (conflicts > 0 || clashes.length > 0) state = 'attention';

  useSyncStatus.setState({ state, waiting, clashes, problem, detail });
  // Changes left behind by an otherwise good pass (a write that raced another device): try again soon.
  if (state === 'saving') requestSync('edit');
}
