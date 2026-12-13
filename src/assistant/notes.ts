// Notes and facts: what a notes answer may hold, and how it is checked before anything is shown.
// Pure: no editor, no store. The notes plugin (src/editor/notesPlugin.ts) anchors the notes in the
// text; the open book (ProjectView) writes the facts through the scene draft.
//
// Positions never come from Claude: a note's quote is found in the scene text here, and only a
// quote that occurs exactly once gets an anchor (and, with a suggestion, a button).
import { NOTES_LIMITS } from './defaults';
import { carriesPicture } from '../project/pictures';
import type { SceneMeta } from '../project/types';
import type { WorldRuleRef } from './worldRules';

/**
 * `unfilmable` only in a screenplay (F31): action that states a thought or feeling the camera cannot
 * see. `world` only when the world's rules went (Rule the World): the scene breaks one of them.
 */
export type NoteKind = 'continuity' | 'pacing' | 'repetition' | 'unfilmable' | 'world';

export interface NoteAnswer {
  quote: string;
  kind: NoteKind;
  note: string;
  /** A small change to the quote that would settle the note: `find` is exactly once in `quote`. */
  suggestion?: { find: string; replace: string };
  /** A world note's rule: the card it breaks. */
  rule?: { cardId: string; title: string };
}

/** The kinds of note in a novel. */
export const NOTE_KINDS: readonly NoteKind[] = ['continuity', 'pacing', 'repetition'];
/** The kinds of note in a screenplay. */
export const SCREENPLAY_NOTE_KINDS: readonly NoteKind[] = [...NOTE_KINDS, 'unfilmable'];

export const NOTE_KIND_LABEL: Record<NoteKind, string> = {
  continuity: 'Continuity',
  pacing: 'Pacing',
  repetition: 'Repetition',
  unfilmable: 'Unfilmable',
  world: 'World',
};

/** An unfilmable note's text (F31): always this, built here from the quote, never Claude's own wording. */
export function unfilmableNote(quote: string): string {
  return `“${quote.trim()}” tells us a thought. Show it with an action?`;
}

/** Said in the note's row once its passage is no longer exactly as it was (the button then does nothing). */
export const NOTE_CHANGED_TEXT = 'This text has changed since the note.';
/** Said in the notes section when Claude refused to comment. */
export const NOTES_REFUSED_TEXT = 'Claude declined to comment on this scene.';
/** Said in the notes section when the scene does not fit what may be sent. */
export const NOTES_TOO_LONG_TEXT = 'This scene is too long for Claude to check.';
/** Said in the notes section when "Check this scene" is pressed on a scene with almost no text. */
export const NOTES_TOO_SHORT_TEXT = 'This scene is too short to check yet.';
/** Said politely after "Check this scene" when Claude has nothing new to say. */
export const NO_NOTES_TEXT = 'Claude has no new notes on this scene.';

/** Said politely when new notes arrive: only how many, never the notes themselves. */
export function notesAnnouncement(count: number): string {
  return `Claude left ${count} ${count === 1 ? 'note' : 'notes'} on this scene.`;
}

/**
 * Structured output: `{ notes: { quote, kind, note, suggestion? }[], facts: string[] }`. Every
 * object is closed; only `suggestion` is optional.
 */
export const NOTES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['notes', 'facts'],
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['quote', 'kind', 'note'],
        properties: {
          quote: { type: 'string' },
          kind: { type: 'string', enum: ['continuity', 'pacing', 'repetition'] },
          note: { type: 'string' },
          suggestion: {
            type: 'object',
            additionalProperties: false,
            required: ['find', 'replace'],
            properties: { find: { type: 'string' }, replace: { type: 'string' } },
          },
        },
      },
    },
    facts: { type: 'array', items: { type: 'string' } },
  },
} as const;

/** NOTES_SCHEMA with the unfilmable kind, for a screenplay; a novel's schema is left as it is. */
export const SCREENPLAY_NOTES_SCHEMA = {
  ...NOTES_SCHEMA,
  properties: {
    ...NOTES_SCHEMA.properties,
    notes: {
      ...NOTES_SCHEMA.properties.notes,
      items: {
        ...NOTES_SCHEMA.properties.notes.items,
        properties: {
          ...NOTES_SCHEMA.properties.notes.items.properties,
          kind: { type: 'string', enum: ['continuity', 'pacing', 'repetition', 'unfilmable'] },
        },
      },
    },
  },
} as const;

