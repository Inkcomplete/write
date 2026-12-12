import { create } from 'zustand';
import { getStore } from '../app/store';
import { useProgress } from '../goals/useProgress';
import { editCount, editOpenScene, flushPendingSave, hasPendingSave, lastEditSeq } from '../app/autosave';
import { bibleJournalEntry, cardJournalEntry, journalDrop, journalEntry, journalHas, type DraftKind } from '../app/unsavedJournal';
import { useProject } from '../app/useProject';
import { useWorld } from '../app/useWorld';
import { parseCardFile } from '../world/cardFile';
import { isLive } from '../world/model';
import { parseSceneFile } from '../project/sceneFile';
import { parseBibleFile } from '../project/bibleFile';
import { cardIdOf, isSharePath, isStatsPath, parsePath } from '../project/paths';
import { AuthRequiredError, OfflineError, type StorageProvider } from '../storage/types';
import { DriveError } from '../storage/gdriveProvider';
import { GraphError } from '../storage/onedriveProvider';
import { S3Error } from '../storage/s3/s3Client';
import { UNKNOWN_STORAGE_TEXT, explainError } from '../storage/providers';
import type { ProjectStore, ProviderId } from '../store/projectStore';
import { clashesOf, syncOnce, type SyncResult, type TextPass } from './syncEngine';
import { PictureRetries, type PictureFailure, type PictureSyncResult } from './syncPictures';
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
  /** Local changes not yet in the storage: files changed or deleted here, pictures included (step 7). */
  waiting: number;
  /**
   * Pictures the last picture phase could not push or pull, each with its reason (step 7). A
   * picture's trouble is its own: it never makes the book offline or in need of attention.
   */
  pictureProblems: PictureFailure[];
  /** Goes up each time a picture phase changed the pictures or their list on this device. */
  pictureChanges: number;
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

const unlinked: SyncStatusState = {
  state: 'device',
  waiting: 0,
  pictureProblems: [],
  pictureChanges: 0,
  provider: null,
  clashes: [],
  problem: null,
  detail: null,
};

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
  /** A push was asked for (the writer paused, or "now") and no pass has begun since: the pass running cannot say "saved". */
  pushDue: boolean;
  /** Goes up with each change made here (`requestSync('edit')`): a pass knows whether one came while it ran. */
  edits: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  maxTimer: ReturnType<typeof setTimeout> | null;
  removeListeners: () => void;
  /** A picture phase is running for this session: outside the pass chain, so no text pass waits for it. */
  pictures: Promise<void> | null;
  /** The picture phase of a later pass, run when the one running ends (only the newest is kept). */
  picturesNext: PicturePhase | null;
  /**
   * The pictures that failed in this session, each waiting a while before it is tried again (3b
   * review I2). A new session (another book, another storage) starts with none; coming back online,
   * signing in, unlocking the S3 keys and "Sync now" forget them.
   */
  pictureRetries: PictureRetries;
}

type PicturePhase = NonNullable<TextPass['pictures']>;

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
 * The scene (`manuscript/<id>.md`), screenplay scene (`manuscript/<id>.fountain`), story bible
 * entry (`bible/<id>.md`) or card's text (`world/<id>.md`) a path holds, if any (preflight F3:
 * every kind is guarded alike).
 */
