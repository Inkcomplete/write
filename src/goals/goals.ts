// A book's goals (step 10, plan D5, preflight F13): the target, the deadline, the daily goal and the
// day the daily goal counts from. They live in project.json under `goals`, written only once the
// writer sets one, in a novel and a screenplay alike. Never sent to Claude or anywhere but the
// writer's own storage.
import type { Manifest } from '../project/types';
import { isDay, type Day } from './days';
import type { Goals } from './progress';

export type { Goals };

/** The keys of `goals` this version knows. */
export const GOAL_KEYS = ['target', 'deadline', 'daily', 'dailySince'] as const;
export type GoalKey = (typeof GOAL_KEYS)[number];

/** The most words a book's target may ask for. */
export const MAX_TARGET = 10_000_000;
/** The most words a daily goal may ask for. */
export const MAX_DAILY = 100_000;

const wholeIn = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;

/**
 * Whether `value` is one this version reads for `key`: a whole number of words from 1 to
 * MAX_TARGET (the target) or MAX_DAILY (the daily goal); a real calendar day (the deadline, which
 * may be past, and the day the daily goal counts from).
 */
export function isGoalValue(key: GoalKey, value: unknown): boolean {
  if (key === 'target') return wholeIn(value, MAX_TARGET);
  if (key === 'daily') return wholeIn(value, MAX_DAILY);
  return typeof value === 'string' && isDay(value);
}

/** `goals` when it is an object of its own keys, else undefined (absent, or a hand-edited value this version cannot read). */
export function goalsRecord(m: Pick<Manifest, 'goals'>): Record<string, unknown> | undefined {
  const g = m.goals;
  return typeof g === 'object' && g !== null && !Array.isArray(g) ? (g as Record<string, unknown>) : undefined;
}

/**
 * The book's goals as used. The one place `Manifest.goals` is read: a value of the wrong type or
 * out of range is ignored and left in the file, as is any other key. Never throws.
 */
export function goalsOf(m: Pick<Manifest, 'goals'>): Goals {
  const g = goalsRecord(m);
  const out: Goals = {};
  if (!g) return out;
  for (const key of GOAL_KEYS) {
    const value = Object.hasOwn(g, key) ? g[key] : undefined;
    if (isGoalValue(key, value)) (out as Record<GoalKey, unknown>)[key] = value;
  }
  return out;
}

/**
 * A change of goals, as `ProjectStore.setGoals` takes it: a key left out is not touched, null
 * removes it. `dailySince` is given alone to clear the word debt (it then counts from that day);
 * when the daily goal itself changes the store sets it, whatever is given here.
 */
export interface GoalsChange {
  target?: number | null;
  deadline?: Day | null;
  daily?: number | null;
  dailySince?: Day;
}
