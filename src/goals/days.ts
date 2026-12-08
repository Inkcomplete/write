import { FULL_MONTHS, MONTHS } from '../app/format';

/**
 * A calendar day, `YYYY-MM-DD`, in the zone of the device at the moment something happened
 * (preflight F9). Arithmetic works on the label itself through `Date.UTC`, never on local
 * midnights, so a night the clocks change is one day like any other. To show a day in full,
 * use `formatDay` from `src/app/format.ts`.
 */
export type Day = string;

const SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** The label's year, month (1–12) and day, or null when it is not a real calendar date. */
function parts(day: string): [number, number, number] | null {
  const m = SHAPE.exec(day);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(0);
  t.setUTCFullYear(y, mo - 1, d); // not Date.UTC, which reads years 0–99 as 1900–1999
  // 30 February rolls over into March; a real date comes back unchanged.
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? [y, mo, d] : null;
}

/** Midnight UTC of the label: a whole number of days since 1970, times a day. */
function utc(day: Day): number {
  const p = parts(day);
  if (!p) throw new RangeError(`Not a day: ${day}`);
  const t = new Date(0);
  t.setUTCFullYear(p[0], p[1] - 1, p[2]);
  return t.getTime();
}

function label(ms: number): Day {
  const t = new Date(ms);
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1, 2)}-${pad(t.getUTCDate(), 2)}`;
}

/** The shape `YYYY-MM-DD` and a real calendar date (`2026-02-30` is not). */
export function isDay(s: string): boolean {
  return parts(s) !== null;
}

const DAY_PARTS = { calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' } as const;
/** Formatters for named zones only. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  // The device's own zone is asked for afresh each time: a formatter keeps the zone it was made
  // in, and a writer who travels with the tab open would have days cut at the old zone's midnight.
  if (timeZone === undefined) return new Intl.DateTimeFormat('en-US', DAY_PARTS);
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { ...DAY_PARTS, timeZone });
    formatters.set(timeZone, f);
  }
  return f;
}

/**
 * The day `at` falls on in `timeZone` (this device's zone when left out). Built from the
 * formatter's parts by their type, so no locale's order of fields is relied on.
 */
export function localDay(at: Date, timeZone?: string): Day {
  const f = formatterFor(timeZone);
  const got: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const p of f.formatToParts(at)) got[p.type] = p.value;
  return `${(got.year ?? '').padStart(4, '0')}-${(got.month ?? '').padStart(2, '0')}-${(got.day ?? '').padStart(2, '0')}`;
}

/** The day `n` calendar days after `day` (before it when `n` is negative). */
export function addDays(day: Day, n: number): Day {
  return label(utc(day) + n * MS_PER_DAY);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: Day, to: Day): number {
  return Math.round((utc(to) - utc(from)) / MS_PER_DAY);
}

/** “5 Dec”; nothing for a day that cannot be read. */
export function formatShortDay(day: Day): string {
  const p = parts(day);
  return p ? `${p[2]} ${MONTHS[p[1] - 1]}` : '';
}

/** “March 2041”; nothing for a day that cannot be read. */
export function formatMonth(day: Day): string {
  const p = parts(day);
  return p ? `${FULL_MONTHS[p[1] - 1]} ${p[0]}` : '';
}
