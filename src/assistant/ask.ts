// "Ask Claude" and "Check the whole book": what is sent, what an answer may hold, and the words the
// panel shows. Pure: no React, no store. An answer is only ever shown as text; nothing here can
// change the manuscript.
import { countWordsSent } from './context';
import { ASK_TEXT } from './prompts';
import { STATUS_TEXT, statusForReason } from './status';
import { WHOLE_BOOK_LIMITS } from './defaults';
import { plural } from '../project/plural';
import type { AssistantRequest, UnavailableReason } from './types';
import type { WorldRuleRef } from './worldRules';

export const ASK_EMPTY_TEXT = 'Your questions and Claude’s answers will appear here.';
export const ASK_NO_SCENE_TEXT = 'Open a scene to ask about it.';
export const ASK_STOPPED_TEXT = 'Stopped.';
export const ASK_BUSY_TEXT = 'Claude is answering. Press Stop to end the answer.';
export const ASK_ANSWERED_TEXT = 'Claude has answered.';

/** Beside the disabled controls, so the reason is in view where the writer is (the panel's top may be scrolled away). */
export function pausedText(statusText: string): string {
  return `Asking is paused. ${statusText}`;
}
export const ASK_TOO_LONG_TEXT =
  'This question, with the scene and the conversation so far, is too long for Claude. Clear the conversation and ask again.';
/** As ASK_TOO_LONG_TEXT, when there is no conversation to clear. */
export const ASK_SCENE_TOO_LONG_TEXT = 'This scene is too long to ask about in one go.';

export const BOOK_EMPTY_TEXT = 'There is nothing in this book to check yet.';
export const BOOK_STOPPED_TEXT = 'The check was stopped.';
export const BOOK_CHECKING_TEXT = 'Checking the whole book…';
export const BOOK_NOTHING_FOUND_TEXT = 'Claude found nothing to point out in this book.';
export const BOOK_WHOLE_HEADING = 'The book as a whole';

