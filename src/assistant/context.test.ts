import { describe, expect, it } from 'vitest';
import { buildContext, estimateWholeBook, sceneNumbers } from './context';
import type { BibleEntry, ContextInput, ContextScene } from './context';
import type { BinderNode, SceneMeta } from '../project/types';

function meta(id: string, card: Partial<SceneMeta> = {}): SceneMeta {
  return {
    id, title: `Title ${id}`, synopsis: `Synopsis ${id}`, status: 'first-draft', pov: 'Mara', place: 'The ford',
    wordTarget: null, updated: '2026-12-05T10:00:00.000Z', facts: [], factsEdited: [], ...card,
  };
}

// Binder: s1, [chapter: s2, s3], s4. s3 is the scene being written.
const binder: BinderNode[] = [
  { id: 's1', type: 'scene' },
  { id: 'c1', type: 'folder', title: 'Chapter one', level: 'chapter', children: [{ id: 's2', type: 'scene' }, { id: 's3', type: 'scene' }] },
  { id: 's4', type: 'scene' },
];

function input(over: Partial<ContextInput> = {}): ContextInput {
  const scenes: ContextScene[] = [
    { meta: meta('s1', { facts: ['Mara: green eyes'] }), body: 'BODY ONE' },
    { meta: meta('s2'), body: 'BODY TWO' },
    { meta: meta('s3', { title: 'Crossing', synopsis: 'Mara crosses.' }), body: 'Mara waded in. Joss watched.' },
    { meta: meta('s4', { facts: ['The ferry leaks', '  ', 'Joss lost a boot'] }), body: 'BODY FOUR' },
  ];
  return { manifest: { binder }, scenes, currentSceneId: 's3', bible: [], ...over };
}

const joined = (r: { stable: string[] }) => r.stable.join('\n');

