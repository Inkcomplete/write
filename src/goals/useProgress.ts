import { useEffect } from 'react';
import { create } from 'zustand';
import { getStore } from '../app/store';
import { localDay, type Day } from './days';
import { deviceId } from './device';
import { onCounted, onRecord, waitingCounts } from './counter';
import { dailyTotals, statsPath, type StatsFile } from './stats';

// What the screens know of the open book's words (step 10, preflight F16): every device's record
// as last read, this device's as last written, and the words counted here and not yet written, so
// today and the session move at the edit, not at the save. `load` runs when a book is open in this
// tab (the session starts then); `refresh` after a sync pass that changed the book; `today` moves at
// local midnight by a one-minute check, at once at an edit on the new day, and when the writer comes
// back to the tab. Nothing here writes anything.

export const MINUTE_MS = 60_000;

export interface ProgressState {
  /** The open book, or null. */
  projectId: string | null;
  /** The device's local day, moved on by the minute check. */
  today: Day;
  /** Every device's record this device holds, as last read (this device's as last written). */
  files: StatsFile[];
  /** Net words per day over every device, counted-but-unwritten words of this device included; oldest first. */
  totals: Map<Day, number>;
  /** ISO time the book was opened in this tab (the session), or null with no book open. */
  sessionStart: string | null;
  /** Net words counted in this session, on this device. */
  sessionWords: number;
  /** This device's own record cannot be read, so nothing is being counted into it. */
  ownBlocked: boolean;
  /** Records that cannot be read, by path (this device's included). */
  unreadable: string[];
  /** This device's id, once read. */
  device: string | null;
  /** Starts the session for a book and reads its records. Never rejects. */
  load(projectId: string): Promise<void>;
  /** Reads the book's records again (a sync pass changed them). Never rejects. */
  refresh(projectId: string): Promise<void>;
  /** The book is left: stops listening and the minute check. */
  close(projectId: string): void;
}

const initial = {
  projectId: null,
  today: localDay(new Date()),
  files: [] as StatsFile[],
  totals: new Map<Day, number>(),
  sessionStart: null,
  sessionWords: 0,
  ownBlocked: false,
  unreadable: [] as string[],
  device: null,
};

let stops: (() => void)[] = [];
let readToken = 0;

/** The record's totals plus what waits to be written. */
function totalsOf(projectId: string, files: readonly StatsFile[]): Map<Day, number> {
  const days: StatsFile['days'] = {};
  for (const c of waitingCounts(projectId)) days[c.day] = { added: c.added, removed: c.removed };
  return dailyTotals([...files, { formatVersion: 1, device: '', days }]);
}

export const useProgress = create<ProgressState>()((set, get) => {
  const stopAll = () => {
    stops.forEach((stop) => stop());
    stops = [];
  };

  const read = async (projectId: string): Promise<void> => {
    const token = ++readToken;
    try {
      const store = getStore();
      // The records first, from the book's own database; the device id (the Wordict database)
      // after, so a Wordict database that does not answer never holds back the figures.
      const { files, unreadable } = await store.readStats(projectId);
      if (token !== readToken || get().projectId !== projectId) return;
      const known = get().device;
      set({ files, unreadable, totals: totalsOf(projectId, files), ...(known ? { ownBlocked: unreadable.includes(statsPath(known)) } : {}) });
      const device = await deviceId(store);
      if (token !== readToken || get().projectId !== projectId) return;
      set({ device, ownBlocked: unreadable.includes(statsPath(device)) });
    } catch (e) {
      console.error(e);
    }
  };

  return {
    ...initial,

    async load(projectId) {
      stopAll();
      set({ ...initial, projectId, today: localDay(new Date()), sessionStart: new Date().toISOString(), totals: totalsOf(projectId, []) });
      stops.push(
        onCounted((c) => {
          if (c.projectId !== get().projectId) return;
          // An edit on a later day moves today with it (as the promise does), not a minute later.
          set({ sessionWords: get().sessionWords + c.delta, totals: totalsOf(c.projectId, get().files), ...(c.day > get().today ? { today: c.day } : {}) });
        }),
        onRecord((id, result) => {
          if (id !== get().projectId) return;
          if (result.status === 'blocked') set({ ownBlocked: true, totals: totalsOf(id, get().files) });
          else if (result.status === 'written') {
            const files = [...get().files.filter((f) => f.device !== result.file.device), result.file];
            set({ files, ownBlocked: false, totals: totalsOf(id, files) });
          } else set({ totals: totalsOf(id, get().files) });
        }),
      );
      const checkDay = () => {
        const day = localDay(new Date());
        if (day !== get().today) set({ today: day });
      };
      const tick = setInterval(checkDay, MINUTE_MS);
      // A tab asleep or in the background misses its minute checks: look again when the writer is back.
      document.addEventListener('visibilitychange', checkDay);
      window.addEventListener('focus', checkDay);
      stops.push(() => {
        clearInterval(tick);
        document.removeEventListener('visibilitychange', checkDay);
        window.removeEventListener('focus', checkDay);
      });
      await read(projectId);
    },

    async refresh(projectId) {
      if (get().projectId === projectId) await read(projectId);
    },

    close(projectId) {
      if (get().projectId !== projectId) return;
      stopAll();
      readToken++;
      set({ ...initial, today: localDay(new Date()) });
    },
  };
});

/** Today's net words over every device (what the left column and the page show). */
export const todayWords = (s: Pick<ProgressState, 'totals' | 'today'>): number => s.totals.get(s.today) ?? 0;

/** Keeps the book's progress loaded while it is open in this tab (`ready`: its lock held and journal applied). */
export function useProgressFor(projectId: string, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    void useProgress.getState().load(projectId);
    return () => useProgress.getState().close(projectId);
  }, [projectId, ready]);
}
