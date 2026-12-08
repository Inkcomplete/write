// The promise's rules (step 10, preflight section H), every one with a fake clock: times are
// numbers handed in, nothing here reads the time itself.
import { describe, expect, it } from 'vitest';
import { addDays, type Day } from './days';
import type { PromiseRow } from './wordictDb';
import {
  EXCUSES,
  IDLE_MS,
  KEPT_HOLD_MS,
  STOPPED,
  addOwed,
  currentRow,
  describePromise,
  endOfDay,
  excuseTally,
  formatClock,
  handicapLevel,
  isKept,
  isRunning,
  makePromise,
  missedDays,
  missedRow,
  normalizeExcuse,
  owed,
  promiseProblem,
  setExcuse,
  settle,
  shown,
  stopEarly,
  typed,
  type Clock,
  type Standing,
} from './promise';

const DAY: Day = '2026-12-08';
const T0 = Date.UTC(2026, 11, 8, 10, 0, 0); // any number: the rules never read a zone
const S = 1000;
const MIN = 60 * S;

const make = (minutes: number | null, words: number | null, at = T0) => makePromise('book1', DAY, minutes, words, at, false, 'p1');

/** Edits at the given times (ms after T0), each with its word delta. */
function typeAt(row: PromiseRow, edits: [number, number][], clock: Clock = STOPPED): { row: PromiseRow; clock: Clock } {
  let r = { row, clock };
  for (const [t, delta] of edits) r = typed(r.row, r.clock, T0 + t, delta);
  return r;
}

describe('makePromise and its limits', () => {
  it('a time, words, or both; 1–480 minutes and 1–100,000 words, whole numbers', () => {
    expect(promiseProblem(180, null)).toBeNull();
    expect(promiseProblem(null, 500)).toBeNull();
    expect(promiseProblem(1, 100_000)).toBeNull();
    expect(promiseProblem(480, 1)).toBeNull();
    expect(promiseProblem(null, null)).toBe('empty');
    expect(promiseProblem(0, null)).toBe('minutes');
    expect(promiseProblem(481, null)).toBe('minutes');
    expect(promiseProblem(2.5, null)).toBe('minutes');
    expect(promiseProblem(Number.NaN, null)).toBe('minutes');
    expect(promiseProblem(null, 0)).toBe('words');
    expect(promiseProblem(null, 100_001)).toBe('words');
    expect(promiseProblem(null, 1.5)).toBe('words');
    expect(() => make(null, null)).toThrow(RangeError);
    expect(() => make(481, null)).toThrow(RangeError);
  });

  it('starts open, with nothing credited', () => {
    expect(make(25, 300)).toEqual({
      id: 'p1',
      projectId: 'book1',
      day: DAY,
      madeAt: new Date(T0).toISOString(),
      minutes: 25,
      words: 300,
      typedMs: 0,
      wordsDone: 0,
      owedMs: 0,
      overtimeMs: 0,
      state: 'open',
      endedAt: null,
      excuse: null,
      standing: false,
    });
    expect(makePromise('book1', DAY, 5, null, T0, true).standing).toBe(true);
    expect(makePromise('book1', DAY, 5, null, T0).id).toMatch(/^[a-z0-9]{12}$/);
  });
});