function fileOf(path: string): OpenableFile | null {
  const card = cardIdOf(path);
  if (card !== null) return { kind: 'card', id: card, path };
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
    pushDue: false,
    edits: 0,
    idleTimer: null,
    maxTimer: null,
    removeListeners: () => {},
    pictures: null,
    picturesNext: null,
    pictureRetries: new PictureRetries(),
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
    /** The storage may take what it refused: every picture that failed is tried again. */
    const afresh = () => {
      s.pictureRetries.clear();
      pull();
    };
    const interval = setInterval(pull, PULL_EVERY_MS);
    window.addEventListener('focus', pull);
    window.addEventListener('online', afresh);
    // S3 keys unlocked here or in another tab: the waiting work goes at once, not at the next
    // edit, focus or pull (review M6).
    const stopKeys =
      provider.id === 's3'
        ? subscribeStorageKeys((view, before) => {
            if (view.state === 'unlocked' && before.state !== 'unlocked') afresh();
          })
        : () => {};
    s.removeListeners = () => {
      clearInterval(interval);
      window.removeEventListener('focus', pull);
      window.removeEventListener('online', afresh);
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
    s.pushDue = true;
    runPass(s);
    return;
  }
  s.edits++;
  const { state } = useSyncStatus.getState();
  if (state === 'saved') useSyncStatus.setState({ state: 'saving' });
  if (s.idleTimer !== null) clearTimeout(s.idleTimer);
  s.idleTimer = setTimeout(() => pushNow(s), PUSH_IDLE_MS);
  if (s.maxTimer === null) s.maxTimer = setTimeout(() => pushNow(s), PUSH_MAX_MS);
}

/**
 * The writer's "Sync now": a pass at once, and every picture that failed is tried again in it
 * instead of waiting (3b review I2).
 */
export function syncNow(): void {
  session?.pictureRetries.clear();
  requestSync('now');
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
  syncNow();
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

/** How long syncFirst waits for its pass at most. */
export const SYNC_FIRST_MS = 4_000;

/**
 * One pass now, waited for: for an act that should see what the storage holds before it goes
 * ahead (a note deleted for good: it may have been restored on another device, step 11 T2 review
 * I2). Best effort only. It resolves at once, having asked for nothing, when this book is not the
 * linked book that is open, or is offline or signed out; and after SYNC_FIRST_MS at the latest,
 * whatever the pass is doing (it goes on by itself). It never rejects.
 */
export async function syncFirst(projectId: string): Promise<void> {
  const s = session;
  if (!s || s.stopped || s.linked === false || s.projectId !== projectId) return;
  const { state } = useSyncStatus.getState();
  if (state === 'device' || state === 'offline' || state === 'auth') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  requestSync('now');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, SYNC_FIRST_MS)));
  await Promise.race([whenSyncIdle(), late]).catch((e: unknown) => console.error(e));
  clearTimeout(timer);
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
  s.pushDue = true;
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

/** The scene, story bible entry or card open in the editor, if it belongs to this book. */
function openFileOf(projectId: string, kind: DraftKind): string | null {
  if (kind === 'card') {
    const world = useWorld.getState();
    return world.projectId === projectId ? world.openCardId : null;
  }
  const { manifest, openSceneId, openBibleId } = useProject.getState();
  if (manifest?.id !== projectId) return null;
  return kind === 'bible' ? openBibleId : openSceneId;
}

