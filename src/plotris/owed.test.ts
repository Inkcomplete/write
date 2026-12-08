import { describe, expect, it } from 'vitest';
import { OWED_BEAT_CAP_MS, OwedClock } from './owed';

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

  it('counts in beats of at most 2 s: a jump of the clock adds no more than that', () => {
    expect(OWED_BEAT_CAP_MS).toBe(2000);
    const c = new OwedClock();
    c.run(0);
    c.beat(800);
    c.beat(1600);
    c.beat(1600 + 2 * 60 * 60 * 1000); // asleep for two hours
    c.beat(1600 + 2 * 60 * 60 * 1000 + 800);
    expect(c.take(1600 + 2 * 60 * 60 * 1000 + 800)).toBe(1600 + 2000 + 800);
  });

  it('stop has the same cap', () => {
    const c = new OwedClock();
    c.run(0);
    c.stop(60_000);
    expect(c.take(60_000)).toBe(2000);
  });

  it('a clock set back counts nothing for that stretch', () => {
    const c = new OwedClock();
    c.run(5000);
    c.stop(1000);
    expect(c.take(1000)).toBe(0);
  });
});