/** A seeded shuffle, so the test is the same on every run. */
function shuffled<T>(list: T[], seed: number): T[] {
  const out = [...list];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe('buildContext', () => {
  it('stable contains, in binder order, every other scene as title, synopsis and facts — never its body', () => {
    const text = joined(buildContext(input()));
    for (const s of ['Title s1', 'Synopsis s1', 'Mara: green eyes', 'Title s2', 'Title s4', 'The ferry leaks', 'Joss lost a boot']) {
      expect(text).toContain(s);
    }
    expect(text.indexOf('Title s1')).toBeLessThan(text.indexOf('Title s2'));
    expect(text.indexOf('Title s2')).toBeLessThan(text.indexOf('The scene being written comes here.'));
    expect(text.indexOf('The scene being written comes here.')).toBeLessThan(text.indexOf('Title s4'));
    for (const body of ['BODY ONE', 'BODY TWO', 'BODY FOUR', 'Mara waded in', 'Crossing', 'Mara crosses.']) {
      expect(text).not.toContain(body);
    }
    expect(text).not.toMatch(/^- *$/m); // a blank fact is left out
  });

  it('the exact layout of the other scenes', () => {
    expect(buildContext(input()).stable).toEqual([
      [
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
      ].join('\n'),
    ]);
  });

  it('stable is empty when the book has only the scene being written and no bible entries apply', () => {
    const only = input({ manifest: { binder: [{ id: 's3', type: 'scene' }] } });
    expect(buildContext(only).stable).toEqual([]);
  });

  it('stable includes only the bible entries whose name or an alias appears in the current scene (whole-word, case-insensitive)', () => {
    const bible: BibleEntry[] = [
      { name: 'Mara', aliases: [], text: 'The ferrywoman.' },
      { name: 'Joseph Kell', aliases: ['JOSS'], text: 'Her brother.' },
      { name: 'Ann', aliases: [], text: 'Never named here.' }, // "Ann" is not a whole word in the scene
      { name: 'The Ford', aliases: ['crossing'], text: 'Shallow in summer.' }, // alias found in the title
      { name: 'Ferry', aliases: ['the boat'], text: 'Not in this scene.' },
      { name: '', aliases: ['  '], text: 'Blank names never match.' },
    ];
    const scene = { meta: meta('s3', { title: 'Crossing', synopsis: 'Mara crosses.' }), body: 'Annual flood. Mara waded in; joss watched.' };
    const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? scene : s));
    const text = joined(buildContext(input({ bible, scenes })));
    expect(text).toContain('The ferrywoman.');
    expect(text).toContain('Her brother.');
    expect(text).toContain('Shallow in summer.');
    expect(text).not.toContain('Never named here.');
    expect(text).not.toContain('Not in this scene.');
    expect(text).not.toContain('Blank names never match.');
    expect(buildContext(input({ bible, scenes })).stable.at(-1)).toBe(
      [
        '# Story bible: the entries named in the scene being written',
        '',
        '## Joseph Kell (also called: JOSS)',
        'Her brother.',
        '',
        '## Mara',
        'The ferrywoman.',
        '',
        '## The Ford (also called: crossing)',
        'Shallow in summer.',
      ].join('\n'),
    );
  });

  it('the bible block comes after the other scenes, so a change in the names used disturbs the least cached text', () => {
    const bible: BibleEntry[] = [{ name: 'Mara', aliases: [], text: 'The ferrywoman.' }];
    const { stable } = buildContext(input({ bible }));
    expect(stable).toHaveLength(2);
    expect(stable[0]).toMatch(/^# The other scenes of the book/);
    expect(stable[1]).toMatch(/^# Story bible/);
    expect(buildContext(input()).stable[0]).toBe(stable[0]);
  });

  it('names match whatever Unicode form the scene and the bible were typed in', () => {
    const nfd = 'A\u030Asa'; // Å as A + combining ring, as macOS may type it
    const bible: BibleEntry[] = [
      { name: nfd, aliases: [], text: 'Typed decomposed.' },
      { name: 'Jos\u00E9', aliases: [], text: 'Typed composed.' },
    ];
    const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: '\u00C5sa met Jose\u0301.' } : s));
    const text = joined(buildContext(input({ bible, scenes })));
    expect(text).toContain('Typed decomposed.');
    expect(text).toContain('Typed composed.');
  });

  it('line breaks inside a synopsis or a fact become single spaces, so they cannot look like headings', () => {
    const scenes = input().scenes.map((s) =>
      s.meta.id === 's2'
        ? { ...s, meta: { ...s.meta, synopsis: 'Line one\n## Scene 9: Fake\r\n\n  more', facts: ['Fact\n# Heading'] } }
        : s.meta.id === 's3'
          ? { ...s, meta: { ...s.meta, synopsis: 'Mara\ncrosses.' } }
          : s,
    );
    const result = buildContext(input({ scenes }));
    expect(joined(result)).toContain('Synopsis: Line one ## Scene 9: Fake more\nFacts:\n- Fact # Heading');
    expect(joined(result)).not.toMatch(/^## Scene 9/m);
    expect(result.scene).toContain('Synopsis: Mara crosses.');
  });

  it('a name with letters outside English and regex characters still matches as a whole word', () => {
    const bible: BibleEntry[] = [
      { name: 'Åsa', aliases: [], text: 'From the north.' },
      { name: 'Dr. Kell (Sr.)', aliases: [], text: 'The old doctor.' },
      { name: 'sa', aliases: [], text: 'Part of a word only.' },
    ];
    const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: 'ÅSA met Dr. Kell (Sr.) at noon.' } : s));
    const text = joined(buildContext(input({ bible, scenes })));
    expect(text).toContain('From the north.');
    expect(text).toContain('The old doctor.');
    expect(text).not.toContain('Part of a word only.');
  });

  it('stable is byte-identical for two builds when only the current scene body changed', () => {
    const bible: BibleEntry[] = [{ name: 'Mara', aliases: [], text: 'The ferrywoman.' }];
    const a = buildContext(input({ bible }));
    const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: `${s.body} Then Mara swam back, slowly.` } : s));
    const b = buildContext(input({ bible, scenes }));
    expect(b.stable).toEqual(a.stable);
    expect(b.scene).not.toBe(a.scene);
  });

  it('stable is byte-identical when an entry the scene does not name is added, edited or removed', () => {
    const mara: BibleEntry = { name: 'Mara', aliases: [], text: 'The ferrywoman.' };
    const base = buildContext(input({ bible: [mara] }));
    const others = [{ name: 'Thorne', aliases: ['the clerk'], text: 'First.' }];
    expect(buildContext(input({ bible: [mara, ...others] })).stable).toEqual(base.stable);
    expect(buildContext(input({ bible: [mara, { ...others[0]!, text: 'Edited.' }] })).stable).toEqual(base.stable);
  });

  it('a different set of named entries leaves the other-scenes block byte-identical', () => {
    const bible: BibleEntry[] = [
      { name: 'Mara', aliases: [], text: 'The ferrywoman.' },
      { name: 'Joss', aliases: [], text: 'The clerk.' },
    ];
    const withBody = (extra: string) =>
      input({ bible, scenes: input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: extra } : s)) });
    const a = buildContext(withBody('Mara.'));
    const b = buildContext(withBody('Joss.'));
    expect(a.stable).toHaveLength(2);
    expect(b.stable[0]).toBe(a.stable[0]);
    expect(b.stable[1]).not.toBe(a.stable[1]);
  });

  it('matches a name typed with a curly or a straight apostrophe, and its possessive', () => {
    const bible: BibleEntry[] = [{ name: 'O\u2019Neil', aliases: [], text: 'The harbourmaster.' }];
    for (const said of ["O'Neil came.", 'O\u2019Neil came.', 'It was O\u2019Neil\u2019s boat.']) {
      const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: said } : s));
      expect(joined(buildContext(input({ bible, scenes })))).toContain('The harbourmaster.');
    }
  });

  it('keeps the named entries within the limit: nearest the end of the scene first, each whole or left out', () => {
    const big = (n: number) => `Entry ${n}. ${'word '.repeat(2000)}`; // about 2,500 tokens each
    const bible: BibleEntry[] = ['Ann', 'Ben', 'Cal', 'Dee'].map((name, i) => ({ name, aliases: [], text: big(i) }));
    const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: 'Ann, Ben, Cal and Dee.' } : s));
    const stable = buildContext(input({ bible, scenes })).stable.join('\n');
    // 6,000 tokens fits two. Dee and Cal are mentioned last, so they stay.
    expect(stable).toContain('## Dee');
    expect(stable).toContain('## Cal');
    expect(stable).not.toContain('## Ben');
    expect(stable).not.toContain('## Ann');
    expect(stable).toContain(big(3).trim()); // whole, not cut
  });

  it('stable is the same whatever order the scenes and bible entries arrive in, and ignores dates, ids and unknown keys', () => {
    const bible: BibleEntry[] = [
      { name: 'Mara', aliases: ['the ferrywoman'], text: 'A.' },
      { name: 'Joss', aliases: [], text: 'B.' },
      { name: 'Crossing', aliases: [], text: 'C.' },
      { name: 'Jose\u0301', aliases: ['the ferry\u00ADman'], text: 'D, decomposed.' },
      { name: 'Jos\u00E9', aliases: [], text: 'D, composed.' },
    ];
    const scenes0 = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: `${s.body} Jos\u00E9 too.` } : s));
    const base = buildContext(input({ bible, scenes: scenes0 }));
    expect(base.stable).toHaveLength(2);
    for (let seed = 1; seed <= 25; seed++) {
      const scenes = shuffled(scenes0, seed).map((s) =>
        s.meta.id === 's3' ? s : { ...s, meta: { ...s.meta, updated: new Date(seed * 1e11).toISOString(), extra: { [`k${seed}`]: seed } } },
      );
      const again = buildContext(input({ scenes, bible: shuffled(bible, seed * 7) }));
      expect(again.stable).toEqual(base.stable);
      expect(again.scene).toBe(base.scene);
    }
    expect(joined(base)).not.toContain('2026');
  });

  it('stable changes when another scene’s synopsis or facts change', () => {
    const base = buildContext(input());
    const change = (card: Partial<SceneMeta>) =>
      buildContext(input({ scenes: input().scenes.map((s) => (s.meta.id === 's2' ? { ...s, meta: { ...s.meta, ...card } } : s)) }));
    expect(change({ synopsis: 'New synopsis' }).stable).not.toEqual(base.stable);
    expect(change({ facts: ['A new fact'] }).stable).not.toEqual(base.stable);
    expect(change({ title: 'Renamed' }).stable).not.toEqual(base.stable);
    expect(change({ status: 'final', pov: 'Joss', place: 'Elsewhere', wordTarget: 9 }).stable).toEqual(base.stable);
  });

  it('the current scene part holds its title, synopsis and full text', () => {
    expect(buildContext(input()).scene).toBe(
      ['# The scene being written: Crossing', 'Synopsis: Mara crosses.', '', 'Mara waded in. Joss watched.'].join('\n'),
    );
    const untitled = input().scenes.map((s) => (s.meta.id === 's3' ? { meta: meta('s3', { title: ' ', synopsis: '' }) } : s));
    expect(buildContext(input({ scenes: untitled })).scene).toBe('# The scene being written: Untitled scene\n\n');
  });

  it('a scene with lists reaches Claude as stored, marker lines and marks included', () => {
    const LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~ <u>zeta</u>';
    const scenes = input().scenes.map((s) => (s.meta.id === 's3' ? { ...s, body: LIST } : s));
    const built = buildContext(input({ scenes }));
    expect(built.body).toBe(LIST);
    expect(built.scene).toBe(['# The scene being written: Crossing', 'Synopsis: Mara crosses.', '', LIST].join('\n'));
    expect(estimateWholeBook(input({ scenes })).volatile).toContain(LIST);
  });

  it('trashed scenes are never included', () => {
    // A trashed scene has left the binder; its file may still be handed in.
    const trashed: ContextScene = { meta: meta('t1', { title: 'TRASHED', synopsis: 'TRASHED', facts: ['TRASHED'] }), body: 'TRASHED' };
    const result = buildContext(input({ scenes: [...input().scenes, trashed] }));
    expect(joined(result) + result.scene).not.toContain('TRASHED');
  });

  it('refuses a current scene that is not in the manuscript', () => {
    expect(() => buildContext(input({ currentSceneId: 't1' }))).toThrow('The scene being written is not in the manuscript.');
  });
});

