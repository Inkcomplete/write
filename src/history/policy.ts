// When a version is kept while writing, and which old ones are thinned out (step 8, plan D2 and D4
// with preflight F2, F23, F24). Pure: no database, no clock of its own.

/** The writing rule (F2): a version of an item at most every ten minutes of changes. */
export const WRITING_GAP_MS = 10 * 60_000;
/** project.json (F24): at most one version an hour. */
export const MANIFEST_GAP_MS = 60 * 60_000;
/** Claude's changes (F11): at most one `assistant` version per item a minute. */
export const ASSISTANT_GAP_MS = 60_000;

/** A book's history is kept under 50 MB of text, not counting the versions the writer chose to keep (F23). */
export const HISTORY_CAP_BYTES = 50_000_000;

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * Whether to keep the stored text before a change, given when the item last had a version kept.
 * A time after `now` (a clock that was ahead) counts as now, so it never makes every save keep a
 * version; `History.lastKept` gives the time this session knows for such a version instead.
 */
export function shouldKeepWhileWriting(lastKeptAt: Date | null, now: Date, gapMs = WRITING_GAP_MS): boolean {
  if (!lastKeptAt) return true;
  return now.getTime() - Math.min(lastKeptAt.getTime(), now.getTime()) >= gapMs;
}

/** What thinning needs to know of a version. */
export interface ThinCandidate {
  id: string;
  itemId: string;
  /** ISO time it was kept. */
  at: string;
  bytes: number;
  marked: boolean;
}

/**
 * The band a version of age `age` falls in, with the bucket that keeps one version: none for the
 * last 24 hours (everything stays), then hours until 7 days, days until 30 days, weeks after that.
 * Buckets are fixed in time (not counted from now), so a version that stays at one thinning stays
 * at the next until it moves to a coarser band.
 */
function bucketOf(atMs: number, age: number): string | null {
  if (age < DAY) return null;
  if (age < 7 * DAY) return `h${Math.floor(atMs / HOUR)}`;
  if (age < 30 * DAY) return `d${Math.floor(atMs / DAY)}`;
  return `w${Math.floor(atMs / WEEK)}`;
}

/**
 * The ids of the versions to remove from one book's history, in the order they go (F23):
 * 1. Kept (`marked`) versions are never returned.
 * 2. Bands (D4), per item: everything from the last 24 hours; one per hour until 7 days; one per day
 *    until 30 days; one per week after that. The newest in each bucket stays, and the newest
 *    version of each item always stays.
 * 3. Then, while the book's unmarked versions pass `capBytes` (kept ones are neither counted nor
 *    removed): unmarked versions oldest first, the newest version of an item only after every older one.
 */
export function toThin(versions: readonly ThinCandidate[], now: Date, capBytes: number): string[] {
  const nowMs = now.getTime();
  const byAge = [...versions].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)); // newest first
  const newestOfItem = new Set<string>();
  const seenItem = new Set<string>();
  const seenBucket = new Set<string>();
  const gone: string[] = [];
  const goneSet = new Set<string>();
  for (const v of byAge) {
    const first = !seenItem.has(v.itemId);
    seenItem.add(v.itemId);
    if (first) newestOfItem.add(v.id);
    const atMs = Date.parse(v.at);
    const bucket = bucketOf(atMs, nowMs - atMs);
    if (bucket === null) continue;
    const key = `${v.itemId}\u0000${bucket}`;
    const firstInBucket = !seenBucket.has(key);
    seenBucket.add(key);
    if (first || firstInBucket || v.marked) continue;
    gone.push(v.id);
    goneSet.add(v.id);
  }
  // The bands' removals were found newest first; they go oldest first like the cap's.
  gone.reverse();

  let total = 0;
  for (const v of versions) if (!v.marked && !goneSet.has(v.id)) total += v.bytes;
  if (total <= capBytes) return gone;
  const oldestFirst = byAge.filter((v) => !v.marked && !goneSet.has(v.id)).reverse();
  const order = [...oldestFirst.filter((v) => !newestOfItem.has(v.id)), ...oldestFirst.filter((v) => newestOfItem.has(v.id))];
  for (const v of order) {
    if (total <= capBytes) break;
    gone.push(v.id);
    total -= v.bytes;
  }
  return gone;
}
