import { beforeEach, describe, expect, it } from 'vitest';
import { addUsage, getUsage, getUsageByModel, getUsageCost, requestCost, resetUsageForTests } from './usage';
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

  it('prices each request from the table in defaults.ts, and says when a model has no price', () => {
    const M = 1_000_000;
    const deep = PRICES[DEFAULT_DEEP_MODEL]!;
    const fast = PRICES[DEFAULT_FAST_MODEL]!;
    addUsage({ input: M, cachedRead: M, cacheWrite: M, output: M }, DEFAULT_DEEP_MODEL);
    addUsage({ input: 50_000, cachedRead: 0, cacheWrite: 0, output: 0 }, DEFAULT_FAST_MODEL);
    expect(getUsageCost().dollars).toBeCloseTo(deep.input + deep.cacheRead + deep.cacheWrite + deep.output + 0.05 * fast.input, 10);
    expect(getUsageCost().unpriced).toBe(false);
    addUsage({ input: 5, cachedRead: 0, cacheWrite: 0, output: 0 }, 'some-other-model');
    expect(getUsageCost().unpriced).toBe(true);
  });

  it('a Haiku 5.5 request whose prompt is over 100,000 tokens is priced at the higher tier', () => {
    const fast = PRICES[DEFAULT_FAST_MODEL]!;
    const long = fast.over!;
    // Prompt = input + read from cache + written to cache.
    addUsage({ input: 60_000, cachedRead: 30_000, cacheWrite: 20_000, output: 1_000 }, DEFAULT_FAST_MODEL);
    const expected = (60_000 * long.input + 30_000 * long.cacheRead + 20_000 * long.cacheWrite + 1_000 * long.output) / 1_000_000;
    expect(getUsageCost().dollars).toBeCloseTo(expected, 10);
    expect(long.aboveTokens).toBe(100_000);
    expect(requestCost({ input: 100_000, cachedRead: 0, cacheWrite: 0, output: 0 }, DEFAULT_FAST_MODEL)).toBeCloseTo(100_000 * fast.input / 1_000_000, 10);
  });
});
