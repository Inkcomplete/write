// The assistant backed by Claude, called straight from the browser with the writer's own key.
//
// The SDK is loaded on the first request, in its own chunk. The key is read from the vault for
// each request, handed to a client that lives only for that request, and never logged or put in
// an error: every failure becomes an AssistantUnavailable with a fixed message. The SDK retries
// by itself, so there is no retry loop here.
import type Anthropic from '@anthropic-ai/sdk';
import type {
  BetaMessage,
  BetaOutputConfig,
  BetaTextBlockParam,
  MessageCountTokensParams,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { getApiKey, getVault } from '../vault/vault';
import { loadSettings } from '../settings/settings';
import { EFFORT } from './defaults';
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

type Sdk = typeof import('@anthropic-ai/sdk');

/** The part of the SDK client this provider uses. */
export type SdkClient = Pick<Anthropic, 'beta'>;

/** Server-side fallback when a deep model declines; routed by the API, no model list kept here. */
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

function outputConfig(req: Shape): BetaOutputConfig {
  const config: BetaOutputConfig = { effort: EFFORT[req.model] };
  if (req.schema) config.format = { type: 'json_schema', schema: req.schema as Record<string, unknown> };
  return config;
}

async function modelId(deps: ClaudeDeps, kind: 'fast' | 'deep'): Promise<string> {
  return (await deps.loadSettings()).models[kind];
}

function usageOf(m: BetaMessage): Usage {
  return {
    input: m.usage.input_tokens,
    cachedRead: m.usage.cache_read_input_tokens ?? 0,
    cacheWrite: m.usage.cache_creation_input_tokens ?? 0,
    output: m.usage.output_tokens,
  };
}

function textOf(m: BetaMessage): string {
  return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
}

function reasonFor(e: unknown, s: Sdk): UnavailableReason {
  if (e instanceof s.AuthenticationError) return 'bad-key';
  if (e instanceof s.RateLimitError) return 'rate-limit';
  // OverloadedError (529) and every other 5xx are InternalServerErrors.
  if (e instanceof s.InternalServerError) return 'overloaded';
  if (e instanceof s.APIConnectionTimeoutError) return 'overloaded';
  if (e instanceof s.APIConnectionError) return 'offline';
  return 'other';
}

function fail(reason: UnavailableReason): never {
  const status = statusForReason(reason);
  if (status) setAssistantStatus(status);
  throw new AssistantUnavailable(reason);
}

export function createClaudeProvider(deps: ClaudeDeps = defaultDeps): AssistantProvider {
  /** Reads the key, makes a client for this call only, and turns every failure into a known one. */
  async function call<R>(signal: AbortSignal | undefined, run: (client: SdkClient) => Promise<R>): Promise<R> {
    if (signal?.aborted) throw abortError();
    const key = await deps.getApiKey();
    if (!key) fail((await deps.isLocked()) ? 'locked' : 'no-key');
    if (signal?.aborted) throw abortError();
    let s: Sdk;
    let client: SdkClient;
    try {
      [s, client] = await Promise.all([loadSdk(), deps.makeClient(key)]);
    } catch {
      return fail('offline'); // The SDK chunk could not be loaded.
    }
    try {
      const result = await run(client);
      if (signal?.aborted) throw abortError();
      return result;
    } catch (e) {
      if (signal?.aborted || e instanceof s.APIUserAbortError) throw abortError();
      if (e instanceof AssistantUnavailable) throw e;
      return fail(reasonFor(e, s));
    }
  }

  async function params(req: AssistantRequest): Promise<MessageCreateParamsNonStreaming> {
    const p: MessageCreateParamsNonStreaming = {
      model: await modelId(deps, req.model),
      max_tokens: req.maxTokens,
      system: system(req),
      messages: [{ role: 'user', content: req.volatile }],
      output_config: outputConfig(req),
    };
    if (req.model === 'deep') {
      p.betas = [FALLBACK_BETA];
      p.fallbacks = 'default';
    }
    return p;
  }

  /** Counts usage, then checks why the answer ended before anything reads it. */
  function finish(m: BetaMessage): { text: string; usage: Usage } {
    const usage = usageOf(m);
    addUsage(usage);
    if (m.stop_reason === 'refusal') throw new AssistantUnavailable('refused');
    if (m.stop_reason === 'max_tokens') throw new AssistantUnavailable('truncated');
    setAssistantStatus('ok');
    return { text: textOf(m), usage };
  }

  return {
    async complete<T = string>(req: AssistantRequest): Promise<AssistantResult<T>> {
      const p = await params(req);
      return call(req.signal, async (client) => {
        const m = await client.beta.messages.create(p, { signal: req.signal });
        if (req.signal.aborted) throw abortError();
        const { text, usage } = finish(m);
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

    async stream(req: AssistantRequest, onText: (delta: string) => void): Promise<AssistantResult> {
      const p = await params(req);
      return call(req.signal, async (client) => {
        const s = client.beta.messages.stream(p, { signal: req.signal });
        s.on('text', (delta) => {
          if (!req.signal.aborted) onText(delta);
        });
        const m = await s.finalMessage();
        if (req.signal.aborted) throw abortError();
        const { text, usage } = finish(m);
        return { value: text, usage, model: m.model };
      });
    },

    async countTokens(req: Shape): Promise<number> {
      const p: MessageCountTokensParams = {
        model: await modelId(deps, req.model),
        system: system(req),
        messages: [{ role: 'user', content: req.volatile }],
        output_config: outputConfig(req),
      };
      return call(undefined, async (client) => (await client.beta.messages.countTokens(p)).input_tokens);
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
