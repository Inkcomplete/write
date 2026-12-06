// Tokens used by the assistant in this session, as the API reported them. Kept in memory only.
import { create } from 'zustand';
import { PRICES } from './defaults';
import type { Usage } from './types';

export interface SessionUsage extends Usage {
  requests: number;
}

const empty = (): SessionUsage => ({ input: 0, cachedRead: 0, cacheWrite: 0, output: 0, requests: 0 });

const useStore = create<SessionUsage>(empty);

/** The same tokens by the model that answered, for the cost estimate. */
const useByModel = create<Record<string, Usage>>(() => ({}));

const sum = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  cachedRead: a.cachedRead + b.cachedRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  output: a.output + b.output,
});

/** Adds one answered request's usage, under the model that answered (when known). */
export function addUsage(u: Usage, model?: string): void {
  useStore.setState((s) => ({ ...sum(s, u), requests: s.requests + 1 }));
  if (model === undefined) return;
  useByModel.setState((m) => ({ ...m, [model]: sum(m[model] ?? { input: 0, cachedRead: 0, cacheWrite: 0, output: 0 }, u) }));
}

export function getUsage(): SessionUsage {
  return useStore.getState();
}

export function getUsageByModel(): Record<string, Usage> {
  return useByModel.getState();
}

/** This session's totals; re-renders when a request is answered. */
export function useUsage(): SessionUsage {
  return useStore();
}

export function useUsageByModel(): Record<string, Usage> {
  return useByModel();
}

/**
 * What the usage costs at the list prices in defaults.ts, in US dollars. `unpriced` is true when a
 * model without a price there was used: its tokens are not in `dollars`.
 */
export function estimateCost(byModel: Record<string, Usage>): { dollars: number; unpriced: boolean } {
  let dollars = 0;
  let unpriced = false;
  for (const [model, u] of Object.entries(byModel)) {
    const price = PRICES[model];
    if (!price) {
      unpriced = true;
      continue;
    }
    dollars +=
      (u.input * price.input + u.cachedRead * price.cacheRead + u.cacheWrite * price.cacheWrite + u.output * price.output) /
      1_000_000;
  }
  return { dollars, unpriced };
}

export function resetUsageForTests(): void {
  useStore.setState(empty());
  useByModel.setState({}, true);
}
