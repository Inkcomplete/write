// A scripted assistant for tests: no network, answers exactly what the test lines up.
import {
  AssistantUnavailable,
  abortError,
  type AssistantProvider,
  type AssistantRequest,
  type AssistantResult,
  type UnavailableReason,
  type Usage,
} from './types';
import { addUsage } from './usage';
import { reportStatus, statusForReason } from './status';

export type FakeStep =
  | {
      value: unknown;
      /**
       * Text pieces a stream delivers; `{ reset: true }` is a fallback restart. The stream's value
       * is the join of the pieces after the last reset.
       */
      deltas?: Array<string | { reset: true }>;
      usage?: Partial<Usage>;
      model?: string;
      /** The answer waits for this; an abort meanwhile rejects with AbortError. */
      gate?: Promise<unknown>;
      /** Usage the API reported before an abort meanwhile (counted as the provider does). */
      usageOnAbort?: Partial<Usage>;
    }
  | { fail: UnavailableReason; retryAfterMs?: number; gate?: Promise<unknown> };

function untilGateOrAbort(gate: Promise<unknown> | undefined, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  if (!gate) return Promise.resolve();
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(abortError()), { once: true });
    gate.then(() => resolve(), reject);
  });
}

export class FakeAssistant implements AssistantProvider {
  /** Every complete and stream request, in order. */
  readonly requests: AssistantRequest[] = [];
  /** Every countTokens request, in order. */
  readonly counted: Array<Omit<AssistantRequest, 'signal' | 'maxTokens'>> = [];
  /** What countTokens answers. */
  tokens = 0;
  /** countTokens fails with this instead (and, like the provider, leaves the status alone). */
  countFail: UnavailableReason | null = null;
  private steps: FakeStep[] = [];

  script(...steps: FakeStep[]): this {
    this.steps.push(...steps);
    return this;
  }

  /** Scripted answers not yet used. */
  pending(): number {
    return this.steps.length;
  }

  private async answer(
    req: AssistantRequest,
    on?: { text: (delta: string) => void; reset: () => void },
  ): Promise<AssistantResult<unknown>> {
    this.requests.push(req);
    const step = this.steps.shift();
    if (!step) throw new Error('FakeAssistant: no scripted answer for this request.');
    try {
      await untilGateOrAbort(step.gate, req.signal);
    } catch (e) {
      if ('value' in step && step.usageOnAbort) {
        addUsage({ input: 0, cachedRead: 0, cacheWrite: 0, output: 0, ...step.usageOnAbort }, step.model ?? `fake-${req.model}`);
      }
      throw e;
    }
    if ('fail' in step) {
      const status = statusForReason(step.fail);
      if (status) reportStatus(status);
      throw new AssistantUnavailable(step.fail, step.retryAfterMs);
    }
    const usage: Usage = { input: 0, cachedRead: 0, cacheWrite: 0, output: 0, ...step.usage };
    const model = step.model ?? `fake-${req.model}`;
    addUsage(usage, model);
    reportStatus('ok');
    let value = step.value;
    if (on && step.deltas) {
      let text = '';
      for (const d of step.deltas) {
        if (typeof d === 'string') {
          on.text(d);
          text += d;
        } else {
          on.reset();
          text = '';
        }
      }
      value = text;
    } else if (on && req.schema && typeof value !== 'string') {
      value = JSON.stringify(value); // A stream returns text, as the provider's does.
    }
    return { value, usage, model };
  }

  async complete<T = string>(req: AssistantRequest): Promise<AssistantResult<T>> {
    return (await this.answer(req)) as AssistantResult<T>;
  }

  async stream(req: AssistantRequest, onText: (delta: string) => void, onReset: () => void): Promise<AssistantResult> {
    return (await this.answer(req, { text: onText, reset: onReset })) as AssistantResult;
  }

  async countTokens(req: Omit<AssistantRequest, 'signal' | 'maxTokens'>): Promise<number> {
    this.counted.push(req);
    if (this.countFail) throw new AssistantUnavailable(this.countFail);
    return this.tokens;
  }
}
