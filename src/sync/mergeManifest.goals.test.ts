// Step 10, T2 (preflight F13, G7): a book's goals merge per key. The last block has one device on
// the build before this step, which keeps `goals` whole (./testing/mergeManifestBeforeGoals.ts).
import { describe, expect, it } from 'vitest';
import type { Manifest } from '../project/types';
import { goalsOf } from '../goals/goals';
import { parseManifest, serializeManifest } from '../project/manifest';
import { mergeManifest } from './mergeManifest';
import { mergeManifest as mergeBefore } from './testing/mergeManifestBeforeGoals';

const book = (goals?: unknown, extra: Partial<Manifest> = {}): Manifest => ({
  formatVersion: 1,
  id: 'book00000001',
  title: 'My Book',
  kind: 'novel',
  binder: [],
  plotLines: [],
  cells: {},
  beatTemplate: null,
  ...extra,
  ...(goals === undefined ? {} : { goals }),
});
const script = (goals?: unknown): Manifest => book(goals, { formatVersion: 2, kind: 'screenplay' });

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

const merge = (base: Manifest | null, local: Manifest, remote: Manifest) =>
  mergeManifest(base && deepFreeze(base), deepFreeze(local), deepFreeze(remote));

const TARGET = 'The book’s target was changed on both devices. It keeps this device’s target.';
const DEADLINE = 'The book’s deadline was changed on both devices. It keeps this device’s deadline.';
const DAILY = 'The book’s daily goal was changed on both devices. It keeps this device’s daily goal.';

