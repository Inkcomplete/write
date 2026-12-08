import { getStore } from '../app/store';
import type { ProjectStore } from '../store/projectStore';
import { localDay } from './days';
import { addPlaceTime } from './placeTime';
import { addOwed, currentRow, handicapLevel, owed } from './promise';
import { usePromise } from './usePromise';

// The Plotris hooks (step 10, preflight section H, G13): stored facts and tested functions for the
// easter-egg game built after step 11. Nothing calls them in step 10. The game's time is added to
// what today's open promise owes and to the day's `game` time; broken promises of the last seven
// days leave a mark the game reads as a handicap. No kept/broken tally is shown anywhere (G14).

/**
 * Time spent in the game is added to today's open promise and to the day's `game` time. Resolves
 * the ms now owed, or null with no open promise. Never rejects (null when the database fails).
 */
export async function addOwedTime(projectId: string, ms: number, store: ProjectStore = getStore(), now: number = Date.now()): Promise<number | null> {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const day = localDay(new Date(now));
  try {
    await addPlaceTime(store.wordict, projectId, [{ day, place: 'game', ms: Math.round(ms) }]);
  } catch (e) {
    console.error(e);
  }
  // The book open in this tab: through its store, so the clock in memory and the row agree.
  if (usePromise.getState().projectId === projectId) return usePromise.getState().addOwed(ms);
  try {
    const db = store.wordict;
    return await db.transaction('rw', db.promises, async () => {
      const row = currentRow(await db.promises.where('[projectId+day]').equals([projectId, day]).toArray(), day);
      if (row?.state !== 'open') return null;
      const next = addOwed(row, ms);
      await db.promises.put(next);
      return owed(next).ms;
    });
  } catch (e) {
    console.error(e);
    return null;
  }
}

/** The mark broken promises leave: 0 (none in the last 7 days) to 3. The game reads it as a handicap. Never rejects (0 when the database fails). */
export async function plotrisHandicap(projectId: string, store: ProjectStore = getStore(), now: number = Date.now()): Promise<0 | 1 | 2 | 3> {
  try {
    return handicapLevel(await store.wordict.promises.where('projectId').equals(projectId).toArray(), localDay(new Date(now)));
  } catch (e) {
    console.error(e);
    return 0;
  }
}