describe('typed: the clock runs only while the writer types', () => {
  it('the first edit starts the clock and credits nothing', () => {
    const { row, clock } = typeAt(make(10, null), [[0, 0]]);
    expect(row.typedMs).toBe(0);
    expect(clock).toEqual({ lastInputAt: T0, creditedTo: T0 });
  });

  it('credits the gap since the last edit: 5 s, 59 s, then a 61-second pause credits only 60 s', () => {
    expect(typeAt(make(10, null), [[0, 0], [5 * S, 0]]).row.typedMs).toBe(5 * S);
    expect(typeAt(make(10, null), [[0, 0], [59 * S, 0]]).row.typedMs).toBe(59 * S);
    expect(typeAt(make(10, null), [[0, 0], [61 * S, 0]]).row.typedMs).toBe(IDLE_MS);
    expect(typeAt(make(10, null), [[0, 0], [60 * MIN, 0]]).row.typedMs).toBe(IDLE_MS); // an hour away
  });

  it('a throttled or sleeping tab: one edit after 25 minutes, or after hours asleep, credits one minute', () => {
    expect(typeAt(make(30, null), [[0, 0], [25 * MIN, 0]]).row.typedMs).toBe(IDLE_MS);
    expect(typeAt(make(30, null), [[0, 0], [7 * 60 * MIN, 0]]).row.typedMs).toBe(IDLE_MS);
  });

  it('time before the promise was made is not credited', () => {
    const before: Clock = { lastInputAt: T0 - 30 * S, creditedTo: T0 - 30 * S };
    expect(typed(make(10, null), before, T0 + 10 * S, 0).row.typedMs).toBe(10 * S);
  });

  it('words are the edit’s net change, and may go below zero', () => {
    const { row } = typeAt(make(null, 100), [[0, 12], [S, -20], [2 * S, 3]]);
    expect(row.wordsDone).toBe(-5);
    expect(owed(row)).toEqual({ ms: 0, words: 105 }); // net, as the kept rule: words taken out are owed again
  });

  it('the clock set backwards credits nothing for that edit, and runs again from the new time', () => {
    let r = typeAt(make(10, null), [[0, 0], [10 * S, 0]]);
    r = typed(r.row, r.clock, T0 - 60 * MIN, 0);
    expect(r.row.typedMs).toBe(10 * S);
    expect(r.clock).toEqual({ lastInputAt: T0 - 60 * MIN, creditedTo: T0 - 60 * MIN });
    r = typed(r.row, r.clock, T0 - 60 * MIN + 7 * S, 0);
    expect(r.row.typedMs).toBe(17 * S);
  });

  it('the clock set forwards by hours credits at most a minute', () => {
    const r = typeAt(make(10, null), [[0, 0], [5 * 60 * MIN, 0]]);
    expect(r.row.typedMs).toBe(IDLE_MS);
  });

  it('a broken or skipped row takes no credit', () => {
    const broken = stopEarly(make(10, null), null, T0);
    expect(typeAt(broken, [[0, 3], [5 * S, 3]]).row).toEqual(broken);
    const skipped = endOfDay(make(10, null), addDays(DAY, 1));
    expect(typeAt(skipped, [[0, 3], [5 * S, 3]]).row).toEqual(skipped);
  });
});

describe('settle: the pause after an edit counts, up to a minute, and never twice', () => {
  it('credits up to a minute after the last edit, then stands still', () => {
    const r = typeAt(make(10, null), [[0, 0]]);
    expect(settle(r.row, r.clock, T0 + 20 * S).row.typedMs).toBe(20 * S);
    expect(settle(r.row, r.clock, T0 + 5 * MIN).row.typedMs).toBe(IDLE_MS);
  });

  it('a settle then an edit credits each moment once', () => {
    let r = typeAt(make(10, null), [[0, 0]]);
    r = settle(r.row, r.clock, T0 + 20 * S);
    expect(r.clock).toEqual({ lastInputAt: T0, creditedTo: T0 + 20 * S });
    r = settle(r.row, r.clock, T0 + 30 * S);
    expect(r.row.typedMs).toBe(30 * S);
    r = typed(r.row, r.clock, T0 + 3 * MIN, 0); // the clock stood still at 60 s
    expect(r.row.typedMs).toBe(IDLE_MS);
    r = typed(r.row, r.clock, T0 + 3 * MIN + 4 * S, 0);
    expect(r.row.typedMs).toBe(IDLE_MS + 4 * S);
  });

  it('with no edit since the promise, nothing runs', () => {
    expect(settle(make(10, null), STOPPED, T0 + MIN).row.typedMs).toBe(0);
  });

  it('a clock set backwards settles nothing and loses nothing', () => {
    const r = typeAt(make(10, null), [[0, 0], [30 * S, 0]]);
    const back = settle(r.row, r.clock, T0 - MIN);
    expect(back.row).toEqual(r.row);
    expect(back.clock).toEqual(r.clock);
  });
});

