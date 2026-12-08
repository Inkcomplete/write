import { formatWords, plural } from '../app/format';
import { newId } from '../project/ids';
import { addDays, type Day } from './days';
import type { PromiseRow } from './wordictDb';

// The promise's rules (step 10, preflight section H, F6, F37). The writer promises a stretch of
// writing for today: a time, a number of words, or both. The clock is arithmetic on timestamps and
// runs only while they type: each edit credits the time since the one before, at most a minute,
// so a pause, a throttled tab or a device asleep for hours credits a minute at most. Every function
// is pure: the time is an argument (nothing here reads the clock) and a row is never changed in
// place. Nothing here opens, says or sends anything; the store (usePromise.ts) keeps the rows on
// this device and the chip shows them.

/** A pause up to this long still counts as typing. */
export const IDLE_MS = 60_000;
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 480;
export const MAX_WORDS = 100_000;
/** An excuse is kept trimmed, at most this many characters. */
export const EXCUSE_MAX = 120;
/** A standing promise marks at most this many missed days before today. */
export const MISSED_MAX = 14;
/** The Plotris mark looks at the seven days ending today. */
export const HANDICAP_DAYS = 7;
/** The ready-made excuses of `Stopping early` (section F). */
export const EXCUSES = ['Research', 'The cat', 'Needed a snack'] as const;

/**
 * Where the clock stands between edits, kept beside the row (in memory, never stored):
 * `lastInputAt` is the last edit; `creditedTo` is how far its pause has already been credited, so
 * crediting the pause early (a write, a kept promise) never credits the same moment twice.
 */
export interface Clock {
  lastInputAt: number | null;
  creditedTo: number | null;
}

/** No edit yet: the clock does not run until the first one. */
export const STOPPED: Clock = { lastInputAt: null, creditedTo: null };

/** The standing promise (`Promise the same every day`), kept in `local` under `standingKey`. */
export interface Standing {
  minutes: number | null;
  words: number | null;
  /** The day it was first made. */
  since: Day;
  /** The last day already looked at for a missed promise. */
  markedTo: Day;
}

/** What is wrong with a promise: `minutes` or `words` out of range, or `empty` (neither given). */
export type PromiseProblem = 'minutes' | 'words' | 'empty';

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export function promiseProblem(minutes: number | null, words: number | null): PromiseProblem | null {
  if (minutes !== null && !whole(minutes, MIN_MINUTES, MAX_MINUTES)) return 'minutes';
  if (words !== null && !whole(words, 1, MAX_WORDS)) return 'words';
  if (minutes === null && words === null) return 'empty';
  return null;
}

/** A new, open promise for `day`, made at `now`. Throws a RangeError for a promise `promiseProblem` refuses. */
export function makePromise(projectId: string, day: Day, minutes: number | null, words: number | null, now: number, standing = false, id = newId()): PromiseRow {
  const problem = promiseProblem(minutes, words);
  if (problem) throw new RangeError(`Not a promise: ${problem}`);
  return {
    id,
    projectId,
    day,
    madeAt: new Date(now).toISOString(),
    minutes,
    words,
    typedMs: 0,
    wordsDone: 0,
    owedMs: 0,
    overtimeMs: 0,
    state: 'open',
    endedAt: null,
    excuse: null,
    standing,
  };
}

/** The typing time a promise asks for (its minutes plus any game time owed), or null with no time promised. */
const timeNeeded = (row: PromiseRow): number | null => (row.minutes === null ? null : row.minutes * 60_000 + row.owedMs);
const wordsMet = (row: PromiseRow): boolean => row.words === null || row.wordsDone >= row.words;

/** The time promised has been served and the words written. */
export function isKept(row: PromiseRow): boolean {
  const need = timeNeeded(row);
  return (need === null || row.typedMs >= need) && wordsMet(row);
}

/**
 * The pause not yet credited at `now`: from the later of the last edit, what was already credited
 * and the moment the promise was made, to the earlier of `now` and a minute after the last edit.
 * Never below 0, so a clock set backwards credits nothing.
 */
function pending(row: PromiseRow, clock: Clock, now: number): number {
  if (clock.lastInputAt === null) return 0;
  let from = Math.max(clock.lastInputAt, clock.creditedTo ?? -Infinity);
  const made = Date.parse(row.madeAt);
  if (made <= now) from = Math.max(from, made); // a clock set back before the promise cannot read it
  return Math.max(0, Math.min(now, clock.lastInputAt + IDLE_MS) - from);
}