describe('book goals', () => {
  it('a book with no goals on either device gains no key, with or without a base, novel or screenplay', () => {
    for (const make of [book, script])
      for (const base of [make(), null]) {
        const r = merge(base, make(), make());
        expect(Object.hasOwn(r.merged, 'goals')).toBe(false);
        expect(r.clashes).toEqual([]);
        expect(serializeManifest(r.merged)).toBe(serializeManifest(make()));
        // And exactly what the build before this step gives.
        expect(r).toEqual(mergeBefore(base, make(), make()));
      }
  });

  it('each goal set on one device only is taken, with or without a base', () => {
    const cases = [{ target: 80000 }, { deadline: '2027-03-01' }, { daily: 500, dailySince: '2026-12-08' }];
    for (const goals of cases)
      for (const base of [book(), null]) {
        expect(merge(base, book(), book(goals))).toEqual({ merged: book(goals), clashes: [] });
        expect(merge(base, book(goals), book())).toEqual({ merged: book(goals), clashes: [] });
      }
  });

  it('different goals changed on the two devices both land, and nothing is said', () => {
    const base = book({ target: 80000, deadline: '2027-03-01' });
    const local = book({ target: 90000, deadline: '2027-03-01' });
    const remote = book({ target: 80000, deadline: '2027-06-01', daily: 500, dailySince: '2026-12-08' });
    const r = merge(base, local, remote);
    expect(r.merged.goals).toEqual({ target: 90000, deadline: '2027-06-01', daily: 500, dailySince: '2026-12-08' });
    expect(r.clashes).toEqual([]);
    expect(merge(base, remote, local).merged.goals).toEqual(r.merged.goals);
  });

  it('a goal removed on one device and unchanged on the other is removed; the last one takes the key with it', () => {
    const base = book({ target: 80000, daily: 500, dailySince: '2026-12-01' });
    const r = merge(base, book({ target: 80000 }), base);
    expect(r).toEqual({ merged: book({ target: 80000 }), clashes: [] });
    expect(merge(base, base, book({ target: 80000 }))).toEqual(r);
    const gone = merge(base, book(), base);
    expect(Object.hasOwn(gone.merged, 'goals')).toBe(false);
    expect(gone.clashes).toEqual([]);
    expect(Object.hasOwn(merge(base, base, book()).merged, 'goals')).toBe(false);
  });

  it('a goal changed on both devices keeps this device’s, with its sentence; the same change on both is no clash', () => {
    const base = book({ target: 80000, deadline: '2027-03-01', daily: 500, dailySince: '2026-12-01' });
    const local = book({ target: 90000, deadline: '2027-04-01', daily: 600, dailySince: '2026-12-05' });
    const remote = book({ target: 70000, deadline: '2027-05-01', daily: 400, dailySince: '2026-12-07' });
    const r = merge(base, local, remote);
    expect(r.merged.goals).toEqual(local.goals);
    expect(r.clashes).toEqual([TARGET, DEADLINE, DAILY]);
    expect(merge(null, local, remote)).toEqual(r);
    expect(merge(base, local, local)).toEqual({ merged: local, clashes: [] });
    expect(merge(null, local, local)).toEqual({ merged: local, clashes: [] });
    // One clash, one sentence: the others merge quietly.
    const one = merge(base, book({ ...(base.goals as object), target: 90000 }), book({ ...(base.goals as object), target: 70000, deadline: '2027-05-01' }));
    expect(one.clashes).toEqual([TARGET]);
    expect(one.merged.goals).toEqual({ target: 90000, deadline: '2027-05-01', daily: 500, dailySince: '2026-12-01' });
  });

  it('a goal removed here and changed there: this device’s choice is kept, as the sentence says', () => {
    const base = book({ target: 80000, daily: 500, dailySince: '2026-12-01' });
    const removed = book({ target: 80000 });
    const changed = book({ target: 80000, daily: 700, dailySince: '2026-12-07' });
    const here = merge(base, removed, changed);
    expect(here.merged.goals).toEqual({ target: 80000 });
    expect(here.clashes).toEqual([DAILY]);
    const there = merge(base, changed, removed);
    expect(there.merged.goals).toEqual(changed.goals);
    expect(there.clashes).toEqual([DAILY]);
  });

  it('dailySince follows the side whose daily goal was taken, and is never spoken of', () => {
    const base = book({ daily: 500, dailySince: '2026-12-01' });
    const changed = book({ daily: 600, dailySince: '2026-12-07' });
    expect(merge(base, base, changed).merged.goals).toEqual(changed.goals);
    expect(merge(base, changed, base).merged.goals).toEqual(changed.goals);
    // Both set the same daily goal, on different days, with no start in common: the later day (less debt), on both.
    const other = book({ daily: 600, dailySince: '2026-12-09' });
    for (const [l, r] of [[changed, other], [other, changed]] as const) {
      const res = merge(null, l, r);
      expect(res.merged.goals).toEqual(other.goals);
      expect(res.clashes).toEqual([]);
    }
    // The debt cleared on one device (the day alone moved): it lands.
    const cleared = book({ daily: 500, dailySince: '2026-12-20' });
    expect(merge(base, base, cleared)).toEqual({ merged: cleared, clashes: [] });
    expect(merge(base, cleared, base)).toEqual({ merged: cleared, clashes: [] });
    // Cleared on both, on different days: the later day.
    const earlier = book({ daily: 500, dailySince: '2026-12-15' });
    expect(merge(base, earlier, cleared)).toEqual({ merged: cleared, clashes: [] });
    expect(merge(base, cleared, earlier)).toEqual({ merged: cleared, clashes: [] });
    // A clash on the daily goal keeps this device's goal with this device's day.
    const clash = merge(base, changed, book({ daily: 400, dailySince: '2026-12-30' }));
    expect(clash.merged.goals).toEqual(changed.goals);
    expect(clash.clashes).toEqual([DAILY]);
  });

  it('keeps this device’s order of keys, then the other device’s new ones; `goals` stays where this device’s file has it', () => {
    const r = merge(book(), book({ deadline: '2027-03-01', target: 80000 }), book({ daily: 500, dailySince: '2026-12-08', target: 80000 }));
    expect(Object.keys(r.merged.goals as object)).toEqual(['deadline', 'target', 'daily', 'dailySince']);
    const local = { formatVersion: 1, id: 'book00000001', goals: { target: 80000 }, title: 'My Book', kind: 'novel', binder: [], plotLines: [], cells: {}, beatTemplate: null } as Manifest;
    expect(Object.keys(merge(null, local, book({ daily: 5, dailySince: '2026-12-08' })).merged)).toEqual(Object.keys(local));
  });

  it('a key inside goals that this version does not know merges as one value, and is never dropped or spoken of', () => {
    const base = book({ target: 80000, perChapter: { ch1: 3000 } });
    expect(merge(base, base, book({ target: 80000, perChapter: { ch1: 4000 } })).merged.goals).toEqual({ target: 80000, perChapter: { ch1: 4000 } });
    expect(merge(base, book({ target: 90000, perChapter: { ch1: 3000 } }), base).merged.goals).toEqual({ target: 90000, perChapter: { ch1: 3000 } });
    const both = merge(base, book({ target: 80000, perChapter: { ch1: 1 } }), book({ target: 80000, perChapter: { ch1: 2 } }));
    expect(both.merged.goals).toEqual({ target: 80000, perChapter: { ch1: 1 } });
    expect(both.clashes).toEqual([]);
  });

  it('a value of a known key that this version cannot read is merged as it is, not read', () => {
    const r = merge(book(), book(), book({ target: 'lots', daily: 500, dailySince: '2026-12-08' }));
    expect(r.merged.goals).toEqual({ target: 'lots', daily: 500, dailySince: '2026-12-08' });
    expect(goalsOf(r.merged)).toEqual({ daily: 500, dailySince: '2026-12-08' });
  });

  it('a `goals` that is not an object cannot be merged per key: it merges whole, as the build before did', () => {
    const cases: [Manifest | null, Manifest, Manifest][] = [
      [book({ target: 1 }), book(5), book({ target: 2 })],
      [book({ target: 1 }), book({ target: 1 }), book([1, 2])],
      [null, book('x'), book({ target: 2 })],
      [book(5), book(5), book()],
    ];
    for (const [b, l, r] of cases) expect(merge(b, l, r)).toEqual(mergeBefore(b, l, r));
  });

  it('the rest of the book merges as it did: a title changed there and a goal changed here', () => {
    const base = book({ target: 80000 });
    const r = merge(base, book({ target: 90000 }), book({ target: 80000 }, { title: 'The Salt Road' }));
    expect(r).toEqual({ merged: book({ target: 90000 }, { title: 'The Salt Road' }), clashes: [] });
  });

  it('a screenplay’s goals merge the same way', () => {
    const r = merge(script({ target: 20000 }), script({ target: 25000 }), script({ target: 20000, daily: 300, dailySince: '2026-12-08' }));
    expect(r).toEqual({ merged: script({ target: 25000, daily: 300, dailySince: '2026-12-08' }), clashes: [] });
  });

  it('inputs are not changed, and the merged goals are a new object', () => {
    const local = book({ target: 80000 });
    const r = merge(local, local, local);
    expect(r.merged.goals).toEqual(local.goals);
    expect(r.merged.goals).not.toBe(local.goals);
  });

  // ---- property ----

  /** mulberry32 */
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('property: with no clash the two devices merge to the same goals; with one, each keeps its own and says so; no goal either side holds unchanged is ever lost', () => {
    const seed = Number(process.env.GOALS_MERGE_SEED ?? 20261208);
    const runs = Number(process.env.GOALS_MERGE_RUNS ?? 400);
    const rand = rng(seed);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
    const DAYS = ['2026-12-01', '2026-12-08', '2027-01-15'];
    const randomGoals = (from?: Record<string, unknown>): Record<string, unknown> | undefined => {
      const g: Record<string, unknown> = { ...from };
      for (const key of ['target', 'deadline', 'daily'] as const) {
        const roll = rand();
        if (roll < 0.5) continue; // untouched
        if (roll < 0.65) delete g[key];
        else g[key] = key === 'deadline' ? pick(DAYS) : pick([100, 500, 80000]);
        if (key === 'daily') {
          if (g.daily === undefined) delete g.dailySince;
          else if (g.daily !== from?.daily) g.dailySince = pick(DAYS);
        }
      }
      // Sometimes the debt alone is cleared.
      if (g.daily !== undefined && g.daily === from?.daily && rand() < 0.2) g.dailySince = pick(DAYS);
      return Object.keys(g).length ? g : undefined;
    };
    for (let i = 0; i < runs; i++) {
      const baseGoals = rand() < 0.3 ? undefined : randomGoals();
      const base = rand() < 0.25 ? null : book(baseGoals);
      const [l, r] = [book(randomGoals(baseGoals)), book(randomGoals(baseGoals))];
      const [onL, onR] = [merge(base, l, r), merge(base, r, l)];
      const where = `seed ${seed}, run ${i}: ${JSON.stringify({ base: base?.goals, l: l.goals, r: r.goals })}`;
      const [gl, gr] = [goalsOf(onL.merged), goalsOf(onR.merged)];
      expect(onL.clashes.slice().sort(), where).toEqual(onR.clashes.slice().sort());
      const clashed = { target: onL.clashes.includes(TARGET), deadline: onL.clashes.includes(DEADLINE), daily: onL.clashes.includes(DAILY) };
      expect(onL.clashes.length, where).toBe(Object.values(clashed).filter(Boolean).length);
      for (const key of ['target', 'deadline', 'daily'] as const) {
        if (clashed[key]) {
          expect(gl[key], where).toEqual(goalsOf(l)[key]);
          expect(gr[key], where).toEqual(goalsOf(r)[key]);
        } else expect(gl[key], where).toEqual(gr[key]);
        // What both sides hold alike is what the merge holds.
        if (goalsOf(l)[key] === goalsOf(r)[key]) expect(gl[key], where).toEqual(goalsOf(l)[key]);
      }
      if (!clashed.daily) expect(gl.dailySince, where).toEqual(gr.dailySince);
      // A day is there exactly when a daily goal is.
      expect(gl.dailySince === undefined, where).toBe(gl.daily === undefined);
      // Merging the result again with either side changes nothing more (it has settled).
      expect(goalsOf(merge(onL.merged, onL.merged, onL.merged).merged), where).toEqual(gl);
    }
  });
});

