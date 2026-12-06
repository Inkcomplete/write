import { create } from 'zustand';
import { getStore } from '../app/store';
import { editCount, flushPendingSave, lastEditSeq, pendingSaveFor } from '../app/autosave';
import { journalDrop, journalEntry, journalHas } from '../app/unsavedJournal';
import { useProject } from '../app/useProject';
import { parseSceneFile } from '../project/sceneFile';
import { AuthRequiredError, OfflineError, type StorageProvider } from '../storage/types';
import { DriveError } from '../storage/gdriveProvider';
import { GraphError } from '../storage/onedriveProvider';
import { explainError } from '../storage/providers';
import type { ProjectStore, ProviderId } from '../store/projectStore';
import { syncOnce, type SyncResult } from './syncEngine';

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

const manuscriptPath = (sceneId: string) => `manuscript/${sceneId}.md`;
const sceneIdOf = (path: string): string | null => /^manuscript\/([^/]+)\.md$/.exec(path)?.[1] ?? null;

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
    s.removeListeners = () => {
      clearInterval(interval);
      window.removeEventListener('focus', pull);
      window.removeEventListener('online', pull);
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

/** The scene open in the editor, if it belongs to this book. */
function openSceneOf(projectId: string): string | null {
  const { manifest, openSceneId } = useProject.getState();
  return manifest?.id === projectId ? openSceneId : null;
}

async function syncRow(store: ProjectStore, projectId: string, path: string) {
  return (await store.syncSnapshot(projectId)).files.find((f) => f.path === path);
}

/** Scenes whose file a pass removed (trashed on another device), by `<projectId>/<sceneId>`. */
const removed = new Set<string>();

/** Whether sync removed this scene's file: a save that finds it gone keeps its text in the trash. */
export function removedBySync(projectId: string, sceneId: string): boolean {
  return removed.has(`${projectId}/${sceneId}`);
}

/**
 * One pass: pending autosaves first, then syncOnce, then the views and the status.
 * Scenes the writer has open or is editing are guarded (ruling P4): pulled text reaches
 * the editor only when the writer has no edit waiting; otherwise the local edit wins and
 * becomes a conflict. Which scene is open is read when the engine touches it, since the
 * writer may open another scene while the pass runs.
 */
async function onePass(s: Session): Promise<void> {
  const { projectId } = s;
  const store = getStore();
  await flushPendingSave();

  const startCount = editCount();
  /** The writer has typed in the scene since this pass began, or has typed text not yet stored. */
  const typedIn = (sceneId: string) =>
    lastEditSeq(projectId, sceneId) > startCount || pendingSaveFor(projectId, sceneId) !== null;
  const busy = (sceneId: string) => typedIn(sceneId) || journalHas(projectId, sceneId);
  const guarded = (sceneId: string) => sceneId === openSceneOf(projectId) || busy(sceneId);

  // The engine sees the store through this view, so the pass can settle what it does to guarded scenes.
  const watched: ProjectStore = Object.create(store);
  watched.applyPull = async (pid, path, text, remoteRev, expectedLocalRev) => {
    const sceneId = sceneIdOf(path);
    if (!sceneId || !guarded(sceneId)) return store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    const baseRev = (await syncRow(store, pid, path))?.remoteRev ?? null;
    const applied = await store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    // At once, not when the pass ends: the editor must never hold older text over a clean pulled row.
    if (applied) await settleScene(store, projectId, sceneId, baseRev, typedIn);
    return applied;
  };
  watched.applyRemoteDelete = async (pid, path, expectedLocalRev) => {
    const sceneId = sceneIdOf(path);
    if (!sceneId || !guarded(sceneId)) return store.applyRemoteDelete(pid, path, expectedLocalRev);
    // Trashed on another device while typed in here: keep it; the edit is pushed back next pass.
    if (busy(sceneId)) return false;
    removed.add(`${projectId}/${sceneId}`); // before the delete: a keystroke during it is kept (autosave)
    const gone = await store.applyRemoteDelete(pid, path, expectedLocalRev);
    if (gone) useProject.getState().closeScene(projectId, sceneId);
    else removed.delete(`${projectId}/${sceneId}`);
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
    if (result && result.pulled + result.pushed + result.conflicts + result.clashes.length > 0) {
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
 * The pass pulled new text into a guarded scene. With no edit from the writer it is shown
 * at once (if the scene is open). Otherwise the scene keeps the base it was edited from, so
 * the writer's text (stored now or soon) is a local edit over that base and the next pass
 * makes it a conflict instead of pushing it over the pulled text. A journal entry left with
 * no edit behind it (another tab's) is stored the same way, once, and leaves the journal.
 */
async function settleScene(
  store: ProjectStore,
  projectId: string,
  sceneId: string,
  baseRev: string | null,
  typedIn: (sceneId: string) => boolean,
): Promise<void> {
  const path = manuscriptPath(sceneId);
  const row = await syncRow(store, projectId, path);
  if (!row) return;
  const keepBase = async () => {
    if (baseRev !== null) await store.adoptRemoteRev(projectId, path, baseRev);
  };
  // From this check to the reload below nothing is awaited, so no keystroke can come in between.
  if (typedIn(sceneId) || row.dirty) return keepBase();
  const leftover = journalEntry(projectId, sceneId);
  if (leftover) {
    await keepBase();
    await store.writeScene(projectId, leftover.meta, leftover.body);
    // The writer may have typed during those writes: their text is in the journal and on its way to
    // the store, so neither the journal nor the editor is touched.
    if (typedIn(sceneId)) return;
    const now = journalEntry(projectId, sceneId);
    if (now && sameScene(now, leftover)) journalDrop(projectId, sceneId);
    useProject.getState().showPulledScene(projectId, sceneId, leftover);
    return;
  }
  useProject.getState().showPulledScene(projectId, sceneId, parseSceneFile(row.text));
}

const sameScene = (a: { meta: object; body: string }, b: { meta: object; body: string }) =>
  a.body === b.body && JSON.stringify(a.meta) === JSON.stringify(b.meta);

async function updateStatus(store: ProjectStore, s: Session, result: SyncResult | null, failure: unknown): Promise<void> {
  const snap = await store.syncSnapshot(s.projectId);
  const waiting = snap.files.filter((f) => f.dirty).length + snap.tombstones.length;
  const conflicts = (await store.listConflicts(s.projectId)).length;
  if (s.stopped) return;
  const clashes = [...new Set([...useSyncStatus.getState().clashes, ...(result?.clashes ?? [])])];

  let state: SyncState;
  let problem: SyncProblem | null = null;
  let detail: string | null = null;
  if (failure instanceof OfflineError || result?.outcome === 'offline') state = 'offline';
  else if (failure instanceof AuthRequiredError || result?.outcome === 'auth') state = 'auth';
  else if (failure || !result) {
    console.error(failure);
    state = 'attention';
    problem = 'failed';
    if (failure instanceof GraphError || failure instanceof DriveError) detail = explainError(failure, s.provider.id);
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