/** `ms` of typing and `wordDelta` words up to `now`, on an open or kept row. */
function credit(row: PromiseRow, ms: number, wordDelta: number, now: number): PromiseRow {
  if (row.state === 'kept') return ms || wordDelta ? { ...row, overtimeMs: row.overtimeMs + ms, wordsDone: row.wordsDone + wordDelta } : row;
  if (row.state !== 'open') return row;
  if (!ms && !wordDelta) return row;
  const next = { ...row, typedMs: row.typedMs + ms, wordsDone: row.wordsDone + wordDelta };
  if (!isKept(next)) return next;
  // Kept. When the time was the last thing owed, it was kept the moment the line was crossed and
  // the rest of this stretch is overtime; when words were, at the edit that brought them (`now`).
  const need = timeNeeded(row);
  const over = need !== null && wordsMet(row) ? Math.max(0, next.typedMs - Math.max(need, row.typedMs)) : 0;
  return { ...next, typedMs: next.typedMs - over, overtimeMs: next.overtimeMs + over, state: 'kept', endedAt: new Date(now - over).toISOString() };
}

/**
 * An edit in the book at `now` (`onBookInput`, with `wordDelta` 0; `onCounted`, with its words):
 * credits the time since the last edit, at most a minute, and the words; may turn 'open' into
 * 'kept', and on a kept row the time is overtime. The clock then runs from `now`, also when `now`
 * is earlier than the last edit (the device's clock was set back: that edit credits nothing).
 */
export function typed(row: PromiseRow, clock: Clock, now: number, wordDelta: number): { row: PromiseRow; clock: Clock } {
  return { row: credit(row, pending(row, clock, now), wordDelta, now), clock: { lastInputAt: now, creditedTo: now } };
}

/**
 * The row as it stands at `now` with no edit: the pause after the last edit is credited, up to a
 * minute. The store settles before it writes the row and at the moment the promise is kept.
 */
export function settle(row: PromiseRow, clock: Clock, now: number): { row: PromiseRow; clock: Clock } {
  const ms = pending(row, clock, now);
  if (!ms || clock.lastInputAt === null) return { row, clock };
  const to = Math.min(now, clock.lastInputAt + IDLE_MS);
  return { row: credit(row, ms, 0, to), clock: { lastInputAt: clock.lastInputAt, creditedTo: to } };
}

/** What is left: the typing time and the words. Both 0 once kept. */
export function owed(row: PromiseRow): { ms: number; words: number } {
  if (row.state === 'kept') return { ms: 0, words: 0 };
  const need = timeNeeded(row);
  return { ms: need === null ? 0 : Math.max(0, need - row.typedMs), words: row.words === null ? 0 : Math.max(0, row.words - row.wordsDone) };
}

