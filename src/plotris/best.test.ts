import { afterEach, describe, expect, it, vi } from 'vitest';
import { BEST_KEY, readBest, saveBest } from './best';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('the best score on this device', () => {
  it('is kept under inkcomplete.plotris.best as a number', () => {
    expect(BEST_KEY).toBe('inkcomplete.plotris.best');
    expect(readBest()).toBeNull();
    expect(saveBest(1200)).toBe(1200);
    expect(localStorage.getItem(BEST_KEY)).toBe('1200');
    expect(readBest()).toBe(1200);
  });

  it('only a higher score replaces it; a game of no words is no best', () => {
    expect(saveBest(0)).toBeNull();
    expect(localStorage.getItem(BEST_KEY)).toBeNull();
    saveBest(500);
    expect(saveBest(300)).toBe(500);
    expect(readBest()).toBe(500);
    expect(saveBest(900)).toBe(900);
  });

  it('something else under the key reads as none', () => {
    for (const v of ['abc', '-5', 'NaN', '', '1e400']) {
      localStorage.setItem(BEST_KEY, v);
      expect(readBest()).toBeNull();
    }
  });

  it('never throws when storage refuses (private mode)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(readBest()).toBeNull();
    expect(saveBest(700)).toBe(700);
  });
});
