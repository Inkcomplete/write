import { describe, expect, it } from 'vitest';
import { addDays } from './days';
import {
  STATS_DIR,
  STATS_PATH_RE,
  InvalidStatsError,
  dailyTotals,
  deviceOfStatsPath,
  emptyStats,
  mergeSameDevice,
  parseStats,
  recordDelta,
  serializeStats,
  statsPath,
  type StatsFile,
} from './stats';

const RUNS = Number(process.env.STATS_RUNS ?? 300);
const SEED = Number(process.env.STATS_SEED ?? 2020);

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

const EXAMPLE = `{
  "formatVersion": 1,
  "device": "k3j4h5g6f7d8",
  "days": {
    "2026-12-04": { "added": 1530, "removed": 210 },
    "2026-12-05": { "added": 312, "removed": 0 }
  }
}
`;

describe('the stats file', () => {
  it('round trips the example byte for byte', () => {
    const f = parseStats(EXAMPLE);
    expect(f).toEqual({
      formatVersion: 1,
      device: 'k3j4h5g6f7d8',
      days: { '2026-12-04': { added: 1530, removed: 210 }, '2026-12-05': { added: 312, removed: 0 } },
    });
    expect(serializeStats(f)).toBe(EXAMPLE);
  });

  it('writes an empty record with no days', () => {
    expect(serializeStats(emptyStats('k3j4h5g6f7d8'))).toBe('{\n  "formatVersion": 1,\n  "device": "k3j4h5g6f7d8",\n  "days": {}\n}\n');
    expect(parseStats(serializeStats(emptyStats('k3j4h5g6f7d8')))).toEqual(emptyStats('k3j4h5g6f7d8'));
  });

  it('keeps unknown top-level keys and writes them back after the days', () => {
    const text = JSON.stringify({ later: { a: [1, 2] }, formatVersion: 1, days: { '2026-12-05': { added: 3, removed: 1 } }, device: 'k3j4h5g6f7d8', note: 'x' });
    const f = parseStats(text);
    expect(f.extra).toEqual({ later: { a: [1, 2] }, note: 'x' });
    const out = serializeStats(f);
    expect(out).toBe(`{
  "formatVersion": 1,
  "device": "k3j4h5g6f7d8",
  "days": {
    "2026-12-05": { "added": 3, "removed": 1 }
  },
  "later": {
    "a": [
      1,
      2
    ]
  },
  "note": "x"
}
`);
    expect(parseStats(out)).toEqual(f);
    expect(serializeStats(parseStats(out))).toBe(out);
  });

  it('keeps an unknown key named like an object’s prototype as plain data', () => {
    const f = parseStats('{"formatVersion":1,"device":"k3j4h5g6f7d8","days":{},"__proto__":{"x":1}}');
    expect(Object.getPrototypeOf(f.extra)).toBe(Object.prototype);
    expect(Object.keys(f.extra ?? {})).toEqual(['__proto__']);
    expect(serializeStats(f)).toContain('"__proto__": {');
  });

  it('writes the days sorted whatever order they came in', () => {
    const f = parseStats(
      JSON.stringify({ formatVersion: 1, device: 'k3j4h5g6f7d8', days: { '2026-12-05': { added: 1, removed: 0 }, '2025-01-01': { added: 2, removed: 0 }, '2026-01-10': { added: 3, removed: 0 } } }),
    );
    expect(Object.keys(f.days)).toEqual(['2025-01-01', '2026-01-10', '2026-12-05']);
    const shuffled: StatsFile = { formatVersion: 1, device: 'k3j4h5g6f7d8', days: { '2026-12-05': { added: 1, removed: 0 }, '2025-01-01': { added: 2, removed: 0 } } };
    expect(serializeStats(shuffled).indexOf('2025-01-01')).toBeLessThan(serializeStats(shuffled).indexOf('2026-12-05'));
  });

  it('leaves out bad days and keeps the good ones', () => {
    const f = parseStats(
      JSON.stringify({
        formatVersion: 1,
        device: 'k3j4h5g6f7d8',
        days: {
          '2026-12-05': { added: 4, removed: 2 },
          '2026-02-30': { added: 1, removed: 0 },
          yesterday: { added: 1, removed: 0 },
          '2026-12-01': { added: -1, removed: 0 },
          '2026-12-02': { added: 1.5, removed: 0 },
          '2026-12-03': { added: '7', removed: 0 },
          '2026-12-04': { added: 1 },
          '2026-11-30': null,
          '2026-11-29': { added: 0, removed: 9 },
        },
      }),
    );
    expect(f.days).toEqual({ '2026-11-29': { added: 0, removed: 9 }, '2026-12-05': { added: 4, removed: 2 } });
  });

  it('refuses a file that is not a record', () => {
    for (const text of [
      '{}',
      'not json',
      '',
      '[]',
      'null',
      '{"formatVersion":2,"device":"k3j4h5g6f7d8","days":{}}',
      '{"formatVersion":"1","device":"k3j4h5g6f7d8","days":{}}',
      '{"formatVersion":1,"days":{}}',
      '{"formatVersion":1,"device":"","days":{}}',
      '{"formatVersion":1,"device":7,"days":{}}',
      '{"formatVersion":1,"device":"k3j4h5g6f7d8"}',
      '{"formatVersion":1,"device":"k3j4h5g6f7d8","days":[]}',
    ]) {
      expect(() => parseStats(text), text).toThrow(InvalidStatsError);
    }
  });
});

