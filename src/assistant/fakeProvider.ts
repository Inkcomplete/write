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
import { setAssistantStatus, statusForReason } from './status';

export type FakeStep =
  | {
      value: unknown;
      /** Text pieces a stream delivers; the stream's value is their join. */
      deltas?: string[];
      usage?: Partial<Usage>;
      model?: string;
      /** The answer waits for this; an abort meanwhile rejects with AbortError. */
      gate?: Promise<unknown>;
    }
  | { fail: UnavailableReason; gate?: Promise<unknown> };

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
  private steps: FakeStep[] = [];

  script(...steps: FakeStep[]): this {
    this.steps.push(...steps);
    return this;
  }

  /** Scripted answers not yet used. */
  pending(): number {
    return this.steps.length;
  }

  private async answer(req: AssistantRequest, onText?: (delta: string) => void): Promise<AssistantResult<unknown>> {
    this.requests.push(req);
    const step = this.steps.shift();
    if (!step) throw new Error('FakeAssistant: no scripted answer for this request.');
    await untilGateOrAbort(step.gate, req.signal);
    if ('fail' in step) {
      const status = statusForReason(step.fail);
      if (status) setAssistantStatus(status);
      throw new AssistantUnavailable(step.fail);
    }
    const usage: Usage = { input: 0, cachedRead: 0, cacheWrite: 0, output: 0, ...step.usage };
    addUsage(usage);
    setAssistantStatus('ok');
    let value = step.value;
    if (onText && step.deltas) {
      step.deltas.forEach((d) => onText(d));
      value = step.deltas.join('');
    }
    return { value, usage, model: step.model ?? `fake-${req.model}` };
  }

  async complete<T = string>(req: AssistantRequest): Promise<AssistantResult<T>> {
    return (await this.answer(req)) as AssistantResult<T>;
  }

  async stream(req: AssistantRequest, onText: (delta: string) => void): Promise<AssistantResult> {
    return (await this.answer(req, onText)) as AssistantResult;
  }

  async countTokens(req: Omit<AssistantRequest, 'signal' | 'maxTokens'>): Promise<number> {
    this.counted.push(req);
    return this.tokens;
  }
}
