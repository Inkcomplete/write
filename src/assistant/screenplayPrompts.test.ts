// The assistant's words in a screenplay (step 5, Task 8; preflight F30, F31). A novel's words are
// pinned byte for byte: changing them would make every novel pay for a fresh cache.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import * as P from './prompts';
import { instructionsFor, SCREENPLAY_TEXT, type PromptKind } from './prompts';
import {
  NOTE_KIND_LABEL,
  NOTE_KINDS,
  NOTES_SCHEMA,
  SCREENPLAY_NOTE_KINDS,
  SCREENPLAY_NOTES_SCHEMA,
  readNotesAnswer,
  unfilmableNote,
} from './notes';
import { FIX_SCHEMA } from '../editor/fixPlugin';

const KINDS: PromptKind[] = ['fix', 'continue', 'notes', 'ask', 'wholeBook'];

describe('a novel’s instructions are unchanged (F30)', () => {
  it('every word sent before the cache breakpoint is byte for byte what step 3 and 4 sent', () => {
    const novel = JSON.stringify([P.CONTEXT_TEXT, P.FIX_TEXT, P.CONTINUE_TEXT, P.NOTES_TEXT, P.ASK_TEXT, P.WHOLE_BOOK_TEXT, NOTES_SCHEMA, FIX_SCHEMA]);
    expect(createHash('sha256').update(novel).digest('hex')).toBe('4127f2da1d86b8bd2241c97cea57a96809aa34f693a39fbcd761ac6b5bb12965');
  });

  it('a novel’s instructions for each request are the step 3 blocks themselves', () => {
    expect(instructionsFor('novel', 'fix')).toBe(P.FIX_TEXT.instructions);
    expect(instructionsFor('novel', 'continue')).toBe(P.CONTINUE_TEXT.instructions);
    expect(instructionsFor('novel', 'notes')).toBe(P.NOTES_TEXT.instructions);
    expect(instructionsFor('novel', 'ask')).toBe(P.ASK_TEXT.instructions);
    expect(instructionsFor('novel', 'wholeBook')).toBe(P.WHOLE_BOOK_TEXT.instructions);
  });
});

describe('a screenplay’s instructions', () => {
  it.each(KINDS)('%s: says it is a screenplay in Fountain and names its conventions, after the novel block', (kind) => {
    const text = instructionsFor('screenplay', kind);
    expect(text.startsWith(instructionsFor('novel', kind) + '\n')).toBe(true);
    expect(text).toContain('screenplay, written in Fountain');
    expect(text).toContain('present tense');
    expect(text).toContain('only what can be seen or heard');
    expect(text).toContain('Scene headings (INT. or EXT.), character names and transitions are in capitals');
    expect(text.endsWith(SCREENPLAY_TEXT[kind])).toBe(true);
  });

  it('are the same bytes on every call (the cache)', () => {
    for (const kind of KINDS) expect(instructionsFor('screenplay', kind)).toBe(instructionsFor('screenplay', kind));
    expect(new Set(KINDS.map((k) => instructionsFor('screenplay', k))).size).toBe(5);
  });

  it('continue asks for at most one element, in Fountain', () => {
    expect(instructionsFor('screenplay', 'continue')).toContain('at most one element');
  });
});

describe('notes in a screenplay (F31)', () => {
  it('add the unfilmable kind, labelled Unfilmable, to the screenplay schema only', () => {
    expect(NOTE_KINDS).toEqual(['continuity', 'pacing', 'repetition']);
    expect(SCREENPLAY_NOTE_KINDS).toEqual(['continuity', 'pacing', 'repetition', 'unfilmable']);
    expect(NOTE_KIND_LABEL.unfilmable).toBe('Unfilmable');
    const kindEnum = (s: typeof NOTES_SCHEMA | typeof SCREENPLAY_NOTES_SCHEMA) => s.properties.notes.items.properties.kind.enum;
    expect(kindEnum(NOTES_SCHEMA)).toEqual(['continuity', 'pacing', 'repetition']);
    expect(kindEnum(SCREENPLAY_NOTES_SCHEMA)).toEqual(['continuity', 'pacing', 'repetition', 'unfilmable']);
    // otherwise the same schema
    const strip = (s: object) => JSON.stringify(s).replace(',"unfilmable"', '');
    expect(strip(SCREENPLAY_NOTES_SCHEMA)).toBe(JSON.stringify(NOTES_SCHEMA));
  });

  it('an unfilmable note reads “<quote>” tells us a thought. Show it with an action?, whatever Claude wrote', () => {
    expect(unfilmableNote('She hates him')).toBe('“She hates him” tells us a thought. Show it with an action?');
    const answer = { notes: [{ quote: 'Mara feels lost.', kind: 'unfilmable', note: 'Something else.' }], facts: [] };
    expect(readNotesAnswer(answer, SCREENPLAY_NOTE_KINDS)?.notes).toEqual([
      { quote: 'Mara feels lost.', kind: 'unfilmable', note: '“Mara feels lost.” tells us a thought. Show it with an action?' },
    ]);
  });

  it('a novel never takes an unfilmable note', () => {
    const answer = { notes: [{ quote: 'Mara feels lost.', kind: 'unfilmable', note: 'x' }], facts: [] };
    expect(readNotesAnswer(answer)?.notes).toEqual([]);
  });
});
