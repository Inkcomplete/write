// Tokens used by the assistant in this session, as the API reported them. Kept in memory only.
import { create } from 'zustand';
import { PRICES, type TokenPrices } from './defaults';
import type { Usage } from './types';

export interface SessionUsage extends Usage {
  requests: number;
}

export interface SessionCost {
  /** US dollars at list prices, for the requests whose model has a price. */
  dollars: number;
  /** A model without a price was used: its requests are not in `dollars`. */
  unpriced: boolean;
}

const empty = (): SessionUsage => ({ input: 0, cachedRead: 0, cacheWrite: 0, output: 0, requests: 0 });

const useStore = create<SessionUsage>(empty);

/** The same tokens by the model that answered. */
const useByModel = create<Record<string, Usage>>(() => ({}));

/** What the requests cost, priced one by one (a price can depend on the prompt's length). */
const useCost = create<SessionCost>(() => ({ dollars: 0, unpriced: false }));

const sum = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  cachedRead: a.cachedRead + b.cachedRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  output: a.output + b.output,
});

/** The price of tokens of `model` for a prompt of `promptTokens`; null if the model has no price. */
export function pricesFor(model: string, promptTokens: number): TokenPrices | null {
  const price = PRICES[model];
  if (!price) return null;
  return price.over && promptTokens > price.over.aboveTokens ? price.over : price;
}

/** One request's cost in US dollars at list prices; null if its model has no price. */
export function requestCost(u: Usage, model: string): number | null {
  const p = pricesFor(model, u.input + u.cachedRead + u.cacheWrite);
  if (!p) return null;
  return (u.input * p.input + u.cachedRead * p.cacheRead + u.cacheWrite * p.cacheWrite + u.output * p.output) / 1_000_000;
}

/** Adds one answered request's usage, under the model that answered (when known). */
export function addUsage(u: Usage, model?: string): void {
  useStore.setState((s) => ({ ...sum(s, u), requests: s.requests + 1 }));
  if (model === undefined) {
    useCost.setState({ unpriced: true });
    return;
  }
  useByModel.setState((m) => ({ ...m, [model]: sum(m[model] ?? { input: 0, cachedRead: 0, cacheWrite: 0, output: 0 }, u) }));
  const cost = requestCost(u, model);
  useCost.setState((c) => (cost === null ? { unpriced: true } : { dollars: c.dollars + cost }));
}

export function getUsage(): SessionUsage {
  return useStore.getState();
}

export function getUsageByModel(): Record<string, Usage> {
  return useByModel.getState();
}

export function getUsageCost(): SessionCost {
  return useCost.getState();
}

/** This session's totals; re-renders when a request is answered. */
export function useUsage(): SessionUsage {
  return useStore();
}

export function useUsageCost(): SessionCost {
  return useCost();
}

export function resetUsageForTests(): void {
  useStore.setState(empty());
  useByModel.setState({}, true);
  useCost.setState({ dollars: 0, unpriced: false });
}
