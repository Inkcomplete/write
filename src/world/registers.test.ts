import { describe, expect, it } from 'vitest';
import { timeOf } from '../share/shareRecord';
import { EPOCH, mergeReg, regTime, setReg } from './registers';
import type { Reg } from './types';

describe('setReg', () => {
  it('returns the same object when the value does not change', () => {
    const reg: Reg<{ x: number; y: number }> = { v: { x: 1, y: 2 }, at: '2026-01-01T00:00:00.000Z' };
    expect(setReg(reg, { x: 1, y: 2 }, new Date('2026-12-12T10:00:00Z'))).toBe(reg);
    const n: Reg<string | null> = { v: null, at: EPOCH };
    expect(setReg(n, null)).toBe(n);
  });

  it('stamps a change with the time now when that is later than the register', () => {
    const out = setReg({ v: 1, at: '2026-01-01T00:00:00.000Z' }, 2, new Date('2026-12-12T10:00:00Z'));
    expect(out).toEqual({ v: 2, at: '2026-12-12T10:00:00.000Z' });
  });

  it('Review Focus 3: a change on a device with a slow clock still beats what the device holds', () => {
    const out = setReg({ v: 1, at: '2030-01-01T00:00:00.000Z' }, 2, new Date('2026-12-12T10:00:00Z'));
    expect(out.at).toBe('2030-01-01T00:00:00.001Z');
    expect(out.v).toBe(2);
    expect(mergeReg(out, { v: 1, at: '2030-01-01T00:00:00.000Z' })).toEqual(out);
  });

  it('a register whose time is not a time is replaced by the time now', () => {
    expect(setReg({ v: 'a', at: 'yesterday' }, 'b', new Date('2026-12-12T10:00:00Z')).at).toBe('2026-12-12T10:00:00.000Z');
  });

  it('a register set at the very end of year 9999 is no time: a change is stamped now and still reads as a time', () => {
    // In UTC this moment is in year 10000; one more millisecond would not be written as a time at all.
    const end = '9999-12-31T23:59:59.999-14:00';
    expect(regTime(end)).toBeNull();
    expect(regTime('9999-12-30T23:59:59.999Z')).toBe('9999-12-30T23:59:59.999Z');
    const out = setReg({ v: 1, at: end }, 2, new Date('2026-12-12T10:00:00Z'));
    expect(out.at).toBe('2026-12-12T10:00:00.000Z');
    expect(timeOf(out.at)).toBe(out.at);
    expect(mergeReg(out, { v: 1, at: end })).toEqual(out);
    // At the limit itself, the stamp never passes it: it stays a time regTime accepts.
    const late = setReg({ v: 1, at: '9999-12-30T23:59:59.999Z' }, 2, new Date('2026-12-12T10:00:00Z'));
    expect(regTime(late.at)).toBe(late.at);
    const before = setReg({ v: 1, at: '9999-12-30T23:59:59.998Z' }, 2, new Date('2026-12-12T10:00:00Z'));
    expect(before.at).toBe('9999-12-30T23:59:59.999Z');
  });

  it('does not change the register it is given', () => {
    const reg = { v: 1, at: EPOCH };
    setReg(reg, 2);
    expect(reg).toEqual({ v: 1, at: EPOCH });
  });
});

describe('mergeReg', () => {
  const early = { v: 'a', at: '2026-01-01T00:00:00.000Z' };
  const late = { v: 'b', at: '2026-01-02T00:00:00.000Z' };

  it('takes the later time, whichever is first', () => {
    expect(mergeReg(early, late)).toBe(late);
    expect(mergeReg(late, early)).toBe(late);
  });

  it('compares moments, not spellings', () => {
    const zoned = { v: 'z', at: '2026-01-01T02:00:00.000+03:00' }; // 2025-12-31T23:00Z
    expect(mergeReg(zoned, early)).toBe(early);
    expect(mergeReg(early, zoned)).toBe(early);
  });

  it('with equal times takes the value whose JSON is greater, whichever is first', () => {
    const a = { v: { x: 1, y: 9 }, at: '2026-01-01T00:00:00.000Z' };
    const b = { v: { x: 2, y: 0 }, at: '2026-01-01T00:00:00.000Z' };
    expect(mergeReg(a, b)).toEqual(b);
    expect(mergeReg(b, a)).toEqual(b);
    const n = { v: null, at: EPOCH };
    const s = { v: 'k3j4h5g6f7d8', at: EPOCH };
    expect(mergeReg(n, s)).toEqual(mergeReg(s, n));
  });

  it('with the same moment written two ways and the same value, the result is the same whichever is first', () => {
    const a = { v: 1, at: '2026-01-01T00:00:00Z' };
    const b = { v: 1, at: '2026-01-01T00:00:00.000Z' };
    expect(mergeReg(a, b)).toEqual(mergeReg(b, a));
  });

  it('a time that is not a time loses to any that is', () => {
    const bad = { v: 'zzz', at: '2099-02-30T00:00:00Z' };
    const worse = { v: 'zzzz', at: 'not a time' };
    expect(mergeReg(bad, { v: 'a', at: EPOCH })).toEqual({ v: 'a', at: EPOCH });
    expect(mergeReg({ v: 'a', at: EPOCH }, worse)).toEqual({ v: 'a', at: EPOCH });
    expect(mergeReg(bad, worse)).toEqual(mergeReg(worse, bad));
  });

  it('EPOCH is the start of 1970 in UTC', () => expect(EPOCH).toBe('1970-01-01T00:00:00.000Z'));
});
