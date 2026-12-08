import { isDay, type Day } from './days';

/**
 * The word record (plan D3, preflight F4, F10–F12): one file per device, `stats/<deviceId>.json`,
 * written by that device alone. Each day holds two counters that only grow: words added and words
 * taken out, edit by edit. A day's total is the sum over files of `added − removed`.
 */
export interface DayCount {
  added: number;
  removed: number;
}

export interface StatsFile {
  formatVersion: 1;
  device: string;
  days: Record<Day, DayCount>;
  /** Top-level keys this build does not know, kept and written back after `days`. */
  extra?: Record<string, unknown>;
}

export class InvalidStatsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidStatsError';
  }
}

export const STATS_DIR = 'stats/';

/**
 * No record is read past this many characters: a day is one line of about fifty, so this is some
 * fifty years of days. A larger file (from a zip or from the storage) is not a record this app
 * wrote; it is treated as unreadable instead of being parsed whenever a screen asks (T2 review M2).
 */
export const MAX_STATS_CHARS = 1_000_000;

/** The one grammar of a record's path (F10); the group is the device id. */
export const STATS_PATH_RE = /^stats\/([a-z0-9]{12})\.json$/;

export const statsPath = (deviceId: string): string => `${STATS_DIR}${deviceId}.json`;

/** The device a record's path names, or null for any other path. */
export function deviceOfStatsPath(path: string): string | null {
  return STATS_PATH_RE.exec(path)?.[1] ?? null;
}

export const emptyStats = (device: string): StatsFile => ({ formatVersion: 1, device, days: {} });

const KNOWN = new Set(['formatVersion', 'device', 'days']);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCounter = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function sortedDays(days: Record<Day, DayCount>): Record<Day, DayCount> {
  return Object.fromEntries(Object.entries(days).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Reads a record. Throws `InvalidStatsError` for text that is too large to be one, not JSON, not an
 * object, not `formatVersion` 1, or without a device or a `days` object. A day whose key is not a
 * real date, or whose counters are not whole numbers ≥ 0, is left out (and so out of every total).
 *
 * A later format must say so with a number above 1 in `formatVersion`: that is the one mark by
 * which this version knows to leave a record alone (the sync engine's `readRecord`). A record
 * marked any other way reads as rubbish here and may be written over by a readable copy.
 */
export function parseStats(text: string): StatsFile {
  if (text.length > MAX_STATS_CHARS) throw new InvalidStatsError('The word record is too large.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new InvalidStatsError('The word record is not valid JSON.');
  }
  if (!isObject(raw)) throw new InvalidStatsError('The word record is not an object.');
  if (raw.formatVersion !== 1) throw new InvalidStatsError('The word record has an unknown format version.');
  if (typeof raw.device !== 'string' || raw.device === '') throw new InvalidStatsError('The word record names no device.');
  if (!isObject(raw.days)) throw new InvalidStatsError('The word record has no days.');
  const days = Object.entries(raw.days).filter(
    (e): e is [Day, DayCount] => isDay(e[0]) && isObject(e[1]) && isCounter(e[1].added) && isCounter(e[1].removed),
  );
  const extra = Object.entries(raw).filter(([k]) => !KNOWN.has(k));
  const f: StatsFile = {
    formatVersion: 1,
    device: raw.device,
    days: sortedDays(Object.fromEntries(days.map(([d, n]) => [d, { added: n.added, removed: n.removed }]))),
  };
  if (extra.length > 0) f.extra = Object.fromEntries(extra);
  return f;
}

/**
 * The file as it is written: keys in this order, days sorted with each day on one line (so a file
 * in a folder or a Git repository changes by one line a day), two-space indent, one trailing newline.
 */
export function serializeStats(f: StatsFile): string {
  const days = Object.entries(sortedDays(f.days)).map(([d, n]) => `    ${JSON.stringify(d)}: { "added": ${n.added}, "removed": ${n.removed} }`);
  const lines = ['{', '  "formatVersion": 1,', `  "device": ${JSON.stringify(f.device)},`];
  lines.push(days.length === 0 ? '  "days": {}' : `  "days": {\n${days.join(',\n')}\n  }`);
  const extra = Object.entries(f.extra ?? {}).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v, null, 2).replace(/\n/g, '\n  ')}`);
  return `${[lines.slice(0, 3).join('\n'), [lines[3], ...extra].join(',\n')].join('\n')}\n}\n`;
}

/** One edit's words: a positive delta goes to `added`, a negative one to `removed`. 0 returns `f` itself. */
export function recordDelta(f: StatsFile, day: Day, delta: number): StatsFile {
  if (delta === 0) return f;
  const was = f.days[day] ?? { added: 0, removed: 0 };
  const now = delta > 0 ? { added: was.added + delta, removed: was.removed } : { added: was.added, removed: was.removed - delta };
  return { ...f, days: sortedDays({ ...f.days, [day]: now }) };
}

/**
 * Two copies of one device's file (D3, F12): per day the larger `added` and the larger `removed`,
 * so no counter goes down and no day is counted twice. `a`'s device is kept, and its unknown keys
 * win a clash with `b`'s and come first, in `a`'s order. An unknown key is never dropped by a
 * merge, so the removal of one cannot travel: a device that still holds it puts it back.
 */
export function mergeSameDevice(a: StatsFile, b: StatsFile): StatsFile {
  const days: Record<Day, DayCount> = { ...b.days };
  for (const [d, n] of Object.entries(a.days)) {
    const o = days[d];
    days[d] = o ? { added: Math.max(n.added, o.added), removed: Math.max(n.removed, o.removed) } : n;
  }
  const f: StatsFile = { formatVersion: 1, device: a.device, days: sortedDays(days) };
  // `a`'s keys first, in `a`'s order, then those only `b` has: the merge with the storage's copy as
  // `a` then serializes as the storage's own text when nothing else differs, so two devices holding
  // the same keys in two orders settle instead of pushing back and forth (T2 review I2).
  if (a.extra || b.extra) f.extra = { ...a.extra, ...Object.fromEntries(Object.entries(b.extra ?? {}).filter(([k]) => !(a.extra && Object.hasOwn(a.extra, k)))) };
  return f;
}

/** Each day's net words over all the files given (`added − removed`, summed), oldest day first. */
export function dailyTotals(files: readonly StatsFile[]): Map<Day, number> {
  const sums = new Map<Day, number>();
  for (const f of files) for (const [d, n] of Object.entries(f.days)) sums.set(d, (sums.get(d) ?? 0) + n.added - n.removed);
  return new Map([...sums.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
