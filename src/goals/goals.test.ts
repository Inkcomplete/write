// Step 10, T2 (preflight F13): a book's goals as read from project.json.
import { describe, expect, it } from 'vitest';
import { createManifest, parseManifest, serializeManifest } from '../project/manifest';
import { GOAL_KEYS, MAX_DAILY, MAX_TARGET, goalsOf, goalsRecord, isGoalValue } from './goals';

const book = (goals?: unknown) => ({ ...createManifest('The Salt Road', 'novel'), ...(goals === undefined ? {} : { goals }) });

describe('goalsOf', () => {
  it('a book with no goals has none, and its file is byte for byte what it was', () => {
    for (const kind of ['novel', 'screenplay'] as const) {
      const m = createManifest('The Salt Road', kind);
      expect(goalsOf(m)).toEqual({});
      expect(Object.hasOwn(m, 'goals')).toBe(false);
      const text = serializeManifest(m);
      expect(text).not.toContain('goals');
      expect(serializeManifest(parseManifest(text))).toBe(text);
    }
  });

  it('reads the four keys', () => {
    const goals = { target: 80000, deadline: '2027-03-01', daily: 500, dailySince: '2026-12-08' };
    expect(goalsOf(book(goals))).toEqual(goals);
    expect(GOAL_KEYS).toEqual(['target', 'deadline', 'daily', 'dailySince']);
  });

  it('a file with goals, known and unknown keys alike, round-trips byte for byte', () => {
    const text = serializeManifest(book({ target: 80000, perChapter: { ch1: 3000 }, daily: 'lots' }));
    expect(serializeManifest(parseManifest(text))).toBe(text);
    expect(goalsOf(parseManifest(text))).toEqual({ target: 80000 });
  });

  it('leaves out a value of the wrong type or out of range, and never throws', () => {
    const bad: unknown[] = [0, -1, 1.5, '500', null, true, [], {}, Number.NaN, MAX_TARGET + 1];
    for (const v of bad) expect(goalsOf(book({ target: v, daily: v === MAX_TARGET + 1 ? MAX_DAILY + 1 : v }))).toEqual({});
    for (const v of ['2026-02-30', '2026-2-3', 'tomorrow', 20270301, null, '']) expect(goalsOf(book({ deadline: v, dailySince: v }))).toEqual({});
    for (const v of [5, 'x', null, [], [{ target: 5 }], true]) {
      expect(goalsOf(book(v))).toEqual({});
      expect(goalsRecord(book(v))).toBeUndefined();
    }
  });

  it('takes the ends of the ranges; a deadline may be any real day, past ones too', () => {
    expect(goalsOf(book({ target: 1, daily: 1, deadline: '1999-12-31' }))).toEqual({ target: 1, daily: 1, deadline: '1999-12-31' });
    expect(goalsOf(book({ target: MAX_TARGET, daily: MAX_DAILY }))).toEqual({ target: MAX_TARGET, daily: MAX_DAILY });
    expect(goalsOf(book({ daily: MAX_DAILY + 1, target: 12 }))).toEqual({ target: 12 });
  });

  it('isGoalValue is the same rule, per key', () => {
    expect(isGoalValue('target', 80000)).toBe(true);
    expect(isGoalValue('target', 0)).toBe(false);
    expect(isGoalValue('daily', MAX_DAILY + 1)).toBe(false);
    expect(isGoalValue('deadline', '2027-03-01')).toBe(true);
    expect(isGoalValue('dailySince', '2027-02-29')).toBe(false);
  });
});
