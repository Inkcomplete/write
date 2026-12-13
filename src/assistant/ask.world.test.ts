// The whole-book check and the world's rules (Rule the World, Task 9): the schema takes a rule only
// when the rules go, and a finding naming a rule that was sent carries its card.
import { describe, expect, it } from 'vitest';
import { WHOLE_BOOK_SCHEMA, bookConfirmText, groupFindings, wholeBookSchema } from './ask';
import type { WorldRuleRef } from './worldRules';

const scenes = [
  { position: 1, id: 'a', title: 'One' },
  { position: 2, id: 'b', title: 'Two' },
];
const RULES: WorldRuleRef[] = [{ number: 1, cardId: 'c00000000001', title: 'Devourers' }];

describe('wholeBookSchema', () => {
  it('without the world, today’s schema itself; with it, an optional integer rule', () => {
    expect(wholeBookSchema(false)).toBe(WHOLE_BOOK_SCHEMA);
    const item = (wholeBookSchema(true) as typeof WHOLE_BOOK_SCHEMA & { properties: { findings: { items: { properties: Record<string, unknown> } } } })
      .properties.findings.items;
    expect(item.properties).toEqual({ scene: { type: 'integer' }, note: { type: 'string' }, rule: { type: 'integer' } });
    expect(item.required).toEqual(['scene', 'note']);
    expect(WHOLE_BOOK_SCHEMA.properties.findings.items.properties).not.toHaveProperty('rule');
  });
});

describe('groupFindings with rules', () => {
  it('attaches the rule to a finding that names one and leaves the others as { text }', () => {
    const groups = groupFindings(
      {
        findings: [
          { scene: 1, note: 'A machine casts a spell.', rule: 1 },
          { scene: 1, note: 'Slow.' },
          { scene: 2, note: 'Names a rule not sent.', rule: 7 },
          { scene: 0, note: 'Whole.', rule: 1 },
        ],
      },
      scenes,
      RULES,
    );
    expect(groups).toEqual([
      { sceneId: 'a', heading: 'Scene 1: One', notes: [{ text: 'A machine casts a spell.', rule: { cardId: 'c00000000001', title: 'Devourers' } }, { text: 'Slow.' }] },
      { sceneId: 'b', heading: 'Scene 2: Two', notes: [{ text: 'Names a rule not sent.' }] },
      { sceneId: null, heading: 'The book as a whole', notes: [{ text: 'Whole.', rule: { cardId: 'c00000000001', title: 'Devourers' } }] },
    ]);
  });

  it('without rules sent, a rule in the answer is ignored', () => {
    expect(groupFindings({ findings: [{ scene: 1, note: 'X.', rule: 1 }] }, scenes)).toEqual([
      { sceneId: 'a', heading: 'Scene 1: One', notes: [{ text: 'X.' }] },
    ]);
  });
});

describe('the confirm sentence', () => {
  const base = { words: 900, tokens: 1_500, model: 'm', cost: null };
  it('says the world’s rules go, after the story bible', () => {
    expect(bookConfirmText({ ...base, bible: true, world: true })).toBe(
      'This sends the whole book to Claude (m), with your story bible, with your world’s rules: about 900 words, about 1,500 tokens (estimated).',
    );
    expect(bookConfirmText({ ...base, world: true })).toBe(
      'This sends the whole book to Claude (m), with your world’s rules: about 900 words, about 1,500 tokens (estimated).',
    );
    expect(bookConfirmText({ ...base, bible: true })).toBe(
      'This sends the whole book to Claude (m), with your story bible: about 900 words, about 1,500 tokens (estimated).',
    );
  });
});
