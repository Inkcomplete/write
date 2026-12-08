// The best score on this device (`localStorage`, never synced, never in the book). Reading and
// writing never throw: in private mode the best simply is not kept.
export const BEST_KEY = 'inkcomplete.plotris.best';

/** The best score kept on this device, or null for none (or nothing readable). */
export function readBest(): number | null {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (raw === null || !/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  } catch {
    return null;
  }
}

/** Keeps `score` if it beats the best; a game of no words is no best. Returns the best now (null for none). */
export function saveBest(score: number): number | null {
  const best = readBest();
  if (score <= 0 || (best !== null && score <= best)) return best;
  try {
    localStorage.setItem(BEST_KEY, String(score));
  } catch {
    // Not kept (private mode, storage full): the game goes on, the best shows for now.
  }
  return score;
}
