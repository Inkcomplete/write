import { describe, expect, it } from 'vitest';
import { charOps, isFixAnswer, placeOf, planFixes, type ProposedFix } from './fixGuard';

const fix = (find: string, replace: string, kind: ProposedFix['kind'] = 'typo'): ProposedFix => ({ find, replace, kind });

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
    const [f] = planFixes(text, [fix('teh', 'the')], {});
    expect(f).toMatchObject({ start: 5, end: 8, before: 'teh', after: 'the', kind: 'typo' });
    expect(applyAll(text, [f!])).toBe('Then the cat sat.');
    // Positions come from the paragraph, never from the model.
    expect(f!.ops.every((op) => op.at >= 5 && op.at <= 8)).toBe(true);
  });

  it('applies several fixes without disturbing each other', () => {
    const text = 'Teh cat adn the dog ,running.';
    const fixes = planFixes(text, [fix('Teh', 'The'), fix('adn', 'and'), fix('dog ,running', 'dog, running', 'punctuation')], {});
    expect(fixes).toHaveLength(3);
    expect(applyAll(text, fixes)).toBe('The cat and the dog, running.');
  });

  it('discards a fix whose "find" is not in the paragraph exactly once', () => {
    expect(planFixes('The cat sat.', [fix('teh', 'the')], {})).toEqual([]);
    expect(planFixes('teh cat and teh dog', [fix('teh', 'the')], {})).toEqual([]);
    expect(planFixes('teh cat and teh dog', [fix('teh cat', 'the cat')], {})).toHaveLength(1);
    expect(planFixes('The cat.', [fix('', 'x')], {})).toEqual([]);
  });

  it('discards a fix that changes more than one word', () => {
    expect(planFixes('teh cat adn', [fix('teh cat adn', 'the cat and')], {})).toEqual([]);
    expect(planFixes('I has went.', [fix('has went', 'had gone')], {})).toEqual([]);
  });

  it('discards a fix that turns a word into a different word rather than correcting it', () => {
    // A different first letter: a new word, not a slip.
    expect(planFixes('The cat sat.', [fix('cat', 'bat')], {})).toEqual([]);
    // Too many edits for the word's length.
    expect(planFixes('The dog barked.', [fix('dog', 'hound')], {})).toEqual([]);
    expect(planFixes('She walked home.', [fix('walked', 'wandered')], {})).toEqual([]);
    // But a swapped first pair of letters is a slip.
    expect(planFixes('Put hte cup down.', [fix('hte', 'the')], {})).toHaveLength(1);
  });

  it('allows at most three character edits per fix', () => {
    expect(planFixes('It was definately late.', [fix('definately', 'definitely')], {})).toHaveLength(1);
    expect(planFixes('A xyzabcdefgh here.', [fix('xyzabcdefgh', 'xqqqqcdefgh')], {})).toEqual([]);
  });

  it('adds or removes spaces only around punctuation', () => {
    expect(planFixes('I saw alot of them.', [fix('alot', 'a lot', 'spelling')], {})).toEqual([]);
    expect(planFixes('It ended.Then it began.', [fix('ended.Then', 'ended. Then', 'punctuation')], {})).toHaveLength(1);
    expect(planFixes('Hello ,world.', [fix('Hello ,world', 'Hello, world', 'punctuation')], {})).toHaveLength(1);
    expect(planFixes('I dont know.', [fix('dont', 'don’t', 'punctuation')], {})).toHaveLength(1);
  });

  it('never changes a number', () => {
    expect(planFixes('It was 1990 then.', [fix('1990', '1909')], {})).toEqual([]);
  });

  it('never adds or removes a sentence, except a full stop at the very end', () => {
    expect(planFixes('He left he came back', [fix('left he', 'left. He', 'punctuation')], {})).toEqual([]);
    expect(planFixes('He came back', [fix('back', 'back.', 'punctuation')], {})).toHaveLength(1);
  });

  it('never touches a line break or a character outside the basic plane', () => {
    expect(planFixes('a teh b', [fix('teh', 'th\ne')], {})).toEqual([]);
    expect(planFixes('a te😀h b', [fix('te😀h', 'the')], {})).toEqual([]);
  });

  it('drops a fix the writer has undone before in the same place, and only there', () => {
    const declined = (before: string, after: string, place: string) => before === 'teh' && after === 'the' && place === 'Then|cat';
    expect(planFixes('Then teh cat.', [fix('teh', 'the')], { declined })).toEqual([]);
    expect(planFixes('Later on. Then teh cat.', [fix('teh', 'the')], { declined })).toEqual([]);
    expect(planFixes('Then teh dog.', [fix('teh', 'the')], { declined })).toHaveLength(1);
  });

  it('places a fix by the words either side of it', () => {
    expect(placeOf('Then teh cat.', 5, 8)).toBe('Then|cat');
    expect(placeOf('teh, said he', 0, 3)).toBe('|said');
    expect(placeOf('It was teh', 7, 10)).toBe('was|');
  });

  it('drops a fix that overlaps one already taken', () => {
    const fixes = planFixes('teh cat', [fix('teh', 'the'), fix('teh cat', 'teh cta')], {});
    expect(fixes.map((f) => f.after)).toEqual(['the']);
  });

  it('rejects the whole answer when together the fixes change too much of the paragraph', () => {
    const text = 'teh adn hte';
    expect(planFixes(text, [fix('teh', 'the'), fix('adn', 'and'), fix('hte', 'the')], {})).toHaveLength(3);
    const longer = 'abcd efgh ijkl mnop';
    expect(planFixes(longer, [fix('abcd', 'abdc'), fix('efgh', 'efhg'), fix('ijkl', 'ijlk'), fix('mnop', 'mnpo')], {})).toEqual(
      [],
    );
  });

  it('shows the whole word, with the punctuation touching it, for a punctuation fix', () => {
    const [f] = planFixes('Wait until dawn,, he said', [fix('dawn,,', 'dawn,', 'punctuation')], {});
    expect(f).toMatchObject({ before: 'dawn,,', after: 'dawn,', start: 11, end: 17 });
  });
});

