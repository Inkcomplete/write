import { describe, expect, it } from 'vitest';
import { askFailureText, askParts, bookConfirmText, bookRecountText, groupFindings, type Turn } from './ask';

const turn = (id: number, state: Turn['state']): Turn => ({ id, question: `Q${id}`, answer: `A${id}`, state, words: 1, sceneTitle: `S${id}` });

describe('askParts', () => {
  it('sends only finished turns as history, then the scene and the question; the stable part is untouched', () => {
    const context = { stable: ['S'], scene: 'SCENE' };
    const parts = askParts(context, [turn(1, 'done'), turn(2, 'stopped'), turn(3, 'failed'), turn(4, 'done')], 'Why?');
    expect(parts.history).toEqual([
      { role: 'user', text: 'Asked while the writer was on the scene “S1”:\nQ1' },
      { role: 'assistant', text: 'A1' },
      { role: 'user', text: 'Asked while the writer was on the scene “S4”:\nQ4' },
      { role: 'assistant', text: 'A4' },
    ]);
    expect(parts.volatile).toBe('SCENE\n\n# The writer’s question\nWhy?');
    // S; twice the 9-word label, the question and its answer; SCENE; The writer’s question; Why?
    expect(parts.words).toBe(1 + 2 * (9 + 1 + 1) + 1 + 3 + 1);
    expect(context.stable).toEqual(['S']);
  });
});

describe('groupFindings', () => {
  const scenes = [
    { position: 1, id: 'a', title: 'One' },
    { position: 3, id: 'c', title: 'Three' },
  ];
  it('groups by scene in manuscript order, unknown numbers and 0 under the book as a whole, blank notes dropped', () => {
    const groups = groupFindings(
      {
        findings: [
          { scene: 3, note: ' Late. ' },
          { scene: 0, note: 'Whole.' },
          { scene: 1, note: 'Early.' },
          { scene: 2, note: 'No such scene.' },
          { scene: 1, note: '  ' },
          { scene: 1 },
          'junk',
        ],
      },
      scenes,
    );
    expect(groups).toEqual([
      { sceneId: 'a', heading: 'Scene 1: One', notes: ['Early.'] },
      { sceneId: 'c', heading: 'Scene 3: Three', notes: ['Late.'] },
      { sceneId: null, heading: 'The book as a whole', notes: ['Whole.', 'No such scene.'] },
    ]);
  });

  it('rejects an answer of the wrong shape', () => {
    expect(groupFindings({ notes: [] }, scenes)).toBeNull();
    expect(groupFindings(null, scenes)).toBeNull();
  });
});

describe('askFailureText', () => {
  it('speaks of clearing the conversation only when there is one', () => {
    expect(askFailureText('too-long', false)).toBe('This scene is too long to ask about in one go.');
    expect(askFailureText('too-long', true)).toBe(
      'This question, with the scene and the conversation so far, is too long for Claude. Clear the conversation and ask again.',
    );
  });
});

describe('the cost sentence', () => {
  const confirm = (send: number, withAnswer: number) =>
    bookConfirmText({ words: 900, tokens: 1_500, model: 'claude-haiku-5-5', cost: { send, withAnswer } });

  it('never says "less than $0.01" twice: a tiny book on a cheap model is less than $0.01 even with the answer', () => {
    expect(confirm(0.0002, 0.004)).toMatch(/ It costs less than \$0\.01, even with the answer\.$/);
    expect(bookRecountText({ tokens: 1_500, cost: { send: 0.0002, withAnswer: 0.004 } })).toMatch(
      / It costs less than \$0\.01, even with the answer\.$/,
    );
  });

  it('otherwise gives both figures', () => {
    expect(confirm(0.004, 0.32)).toMatch(/ It costs less than \$0\.01 to send, up to \$0\.32 with the answer\.$/);
    expect(confirm(0.56, 0.88)).toMatch(/ It costs about \$0\.56 to send, up to \$0\.88 with the answer\.$/);
  });
});
