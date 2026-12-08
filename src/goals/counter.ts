import { getStore } from '../app/store';
import { isClaudesChange } from '../history/claudesChange';
import { countWords } from '../project/wordCount';
import type { AddCountedResult, CountedDay, ProjectStore, WriteOptions } from '../store/projectStore';
import { localDay, type Day } from './days';
import { deviceId } from './device';
import { countingOn } from './prefs';

// Words are counted where they are typed (step 10, preflight F4, F14, F15, F35). The draft of the
// open scene tells `DraftWords` of each body edit; the difference in words is kept here, in memory,
// per edit, on the device's local day of the edit, and the listeners are told at once (the
// session, today, the promise clock). Once a save of that scene has been written, `flushCounted`
// hands what that save covers to ProjectStore.addCounted, in a transaction of its own, after the
// save and outside it. Nothing here can make a save fail, wait or change: every function catches
// what it does, and the write of the record is never awaited by the save path (constraint 1).
//
// What is not an edit is not counted, with no list to keep in step: a draft that is loaded (another
// scene, a pull, a restore, a replace, a conflict choice) starts from its own count. Claude's
// changes (isClaudesChange) are not counted, note pages and story bible entries never are, and
// nothing is counted while this device's counting switch is off.

/** Words counted at an edit (never 0). */
export interface Counted {
  projectId: string;
  sceneId: string;
  /** The device's local day at the edit. */
  day: Day;
  /** Words put in (> 0) or taken out (< 0). */
  delta: number;
  /** Time of the edit, ms. */
  at: number;
}

/** Any body edit of a scene of the book (the promise clock runs on these, even when the count does not move). */
export interface BookInput {
  projectId: string;
  sceneId: string;
  at: number;
}

/** An edit counted but not yet in this device's record. */
interface Waiting {
  projectId: string;
  sceneId: string;
  /** The edit's save seq (autosave): a written save of the scene with this seq or later holds it. */
  seq: number;
  day: Day;
  delta: number;
}

let waiting: Waiting[] = [];
/** Taken out of `waiting` for a write that has not finished: still not in the record anyone has read. */
let inFlight: Waiting[] = [];
let flushes = new Set<Promise<void>>();

const countedListeners = new Set<(c: Counted) => void>();
const inputListeners = new Set<(e: BookInput) => void>();
const recordListeners = new Set<(projectId: string, result: AddCountedResult) => void>();

function tell<T>(listeners: Set<(e: T) => void>, e: T): void {
  for (const fn of listeners) {
    try {
      fn(e);
    } catch (err) {
      console.error(err);
    }
  }
}

/** Calls `fn` for each counted edit, as it is made. Returns the way to stop. */
export function onCounted(fn: (c: Counted) => void): () => void {
  countedListeners.add(fn);
  return () => void countedListeners.delete(fn);
}

/** Calls `fn` for each body edit of a scene of the book that would be counted, even one that moves no word. Returns the way to stop. */
export function onBookInput(fn: (e: BookInput) => void): () => void {
  inputListeners.add(fn);
  return () => void inputListeners.delete(fn);
}

/** Calls `fn` each time this device's record was written (with the record as it now stands) or found unreadable. Returns the way to stop. */
export function onRecord(fn: (projectId: string, result: AddCountedResult) => void): () => void {
  recordListeners.add(fn);
  return () => void recordListeners.delete(fn);
}

function tellRecord(projectId: string, result: AddCountedResult): void {
  for (const fn of recordListeners) {
    try {
      fn(projectId, result);
    } catch (e) {
      console.error(e);
    }
  }
}

/**
 * One counted edit of scene `sceneId`: `wordsBefore` → `wordsAfter`, as save `seq` of the scene.
 * Keeps the difference for the record and tells the listeners. Never throws.
 */
export function countedEdit(projectId: string, sceneId: string, wordsBefore: number, wordsAfter: number, seq: number, at: Date = new Date()): void {
  try {
    const t = at.getTime();
    tell(inputListeners, { projectId, sceneId, at: t });
    const delta = wordsAfter - wordsBefore;
    if (delta === 0) return;
    const day = localDay(at);
    waiting.push({ projectId, sceneId, seq, day, delta });
    tell(countedListeners, { projectId, sceneId, day, delta, at: t });
  } catch (e) {
    console.error(e);
  }
}

