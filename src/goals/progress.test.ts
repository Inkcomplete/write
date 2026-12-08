import { describe, expect, it } from 'vitest';
import { addDays, type Day } from './days';
import {
  darlings,
  daysSinceLastWord,
  firstDay,
  loreRatio,
  pace,
  placeShare,
  projectedFinish,
  wordsAdded,
  series,
  streak,
  summary,
  wordDebt,
} from './progress';
import type { StatsFile } from './stats';

const RUNS = Number(process.env.PROGRESS_RUNS ?? 300);
const SEED = Number(process.env.PROGRESS_SEED ?? 3030);

/** mulberry32: a small seeded generator, as the other property tests. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TODAY = '2026-12-08';
const ago = (n: number): Day => addDays(TODAY, -n);
/** Totals keyed by days before today: `{ 0: 120, 1: 90 }` is today 120, yesterday 90. */
const totals = (byAgo: Record<number, number>): Map<Day, number> =>
  new Map(
    Object.entries(byAgo)
      .map(([n, w]) => [ago(Number(n)), w] as [Day, number])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

describe('firstDay', () => {
  it('is the earliest day in the record, or null with none', () => {
    expect(firstDay(totals({ 3: 10, 9: 0, 1: 5 }))).toBe(ago(9));
    expect(firstDay(new Map())).toBeNull();
  });
});

describe('streak', () => {
  it('is 0 with no daily goal', () => {
    expect(streak(totals({ 0: 500, 1: 500 }), undefined, TODAY)).toBe(0);
  });

  it('counts today once it is met, and the days before it', () => {
    expect(streak(totals({ 0: 100, 1: 120, 2: 100, 3: 300, 5: 400 }), 100, TODAY)).toBe(4);
  });

  it('does not break because today is not yet met', () => {
    expect(streak(totals({ 0: 40, 1: 100, 2: 100, 4: 100 }), 100, TODAY)).toBe(2);
    expect(streak(totals({ 1: 100, 2: 100 }), 100, TODAY)).toBe(2);
  });

  it('stops at a day short of the goal, a day with no record and a negative day', () => {
    expect(streak(totals({ 0: 100, 1: 99, 2: 100 }), 100, TODAY)).toBe(1);
    expect(streak(totals({ 0: 100, 2: 100 }), 100, TODAY)).toBe(1);
    expect(streak(totals({ 0: 100, 1: -35, 2: 100 }), 100, TODAY)).toBe(1);
    expect(streak(totals({}), 100, TODAY)).toBe(0);
  });

  it('runs through a record years long in under 50 ms', () => {
    const long = new Map<Day, number>();
    for (let i = 3650; i >= 0; i--) long.set(ago(i), 1000);
    const t0 = performance.now();
    expect(streak(long, 500, TODAY)).toBe(3651);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe('pace', () => {
  it('has no figure without a target', () => {
    expect(pace({}, 1000, 0, TODAY)).toEqual({ kind: 'no-target' });
    expect(pace({ deadline: '2026-12-31', daily: 100 }, 1000, 0, TODAY)).toEqual({ kind: 'no-target' });
  });

  it('says so when the target is reached', () => {
    expect(pace({ target: 1000 }, 1000, 0, TODAY)).toEqual({ kind: 'reached' });
    expect(pace({ target: 1000, deadline: '2026-11-01' }, 1200, 0, TODAY)).toEqual({ kind: 'reached' });
  });

  it('gives what is left with no deadline', () => {
    expect(pace({ target: 1000 }, 400, 50, TODAY)).toEqual({ kind: 'no-deadline', remaining: 600 });
  });

  it('says when the deadline has passed', () => {
    expect(pace({ target: 1000, deadline: ago(1) }, 400, 0, TODAY)).toEqual({ kind: 'passed', remaining: 600 });
  });

  it('counts today and the deadline day, and divides what was left this morning', () => {
    // 10 days left (8th to 17th); 1,000 − (400 − 50) = 650 to write from this morning; 65 a day.
    expect(pace({ target: 1000, deadline: '2026-12-17' }, 400, 50, TODAY)).toEqual({ kind: 'on', remaining: 600, daysLeft: 10, perDay: 65 });
    // The deadline day itself is one day left.
    expect(pace({ target: 1000, deadline: TODAY }, 400, 0, TODAY)).toEqual({ kind: 'on', remaining: 600, daysLeft: 1, perDay: 600 });
  });

  it('always rounds up', () => {
    // 601 words in 10 days is 60.1 a day: 61.
    expect(pace({ target: 1001, deadline: '2026-12-17' }, 400, 0, TODAY)).toMatchObject({ perDay: 61 });
    expect(pace({ target: 1000, deadline: '2026-12-10' }, 999, 0, TODAY)).toMatchObject({ perDay: 1 });
  });

  it('never asks for less than what is left over the days left, after a day of cutting', () => {
    // 1,000 target, 990 now after cutting 30 today: 10 left in 2 days, so at least 5 a day.
    expect(pace({ target: 1000, deadline: addDays(TODAY, 1) }, 990, -30, TODAY)).toEqual({ kind: 'on', remaining: 10, daysLeft: 2, perDay: 5 });
  });

  it(`keeps the same words a day while today’s words and the book grow together (${RUNS} runs, seed ${SEED})`, () => {
    const rand = prng(SEED);
    for (let i = 0; i < RUNS; i++) {
      const target = 1000 + Math.floor(rand() * 200_000);
      const deadline = addDays(TODAY, Math.floor(rand() * 400));
      const morning = Math.floor(rand() * (target - 1));
      const first = pace({ target, deadline }, morning, 0, TODAY);
      expect(first.kind).toBe('on');
      let written = 0;
      for (let k = 0; k < 5; k++) {
        written += Math.floor(rand() * 300);
        const now = pace({ target, deadline }, morning + written, written, TODAY);
        if (now.kind !== 'on') break;
        expect(now.perDay, `${target} by ${deadline} from ${morning} after ${written}`).toBe(first.kind === 'on' ? first.perDay : NaN);
      }
    }
  });
});

describe('series and summary', () => {
  it('ends today, oldest first, for 14, 30 and 90 days', () => {
    const t = totals({ 200: 5 });
    for (const n of [14, 30, 90] as const) {
      const s = series(t, undefined, TODAY, n);
      expect(s).toHaveLength(n);
      expect(s[n - 1]!.day).toBe(TODAY);
      expect(s[0]!.day).toBe(ago(n - 1));
    }
  });

  it('shows a missing day after counting began as 0, and a day before it as unknown', () => {
    const s = series(totals({ 0: 30, 2: 120, 4: -35 }), undefined, TODAY, 14);
    expect(s.slice(-6).map((d) => d.total)).toEqual([null, -35, 0, 120, 0, 30]);
    expect(s.slice(0, 9).every((d) => d.total === null)).toBe(true);
  });

  it('judges each known day by today’s daily goal, and has no verdict without one', () => {
    const t = totals({ 0: 30, 1: 100, 2: 120, 3: 0 });
    expect(series(t, 100, TODAY, 14).slice(-5).map((d) => d.met)).toEqual([null, false, true, true, false]);
    expect(series(t, undefined, TODAY, 14).every((d) => d.met === null)).toBe(true);
  });

  it('sums and averages over the days since counting began when that is inside the range', () => {
    const sm = summary(series(totals({ 0: 30, 2: 120, 4: -35 }), 100, TODAY, 14));
    // Five known days: −35, 0, 120, 0, 30.
    expect(sm).toEqual({ sum: 115, average: 23, known: 5, sinceStart: true, metDays: 1, best: { day: ago(2), total: 120, met: true } });
  });

  it('averages over the whole range, empty days included, when counting began before it', () => {
    const sm = summary(series(totals({ 20: 1, 0: 140 }), undefined, TODAY, 14));
    expect(sm).toMatchObject({ sum: 140, average: 10, known: 14, sinceStart: false, metDays: 0 });
  });

  it('takes the latest of equal best days', () => {
    expect(summary(series(totals({ 5: 80, 3: 80, 1: 20 }), undefined, TODAY, 14)).best).toEqual({ day: ago(3), total: 80, met: null });
  });

  it('has nothing to say before anything is counted', () => {
    expect(summary(series(new Map(), 100, TODAY, 14))).toEqual({ sum: 0, average: 0, known: 0, sinceStart: true, metDays: 0, best: null });
  });
});

const file = (device: string, days: StatsFile['days']): StatsFile => ({ formatVersion: 1, device, days });

describe('daysSinceLastWord', () => {
  it('is the days from the last day a word was added to today', () => {
    const files = [file('aaaaaaaaaaaa', { [ago(9)]: { added: 50, removed: 0 }, [ago(4)]: { added: 0, removed: 30 } }), file('bbbbbbbbbbbb', { [ago(6)]: { added: 1, removed: 1 } })];
    expect(daysSinceLastWord(files, TODAY)).toEqual({ days: 6, last: ago(6) });
  });

  it('is 0 when a word was added today, or on a later day by another device’s clock', () => {
    expect(daysSinceLastWord([file('aaaaaaaaaaaa', { [TODAY]: { added: 2, removed: 0 } })], TODAY)).toEqual({ days: 0, last: TODAY });
    expect(daysSinceLastWord([file('aaaaaaaaaaaa', { [addDays(TODAY, 1)]: { added: 2, removed: 0 } })], TODAY)).toEqual({ days: 0, last: addDays(TODAY, 1) });
  });

  it('is null when no word was ever added', () => {
    expect(daysSinceLastWord([], TODAY)).toBeNull();
    expect(daysSinceLastWord([file('aaaaaaaaaaaa', { [ago(1)]: { added: 0, removed: 5 } })], TODAY)).toBeNull();
  });
});

describe('loreRatio', () => {
  it('says how many book words there are to one of lore', () => {
    expect(loreRatio(1000, 12_345)).toEqual({ kind: 'book', lore: 1000, book: 12_345, ratio: 12.345 });
    expect(loreRatio(500, 500)).toEqual({ kind: 'book', lore: 500, book: 500, ratio: 1 });
  });

  it('turns round when Sideworld is larger', () => {
    expect(loreRatio(9000, 3000)).toEqual({ kind: 'lore', lore: 9000, book: 3000, ratio: 3 });
  });

  it('has no ratio with no lore or no book', () => {
    expect(loreRatio(0, 3000)).toEqual({ kind: 'no-lore', lore: 0, book: 3000 });
    expect(loreRatio(40, 0)).toEqual({ kind: 'no-book', lore: 40, book: 0 });
    expect(loreRatio(0, 0)).toEqual({ kind: 'no-book', lore: 0, book: 0 });
  });
});

describe('projectedFinish', () => {
  // 40 days of 100 words a day, ending yesterday.
  const steady = new Map<Day, number>(Array.from({ length: 40 }, (_, i) => [ago(40 - i), 100] as [Day, number]));

  it('needs a target, and says when it is reached', () => {
    expect(projectedFinish({}, 1000, steady, TODAY)).toEqual({ kind: 'no-target' });
    expect(projectedFinish({ target: 1000 }, 1000, steady, TODAY)).toEqual({ kind: 'reached' });
  });

  it('goes by the mean of the 30 days ending yesterday', () => {
    // 5,050 left at 100 a day: 51 days from today.
    expect(projectedFinish({ target: 10_000 }, 4950, steady, TODAY)).toEqual({ kind: 'on', day: addDays(TODAY, 51), days: 30 });
    // Today's words are not in the mean.
    expect(projectedFinish({ target: 10_000 }, 4950, new Map([...steady, [TODAY, 9000]]), TODAY)).toEqual({ kind: 'on', day: addDays(TODAY, 51), days: 30 });
  });

  it('uses fewer days when counting began later, and an empty day after it as 0', () => {
    // Counting began 10 days ago; 500 words on that day only: 50 a day over 10 days.
    expect(projectedFinish({ target: 1000 }, 500, totals({ 10: 500 }), TODAY)).toEqual({ kind: 'on', day: addDays(TODAY, 10), days: 10 });
  });

  it('is too early with under 7 days of counting before today', () => {
    expect(projectedFinish({ target: 1000 }, 500, totals({ 6: 500, 0: 10 }), TODAY)).toEqual({ kind: 'too-early' });
    expect(projectedFinish({ target: 1000 }, 500, totals({ 7: 500 }), TODAY)).toMatchObject({ kind: 'on', days: 7 });
    expect(projectedFinish({ target: 1000 }, 500, new Map(), TODAY)).toEqual({ kind: 'too-early' });
  });

  it('is never when the days put in nothing, or took out more than they put in', () => {
    expect(projectedFinish({ target: 1000 }, 500, totals({ 20: 300, 5: -400 }), TODAY)).toEqual({ kind: 'never', days: 20, mean: -5 });
    expect(projectedFinish({ target: 1000 }, 500, totals({ 40: 300 }), TODAY)).toEqual({ kind: 'never', days: 30, mean: 0 });
  });
});

describe('darlings', () => {
  const files = [
    file('aaaaaaaaaaaa', { [ago(9)]: { added: 50, removed: 7 }, [ago(4)]: { added: 0, removed: 30 } }),
    file('bbbbbbbbbbbb', { [ago(4)]: { added: 1, removed: 3 } }),
  ];

  it('is every word taken out, edit by edit', () => {
    expect(darlings(files)).toBe(40);
    expect(darlings([])).toBe(0);
  });

  it('words put in are summed the same way', () => {
    expect(wordsAdded(files)).toBe(51);
    expect(wordsAdded(files, { from: ago(4) })).toBe(1);
    expect(wordsAdded(files, { to: ago(5) })).toBe(50);
  });

  it('can be limited to a range of days, both ends included', () => {
    expect(darlings(files, { from: ago(4) })).toBe(33);
    expect(darlings(files, { to: ago(5) })).toBe(7);
    expect(darlings(files, { from: ago(9), to: ago(4) })).toBe(40);
  });
});

describe('wordDebt', () => {
  it('has no debt without a daily goal', () => {
    expect(wordDebt({}, totals({ 3: 10 }), TODAY)).toBeNull();
  });

  it('is what the goal asked from the day it was set to yesterday, less what was written', () => {
    // Since 5 days ago: 5 days × 100 = 500 asked; 120 + 0 + 50 + 0 + 30 = 200 written.
    expect(wordDebt({ daily: 100, dailySince: ago(5) }, totals({ 9: 1, 5: 120, 3: 50, 1: 30, 0: 900 }), TODAY)).toEqual({ words: 300, since: ago(5) });
  });

  it('is paid down by good days and never below zero', () => {
    expect(wordDebt({ daily: 100, dailySince: ago(3) }, totals({ 3: 50, 2: 400, 1: 0 }), TODAY)).toEqual({ words: 0, since: ago(3) });
  });

  it('does not count today, nor days before counting began', () => {
    expect(wordDebt({ daily: 100, dailySince: TODAY }, totals({ 3: 1 }), TODAY)).toEqual({ words: 0, since: TODAY });
    // The goal was set 10 days ago; counting began 2 days ago.
    expect(wordDebt({ daily: 100, dailySince: ago(10) }, totals({ 2: 20 }), TODAY)).toEqual({ words: 180, since: ago(2) });
    // Without a day it was set, from the day counting began.
    expect(wordDebt({ daily: 100 }, totals({ 2: 20 }), TODAY)).toEqual({ words: 180, since: ago(2) });
    expect(wordDebt({ daily: 100, dailySince: ago(4) }, new Map(), TODAY)).toEqual({ words: 0, since: ago(4) });
  });
});

describe('placeShare', () => {
  it('adds time in notes and time in the book, from the first day timed', () => {
    expect(
      placeShare([
        { day: ago(1), book: 60_000, notes: 3_600_000 },
        { day: ago(5), book: 120_000, notes: 0 },
      ]),
    ).toEqual({ notesMs: 3_600_000, bookMs: 180_000, since: ago(5) });
  });

  it('is null with nothing timed', () => {
    expect(placeShare([])).toBeNull();
  });
});
