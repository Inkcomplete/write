import { describe, it, expect } from 'vitest';
import { convergeRun } from './testing/convergeRun';

describe('syncEngine', () => {
  // A seed takes up to about a quarter of a second: the time allowed grows with SEEDS.
  const seeds = Number(process.env.SEEDS ?? 300);
  it('converges: after random edits on A and B and alternating syncs with no conflicts pending, both stores hold identical files', async () => {
    const failures: string[] = [];
    for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
      const failure = await convergeRun(seed);
      if (failure) failures.push(failure);
    }
    expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
  }, Math.max(600_000, seeds * 2000));

  it('converges with a screenplay too: the same random runs over .fountain scenes', async () => {
    const failures: string[] = [];
    for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
      const failure = await convergeRun(seed, 'screenplay');
      if (failure) failures.push(`screenplay ${failure}`);
    }
    expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
  }, Math.max(600_000, seeds * 2000));

  // Step 8 (constraint 6, F27): device B still runs an older build (the engine frozen before step 7). It pushes a clean
  // trash file back, so a deletion need not stick; the book must converge all the same, without loss.
  it('converges with one device on an older build: the same random runs, the Trash screen used on the newer device only', async () => {
    const failures: string[] = [];
    for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
      const failure = await convergeRun(seed, 'novel', undefined, false, true);
      if (failure) failures.push(`older build ${failure}`);
    }
    expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
  }, Math.max(600_000, seeds * 2000));
});
