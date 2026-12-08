import { addDays, daysBetween, type Day } from './days';
import type { StatsFile } from './stats';

/**
 * The progress arithmetic, pure. Every figure is what preflight section I says it can honestly be:
 * a day before the first day in the record ("counting began") is unknown, not zero, and is left out
 * of averages, the series, the projection and the debt. A day after counting began with no record
 * is a day nothing was written: 0. Past days are judged by today's daily goal (plan D6).
 */

/** A book's goals (F13). Read from `project.json` only through `goalsOf` (T2). */
export interface Goals {
  /** The book's target, in words. */
  target?: number;
  /** The day the book should be done by. */
  deadline?: Day;
  /** Net words a day. */
  daily?: number;
  /** The day the daily goal was last set, changed or its debt cleared; word debt counts from it. */
  dailySince?: Day;
}

/** The first day in the record: the day counting began, as far as the record can tell. */
export function firstDay(totals: ReadonlyMap<Day, number>): Day | null {
  let first: Day | null = null;
  for (const d of totals.keys()) if (first === null || d < first) first = d;
  return first;
}

const valueOf = (totals: ReadonlyMap<Day, number>, day: Day): number => totals.get(day) ?? 0;

/** Net words from `from` to `to`, both included; days with no record add nothing. */
function sumRange(totals: ReadonlyMap<Day, number>, from: Day, to: Day): number {
  let sum = 0;
  for (const [d, n] of totals) if (d >= from && d <= to) sum += n;
  return sum;
}

/**
 * Days in a row that reached the current daily goal, ending today if today has reached it, else
 * ending yesterday (today does not break it). A day with no record stops it. 0 with no daily goal.
 */
export function streak(totals: ReadonlyMap<Day, number>, daily: number | undefined, today: Day): number {
  if (daily === undefined || daily <= 0) return 0;
  const met = (d: Day) => valueOf(totals, d) >= daily;
  let day = met(today) ? today : addDays(today, -1);
  let n = 0;
  while (met(day)) {
    n += 1;
    day = addDays(day, -1);
  }
  return n;
}

export type Pace =
  | { kind: 'no-target' }
  | { kind: 'reached' }
  | { kind: 'no-deadline'; remaining: number }
  | { kind: 'passed'; remaining: number }
  | { kind: 'on'; remaining: number; daysLeft: number; perDay: number };

/**
 * Words a day to finish by the deadline (plan D7). `daysLeft` counts today and the deadline day.
 * `perDay` divides what was left this morning, so it holds still while the writer writes today;
 * after a day of cutting it never asks for less than what is left now over the days left.
 */
export function pace(goals: Goals, bookWords: number, todayTotal: number, today: Day): Pace {
  if (goals.target === undefined) return { kind: 'no-target' };
  const remaining = goals.target - bookWords;
  if (remaining <= 0) return { kind: 'reached' };
  if (goals.deadline === undefined) return { kind: 'no-deadline', remaining };
  const daysLeft = daysBetween(today, goals.deadline) + 1;
  if (daysLeft < 1) return { kind: 'passed', remaining };
  const fromMorning = Math.ceil((goals.target - (bookWords - todayTotal)) / daysLeft);
  return { kind: 'on', remaining, daysLeft, perDay: Math.max(fromMorning, Math.ceil(remaining / daysLeft)) };
}

/** One day of the chart and table. `total` is null before counting began; `met` is null then and with no daily goal. */
export interface SeriesDay {
  day: Day;
  total: number | null;
  met: boolean | null;
}

/** The last `length` days ending today, oldest first. */
export function series(totals: ReadonlyMap<Day, number>, daily: number | undefined, today: Day, length: 14 | 30 | 90): SeriesDay[] {
  const first = firstDay(totals);
  const out: SeriesDay[] = [];
  for (let i = length - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    const total = first !== null && day >= first ? valueOf(totals, day) : null;
    out.push({ day, total, met: total === null || daily === undefined ? null : total >= daily });
  }
  return out;
}

export interface Summary {
  /** Net words over the known days. */
  sum: number;
  /** `sum` over the known days, to the nearest word; 0 with none. */
  average: number;
  /** Days in the range since counting began (all of them when it began before the range). */
  known: number;
  /** True when some days of the range are before counting began: say “since counting began”. */
  sinceStart: boolean;
  /** Known days that reached today's daily goal. */
  metDays: number;
  /** The highest known day, the latest of equal ones; null with none. */
  best: SeriesDay | null;
}

export function summary(days: readonly SeriesDay[]): Summary {
  let sum = 0;
  let known = 0;
  let metDays = 0;
  let best: SeriesDay | null = null;
  for (const d of days) {
    if (d.total === null) continue;
    known += 1;
    sum += d.total;
    if (d.met) metDays += 1;
    if (best === null || best.total === null || d.total >= best.total) best = d;
  }
  return { sum, average: known === 0 ? 0 : Math.round(sum / known), known, sinceStart: known < days.length, metDays, best };
}

// The un-progress numbers (BRANDING.md, preflight F5, F20), each as honest as section I allows.