/** Whether the guard lets this single fix through in this paragraph. */
const passes = (text: string, find: string, replace: string, names: string[] = []) =>
  planFixes(text, [fix(find, replace)], { names }).length === 1;

describe('planFixes: what a fix may never change (ruling 3)', () => {
  it('never changes a word holding an apostrophe, nor adds an apostrophe that adds or removes letters', () => {
    expect(passes('I can do it.', 'can', 'can’t')).toBe(false);
    expect(passes('I could care less.', 'could', 'couldn’t')).toBe(false);
    expect(passes('She is ill today.', 'ill', 'I’ll')).toBe(false);
    expect(passes('We were goin’ home.', 'goin’', 'going')).toBe(false);
    expect(passes('We were goin\' home.', 'goin\'', 'going')).toBe(false);
    expect(passes('I don’t knwo.', 'don’t', 'dont')).toBe(false);
    expect(passes('They wer’nt there.', 'wer’nt', 'weren’t')).toBe(false);
  });

  it('never changes letter case, except a lone i and the first letter of a sentence', () => {
    expect(passes('She saw Rose in the garden.', 'Rose', 'rose')).toBe(false);
    expect(passes('She saw a rose in teh garden.', 'teh', 'The')).toBe(false);
    expect(passes('He came. the end.', 'the', 'The')).toBe(true);
    expect(passes('Then i left.', 'i', 'I')).toBe(true);
    expect(passes('the end came.', 'the', 'The')).toBe(true);
  });

  it('never changes a capitalised word inside a sentence (a name), or a story-bible name', () => {
    expect(passes('I met Jon at noon.', 'Jon', 'John')).toBe(false);
    expect(passes('I met Sara at noon.', 'Sara', 'Sarah')).toBe(false);
    expect(passes('The road to the keep of Morrow went on.', 'Morrow', 'Marrow')).toBe(false);
    // A bible name, even lower-cased or at the start of a sentence.
    expect(passes('Thorne came back.', 'Thorne', 'Thorn', ['Thorne'])).toBe(false);
    expect(passes('the thorne grew.', 'thorne', 'thorn', ['THORNE'])).toBe(false);
    expect(passes('She saw the thrn.', 'thrn', 'Thorn', ['Old Man', 'thorn'])).toBe(false);
    // A misspelt word at the start of a sentence is not a name.
    expect(passes('Teh end came.', 'Teh', 'The')).toBe(true);
  });

  it('never adds or removes a diacritic, nor changes a word with a non-English letter', () => {
    expect(passes('A small café there.', 'café', 'cafe')).toBe(false);
    expect(passes('A small cafe there.', 'cafe', 'café')).toBe(false);
    expect(passes('Il est là bas.', 'là', 'la')).toBe(false);
    expect(passes('Die Straße ist lnag.', 'Straße', 'Strasse')).toBe(false);
    expect(passes('Er gign nach Hause.', 'gign', 'ging')).toBe(true); // ASCII letters only: a slip like any other
  });

  it('never turns one sentence mark into another, nor adds or removes a comma', () => {
    expect(passes('He was dead. Then not.', 'dead.', 'dead!')).toBe(false);
    expect(passes('Was he back? Yes.', 'back?', 'back.')).toBe(false);
    expect(passes('Let us eat, Grandma.', 'eat, Grandma', 'eat Grandma')).toBe(false);
    expect(passes('Let us eat Grandma.', 'eat Grandma', 'eat, Grandma')).toBe(false);
    expect(passes('Well I never.', 'Well I', 'Well, I')).toBe(false);
  });

  it('never changes, adds or removes a quotation mark, dash, hyphen or ellipsis', () => {
    expect(passes('He said "Hello" twice.', '"Hello"', '“Hello”')).toBe(false);
    expect(passes('It was--well, odd.', 'was--well', 'was—well')).toBe(false);
    expect(passes('A well-known tale.', 'well-known', 'well—known')).toBe(false);
    expect(passes('A well known tale.', 'well known', 'well-known')).toBe(false);
    expect(passes('Wait... no.', 'Wait...', 'Wait…')).toBe(false);
    expect(passes('“He is dead.” She wept.', 'dead.”', 'dead.')).toBe(false);
    expect(passes('He is dead She wept.', 'dead', 'dead.')).toBe(false);
    expect(passes('Wait... no.', 'Wait...', 'Wait..')).toBe(false); // an ellipsis is not a doubled mark
  });

  it('still allows the plain slips', () => {
    expect(passes('I saw teh cat.', 'teh', 'the')).toBe(true);
    expect(passes('I dont know.', 'dont', 'don’t')).toBe(true);
    expect(passes('I dont know.', 'dont', "don't")).toBe(true);
    expect(passes('And then i left.', 'i', 'I')).toBe(true);
    expect(passes('He came back', 'back', 'back.')).toBe(true); // a missing final full stop
    expect(passes('Wait until dawn,, he said.', 'dawn,,', 'dawn,')).toBe(true); // a doubled comma
    expect(passes('He left.. Then rain.', 'left..', 'left.')).toBe(true); // a doubled full stop
    expect(passes('Wait until dawn , he said.', 'dawn ,', 'dawn,')).toBe(true); // a space before a comma
    expect(passes('It ended.Then it began.', 'ended.Then', 'ended. Then')).toBe(true);
  });

  it('refuses what needs a dictionary to tell apart', () => {
    expect(passes('I saw th e cat.', 'th e', 'the')).toBe(false);
    expect(passes('I saw alot.', 'alot', 'a lot')).toBe(false);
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