function syncRow(store: ProjectStore, projectId: string, path: string) {
  return store.syncFile(projectId, path);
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
  s.pushDue = false; // this pass is the push
  const editsBefore = s.edits;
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
    (file.id === openFileOf(projectId, file.kind) || busy(file.id)) && (file.kind === 'bible' || file.kind === 'card' || (await store.isSceneFile(projectId, file.path)));

  // The engine sees the store through this view, so the pass can settle what it does to guarded files.
  const watched: ProjectStore = Object.create(store);
  watched.applyPull = async (pid, path, text, remoteRev, expectedLocalRev) => {
    const file = fileOf(path);
    if (!file) return store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    const before = await syncRow(store, pid, path);
    const baseRev = before?.remoteRev ?? null;
    const applied = await store.applyPull(pid, path, text, remoteRev, expectedLocalRev);
    // Asked after the write, not before it: the writer may open the scene (or type in it) while the
    // text is being written, and the editor then holds the older text it read just before. Left so,
    // their next words would be saved with that older text over the pulled one, and pushed.
    if (!applied || !(await guarded(file))) return applied;
    // The scene's own file arriving while the writer types in it (it had only its twin): there is no
    // earlier revision to make a conflict of, so the typing would replace this text unseen. Keep it.
    if (!before && (file.kind === 'scene' || file.kind === 'script') && busy(file.id)) await store.keepPulledCopy(pid, path, text);
    // At once, not when the pass ends: the editor must never hold older text over a clean pulled row.
    await settleFile(store, projectId, file, baseRev, typedIn);
    return true;
  };
  watched.saveMergedScene = async (pid, path, text, expectedLocalRev, remoteRev) => {
    const file = fileOf(path);
    // A twin beside the scene's own file (F22) is never the editor's: it goes straight to the store.
    if (!file || !(await store.isSceneFile(projectId, path))) return store.saveMergedScene(pid, path, text, expectedLocalRev, remoteRev);
    // Another tab's unsaved words for this scene: leave it for a later pass (they reach the store first).
    if (!typedIn(file.id) && journalHas(projectId, file.id)) return false;
    // Typed in and then left (a pending save for a scene that is not open): the save would overwrite
    // the merged marks, and no card is there to join them into. Wait for the save, then merge.
    if (typedIn(file.id) && file.id !== openFileOf(projectId, 'scene')) return false;
    if (!(await store.saveMergedScene(pid, path, text, expectedLocalRev, remoteRev))) return false;
    // Asked after the save: open before it or opened during it, the card must not stay as it was before the merge.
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
  /**
   * A file of a scene, entry or card removed by the pass (trashed or deleted for good on another
   * device): refused while it is typed in here (the edit is pushed back next pass), else removed by
   * `remove`, and the editor closed if it has the file open.
   */
  const guardRemoval = async (file: OpenableFile, remove: () => Promise<boolean>): Promise<boolean> => {
    const { kind, id } = file;
    const key = `${projectId}/${id}`;
    // Trashed on another device while typed in here: keep it; the edit is pushed back next pass.
    if (busy(id)) return false;
    // Before the delete, and whether or not the scene is open now: the writer may open it while it
    // is being removed, and a keystroke during the delete is then kept (autosave).
    removed.add(key);
    const gone = await remove();
    if (!gone) removed.delete(key);
    // Asked after the delete: open before it or opened during it, the editor must not stay on a file that is gone.
    else if (id === openFileOf(projectId, kind)) {
      if (kind === 'card') useWorld.getState().closeCard(projectId, id);
      else if (kind === 'bible') useProject.getState().closeBibleEntry(projectId, id);
      else useProject.getState().closeScene(projectId, id);
    } else if (!busy(id)) removed.delete(key); // nobody has it: nothing can be typed into it any more
    return gone;
  };
  watched.applyRemoteDelete = async (pid, path, expectedLocalRev) => {
    const file = fileOf(path);
    // A twin beside the scene's own file (F22) is never the editor's: it goes straight to the store.
    if (!file || !(file.kind === 'bible' || file.kind === 'card' || (await store.isSceneFile(projectId, path)))) return store.applyRemoteDelete(pid, path, expectedLocalRev);
    return guardRemoval(file, () => store.applyRemoteDelete(pid, path, expectedLocalRev));
  };
  // A card deleted for good on another device: its text file goes as an entry's does when trashed.
  watched.applyCardRemoved = async (pid, path, expectedLocalRev) => {
    const file = fileOf(path);
    if (!file || file.kind !== 'card') return store.applyCardRemoved(pid, path, expectedLocalRev);
    return guardRemoval(file, () => store.applyCardRemoved(pid, path, expectedLocalRev));
  };

  let result: SyncResult | null = null;
  let failure: unknown = null;
  let pictures: PicturePhase | null = null;
  try {
    // The text pass only; the picture phase is handed over and run apart, after the status is set.
    result = await syncOnce(watched, s.provider, projectId, { deferPictures: (phase) => (pictures = phase) });
  } catch (e) {
    failure = e;
  }

  try {
    // Also for a stopped session: the writer may be back in the book (refreshBook checks which is loaded).
    // A pass that failed after saving a merge carries that merge's clash sentences on the error.
    if ((result && result.pulled + result.pushed + result.conflicts + result.clashes.length > 0) || clashesOf(failure).length) {
      // The book's state, its notes and its world (Rule the World) are read again.
      await useProject.getState().refreshBook(projectId);
      // Word records may have come or gone out with the pass (step 10, F16). Never rejects, and
      // never waited for: a device-only database for statistics cannot hold back the book's sync.
      void useProgress.getState().refresh(projectId);
    }
    closeCardGoneFromBoard(projectId, busy);
    if (s.stopped) return;
    const wasOffline = useSyncStatus.getState().state === 'offline';
    await updateStatus(store, s, result, failure, editsBefore);
    if (s.stopped) return;
    const reached = !failure && result?.outcome === 'ok';
    // Back in reach after being offline (the browser may not have said so): pictures are tried afresh.
    if (reached && wasOffline) s.pictureRetries.clear();
    if (pictures) runPictures(s, pictures);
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
 * The open card went in the trash, or its board did (on another device, by a pass): its panel
 * closes, but only once nothing is being typed in it. Typed words go on to its text file, which a
 * trash leaves where it is, so they are in the trashed card; a later pass closes the panel.
 */
function closeCardGoneFromBoard(projectId: string, busy: (id: string) => boolean): void {
  const { projectId: shown, openCardId, world } = useWorld.getState();
  if (shown !== projectId || openCardId === null || busy(openCardId)) return;
  const card = world.cards.get(openCardId);
  // A card whose board file is not here yet is waiting, not gone (Review Focus 1).
  if (card && !isLive(world, card) && !world.unplaced.includes(card.id)) useWorld.getState().closeCard(projectId, openCardId);
}

/**
 * Runs a pass's picture phase outside the pass chain (step 7, preflight F4): the next text pass
 * never waits for a picture. One phase at a time per session; a phase handed over meanwhile runs
 * when this one ends. A stopped session's phase ends before its next picture.
 */
function runPictures(s: Session, phase: PicturePhase): void {
  if (s.pictures) {
    s.picturesNext = phase;
    return;
  }
  s.pictures = (async () => {
    let next: PicturePhase | null = phase;
    while (next && !s.stopped) {
      s.picturesNext = null;
      const done = await next({ aborted: () => s.stopped, retries: s.pictureRetries });
      if (!s.stopped) await afterPictures(s, done);
      next = s.picturesNext;
    }
  })()
    .catch((e: unknown) => console.error(e))
    .finally(() => {
      s.pictures = null;
      s.picturesNext = null;
    });
}

/** Resolves once no picture phase is running for the open book (tests; nothing in the app waits for pictures). */
export async function whenPicturesIdle(): Promise<void> {
  while (session?.pictures) await session.pictures;
}

/**
 * A picture phase ended: the book's views and the status follow. Pictures change the status in
 * one way only: "saving" becomes "saved" once nothing waits, pictures included, and no pass is
 * due. A picture that failed stays waiting and is tried again by the next pass; it is listed in
 * `pictureProblems` and never makes the book offline.
 */
async function afterPictures(s: Session, done: PictureSyncResult): Promise<void> {
  const store = getStore();
  const changed = done.pulled > 0 || done.manifestChanged;
  if (changed) await useProject.getState().refreshBook(s.projectId);
  const { waiting } = await countWaiting(store, s.projectId);
  if (s.stopped) return;
  const now = useSyncStatus.getState();
  const clashes = [...new Set([...now.clashes, ...done.sentences])];
  let state = now.state;
  const quiet = !s.running && s.idleTimer === null && s.maxTimer === null;
  if (state === 'saving' && waiting === 0 && quiet) state = 'saved';
  if (clashes.length > 0 && (state === 'saved' || state === 'saving')) state = 'attention';
  // The same problems keep the same list, so that views listening for a change see none (review I1).
  const pictureProblems = sameFailures(now.pictureProblems, done.failures) ? now.pictureProblems : done.failures;
  useSyncStatus.setState({ state, waiting, clashes, pictureProblems, pictureChanges: now.pictureChanges + (changed ? 1 : 0) });
  // The picture list was mended, or a second picture kept: project.json has a change to push.
  if (done.manifestChanged) requestSync('now');
}

/** Whether two lists of picture problems say the same, in the same order. */
function sameFailures(a: readonly PictureFailure[], b: readonly PictureFailure[]): boolean {
  return a.length === b.length && a.every((f, i) => f.path === b[i]!.path && f.reason === b[i]!.reason);
}

/**
 * What waits to reach the storage: text files changed or deleted here, and pictures alike. A word
 * record (step 10) is never counted: it is not the writer's text, and one the storage cannot take
 * must neither keep the book "saving" nor ask for a pass every few seconds (T2 review I1); it goes
 * with the next ordinary pass (an edit, the window's focus, the two-minute pull). A share record
 * (step 11) is left out in the same way and for the same reason (T1 review I1).
 */
async function countWaiting(store: ProjectStore, projectId: string): Promise<{ waiting: number; text: number }> {
  const snap = await store.syncSnapshot(projectId);
  const record = (path: string): boolean => isStatsPath(path) || isSharePath(path);
  const text = snap.files.filter((f) => f.dirty && !record(f.path)).length + snap.tombstones.filter((t) => !record(t.path)).length;
  let pictures = 0;
  try {
    const p = await store.pictureSyncSnapshot(projectId);
    pictures = p.files.filter((f) => f.dirty).length + p.tombstones.length;
  } catch (e) {
    console.error(e); // the picture database is out of reach: the text's status goes on without it
  }
  return { waiting: text + pictures, text };
}

/**
 * The pass pulled new text into a guarded scene, story bible entry or card. With no edit from the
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
  if (kind === 'card') {
    const leftover = cardJournalEntry(projectId, id);
    if (leftover) {
      await keepBase();
      await store.writeCard(projectId, leftover.meta, leftover.body, { keep: leftover.keep });
      // As for a scene below: typing during those writes leaves the journal and the editor alone.
      if (typedIn(id)) return;
      const now = cardJournalEntry(projectId, id);
      if (now && sameText(now, leftover)) journalDrop(projectId, id, 'card');
      useWorld.getState().showPulledCard(projectId, id, { meta: leftover.meta, body: leftover.body });
      return;
    }
    // The id is the file name, whatever the front matter says (as readCard does).
    const pulled = parseCardFile(row.text);
    useWorld.getState().showPulledCard(projectId, id, { meta: { ...pulled.meta, id }, body: pulled.body });
    return;
  }
  if (kind === 'bible') {
    const leftover = bibleJournalEntry(projectId, id);
    if (leftover) {
      await keepBase();
      await store.writeBibleEntry(projectId, leftover.meta, leftover.body, { keep: leftover.keep });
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
    await store.writeScene(projectId, leftover.meta, leftover.body, { keep: leftover.keep });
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

/** `editsBefore`: the session's count of changes made here when the pass began. */
async function updateStatus(store: ProjectStore, s: Session, result: SyncResult | null, failure: unknown, editsBefore: number): Promise<void> {
  const { waiting, text } = await countWaiting(store, s.projectId);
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
  // Something was changed while this pass ran (typed and not yet written, or written after the pass
  // had looked), or a push was asked for meanwhile: it is not saved to the storage until that push
  // has gone. A change from before the pass is not counted: the pass has pushed it.
  else if (s.edits !== editsBefore || s.pushDue) state = 'saving';
  else state = 'saved';
  // Open conflicts and unread clashes always need the writer, whatever the pass reported.
  if (conflicts > 0 || clashes.length > 0) state = 'attention';

  useSyncStatus.setState({ state, waiting, clashes, problem, detail });
  // Text left behind by an otherwise good pass (a write that raced another device): try again soon.
  // Pictures alone do not ask for another pass: their phase is about to run, and one that fails
  // waits for the next pass (an edit, the window's focus, coming back online, the two minutes).
  if (state === 'saving' && text > 0) requestSync('edit');
}