describe('estimateWholeBook', () => {
  it('every scene’s full text in binder order, with every bible entry before it', () => {
    const bible: BibleEntry[] = [
      { name: 'Ferry', aliases: [], text: 'Leaks.' },
      { name: 'Ann', aliases: [], text: 'Not in any scene.' },
    ];
    const trashed: ContextScene = { meta: meta('t1'), body: 'TRASHED' };
    const book = estimateWholeBook(input({ bible, scenes: [trashed, ...input().scenes] }));
    expect(book.stable).toEqual([
      ['# Story bible', '', '## Ann', 'Not in any scene.', '', '## Ferry', 'Leaks.'].join('\n'),
    ]);
    expect(book.volatile.startsWith('# The whole book, in manuscript order\n\n## Scene 1: Title s1\nSynopsis: Synopsis s1\n\nBODY ONE')).toBe(true);
    const order = ['BODY ONE', 'BODY TWO', 'Mara waded in.', 'BODY FOUR'].map((b) => book.volatile.indexOf(b));
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(order.every((i) => i > 0)).toBe(true);
    expect(book.volatile).not.toContain('TRASHED');
    expect(estimateWholeBook(input({ bible: [...bible].reverse(), scenes: shuffled(input().scenes, 3) }))).toEqual(
      estimateWholeBook(input({ bible })),
    );
  });

  it('a scene whose text was not loaded is refused rather than counted as empty', () => {
    const scenes = input().scenes.map((s) => (s.meta.id === 's2' ? { meta: s.meta } : s));
    expect(() => estimateWholeBook(input({ scenes }))).toThrow('The text of every scene is needed.');
  });
});

