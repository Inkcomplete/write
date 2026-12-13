// The world note (Rule the World, Task 9): its schema only when the world's rules go, and a world
// note kept only when it names a rule that was sent.
import { describe, expect, it } from 'vitest';
import { NOTES_SCHEMA, NOTE_KINDS, NOTE_KIND_LABEL, SCREENPLAY_NOTES_SCHEMA, SCREENPLAY_NOTE_KINDS, notesSchema, readNotesAnswer, type NoteKind } from './notes';
import type { WorldRuleRef } from './worldRules';

const RULES: WorldRuleRef[] = [
  { number: 1, cardId: 'c00000000001', title: 'Devourers' },
  { number: 2, cardId: 'c00000000002', title: 'Souls' },
];
const WORLD_KINDS: NoteKind[] = [...NOTE_KINDS, 'world'];

type Schema = { properties: { notes: { items: { required: string[]; properties: Record<string, { type: string; enum?: string[] }> } } } };
const itemOf = (s: object) => (s as Schema).properties.notes.items;

describe('notesSchema', () => {
  it('without the world, the very schemas of today', () => {
    expect(notesSchema({ script: false, world: false })).toBe(NOTES_SCHEMA);
    expect(notesSchema({ script: true, world: false })).toBe(SCREENPLAY_NOTES_SCHEMA);
  });

  it('with the world, the kind ends with world and rule is an optional integer', () => {
    const novel = itemOf(notesSchema({ script: false, world: true }));
    expect(novel.properties.kind!.enum).toEqual(['continuity', 'pacing', 'repetition', 'world']);
    expect(novel.properties.rule).toEqual({ type: 'integer' });
    expect(novel.required).toEqual(['quote', 'kind', 'note']);
    const script = itemOf(notesSchema({ script: true, world: true }));
    expect(script.properties.kind!.enum).toEqual(['continuity', 'pacing', 'repetition', 'unfilmable', 'world']);
    expect(script.properties.rule).toEqual({ type: 'integer' });
    // The same object every time, and today's are not changed.
    expect(notesSchema({ script: false, world: true })).toBe(notesSchema({ script: false, world: true }));
    expect(itemOf(NOTES_SCHEMA).properties).not.toHaveProperty('rule');
    expect(itemOf(SCREENPLAY_NOTES_SCHEMA).properties.kind!.enum).toEqual(['continuity', 'pacing', 'repetition', 'unfilmable']);
  });

  it('the label', () => {
    expect(NOTE_KIND_LABEL.world).toBe('World');
  });
});

describe('readNotesAnswer and world notes', () => {
  const world = (quote: string, rule?: unknown) => ({ quote, kind: 'world', note: 'The machine casts a spell.', ...(rule !== undefined ? { rule } : {}) });

  it('keeps a world note naming a rule that was sent, with its card', () => {
    const read = readNotesAnswer({ notes: [world('the machine sang', 2)], facts: [] }, WORLD_KINDS, RULES)!;
    expect(read.notes).toEqual([
      { quote: 'the machine sang', kind: 'world', note: 'The machine casts a spell.', rule: { cardId: 'c00000000002', title: 'Souls' } },
    ]);
  });

  it('drops one naming no rule sent, one with no rule, and every one when no rules were sent', () => {
    const answer = { notes: [world('a', 9), world('b'), world('c', '1'), world('d', 1.5)], facts: [] };
    expect(readNotesAnswer(answer, WORLD_KINDS, RULES)!.notes).toEqual([]);
    expect(readNotesAnswer({ notes: [world('e', 1)], facts: [] }, WORLD_KINDS)!.notes).toEqual([]);
    expect(readNotesAnswer({ notes: [world('e', 1)], facts: [] }, NOTE_KINDS, RULES)!.notes).toEqual([]);
    expect(readNotesAnswer({ notes: [world('e', 1)], facts: [] }, SCREENPLAY_NOTE_KINDS, RULES)!.notes).toEqual([]);
  });

  it('another kind of note never carries a rule', () => {
    const read = readNotesAnswer({ notes: [{ quote: 'q', kind: 'pacing', note: 'Slow.', rule: 1 }], facts: [] }, WORLD_KINDS, RULES)!;
    expect(read.notes).toEqual([{ quote: 'q', kind: 'pacing', note: 'Slow.' }]);
  });

  it('the ten-note limit counts world notes too', () => {
    const notes = [
      ...Array.from({ length: 6 }, (_, i) => world(`world ${i}`, 1)),
      ...Array.from({ length: 6 }, (_, i) => ({ quote: `pace ${i}`, kind: 'pacing', note: 'Slow.' })),
    ];
    const read = readNotesAnswer({ notes, facts: [] }, WORLD_KINDS, RULES)!;
    expect(read.notes).toHaveLength(10);
    expect(read.notes.filter((n) => n.kind === 'world')).toHaveLength(6);
  });
});
