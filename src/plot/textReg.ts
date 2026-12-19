// Text registers (src/plot/types.ts TextReg): a name, a title or a happening's text, with the stamps
// of the values it was made from. A plain register (src/world/registers.ts) keeps the later of two
// values and so would drop one of two texts changed on two devices apart; this one sees that
// neither copy was made from the other and keeps both (spec: "nothing written is thrown away").
// Pure; every device merging the same two copies, in either order, gets the same register.
import { EPOCH, regTime, setReg } from '../world/registers';
import type { TextReg } from './types';

/** At most this many earlier stamps are kept: a device that missed more edits than this of one text merges as if apart. */
export const PAST_MAX = 32;

/** The last moment a stamp may hold, as src/world/registers.ts has it. */
const LATEST = Date.parse('9999-12-30T23:59:59.999Z');

const moment = (at: string): number => (regTime(at) === null ? -Infinity : Date.parse(at));
const byMoment = (a: string, b: string): number => moment(a) - moment(b) || (a < b ? -1 : a > b ? 1 : 0);

/** A text set now, made from nothing. */
export function newText(v: string, at: Date): TextReg {
  return { v, at: at.toISOString(), past: [] };
}

/** A text register no device has set: it loses to any that was. */
export function blankText(v = ''): TextReg {
  return { v, at: EPOCH, past: [] };
}

/** `stamps` without repeats, oldest first, the latest PAST_MAX. */
function pastOf(stamps: readonly string[]): string[] {
  return [...new Set(stamps)].filter((s) => regTime(s) !== null).sort(byMoment).slice(-PAST_MAX);
}

/** The register set to `v` now: stamped as setReg stamps (always after what it holds), remembering what it was made from. */
export function setText(reg: TextReg, v: string, now: Date = new Date()): TextReg {
  if (reg.v === v) return reg;
  const { at } = setReg({ v: reg.v, at: reg.at }, v, now);
  return { v, at, past: pastOf([...reg.past, reg.at]) };
}

/** Whether `b` was made from `a` (or `a` was never set). */
function madeFrom(b: TextReg, a: TextReg): boolean {
  return a.at === EPOCH || regTime(a.at) === null || b.past.includes(a.at);
}

export type TextClash = 'none' | 'longer' | 'both' | 'later';

/**
 * Two copies of a text register as one. When one was made from the other, that one, with no clash.
 * When neither was (changed on two devices apart): with `join` (a happening's title or text) the one
 * that holds the other ('longer') or both, the earlier first, joined by `join` ('both'); without
 * (a name) the later ('later'). The merged register is stamped after both and made from both, so
 * either device merging it again with its own copy gets it back.
 */
export function mergeText(a: TextReg, b: TextReg, join: string | null): { reg: TextReg; clash: TextClash } {
  if (a.at === b.at && a.v === b.v) {
    const past = pastOf([...a.past, ...b.past]);
    return { reg: past.join() === a.past.join() ? a : { v: a.v, at: a.at, past }, clash: 'none' };
  }
  if (madeFrom(b, a) && !madeFrom(a, b)) return { reg: b, clash: 'none' };
  if (madeFrom(a, b) && !madeFrom(b, a)) return { reg: a, clash: 'none' };
  const [first, second] = byMoment(a.at, b.at) < 0 || (a.at === b.at && a.v < b.v) ? [a, b] : [b, a];
  const latest = Math.max(moment(a.at), moment(b.at));
  const at = new Date(Math.min(latest + 1, LATEST)).toISOString();
  const past = pastOf([...a.past, ...b.past, a.at, b.at]);
  if (a.v === b.v) return { reg: { v: a.v, at, past }, clash: 'none' };
  if (join === null) return { reg: { v: second.v, at, past }, clash: 'later' };
  const holder = first.v.includes(second.v) ? first : second.v.includes(first.v) ? second : null;
  if (holder) return { reg: { v: holder.v, at, past }, clash: 'longer' };
  return { reg: { v: `${first.v}${join}${second.v}`, at, past }, clash: 'both' };
}
