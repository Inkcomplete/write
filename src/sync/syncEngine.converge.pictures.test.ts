import { describe, it, expect } from 'vitest';
import type { ConvergeStorage } from './testing/syncHarness';
import { convergeRun } from './testing/convergeRun';

describe('convergence with pictures (step 7): the same random runs, with pictures added, trashed and changed by hand', () => {
  // The oracle is in convergeRun: no picture's bytes are ever lost or altered, the text converges as before.
  const seeds = Number(process.env.SEEDS ?? 300);
  const from = Number(process.env.FROM ?? 1);
  // The same runs over S3 storage are in syncEngine.converge.pictures.s3.test.ts.
  const storages: [string, ConvergeStorage | undefined][] = [['the memory provider', undefined]];
  for (const [name, storage] of storages) {
    it(`converges over ${name}`, async () => {
      const failures: string[] = [];
      for (let seed = from; seed < from + seeds; seed++) {
        const failure = await convergeRun(seed, 'novel', storage, true);
        if (failure) failures.push(failure);
      }
      expect(failures).toEqual([]);
    }, Math.max(900_000, seeds * 3000));
  }

  // Step 8 (constraint 6, F27): device B still runs the step 7 build. It knows pictures but none of the picture trash's
  // rules: it pushes a clean trash copy back and removes a restored picture as a leftover of its trash copy. A restore or
  // a deletion need not stick; the book must converge all the same, and no picture's bytes may be lost that way.
  it('converges with one device on the step 7 build: the Trash screen used on the newer device only', async () => {
    const failures: string[] = [];
    for (let seed = from; seed < from + seeds; seed++) {
      const failure = await convergeRun(seed, 'novel', undefined, true, 'step7');
      if (failure) failures.push(`step 7 build ${failure}`);
    }
    expect(failures).toEqual([]);
  }, Math.max(900_000, seeds * 3000));
});
