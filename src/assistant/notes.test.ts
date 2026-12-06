import { describe, expect, it } from 'vitest';
import { findOnce, mergeFacts, notesAnnouncement, readNotesAnswer, NOTES_SCHEMA } from './notes';
import { NOTES_LIMITS } from './defaults';

const note = (quote: string, extra: object = {}) => ({ quote, kind: 'continuity', note: 'Her eyes were grey in scene 2.', ...extra });

describe('reading a notes answer', () => {
  it('keeps well-formed notes and facts, and refuses an answer of the wrong shape', () => {
    expect(readNotesAnswer({ notes: [note('green eyes')], facts: ['Mara: green eyes'] })).toEqual({
      notes: [{ quote: 'green eyes', kind: 'continuity', note: 'Her eyes were grey in scene 2.' }],
      facts: ['Mara: green eyes'],
    });
    expect(readNotesAnswer({ notes: 'none', facts: [] })).toBeNull();
    expect(readNotesAnswer(null)).toBeNull();
    expect(readNotesAnswer({ notes: [{ quote: 'x', kind: 'style', note: 'n' }], facts: [] })!.notes).toEqual([]);
  });

  it('keeps a suggestion only when its "find" is exactly once in the quote and it changes something on one line', () => {
    const read = (suggestion: unknown) => readNotesAnswer({ notes: [note('the grey, grey sea', { suggestion })], facts: [] })!.notes[0]!;
    expect(read({ find: 'the grey', replace: 'the green' }).suggestion).toEqual({ find: 'the grey', replace: 'the green' });
    expect(read({ find: 'grey', replace: 'green' }).suggestion).toBeUndefined(); // twice in the quote
    expect(read({ find: 'blue', replace: 'green' }).suggestion).toBeUndefined(); // not in the quote
    expect(read({ find: 'sea', replace: 'sea' }).suggestion).toBeUndefined();
    expect(read({ find: 'sea', replace: 'sea\nshore' }).suggestion).toBeUndefined();
    expect(read({ find: '', replace: 'x' }).suggestion).toBeUndefined();
    expect(read(null).suggestion).toBeUndefined();
  });

  it('drops blank notes and repeats, and keeps at most ten', () => {
    const many = Array.from({ length: 14 }, (_, i) => note(`passage ${i}`));
    expect(readNotesAnswer({ notes: [note(' '), note('a'), note('a'), ...many], facts: [] })!.notes).toHaveLength(NOTES_LIMITS.maxNotes);
    expect(readNotesAnswer({ notes: [note('a', { note: '  ' })], facts: [] })!.notes).toEqual([]);
  });

  it('the schema follows the structured-output rules: closed objects, everything required but the suggestion', () => {
    const item = NOTES_SCHEMA.properties.notes.items;
    expect(NOTES_SCHEMA.additionalProperties).toBe(false);
    expect(NOTES_SCHEMA.required).toEqual(['notes', 'facts']);
    expect(item.additionalProperties).toBe(false);
    expect(item.required).toEqual(['quote', 'kind', 'note']);
    expect(item.properties.kind.enum).toEqual(['continuity', 'pacing', 'repetition']);
    expect(item.properties.suggestion.additionalProperties).toBe(false);
  });
});

describe('finding a quote in the scene', () => {
  it('finds it only when it occurs exactly once, inside one paragraph', () => {
    const paras = ['The tide rose over the quay.', 'Mara watched the tide.'];
    expect(findOnce(paras, 'over the quay')).toEqual({ index: 0, offset: 14 });
    expect(findOnce(paras, 'the tide')).toEqual({ index: 1, offset: 13 }); // "The tide" differs in case
    expect(findOnce(paras, 'tide')).toBeNull(); // twice
    expect(findOnce(paras, 'quay.\nMara')).toBeNull();
    expect(findOnce(paras, 'harbour')).toBeNull();
    expect(findOnce(['aaa'], 'aa')).toBeNull(); // overlapping: twice
    expect(findOnce(paras, '')).toBeNull();
  });
});

describe('scene facts', () => {
  const meta = (facts: string[], factsEdited: string[]) => ({ facts, factsEdited });

  it('returned facts replace the machine-written facts but keep the facts the writer added or edited, in place', () => {
    const before = meta(['Old machine fact', 'Mara: green eyes', 'Ferry at dawn'], ['Mara: green eyes']);
    expect(mergeFacts(before, ['The quay floods at high tide', 'Two boats are lost'])).toEqual([
      'The quay floods at high tide',
      'Mara: green eyes',
      'Two boats are lost',
    ]);
  });

  it('never repeats a writer’s fact (ignoring case and spaces) and never touches factsEdited', () => {
    const before = meta(['Mara: green eyes'], ['Mara: green eyes']);
    expect(mergeFacts(before, ['mara:  Green eyes ', 'The ferry is late'])).toEqual(['Mara: green eyes', 'The ferry is late']);
    expect(before.factsEdited).toEqual(['Mara: green eyes']);
  });

  it('keeps at most twelve machine facts, each on one line and not too long; blank and repeated ones go', () => {
    const many = Array.from({ length: 20 }, (_, i) => `Fact ${i}`);
    const merged = mergeFacts(meta(['Mine'], ['Mine']), ['', 'Fact 0', ...many, 'x'.repeat(NOTES_LIMITS.factChars + 1)])!;
    expect(merged).toHaveLength(1 + NOTES_LIMITS.maxFacts);
    expect(merged[0]).toBe('Mine');
    expect(mergeFacts(meta([], []), ['Two\nlines'])).toEqual(['Two lines']);
  });

  it('returns null when nothing would change, so nothing is saved', () => {
    expect(mergeFacts(meta(['A', 'B'], ['B']), ['A'])).toBeNull();
    expect(mergeFacts(meta(['B'], ['B']), [])).toBeNull();
    expect(mergeFacts(meta(['A', 'B'], ['B']), [])).toEqual(['B']);
  });
});

describe('announcing notes', () => {
  it('says only how many new notes there are', () => {
    expect(notesAnnouncement(1)).toBe('Claude left 1 note on this scene.');
    expect(notesAnnouncement(3)).toBe('Claude left 3 notes on this scene.');
  });
});