/** A notes schema that also takes a world note, with its optional `rule` (the number in square brackets). */
function withWorld<S extends typeof NOTES_SCHEMA | typeof SCREENPLAY_NOTES_SCHEMA>(schema: S) {
  const items = schema.properties.notes.items;
  return {
    ...schema,
    properties: {
      ...schema.properties,
      notes: {
        ...schema.properties.notes,
        items: {
          ...items,
          properties: {
            ...items.properties,
            kind: { type: 'string', enum: [...items.properties.kind.enum, 'world'] },
            rule: { type: 'integer' },
          },
        },
      },
    },
  } as const;
}
const NOTES_WORLD_SCHEMA = withWorld(NOTES_SCHEMA);
const SCREENPLAY_NOTES_WORLD_SCHEMA = withWorld(SCREENPLAY_NOTES_SCHEMA);

/**
 * The schema of a notes request: NOTES_SCHEMA or SCREENPLAY_NOTES_SCHEMA themselves without the
 * world, so no request changes by a byte while "Check against the world’s rules" is off.
 */
export function notesSchema(options: { script: boolean; world: boolean }): object {
  if (options.world) return options.script ? SCREENPLAY_NOTES_WORLD_SCHEMA : NOTES_WORLD_SCHEMA;
  return options.script ? SCREENPLAY_NOTES_SCHEMA : NOTES_SCHEMA;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
/** A letter, digit or combining mark: part of a word. */
export const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}\p{M}]/u.test(c);

/**
 * Line breaks, control and invisible format characters: never put into the text by a note's button.
 * Zero-width joiners and non-joiners (U+200D, U+200C) are part of words in Persian and Indic
 * scripts and of emoji sequences, so they are allowed.
 */
const UNSAFE = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/u;

/** How often `part` occurs in `text`, overlapping occurrences included; stops counting at 2. */
function occurrences(text: string, part: string): number {
  let n = 0;
  for (let i = text.indexOf(part); i >= 0 && n < 2; i = text.indexOf(part, i + 1)) n++;
  return n;
}

function readSuggestion(quote: string, s: unknown): NoteAnswer['suggestion'] {
  if (!isObject(s) || !isString(s.find) || !isString(s.replace)) return undefined;
  const { find, replace } = s;
  if (find === '' || find === replace || UNSAFE.test(find) || UNSAFE.test(replace)) return undefined;
  // Never a picture marker or path into the text (F22).
  if (carriesPicture(replace)) return undefined;
  if (occurrences(quote, find) !== 1) return undefined;
  // A small change: never a long passage written in.
  if (replace.length > find.length + NOTES_LIMITS.suggestionGrowth) return undefined;
  // Whole words only: "gree" in "green" would leave half a word behind.
  const at = quote.indexOf(find);
  if (isWordChar(find[0]) && isWordChar(quote[at - 1])) return undefined;
  if (isWordChar(find[find.length - 1]) && isWordChar(quote[at + find.length])) return undefined;
  return { find, replace };
}

/** The key a note is remembered by (dismissed notes do not come back for the same passage). */
export function noteKey(n: Pick<NoteAnswer, 'kind' | 'quote'>): string {
  return `${n.kind}\u0000${n.quote}`;
}

/**
 * The answer's notes and facts, checked; null if the answer does not have the expected shape.
 * `kinds`: the kinds the book takes (a screenplay's add `unfilmable`, whose text is unfilmableNote;
 * `world` when the world's rules went). `rules`: the rules sent; a world note whose `rule` is not
 * one of their numbers is dropped.
 */