/** Said in the conversation when an answer did not come, or did not finish; `conversation`: earlier turns were sent. */
export function askFailureText(reason: UnavailableReason, conversation = false): string {
  const status = statusForReason(reason);
  if (status && status !== 'ok') return STATUS_TEXT[status];
  switch (reason) {
    case 'refused':
      return 'Claude declined to answer this question.';
    case 'truncated':
      return 'Claude’s answer was cut short.';
    case 'too-long':
      return conversation ? ASK_TOO_LONG_TEXT : ASK_SCENE_TOO_LONG_TEXT;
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

const dollars = (x: number): string => (x < 0.01 ? 'less than $0.01' : `about $${x.toFixed(2)}`);

/**
 * "It costs about $x to send, up to $y with the answer." ("It costs less than $0.01, even with the
 * answer." when both are that small) — empty when the model has no price.
 */
function costText(cost: { send: number; withAnswer: number } | null): string {
  if (!cost) return '';
  if (cost.withAnswer < 0.01) return ' It costs less than $0.01, even with the answer.';
  return ` It costs ${dollars(cost.send)} to send, up to ${dollars(cost.withAnswer).replace(/^about /, '')} with the answer.`;
}

/** What the writer is asked before the whole book is sent: an estimate made on this device. */
export function bookConfirmText(c: {
  words: number;
  tokens: number;
  model: string;
  cost: { send: number; withAnswer: number } | null;
  /** The story bible goes too. */
  bible?: boolean;
  /** The world's rules go too. */
  world?: boolean;
}): string {
  return `This sends the whole book to Claude (${c.model})${c.bible ? ', with your story bible' : ''}${c.world ? ', with your world’s rules' : ''}: about ${n(c.words)} words, about ${n(c.tokens)} tokens (estimated).${costText(c.cost)}`;
}

/** Asked again when Claude's exact count is well above the estimate the writer agreed to. */
export function bookRecountText(c: { tokens: number; cost: { send: number; withAnswer: number } | null }): string {
  return `The exact count is higher than the estimate: about ${n(c.tokens)} tokens.${costText(c.cost)}`;
}

export function bookFoundText(count: number): string {
  return count === 0 ? BOOK_NOTHING_FOUND_TEXT : `Claude found ${count} ${count === 1 ? 'thing' : 'things'} to look at in the book.`;
}

/** Under an answered question; `notes`: how many of the writer's notes went with it. */
export function wordsSentText(words: number, notes = 0): string {
  return notes > 0
    ? `About ${n(words)} words sent with this question, with ${plural(notes, 'note')}.`
    : `About ${n(words)} words sent with this question.`;
}

/** Under an answered question when some of the writer's notes did not fit. */
export function notesFittedText(sent: number, total: number): string {
  return `${sent} of ${plural(total, 'note')} fitted; the rest were not sent.`;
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
  /** The scene open when it was asked. */
  sceneTitle: string;
  /** The writer's notes on the scene, when the box was ticked and the scene had open notes: how many went, of how many. */
  notes?: { sent: number; total: number };
}

/**
 * The parts of a question's request after the stable context: earlier finished turns as history
 * (stopped or failed ones are left out: only their question and answer, never notes), then the
 * scene, the writer's notes block when given (see src/notes/askNotes.ts) and the question. Without
 * notes the parts are the same bytes as before notes existed.
 */
export function askParts(
  context: { stable: string[]; scene: string },
  turns: readonly Turn[],
  question: string,
  notes?: string,
): Pick<AssistantRequest, 'history' | 'volatile'> & { words: number } {
  const history = turns
    .filter((t) => t.state === 'done')
    .flatMap((t) => [
      { role: 'user' as const, text: `${ASK_TEXT.askedIn} “${t.sceneTitle}”:\n${t.question}` },
      { role: 'assistant' as const, text: t.answer },
    ]);
  const volatile = notes
    ? `${context.scene}\n\n${notes}\n\n# ${ASK_TEXT.question}\n${question}`
    : `${context.scene}\n\n# ${ASK_TEXT.question}\n${question}`;
  const words = countWordsSent([...context.stable, ...history.map((h) => h.text), volatile].join('\n'));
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

const WHOLE_BOOK_WORLD_SCHEMA = {
  ...WHOLE_BOOK_SCHEMA,
  properties: {
    findings: {
      ...WHOLE_BOOK_SCHEMA.properties.findings,
      items: {
        ...WHOLE_BOOK_SCHEMA.properties.findings.items,
        properties: { ...WHOLE_BOOK_SCHEMA.properties.findings.items.properties, rule: { type: 'integer' } },
      },
    },
  },
} as const;

/** The whole-book schema: WHOLE_BOOK_SCHEMA itself without the world; with it, a finding may name a rule. */
export function wholeBookSchema(world: boolean): object {
  return world ? WHOLE_BOOK_WORLD_SCHEMA : WHOLE_BOOK_SCHEMA;
}

export interface FindingGroup {
  /** The scene's id, or null for findings about the book as a whole. */
  sceneId: string | null;
  heading: string;
  /** Each finding; `rule`: the rule of the world it names, when one was sent. */
  notes: { text: string; rule?: { cardId: string; title: string } }[];
}

/**
 * The answer's findings grouped by scene in manuscript order, the book as a whole last; null if the
 * answer does not have the expected shape. A number that is no scene counts as the whole book. A
 * finding's rule is kept only when it is the number of one of `rules` (the rules sent).
 */
export function groupFindings(
  value: unknown,
  scenes: readonly { position: number; id: string; title: string }[],
  rules: readonly WorldRuleRef[] = [],
): FindingGroup[] | null {
  if (typeof value !== 'object' || value === null || !Array.isArray((value as { findings?: unknown }).findings)) return null;
  const raw = (value as { findings: unknown[] }).findings.slice(0, WHOLE_BOOK_LIMITS.maxFindings);
  const byScene = new Map<string | null, FindingGroup['notes']>();
  for (const f of raw) {
    if (typeof f !== 'object' || f === null) continue;
    const { scene, note, rule } = f as { scene?: unknown; note?: unknown; rule?: unknown };
    if (typeof note !== 'string' || note.trim() === '') continue;
    const id = scenes.find((s) => s.position === scene)?.id ?? null;
    const named = rules.find((r) => r.number === rule);
    const finding = named ? { text: note.trim(), rule: { cardId: named.cardId, title: named.title } } : { text: note.trim() };
    byScene.set(id, [...(byScene.get(id) ?? []), finding]);
  }
  const groups: FindingGroup[] = scenes
    .filter((s) => byScene.has(s.id))
    .map((s) => ({ sceneId: s.id, heading: `Scene ${s.position}: ${s.title}`, notes: byScene.get(s.id)! }));
  const whole = byScene.get(null);
  if (whole) groups.push({ sceneId: null, heading: BOOK_WHOLE_HEADING, notes: whole });
  return groups;
}
