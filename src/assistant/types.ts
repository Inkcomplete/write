// What the rest of the app sees of the assistant: one request shape, one result shape and one
// error, whichever provider (Claude, or the scripted fake in tests) answers.

export interface AssistantRequest {
  /** `fast` for fixes and continuations, `deep` for notes and questions; the ids come from settings. */
  model: 'fast' | 'deep';
  /** Stable context (story bible, other scenes' synopses and facts). Sent first, cached. */
  stable: string[];
  /** The current scene and the question. Sent after the cache breakpoint. */
  volatile: string;
  /** Standing instructions. Sent first of all, before `stable`. */
  instructions: string;
  /**
   * Earlier turns of a conversation, oldest first, starting with the writer's. Sent after the cache
   * breakpoint and before `volatile`, which is the newest turn.
   */
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  /**
   * A JSON schema: the answer is constrained to it and returned parsed. Structured outputs accept
   * a subset of JSON Schema: every object needs `additionalProperties: false` and `required`, and
   * keywords such as `minLength`, `minimum` or `pattern` are rejected (the request fails as
   * `other`).
   */
  schema?: object;
  maxTokens: number;
  /** How often the SDK may try again by itself; its default when absent. */
  maxRetries?: number;
  signal: AbortSignal;
}

export interface Usage {
  input: number;
  cachedRead: number;
  cacheWrite: number;
  output: number;
}

export interface AssistantResult<T = string> {
  value: T;
  usage: Usage;
  /** The model that answered, as the API reports it. */
  model: string;
}

export type UnavailableReason =
  | 'no-key'
  /** A key is saved but not unlocked on this device. */
  | 'locked'
  | 'bad-key'
  | 'offline'
  | 'rate-limit'
  | 'overloaded'
  | 'refused'
  | 'truncated'
  /** The request did not fit the model's context window. */
  | 'too-long'
  /** The answer stopped before it was finished for another reason; asking again may work. */
  | 'incomplete'
  | 'other';

const MESSAGES: Record<UnavailableReason, string> = {
  'no-key': 'No Claude API key is saved.',
  locked: 'The Claude API key is locked.',
  'bad-key': 'The Claude API key was not accepted.',
  offline: 'Claude could not be reached.',
  'rate-limit': 'The Claude usage limit has been reached.',
  overloaded: 'Claude is busy.',
  refused: 'Claude declined this request.',
  truncated: 'Claude’s answer was cut short.',
  'too-long': 'The request was too long for Claude.',
  incomplete: 'Claude could not complete the answer. Try again.',
  other: 'The assistant request failed.',
};

/**
 * The assistant could not answer. The message is fixed per reason: it never carries the API
 * key, request text or a raw API error.
 */
export class AssistantUnavailable extends Error {
  readonly reason: UnavailableReason;
  /** How long the API asked to wait before trying again (its Retry-After), if it said. */
  readonly retryAfterMs?: number;
  constructor(reason: UnavailableReason, retryAfterMs?: number) {
    super(MESSAGES[reason]);
    this.name = 'AssistantUnavailable';
    this.reason = reason;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

export interface AssistantProvider {
  complete<T = string>(req: AssistantRequest): Promise<AssistantResult<T>>;
  /**
   * `onText` receives the answer as it arrives. `onReset` means: forget the text received so far,
   * a fallback model starts the answer again (the resolved value holds only the new answer).
   */
  stream(req: AssistantRequest, onText: (delta: string) => void, onReset: () => void): Promise<AssistantResult>;
  /** The exact input size. A failure leaves the shared assistant status alone. */
  countTokens(req: Omit<AssistantRequest, 'signal' | 'maxTokens'>): Promise<number>;
}

/** What a cancelled request rejects with. */
export function abortError(): DOMException {
  return new DOMException('The request was cancelled.', 'AbortError');
}