/** Days from the last day any device added a word to today (0 for today or a later day by another clock); null if no word was ever added. */
export function daysSinceLastWord(files: readonly StatsFile[], today: Day): { days: number; last: Day } | null {
  let last: Day | null = null;
  for (const f of files) for (const [d, n] of Object.entries(f.days)) if (n.added > 0 && (last === null || d > last)) last = d;
  return last === null ? null : { days: Math.max(0, daysBetween(last, today)), last };
}

export type LoreRatio =
  | { kind: 'no-book'; lore: number; book: number }
  | { kind: 'no-lore'; lore: number; book: number }
  /** `ratio` book words to one of lore: “1 : ratio”. */
  | { kind: 'book'; lore: number; book: number; ratio: number }
  /** Sideworld is larger: `ratio` lore words to one of book, “ratio : 1”. */
  | { kind: 'lore'; lore: number; book: number; ratio: number };

/** Words in Sideworld against words in the book, as they stand now. */
export function loreRatio(loreWords: number, bookWords: number): LoreRatio {
  if (bookWords <= 0) return { kind: 'no-book', lore: loreWords, book: bookWords };
  if (loreWords <= 0) return { kind: 'no-lore', lore: loreWords, book: bookWords };
  return loreWords > bookWords
    ? { kind: 'lore', lore: loreWords, book: bookWords, ratio: loreWords / bookWords }
    : { kind: 'book', lore: loreWords, book: bookWords, ratio: bookWords / loreWords };
}

export type Finish =
  | { kind: 'no-target' }
  | { kind: 'reached' }
  | { kind: 'too-early' }
  /** The mean over `days` was 0 or below. */
  | { kind: 'never'; days: number; mean: number }
  /** At the mean of the last `days` days, the target is reached on `day`. */
  | { kind: 'on'; day: Day; days: number };

const PACE_WINDOW = 30;
const PACE_MIN_DAYS = 7;

/**
 * When the book reaches its target at the mean net words a day of the 30 days ending yesterday
 * (fewer when counting began later; under 7 is too early to say).
 */
export function projectedFinish(goals: Goals, bookWords: number, totals: ReadonlyMap<Day, number>, today: Day): Finish {
  if (goals.target === undefined) return { kind: 'no-target' };
  const remaining = goals.target - bookWords;
  if (remaining <= 0) return { kind: 'reached' };
  const first = firstDay(totals);
  if (first === null) return { kind: 'too-early' };
  const yesterday = addDays(today, -1);
  const windowStart = addDays(today, -PACE_WINDOW);
  const from = first > windowStart ? first : windowStart;
  const days = daysBetween(from, yesterday) + 1;
  if (days < PACE_MIN_DAYS) return { kind: 'too-early' };
  const mean = sumRange(totals, from, yesterday) / days;
  if (mean <= 0) return { kind: 'never', days, mean };
  return { kind: 'on', day: addDays(today, Math.ceil(remaining / mean)), days };
}

function sumCounter(files: readonly StatsFile[], which: 'added' | 'removed', range?: { from?: Day; to?: Day }): number {
  let sum = 0;
  for (const f of files) {
    for (const [d, n] of Object.entries(f.days)) {
      if ((range?.from === undefined || d >= range.from) && (range?.to === undefined || d <= range.to)) sum += n[which];
    }
  }
  return sum;
}

/** Words taken out, edit by edit, over all files; within `range` (both ends included) when given. */
export function darlings(files: readonly StatsFile[], range?: { from?: Day; to?: Day }): number {
  return sumCounter(files, 'removed', range);
}

/** Words put in, edit by edit, over all files; within `range` (both ends included) when given. */
export function wordsAdded(files: readonly StatsFile[], range?: { from?: Day; to?: Day }): number {
  return sumCounter(files, 'added', range);
}

/**
 * What the daily goal has asked for since it was set (or since counting began, whichever is later)
 * up to yesterday, less the net words written then; never below 0. Today is not yet owed. `since`
 * is the first day counted. Null with no daily goal.
 */
export function wordDebt(goals: Goals, totals: ReadonlyMap<Day, number>, today: Day): { words: number; since: Day } | null {
  if (goals.daily === undefined) return null;
  const first = firstDay(totals);
  const since = goals.dailySince !== undefined && (first === null || goals.dailySince > first) ? goals.dailySince : (first ?? today);
  const yesterday = addDays(today, -1);
  if (first === null || since > yesterday) return { words: 0, since };
  const days = daysBetween(since, yesterday) + 1;
  return { words: Math.max(0, goals.daily * days - sumRange(totals, since, yesterday)), since };
}

/** One day of time in use on this device (F21), in ms. Only the two places the share compares are read. */
export interface PlaceTimeDay {
  day: Day;
  book: number;
  notes: number;
}

/** Time in notes against time in the book, from the first day timed; null with nothing timed. */
export function placeShare(rows: readonly PlaceTimeDay[]): { notesMs: number; bookMs: number; since: Day } | null {
  if (rows.length === 0) return null;
  let notesMs = 0;
  let bookMs = 0;
  let since = rows[0]!.day;
  for (const r of rows) {
    notesMs += r.notes;
    bookMs += r.book;
    if (r.day < since) since = r.day;
  }
  return { notesMs, bookMs, since };
}
