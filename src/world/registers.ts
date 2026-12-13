// Registers (plan D2): one value and the time it was set. Two copies of a register merge to the one
// set later; a tie goes to the greater value, so every device picks the same one whatever the order.
import { timeOf } from '../share/shareRecord';
import type { Reg } from './types';

/** The time of a register nothing has set: it loses to any register that was. */
export const EPOCH = '1970-01-01T00:00:00.000Z';

/**
 * The last moment a world record's time may hold: the end of 9999-12-30 in UTC. A later one, however
 * it is spelled, is not a time to the world (a hand edit or a hostile file): setReg stamps 1 ms
 * after the time a register holds, and past year 9999 in UTC that would no longer be written as a
 * time, so the writer's change would lose to everything.
 */
const LATEST = Date.parse('9999-12-30T23:59:59.999Z');

/** `v` when it is a time (timeOf of src/share/shareRecord.ts) no later than LATEST; null otherwise. */
export function regTime(v: unknown): string | null {
  const at = timeOf(v);
  return at !== null && Date.parse(at) <= LATEST ? at : null;
}

/** The moment of a register's time in milliseconds, or -Infinity for one that is not a time. */
function momentOf(at: string): number {
  return regTime(at) === null ? -Infinity : Date.parse(at);
}

/** A stable spelling of a value, for comparing: object keys in name order. */
function spell(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x !== null && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  ) ?? 'undefined';
}

/**
 * The register set to `v` now. An unchanged value gives back the same register. A change is
 * stamped with the time now, or 1 ms after the register's own time if that is later (a device with
 * a slow clock: Review Focus 3), so a change made here always beats what this device holds.
 */
export function setReg<T>(reg: Reg<T>, v: T, now: Date = new Date()): Reg<T> {
  if (spell(reg.v) === spell(v)) return reg;
  const held = momentOf(reg.at);
  // Never past LATEST: a stamp regTime would not read would lose to everything (at LATEST itself the change ties, and the tie rule decides).
  const at = Number.isFinite(held) && held >= now.getTime() ? new Date(Math.min(held + 1, LATEST)) : now;
  return { v, at: at.toISOString() };
}

/** The later of two registers; with equal moments, the one whose value spells greater, then whose time does. */
export function mergeReg<T>(a: Reg<T>, b: Reg<T>): Reg<T> {
  const ta = momentOf(a.at);
  const tb = momentOf(b.at);
  if (ta !== tb) return ta > tb ? a : b;
  const va = spell(a.v);
  const vb = spell(b.v);
  if (va !== vb) return va > vb ? a : b;
  return a.at >= b.at ? a : b;
}
