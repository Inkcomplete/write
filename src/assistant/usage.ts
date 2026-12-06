// Tokens used by the assistant in this session, as the API reported them. Kept in memory only.
import { create } from 'zustand';
import type { Usage } from './types';

export interface SessionUsage extends Usage {
  requests: number;
}

const empty = (): SessionUsage => ({ input: 0, cachedRead: 0, cacheWrite: 0, output: 0, requests: 0 });

const useStore = create<SessionUsage>(empty);

/** Adds one answered request's usage. */
export function addUsage(u: Usage): void {
  useStore.setState((s) => ({
    input: s.input + u.input,
    cachedRead: s.cachedRead + u.cachedRead,
    cacheWrite: s.cacheWrite + u.cacheWrite,
    output: s.output + u.output,
    requests: s.requests + 1,
  }));
}

export function getUsage(): SessionUsage {
  return useStore.getState();
}

/** This session's totals; re-renders when a request is answered. */
export function useUsage(): SessionUsage {
  return useStore();
}

export function resetUsageForTests(): void {
  useStore.setState(empty());
}
