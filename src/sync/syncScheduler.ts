import { create } from 'zustand';
import { getStore } from '../app/store';
import { flushPendingSave, lastEditSeq, pendingSaveFor } from '../app/autosave';
import { journalHas } from '../app/unsavedJournal';
import { useProject } from '../app/useProject';
import { parseSceneFile } from '../project/sceneFile';
import { AuthRequiredError, OfflineError, type StorageProvider } from '../storage/types';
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
}

const unlinked: SyncStatusState = { state: 'device', waiting: 0, provider: null, clashes: [] };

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

/** Signs in again after `auth`, then syncs at once. */
export async function signIn(): Promise<void> {
  const s = session;
  if (!s || s.stopped) return;
  try {
    await s.provider.connect();
  } catch (e) {
    console.error(e);
    return;
  }
  requestSync('now');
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

/**
 * One pass: pending autosaves first, then syncOnce, then the views and the status.
 * The open scene is guarded (ruling P4): pulled text reaches the editor only when the
 * writer has no edit waiting; otherwise the local edit wins and becomes a conflict.
 */
async function onePass(s: Session): Promise<void> {
  const { projectId } = s;
  const store = getStore();
  await flushPendingSave();

  const openId = openSceneOf(projectId);
  const openPath = openId && manuscriptPath(openId);
  const startSeq = openId ? lastEditSeq(projectId, openId) : 0;
  /** The writer has typed in the open scene since this pass began, or has text not yet stored. */
  const writerBusy = () =>
    openId !== null &&
    (lastEditSeq(projectId, openId) !== startSeq || pendingSaveFor(projectId, openId) !== null || journalHas(projectId, openId));

  // The engine sees the store through this view, so the pass can tell what it did to the open scene.
  let pulledOver: { baseRev: string | null } | null = null;
  const watched: ProjectStore = Object.create(store);
  watched.applyPull = async (pid, path, text, remoteRev, expectedLocalRev) => {
    if (path !== openPath) return store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    const baseRev = (await syncRow(store, pid, path))?.remoteRev ?? null;
    const applied = await store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    if (applied) pulledOver = { baseRev };
    return applied;
  };
  watched.applyRemoteDelete = async (pid, path, expectedLocalRev) => {
    if (path !== openPath) return store.applyRemoteDelete(pid, path, expectedLocalRev);
    // Trashed on another device while typed in here: keep it; the edit is pushed back next pass.
    if (writerBusy()) return false;
    const gone = await store.applyRemoteDelete(pid, path, expectedLocalRev);
    if (gone) useProject.getState().closeScene(projectId, openId!);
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
    if (pulledOver && openPath) await settleOpenScene(store, s, openId!, openPath, pulledOver, writerBusy);
    if (s.stopped) return;
    if (result && result.pulled + result.pushed + result.conflicts + result.clashes.length > 0) {
      await useProject.getState().refreshBook(projectId);
    }
    await updateStatus(store, s, result, failure);
  } catch (e) {
    if (!s.stopped) {
      console.error(e);
      useSyncStatus.setState({ state: 'attention' });
    }
  }
}

/**
 * The pass pulled new text into the open scene. With no edit from the writer it is shown
 * at once. Otherwise the scene keeps the base it was edited from, so the writer's text
 * (stored now or soon) is a local edit over that base and the next pass makes it a
 * conflict instead of pushing it over the pulled text.
 */
async function settleOpenScene(
  store: ProjectStore,
  s: Session,
  openId: string,
  openPath: string,
  pulledOver: { baseRev: string | null },
  writerBusy: () => boolean,
): Promise<void> {
  const row = await syncRow(store, s.projectId, openPath);
  // From here to the reload nothing is awaited, so no keystroke can come in between.
  if (!row) return;
  if (writerBusy() || row.dirty) {
    if (pulledOver.baseRev !== null) await store.adoptRemoteRev(s.projectId, openPath, pulledOver.baseRev);
    return;
  }
  if (!s.stopped) useProject.getState().showPulledScene(s.projectId, openId, parseSceneFile(row.text));
}

async function updateStatus(store: ProjectStore, s: Session, result: SyncResult | null, failure: unknown): Promise<void> {
  const snap = await store.syncSnapshot(s.projectId);
  const waiting = snap.files.filter((f) => f.dirty).length + snap.tombstones.length;
  const conflicts = (await store.listConflicts(s.projectId)).length;
  if (s.stopped) return;
  const clashes = [...new Set([...useSyncStatus.getState().clashes, ...(result?.clashes ?? [])])];

  let state: SyncState;
  if (failure instanceof OfflineError || result?.outcome === 'offline') state = 'offline';
  else if (failure instanceof AuthRequiredError || result?.outcome === 'auth') state = 'auth';
  else if (failure || !result) {
    console.error(failure);
    state = 'attention';
  } else if (result.outcome === 'gone' || result.problem) state = 'attention';
  else if (waiting > 0) state = 'saving';
  else state = 'saved';
  // Open conflicts and unread clashes always need the writer, whatever the pass reported.
  if (conflicts > 0 || clashes.length > 0) state = 'attention';

  useSyncStatus.setState({ state, waiting, clashes });
  // Changes left behind by an otherwise good pass (a write that raced another device): try again soon.
  if (state === 'saving') requestSync('edit');
}