describe('isRunning', () => {
  it('within a minute of the last edit', () => {
    expect(isRunning(null, T0)).toBe(false);
    expect(isRunning(T0, T0)).toBe(true);
    expect(isRunning(T0, T0 + 59_999)).toBe(true);
    expect(isRunning(T0, T0 + IDLE_MS)).toBe(false);
    expect(isRunning(T0, T0 - S)).toBe(false); // the clock went back: not until the next edit
  });
});

describe('kept, owed and overtime', () => {
  it('time only: kept exactly at the length, and nothing more is owed', () => {
    let r = typeAt(make(1, null), [[0, 0], [30 * S, 0], [59 * S, 0]]);
    expect(r.row.state).toBe('open');
    expect(owed(r.row)).toEqual({ ms: S, words: 0 });
    r = typed(r.row, r.clock, T0 + 60 * S, 0);
    expect(r.row).toMatchObject({ state: 'kept', typedMs: MIN, overtimeMs: 0, endedAt: new Date(T0 + MIN).toISOString() });
    expect(owed(r.row)).toEqual({ ms: 0, words: 0 });
  });

  it('time past the line in the same edit is overtime, and the promise was kept at the line', () => {
    const r = typeAt(make(1, null), [[0, 0], [50 * S, 0], [70 * S, 0]]);
    expect(r.row).toMatchObject({ state: 'kept', typedMs: MIN, overtimeMs: 10 * S, endedAt: new Date(T0 + MIN).toISOString() });
  });

  it('typing on after it is kept is overtime; the pause rule still applies', () => {
    const r = typeAt(make(1, null), [[0, 0], [60 * S, 0], [90 * S, 4], [10 * MIN, 0]]);
    expect(r.row).toMatchObject({ state: 'kept', typedMs: MIN, overtimeMs: 90 * S, wordsDone: 4 });
  });

  it('kept by the pause after the last edit: settle keeps it at the line', () => {
    const r = typeAt(make(1, null), [[0, 0], [30 * S, 0]]);
    const s = settle(r.row, r.clock, T0 + 2 * MIN);
    expect(s.row).toMatchObject({ state: 'kept', typedMs: MIN, overtimeMs: 30 * S, endedAt: new Date(T0 + MIN).toISOString() });
  });

  it('words only: kept at the edit that reaches them', () => {
    let r = typeAt(make(null, 10), [[0, 6]]);
    expect(r.row.state).toBe('open');
    r = typed(r.row, r.clock, T0 + 5 * MIN, 4);
    expect(r.row).toMatchObject({ state: 'kept', wordsDone: 10, endedAt: new Date(T0 + 5 * MIN).toISOString() });
  });

  it('both: the time served is not kept until the words are; the time before them is not overtime', () => {
    let r = typeAt(make(1, 10), [[0, 2], [40 * S, 2], [80 * S, 2]]);
    expect(r.row).toMatchObject({ state: 'open', typedMs: 80 * S, overtimeMs: 0 });
    expect(owed(r.row)).toEqual({ ms: 0, words: 4 });
    r = typed(r.row, r.clock, T0 + 100 * S, 4);
    expect(r.row).toMatchObject({ state: 'kept', typedMs: 100 * S, overtimeMs: 0, wordsDone: 10 });
    r = typed(r.row, r.clock, T0 + 110 * S, 0);
    expect(r.row.overtimeMs).toBe(10 * S);
  });

  it('both: words first, then the time crosses the line', () => {
    const r = typeAt(make(1, 10), [[0, 12], [50 * S, 0], [65 * S, 0]]);
    expect(r.row).toMatchObject({ state: 'kept', typedMs: MIN, overtimeMs: 5 * S });
  });

  it('words taken out after keeping do not un-keep it', () => {
    const r = typeAt(make(null, 10), [[0, 10], [S, -8]]);
    expect(r.row).toMatchObject({ state: 'kept', wordsDone: 2 });
  });
});