describe('sceneNumbers', () => {
  it('numbers the scenes as the whole-book check does, in manuscript order, skipping scenes not given', () => {
    const scenes = input().scenes.filter((s) => s.meta.id !== 's2');
    expect(sceneNumbers({ manifest: { binder }, scenes })).toEqual([
      { position: 1, id: 's1', title: 'Title s1' },
      { position: 3, id: 's3', title: 'Crossing' },
      { position: 4, id: 's4', title: 'Title s4' },
    ]);
    expect(estimateWholeBook({ ...input(), scenes }).volatile).toContain('## Scene 3: Crossing');
  });
});

describe('note pages are not manuscript', () => {
  const note = (): ContextInput => {
    const base = input();
    return {
      ...base,
      manifest: { binder: [{ id: 'n1', type: 'scene' }, ...binder] },
      scenes: [{ meta: meta('n1', { page: 'note', title: 'Secret plan', synopsis: 'Plan syn', facts: ['Plan fact'] }), body: 'NOTE BODY' }, ...base.scenes],
    };
  };

  it('are left out of the other scenes, and use up no scene number', () => {
    const r = buildContext(note());
    expect(joined(r)).not.toContain('Secret plan');
    expect(joined(r)).not.toContain('Plan fact');
    expect(joined(r)).toContain('## Scene 1: Title s1');
    expect(r).toEqual(buildContext(input()));
  });

  it('are left out of the whole-book check and its size', () => {
    const r = estimateWholeBook(note());
    expect(r.volatile).not.toContain('NOTE BODY');
    expect(r.volatile).not.toContain('Secret plan');
    expect(r).toEqual(estimateWholeBook(input()));
  });

  it('are not numbered in the list that maps a finding to its scene', () => {
    expect(sceneNumbers(note()).map((x) => x.id)).toEqual(['s1', 's2', 's3', 's4']);
    expect(sceneNumbers(note())[0]!.position).toBe(1);
  });

  it('a note page cannot be the scene being written', () => {
    expect(() => buildContext({ ...note(), currentSceneId: 'n1' })).toThrow();
  });
});
