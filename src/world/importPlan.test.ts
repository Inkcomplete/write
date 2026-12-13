// Rule the World, Task 8: a document's blocks into boards and cards (Review Focus 5: documents not
// shaped like the owner's).
import { describe, expect, it } from 'vitest';
import { planWorldImport } from './importPlan';
import type { RichBlock } from '../io/importRich';

const h = (level: 1 | 2 | 3 | 4 | 5 | 6, text: string): RichBlock => ({ kind: 'h', level, text });
const p = (text: string): RichBlock => ({ kind: 'p', text });
const list = (...md: string[]): RichBlock => ({ kind: 'list', items: md.map((m) => ({ level: 0 as const, ordered: false, md: m })) });
const names = (plan: ReturnType<typeof planWorldImport>) => plan.boards.map((b) => [b.name, b.cards.map((c) => c.title)]);

describe('planWorldImport', () => {
  it('H1 once, H2 three times, H3 eight times: a board per H2, a card per H3, the H1 making nothing', () => {
    const blocks = [
      h(1, 'The Salt Road bible'),
      h(2, 'Magic'),
      h(3, 'Devourers'),
      p('They eat salt.'),
      p('And memory.'),
      h(3, 'Salt wells'),
      h(3, 'Songs'),
      h(2, 'Places'),
      h(3, 'Harbour'),
      h(3, 'Flats'),
      h(3, 'Road'),
      h(2, 'People'),
      h(3, 'Mara'),
      h(3, 'Oren'),
    ];
    const plan = planWorldImport(blocks, 'bible.md');
    expect(plan.shape).toBe('boards');
    expect(names(plan)).toEqual([
      ['Magic', ['Devourers', 'Salt wells', 'Songs']],
      ['Places', ['Harbour', 'Flats', 'Road']],
      ['People', ['Mara', 'Oren']],
    ]);
    expect(plan.boards[0]!.cards[0]!.body).toBe('They eat salt.\n\nAnd memory.');
  });

  it('text between a board’s heading and its first card is a first card named as the board', () => {
    const plan = planWorldImport([h(2, 'Magic'), p('How it works.'), h(3, 'Devourers'), p('Hungry.'), h(2, 'Places'), h(3, 'Harbour')], 'bible.md');
    expect(names(plan)).toEqual([
      ['Magic', ['Magic', 'Devourers']],
      ['Places', ['Harbour']],
    ]);
    expect(plan.boards[0]!.cards[0]!.body).toBe('How it works.');
  });

  it('text before the first board heading is a first card on the first board, titled with the heading above it or else the file', () => {
    const titled = planWorldImport([h(1, 'Bible'), p('Read me first.'), h(2, 'Magic'), h(3, 'Devourers'), h(2, 'Places'), h(3, 'Harbour')], 'bible.md');
    expect(names(titled)[0]).toEqual(['Magic', ['Bible', 'Devourers']]);
    expect(titled.boards[0]!.cards[0]!.body).toBe('Read me first.');
    const untitled = planWorldImport([p('Read me first.'), h(2, 'Magic'), h(3, 'Devourers'), h(2, 'Places')], 'my bible.docx');
    expect(names(untitled)[0]).toEqual(['Magic', ['my bible', 'Devourers']]);
  });

  it('H1 three times and H2 six times: boards by H1', () => {
    const blocks = [h(1, 'A'), h(2, 'a1'), h(2, 'a2'), h(1, 'B'), h(2, 'b1'), h(2, 'b2'), h(1, 'C'), h(2, 'c1'), h(2, 'c2')];
    expect(names(planWorldImport(blocks, 'x.md'))).toEqual([
      ['A', ['a1', 'a2']],
      ['B', ['b1', 'b2']],
      ['C', ['c1', 'c2']],
    ]);
  });

  it('a level skipped (H1 twice, H3 four times): cards by H3', () => {
    const blocks = [h(1, 'A'), h(3, 'a1'), h(3, 'a2'), h(1, 'B'), h(3, 'b1'), h(3, 'b2')];
    const plan = planWorldImport(blocks, 'x.md');
    expect(plan.shape).toBe('boards');
    expect(names(plan)).toEqual([
      ['A', ['a1', 'a2']],
      ['B', ['b1', 'b2']],
    ]);
  });

  it('H2 five times under one H1: one-level, one board named after the H1', () => {
    const blocks = [h(1, 'Bible'), ...['a', 'b', 'c', 'd', 'e'].flatMap((t) => [h(2, t), p(`${t} text`)])];
    const plan = planWorldImport(blocks, 'bible.docx');
    expect(plan.shape).toBe('one-level');
    expect(names(plan)).toEqual([['Bible', ['a', 'b', 'c', 'd', 'e']]]);
    expect(plan.boards[0]!.cards[4]!.body).toBe('e text');
  });

  it('H2 five times with no H1: one board named after the file', () => {
    const plan = planWorldImport(['a', 'b', 'c', 'd', 'e'].map((t) => h(2, t)), 'bible.docx');
    expect(plan.shape).toBe('one-level');
    expect(names(plan)).toEqual([['bible', ['a', 'b', 'c', 'd', 'e']]]);
  });

  it('one H1 and one H2: no-headings, one board and one card named after the H1 holding all the text', () => {
    const plan = planWorldImport([h(1, 'Bible'), p('One.'), h(2, 'Magic'), p('Two.')], 'bible.md');
    expect(plan.shape).toBe('no-headings');
    expect(names(plan)).toEqual([['Bible', ['Bible']]]);
    expect(plan.boards[0]!.cards[0]!.body).toBe('One.\n\n**Magic**\n\nTwo.');
  });

  it('no headings: one board and one card named after the file', () => {
    const plan = planWorldImport([p('One.'), p('Two.')], 'notes.txt');
    expect(plan.shape).toBe('no-headings');
    expect(plan.boards).toEqual([{ name: 'notes', cards: [{ title: 'notes', body: 'One.\n\nTwo.' }] }]);
  });

  it('a heading with nothing under it is a card with an empty text', () => {
    const plan = planWorldImport([h(2, 'Magic'), h(3, 'Empty'), h(3, 'Full'), p('Text.'), h(2, 'Places')], 'x.md');
    expect(plan.boards[0]!.cards).toEqual([
      { title: 'Empty', body: '' },
      { title: 'Full', body: 'Text.' },
    ]);
    expect(plan.boards[1]).toEqual({ name: 'Places', cards: [] });
  });

  it('two cards with the same title are both kept', () => {
    const plan = planWorldImport([h(2, 'Magic'), h(3, 'Salt'), p('One.'), h(3, 'Salt'), p('Two.'), h(2, 'Places')], 'x.md');
    expect(plan.boards[0]!.cards).toEqual([
      { title: 'Salt', body: 'One.' },
      { title: 'Salt', body: 'Two.' },
    ]);
  });

  it('a title that is only Markdown marks is Untitled; titles are plain text of at most 200 characters', () => {
    const long = 'x'.repeat(250);
    const plan = planWorldImport([h(2, '***'), h(3, '**Bold** \\*star'), h(3, long), h(2, 'Places')], 'x.md');
    expect(plan.boards[0]!.name).toBe('Untitled');
    expect(plan.boards[0]!.cards.map((c) => c.title)).toEqual(['Bold *star', 'x'.repeat(200)]);
  });

  it('an H4 under a card is a bold paragraph in its text', () => {
    const plan = planWorldImport([h(2, 'Magic'), h(3, 'Devourers'), p('Hungry.'), h(4, 'Weak*nesses*'), p('- Water'), h(2, 'Places')], 'x.md');
    expect(plan.boards[0]!.cards[0]!.body).toBe('Hungry.\n\n**Weaknesses**\n\n- Water');
  });

  it('a list is kept as a real list in the card’s text, with the end marker when the paragraph after it would read as its item (D9)', () => {
    const plan = planWorldImport(
      [h(2, 'Magic'), h(3, 'Devourers'), p('Hungry.'), list('Water', '~~Song~~'), p('After.'), h(3, 'Wells'), list('Deep'), p('- Not an item'), h(2, 'Places')],
      'x.md',
    );
    expect(plan.boards[0]!.cards[0]!.body).toBe('Hungry.\n\n<!-- list -->\n\n- Water\n\n- ~~Song~~\n\nAfter.');
    expect(plan.boards[0]!.cards[1]!.body).toBe('<!-- list -->\n\n- Deep\n\n<!-- end list -->\n\n- Not an item');
  });

  it('a list in a document with no repeated heading level is kept as a list too', () => {
    expect(planWorldImport([p('One.'), list('a', 'b')], 'notes.md').boards[0]!.cards[0]!.body).toBe('One.\n\n<!-- list -->\n\n- a\n\n- b');
  });

  it('300 headings make 300 cards', () => {
    const blocks = Array.from({ length: 300 }, (_, i) => h(1, `Card ${i + 1}`));
    const plan = planWorldImport(blocks, 'many.md');
    expect(plan.boards).toHaveLength(1);
    expect(plan.boards[0]!.cards).toHaveLength(300);
    expect(plan.boards[0]!.cards[299]!.title).toBe('Card 300');
  });

  it('no blocks make nothing', () => {
    expect(planWorldImport([], 'empty.md').boards).toEqual([]);
  });

  it('the file’s name is used without its extension', () => {
    expect(planWorldImport([p('x')], 'The bible.v2.docx').boards[0]!.name).toBe('The bible.v2');
    expect(planWorldImport([p('x')], 'README').boards[0]!.name).toBe('README');
  });

  it('a heading above the board level that names nothing is kept: a bold paragraph at the start of the next card', () => {
    // H1 and H2 once, H3 twice: one board by the H1 (its name), a card per H3; Magic is kept in Devourers.
    const plan = planWorldImport([h(1, 'Salt Road bible'), h(2, 'Magic'), h(3, 'Devourers'), p('They eat salt.'), h(3, 'Salt'), p('White.')], 'bible.md');
    expect(names(plan)).toEqual([['Salt Road bible', ['Devourers', 'Salt']]]);
    expect(plan.boards[0]!.cards[0]!.body).toBe('**Magic**\n\nThey eat salt.');
    expect(plan.boards[0]!.cards[1]!.body).toBe('White.');
  });

  it('a single heading above the boards after them is kept at the end of the last card', () => {
    const plan = planWorldImport([h(2, 'Magic'), h(3, 'Devourers'), p('Hungry.'), h(2, 'Places'), h(3, 'Harbour'), p('Wet.'), h(1, 'Appendix'), p('Notes at the end.')], 'bible.md');
    expect(names(plan)).toEqual([
      ['Magic', ['Devourers']],
      ['Places', ['Harbour']],
    ]);
    expect(plan.boards[1]!.cards[0]!.body).toBe('Wet.\n\n**Appendix**\n\nNotes at the end.');
    const bare = planWorldImport([h(2, 'Magic'), h(3, 'Devourers'), h(2, 'Places'), h(3, 'Harbour'), p('Wet.'), h(1, 'Appendix')], 'bible.md');
    expect(bare.boards[1]!.cards[0]!.body).toBe('Wet.\n\n**Appendix**');
  });

  it('a heading above the boards between them goes to the start of the next card, on the next board', () => {
    const plan = planWorldImport([h(1, 'Bible'), h(3, 'Magic'), h(4, 'Devourers'), h(2, 'Part two'), h(3, 'Places'), h(4, 'Harbour'), p('Wet.')], 'bible.md');
    expect(names(plan)).toEqual([
      ['Magic', ['Devourers']],
      ['Places', ['Harbour']],
    ]);
    expect(plan.boards[1]!.cards[0]!.body).toBe('**Part two**\n\nWet.');
  });

  it('a heading cut to 200 characters keeps every word: in full, bold, at the start of its card’s text', () => {
    const long = Array.from({ length: 50 }, (_, i) => `word${i}`).join(' ');
    expect(long.length).toBeGreaterThan(300);
    const plan = planWorldImport([h(2, 'Magic'), h(3, long), p('Hungry.'), h(3, 'Salt'), h(2, 'Places'), h(3, 'Harbour')], 'x.md');
    const card = plan.boards[0]!.cards[0]!;
    expect(Array.from(card.title).length).toBeLessThanOrEqual(200);
    expect(long.startsWith(card.title)).toBe(true);
    expect(card.body).toBe(`**${long}**\n\nHungry.`);
    for (const w of long.split(' ')) expect(card.body).toContain(w);
    // A heading short enough is not repeated.
    expect(plan.boards[0]!.cards[1]!.body).toBe('');
  });

  it('a board name cut to 200 characters keeps every word at the start of the board’s first card', () => {
    const long = Array.from({ length: 50 }, (_, i) => `place${i}`).join(' ');
    const plan = planWorldImport([h(2, 'Magic'), h(3, 'Devourers'), h(2, long), h(3, 'Harbour'), p('Wet.'), h(3, 'Flats')], 'x.md');
    expect(Array.from(plan.boards[1]!.name).length).toBeLessThanOrEqual(200);
    expect(long.startsWith(plan.boards[1]!.name)).toBe(true);
    expect(plan.boards[1]!.cards[0]!.body).toBe(`**${long}**\n\nWet.`);
    for (const w of long.split(' ')) expect(plan.boards[1]!.cards[0]!.body).toContain(w);
    // One level of headings: the one board is named after the heading above them.
    const one = planWorldImport([h(1, long), h(2, 'a'), p('A.'), h(2, 'b')], 'x.md');
    expect(one.boards[0]!.cards[0]!.body).toBe(`**${long}**\n\nA.`);
    // No repeated level: the one card holds it.
    const single = planWorldImport([h(1, long), p('All of it.')], 'x.md');
    expect(single.boards[0]!.cards[0]!.body).toBe(`**${long}**\n\nAll of it.`);
    // A board heading with no card under it still keeps its words, in a card named as the board.
    const bare = planWorldImport([h(2, 'Magic'), h(3, 'Devourers'), h(2, long)], 'x.md');
    expect(bare.boards[1]!.cards).toEqual([{ title: bare.boards[1]!.name, body: `**${long}**` }]);
  });

  it('a first heading that is not the document’s title is kept: a bold paragraph in the next card', () => {
    const plan = planWorldImport([h(2, 'Preface'), h(1, 'Part'), h(3, 'a'), h(3, 'b')], 'x.md');
    expect(names(plan)).toEqual([['Part', ['a', 'b']]]);
    expect(plan.boards[0]!.cards[0]!.body).toBe('**Preface**');
    expect(plan.boards[0]!.cards[1]!.body).toBe('');
  });

  it('titles lose their struck-through and underscore emphasis markers; an underscore inside a word stays', () => {
    const plan = planWorldImport([h(1, 'Magic ~~old~~'), h(2, '_Devourers_ and __salt__'), p('x'), h(2, 'snake\\_case and a_b'), p('y')], 'bible.md');
    expect(names(plan)).toEqual([['Magic old', ['Devourers and salt', 'snake_case and a_b']]]);
  });
});