describe('a device on the build before goals', () => {
  const set = book({ target: 80000, daily: 500, dailySince: '2026-12-08' });

  it('reads a file with goals, and writes it back byte for byte', () => {
    // parseManifest and serializeManifest have not changed in this step: the older build's are these.
    const text = serializeManifest(set);
    expect(serializeManifest(parseManifest(text))).toBe(text);
  });

  it('keeps goals it has when the other device changed something else', () => {
    const remote = book(set.goals, { title: 'The Salt Road' });
    expect(mergeBefore(set, set, remote)).toEqual({ merged: remote, clashes: [] });
    expect(mergeBefore(null, set, remote).merged.goals).toEqual(set.goals);
  });

  it('takes goals set or changed on the newer device, and their removal', () => {
    expect(mergeBefore(book(), book(), set)).toEqual({ merged: set, clashes: [] });
    expect(mergeBefore(null, book(), set)).toEqual({ merged: set, clashes: [] });
    const changed = book({ ...(set.goals as object), target: 90000 });
    expect(mergeBefore(set, set, changed)).toEqual({ merged: changed, clashes: [] });
    expect(Object.hasOwn(mergeBefore(set, set, book()).merged, 'goals')).toBe(false);
  });

  it('keeps them through its own edit of the book while the newer device changes one', () => {
    // The older device renamed the book; the newer one changed the target.
    const older = book(set.goals, { title: 'The Salt Road' });
    const newer = book({ ...(set.goals as object), target: 90000 });
    const onOlder = mergeBefore(set, older, newer);
    const onNewer = merge(set, newer, older);
    expect(onOlder.merged).toEqual(onNewer.merged);
    expect(goalsOf(onOlder.merged)).toEqual({ ...(set.goals as object), target: 90000 });
    expect(onOlder.merged.title).toBe('The Salt Road');
  });

  it('known limit (G7): when both hold different changes to goals, the older device keeps its own set whole and says nothing; the newer one merges per key, and can lose its own change for good', () => {
    // Goals can only differ on the older device by coming from a third, newer one: here it synced that one's deadline.
    const base = book({ target: 80000 });
    const older = book({ target: 80000, deadline: '2027-03-01' });
    const newer = book({ target: 80000, daily: 500, dailySince: '2026-12-08' });
    const onOlder = mergeBefore(base, older, newer);
    expect(onOlder).toEqual({ merged: older, clashes: [] });
    // The newer device, merging the same pair, keeps both.
    const onNewer = merge(base, newer, older);
    expect(onNewer.merged.goals).toEqual({ target: 80000, daily: 500, dailySince: '2026-12-08', deadline: '2027-03-01' });
    expect(onNewer.clashes).toEqual([]);
    // The true cost: in the other order of syncing, the newer device pushed its daily goal first and
    // the older device's whole-value result landed on top of it. The newer device then reads its
    // daily goal as removed by the other side: it is gone from every device, with no sentence.
    const afterOlderPushed = merge(newer, newer, onOlder.merged);
    expect(afterOlderPushed.merged.goals).toEqual({ target: 80000, deadline: '2027-03-01' });
    expect(afterOlderPushed.clashes).toEqual([]);
  });

  it('never drops `goals` by merging: a side without the key that changed nothing else takes the other side’s', () => {
    // Unlike labels and beats (which an older build before those steps dropped), this build keeps unknown keys.
    const r = mergeBefore(set, book(set.goals, { title: 'Renamed' }), set);
    expect(r.merged.goals).toEqual(set.goals);
  });
});