/** Per day, words put in and taken out, edit by edit, oldest day first. */
function byDay(list: readonly Waiting[]): CountedDay[] {
  const days = new Map<Day, CountedDay>();
  for (const w of list) {
    const d = days.get(w.day) ?? { day: w.day, added: 0, removed: 0 };
    if (w.delta > 0) d.added += w.delta;
    else d.removed -= w.delta;
    days.set(w.day, d);
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** What the book's record does not hold yet: counted here and not yet written (or being written). */
export function waitingCounts(projectId: string): CountedDay[] {
  return byDay([...inFlight, ...waiting].filter((w) => w.projectId === projectId));
}

/**
 * A save of scene `sceneId` was written, as save `seq`: what it holds of the counted edits goes
 * to this device's record. Runs apart from the save and is never awaited by it; resolves (never
 * rejects) once done. On a failure the counts wait for the next save; when the record cannot be
 * read, they are dropped (nothing is counted then, and the page says so).
 */
export function flushCounted(projectId: string, sceneId: string, seq: number): Promise<void> {
  try {
    const taken = waiting.filter((w) => w.projectId === projectId && w.sceneId === sceneId && w.seq <= seq);
    if (!taken.length) return Promise.resolve();
    // The store first: if it cannot be had, nothing has been taken and the counts wait for the next save.
    const store = getStore();
    waiting = waiting.filter((w) => !taken.includes(w));
    inFlight.push(...taken);
    const done = writeCounts(store, projectId, taken).finally(() => flushes.delete(done));
    flushes.add(done);
    return done;
  } catch (e) {
    console.error(e);
    return Promise.resolve();
  }
}

async function writeCounts(store: ProjectStore, projectId: string, taken: Waiting[]): Promise<void> {
  let result: AddCountedResult;
  try {
    result = await store.addCounted(projectId, await deviceId(store), byDay(taken));
  } catch (e) {
    console.error(e);
    inFlight = inFlight.filter((w) => !taken.includes(w));
    waiting = [...taken, ...waiting];
    return;
  }
  inFlight = inFlight.filter((w) => !taken.includes(w));
  tellRecord(projectId, result);
}

/**
 * Words recovered from the unsaved-text journal after a crash or a closed tab (F15): the one place
 * the stored text is the base, because the journal holds what was typed here and never saved.
 * Counted once, on the day of the recovery, straight into the record. Not for a note page, nor
 * for an entry that carried a change that is not typing (Claude's, a restore, a replace), nor
 * while counting is off. Never rejects.
 */
export function countRecovered(
  store: ProjectStore,
  projectId: string,
  meta: { id: string; page?: string },
  storedBody: string,
  body: string,
  keep: WriteOptions['keep'],
): Promise<void> {
  const done = recovered(store, projectId, meta, storedBody, body, keep).finally(() => flushes.delete(done));
  flushes.add(done);
  return done;
}

async function recovered(
  store: ProjectStore,
  projectId: string,
  meta: { id: string; page?: string },
  storedBody: string,
  body: string,
  keep: WriteOptions['keep'],
): Promise<void> {
  try {
    if (keep || meta.page === 'note' || !countingOn()) return;
    // The journal's text holds every edit of the scene this tab still waits to write: recovery
    // counts them now, so a save retried later does not count them again.
    waiting = waiting.filter((w) => !(w.projectId === projectId && w.sceneId === meta.id));
    const delta = countWords(body) - countWords(storedBody);
    if (delta === 0) return;
    const day = localDay(new Date());
    const result = await store.addCounted(projectId, await deviceId(store), [{ day, added: Math.max(0, delta), removed: Math.max(0, -delta) }]);
    tellRecord(projectId, result);
  } catch (e) {
    console.error(e);
  }
}

/**
 * The words of one open draft, kept so that each keystroke costs one count (F4). `edit` is told of
 * each body edit with the draft as it was (`key` changes whenever a draft is loaded) and the new
 * body; it counts the difference when the edit is the writer's in a scene of the book. Never throws.
 */
export class DraftWords {
  private key: string | null = null;
  private words = 0;

  edit(projectId: string, draft: { key: string; meta: { id: string; page?: string }; body: string }, body: string, seq: number): void {
    try {
      if (draft.meta.page === 'note' || !countingOn()) {
        this.key = null;
        return;
      }
      const before = this.key === draft.key ? this.words : countWords(draft.body);
      const after = countWords(body);
      this.key = draft.key;
      this.words = after;
      if (!isClaudesChange()) countedEdit(projectId, draft.meta.id, before, after, seq);
    } catch (e) {
      this.key = null;
      console.error(e);
    }
  }
}

/** Test-only: resolves once every write of counts started so far has finished. */
export async function countsSettled(): Promise<void> {
  while (flushes.size) await Promise.all([...flushes]);
}

/** Test-only: forget what waits to be written. */
export function resetCounter(): void {
  waiting = [];
  inFlight = [];
  flushes = new Set();
}
