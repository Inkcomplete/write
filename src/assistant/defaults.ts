// The only place model ids appear. Both are editable in Settings.

/** Fixes and continuations. */
export const DEFAULT_FAST_MODEL = 'claude-haiku-5-5';

/** Notes and questions. */
export const DEFAULT_DEEP_MODEL = 'claude-opus-5-5';

/**
 * Models with no server-side fallback: their requests carry neither the fallback beta nor
 * `fallbacks` (it would do nothing). Any other model, the writer's own choice included, carries both.
 */
export const MODELS_WITHOUT_FALLBACK: ReadonlySet<string> = new Set([DEFAULT_FAST_MODEL]);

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
  /** Automatic notes runs of one scene are at least this far apart ("Check this scene" is not held back). */
  notesGapMs: 300_000,
  /** The window of NOTES_LIMITS.autoPerWindow. */
  notesWindowMs: 3_600_000,
  /** A connection failure while the browser says it is online (a captive portal, say) is tried again after this. */
  offlineRetryMs: 60_000,
  /** A fix request that found Claude busy or at its usage limit is tried again after this, if the paragraph is unchanged. */
  fixRetryMs: 30_000,
  /** The wait between fix probes doubles from fixRetryMs up to this. */
  fixRetryMaxMs: 600_000,
} as const;

/** Bounds of a fix request. */
export const FIX_LIMITS = {
  /** A paragraph shorter than this (spaces at the ends left out) is not checked. */
  minChars: 3,
  /** A paragraph longer than this is skipped, and the panel says so once. */
  maxChars: 4000,
  /** Of each neighbouring paragraph, sent for context, at most this much (the end of the one before, the start of the one after). */
  neighbourChars: 1000,
  maxTokens: 2048,
  /** Fix requests waiting for an answer at once, per open scene. */
  inFlight: 2,
  /** A fix held back (for the caret, a composition or a sync pass) longer than this is dropped. */
  holdMs: 120_000,
} as const;

/** Bounds of a continuation request. */
export const CONTINUE_LIMITS = {
  /**
   * One sentence needs far fewer, but the fast model thinks first and its thinking counts against
   * this limit. Spend stays small: the stream is stopped once the first sentence is complete.
   */
  maxTokens: 2000,
  /**
   * Stable context and scene together estimated above this many tokens are not sent, and the panel
   * says so once. The estimate is a quarter of a token per ASCII character and one per other
   * character (generous for Chinese, Japanese and Korean text).
   */
  maxInputTokens: 100_000,
  /** Of the scene's last paragraph, at most this much is quoted again as the exact end of the text. */
  endChars: 300,
} as const;

/** US dollars per million tokens. */
export interface TokenPrices {
  /** Uncached input. */
  input: number;
  output: number;
  /** Input read from the cache. */
  cacheRead: number;
  /** Input written to the five-minute cache (1.25 times input). */
  cacheWrite: number;
}

/**
 * List prices of the default models (Anthropic's pricing page, checked 2026-12-06). `over`: a
 * request whose prompt (input, read from and written to the cache together) is longer than
 * `aboveTokens` is priced at those rates instead. A model not listed here has no estimate.
 */
export const PRICES: Record<string, TokenPrices & { over?: TokenPrices & { aboveTokens: number } }> = {
  [DEFAULT_FAST_MODEL]: {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    over: { aboveTokens: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
  },
  [DEFAULT_DEEP_MODEL]: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

/** Bounds of a notes request (margin notes and the scene's facts). */
export const NOTES_LIMITS = {
  /** A scene shorter than this (spaces at the ends left out) is not checked. */
  minChars: 100,
  /** As for continuations: stable context and scene together estimated above this many tokens are not sent. */
  maxInputTokens: 100_000,
  /** Room for the answer and the deep model's thinking, which counts against it. */
  maxTokens: 16_000,
  /** An automatic run needs at least this much change (characters removed plus added) since the last run. */
  minChange: 300,
  /** At most this many automatic runs per book in TIMINGS.notesWindowMs; then none until the window moves. */
  autoPerWindow: 12,
  /** A note's suggested replacement may be at most this many characters longer than what it replaces. */
  suggestionGrowth: 200,
  /** Of the notes in one answer, at most this many are shown. */
  maxNotes: 10,
  /** Facts written by the assistant, at most this many per scene (the writer's own facts do not count). */
  maxFacts: 12,
  /** A fact longer than this is left out. */
  factChars: 200,
  /** A quoted passage longer than this is shown without an anchor or a button. */
  quoteChars: 600,
} as const;

/** Bounds of a question in "Ask Claude". */
export const ASK_LIMITS = {
  /** Room for a full answer; it streams, so a long one does not time out. */
  maxTokens: 8192,
  /**
   * As for notes: stable context, earlier turns, scene and question together estimated above this
   * many tokens are not sent, and the writer is asked to clear the conversation.
   */
  maxInputTokens: 100_000,
} as const;

/**
 * The writer's own notes (post-its) sent with a question when "Include the notes on this scene" is
 * ticked (step 5b Task 10): at most about this many tokens of them; notes past it are left out from
 * the end, and the turn says how many went.
 */
export const ASK_NOTES_LIMITS = { maxTokens: 2000 } as const;

/** Bounds of "Check the whole book". */
export const WHOLE_BOOK_LIMITS = {
  /**
   * A book counted above this many tokens is not sent. The default deep model reads up to
   * 1,000,000 tokens in one request, answer included; this leaves room for the answer (maxTokens),
   * Claude's thinking and the instructions, and for the count being a little off.
   */
  maxInputTokens: 900_000,
  /**
   * Before the writer confirms, the size is estimated on this device (nothing is sent). The
   * estimate (a quarter token per ASCII character) is multiplied by this: the tokenizer of the
   * current models counts up to 1.35 times as many tokens as older ones. Used for the figure shown
   * and the check against maxInputTokens.
   */
  estimateFactor: 1.35,
  /** After confirming, Claude's exact count above the agreed figure times this asks the writer again. */
  recountMargin: 1.1,
  /** The findings are short; this is far more than they need. */
  maxTokens: 16_000,
  /** Of the findings in one answer, at most this many are shown. */
  maxFindings: 40,
} as const;

/** Bounds of the story bible text sent with a continuation, notes or a question (not the whole-book check). */
export const BIBLE_LIMITS = {
  /** At most this many tokens (by the app's own estimate) of entries; entries are left out whole, never cut. */
  maxTokens: 6000,
} as const;

/**
 * Bounds of the world's rules (Rule the World: the Settled cards) sent with notes, questions,
 * continuations and the whole-book check: at most this many tokens (by the app's own estimate);
 * cards are left out whole, never cut (plan D7).
 */
export const WORLD_LIMITS = { maxTokens: 12_000 } as const;

/**
 * Bounds of Check the selection (Rule the World): a passage over `maxWords` is refused before
 * anything is sent; of the findings in one answer, at most `maxFindings` are shown. The request's
 * other limits (input size, answer room, retries) are those of "Check this scene" (NOTES_LIMITS).
 */
export const SELECTION_LIMITS = { maxWords: 3000, maxFindings: 10 } as const;
