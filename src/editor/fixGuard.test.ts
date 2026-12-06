import { describe, expect, it } from 'vitest';
import { charOps, isFixAnswer, placeOf, planFixes, type ProposedFix } from './fixGuard';

const fix = (find: string, replace: string, kind: ProposedFix['kind'] = 'typo'): ProposedFix => ({ find, replace, kind });
const none = () => false;

/** Applies planned fixes to the paragraph text, last first, as the editor does. */
function applyAll(text: string, fixes: ReturnType<typeof planFixes>): string {
  const ops = fixes.flatMap((f) => f.ops).sort((a, b) => a.at - b.at);
  let out = text;
  for (const op of [...ops].reverse()) out = out.slice(0, op.at) + op.insert + out.slice(op.at + op.remove);
  return out;
}

describe('isFixAnswer', () => {
  it('accepts the structured answer and nothing else', () => {
    expect(isFixAnswer({ fixes: [] })).toBe(true);
    expect(isFixAnswer({ fixes: [fix('teh', 'the')] })).toBe(true);
    expect(isFixAnswer({ fixes: [{ find: 'teh', replace: 'the', kind: 'style' }] })).toBe(false);
    expect(isFixAnswer({ fixes: [{ find: 'teh', replace: 3, kind: 'typo' }] })).toBe(false);
    expect(isFixAnswer({})).toBe(false);
    expect(isFixAnswer('{"fixes":[]}')).toBe(false);
    expect(isFixAnswer(null)).toBe(false);
  });
});