export function readNotesAnswer(
  value: unknown,
  kinds: readonly NoteKind[] = NOTE_KINDS,
  rules: readonly WorldRuleRef[] = [],
): { notes: NoteAnswer[]; facts: string[] } | null {
  if (!isObject(value) || !Array.isArray(value.notes)) return null;
  const facts = Array.isArray(value.facts) ? value.facts.filter(isString) : [];
  const notes: NoteAnswer[] = [];
  const seen = new Set<string>();
  for (const raw of value.notes) {
    if (notes.length >= NOTES_LIMITS.maxNotes) break;
    if (!isObject(raw) || !isString(raw.quote) || !isString(raw.note) || !kinds.includes(raw.kind as NoteKind)) continue;
    const quote = raw.quote;
    const kind = raw.kind as NoteKind;
    const text = kind === 'unfilmable' ? unfilmableNote(quote) : raw.note.trim();
    if (quote.trim() === '' || text === '') continue;
    const rule = kind === 'world' ? rules.find((r) => r.number === raw.rule) : undefined;
    if (kind === 'world' && !rule) continue;
    if (seen.has(noteKey({ kind, quote }))) continue;
    seen.add(noteKey({ kind, quote }));
    const suggestion = readSuggestion(quote, raw.suggestion);
    const note: NoteAnswer = suggestion ? { quote, kind, note: text, suggestion } : { quote, kind, note: text };
    if (rule) note.rule = { cardId: rule.cardId, title: rule.title };
    notes.push(note);
  }
  return { notes, facts };
}

/**
 * Where `quote` is in the scene, given its paragraphs' texts: only if it occurs exactly once in
 * the whole scene (a quote cannot span paragraphs); null otherwise.
 */
export function findOnce(paragraphs: readonly string[], quote: string): { index: number; offset: number } | null {
  if (quote === '' || quote.length > NOTES_LIMITS.quoteChars) return null;
  let found: { index: number; offset: number } | null = null;
  for (let index = 0; index < paragraphs.length; index++) {
    const n = occurrences(paragraphs[index]!, quote);
    if (n === 0) continue;
    if (n > 1 || found) return null;
    found = { index, offset: paragraphs[index]!.indexOf(quote) };
  }
  return found;
}

/** One line, no control characters (zero-width joiners and non-joiners stay), single spaces. */
const oneLine = (text: string): string =>
  text.replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim();
/** Two facts that differ only in case, spaces or Unicode form are the same fact. */
const sameFact = (text: string): string => oneLine(text.normalize('NFC')).toLowerCase();

/**
 * The scene's facts once the assistant's are replaced by `machine`: every fact the writer added or
 * edited (listed in `factsEdited`) stays as it is and where it is; the assistant's go into the
 * places of its old ones, then after. A machine fact that repeats a writer's fact, is blank or too
 * long, or one the writer deleted (`deleted`, any wording that is the same fact) is left out, and
 * at most NOTES_LIMITS.maxFacts are kept. `factsEdited` is not changed.
 * Null when the facts would stay the same, so nothing needs saving.
 */
export function mergeFacts(
  meta: Pick<SceneMeta, 'facts' | 'factsEdited'>,
  machine: readonly string[],
  deleted: ReadonlySet<string> = new Set(),
): string[] | null {
  const writers = new Set(meta.factsEdited);
  const taken = new Set([...meta.facts.filter((f) => writers.has(f)), ...deleted].map(sameFact));
  const fresh: string[] = [];
  for (const raw of machine) {
    if (fresh.length >= NOTES_LIMITS.maxFacts) break;
    const fact = oneLine(raw);
    if (fact === '' || fact.length > NOTES_LIMITS.factChars || taken.has(sameFact(fact))) continue;
    taken.add(sameFact(fact));
    fresh.push(fact);
  }
  const next: string[] = [];
  let i = 0;
  for (const f of meta.facts) {
    if (writers.has(f)) next.push(f);
    else if (i < fresh.length) next.push(fresh[i++]!);
  }
  next.push(...fresh.slice(i));
  return next.length === meta.facts.length && next.every((f, j) => f === meta.facts[j]) ? null : next;
}

/**
 * The assistant's facts that a change of the scene card by the writer took away (removed, or
 * reworded: the old wording is gone): the assistant must not add them again.
 */
export function deletedMachineFacts(before: Pick<SceneMeta, 'facts' | 'factsEdited'>, after: readonly string[]): string[] {
  const writers = new Set(before.factsEdited);
  const kept = new Set(after);
  return before.facts.filter((f) => !writers.has(f) && !kept.has(f));
}

/**
 * How much `b` differs from `a`, cheaply: the characters removed plus the characters added
 * between their common start and common end.
 */
export function editSize(a: string, b: string): number {
  let start = 0;
  const shorter = Math.min(a.length, b.length);
  while (start < shorter && a[start] === b[start]) start++;
  let end = 0;
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return a.length - start - end + (b.length - start - end);
}
