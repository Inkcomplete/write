import { describe, expect, it } from 'vitest';
import { HISTORY_CAP_BYTES, MANIFEST_GAP_MS, shouldKeepWhileWriting, toThin, WRITING_GAP_MS, type ThinCandidate } from './policy';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = new Date('2027-03-10T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let seq = 0;
function v(itemId: string, ageMs: number, extra: Partial<ThinCandidate> = {}): ThinCandidate {
  return { id: `v${seq++}`, itemId, at: ago(ageMs), bytes: 10, marked: false, ...extra };
}

describe('shouldKeepWhileWriting', () => {
  it('keeps when nothing was kept yet', () => {
    expect(shouldKeepWhileWriting(null, NOW)).toBe(true);
  });
  it('keeps once ten minutes have passed since the last version, not before', () => {
    expect(shouldKeepWhileWriting(new Date(NOW.getTime() - 9 * MIN), NOW)).toBe(false);
    expect(shouldKeepWhileWriting(new Date(NOW.getTime() - 10 * MIN), NOW)).toBe(true);
    expect(WRITING_GAP_MS).toBe(10 * MIN);
  });
  it('takes another gap (project.json: one an hour)', () => {
    expect(MANIFEST_GAP_MS).toBe(HOUR);
    expect(shouldKeepWhileWriting(new Date(NOW.getTime() - 59 * MIN), NOW, MANIFEST_GAP_MS)).toBe(false);
    expect(shouldKeepWhileWriting(new Date(NOW.getTime() - 60 * MIN), NOW, MANIFEST_GAP_MS)).toBe(true);
  });
  it('a time after now (a clock that was ahead) counts as now: it does not make every save keep a version', () => {
    expect(shouldKeepWhileWriting(new Date(NOW.getTime() + 3 * DAY), NOW)).toBe(false);
    expect(shouldKeepWhileWriting(new Date(NOW.getTime() + 1), NOW)).toBe(false);
  });
});

describe('toThin: the bands', () => {
  it('keeps everything from the last 24 hours', () => {
    const vs = Array.from({ length: 200 }, (_, i) => v('a', i * 7 * MIN)); // every 7 minutes, ~23 h
    expect(toThin(vs, NOW, HISTORY_CAP_BYTES)).toEqual([]);
  });

  it('keeps one per hour from 24 hours to 7 days, the newest of each hour', () => {
    // Four versions in each hour between 2 and 6 days old.
    const vs: ThinCandidate[] = [];
    for (let h = 48; h < 144; h++) for (const m of [5, 20, 35, 50]) vs.push(v('a', h * HOUR + m * MIN));
    vs.push(v('a', 0)); // the newest of the item
    const gone = new Set(toThin(vs, NOW, HISTORY_CAP_BYTES));
    const left = vs.filter((x) => !gone.has(x.id));
    const hours = new Map<number, ThinCandidate[]>();
    for (const x of left) {
      const k = Math.floor(Date.parse(x.at) / HOUR);
      hours.set(k, [...(hours.get(k) ?? []), x]);
    }
    for (const xs of hours.values()) expect(xs).toHaveLength(1);
    // Every hour that had versions still has one, and it is that hour's newest.
    for (let h = 48; h < 144; h++) {
      const inHour = vs.filter((x) => Math.floor(Date.parse(x.at) / HOUR) === Math.floor((NOW.getTime() - h * HOUR - 5 * MIN) / HOUR));
      const kept = inHour.filter((x) => !gone.has(x.id));
      expect(kept).toHaveLength(1);
      expect(kept[0]!.at).toBe(inHour.map((x) => x.at).sort().at(-1));
    }
  });

  it('keeps one per day from 7 to 30 days, and one per week after that', () => {
    const vs: ThinCandidate[] = [v('a', 0)];
    for (let hrs = 8 * 24; hrs < 120 * 24; hrs += 3) vs.push(v('a', hrs * HOUR)); // every 3 hours, 8 to 120 days old
    const gone = new Set(toThin(vs, NOW, HISTORY_CAP_BYTES));
    const left = vs.filter((x) => !gone.has(x.id) && Date.parse(x.at) < NOW.getTime() - 7 * DAY);
    const daily = left.filter((x) => Date.parse(x.at) > NOW.getTime() - 30 * DAY);
    const weekly = left.filter((x) => Date.parse(x.at) <= NOW.getTime() - 30 * DAY);
    const perKey = (xs: ThinCandidate[], size: number) => {
      const m = new Map<number, number>();
      for (const x of xs) m.set(Math.floor(Date.parse(x.at) / size), (m.get(Math.floor(Date.parse(x.at) / size)) ?? 0) + 1);
      return m;
    };
    expect([...perKey(daily, DAY).values()].every((c) => c === 1)).toBe(true);
    expect(daily.length).toBeGreaterThanOrEqual(21);
    expect([...perKey(weekly, 7 * DAY).values()].every((c) => c === 1)).toBe(true);
    expect(weekly.length).toBeGreaterThanOrEqual(12);
    expect(weekly.length).toBeLessThanOrEqual(14);
  });

  it('thins each item on its own', () => {
    // NOW is on the hour: 3 days and 5 or 20 minutes ago is the same hour.
    const vs = [v('a', 3 * DAY + 5 * MIN), v('a', 3 * DAY + 20 * MIN), v('b', 3 * DAY + 10 * MIN), v('b', 0)];
    const gone = toThin(vs, NOW, HISTORY_CAP_BYTES);
    expect(gone).toEqual([vs[1]!.id]);
  });

  it('never returns a marked version', () => {
    const vs: ThinCandidate[] = [];
    for (let h = 30; h < 2000; h += 1) vs.push(v('a', h * HOUR + 10 * MIN, { marked: h % 3 === 0 }));
    const gone = new Set(toThin(vs, NOW, HISTORY_CAP_BYTES));
    expect(vs.filter((x) => x.marked).every((x) => !gone.has(x.id))).toBe(true);
    expect(gone.size).toBeGreaterThan(0);
  });

  it('always leaves the newest version of every item, however old', () => {
    const vs = [v('a', 400 * DAY), v('a', 400 * DAY + HOUR), v('b', 90 * DAY), v('c', 2 * DAY)];
    const gone = new Set(toThin(vs, NOW, HISTORY_CAP_BYTES));
    expect(gone.has(vs[0]!.id)).toBe(false);
    expect(gone.has(vs[2]!.id)).toBe(false);
    expect(gone.has(vs[3]!.id)).toBe(false);
  });

  it('a version dated in the future counts as new', () => {
    const vs = [v('a', -2 * DAY), v('a', -2 * DAY + MIN), v('a', 0)];
    expect(toThin(vs, NOW, HISTORY_CAP_BYTES)).toEqual([]);
  });
});

describe('toThin: the cap', () => {
  it('over the cap, removes unmarked versions oldest first until the book is under it', () => {
    const vs = [v('a', 5 * HOUR, { bytes: 40 }), v('a', 4 * HOUR, { bytes: 40 }), v('a', 3 * HOUR, { bytes: 40 }), v('a', 0, { bytes: 40 })];
    expect(toThin(vs, NOW, 100)).toEqual([vs[0]!.id, vs[1]!.id]);
  });

  it('measures the cap on unmarked text only: kept versions are neither counted nor removed (F23)', () => {
    const vs = [v('a', 5 * HOUR, { bytes: 500, marked: true }), v('a', 4 * HOUR, { bytes: 40 }), v('a', 3 * HOUR, { bytes: 40 }), v('a', 0, { bytes: 40 })];
    expect(toThin(vs, NOW, 120)).toEqual([]);
    expect(toThin(vs, NOW, 100)).toEqual([vs[1]!.id]);
  });

  it('removes the newest version of an item only after every older unmarked version', () => {
    const vs = [v('a', 9 * HOUR, { bytes: 30 }), v('b', 8 * HOUR, { bytes: 30 }), v('b', 1 * HOUR, { bytes: 30 }), v('c', 0, { bytes: 30 })];
    // a's only version is older than b's older one, but it is a's newest: b's older one goes first.
    expect(toThin(vs, NOW, 90)).toEqual([vs[1]!.id]);
    expect(toThin(vs, NOW, 60)).toEqual([vs[1]!.id, vs[0]!.id]);
  });

  it('when kept versions alone pass the cap, nothing more is removed for them', () => {
    const vs = [v('a', 2 * HOUR, { bytes: 200, marked: true }), v('a', HOUR, { bytes: 10 }), v('b', 0, { bytes: 10 })];
    expect(toThin(vs, NOW, 100)).toEqual([]);
  });

  it('bands and cap together, in one call, never twice the same id', () => {
    const vs = [v('a', 3 * DAY + 5 * MIN, { bytes: 40 }), v('a', 3 * DAY + 20 * MIN, { bytes: 40 }), v('a', HOUR, { bytes: 40 }), v('a', 0, { bytes: 40 })];
    const gone = toThin(vs, NOW, 90);
    expect(gone).toEqual([vs[1]!.id, vs[0]!.id]);
  });

  it('the cap is 50 MB', () => {
    expect(HISTORY_CAP_BYTES).toBe(50_000_000);
  });
});
