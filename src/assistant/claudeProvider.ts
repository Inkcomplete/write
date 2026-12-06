// The assistant backed by Claude, called straight from the browser with the writer's own key.
//
// The SDK is loaded on the first request, in its own chunk. The key is read from the vault for
// each request, handed to a client that lives only for that request, and never logged or put in
// an error: every failure becomes an AssistantUnavailable with a fixed message. The SDK retries
// by itself, so there is no retry loop here.
import type Anthropic from '@anthropic-ai/sdk';
import type {
  BetaIterationsUsage,
  BetaMessage,
  BetaMessageParam,
  BetaOutputConfig,
  BetaRawMessageStreamEvent,
  BetaTextBlockParam,
  MessageCountTokensParams,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { getApiKey, getVault } from '../vault/vault';
import { loadSettings } from '../settings/settings';
import { EFFORT, MODELS_WITHOUT_FALLBACK } from './defaults';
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

type Sdk = typeof import('@anthropic-ai/sdk');

/** The part of the SDK client this provider uses. */
export type SdkClient = Pick<Anthropic, 'beta'>;

/** Server-side fallback when a model declines; routed by the API, no model list kept here. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

let sdk: Promise<Sdk> | null = null;

function loadSdk(): Promise<Sdk> {
  sdk ??= import('@anthropic-ai/sdk').catch((e: unknown) => {
    sdk = null; // A failed chunk load (offline) may succeed next time.
    throw e;
  });
  return sdk;
}

/** Makes a client for one request. Browser use has to be switched on explicitly. */
export async function makeClient(apiKey: string): Promise<SdkClient> {
  const { default: Client } = await loadSdk();
  return new Client({ apiKey, dangerouslyAllowBrowser: true });
}

export interface ClaudeDeps {
  makeClient: (apiKey: string) => Promise<SdkClient>;
  getApiKey: () => Promise<string | null>;
  /** A key is saved but not unlocked on this device. */
  isLocked: () => Promise<boolean>;
  loadSettings: () => Promise<{ models: { fast: string; deep: string } }>;
}

const defaultDeps: ClaudeDeps = {
  makeClient,
  getApiKey,
  isLocked: async () => (await getVault()).state === 'locked',
  loadSettings,
};

type Shape = Omit<AssistantRequest, 'signal' | 'maxTokens'>;

/** Instructions and stable context first, the one cache breakpoint on the last of them. */
function system(req: Shape): BetaTextBlockParam[] {
  const blocks: BetaTextBlockParam[] = [req.instructions, ...req.stable].map((text) => ({ type: 'text', text }));
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  return blocks;
}

/** The conversation: earlier turns, then the newest (`volatile`). */
function messages(req: Shape): BetaMessageParam[] {
  const earlier = (req.history ?? []).map((t): BetaMessageParam => ({ role: t.role, content: t.text }));
  return [...earlier, { role: 'user', content: req.volatile }];
}

function outputConfig(req: Shape): BetaOutputConfig {
  const config: BetaOutputConfig = { effort: EFFORT[req.model] };
  if (req.schema) config.format = { type: 'json_schema', schema: req.schema as Record<string, unknown> };
  return config;
}

async function modelId(deps: ClaudeDeps, kind: 'fast' | 'deep'): Promise<string> {
  return (await deps.loadSettings()).models[kind];
}

interface UsageFields {
  input_tokens: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  output_tokens: number;
  iterations?: BetaIterationsUsage | null;
}

/**
 * What the writer is billed for. With a server-side fallback the top-level usage covers only the
 * attempt that answered; `iterations` lists every attempt (declined ones as `message`, the
 * serving one as `fallback_message`), so those are summed when present.
 */
function billed(u: UsageFields): Usage {
  const attempts = (u.iterations ?? []).filter((i) => i.type === 'message' || i.type === 'fallback_message');
  if (attempts.length > 0) {
    return attempts.reduce<Usage>(
      (sum, i) => ({
        input: sum.input + i.input_tokens,
        cachedRead: sum.cachedRead + (i.cache_read_input_tokens ?? 0),
        cacheWrite: sum.cacheWrite + (i.cache_creation_input_tokens ?? 0),
        output: sum.output + i.output_tokens,
      }),
      { input: 0, cachedRead: 0, cacheWrite: 0, output: 0 },
    );
  }
  return {
    input: u.input_tokens ?? 0,
    cachedRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    output: u.output_tokens,
  };
}

/** The answer's text: after a fallback block, only what the fallback model wrote. */
function textOf(m: BetaMessage): string {
  let start = 0;
  m.content.forEach((b, i) => {
    if (b.type === 'fallback') start = i + 1;
  });
  return m.content
    .slice(start)
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('');
}

const STOP_REASONS: Partial<Record<string, UnavailableReason>> = {
  refusal: 'refused',
  max_tokens: 'truncated',
  model_context_window_exceeded: 'too-long',
};

function reasonFor(e: unknown, s: Sdk): UnavailableReason {
  if (e instanceof s.AuthenticationError) return 'bad-key';
  if (e instanceof s.RateLimitError) return 'rate-limit';
  // OverloadedError (529) and every other 5xx are InternalServerErrors.
  if (e instanceof s.InternalServerError) return 'overloaded';
  if (e instanceof s.APIConnectionTimeoutError) return 'overloaded';
  if (e instanceof s.APIConnectionError) return 'offline';
  return 'other';
}

/** Throws the known failure; `report` says whether it tells the shared status what it implies. */
function fail(reason: UnavailableReason, retryAfterMs?: number, report = true): never {
  const status = statusForReason(reason);
  if (status && report) reportStatus(status);
  throw new AssistantUnavailable(reason, retryAfterMs);
}

/** The API's Retry-After (seconds or an HTTP date), in milliseconds; undefined if absent or unreadable. */
function retryAfter(e: unknown, s: Sdk): number | undefined {
  if (!(e instanceof s.APIError)) return undefined;
  const value = e.headers?.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/** Per-request options for the SDK: the signal, and maxRetries only when the request sets it. */
function requestOptions(req: AssistantRequest): { signal: AbortSignal; maxRetries?: number } {
  return req.maxRetries === undefined ? { signal: req.signal } : { signal: req.signal, maxRetries: req.maxRetries };
}

export function createClaudeProvider(deps: ClaudeDeps = defaultDeps): AssistantProvider {
  async function readKey(report: boolean): Promise<string> {
    let key: string | null;
    let locked = false;
    try {
      key = await deps.getApiKey();
      if (!key) locked = await deps.isLocked();
    } catch {
      return fail('other', undefined, report); // Local storage failed; nothing was sent.
    }
    if (!key) return fail(locked ? 'locked' : 'no-key', undefined, report);
    return key;
  }

  /**
   * Reads the key, makes a client for this call only, and turns every failure into a known one.
   * `report` false: a failure leaves the shared status alone (token counts have their own limits).
   */
  async function call<R>(signal: AbortSignal | undefined, run: (client: SdkClient) => Promise<R>, report = true): Promise<R> {
    if (signal?.aborted) throw abortError();
    const key = await readKey(report);
    if (signal?.aborted) throw abortError();
    let s: Sdk;
    let client: SdkClient;
    try {
      [s, client] = await Promise.all([loadSdk(), deps.makeClient(key)]);
    } catch {
      return fail('offline', undefined, report); // The SDK chunk could not be loaded.
    }
    try {
      const result = await run(client);
      if (signal?.aborted) throw abortError();
      return result;
    } catch (e) {
      if (signal?.aborted || e instanceof s.APIUserAbortError) throw abortError();
      if (e instanceof AssistantUnavailable) throw e;
      return fail(reasonFor(e, s), retryAfter(e, s), report);
    }
  }

  async function params(req: AssistantRequest): Promise<MessageCreateParamsNonStreaming> {
    const model = await modelId(deps, req.model);
    return {
      model,
      max_tokens: req.maxTokens,
      system: system(req),
      messages: messages(req),
      output_config: outputConfig(req),
      // By model, not by kind, so a model chosen in settings is covered whatever its slot; only
      // models known to have no fallback (the default Haiku) go without.
      ...(MODELS_WITHOUT_FALLBACK.has(model) ? {} : { betas: [FALLBACK_BETA], fallbacks: 'default' as const }),
    };
  }

  /**
   * Counts what was billed, however the request then ends; drops the answer if the request was
   * cancelled meanwhile; then checks why the answer ended before anything reads it.
   */
  function finish(m: BetaMessage, signal: AbortSignal): { text: string; usage: Usage } {
    const usage = billed(m.usage);
    addUsage(usage, m.model);
    if (signal.aborted) throw abortError();
    reportStatus('ok'); // The API answered, whatever the answer.
    if (m.stop_reason === 'end_turn' || m.stop_reason === 'stop_sequence') return { text: textOf(m), usage };
    throw new AssistantUnavailable(STOP_REASONS[m.stop_reason ?? ''] ?? 'incomplete');
  }

  return {
    async complete<T = string>(req: AssistantRequest): Promise<AssistantResult<T>> {
      return call(req.signal, async (client) => {
        const m = await client.beta.messages.create(await params(req), requestOptions(req));
        const { text, usage } = finish(m, req.signal);
        let value: unknown = text;
        if (req.schema) {
          try {
            value = JSON.parse(text);
          } catch {
            throw new AssistantUnavailable('other');
          }
        }
        return { value: value as T, usage, model: m.model };
      });
    },

    async stream(req: AssistantRequest, onText: (delta: string) => void, onReset: () => void): Promise<AssistantResult> {
      return call(req.signal, async (client) => {
        const p = await params(req);
        const s = client.beta.messages.stream(p, requestOptions(req));
        // Usage reported so far, counted if the stream ends early: input from message_start,
        // output from the last message_delta.
        let seen: Usage | null = null;
        s.on('streamEvent', (event: BetaRawMessageStreamEvent) => {
          if (event.type === 'message_start') {
            seen = { ...billed(event.message.usage), output: 0 };
          } else if (event.type === 'message_delta' && seen) {
            const u = event.usage;
            seen = u.iterations?.length
              ? billed(u)
              : {
                  input: u.input_tokens ?? seen.input,
                  cachedRead: u.cache_read_input_tokens ?? seen.cachedRead,
                  cacheWrite: u.cache_creation_input_tokens ?? seen.cacheWrite,
                  output: u.output_tokens,
                };
          } else if (event.type === 'content_block_start' && event.content_block.type === 'fallback') {
            if (!req.signal.aborted) onReset();
          }
        });
        s.on('text', (delta) => {
          if (!req.signal.aborted) onText(delta);
        });
        let m: BetaMessage;
        try {
          m = await s.finalMessage();
        } catch (e) {
          // Under the model asked for: a fallback model that had started answering is not known here.
          if (seen) addUsage(seen, p.model);
          throw e;
        }
        const { text, usage } = finish(m, req.signal);
        return { value: text, usage, model: m.model };
      });
    },

    async countTokens(req: Shape): Promise<number> {
      // Token counts are free and rate-limited apart from messages: a failed count says nothing
      // about whether Claude can be asked, so it leaves the shared status alone.
      return call(undefined, async (client) => {
        const p: MessageCountTokensParams = {
          model: await modelId(deps, req.model),
          system: system(req),
          messages: messages(req),
          output_config: outputConfig(req),
        };
        return (await client.beta.messages.countTokens(p)).input_tokens;
      }, false);
    },
  };
}

let current: AssistantProvider | null = null;

/** The assistant the app uses: Claude, unless a test has put another in its place. */
export function getAssistant(): AssistantProvider {
  current ??= createClaudeProvider();
  return current;
}

/** Test-only: inject a provider (for example the scripted fake); null restores Claude. */
export function setAssistant(p: AssistantProvider | null): void {
  current = p;
}