describe('planFixes', () => {
  it('turns a fix into the smallest character edits, located in the paragraph by itself', () => {
    const text = 'Then teh cat sat.';
    const [f] = planFixes(text, [fix('teh', 'the')], none);
    expect(f).toMatchObject({ start: 5, end: 8, before: 'teh', after: 'the', kind: 'typo' });
    expect(applyAll(text, [f!])).toBe('Then the cat sat.');
    // Positions come from the paragraph, never from the model.
    expect(f!.ops.every((op) => op.at >= 5 && op.at <= 8)).toBe(true);
  });

  it('applies several fixes without disturbing each other', () => {
    const text = 'Teh cat adn the dog ,running.';
    const fixes = planFixes(text, [fix('Teh', 'The'), fix('adn', 'and'), fix('dog ,running', 'dog, running', 'punctuation')], none);
    expect(fixes).toHaveLength(3);
    expect(applyAll(text, fixes)).toBe('The cat and the dog, running.');
  });

  it('discards a fix whose "find" is not in the paragraph exactly once', () => {
    expect(planFixes('The cat sat.', [fix('teh', 'the')], none)).toEqual([]);
    expect(planFixes('teh cat and teh dog', [fix('teh', 'the')], none)).toEqual([]);
    expect(planFixes('teh cat and teh dog', [fix('teh cat', 'the cat')], none)).toHaveLength(1);
    expect(planFixes('The cat.', [fix('', 'x')], none)).toEqual([]);
  });

  it('discards a fix that changes more than one word', () => {
    expect(planFixes('teh cat adn', [fix('teh cat adn', 'the cat and')], none)).toEqual([]);
    expect(planFixes('I has went.', [fix('has went', 'had gone')], none)).toEqual([]);
  });

  it('discards a fix that turns a word into a different word rather than correcting it', () => {
    // A different first letter: a new word, not a slip.
    expect(planFixes('The cat sat.', [fix('cat', 'bat')], none)).toEqual([]);
    // Too many edits for the word's length.
    expect(planFixes('The dog barked.', [fix('dog', 'hound')], none)).toEqual([]);
    expect(planFixes('She walked home.', [fix('walked', 'wandered')], none)).toEqual([]);
    // But a swapped first pair of letters is a slip.
    expect(planFixes('Put hte cup down.', [fix('hte', 'the')], none)).toHaveLength(1);
  });

  it('allows at most three character edits per fix', () => {
    expect(planFixes('It was definately late.', [fix('definately', 'definitely')], none)).toHaveLength(1);
    expect(planFixes('A xyzabcdefgh here.', [fix('xyzabcdefgh', 'xqqqqcdefgh')], none)).toEqual([]);
  });

  it('adds or removes spaces only around punctuation', () => {
    expect(planFixes('I saw alot of them.', [fix('alot', 'a lot', 'spelling')], none)).toEqual([]);
    expect(planFixes('It ended.Then it began.', [fix('ended.Then', 'ended. Then', 'punctuation')], none)).toHaveLength(1);
    expect(planFixes('Hello ,world.', [fix('Hello ,world', 'Hello, world', 'punctuation')], none)).toHaveLength(1);
    expect(planFixes('I dont know.', [fix('dont', 'don’t', 'punctuation')], none)).toHaveLength(1);
  });

  it('never changes a number', () => {
    expect(planFixes('It was 1990 then.', [fix('1990', '1909')], none)).toEqual([]);
  });

  it('never adds or removes a sentence, except a full stop at the very end', () => {
    expect(planFixes('He left he came back', [fix('left he', 'left. He', 'punctuation')], none)).toEqual([]);
    expect(planFixes('He came back', [fix('back', 'back.', 'punctuation')], none)).toHaveLength(1);
  });

  it('never touches a line break or a character outside the basic plane', () => {
    expect(planFixes('a teh b', [fix('teh', 'th\ne')], none)).toEqual([]);
    expect(planFixes('a te😀h b', [fix('te😀h', 'the')], none)).toEqual([]);
  });

  it('drops a fix the writer has undone before in the same place, and only there', () => {
    const declined = (before: string, after: string, place: string) => before === 'teh' && after === 'the' && place === 'Then|cat';
    expect(planFixes('Then teh cat.', [fix('teh', 'the')], declined)).toEqual([]);
    expect(planFixes('Later on, Then teh cat.', [fix('teh', 'the')], declined)).toEqual([]);
    expect(planFixes('Then teh dog.', [fix('teh', 'the')], declined)).toHaveLength(1);
  });

  it('places a fix by the words either side of it', () => {
    expect(placeOf('Then teh cat.', 5, 8)).toBe('Then|cat');
    expect(placeOf('teh, said he', 0, 3)).toBe('|said');
    expect(placeOf('It was teh', 7, 10)).toBe('was|');
  });

  it('drops a fix that overlaps one already taken', () => {
    const fixes = planFixes('teh cat', [fix('teh', 'the'), fix('teh cat', 'teh cta')], none);
    expect(fixes.map((f) => f.after)).toEqual(['the']);
  });

  it('rejects the whole answer when together the fixes change too much of the paragraph', () => {
    const text = 'teh adn hte';
    expect(planFixes(text, [fix('teh', 'the'), fix('adn', 'and'), fix('hte', 'the')], none)).toHaveLength(3);
    const longer = 'abcd efgh ijkl mnop';
    expect(planFixes(longer, [fix('abcd', 'abdc'), fix('efgh', 'efhg'), fix('ijkl', 'ijlk'), fix('mnop', 'mnpo')], none)).toEqual(
      [],
    );
  });

  it('shows the whole word touched by a punctuation fix', () => {
    const [f] = planFixes('Hello world, he said', [fix('Hello', 'Hello,', 'punctuation')], none);
    expect(f).toMatchObject({ before: 'Hello', after: 'Hello,', start: 0, end: 5 });
  });
});

describe('charOps', () => {
  it('keeps each unchanged character, so marks on it survive', () => {
    expect(charOps('teh', 'the')).toEqual([
      { at: 1, remove: 1, insert: 'h' },
      { at: 2, remove: 1, insert: 'e' },
    ]);
    expect(charOps('Hello', 'Hello,')).toEqual([{ at: 5, remove: 0, insert: ',' }]);
    expect(charOps('untill', 'until')).toHaveLength(1);
  });
});
