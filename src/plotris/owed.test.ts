import { describe, expect, it } from 'vitest';
import { OwedClock } from './owed';

describe('the owed-time clock', () => {
  it('counts only while running, and hands each ms over once', () => {
    const c = new OwedClock();
    c.run(0);
    c.stop(1000);
    expect(c.take(1000)).toBe(1000);
    expect(c.take(5000)).toBe(0);
    c.run(2000);
    expect(c.take(2500)).toBe(500); // taken while running: the count goes on from here
    c.stop(3000);
    expect(c.take(9000)).toBe(500);
    expect(c.take(9000)).toBe(0);
  });

  it('a second run or stop changes nothing', () => {
    const c = new OwedClock();
    c.run(0);
    c.run(400);
    c.stop(1000);
    c.stop(4000);
    expect(c.take(4000)).toBe(1000);
    expect(c.running).toBe(false);
  });

  it('a clock set back counts nothing for that stretch', () => {
    const c = new OwedClock();
    c.run(5000);
    c.stop(1000);
    expect(c.take(1000)).toBe(0);
  });
});
