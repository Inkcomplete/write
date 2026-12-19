import { describe, expect, it } from 'vitest';
import { EPOCH } from '../world/registers';
import { PAST_MAX, mergeText, newText, setText } from './textReg';
import type { TextReg } from './types';

const t = (m: number) => new Date(Date.UTC(2026, 11, 19, 10, m));
const iso = (m: number) => t(m).toISOString();

describe('setText', () => {
  it('an unchanged value gives the same register back', () => {
    const r = newText('Mira', t(0));
    expect(setText(r, 'Mira', t(5))).toBe(r);
  });

  it('a change is stamped now and remembers the stamp it was made from', () => {
    const r = setText(newText('Mira', t(0)), 'Mira Vell', t(5));
    expect(r).toEqual({ v: 'Mira Vell', at: iso(5), past: [iso(0)] });
  });

  it('a slow clock still stamps after the held time', () => {
    const r = setText(newText('A', t(10)), 'B', t(5));
    expect(Date.parse(r.at)).toBe(t(10).getTime() + 1);
  });

  it('keeps at most PAST_MAX earlier stamps, the latest', () => {
    let r = newText('0', t(0));
    for (let i = 1; i <= PAST_MAX + 5; i++) r = setText(r, String(i), t(i));
    expect(r.past).toHaveLength(PAST_MAX);
    expect(r.past.at(-1)).toBe(iso(PAST_MAX + 4));
  });
});

describe('mergeText', () => {
  const base = newText('He leaves home.', t(0));

  it('one made from the other: the later one, no clash, whichever side it is on', () => {
    const later = setText(base, 'He leaves home at dawn.', t(5));
    for (const [a, b] of [[base, later], [later, base]] as [TextReg, TextReg][]) {
      expect(mergeText(a, b, '\n\n')).toEqual({ reg: later, clash: 'none' });
      expect(mergeText(a, b, null)).toEqual({ reg: later, clash: 'none' });
    }
  });

  it('the same copy: no clash', () => {
    expect(mergeText(base, base, '\n\n')).toEqual({ reg: base, clash: 'none' });
  });

  it('changed on both sides, one holding the other: the longer, stamped after both', () => {
    const a = setText(base, 'He leaves.', t(5));
    const b = setText(base, 'He leaves. Then he returns.', t(3));
    const res = mergeText(a, b, '\n\n');
    expect(res.clash).toBe('longer');
    expect(res.reg.v).toBe('He leaves. Then he returns.');
    expect(Date.parse(res.reg.at)).toBe(t(5).getTime() + 1);
    expect(res.reg.past).toEqual([iso(0), iso(3), iso(5)]);
    expect(mergeText(b, a, '\n\n')).toEqual(res);
  });

  it('changed on both sides apart: both texts, the earlier first, the same whichever side merges', () => {
    const a = setText(base, 'He leaves at dawn.', t(5));
    const b = setText(base, 'She stays.', t(3));
    const res = mergeText(a, b, '\n\n');
    expect(res).toEqual({ reg: { v: 'She stays.\n\nHe leaves at dawn.', at: new Date(t(5).getTime() + 1).toISOString(), past: [iso(0), iso(3), iso(5)] }, clash: 'both' });
    expect(mergeText(b, a, '\n\n')).toEqual(res);
    // The merged one is made from both: merging it with either gives it back with no clash.
    expect(mergeText(res.reg, a, '\n\n')).toEqual({ reg: res.reg, clash: 'none' });
    expect(mergeText(b, res.reg, '\n\n')).toEqual({ reg: res.reg, clash: 'none' });
  });

  it('a name changed on both sides: the later name wins, said as a clash', () => {
    const a = setText(base, 'Mira', t(5));
    const b = setText(base, 'Tov', t(3));
    const res = mergeText(a, b, null);
    expect(res.clash).toBe('later');
    expect(res.reg.v).toBe('Mira');
    expect(mergeText(b, a, null)).toEqual(res);
    expect(mergeText(res.reg, b, null).clash).toBe('none');
  });

  it('the same text reached on both sides apart: no clash', () => {
    const a = setText(base, 'Same', t(5));
    const b = setText(base, 'Same', t(3));
    const res = mergeText(a, b, '\n\n');
    expect(res.clash).toBe('none');
    expect(res.reg.v).toBe('Same');
    expect(mergeText(b, a, '\n\n')).toEqual(res);
  });

  it('a register never set (EPOCH) loses to any that was', () => {
    const blank: TextReg = { v: '', at: EPOCH, past: [] };
    expect(mergeText(blank, base, '\n\n')).toEqual({ reg: base, clash: 'none' });
    expect(mergeText(base, blank, null)).toEqual({ reg: base, clash: 'none' });
  });
});