describe('addOwed: game time moves the line', () => {
  it('adds to what is owed on an open promise only', () => {
    let r = typeAt(make(1, null), [[0, 0], [50 * S, 0]]);
    const more = addOwed(r.row, 2 * MIN);
    expect(owed(more)).toEqual({ ms: 10 * S + 2 * MIN, words: 0 });
    r = typed(more, r.clock, T0 + 60 * S, 0);
    expect(r.row.state).toBe('open'); // the old line is no longer enough
    expect(addOwed(stopEarly(make(1, null), null, T0), MIN).owedMs).toBe(0);
    const kept = typeAt(make(1, null), [[0, 0], [60 * S, 0]]).row;
    expect(addOwed(kept, MIN)).toEqual(kept);
    expect(addOwed(make(1, null), -5).owedMs).toBe(0);
    expect(addOwed(make(1, null), Number.NaN).owedMs).toBe(0);
  });
});

describe('stopEarly and excuses', () => {
  it('open → broken, with the excuse trimmed and at most 120 characters, or none', () => {
    const r = stopEarly(make(25, null), '  The cat  ', T0 + MIN);
    expect(r).toMatchObject({ state: 'broken', excuse: 'The cat', endedAt: new Date(T0 + MIN).toISOString() });
    expect(stopEarly(make(25, null), null, T0).excuse).toBeNull();
    expect(stopEarly(make(25, null), '   ', T0).excuse).toBeNull();
    expect(stopEarly(make(25, null), 'x'.repeat(130), T0).excuse).toHaveLength(120);
  });

  it('a kept promise cannot be broken', () => {
    const kept = typeAt(make(1, null), [[0, 0], [60 * S, 0]]).row;
    expect(stopEarly(kept, 'Research', T0)).toEqual(kept);
  });

  it('normalizeExcuse keeps a character whole at the limit', () => {
    expect(normalizeExcuse(`${'x'.repeat(119)}😀😀`)).toBe(`${'x'.repeat(119)}😀`);
    expect(EXCUSES).toEqual(['Research', 'The cat', 'Needed a snack']);
  });

  it('setExcuse adds, changes or removes the excuse of a day that got away, and nothing else', () => {
    const broken = endOfDay({ ...make(25, null), typedMs: 5 }, addDays(DAY, 1));
    expect(setExcuse(broken, ' Research ').excuse).toBe('Research');
    expect(setExcuse(setExcuse(broken, 'Research'), null).excuse).toBeNull();
    const open = make(25, null);
    expect(setExcuse(open, 'Research')).toEqual(open);
  });
});

describe('endOfDay', () => {
  it('an open promise of an earlier day is broken, or skipped when nothing was typed', () => {
    const typedSome = typeAt(make(25, null), [[0, 1], [10 * S, 0]]).row;
    expect(endOfDay(typedSome, addDays(DAY, 1))).toMatchObject({ state: 'broken', endedAt: null, excuse: null });
    expect(endOfDay(make(25, null), addDays(DAY, 1))).toMatchObject({ state: 'skipped', endedAt: null });
  });

  it('leaves today’s promise, a kept one and an ended one alone', () => {
    const open = make(25, null);
    expect(endOfDay(open, DAY)).toBe(open);
    const kept = typeAt(make(1, null), [[0, 0], [60 * S, 0]]).row;
    expect(endOfDay(kept, addDays(DAY, 1))).toBe(kept);
    const broken = stopEarly(open, null, T0);
    expect(endOfDay(broken, addDays(DAY, 1))).toBe(broken);
  });

  it('midnight during a running promise: the row is for its own day', () => {
    // Typing from 23:59:30 to 00:00:20: the store settles the row as it stood at the last edit of
    // its day and ends it; the new day's typing goes nowhere near it.
    let r = typeAt(make(1, null), [[0, 0], [30 * S, 0]]);
    r.row = endOfDay(r.row, addDays(DAY, 1));
    expect(r.row).toMatchObject({ state: 'broken', typedMs: 30 * S });
    expect(typed(r.row, r.clock, T0 + 50 * S, 5).row).toEqual(r.row);
  });
});

