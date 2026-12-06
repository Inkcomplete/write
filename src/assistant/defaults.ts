// The only place model ids appear. Both are editable in Settings.

/** Fixes and continuations. */
export const DEFAULT_FAST_MODEL = 'claude-haiku-5-5';

/** Notes and questions. */
export const DEFAULT_DEEP_MODEL = 'claude-opus-5-5';

/** `output_config.effort` per kind of request. */
export const EFFORT = { fast: 'low', deep: 'medium' } as const;

/** Waits before the assistant acts, in milliseconds. */
export const TIMINGS = {
  /** A fix, after a paragraph is idle. */
  fixIdleMs: 1500,
  /** A continuation, after the caret is idle at the end of the text. */
  continueIdleMs: 2000,
  /** Notes, after the scene is idle and has changed. */
  notesIdleMs: 20_000,
  /** A connection failure while the browser says it is online (a captive portal, say) is tried again after this. */
  offlineRetryMs: 60_000,
} as const;

/**
 * US dollars per million tokens, for the default models (Anthropic's list prices on 2026-11-03).
 * A model not listed here has no estimate.
 */
export const PRICES: Record<string, { input: number; output: number }> = {
  [DEFAULT_FAST_MODEL]: { input: 0.1, output: 0.5 },
  [DEFAULT_DEEP_MODEL]: { input: 4, output: 20 },
};
