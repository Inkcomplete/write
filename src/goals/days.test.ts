import { describe, expect, it } from 'vitest';
import { formatDay } from '../app/format';
import { addDays, daysBetween, formatMonth, formatShortDay, isDay, localDay } from './days';

const RUNS = Number(process.env.DAYS_RUNS ?? 500);
const SEED = Number(process.env.DAYS_SEED ?? 1010);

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

describe('localDay', () => {
  it('gives the date of one instant in each time zone', () => {
    // 5 Dec 2026 12:30 UTC: still the 5th in London, Los Angeles and Kolkata; already the 6th in Auckland.
    const at = new Date(Date.UTC(2026, 11, 5, 12, 30));
    expect(localDay(at, 'Europe/London')).toBe('2026-12-05');
    expect(localDay(at, 'America/Los_Angeles')).toBe('2026-12-05');
    expect(localDay(at, 'Pacific/Auckland')).toBe('2026-12-06');
    expect(localDay(at, 'Asia/Kolkata')).toBe('2026-12-05');
    // 5 Dec 2026 03:00 UTC: the 4th in Los Angeles, the 5th everywhere else here.
    const early = new Date(Date.UTC(2026, 11, 5, 3, 0));
    expect(localDay(early, 'America/Los_Angeles')).toBe('2026-12-04');
    expect(localDay(early, 'Europe/London')).toBe('2026-12-05');
    expect(localDay(early, 'Asia/Kolkata')).toBe('2026-12-05');
    expect(localDay(early, 'Pacific/Auckland')).toBe('2026-12-05');
  });

  it('follows the device’s zone when it changes while the tab is open (a writer who travels)', () => {
    const before = process.env.TZ;
    try {
      const at = new Date(Date.UTC(2026, 11, 8, 2, 0)); // 02:00 in London, 21:00 the evening before in New York
      process.env.TZ = 'Europe/London';
      expect(localDay(at)).toBe('2026-12-08');
      process.env.TZ = 'America/New_York';
      expect(localDay(at)).toBe('2026-12-07');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it('puts 23:59:59 and 00:00:00 local on different days', () => {
    // Kolkata is UTC+5:30 all year.
    expect(localDay(new Date(Date.UTC(2026, 11, 5, 18, 29, 59)), 'Asia/Kolkata')).toBe('2026-12-05');
    expect(localDay(new Date(Date.UTC(2026, 11, 5, 18, 30, 0)), 'Asia/Kolkata')).toBe('2026-12-06');
    // London in winter is UTC.
    expect(localDay(new Date(Date.UTC(2026, 11, 5, 23, 59, 59)), 'Europe/London')).toBe('2026-12-05');
    expect(localDay(new Date(Date.UTC(2026, 11, 6, 0, 0, 0)), 'Europe/London')).toBe('2026-12-06');
  });

  it('makes the nights the clocks change in London one day, not zero or two', () => {
    // 29 March 2026: 01:00 GMT becomes 02:00 BST. 00:30 GMT and 23:30 BST (22:30 UTC) are the same day.
    expect(localDay(new Date(Date.UTC(2026, 2, 29, 0, 30)), 'Europe/London')).toBe('2026-03-29');
    expect(localDay(new Date(Date.UTC(2026, 2, 29, 22, 30)), 'Europe/London')).toBe('2026-03-29');
    expect(localDay(new Date(Date.UTC(2026, 2, 28, 23, 30)), 'Europe/London')).toBe('2026-03-28');
    expect(localDay(new Date(Date.UTC(2026, 2, 29, 23, 30)), 'Europe/London')).toBe('2026-03-30');
    // 25 October 2026: 02:00 BST becomes 01:00 GMT. 00:30 BST (23:30 UTC the day before) and 23:30 GMT.
    expect(localDay(new Date(Date.UTC(2026, 9, 24, 23, 30)), 'Europe/London')).toBe('2026-10-25');
    expect(localDay(new Date(Date.UTC(2026, 9, 25, 23, 30)), 'Europe/London')).toBe('2026-10-25');
    expect(localDay(new Date(Date.UTC(2026, 9, 26, 0, 30)), 'Europe/London')).toBe('2026-10-26');
    // And the label arithmetic counts each of those nights as one day.
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
  });

  it('uses the device’s own zone when none is given', () => {
    const at = new Date(2026, 11, 5, 23, 59, 59);
    expect(localDay(at)).toBe('2026-12-05');
    expect(localDay(new Date(2026, 11, 6, 0, 0, 0))).toBe('2026-12-06');
  });
});

describe('isDay', () => {
  it('takes real calendar dates only', () => {
    expect(isDay('2026-12-05')).toBe(true);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('2026-00-10')).toBe(false);
    expect(isDay('2026-12-00')).toBe(false);
    expect(isDay('2026-12-5')).toBe(false);
    expect(isDay('2026-12-05T00:00')).toBe(false);
    expect(isDay(' 2026-12-05')).toBe(false);
    expect(isDay('')).toBe(false);
  });
});

describe('addDays and daysBetween', () => {
  it('step across month ends, a leap day and a year end', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-12-05', 0)).toBe('2026-12-05');
    expect(addDays('2026-12-05', 365)).toBe('2027-12-05');
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2027-01-01', '2026-12-31')).toBe(-1);
    expect(daysBetween('2026-12-05', '2026-12-05')).toBe(0);
  });

  it(`are each other’s inverse for ±1,000 days (${RUNS} runs, seed ${SEED})`, () => {
    const rand = prng(SEED);
    for (let i = 0; i < RUNS; i++) {
      // Any day from 1970 to 2099.
      const start = addDays('1970-01-01', Math.floor(rand() * 47_000));
      const n = Math.floor(rand() * 2001) - 1000;
      const end = addDays(start, n);
      expect(isDay(end), `${start} + ${n}`).toBe(true);
      expect(daysBetween(start, end), `${start} + ${n}`).toBe(n);
      expect(addDays(end, -n), `${start} + ${n}`).toBe(start);
    }
  });
});

describe('formatting a day', () => {
  it('reads “5 December 2026”, “5 Dec” and “March 2041”', () => {
    expect(formatDay('2026-12-05')).toBe('5 December 2026');
    expect(formatShortDay('2026-12-05')).toBe('5 Dec');
    expect(formatShortDay('2027-01-31')).toBe('31 Jan');
    expect(formatMonth('2041-03-17')).toBe('March 2041');
    expect(formatMonth('2026-12-01')).toBe('December 2026');
  });

  it('gives nothing for a day that cannot be read', () => {
    expect(formatShortDay('2026-02-30')).toBe('');
    expect(formatMonth('nonsense')).toBe('');
  });
});
