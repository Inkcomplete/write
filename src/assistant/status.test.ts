import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { STATUS_TEXT, resetAssistantStatusForTests, setAssistantStatus, useAssistantStatus } from './status';
import { addUsage, resetUsageForTests, useUsage } from './usage';

beforeEach(() => {
  resetAssistantStatusForTests();
  resetUsageForTests();
});

describe('assistant status', () => {
  it('has the exact idle text for each state, including a locked key', () => {
    expect(STATUS_TEXT).toEqual({
      'no-key': 'Add your Claude API key in Settings to switch the assistant on.',
      locked: 'Unlock your Claude API key to switch the assistant on.',
      offline: 'You are offline. The assistant will be back when you are.',
      off: 'The assistant is off for this book.',
      overloaded: 'Claude could not be reached. Trying again shortly.',
      'bad-key': 'Your API key was not accepted. Check it in Settings.',
      'rate-limit': 'You have reached your Claude usage limit for now.',
    });
  });

  it('useAssistantStatus re-renders when the status changes', () => {
    const { result } = renderHook(() => useAssistantStatus());
    expect(result.current).toBe('ok');
    act(() => setAssistantStatus('offline'));
    expect(result.current).toBe('offline');
  });

  it('useUsage re-renders with each added response', () => {
    const { result } = renderHook(() => useUsage());
    act(() => addUsage({ input: 1, cachedRead: 2, cacheWrite: 3, output: 4 }));
    expect(result.current).toEqual({ input: 1, cachedRead: 2, cacheWrite: 3, output: 4, requests: 1 });
  });
});