describe('missedDays: a standing promise marks days that got away, silently, at most 14', () => {
  const standing = (since: Day, markedTo: Day): Standing => ({ minutes: 30, words: null, since, markedTo });
  const rowOn = (day: Day): PromiseRow => ({ ...make(30, null), id: `r${day}`, day });

  it('an absence of 3 days: those 3, oldest first', () => {
    const today = '2026-12-08';
    expect(missedDays(standing('2026-12-01', '2026-12-04'), [], today)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07']);
  });

  it('a day with any row of its own is not missed', () => {
    expect(missedDays(standing('2026-12-01', '2026-12-04'), [rowOn('2026-12-06')], '2026-12-08')).toEqual(['2026-12-05', '2026-12-07']);
  });

  it('an absence of 14 days: all 14; of 40 days: only the last 14', () => {
    const today = '2026-12-31';
    const fourteen = missedDays(standing('2026-01-01', addDays(today, -15)), [], today);
    expect(fourteen).toHaveLength(14);
    expect(fourteen[0]).toBe(addDays(today, -14));
    expect(fourteen[13]).toBe(addDays(today, -1));
    const forty = missedDays(standing('2026-01-01', addDays(today, -41)), [], today);
    expect(forty).toEqual(fourteen);
  });

  it('never before the standing promise began, never today, never twice', () => {
    expect(missedDays(standing('2026-12-07', '2026-12-01'), [], '2026-12-08')).toEqual(['2026-12-07']);
    expect(missedDays(standing('2026-12-01', '2026-12-07'), [], '2026-12-08')).toEqual([]);
    expect(missedDays(standing('2026-12-01', '2026-12-09'), [], '2026-12-08')).toEqual([]); // the clock went back
  });

  it('across a clock change (29 March, 25 October 2026): one day each', () => {
    expect(missedDays(standing('2026-03-01', '2026-03-27'), [], '2026-03-31')).toEqual(['2026-03-28', '2026-03-29', '2026-03-30']);
    expect(missedDays(standing('2026-10-01', '2026-10-24'), [], '2026-10-27')).toEqual(['2026-10-25', '2026-10-26']);
  });

  it('missedRow: a skipped row of the standing promise for that day', () => {
    expect(missedRow('book1', '2026-12-05', standing('2026-12-01', '2026-12-04'), T0)).toMatchObject({
      projectId: 'book1',
      day: '2026-12-05',
      minutes: 30,
      words: null,
      state: 'skipped',
      standing: true,
      typedMs: 0,
      excuse: null,
    });
  });
});

describe('currentRow', () => {
  it('today’s latest promise that is not a skipped day; none from another day', () => {
    const a = { ...make(10, null), id: 'a', madeAt: '2026-12-08T09:00:00.000Z' };
    const b = { ...stopEarly(make(10, null), null, T0), id: 'b', madeAt: '2026-12-08T10:00:00.000Z' };
    const old = { ...make(10, null), id: 'old', day: '2026-12-07', madeAt: '2026-12-08T11:00:00.000Z' };
    const skipped = { ...make(10, null), id: 's', state: 'skipped' as const, madeAt: '2026-12-08T12:00:00.000Z' };
    expect(currentRow([a, b, old, skipped], DAY)?.id).toBe('b');
    expect(currentRow([a], DAY)?.id).toBe('a');
    expect(currentRow([old], DAY)).toBeNull();
  });
});

describe('excuseTally', () => {
  it('most used first, then A–Z; compared trimmed, case kept; rows with none are left out', () => {
    const r = (excuse: string | null, id: string): PromiseRow => ({ ...make(5, null), id, state: 'broken', excuse });
    const rows = [r('The cat', '1'), r('Research', '2'), r('The cat', '3'), r('the cat', '4'), r(null, '5'), r('Needed a snack', '6'), r('Research', '7'), r('Dentist', '8')];
    expect(excuseTally(rows)).toEqual([
      { excuse: 'Research', count: 2 },
      { excuse: 'The cat', count: 2 },
      { excuse: 'Dentist', count: 1 },
      { excuse: 'Needed a snack', count: 1 },
      { excuse: 'the cat', count: 1 },
    ]);
    expect(excuseTally([])).toEqual([]);
  });
});

describe('handicapLevel: the mark broken promises leave, 0–3 over the last seven days', () => {
  const today = '2026-12-08';
  const ended = (day: Day, state: PromiseRow['state'], id = day): PromiseRow => ({ ...make(5, null), id: `${id}-${state}`, day, state });
  const brokenDays = (n: number) => Array.from({ length: n }, (_, i) => ended(addDays(today, -i), 'broken'));

  it('0, 1, 3 and 5 broken days give 0, 1, 3 and 3', () => {
    expect(handicapLevel([], today)).toBe(0);
    expect(handicapLevel(brokenDays(1), today)).toBe(1);
    expect(handicapLevel(brokenDays(3), today)).toBe(3);
    expect(handicapLevel(brokenDays(5), today)).toBe(3);
  });

  it('a skipped day counts; kept and open ones do not; one 7 or 8 days old has faded', () => {
    expect(handicapLevel([ended(today, 'skipped'), ended(today, 'kept', 'k'), ended(today, 'open', 'o')], today)).toBe(1);
    expect(handicapLevel([ended(addDays(today, -6), 'broken')], today)).toBe(1);
    expect(handicapLevel([ended(addDays(today, -7), 'broken')], today)).toBe(0);
    expect(handicapLevel([ended(addDays(today, -8), 'broken')], today)).toBe(0);
  });

  it('two broken promises on one day are one mark', () => {
    expect(handicapLevel([ended(today, 'broken', 'a'), ended(today, 'broken', 'b')], today)).toBe(1);
  });
});

describe('describePromise (the <what> of section F)', () => {
  it('minutes, hours, hours and minutes, words, or both', () => {
    expect(describePromise(1, null)).toBe('1 minute');
    expect(describePromise(25, null)).toBe('25 minutes');
    expect(describePromise(60, null)).toBe('1 hour');
    expect(describePromise(180, null)).toBe('3 hours');
    expect(describePromise(150, null)).toBe('2 h 30 min');
    expect(describePromise(null, 1)).toBe('1 word');
    expect(describePromise(null, 1500)).toBe('1,500 words');
    expect(describePromise(30, 500)).toBe('30 minutes and 500 words');
  });
});

describe('formatClock', () => {
  it('h:mm:ss, a second still owed until it is all served', () => {
    expect(formatClock(3 * 60 * MIN - 2 * S)).toBe('2:59:58');
    expect(formatClock(59 * S + 1)).toBe('0:01:00');
    expect(formatClock(0)).toBe('0:00:00');
    expect(formatClock(-5)).toBe('0:00:00');
  });
});

describe('shown: the chip’s sentence (section F)', () => {
  it('running, with time; with words too; with game time owed', () => {
    const r = typeAt(make(180, null), [[0, 0], [2 * S, 0]]);
    expect(shown(r.row, r.clock, T0 + 2 * S)).toBe('You can pause in: 2:59:58');
    const both = typeAt(make(180, 300), [[0, 0], [2 * S, 40]]);
    expect(shown(both.row, both.clock, T0 + 2 * S)).toBe('You can pause in: 2:59:58 · 260 words to go');
    const game = typeAt(addOwed(make(10, null), 90 * S), [[0, 0], [S, 0]]);
    expect(shown(game.row, game.clock, T0 + S)).toBe('You can pause in: 0:11:29 (Plotris: +1:30)');
  });

  it('counts down between edits, then stands still a minute after the last one', () => {
    const r = typeAt(make(10, null), [[0, 0]]);
    expect(shown(r.row, r.clock, T0 + 20 * S)).toBe('You can pause in: 0:09:40');
    expect(shown(r.row, r.clock, T0 + 5 * MIN)).toBe('Paused at 0:09:00. It runs when you type.');
    expect(shown(make(10, null), STOPPED, T0)).toBe('Paused at 0:10:00. It runs when you type.');
  });

  it('words only; time served with words still to go', () => {
    const words = typeAt(make(null, 300), [[0, 299]]);
    expect(shown(words.row, words.clock, T0)).toBe('1 word to go');
    const served = typeAt(make(1, 300), [[0, 0], [60 * S, 50]]);
    expect(shown(served.row, served.clock, T0 + 60 * S)).toBe('Time served. 250 words to go.');
  });

  it('kept; typing on is unpaid overtime; kept again once the writer stops', () => {
    let r = typeAt(make(1, null), [[0, 0], [60 * S, 0]]);
    expect(shown(r.row, r.clock, T0 + 60 * S)).toBe('Promise kept. You may now procrastinate with a clear conscience.');
    // Typing on, a key a second, for 13 min 40 s.
    r = typeAt(r.row, Array.from({ length: 820 }, (_, i) => [60 * S + (i + 1) * S, 1] as [number, number]), r.clock);
    expect(r.row.overtimeMs).toBe(820 * S);
    expect(shown(r.row, r.clock, T0 + 880 * S)).toBe('Unpaid overtime: 00:13:40');
    expect(shown(r.row, r.clock, T0 + 60 * MIN)).toBe('Promise kept. You may now procrastinate with a clear conscience.');
  });

  it('the kept sentence stays for ten seconds while the writer types on; overtime still counts from the line', () => {
    // Kept at T0 + 60 s; a key a second after it.
    let r = typeAt(make(1, null), [[0, 0], [60 * S, 0]]);
    const KEPT = 'Promise kept. You may now procrastinate with a clear conscience.';
    for (let i = 1; i <= 12; i++) {
      r = typeAt(r.row, [[60 * S + i * S, 0]], r.clock);
      expect(r.row.overtimeMs).toBe(i * S);
      expect(shown(r.row, r.clock, T0 + 60 * S + i * S)).toBe(i < 10 ? KEPT : `Unpaid overtime: 00:00:${i}`);
    }
    // The hold is counted from the moment it was kept, not from the last key.
    expect(shown(r.row, r.clock, T0 + 60 * S + KEPT_HOLD_MS - 1)).toBe(KEPT);
    expect(KEPT_HOLD_MS).toBe(10 * S);
  });

  it('kept by its words: the hold runs from the edit that brought them', () => {
    let r = typeAt(make(null, 3), [[0, 3]]);
    expect(r.row.state).toBe('kept');
    r = typeAt(r.row, [[5 * S, 1], [9 * S, 1]], r.clock);
    expect(shown(r.row, r.clock, T0 + 9 * S)).toBe('Promise kept. You may now procrastinate with a clear conscience.');
    r = typeAt(r.row, [[10 * S, 1]], r.clock);
    expect(shown(r.row, r.clock, T0 + 10 * S)).toBe('Unpaid overtime: 00:00:10');
  });

  it('a pause, then typing again long after: overtime shows at once; a clock set back before the promise was kept holds nothing', () => {
    const kept = typeAt(make(1, null), [[0, 0], [60 * S, 0]]);
    // The minute after the last key was credited as overtime; the writer comes back a quarter of an hour later.
    let r = typeAt(kept.row, [[900 * S, 0]], kept.clock);
    expect(r.row.overtimeMs).toBe(60 * S);
    expect(shown(r.row, r.clock, T0 + 900 * S)).toBe('Unpaid overtime: 00:01:00');
    // The device's clock set to before the moment it was kept: the ten seconds are not waited out again.
    r = typeAt(r.row, [[30 * S, 0], [32 * S, 0]], r.clock);
    expect(shown(r.row, r.clock, T0 + 32 * S)).toBe('Unpaid overtime: 00:01:02');
  });

  it('stopped early, with and without an excuse; nothing for a day that got away', () => {
    expect(shown(stopEarly(make(5, null), 'The cat', T0), STOPPED, T0)).toBe('Stopped early. On file: “The cat”.');
    expect(shown(stopEarly(make(5, null), null, T0), STOPPED, T0)).toBe('Stopped early. No excuse given.');
    expect(shown(endOfDay(make(5, null), addDays(DAY, 1)), STOPPED, T0)).toBe('');
  });

  it('a projection only: shown never changes the row', () => {
    const r = typeAt(make(1, null), [[0, 0]]);
    const copy = structuredClone(r.row);
    shown(r.row, r.clock, T0 + 5 * MIN);
    expect(r.row).toEqual(copy);
    expect(isKept(r.row)).toBe(false);
  });
});
