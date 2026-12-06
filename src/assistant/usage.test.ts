import { beforeEach, describe, expect, it } from 'vitest';
import { addUsage, estimateCost, getUsage, getUsageByModel, resetUsageForTests } from './usage';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL, PRICES } from './defaults';

beforeEach(() => resetUsageForTests());

describe('session usage', () => {
  it('keeps the totals and a breakdown by model', () => {
    addUsage({ input: 1, cachedRead: 2, cacheWrite: 3, output: 4 }, 'm1');
    addUsage({ input: 10, cachedRead: 20, cacheWrite: 30, output: 40 }, 'm1');
    addUsage({ input: 5, cachedRead: 0, cacheWrite: 0, output: 1 }, 'm2');
    expect(getUsage()).toEqual({ input: 16, cachedRead: 22, cacheWrite: 33, output: 45, requests: 3 });
    expect(getUsageByModel()).toEqual({
      m1: { input: 11, cachedRead: 22, cacheWrite: 33, output: 44 },
      m2: { input: 5, cachedRead: 0, cacheWrite: 0, output: 1 },
    });
  });

  it('prices each model from the table in defaults.ts, and says when a model has no price', () => {
    const M = 1_000_000;
    const deep = PRICES[DEFAULT_DEEP_MODEL]!;
    const fast = PRICES[DEFAULT_FAST_MODEL]!;
    expect(
      estimateCost({
        [DEFAULT_DEEP_MODEL]: { input: M, cachedRead: M, cacheWrite: M, output: M },
        [DEFAULT_FAST_MODEL]: { input: 2 * M, cachedRead: 0, cacheWrite: 0, output: 0 },
      }),
    ).toEqual({ dollars: deep.input + deep.cacheRead + deep.cacheWrite + deep.output + 2 * fast.input, unpriced: false });
    expect(estimateCost({ 'some-other-model': { input: 5, cachedRead: 0, cacheWrite: 0, output: 0 } })).toEqual({
      dollars: 0,
      unpriced: true,
    });
  });
});
