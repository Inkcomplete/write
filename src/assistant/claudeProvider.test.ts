import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from './defaults';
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
import { getUsage, getUsageByModel, resetUsageForTests } from './usage';
import { getAssistantStatus, resetAssistantStatusForTests, setAssistantStatus } from './status';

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
    iterations?: Array<Record<string, unknown>> | null;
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
  // A scripted stream: strings are text deltas, objects are raw SDK stream events.
  let script: Array<string | Record<string, unknown>> = ['Hel', 'lo, ', 'world'];
  let final: Msg | Error = message({ content: [{ type: 'text', text: 'Hello, world' }] });
  const stream = vi.fn((_params: Record<string, unknown>, _opts?: { signal?: AbortSignal }) => {
    const listeners: Record<string, Array<(x: unknown) => void>> = { text: [], streamEvent: [] };
    return {
      on(event: string, cb: (x: unknown) => void) {
        listeners[event]?.push(cb);
        return this;
      },
      async finalMessage() {
        await Promise.resolve();
        for (const item of script) {
          if (typeof item === 'string') listeners.text.forEach((l) => l(item));
          else listeners.streamEvent.forEach((l) => l(item));
        }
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
    setStream(items: Array<string | Record<string, unknown>>, f: Msg | Error) {
      script = items;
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
  it('passes a request\'s maxRetries to the SDK, and leaves the SDK default otherwise', async () => {
    const p = createClaudeProvider(deps);
    await p.complete(req({ maxRetries: 0 }));
    await p.complete(req());
    expect(s.create.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
    expect(s.create.mock.calls[1][1]).not.toHaveProperty('maxRetries');
  });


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
    await createClaudeProvider(deps).complete(req({ model: 'deep' }));
    expect(sent().betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(sent().fallbacks).toBe('default');
  });

  it('fast requests carry it too, so an Opus model chosen for fast in settings is covered', async () => {
    await createClaudeProvider(deps).complete(req({ model: 'fast' }));
    expect(sent()).toMatchObject({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  });

  it('requests to the default fast model (Haiku, which has no fallback) carry neither', async () => {
    deps.loadSettings = vi.fn(async () => ({ models: { fast: DEFAULT_FAST_MODEL, deep: DEFAULT_DEEP_MODEL } })) as typeof deps.loadSettings;
    await createClaudeProvider(deps).complete(req({ model: 'fast' }));
    expect(sent().model).toBe(DEFAULT_FAST_MODEL);
    expect(sent()).not.toHaveProperty('fallbacks');
    expect(sent()).not.toHaveProperty('betas');
    await createClaudeProvider(deps).complete(req({ model: 'deep' }));
    expect(s.create.mock.calls[1][0]).toMatchObject({
      model: DEFAULT_DEEP_MODEL,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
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

    it('passes Retry-After on to the caller, in milliseconds', async () => {
      s.create.mockRejectedValueOnce(new RateLimitError(429, undefined, 'x', new Headers({ 'retry-after': '42' })));
      s.create.mockRejectedValueOnce(new OverloadedError(529, undefined, 'x', new Headers()));
      const p = createClaudeProvider(deps);
      await expect(p.complete(req())).rejects.toMatchObject({ reason: 'rate-limit', retryAfterMs: 42_000 });
      const second = (await p.complete(req()).catch((e: unknown) => e)) as AssistantUnavailable;
      expect(second.retryAfterMs).toBeUndefined();
    });

    it('sets the shared status for a failure that affects every request', async () => {
      s.create.mockRejectedValueOnce(new RateLimitError(429, undefined, 'x', headers));
      await createClaudeProvider(deps).complete(req()).catch(() => {});
      expect(getAssistantStatus()).toBe('rate-limit');
      await createClaudeProvider(deps).complete(req());
      expect(getAssistantStatus()).toBe('ok');
    });
  });

  it('a request aborted before any response rejects with AbortError and adds nothing to usage', async () => {
    const before = new AbortController();
    before.abort();
    await expect(createClaudeProvider(deps).complete(req({ signal: before.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(s.create).not.toHaveBeenCalled();

    // Cancelled while in flight, before an answer: the SDK throws its abort error.
    const during = new AbortController();
    s.create.mockImplementationOnce(async (_p, opts) => {
      expect(opts?.signal).toBe(during.signal);
      during.abort();
      throw new APIUserAbortError();
    });
    await expect(createClaudeProvider(deps).complete(req({ signal: during.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getUsage()).toEqual({ input: 0, cachedRead: 0, cacheWrite: 0, output: 0, requests: 0 });
  });

  it('a complete answer discarded because of an abort still counts in full', async () => {
    const late = new AbortController();
    s.create.mockImplementationOnce(async () => {
      late.abort();
      return message();
    });
    await expect(createClaudeProvider(deps).complete(req({ signal: late.signal }))).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getUsage()).toEqual({ input: 10, cachedRead: 5, cacheWrite: 3, output: 7, requests: 1 });
  });

  it('a stream aborted midway counts input from message_start and output from the last message_delta', async () => {
    const ctl = new AbortController();
    s.setStream(
      [
        {
          type: 'message_start',
          message: { usage: { input_tokens: 40, cache_read_input_tokens: 30, cache_creation_input_tokens: 2, output_tokens: 1 } },
        },
        'Once',
        { type: 'message_delta', delta: { stop_reason: null }, usage: { output_tokens: 6 } },
        ' upon',
        { type: 'message_delta', delta: { stop_reason: null }, usage: { output_tokens: 9 } },
      ],
      new APIUserAbortError(),
    );
    s.stream.mockImplementationOnce((p, o) => {
      const real = s.stream.getMockImplementation()!(p, o);
      const finalMessage = real.finalMessage.bind(real);
      return Object.assign(real, {
        finalMessage: async () => {
          try {
            return await finalMessage();
          } finally {
            ctl.abort();
          }
        },
      });
    });
    await expect(createClaudeProvider(deps).stream(req({ signal: ctl.signal }), () => {}, () => {})).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getUsage()).toEqual({ input: 40, cachedRead: 30, cacheWrite: 2, output: 9, requests: 1 });
  });

  it('a stream aborted after message_start but before any message_delta counts zero output', async () => {
    s.setStream(
      [{ type: 'message_start', message: { usage: { input_tokens: 40, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 1 } } }],
      new APIUserAbortError(),
    );
    await expect(createClaudeProvider(deps).stream(req(), () => {}, () => {})).rejects.toMatchObject({ name: 'AbortError' });
    expect(getUsage()).toEqual({ input: 40, cachedRead: 0, cacheWrite: 0, output: 0, requests: 1 });
  });

  it('a stream that fails before message_start adds nothing', async () => {
    s.setStream([], new APIConnectionError({ message: 'x' }));
    await expect(createClaudeProvider(deps).stream(req(), () => {}, () => {})).rejects.toMatchObject({ reason: 'offline' });
    expect(getUsage().requests).toBe(0);
  });

  it('with a server-side fallback, usage sums every billed attempt in usage.iterations', async () => {
    const iterations = [
      { type: 'message', input_tokens: 100, cache_read_input_tokens: 50, cache_creation_input_tokens: 10, output_tokens: 20 },
      { type: 'fallback_message', input_tokens: 101, cache_read_input_tokens: 0, cache_creation_input_tokens: 60, output_tokens: 30 },
    ];
    s.create.mockResolvedValueOnce(
      message({ usage: { input_tokens: 101, cache_read_input_tokens: 0, cache_creation_input_tokens: 60, output_tokens: 30, iterations } }),
    );
    const r = await createClaudeProvider(deps).complete(req({ model: 'deep' }));
    expect(r.usage).toEqual({ input: 201, cachedRead: 50, cacheWrite: 70, output: 50 });
    expect(getUsage()).toEqual({ input: 201, cachedRead: 50, cacheWrite: 70, output: 50, requests: 1 });
  });

  it('when the whole fallback chain refuses, every declined attempt is counted', async () => {
    const iterations = [
      { type: 'message', input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 },
      { type: 'message', input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 4 },
    ];
    s.create.mockResolvedValueOnce(
      message({
        stop_reason: 'refusal',
        content: [],
        usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 4, iterations },
      }),
    );
    await expect(createClaudeProvider(deps).complete(req({ model: 'deep' }))).rejects.toMatchObject({ reason: 'refused' });
    expect(getUsage()).toMatchObject({ input: 200, output: 4, requests: 1 });
  });

  it('other stop reasons are handled outcomes, never success', async () => {
    const p = createClaudeProvider(deps);
    const cases: Array<[string, string]> = [
      ['model_context_window_exceeded', 'too-long'],
      ['pause_turn', 'incomplete'],
      ['compaction', 'incomplete'],
      ['tool_use', 'incomplete'],
    ];
    for (const [stop, reason] of cases) {
      s.create.mockResolvedValueOnce(message({ stop_reason: stop, content: [{ type: 'text', text: 'partial' }] }));
      await expect(p.complete(req())).rejects.toMatchObject({ reason });
    }
    expect(getUsage().requests).toBe(4);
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
    const r = await createClaudeProvider(deps).stream(req({ model: 'deep' }), (d) => got.push(d), () => got.push('RESET'));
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
    await expect(createClaudeProvider(deps).stream(req(), () => {}, () => {})).rejects.toMatchObject({ reason: 'refused' });
  });

  it('a mid-stream fallback tells the consumer to reset and drops the declined partial from the value', async () => {
    const got: string[] = [];
    s.setStream(
      [
        'The decl',
        { type: 'content_block_start', index: 1, content_block: { type: 'fallback', from: { model: DEEP }, to: { model: 'other' } } },
        'Fresh ',
        'answer',
      ],
      message({
        model: 'other',
        content: [
          { type: 'text', text: 'The decl' },
          { type: 'fallback' },
          { type: 'text', text: 'Fresh ' },
          { type: 'text', text: 'answer' },
        ],
      }),
    );
    const r = await createClaudeProvider(deps).stream(req({ model: 'deep' }), (d) => got.push(d), () => got.push('RESET'));
    expect(got).toEqual(['The decl', 'RESET', 'Fresh ', 'answer']);
    expect(r.value).toBe('Fresh answer');
    expect(r.model).toBe('other');
  });

  it('a complete answer reads only the text after the last fallback block', async () => {
    s.create.mockResolvedValueOnce(
      message({ content: [{ type: 'text', text: 'old' }, { type: 'fallback' }, { type: 'text', text: 'new' }] }),
    );
    expect((await createClaudeProvider(deps).complete(req({ model: 'deep' }))).value).toBe('new');
  });

  it('a vault or settings failure becomes "other", never a raw error', async () => {
    deps.getApiKey = vi.fn(async () => {
      throw new Error('IndexedDB broke');
    });
    await expect(createClaudeProvider(deps).complete(req())).rejects.toBeInstanceOf(AssistantUnavailable);
    deps.getApiKey = vi.fn(async () => KEY);
    deps.loadSettings = vi.fn(async () => {
      throw new Error('IndexedDB broke');
    });
    await expect(createClaudeProvider(deps).stream(req(), () => {}, () => {})).rejects.toMatchObject({ reason: 'other' });
    await expect(
      createClaudeProvider(deps).countTokens({ model: 'fast', stable: [], volatile: 'v', instructions: 'i' }),
    ).rejects.toMatchObject({ reason: 'other' });
  });

  it('never replaces the panel’s "off" status; any answer from the API clears offline or overloaded', async () => {
    setAssistantStatus('off');
    await createClaudeProvider(deps).complete(req());
    expect(getAssistantStatus()).toBe('off');
    s.create.mockRejectedValueOnce(new RateLimitError(429, undefined, 'x', new Headers()));
    await createClaudeProvider(deps).complete(req()).catch(() => {});
    expect(getAssistantStatus()).toBe('off');

    setAssistantStatus('overloaded');
    s.create.mockResolvedValueOnce(message({ stop_reason: 'refusal', content: [] }));
    await createClaudeProvider(deps).complete(req()).catch(() => {});
    expect(getAssistantStatus()).toBe('ok');
  });

  it('countTokens counts the same system and messages, without max_tokens', async () => {
    const n = await createClaudeProvider(deps).countTokens({ model: 'deep', stable: ['B'], volatile: 'V', instructions: 'I' });
    expect(n).toBe(1234);
    const p = s.countTokens.mock.calls[0][0];
    expect(p).toMatchObject({ model: DEEP, messages: [{ role: 'user', content: 'V' }] });
    expect(p.system).toHaveLength(2);
    expect(p).not.toHaveProperty('max_tokens');
  });

  it('sends earlier turns of a conversation after the cache breakpoint, before the new question', async () => {
    const history = [
      { role: 'user' as const, text: 'Q1' },
      { role: 'assistant' as const, text: 'A1' },
    ];
    await createClaudeProvider(deps).complete(req({ history }));
    expect(sent().messages).toEqual([
      { role: 'user', content: 'Q1' },
      { role: 'assistant', content: 'A1' },
      { role: 'user', content: 'SCENE AND QUESTION' },
    ]);
    expect(JSON.stringify(sent().messages)).not.toContain('cache_control');
    await createClaudeProvider(deps).countTokens({ model: 'deep', stable: [], volatile: 'V', instructions: 'I', history });
    expect(s.countTokens.mock.calls[0][0].messages).toHaveLength(3);
  });

  it('records usage under the model that answered, for the cost estimate', async () => {
    const p = createClaudeProvider(deps);
    await p.complete(req());
    s.setStream([{ type: 'message_start', message: { usage: { input_tokens: 40, output_tokens: 0 } } }], new InternalServerError(529, undefined, 'busy', new Headers()));
    await p.stream(req({ model: 'deep' }), () => {}, () => {}).catch(() => {});
    expect(getUsageByModel()).toEqual({
      [FAST]: { input: 10, cachedRead: 5, cacheWrite: 3, output: 7 },
      [DEEP]: { input: 40, cachedRead: 0, cacheWrite: 0, output: 0 },
    });
  });

  it('a failed token count says nothing about the assistant status: its limits are not the Messages limits', async () => {
    s.countTokens.mockRejectedValueOnce(new RateLimitError(429, undefined, 'slow down', new Headers()));
    await expect(
      createClaudeProvider(deps).countTokens({ model: 'deep', stable: [], volatile: 'V', instructions: 'I' }),
    ).rejects.toMatchObject({ reason: 'rate-limit' });
    expect(getAssistantStatus()).toBe('ok');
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
