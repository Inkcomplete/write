import { describe, expect, it } from 'vitest';
import { askFailureText, askParts, bookConfirmText, bookRecountText, groupFindings, notesFittedText, wordsSentText, type Turn } from './ask';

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

  it('without notes (or with none) the parts are byte-identical to a question without the fourth argument', () => {
    const context = { stable: ['S'], scene: 'SCENE' };
    const turns = [turn(1, 'done')];
    const before = askParts(context, turns, 'Why?');
    expect(askParts(context, turns, 'Why?', undefined)).toEqual(before);
    expect(askParts(context, turns, 'Why?', '')).toEqual(before);
  });

  it('notes go after the scene and before the question; history and the stable part are untouched', () => {
    const context = { stable: ['S'], scene: 'SCENE' };
    const turns = [turn(1, 'done')];
    const plain = askParts(context, turns, 'Why?');
    const parts = askParts(context, turns, 'Why?', '# Notes the writer left on this scene\n- On the whole scene: Hm.');
    expect(parts.volatile).toBe('SCENE\n\n# Notes the writer left on this scene\n- On the whole scene: Hm.\n\n# The writer’s question\nWhy?');
    expect(parts.history).toEqual(plain.history);
    expect(context.stable).toEqual(['S']);
    expect(parts.words).toBeGreaterThan(plain.words);
  });

  it('earlier turns that carried notes are resent as their question and answer only', () => {
    const earlier: Turn = { ...turn(1, 'done'), notes: { sent: 2, total: 2 } };
    expect(askParts({ stable: [], scene: 'X' }, [earlier], 'Q').history).toEqual(askParts({ stable: [], scene: 'X' }, [turn(1, 'done')], 'Q').history);
  });
});

describe('the turn’s words', () => {
  it('says how many notes went, and when some did not fit', () => {
    expect(wordsSentText(1203)).toBe('About 1,203 words sent with this question.');
    expect(wordsSentText(1203, 0)).toBe('About 1,203 words sent with this question.');
    expect(wordsSentText(80, 1)).toBe('About 80 words sent with this question, with 1 note.');
    expect(wordsSentText(80, 3)).toBe('About 80 words sent with this question, with 3 notes.');
    expect(notesFittedText(2, 5)).toBe('2 of 5 notes fitted; the rest were not sent.');
    expect(notesFittedText(0, 1)).toBe('0 of 1 note fitted; the rest were not sent.');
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
      { sceneId: 'a', heading: 'Scene 1: One', notes: [{ text: 'Early.' }] },
      { sceneId: 'c', heading: 'Scene 3: Three', notes: [{ text: 'Late.' }] },
      { sceneId: null, heading: 'The book as a whole', notes: [{ text: 'Whole.' }, { text: 'No such scene.' }] },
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

describe('askParts and a picture (step 7 Task 8, F22)', () => {
  it('the words shown do not count a picture marker; the marker itself is sent', () => {
    const plain = askParts({ stable: [], scene: 'Mara waded in.\n\nJoss watched.' }, [], 'Why?');
    const withPicture = askParts({ stable: [], scene: 'Mara waded in.\n\n[picture: A heron on the weir]\n\nJoss watched.' }, [], 'Why?');
    expect(withPicture.words).toBe(plain.words);
    expect(withPicture.volatile).toContain('[picture: A heron on the weir]');
  });
});
