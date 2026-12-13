// Check the selection (Rule the World): only the highlighted passage goes, with the world's rules in
// the cached part exactly as scene notes send them, so the cache is shared. Pure.
import { describe, expect, it } from 'vitest';
import { boardFilePath, cardPlacingPath, cardTextPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';
import { buildWorld, type World } from '../world/model';
import { newBoardFile, newPlacing, serializeWorldRecord } from '../world/records';
import type { CardState, Placing } from '../world/types';
import { buildContext } from './context';
import { buildWorldRules } from './worldRules';
import { SELECTION_SCHEMA, buildSelectionCheck, readSelectionFindings, selectionSentText } from './worldSelection';
import { WORLD_SELECTION_TEXT } from './prompts';

const AT = new Date('2026-12-12T10:00:00.000Z');
const ISO = AT.toISOString();
const MAGIC = 'b00000000001';
const id = (n: number) => `c${String(n).padStart(11, '0')}`;
const reg = <T,>(v: T) => ({ v, at: ISO });

type File = { path: string; text: string };
const board = (bid: string, name: string, order: number): File => ({
  path: boardFilePath(bid),
  text: serializeWorldRecord({ kind: 'board', value: newBoardFile(bid, name, order, AT) }),
});
function card(cid: string, title: string, body: string, state: CardState, over: Partial<Placing> = {}): File[] {
  return [
    { path: cardTextPath(cid), text: serializeCardFile({ id: cid, title, updated: ISO }, body) },
    { path: cardPlacingPath(cid), text: serializeWorldRecord({ kind: 'placing', value: { ...newPlacing(cid, MAGIC, AT), state: reg(state), ...over } }) },
  ];
}

function small(): World {
  return buildWorld([
    board(MAGIC, 'Magic', 1),
    ...card(id(1), 'Devourers', 'They eat salt.', 'settled'),
    ...card(id(2), 'The Emptiness', 'IDEA TEXT never sent.', 'idea'),
    ...card(id(3), 'Souls', 'Souls do not return.', 'settled'),
  ]);
}

const INSTRUCTIONS = [
  'You check a passage from a work of fiction against the settled rules of the story’s world.',
  'The world’s rules are given, each with a number in square brackets. Only what is listed there is a rule: a card described as an idea or an open question is not.',
  'You are shown only the passage, not the scene around it. Judge only what the passage itself says; do not guess at what comes before or after.',
  'For each place where the passage breaks a rule, give the rule’s number as "rule", the words that break it as "quote" (copied exactly from the passage), and one sentence saying how as "note". If nothing in the passage breaks a rule, return no findings.',
].join('\n');

describe('buildSelectionCheck', () => {
  it('builds the request byte for byte for a small world', () => {
    const check = buildSelectionCheck(small(), 'The machine hummed.\nA ghost came home.');
    expect(check).toEqual({
      instructions: INSTRUCTIONS,
      stable: [
        [
          '# The world’s rules: the writer’s settled world-building cards',
          '',
          '## [1] Devourers (board: Magic)',
          'They eat salt.',
          '',
          '## [2] Souls (board: Magic)',
          'Souls do not return.',
        ].join('\n'),
      ],
      volatile: '# The passage the writer highlighted\nThe machine hummed.\nA ghost came home.',
      passage: 'The machine hummed.\nA ghost came home.',
      schema: SELECTION_SCHEMA,
      sent: { words: 7, settled: ['Devourers', 'Souls'], leftOut: 0 },
      rules: [
        { number: 1, cardId: id(1), title: 'Devourers' },
        { number: 2, cardId: id(3), title: 'Souls' },
      ],
    });
    expect(WORLD_SELECTION_TEXT.instructions).toBe(INSTRUCTIONS);
  });

  it('sends nothing of the scene but the passage, whatever the caller holds', () => {
    const scene = { title: 'SCENE TITLE', before: 'FIRSTPARAGRAPH words', bible: 'SIDEWORLD ENTRY' };
    const check = buildSelectionCheck(small(), 'A ghost came home.')!;
    const all = JSON.stringify(check);
    for (const never of Object.values(scene)) expect(all).not.toContain(never);
    expect(all).not.toContain('IDEA TEXT');
  });

  it('shares its cached part with scene notes for the same world', () => {
    const world = small();
    const notes = buildContext({
      manifest: { binder: [{ id: 's1', type: 'scene' }] },
      scenes: [{ meta: { id: 's1', title: 'T', synopsis: '', status: 'first-draft', pov: '', place: '', wordTarget: null, updated: ISO, facts: [], factsEdited: [] }, body: 'Text.' }],
      currentSceneId: 's1',
      bible: [],
      world: buildWorldRules(world)!,
    });
    expect(buildSelectionCheck(world, 'A ghost.')!.stable[0]).toBe(notes.stable[0]);
  });

  it('escapes a line of the passage that starts with #, and trims the ends', () => {
    const check = buildSelectionCheck(small(), '\n# First\nText\n  # Not a heading\n')!;
    expect(check.volatile).toBe('# The passage the writer highlighted\n\\# First\nText\n  \\# Not a heading');
  });

  it('sends a picture as its description, never its path', () => {
    const check = buildSelectionCheck(small(), 'Before.\n![A heron in images/abcdefabcdef.jpg](images/abcdefabcdef.jpg "Caption")\nAfter.')!;
    expect(check.volatile).toBe('# The passage the writer highlighted\nBefore.\n[picture: A heron in a picture]\nAfter.');
    expect(check.volatile).not.toContain('images/');
    expect(check.volatile).not.toContain('Caption');
    expect(check.sent.words).toBe(2);
  });

  it('counts the settled cards left out', () => {
    const files = [board(MAGIC, 'Magic', 1), ...card(id(1), 'A', 'x'.repeat(28_000), 'settled'), ...card(id(2), 'B', 'x'.repeat(28_000), 'settled')];
    expect(buildSelectionCheck(buildWorld(files), 'Words.')!.sent).toEqual({ words: 1, settled: ['A'], leftOut: 1 });
  });

  it('is null when no card is Settled', () => {
    const world = buildWorld([board(MAGIC, 'Magic', 1), ...card(id(2), 'The Emptiness', 'An idea.', 'idea')]);
    expect(buildSelectionCheck(world, 'A ghost.')).toBeNull();
  });
});

describe('selectionSentText', () => {
  it('says what goes, in the singular and plural, and what does not fit', () => {
    expect(selectionSentText({ words: 128, settled: Array(23).fill('x'), leftOut: 0 })).toBe(
      'Sent: the highlighted text (128 words) and 23 settled cards. The rest of the scene is not sent.',
    );
    expect(selectionSentText({ words: 1, settled: ['x'], leftOut: 2 })).toBe(
      'Sent: the highlighted text (1 word) and 1 settled card. The rest of the scene is not sent. 2 settled cards do not fit and are not sent.',
    );
    expect(selectionSentText({ words: 3_000, settled: ['x', 'y'], leftOut: 1 })).toBe(
      'Sent: the highlighted text (3,000 words) and 2 settled cards. The rest of the scene is not sent. 1 settled card does not fit and is not sent.',
    );
  });
});

describe('readSelectionFindings', () => {
  const rules = [
    { number: 1, cardId: id(1), title: 'Devourers' },
    { number: 2, cardId: id(3), title: 'Souls' },
  ];
  const passage = 'The machine hummed. A ghost came home.';

  it('keeps findings whose rule was sent, strictly, with the rule’s card', () => {
    const read = readSelectionFindings(
      {
        findings: [
          { rule: 2, quote: 'A ghost came home.', note: 'The dead return.' },
          { rule: '1', quote: 'The machine', note: 'A string is not a number.' },
          { rule: 1.5, quote: 'The machine', note: 'Not a rule.' },
          { rule: 3, quote: 'The machine', note: 'No such rule.' },
          { rule: 1, quote: 'Words not there', note: 'Still shown.' },
          { rule: 1, quote: '  ', note: 'No quote.' },
          { rule: 1, quote: 'hummed', note: '  ' },
          'nonsense',
        ],
      },
      rules,
      passage,
    );
    expect(read).toEqual([
      { quote: 'A ghost came home.', note: 'The dead return.', rule: { cardId: id(3), title: 'Souls' }, inPassage: true },
      { quote: 'Words not there', note: 'Still shown.', rule: { cardId: id(1), title: 'Devourers' }, inPassage: false },
    ]);
  });

  it('reads a quote as in the passage with spaces folded and curly and straight quotes alike, and not otherwise', () => {
    const sent = 'She said, “The dead\n  stay dead.” It’s true.';
    const read = readSelectionFindings(
      {
        findings: [
          { rule: 1, quote: 'said, "The dead stay dead."', note: 'Folded.' },
          { rule: 1, quote: "It's   true.", note: 'Straight apostrophe.' },
          { rule: 1, quote: 'The dead walk.', note: 'Not there.' },
        ],
      },
      rules,
      sent,
    )!;
    expect(read.map((f) => f.inPassage)).toEqual([true, true, false]);
  });

  it('cuts more than 10 findings to 10', () => {
    const findings = Array.from({ length: 14 }, (_, i) => ({ rule: 1, quote: 'hummed', note: `Note ${i}.` }));
    expect(readSelectionFindings({ findings }, rules, passage)).toHaveLength(10);
  });

  it('is null when the answer has not the expected shape', () => {
    expect(readSelectionFindings(null, rules, passage)).toBeNull();
    expect(readSelectionFindings({ notes: [] }, rules, passage)).toBeNull();
    expect(readSelectionFindings({ findings: [] }, rules, passage)).toEqual([]);
  });
});
