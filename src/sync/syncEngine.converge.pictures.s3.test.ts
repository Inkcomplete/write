import { describe, it, expect } from 'vitest';
import { type ConvergeStorage, s3Storage } from './testing/syncHarness';
import { convergeRun } from './testing/convergeRun';

describe('convergence with pictures (step 7): the same random runs, with pictures added, trashed and changed by hand', () => {
  // The oracle is in convergeRun: no picture's bytes are ever lost or altered, the text converges as before.
  const seeds = Number(process.env.SEEDS ?? 300);
  const from = Number(process.env.FROM ?? 1);
  // The same runs over the memory provider, and with one device on the step 7 build, are in syncEngine.converge.pictures.test.ts.
  const storages: [string, ConvergeStorage][] = [
    ['S3 storage (conditional delete)', s3Storage(true)],
    ['S3 storage (no conditional delete)', s3Storage(false)],
  ];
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
});
