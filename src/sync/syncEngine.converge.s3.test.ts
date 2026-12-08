import { describe, it, expect } from 'vitest';
import { s3Storage } from './testing/syncHarness';
import { convergeRun } from './testing/convergeRun';

describe('syncEngine', () => {
  // A seed takes up to about a quarter of a second: the time allowed grows with SEEDS.
  const seeds = Number(process.env.SEEDS ?? 300);

  // Step 6 (pre-flight F2, F3, F23): the same random runs over S3-compatible storage, whose
  // revision is a hash of the content, with and without conditional DELETE. Also checked: every PUT
  // carried a condition, and without conditional DELETE every DELETE came right after a HEAD that
  // found the file.
  for (const conditionalDelete of [true, false]) {
    it(`converges over S3 storage (${conditionalDelete ? 'conditional delete' : 'no conditional delete'}): the same random runs`, async () => {
      const failures: string[] = [];
      for (let seed = Number(process.env.FROM ?? 1); seed < Number(process.env.FROM ?? 1) + seeds; seed++) {
        const failure = await convergeRun(seed, 'novel', s3Storage(conditionalDelete));
        if (failure) failures.push(`s3 ${failure}`);
      }
      expect(failures.slice(0, Number(process.env.SHOW ?? 3))).toEqual([]);
      // A seed over the fake S3 takes about twice as long as over memory (jsdom's XML parser reads every listing).
    }, Math.max(900_000, seeds * 3000));
  }
});