describe('recordDelta', () => {
  const f0 = emptyStats('k3j4h5g6f7d8');

  it('adds words to added and words taken out to removed, edit by edit', () => {
    const f = recordDelta(recordDelta(f0, '2026-12-05', 120), '2026-12-05', -30);
    expect(f.days['2026-12-05']).toEqual({ added: 120, removed: 30 });
  });

  it('starts a new day at zero and leaves the others alone', () => {
    const a = recordDelta(f0, '2026-12-04', 10);
    const b = recordDelta(a, '2026-12-05', -4);
    expect(b.days).toEqual({ '2026-12-04': { added: 10, removed: 0 }, '2026-12-05': { added: 0, removed: 4 } });
    // Nothing is changed in place.
    expect(a.days).toEqual({ '2026-12-04': { added: 10, removed: 0 } });
    expect(f0.days).toEqual({});
  });

  it('returns the same object for 0', () => {
    const a = recordDelta(f0, '2026-12-04', 10);
    expect(recordDelta(a, '2026-12-04', 0)).toBe(a);
    expect(recordDelta(a, '2026-12-09', 0)).toBe(a);
  });
});

/** A random record of up to 12 days within a month, with counters up to 500. */
function randomFile(rand: () => number): StatsFile {
  const days: StatsFile['days'] = {};
  const n = Math.floor(rand() * 12);
  for (let i = 0; i < n; i++) {
    days[addDays('2026-11-01', Math.floor(rand() * 30))] = { added: Math.floor(rand() * 500), removed: Math.floor(rand() * 500) };
  }
  return { formatVersion: 1, device: 'k3j4h5g6f7d8', days };
}

describe('mergeSameDevice', () => {
  it('takes the larger of each counter for each day', () => {
    const a: StatsFile = { formatVersion: 1, device: 'k3j4h5g6f7d8', days: { '2026-12-04': { added: 10, removed: 5 }, '2026-12-05': { added: 1, removed: 0 } } };
    const b: StatsFile = { formatVersion: 1, device: 'k3j4h5g6f7d8', days: { '2026-12-05': { added: 0, removed: 7 }, '2026-12-06': { added: 3, removed: 0 } } };
    expect(mergeSameDevice(a, b).days).toEqual({
      '2026-12-04': { added: 10, removed: 5 },
      '2026-12-05': { added: 1, removed: 7 },
      '2026-12-06': { added: 3, removed: 0 },
    });
  });

  it('keeps unknown keys from both sides, the first side winning a clash', () => {
    const a: StatsFile = { ...emptyStats('k3j4h5g6f7d8'), extra: { x: 1, both: 'a' } };
    const b: StatsFile = { ...emptyStats('k3j4h5g6f7d8'), extra: { y: 2, both: 'b' } };
    expect(mergeSameDevice(a, b).extra).toEqual({ x: 1, y: 2, both: 'a' });
    expect(mergeSameDevice(emptyStats('k3j4h5g6f7d8'), emptyStats('k3j4h5g6f7d8')).extra).toBeUndefined();
  });

  it(`is commutative, associative and idempotent, and never lowers a counter (${RUNS} runs, seed ${SEED})`, () => {
    const rand = prng(SEED);
    for (let i = 0; i < RUNS; i++) {
      const [a, b, c] = [randomFile(rand), randomFile(rand), randomFile(rand)];
      const ab = mergeSameDevice(a, b);
      expect(serializeStats(ab)).toBe(serializeStats(mergeSameDevice(b, a)));
      expect(serializeStats(mergeSameDevice(ab, c))).toBe(serializeStats(mergeSameDevice(a, mergeSameDevice(b, c))));
      expect(serializeStats(mergeSameDevice(a, a))).toBe(serializeStats(a));
      for (const side of [a, b]) {
        for (const [day, n] of Object.entries(side.days)) {
          expect(ab.days[day]!.added).toBeGreaterThanOrEqual(n.added);
          expect(ab.days[day]!.removed).toBeGreaterThanOrEqual(n.removed);
        }
      }
    }
  });
});

describe('dailyTotals', () => {
  it('sums added less removed per day over several files', () => {
    const a: StatsFile = { formatVersion: 1, device: 'aaaaaaaaaaaa', days: { '2026-12-04': { added: 100, removed: 20 }, '2026-12-05': { added: 10, removed: 45 } } };
    const b: StatsFile = { formatVersion: 1, device: 'bbbbbbbbbbbb', days: { '2026-12-05': { added: 50, removed: 0 }, '2026-12-03': { added: 0, removed: 0 } } };
    const t = dailyTotals([a, b]);
    expect([...t.entries()]).toEqual([
      ['2026-12-03', 0],
      ['2026-12-04', 80],
      ['2026-12-05', 15],
    ]);
    expect(dailyTotals([a]).get('2026-12-05')).toBe(-35);
    expect(dailyTotals([]).size).toBe(0);
  });
});

describe('the path of a device’s file', () => {
  it('is stats/<id>.json', () => {
    expect(STATS_DIR).toBe('stats/');
    expect(statsPath('k3j4h5g6f7d8')).toBe('stats/k3j4h5g6f7d8.json');
    expect(deviceOfStatsPath('stats/k3j4h5g6f7d8.json')).toBe('k3j4h5g6f7d8');
    expect(STATS_PATH_RE.test('stats/k3j4h5g6f7d8.json')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const p of [
      'stats/a.json',
      'stats/K3J4H5G6F7D8.json',
      'stats/x/y.json',
      'manuscript/k3j4h5g6f7d8.json',
      'stats/k3j4h5g6f7d8.json~',
      'stats/k3j4h5g6f7d8.txt',
      'stats/k3j4h5g6f7d8',
      '/stats/k3j4h5g6f7d8.json',
      'stats/k3j4h5g6f7d8a.json',
      'stats/k3j4-5g6f7d8.json',
      'stats/notes.txt',
      'stats/.DS_Store',
    ]) {
      expect(deviceOfStatsPath(p), p).toBeNull();
      expect(STATS_PATH_RE.test(p), p).toBe(false);
    }
  });
});
