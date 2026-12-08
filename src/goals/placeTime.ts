import { useEffect, useRef } from 'react';
import { getStore } from '../app/store';
import type { ProjectStore } from '../store/projectStore';
import { localDay, type Day } from './days';
import { countingOn } from './prefs';
import { IDLE_MS } from './promise';
import type { TimeRow, WordictDb } from './wordictDb';

// Time by place (step 10, preflight F21): while a book is open and the page is visible, each key
// or pointer press credits the time since the one before, at most a minute, to the place the
// writer is in. Kept per book and day in the Wordict database's `time` table, written at most once
// a minute and on `pagehide`; this device only. No key is recorded, only that one was pressed.
// Off when counting is off. Nothing here can reach a save: the listeners add to memory, and the
// writes are caught.

export type Place = 'book' | 'notes' | 'sideworld' | 'planning' | 'game';
export const PLACES: readonly Place[] = ['book', 'notes', 'sideworld', 'planning', 'game'];
/** What waits in memory is written at most this often. */
export const PLACE_WRITE_MS = 60_000;

/** The time a press at `now` credits: the time since the last press, at most a minute; 0 with none, or with the clock set back. */
export function placeCredit(lastAt: number | null, now: number): number {
  return lastAt === null ? 0 : Math.max(0, Math.min(now - lastAt, IDLE_MS));
}

/** A day's row with `ms` more in `place` (a new row when there is none). */
export function withTime(row: TimeRow | undefined, projectId: string, day: Day, place: Place, ms: number): TimeRow {
  const base: TimeRow = row ?? { projectId, day, book: 0, notes: 0, sideworld: 0, planning: 0, game: 0 };
  return { ...base, [place]: (base[place] ?? 0) + ms };
}

/** Adds time to the book's rows, in one transaction. Rejects when the database does. */
export async function addPlaceTime(db: WordictDb, projectId: string, adds: readonly { day: Day; place: Place; ms: number }[]): Promise<void> {
  if (!adds.length) return;
  await db.transaction('rw', db.time, async () => {
    const rows = new Map<Day, TimeRow | undefined>();
    for (const a of adds) {
      if (!rows.has(a.day)) rows.set(a.day, await db.time.get([projectId, a.day]));
      rows.set(a.day, withTime(rows.get(a.day), projectId, a.day, a.place, a.ms));
    }
    await db.time.bulkPut([...rows.values()] as TimeRow[]);
  });
}

/** The book's time rows on this device, oldest day first, with what waits in memory added. Never rejects (no rows on a failure). */
export async function readPlaceTime(projectId: string, store: ProjectStore = getStore()): Promise<TimeRow[]> {
  let rows: TimeRow[] = [];
  try {
    rows = await store.wordict.time.where('projectId').equals(projectId).toArray();
  } catch (e) {
    console.error(e);
  }
  const byDay = new Map(rows.map((r) => [r.day, r]));
  for (const a of recorder?.projectId === projectId ? recorder.waiting : []) byDay.set(a.day, withTime(byDay.get(a.day), projectId, a.day, a.place, a.ms));
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

interface Recorder {
  projectId: string;
  waiting: { day: Day; place: Place; ms: number }[];
  flush(): Promise<void>;
  stop(): Promise<void>;
}

let recorder: Recorder | null = null;
let writes: Promise<void> = Promise.resolve();

// The Plotris game holds the recorder while its dialog is open: its time goes to `game` through
// addOwedTime (src/goals/plotris.ts), so no press in it is credited here, and neither is the time
// up to the first press after it (decisions/plotris-game.md).
let holds = 0;
/** Counts holds ever taken, so a recorder can tell one came and went between two presses. */
let holdsTaken = 0;

/** Stops crediting presses until the returned release is called (once; later calls do nothing). */
export function holdPlaceTime(): () => void {
  holds++;
  holdsTaken++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
  };
}

/**
 * Starts recording for a book: `place` says where the writer is at each press (null: nowhere that
 * is timed). Returns the recorder; `stop` writes what waits and stops listening. One at a time.
 */
export function recordPlaceTime(projectId: string, place: () => Place | null, store: ProjectStore = getStore()): Recorder {
  void recorder?.stop();
  let lastAt: number | null = null;
  let holdsSeen = holdsTaken;
  const waiting: Recorder['waiting'] = [];

  const onPress = () => {
    try {
      const now = Date.now();
      if (holdsSeen !== holdsTaken) lastAt = null; // a hold came (and maybe went) since the last press
      holdsSeen = holdsTaken;
      if (holds > 0 || document.visibilityState === 'hidden' || !countingOn()) {
        lastAt = null;
        return;
      }
      const ms = placeCredit(lastAt, now);
      lastAt = now;
      const where = place();
      if (!ms || !where) return;
      const day = localDay(new Date(now));
      const same = waiting.find((w) => w.day === day && w.place === where);
      if (same) same.ms += ms;
      else waiting.push({ day, place: where, ms });
    } catch (e) {
      console.error(e);
    }
  };

  const flush = (): Promise<void> => {
    const taken = waiting.splice(0);
    if (!taken.length) return writes;
    writes = writes.then(async () => {
      try {
        await store.loadManifest(projectId); // no rows for a book that is gone
        await addPlaceTime(store.wordict, projectId, taken);
      } catch (e) {
        // Not written: it waits for the next try, unless the book is gone.
        if ((e as Error)?.name !== 'NotFoundError') waiting.unshift(...taken);
        console.error(e);
      }
    });
    return writes;
  };

  const onHidden = () => {
    if (document.visibilityState === 'hidden') {
      lastAt = null; // time away from the page is never credited
      void flush();
    }
  };
  const onPageHide = () => void flush();
  document.addEventListener('keydown', onPress, true);
  document.addEventListener('pointerdown', onPress, true);
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', onPageHide);
  const timer = setInterval(() => void flush(), PLACE_WRITE_MS);

  const self: Recorder = {
    projectId,
    waiting,
    flush,
    stop() {
      document.removeEventListener('keydown', onPress, true);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
      clearInterval(timer);
      if (recorder === self) recorder = null;
      return flush();
    },
  };
  recorder = self;
  return self;
}

/** Records time by place while the book is open in this tab (`ready`: its lock held). `place` is read at each press. */
export function usePlaceTimeFor(projectId: string, ready: boolean, place: Place | null): void {
  const where = useRef(place);
  where.current = place;
  useEffect(() => {
    if (!ready) return;
    const r = recordPlaceTime(projectId, () => where.current);
    return () => void r.stop();
  }, [projectId, ready]);
}

/** Test-only: resolves once every write started so far has finished. */
export async function placeTimeSettled(): Promise<void> {
  let seen: Promise<void>;
  do {
    seen = writes;
    await seen;
  } while (seen !== writes);
}
