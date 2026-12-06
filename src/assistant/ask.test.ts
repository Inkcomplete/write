import { describe, expect, it } from 'vitest';
import { askParts, groupFindings, type Turn } from './ask';

const turn = (id: number, state: Turn['state']): Turn => ({ id, question: `Q${id}`, answer: `A${id}`, state, words: 1 });

describe('askParts', () => {
  it('sends only finished turns as history, then the scene and the question; the stable part is untouched', () => {
    const context = { stable: ['S'], scene: 'SCENE' };
    const parts = askParts(context, [turn(1, 'done'), turn(2, 'stopped'), turn(3, 'failed'), turn(4, 'done')], 'Why?');
    expect(parts.history).toEqual([
      { role: 'user', text: 'Q1' },
      { role: 'assistant', text: 'A1' },
      { role: 'user', text: 'Q4' },
      { role: 'assistant', text: 'A4' },
    ]);
    expect(parts.volatile).toBe('SCENE\n\n# The writer’s question\nWhy?');
    expect(parts.words).toBe(1 + 4 + 1 + 3 + 1); // S; Q1 A1 Q4 A4; SCENE; The writer’s question; Why?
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
