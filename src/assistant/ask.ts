// "Ask Claude" and "Check the whole book": what is sent, what an answer may hold, and the words the
// panel shows. Pure: no React, no store. An answer is only ever shown as text; nothing here can
// change the manuscript.
import { countWords } from '../project/wordCount';
import { ASK_TEXT } from './prompts';
import { STATUS_TEXT, statusForReason } from './status';
import { WHOLE_BOOK_LIMITS } from './defaults';
import type { AssistantRequest, UnavailableReason } from './types';

export const ASK_EMPTY_TEXT = 'Questions about this scene will appear here.';
export const ASK_NO_SCENE_TEXT = 'Open a scene to ask about it.';
export const ASK_STOPPED_TEXT = 'Stopped.';

/** Beside the disabled controls, so the reason is in view where the writer is (the panel's top may be scrolled away). */
export function pausedText(statusText: string): string {
  return `Asking is paused. ${statusText}`;
}
export const ASK_TOO_LONG_TEXT =
  'This question, with the scene and the conversation so far, is too long for Claude. Clear the conversation and ask again.';

export const BOOK_EMPTY_TEXT = 'There is nothing in this book to check yet.';
export const BOOK_STOPPED_TEXT = 'The check was stopped.';
export const BOOK_NOTHING_FOUND_TEXT = 'Claude found nothing to point out in this book.';
export const BOOK_WHOLE_HEADING = 'The book as a whole';

/** Said in the conversation when an answer did not come, or did not finish. */
export function askFailureText(reason: UnavailableReason): string {
  const status = statusForReason(reason);
  if (status && status !== 'ok') return STATUS_TEXT[status];
  switch (reason) {
    case 'refused':
      return 'Claude declined to answer this question.';
    case 'truncated':
      return 'Claude’s answer was cut short.';
    case 'too-long':
      return ASK_TOO_LONG_TEXT;
    case 'incomplete':
      return 'Claude could not finish the answer. Try again.';
    default:
      return 'Claude could not answer. Try again.';
  }
}

/** Said in the whole-book area when the check did not come back. */
export function bookFailureText(reason: UnavailableReason): string {
  const status = statusForReason(reason);
  if (status && status !== 'ok') return STATUS_TEXT[status];
  switch (reason) {
    case 'refused':
      return 'Claude declined to check this book.';
    case 'too-long':
      return 'This book is too long for Claude to check in one go.';
    case 'truncated':
    case 'incomplete':
      return 'Claude could not finish checking the book. Try again.';
    default:
      return 'Claude could not check the book. Try again.';
  }
}

const n = (x: number): string => Math.round(x).toLocaleString('en-GB');

export function bookTooLargeText(tokens: number): string {
  return `This book is too long to check in one go: about ${n(tokens)} tokens, and one request can take at most ${n(WHOLE_BOOK_LIMITS.maxInputTokens)}.`;
}

/** What the writer is asked before the whole book is sent. */
export function bookConfirmText(c: { words: number; tokens: number; model: string; dollars: number | null; rough: boolean }): string {
  const cost =
    c.dollars === null
      ? ''
      : `, which costs ${c.dollars < 0.01 ? 'less than $0.01' : `about $${c.dollars.toFixed(2)}`} before the answer`;
  const tokens = c.rough ? `roughly ${n(c.tokens)} tokens (a rough estimate)` : `about ${n(c.tokens)} tokens`;
  return `Checking the whole book sends about ${n(c.words)} words to Claude (${c.model}): ${tokens}${cost}.`;
}

export function bookFoundText(count: number): string {
  return count === 0 ? BOOK_NOTHING_FOUND_TEXT : `Claude found ${count} ${count === 1 ? 'thing' : 'things'} to look at in the book.`;
}

export function wordsSentText(words: number): string {
  return `About ${n(words)} words sent with this question.`;
}

/** One question and its answer, as far as it came. */
export interface Turn {
  id: number;
  question: string;
  answer: string;
  state: 'streaming' | 'done' | 'stopped' | 'failed';
  /** Plain words about how it ended, when not well. */
  notice?: string;
  /** Roughly how many words the request carried. */
  words: number;
}

/**
 * The parts of a question's request after the stable context: earlier finished turns as history
 * (stopped or failed ones are left out), then the scene and the question.
 */
export function askParts(
  context: { stable: string[]; scene: string },
  turns: readonly Turn[],
  question: string,
): Pick<AssistantRequest, 'history' | 'volatile'> & { words: number } {
  const history = turns
    .filter((t) => t.state === 'done')
    .flatMap((t) => [
      { role: 'user' as const, text: t.question },
      { role: 'assistant' as const, text: t.answer },
    ]);
  const volatile = `${context.scene}\n\n# ${ASK_TEXT.question}\n${question}`;
  const words = countWords([...context.stable, ...history.map((h) => h.text), volatile].join('\n'));
  return { history, volatile, words };
}

/** Structured output of the whole-book check: `{ findings: { scene, note }[] }`. */
export const WHOLE_BOOK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['scene', 'note'],
        properties: { scene: { type: 'integer' }, note: { type: 'string' } },
      },
    },
  },
} as const;

export interface FindingGroup {
  /** The scene's id, or null for findings about the book as a whole. */
  sceneId: string | null;
  heading: string;
  notes: string[];
}

/**
 * The answer's findings grouped by scene in manuscript order, the book as a whole last; null if the
 * answer does not have the expected shape. A number that is no scene counts as the whole book.
 */
export function groupFindings(value: unknown, scenes: readonly { position: number; id: string; title: string }[]): FindingGroup[] | null {
  if (typeof value !== 'object' || value === null || !Array.isArray((value as { findings?: unknown }).findings)) return null;
  const raw = (value as { findings: unknown[] }).findings.slice(0, WHOLE_BOOK_LIMITS.maxFindings);
  const byScene = new Map<string | null, string[]>();
  for (const f of raw) {
    if (typeof f !== 'object' || f === null) continue;
    const { scene, note } = f as { scene?: unknown; note?: unknown };
    if (typeof note !== 'string' || note.trim() === '') continue;
    const id = scenes.find((s) => s.position === scene)?.id ?? null;
    byScene.set(id, [...(byScene.get(id) ?? []), note.trim()]);
  }
  const groups: FindingGroup[] = scenes
    .filter((s) => byScene.has(s.id))
    .map((s) => ({ sceneId: s.id, heading: `Scene ${s.position}: ${s.title}`, notes: byScene.get(s.id)! }));
  const whole = byScene.get(null);
  if (whole) groups.push({ sceneId: null, heading: BOOK_WHOLE_HEADING, notes: whole });
  return groups;
}
