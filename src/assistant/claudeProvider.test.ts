import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  AuthenticationError,
  InternalServerError,
  OverloadedError,
  RateLimitError,
  ServiceUnavailableError,
} from '@anthropic-ai/sdk';
import { createClaudeProvider, type ClaudeDeps, type SdkClient } from './claudeProvider';
import { AssistantUnavailable, type AssistantRequest } from './types';
import { getUsage, resetUsageForTests } from './usage';
import { getAssistantStatus, resetAssistantStatusForTests } from './status';

const KEY = 'sk-ant-api03-SECRET-test-key-0123456789';
const FAST = 'model-fast-from-settings';
const DEEP = 'model-deep-from-settings';

interface Msg {
  model: string;
  content: Array<{ type: string; text?: string }>;
  stop_reason: string | null;
  usage: {
    input_tokens: number;
    cache_read_input_tokens: number | null;
    cache_creation_input_tokens: number | null;
    output_tokens: number;
  };
}

const message = (over: Partial<Msg> = {}): Msg => ({
  model: FAST,
  content: [{ type: 'text', text: 'hello' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 3, output_tokens: 7 },
  ...over,
});

function stub() {
  const create = vi.fn<(params: Record<string, unknown>, opts?: { signal?: AbortSignal }) => Promise<Msg>>(
    async () => message(),
  );
  const countTokens = vi.fn(async (_params: Record<string, unknown>) => ({ input_tokens: 1234 }));
  let deltas: string[] = ['Hel', 'lo, ', 'world'];
  let final: Msg | Error = message({ content: [{ type: 'text', text: 'Hello, world' }] });
  const stream = vi.fn((_params: Record<string, unknown>, _opts?: { signal?: AbortSignal }) => {
    const listeners: Array<(d: string) => void> = [];
    return {
      on(event: string, cb: (d: string) => void) {
        if (event === 'text') listeners.push(cb);
        return this;
      },
      async finalMessage() {
        await Promise.resolve();
        for (const d of deltas) listeners.forEach((l) => l(d));
        if (final instanceof Error) throw final;
        return final;
      },
    };
  });
  const client = { beta: { messages: { create, stream, countTokens } } } as unknown as SdkClient;
  return {
    client,
    create,
    stream,
    countTokens,
    setStream(d: string[], f: Msg | Error) {
      deltas = d;
      final = f;
    },
  };
}

let s: ReturnType<typeof stub>;
let deps: ClaudeDeps;

const req = (over: Partial<AssistantRequest> = {}): AssistantRequest => ({
  model: 'fast',
  stable: ['BIBLE', 'SYNOPSES'],
  volatile: 'SCENE AND QUESTION',
  instructions: 'INSTRUCTIONS',
  maxTokens: 500,
  signal: new AbortController().signal,
  ...over,
});

beforeEach(() => {
  resetUsageForTests();
  resetAssistantStatusForTests();
  s = stub();
  deps = {
    makeClient: vi.fn(async () => s.client),
    getApiKey: vi.fn(async () => KEY),
    isLocked: vi.fn(async () => false),
    loadSettings: vi.fn(async () => ({ models: { fast: FAST, deep: DEEP } })),
  };
});
afterEach(() => vi.restoreAllMocks());

const sent = () => s.create.mock.calls[0][0];

describe('Claude provider', () => {
  it('builds the request: stable blocks first with one cache breakpoint on the last, volatile after it', async () => {
    await createClaudeProvider(deps).complete(req());
    const p = sent();
    expect(p.system).toEqual([
      { type: 'text', text: 'INSTRUCTIONS' },
      { type: 'text', text: 'BIBLE' },
      { type: 'text', text: 'SYNOPSES', cache_control: { type: 'ephemeral' } },
    ]);
    expect(p.messages).toEqual([{ role: 'user', content: 'SCENE AND QUESTION' }]);
    expect(JSON.stringify(p).match(/cache_control/g)).toHaveLength(1);
    expect(p.max_tokens).toBe(500);
  });

  it('puts the breakpoint on the instructions when there is no stable context', async () => {
    await createClaudeProvider(deps).complete(req({ stable: [] }));
    expect(sent().system).toEqual([{ type: 'text', text: 'INSTRUCTIONS', cache_control: { type: 'ephemeral' } }]);
  });

  it('uses the model id from settings for fast and deep', async () => {
    const p = createClaudeProvider(deps);
    await p.complete(req({ model: 'fast' }));
    await p.complete(req({ model: 'deep' }));
    expect(s.create.mock.calls[0][0].model).toBe(FAST);
    expect(s.create.mock.calls[1][0].model).toBe(DEEP);
  });

  it('sends effort low for fast, medium for deep, and none of temperature/top_p/top_k/prefill', async () => {
    const p = createClaudeProvider(deps);
    await p.complete(req({ model: 'fast' }));
    await p.complete(req({ model: 'deep' }));
    const [fast, deep] = s.create.mock.calls.map((c) => c[0]);
    expect(fast.output_config).toEqual({ effort: 'low' });
    expect(deep.output_config).toEqual({ effort: 'medium' });
    for (const params of [fast, deep]) {
      for (const banned of ['temperature', 'top_p', 'top_k', 'thinking']) expect(params).not.toHaveProperty(banned);
      const msgs = params.messages as Array<{ role: string }>;
      expect(msgs.at(-1)?.role).toBe('user');
      expect(msgs.some((m) => m.role === 'assistant')).toBe(false);
    }
  });

  it('a schema request uses structured outputs and returns the parsed value', async () => {
    const schema = { type: 'object', properties: { fixed: { type: 'string' } }, required: ['fixed'], additionalProperties: false };
    s.create.mockResolvedValueOnce(message({ content: [{ type: 'text', text: '{"fixed":"the cat"}' }] }));
    const result = await createClaudeProvider(deps).complete<{ fixed: string }>(req({ schema }));
    expect(sent().output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema } });
    expect(result.value).toEqual({ fixed: 'the cat' });
  });

  it('a schema answer that is not valid JSON is "other", not a crash', async () => {
    s.create.mockResolvedValueOnce(message({ content: [{ type: 'text', text: '{"fixed":' }] }));
    await expect(createClaudeProvider(deps).complete(req({ schema: { type: 'object' } }))).rejects.toMatchObject({
      reason: 'other',
    });
  });

  it('deep requests carry the fallback beta with fallbacks "default"', async () => {
    const p = createClaudeProvider(deps);
    await p.complete(req({ model: 'deep' }));
    await p.complete(req({ model: 'fast' }));
    const [deep, fast] = s.create.mock.calls.map((c) => c[0]);
    expect(deep.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(deep.fallbacks).toBe('default');
    expect(fast).not.toHaveProperty('betas');
    expect(fast).not.toHaveProperty('fallbacks');
  });

  it('returns the text and the model that answered', async () => {
    s.create.mockResolvedValueOnce(message({ model: 'served-by', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }));
    const r = await createClaudeProvider(deps).complete(req());
    expect(r).toEqual({ value: 'ab', model: 'served-by', usage: { input: 10, cachedRead: 5, cacheWrite: 3, output: 7 } });
    expect(getAssistantStatus()).toBe('ok');
  });

  describe('maps failures by the SDK error classes', () => {
    const headers = new Headers();
    const cases: Array<[string, () => unknown, string]> = [
      ['401', () => new AuthenticationError(401, undefined, 'x', headers), 'bad-key'],
      ['429', () => new RateLimitError(429, undefined, 'x', headers), 'rate-limit'],
      ['529', () => new OverloadedError(529, undefined, 'x', headers), 'overloaded'],
      ['500', () => new InternalServerError(500, undefined, 'x', headers), 'overloaded'],
      ['503', () => new ServiceUnavailableError(503, undefined, 'x', headers), 'overloaded'],
      ['timeout', () => new APIConnectionTimeoutError(), 'overloaded'],
      ['network failure', () => new APIConnectionError({ message: 'x' }), 'offline'],
      ['anything else', () => new TypeError('boom'), 'other'],
    ];
    for (const [name, make, reason] of cases) {
      it(`${name} → ${reason}`, async () => {
        s.create.mockRejectedValueOnce(make());
        const err = await createClaudeProvider(deps).complete(req()).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AssistantUnavailable);
        expect((err as AssistantUnavailable).reason).toBe(reason);
      });
    }

    it('no key → no-key, with no client made and no request', async () => {
      deps.getApiKey = vi.fn(async () => null);
      await expect(createClaudeProvider(deps).complete(req())).rejects.toMatchObject({ reason: 'no-key' });
      expect(deps.makeClient).not.toHaveBeenCalled();
      expect(getAssistantStatus()).toBe('no-key');
    });

    it('a locked key → locked, with no request', async () => {
      deps.getApiKey = vi.fn(async () => null);
      deps.isLocked = vi.fn(async () => true);
      await expect(createClaudeProvider(deps).complete(req())).rejects.toMatchObject({ reason: 'locked' });
      expect(deps.makeClient).not.toHaveBeenCalled();
      expect(getAssistantStatus()).toBe('locked');
    });

    it('stop_reason refusal → refused; max_tokens → truncated; usage still counted', async () => {
      s.create.mockResolvedValueOnce(message({ stop_reason: 'refusal', content: [] }));
      s.create.mockResolvedValueOnce(message({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"fix' }] }));
      const p = createClaudeProvider(deps);
      await expect(p.complete(req())).rejects.toMatchObject({ reason: 'refused' });
      await expect(p.complete(req({ schema: { type: 'object' } }))).rejects.toMatchObject({ reason: 'truncated' });
      expect(getUsage()).toMatchObject({ input: 20, output: 14, requests: 2 });
      expect(getAssistantStatus()).toBe('ok');
    });

    it('sets the shared status for a failure that affects every request', async () => {
      s.create.mockRejectedValueOnce(new RateLimitError(429, undefined, 'x', headers));
      await createClaudeProvider(deps).complete(req()).catch(() => {});
      expect(getAssistantStatus()).toBe('rate-limit');
      await createClaudeProvider(deps).complete(req());
      expect(getAssistantStatus()).toBe('ok');
    });
  });

  it('an aborted signal rejects with AbortError and adds nothing to usage', async () => {
    const before = new AbortController();
    before.abort();
    await expect(createClaudeProvider(deps).complete(req({ signal: before.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(s.create).not.toHaveBeenCalled();

    // Cancelled while in flight: the SDK throws its abort error.
    const during = new AbortController();
    s.create.mockImplementationOnce(async (_p, opts) => {
      expect(opts?.signal).toBe(during.signal);
      during.abort();
      throw new APIUserAbortError();
    });
    await expect(createClaudeProvider(deps).complete(req({ signal: during.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });

    // Cancelled just as the answer arrived: the answer is dropped.
    const late = new AbortController();
    s.create.mockImplementationOnce(async () => {
      late.abort();
      return message();
    });
    await expect(createClaudeProvider(deps).complete(req({ signal: late.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getUsage()).toEqual({ input: 0, cachedRead: 0, cacheWrite: 0, output: 0, requests: 0 });
  });

  it('usage adds input, cache read, cache write and output from each response', async () => {
    s.create.mockResolvedValueOnce(message());
    s.create.mockResolvedValueOnce(
      message({ usage: { input_tokens: 1, cache_read_input_tokens: null, cache_creation_input_tokens: 100, output_tokens: 2 } }),
    );
    const p = createClaudeProvider(deps);
    await p.complete(req());
    await p.complete(req());
    expect(getUsage()).toEqual({ input: 11, cachedRead: 5, cacheWrite: 103, output: 9, requests: 2 });
  });

  it('stream delivers deltas in order and resolves with the full text', async () => {
    const got: string[] = [];
    const r = await createClaudeProvider(deps).stream(req({ model: 'deep' }), (d) => got.push(d));
    expect(got).toEqual(['Hel', 'lo, ', 'world']);
    expect(r.value).toBe('Hello, world');
    const [params, opts] = s.stream.mock.calls[0];
    expect(params).toMatchObject({ model: DEEP, fallbacks: 'default', output_config: { effort: 'medium' } });
    expect(params).not.toHaveProperty('stream');
    expect(opts?.signal).toBeInstanceOf(AbortSignal);
    expect(getUsage().requests).toBe(1);
  });

  it('a stream that ends in a refusal rejects as refused', async () => {
    s.setStream(['par'], message({ stop_reason: 'refusal', content: [{ type: 'text', text: 'par' }] }));
    await expect(createClaudeProvider(deps).stream(req(), () => {})).rejects.toMatchObject({ reason: 'refused' });
  });

  it('countTokens counts the same system and messages, without max_tokens', async () => {
    const n = await createClaudeProvider(deps).countTokens({ model: 'deep', stable: ['B'], volatile: 'V', instructions: 'I' });
    expect(n).toBe(1234);
    const p = s.countTokens.mock.calls[0][0];
    expect(p).toMatchObject({ model: DEEP, messages: [{ role: 'user', content: 'V' }] });
    expect(p.system).toHaveLength(2);
    expect(p).not.toHaveProperty('max_tokens');
  });

  it('the API key is read from the vault per request and appears in no thrown error or log', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    const p = createClaudeProvider(deps);
    await p.complete(req());
    await p.complete(req());
    expect(deps.getApiKey).toHaveBeenCalledTimes(2);
    expect(deps.makeClient).toHaveBeenNthCalledWith(1, KEY);
    expect(deps.makeClient).toHaveBeenNthCalledWith(2, KEY);

    const failures = [
      new AuthenticationError(401, { error: { message: `bad key ${KEY}` } }, `401 bad key ${KEY}`, new Headers()),
      new APIConnectionError({ message: `failed ${KEY}`, cause: new Error(KEY) }),
      new Error(`weird ${KEY}`),
    ];
    for (const f of failures) {
      s.create.mockRejectedValueOnce(f);
      const err = (await p.complete(req()).catch((e: unknown) => e)) as Error;
      const seen = [err.message, err.stack ?? '', JSON.stringify(err), String(err.cause ?? '')].join('\n');
      expect(seen).not.toContain(KEY);
    }
    for (const spy of logs) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(KEY);
    }
    expect(JSON.stringify(p)).not.toContain(KEY);
  });
});

describe('loading the SDK', () => {
  afterEach(() => {
    vi.doUnmock('@anthropic-ai/sdk');
    vi.resetModules();
  });

  it('the SDK is not imported until the first request', async () => {
    vi.resetModules();
    let imported = false;
    const constructed: Array<Record<string, unknown>> = [];
    vi.doMock('@anthropic-ai/sdk', async (importOriginal) => {
      imported = true;
      const real = await importOriginal<typeof import('@anthropic-ai/sdk')>();
      class FakeAnthropic {
        beta = { messages: { create: async () => message() } };
        constructor(opts: Record<string, unknown>) {
          constructed.push(opts);
        }
      }
      return { ...real, default: FakeAnthropic };
    });
    const mod = await import('./claudeProvider');
    const provider = mod.createClaudeProvider({ ...deps, makeClient: mod.makeClient });
    expect(imported).toBe(false);
    await provider.complete(req());
    expect(imported).toBe(true);
    expect(constructed).toEqual([{ apiKey: KEY, dangerouslyAllowBrowser: true }]);
  });
});
