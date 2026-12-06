// Notes and facts: what a notes answer may hold, and how it is checked before anything is shown.
// Pure: no editor, no store. The notes plugin (src/editor/notesPlugin.ts) anchors the notes in the
// text; the open book (ProjectView) writes the facts through the scene draft.
//
// Positions never come from Claude: a note's quote is found in the scene text here, and only a
// quote that occurs exactly once gets an anchor (and, with a suggestion, a button).
import { NOTES_LIMITS } from './defaults';
import type { SceneMeta } from '../project/types';

export type NoteKind = 'continuity' | 'pacing' | 'repetition';

export interface NoteAnswer {
  quote: string;
  kind: NoteKind;
  note: string;
  /** A small change to the quote that would settle the note: `find` is exactly once in `quote`. */
  suggestion?: { find: string; replace: string };
}

export const NOTE_KINDS: readonly NoteKind[] = ['continuity', 'pacing', 'repetition'];

export const NOTE_KIND_LABEL: Record<NoteKind, string> = {
  continuity: 'Continuity',
  pacing: 'Pacing',
  repetition: 'Repetition',
};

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

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';

/** Line breaks, control and invisible format characters: never put into the text by a note's button. */
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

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
  if (occurrences(quote, find) !== 1) return undefined;
  return { find, replace };
}

/** The key a note is remembered by (dismissed notes do not come back for the same passage). */
export function noteKey(n: Pick<NoteAnswer, 'kind' | 'quote'>): string {
  return `${n.kind}\u0000${n.quote}`;
}

/** The answer's notes and facts, checked; null if the answer does not have the expected shape. */
export function readNotesAnswer(value: unknown): { notes: NoteAnswer[]; facts: string[] } | null {
  if (!isObject(value) || !Array.isArray(value.notes)) return null;
  const facts = Array.isArray(value.facts) ? value.facts.filter(isString) : [];
  const notes: NoteAnswer[] = [];
  const seen = new Set<string>();
  for (const raw of value.notes) {
    if (notes.length >= NOTES_LIMITS.maxNotes) break;
    if (!isObject(raw) || !isString(raw.quote) || !isString(raw.note) || !NOTE_KINDS.includes(raw.kind as NoteKind)) continue;
    const quote = raw.quote;
    const text = raw.note.trim();
    if (quote.trim() === '' || text === '') continue;
    const kind = raw.kind as NoteKind;
    if (seen.has(noteKey({ kind, quote }))) continue;
    seen.add(noteKey({ kind, quote }));
    const suggestion = readSuggestion(quote, raw.suggestion);
    notes.push(suggestion ? { quote, kind, note: text, suggestion } : { quote, kind, note: text });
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

/** One line, no control characters, single spaces. */
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim();
/** Two facts that differ only in case, spaces or Unicode form are the same fact. */
const sameFact = (text: string): string => oneLine(text.normalize('NFC')).toLowerCase();

/**
 * The scene's facts once the assistant's are replaced by `machine`: every fact the writer added or
 * edited (listed in `factsEdited`) stays as it is and where it is; the assistant's go into the
 * places of its old ones, then after. A machine fact that repeats a writer's fact, is blank or too
 * long is left out, and at most NOTES_LIMITS.maxFacts are kept. `factsEdited` is not changed.
 * Null when the facts would stay the same, so nothing needs saving.
 */
export function mergeFacts(meta: Pick<SceneMeta, 'facts' | 'factsEdited'>, machine: readonly string[]): string[] | null {
  const writers = new Set(meta.factsEdited);
  const taken = new Set(meta.facts.filter((f) => writers.has(f)).map(sameFact));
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
