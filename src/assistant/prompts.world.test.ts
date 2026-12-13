// The world's rules in the instructions (Rule the World, Task 9). Without `world` every request's
// instructions are the same string as before the feature (Global Constraint 7: no book's cache is
// disturbed); with it, the world's sentences follow the request's own (and a screenplay's).
import { describe, expect, it } from 'vitest';
import {
  ASK_TEXT,
  CONTINUE_TEXT,
  FIX_TEXT,
  NOTES_TEXT,
  SCREENPLAY_TEXT,
  WHOLE_BOOK_TEXT,
  WORLD_TEXT,
  instructionsFor,
  type PromptKind,
} from './prompts';

const KINDS: PromptKind[] = ['fix', 'continue', 'notes', 'ask', 'wholeBook'];
const OWN: Record<PromptKind, string> = {
  fix: FIX_TEXT.instructions,
  continue: CONTINUE_TEXT.instructions,
  notes: NOTES_TEXT.instructions,
  ask: ASK_TEXT.instructions,
  wholeBook: WHOLE_BOOK_TEXT.instructions,
};
/** Today's instructions, built by hand from the text blocks. */
const today = (book: 'novel' | 'screenplay', kind: PromptKind): string =>
  book === 'novel' ? OWN[kind] : [OWN[kind], SCREENPLAY_TEXT.conventions, SCREENPLAY_TEXT[kind]].join('\n');

const ALL = 'The world’s rules, when given, are settled facts of the story’s world. Only what is listed there is a rule: a card described as an idea or an open question is not.';
const EXTRA: Record<Exclude<PromptKind, 'fix'>, string> = {
  notes:
    'Also leave a "world" note where the scene breaks one of the world’s rules. Its "rule" is the number in square brackets of the rule it breaks, its "quote" the passage that breaks it, and its "note" says in one sentence how.',
  wholeBook: 'A finding may name a rule of the world the book breaks: add "rule", the number in square brackets.',
  continue: 'Stay true to them.',
  ask: 'Stay true to them.',
};

describe('instructionsFor and the world', () => {
  for (const book of ['novel', 'screenplay'] as const) {
    for (const kind of KINDS) {
      it(`${book} ${kind}: without the world, the same string as today`, () => {
        expect(instructionsFor(book, kind)).toBe(today(book, kind));
        expect(instructionsFor(book, kind, { world: false })).toBe(today(book, kind));
        expect(instructionsFor(book, kind, {})).toBe(today(book, kind));
      });
    }
    for (const kind of KINDS.filter((k) => k !== 'fix') as Exclude<PromptKind, 'fix'>[]) {
      it(`${book} ${kind}: with the world, today’s string followed by the world’s sentences`, () => {
        const got = instructionsFor(book, kind, { world: true });
        expect(got).toBe([today(book, kind), ALL, EXTRA[kind]].join('\n'));
        // The same bytes every time (a cached prefix).
        expect(instructionsFor(book, kind, { world: true })).toBe(got);
      });
    }
    it(`${book} fix never takes the world`, () => {
      expect(instructionsFor(book, 'fix', { world: true })).toBe(today(book, 'fix'));
      expect(instructionsFor(book, 'fix', { world: true })).not.toContain('world');
    });
  }

  it('WORLD_TEXT holds the sentences exactly', () => {
    expect(WORLD_TEXT.all).toBe(ALL);
    expect(WORLD_TEXT.notes).toBe(EXTRA.notes);
    expect(WORLD_TEXT.wholeBook).toBe(EXTRA.wholeBook);
    expect(WORLD_TEXT.continue).toBe('Stay true to them.');
    expect(WORLD_TEXT.ask).toBe('Stay true to them.');
  });
});