/** Within a minute of the last edit (and not before it). */
export function isRunning(lastInputAt: number | null, now: number): boolean {
  return lastInputAt !== null && now >= lastInputAt && now - lastInputAt < IDLE_MS;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Time still owed as `h:mm:ss`; a part of a second counts as a whole one, so 0:00:00 means served. */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** Overtime as `hh:mm:ss`, whole seconds served. */
function formatOvertime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** Game time owed as `m:ss`. */
function formatGame(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** The `<what>` of section F: `25 minutes`, `3 hours`, `2 h 30 min`, `500 words`, or both joined with ` and `. */
export function describePromise(minutes: number | null, words: number | null): string {
  const parts: string[] = [];
  if (minutes !== null) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    parts.push(h === 0 ? plural(m, 'minute') : m === 0 ? plural(h, 'hour') : `${h} h ${m} min`);
  }
  if (words !== null) parts.push(formatWords(words));
  return parts.join(' and ');
}

export const KEPT_SENTENCE = 'Promise kept. You may now procrastinate with a clear conscience.';
/** The kept sentence stays on the chip this long after the promise is kept, also while the writer types on. */
export const KEPT_HOLD_MS = 10_000;

/** Kept within the last ten seconds at `now` (and not after `now`: a clock set back holds nothing). */
function keptJustNow(row: PromiseRow, now: number): boolean {
  if (row.state !== 'kept' || row.endedAt === null) return false;
  const since = now - Date.parse(row.endedAt);
  return since >= 0 && since < KEPT_HOLD_MS;
}

/**
 * The chip's sentence at `now` (section F), from the row as it would stand then: the countdown
 * moves between edits and stands still a minute after the last one. Empty for a day that got away
 * or a skipped day. Pure: the row is not changed.
 */
export function shown(row: PromiseRow, clock: Clock, now: number): string {
  const s = settle(row, clock, now).row;
  const running = isRunning(clock.lastInputAt, now);
  // Overtime from its first whole second: never `00:00:00` over the kept sentence. And not for the
  // first ten seconds after the promise was kept: the writer who types on gets to read the sentence.
  // Overtime is counted from the line all the same; only what is shown is held.
  if (s.state === 'kept') return running && s.overtimeMs >= 1000 && !keptJustNow(s, now) ? `Unpaid overtime: ${formatOvertime(s.overtimeMs)}` : KEPT_SENTENCE;
  if (s.state === 'broken') {
    if (s.endedAt === null) return '';
    return s.excuse === null ? 'Stopped early. No excuse given.' : `Stopped early. On file: “${s.excuse}”.`;
  }
  if (s.state !== 'open') return '';
  const left = owed(s);
  const toGo = `${formatWords(left.words)} to go`;
  if (s.minutes !== null && left.ms > 0) {
    if (!running) return `Paused at ${formatClock(left.ms)}. It runs when you type.`;
    const game = s.owedMs > 0 ? ` (Plotris: +${formatGame(s.owedMs)})` : '';
    return `You can pause in: ${formatClock(left.ms)}${game}${left.words > 0 ? ` · ${toGo}` : ''}`;
  }
  return s.minutes !== null ? `Time served. ${toGo}.` : toGo;
}

/** An excuse as kept: trimmed, at most 120 characters (never half a character), or null for none. */
export function normalizeExcuse(excuse: string | null): string | null {
  const t = excuse?.trim() ?? '';
  return t ? Array.from(t).slice(0, EXCUSE_MAX).join('').trim() : null;
}

/** `Stop early…`: an open promise becomes 'broken' at `now`, with the excuse or none. Any other row is left. */
export function stopEarly(row: PromiseRow, excuse: string | null, now: number): PromiseRow {
  if (row.state !== 'open') return row;
  return { ...row, state: 'broken', endedAt: new Date(now).toISOString(), excuse: normalizeExcuse(excuse) };
}

/** `Add an excuse`, `Change the excuse` (or none) on a day that got away: a broken or skipped row only. */
export function setExcuse(row: PromiseRow, excuse: string | null): PromiseRow {
  if (row.state !== 'broken' && row.state !== 'skipped') return row;
  return { ...row, excuse: normalizeExcuse(excuse) };
}

/**
 * The day of an open promise is over (`today` is later): it got away, as 'broken', or 'skipped'
 * when nothing at all was typed for it. `endedAt` stays null: no one stopped it. Any other row is
 * returned as it is.
 */
export function endOfDay(row: PromiseRow, today: Day): PromiseRow {
  if (row.state !== 'open' || row.day >= today) return row;
  return { ...row, state: row.typedMs === 0 && row.wordsDone === 0 ? 'skipped' : 'broken' };
}

/** Game time added to what an open promise owes (the Plotris game, later). Any other row, or a time that is not above 0, changes nothing. */
export function addOwed(row: PromiseRow, ms: number): PromiseRow {
  if (row.state !== 'open' || !Number.isFinite(ms) || ms <= 0) return row;
  return { ...row, owedMs: row.owedMs + Math.round(ms) };
}

/**
 * The standing promise's missing days, oldest first: the days after `markedTo` and from `since`,
 * before `today`, with no row of their own; at most the 14 days before `today`, so a long absence
 * is not a wall of rows.
 */
export function missedDays(standing: Standing, rows: readonly PromiseRow[], today: Day): Day[] {
  const had = new Set(rows.map((r) => r.day));
  const out: Day[] = [];
  for (let i = MISSED_MAX; i >= 1; i--) {
    const day = addDays(today, -i);
    if (day > standing.markedTo && day >= standing.since && !had.has(day)) out.push(day);
  }
  return out;
}

/** A day the standing promise got away without a word typed: a skipped row for `day`, made at `now`. */
export function missedRow(projectId: string, day: Day, standing: Standing, now: number): PromiseRow {
  return { ...makePromise(projectId, day, standing.minutes, standing.words, now, true), state: 'skipped' };
}

/** The promise the chip shows on `today`: the day's latest one that is not a skipped day, or null. */
export function currentRow(rows: readonly PromiseRow[], today: Day): PromiseRow | null {
  let best: PromiseRow | null = null;
  for (const r of rows) if (r.day === today && r.state !== 'skipped' && (!best || r.madeAt >= best.madeAt)) best = r;
  return best;
}

/** The excuses on file, most used first, then A–Z; compared trimmed, with case kept. */
export function excuseTally(rows: readonly PromiseRow[]): { excuse: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const e = r.excuse?.trim();
    if (e) counts.set(e, (counts.get(e) ?? 0) + 1);
  }
  return [...counts]
    .map(([excuse, count]) => ({ excuse, count }))
    .sort((a, b) => b.count - a.count || (a.excuse < b.excuse ? -1 : a.excuse > b.excuse ? 1 : 0));
}

/**
 * The mark broken promises leave, for the Plotris game: the number of days among the seven ending
 * today with a broken or skipped promise, at most 3. A day removed from the log no longer counts.
 */
export function handicapLevel(rows: readonly PromiseRow[], today: Day): 0 | 1 | 2 | 3 {
  const from = addDays(today, -(HANDICAP_DAYS - 1));
  const days = new Set(rows.filter((r) => (r.state === 'broken' || r.state === 'skipped') && r.day >= from && r.day <= today).map((r) => r.day));
  return Math.min(3, days.size) as 0 | 1 | 2 | 3;
}
