import { useEffect } from 'react';
import { create } from 'zustand';
import { getStore } from '../app/store';
import type { ProjectStore } from '../store/projectStore';
import { addDays, localDay, type Day } from './days';
import { onBookInput, onCounted } from './counter';
import { countingOn } from './prefs';
import {
  IDLE_MS,
  STOPPED,
  addOwed,
  currentRow,
  endOfDay,
  isKept,
  makePromise,
  missedDays,
  missedRow,
  owed,
  promiseProblem,
  setExcuse as withExcuse,
  settle,
  stopEarly as stopped,
  typed,
  type Clock,
  type Standing,
} from './promise';
import { standingKey, type PromiseRow } from './wordictDb';

// The promise on this device (step 10, preflight section H, F6, F37): a zustand store over the
// pure rules of promise.ts, for the book open in this tab. It listens to the counter's two events
// (any body edit of a scene of the book runs the clock; counted words count towards the words),
// keeps the clock in memory and the rows in the Wordict database. The open row is written at most
// every 10 s while the writer types, on `pagehide` and at every change of state, so a crash loses at
// most 10 s of credit. Nothing here opens, says, sounds or sends anything, and nothing here can
// reach a save: the listeners do their work in memory, and every write is caught and only marks
// `failed` (the chip's `Could not save the promise on this device.`).
//
// Two tabs of one book: only the tab that holds the book (its Web Lock, ProjectView's `ready`)
// mounts this store, so one tab writes a book's rows at a time. Without Web Locks, each write is a
// compare-and-set against the row as this tab last read or wrote it: a row another tab has changed
// or removed meanwhile is taken from the database as it is, never overwritten or added to, and this
// tab's unwritten credit (at most 10 s) is dropped. Credit is never summed across tabs.

/** The open row is written at most this often while the writer types. */
export const WRITE_EVERY_MS = 10_000;
/** How often the store looks for a new day with no edit. */
const DAY_CHECK_MS = 60_000;

export interface PromiseState {
  /** The book open in this tab, or null. */
  projectId: string | null;
  /** The device's local day, moved on at midnight. */
  today: Day;
  /** The book's promises on this device, every day, oldest first (the page's log reads these). */
  rows: PromiseRow[];
  /** Where the clock stands: the last edit and how far its pause has been credited. */
  clock: Clock;
  /** The standing promise (`Promise the same every day`), or null. */
  standing: Standing | null;
  /** A write to this device's database failed (the last one): the chip says so. */
  failed: boolean;
  /** Reads the book's promises, settles days that ended and marks the standing promise's missed days. Never rejects. */
  load(projectId: string): Promise<void>;
  /** The book is left: writes the open row and stops listening. */
  close(projectId: string): void;
  /**
   * A promise for today (section F's `Promise`). False, with nothing made, when counting is off on
   * this device, the promise is out of range (`promiseProblem`), today's promise is still open, or
   * no book is open. `every` makes or replaces the standing promise.
   */
  make(minutes: number | null, words: number | null, every: boolean): Promise<boolean>;
  /** `Log it and stop` / `Stop without an excuse`: today's open promise is broken. False with none open. */
  stopEarly(excuse: string | null): Promise<boolean>;
  /** `Stop promising`: the standing promise ends; its rows stay. */
  stopPromising(): Promise<void>;
  /** `Add an excuse` / `Change the excuse` on a day that got away (a broken or skipped row). */
  setExcuse(id: string, excuse: string | null): Promise<void>;
  /** `Remove from the log`: the row is gone (and its Plotris mark with it). */
  removeDay(id: string): Promise<void>;
  /** `Clear promises and excuses…`: every row of the book on this device and its standing promise. */
  clearAll(): Promise<void>;
  /** Game time added to today's open promise; resolves the ms now owed, or null with none open. Never rejects. */
  addOwed(ms: number): Promise<number | null>;
}

/** The promise the chip shows: today's latest that is not a skipped day, or null. */
export const currentPromise = (s: Pick<PromiseState, 'rows' | 'today'>): PromiseRow | null => currentRow(s.rows, s.today);

const byDay = (a: PromiseRow, b: PromiseRow) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.madeAt < b.madeAt ? -1 : a.madeAt > b.madeAt ? 1 : 0);

