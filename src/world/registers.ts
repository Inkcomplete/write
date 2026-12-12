// Registers (plan D2): one value and the time it was set. Two copies of a register merge to the one
// set later; a tie goes to the greater value, so every device picks the same one whatever the order.
import { timeOf } from '../share/shareRecord';
import type { Reg } from './types';

/** The time of a register nothing has set: it loses to any register that was. */
export const EPOCH = '1970-01-01T00:00:00.000Z';

/** The moment of a register's time in milliseconds, or -Infinity for one that is not a time. */
function momentOf(at: string): number {
  return timeOf(at) === null ? -Infinity : Date.parse(at);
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
  const at = Number.isFinite(held) && held >= now.getTime() ? new Date(held + 1) : now;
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
