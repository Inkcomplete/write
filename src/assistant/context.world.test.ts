// The world's rules in the context (Rule the World, Task 9). Without `world`, buildContext and
// estimateWholeBook return exactly what they returned before the feature (the same keys, the same
// bytes); with it, the rules block is the first stable part and the rest is as before.
import { describe, expect, it } from 'vitest';
import { buildContext, estimateWholeBook, type BibleEntry, type ContextInput, type ContextScene } from './context';
import type { WorldRules } from './worldRules';
import type { BinderNode, SceneMeta } from '../project/types';

function meta(id: string, card: Partial<SceneMeta> = {}): SceneMeta {
  return {
    id, title: `Title ${id}`, synopsis: `Synopsis ${id}`, status: 'first-draft', pov: 'Mara', place: 'The ford',
    wordTarget: null, updated: '2026-12-05T10:00:00.000Z', facts: [], factsEdited: [], ...card,
  };
}

// The fixture of context.test.ts: s1, [chapter: s2, s3], s4; s3 is the scene being written.
const binder: BinderNode[] = [
  { id: 's1', type: 'scene' },
  { id: 'c1', type: 'folder', title: 'Chapter one', level: 'chapter', children: [{ id: 's2', type: 'scene' }, { id: 's3', type: 'scene' }] },
  { id: 's4', type: 'scene' },
];
const bible: BibleEntry[] = [
  { name: 'Mara', aliases: [], text: 'The ferrywoman.' },
  { name: 'Ann', aliases: [], text: 'Not in any scene.' },
];

function input(over: Partial<ContextInput> = {}): ContextInput {
  const scenes: ContextScene[] = [
    { meta: meta('s1', { facts: ['Mara: green eyes'] }), body: 'BODY ONE' },
    { meta: meta('s2'), body: 'BODY TWO' },
    { meta: meta('s3', { title: 'Crossing', synopsis: 'Mara crosses.' }), body: 'Mara waded in. Joss watched.' },
    { meta: meta('s4', { facts: ['The ferry leaks', '  ', 'Joss lost a boot'] }), body: 'BODY FOUR' },
  ];
  return { manifest: { binder }, scenes, currentSceneId: 's3', bible, ...over };
}

const OTHERS = [
  '# The other scenes of the book, in manuscript order',
  '',
  '## Scene 1: Title s1',
  'Synopsis: Synopsis s1',
  'Facts:',
  '- Mara: green eyes',
  '',
  '## Scene 2: Title s2',
  'Synopsis: Synopsis s2',
  '',
  '[The scene being written comes here.]',
  '',
  '## Scene 4: Title s4',
  'Synopsis: Synopsis s4',
  'Facts:',
  '- The ferry leaks',
  '- Joss lost a boot',
].join('\n');
const NAMED = ['# Story bible: the entries named in the scene being written', '', '## Mara', 'The ferrywoman.'].join('\n');
const SCENE = ['# The scene being written: Crossing', 'Synopsis: Mara crosses.', '', 'Mara waded in. Joss watched.'].join('\n');

/** What buildContext returned before the world existed, for the fixture. */
const TODAY_CONTEXT = { stable: [OTHERS, NAMED], scene: SCENE, body: 'Mara waded in. Joss watched.' };
/** What estimateWholeBook returned before the world existed, for the fixture. */
const TODAY_BOOK = {
  stable: [['# Story bible', '', '## Ann', 'Not in any scene.', '', '## Mara', 'The ferrywoman.'].join('\n')],
  volatile: [
    '# The whole book, in manuscript order',
    '',
    '## Scene 1: Title s1',
    'Synopsis: Synopsis s1',
    '',
    'BODY ONE',
    '',
    '## Scene 2: Title s2',
    'Synopsis: Synopsis s2',
    '',
    'BODY TWO',
    '',
    '## Scene 3: Crossing',
    'Synopsis: Mara crosses.',
    '',
    'Mara waded in. Joss watched.',
    '',
    '## Scene 4: Title s4',
    'Synopsis: Synopsis s4',
    '',
    'BODY FOUR',
  ].join('\n'),
};

const WORLD: WorldRules = {
  block: '# The world’s rules: the writer’s settled world-building cards\n\n## [1] Devourers (board: Magic)\nThey eat salt.',
  rules: [{ number: 1, cardId: 'c00000000001', title: 'Devourers' }],
  leftOut: [{ cardId: 'c00000000002', title: 'The Long One' }],
  tokens: 30,
};

describe('the context without the world', () => {
  it('buildContext returns exactly what it returned before, no other key', () => {
    expect(buildContext(input())).toStrictEqual(TODAY_CONTEXT);
    expect(buildContext({ ...input(), world: undefined })).toStrictEqual(TODAY_CONTEXT);
  });

  it('estimateWholeBook returns exactly what it returned before, no other key', () => {
    expect(estimateWholeBook(input())).toStrictEqual(TODAY_BOOK);
    expect(estimateWholeBook({ ...input(), world: undefined })).toStrictEqual(TODAY_BOOK);
  });
});

describe('the context with the world', () => {
  it('buildContext: the block is the first stable part, the rest as before, and the rules beside', () => {
    const got = buildContext(input({ world: WORLD }));
    expect(got.stable[0]).toBe(WORLD.block);
    expect(got.stable.slice(1)).toEqual(TODAY_CONTEXT.stable);
    expect(got.scene).toBe(TODAY_CONTEXT.scene);
    expect(got.body).toBe(TODAY_CONTEXT.body);
    expect(got.world).toEqual({ rules: WORLD.rules, leftOut: WORLD.leftOut });
  });

  it('buildContext with the world and nothing else in the stable part', () => {
    const only = input({ manifest: { binder: [{ id: 's3', type: 'scene' }] }, bible: [], world: WORLD });
    expect(buildContext(only).stable).toEqual([WORLD.block]);
  });

  it('estimateWholeBook: the block first, then the story bible, the scenes as before', () => {
    const got = estimateWholeBook(input({ world: WORLD }));
    expect(got.stable).toEqual([WORLD.block, ...TODAY_BOOK.stable]);
    expect(got.volatile).toBe(TODAY_BOOK.volatile);
    expect(got.world).toEqual({ rules: WORLD.rules, leftOut: WORLD.leftOut });
  });
});