const initial = () => ({
  projectId: null as string | null,
  today: localDay(new Date()),
  rows: [] as PromiseRow[],
  clock: STOPPED,
  standing: null as Standing | null,
  failed: false,
});

/** The store the open book was loaded from. */
let bookStore: ProjectStore | null = null;
/** Each row of the open book as this tab last read or wrote it (JSON): the compare-and-set of every write. A new map per load. */
let knownRows = new Map<string, string>();
/** Writes, one after another. */
let queue: Promise<unknown> = Promise.resolve();
let stops: (() => void)[] = [];
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let keptTimer: ReturnType<typeof setTimeout> | null = null;
let loading = 0;

function isStanding(v: unknown): v is Standing {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Record<string, unknown>;
  const n = (x: unknown) => x === null || typeof x === 'number';
  return n(s.minutes) && n(s.words) && typeof s.since === 'string' && typeof s.markedTo === 'string';
}

export const usePromise = create<PromiseState>()((set, get) => {
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job, job);
    queue = run.catch(() => undefined);
    return run;
  };

  const replace = (row: PromiseRow) => set({ rows: get().rows.map((r) => (r.id === row.id ? row : r)) });

  /** Writes rows (compare-and-set) in one transaction. Resolves false, never rejects, when it failed. */
  const write = (projectId: string, rows: PromiseRow[]): Promise<boolean> => {
    const store = bookStore;
    // The rows as this book's load knew them, taken now: a write queued as the book is left (its last
    // seconds of credit) is not compared against the next book's empty map and dropped as "changed".
    const known = knownRows;
    return enqueue(async () => {
      if (!store || !rows.length) return true;
      try {
        // A new row is not made for a book that is gone (deleted while it was open).
        if (rows.some((r) => !known.has(r.id))) await store.loadManifest(projectId);
        const db = store.wordict;
        const theirs = new Map<string, PromiseRow | undefined>();
        await db.transaction('rw', db.promises, async () => {
          for (const row of rows) {
            const stored = await db.promises.get(row.id);
            const was = known.get(row.id);
            const changed = was === undefined ? stored !== undefined : stored === undefined || JSON.stringify(stored) !== was;
            if (changed) theirs.set(row.id, stored);
            else await db.promises.put(row);
          }
        });
        for (const row of rows) if (!theirs.has(row.id)) known.set(row.id, JSON.stringify(row));
        if (theirs.size && get().projectId === projectId && known === knownRows) adopt(theirs);
        if (get().failed && get().projectId === projectId) set({ failed: false });
        return true;
      } catch (e) {
        console.error(e);
        if (get().projectId === projectId) set({ failed: true });
        return false;
      }
    });
  };

  /** Rows another tab changed or removed: taken as they are stored. */
  const adopt = (theirs: Map<string, PromiseRow | undefined>) => {
    const current = currentPromise(get());
    let rows = get().rows;
    for (const [id, stored] of theirs) {
      if (stored) knownRows.set(id, JSON.stringify(stored));
      else knownRows.delete(id);
      rows = stored ? rows.map((r) => (r.id === id ? stored : r)) : rows.filter((r) => r.id !== id);
    }
    set({ rows: [...rows].sort(byDay), ...(current && theirs.has(current.id) ? { clock: STOPPED } : {}) });
  };

  const writeStanding = (projectId: string, standing: Standing | null): Promise<boolean> => {
    const store = bookStore;
    return enqueue(async () => {
      try {
        const db = store!.wordict;
        if (standing) await db.local.put({ key: standingKey(projectId), value: standing });
        else await db.local.delete(standingKey(projectId));
        return true;
      } catch (e) {
        console.error(e);
        if (get().projectId === projectId) set({ failed: true });
        return false;
      }
    });
  };

  const clearTimers = () => {
    if (writeTimer) clearTimeout(writeTimer);
    if (keptTimer) clearTimeout(keptTimer);
    writeTimer = keptTimer = null;
  };

  /** Credits the pause up to `now` and writes today's promise (the 10-second write, `pagehide`, leaving). */
  const flushOpen = (now = Date.now()): Promise<boolean> => {
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = null;
    const { projectId } = get();
    const row = currentPromise(get());
    if (!projectId || !row || (row.state !== 'open' && row.state !== 'kept')) return Promise.resolve(true);
    const s = settle(row, get().clock, now);
    if (s.row !== row) replace(s.row);
    set({ clock: s.clock });
    if (knownRows.get(s.row.id) === JSON.stringify(s.row)) return Promise.resolve(true);
    return write(projectId, [s.row]);
  };

  /** After an edit: the write within 10 s, and a wake-up at the moment the pause would keep the promise. */
  const schedule = (row: PromiseRow) => {
    writeTimer ??= setTimeout(() => void flushOpen(), WRITE_EVERY_MS);
    if (keptTimer) clearTimeout(keptTimer);
    keptTimer = null;
    const left = owed(row);
    if (row.state === 'open' && left.words === 0 && left.ms > 0 && left.ms <= IDLE_MS)
      keptTimer = setTimeout(() => {
        keptTimer = null;
        const now = currentPromise(get());
        if (now?.state === 'open') {
          const s = settle(now, get().clock, Date.now());
          set({ clock: s.clock });
          if (s.row.state !== now.state) {
            replace(s.row);
            void flushOpen();
          }
        }
      }, left.ms);
  };

  /** The day has changed (forwards): yesterday's open promise is settled, the standing promise runs on. */
  const roll = async (projectId: string, now: number): Promise<void> => {
    const day = localDay(new Date(now));
    if (day <= get().today || get().projectId !== projectId) return; // a clock set back keeps today
    clearTimers();
    // Settled as it stood at its last edit: the new day's time is never credited to the old day.
    set({ today: day, clock: STOPPED });
    await settleDays(projectId, now);
  };

  /** Ends open promises of earlier days, marks the standing promise's missed days and makes today's. */
  const settleDays = async (projectId: string, now: number): Promise<void> => {
    const { today, rows: before } = get();
    const ended = before.map((r) => endOfDay(r, today)).filter((r, i) => r !== before[i]);
    let rows = before.map((r) => ended.find((e) => e.id === r.id) ?? r);
    const made: PromiseRow[] = [];
    let standing = get().standing;
    const yesterday = addDays(today, -1);
    const moved = standing !== null && standing.markedTo < yesterday;
    if (standing && moved) {
      // With counting off no promise is offered, so none is missed: the days are passed over.
      if (countingOn()) for (const day of missedDays(standing, rows, today)) made.push(missedRow(projectId, day, standing, now));
      standing = { ...standing, markedTo: yesterday };
    }
    if (standing && countingOn() && standing.since <= today && !rows.some((r) => r.day === today))
      made.push(makePromise(projectId, today, standing.minutes, standing.words, now, true));
    rows = [...rows, ...made].sort(byDay);
    set({ rows, standing });
    const writes: Promise<boolean>[] = [];
    if (ended.length || made.length) writes.push(write(projectId, [...ended, ...made]));
    if (moved) writes.push(writeStanding(projectId, standing));
    await Promise.all(writes);
  };

  const onEdit = (projectId: string, at: number, delta: number) => {
    if (get().projectId !== projectId || loading) return;
    if (localDay(new Date(at)) > get().today) void roll(projectId, at);
    const row = currentPromise(get());
    if (!row) return;
    const t = typed(row, get().clock, at, delta);
    set({ clock: t.clock });
    if (t.row === row) return;
    replace(t.row);
    if (t.row.state !== row.state) void flushOpen(at);
    else schedule(t.row);
  };

  const stopAll = () => {
    stops.forEach((stop) => stop());
    stops = [];
    clearTimers();
  };

  return {
    ...initial(),

    async load(projectId) {
      stopAll();
      const store = getStore();
      // Writes are queued per database: one that never answered does not hold back another.
      if (store !== bookStore) queue = Promise.resolve();
      bookStore = store;
      knownRows = new Map();
      const token = ++loading;
      set({ ...initial(), projectId });
      const onInput = (e: { projectId: string; at: number }) => onEdit(e.projectId, e.at, 0);
      const onPageHide = () => void flushOpen();
      stops.push(
        onBookInput(onInput),
        onCounted((c) => onEdit(c.projectId, c.at, c.delta)),
        () => window.removeEventListener('pagehide', onPageHide),
      );
      window.addEventListener('pagehide', onPageHide);
      const tick = setInterval(() => void roll(projectId, Date.now()), DAY_CHECK_MS);
      stops.push(() => clearInterval(tick));
      try {
        const db = store.wordict;
        const [rows, entry] = await Promise.all([db.promises.where('projectId').equals(projectId).toArray(), db.local.get(standingKey(projectId))]);
        if (token !== loading || get().projectId !== projectId) return;
        for (const r of rows) knownRows.set(r.id, JSON.stringify(r));
        set({ rows: rows.sort(byDay), standing: isStanding(entry?.value) ? entry.value : null, today: localDay(new Date()) });
      } catch (e) {
        console.error(e);
        if (token === loading) set({ failed: true });
      } finally {
        if (token === loading) loading = 0;
      }
      if (get().projectId === projectId) await settleDays(projectId, Date.now());
    },

    close(projectId) {
      if (get().projectId !== projectId) return;
      void flushOpen();
      stopAll();
      loading = 0;
      set(initial());
    },

    async make(minutes, words, every) {
      const { projectId } = get();
      const open = currentPromise(get());
      if (!projectId || loading || !countingOn() || promiseProblem(minutes, words) || open?.state === 'open') return false;
      const now = Date.now();
      await roll(projectId, now);
      const row = makePromise(projectId, get().today, minutes, words, now);
      set({ rows: [...get().rows, row].sort(byDay), clock: STOPPED });
      const writes = [write(projectId, [row])];
      if (every) {
        const old = get().standing;
        const { today } = get();
        const standing: Standing = { minutes, words, since: old?.since ?? today, markedTo: old?.markedTo ?? addDays(today, -1) };
        set({ standing });
        writes.push(writeStanding(projectId, standing));
      }
      await Promise.all(writes);
      return true;
    },

    async stopEarly(excuse) {
      const { projectId } = get();
      const row = currentPromise(get());
      if (!projectId || row?.state !== 'open') return false;
      const now = Date.now();
      const s = settle(row, get().clock, now);
      // The pause just credited may have kept it: then there is nothing to stop.
      const next = isKept(s.row) ? s.row : stopped(s.row, excuse, now);
      clearTimers();
      replace(next);
      set({ clock: s.clock });
      await write(projectId, [next]);
      return next.state === 'broken';
    },

    async stopPromising() {
      const { projectId } = get();
      if (!projectId) return;
      set({ standing: null });
      await writeStanding(projectId, null);
    },

    async setExcuse(id, excuse) {
      const { projectId } = get();
      const row = get().rows.find((r) => r.id === id);
      if (!projectId || !row) return;
      const next = withExcuse(row, excuse);
      if (next === row) return;
      replace(next);
      await write(projectId, [next]);
    },

    async removeDay(id) {
      const { projectId } = get();
      if (!projectId) return;
      set({ rows: get().rows.filter((r) => r.id !== id) });
      knownRows.delete(id);
      const store = bookStore;
      await enqueue(async () => {
        try {
          await store!.wordict.promises.delete(id);
        } catch (e) {
          console.error(e);
          if (get().projectId === projectId) set({ failed: true });
        }
      });
    },

    async clearAll() {
      const { projectId } = get();
      if (!projectId) return;
      clearTimers();
      set({ rows: [], standing: null, clock: STOPPED });
      knownRows = new Map();
      const store = bookStore;
      await enqueue(async () => {
        try {
          const db = store!.wordict;
          await db.transaction('rw', [db.local, db.promises], async () => {
            await db.local.delete(standingKey(projectId));
            await db.promises.where('projectId').equals(projectId).delete();
          });
        } catch (e) {
          console.error(e);
          if (get().projectId === projectId) set({ failed: true });
        }
      });
    },

    async addOwed(ms) {
      const { projectId } = get();
      const row = currentPromise(get());
      if (!projectId || row?.state !== 'open') return null;
      const next = addOwed(row, ms);
      if (next !== row) {
        replace(next);
        await write(projectId, [next]);
      }
      return owed(next).ms;
    },
  };
});

/** Keeps the book's promise loaded while it is open in this tab (`ready`: its lock held and journal applied). */
export function usePromiseFor(projectId: string, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    lastLoad = usePromise.getState().load(projectId);
    return () => usePromise.getState().close(projectId);
  }, [projectId, ready]);
}

let lastLoad: Promise<void> = Promise.resolve();

/** Test-only: resolves once the book view's load and every write started so far have finished. */
export async function promiseSettled(): Promise<void> {
  await lastLoad;
  let seen: Promise<unknown>;
  do {
    seen = queue;
    await seen;
  } while (seen !== queue);
}
