import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATCH_MS, catchTyping } from './typeAhead';

const key = (k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more });
  document.body.dispatchEvent(e);
  return e;
};

afterEach(() => vi.useRealTimers());

describe('catchTyping', () => {
  it('keeps letters and Backspace, stops at Enter, and leaves shortcuts alone', () => {
    const take = catchTyping();
    expect(key('M').defaultPrevented).toBe(true);
    key('x');
    key('Backspace');
    key('i');
    expect(key('s', { ctrlKey: true }).defaultPrevented).toBe(false);
    key('Enter');
    expect(key('z').defaultPrevented).toBe(false);
    expect(take()).toEqual({ text: 'Mi', entered: true });
  });

  it('lets go once taken, and by itself after a moment', () => {
    const take = catchTyping();
    take();
    expect(key('a').defaultPrevented).toBe(false);
    vi.useFakeTimers();
    const forgotten = catchTyping();
    vi.advanceTimersByTime(CATCH_MS);
    expect(key('b').defaultPrevented).toBe(false);
    expect(forgotten().text).toBe('');
  });
});
