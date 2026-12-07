import { describe, expect, it } from 'vitest';
import type { BinderNode } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { corkGroups, dropFromOver, dropTarget, groupHeading, groupKey, groupLabel, positionInGroup } from './corkboard';
import { formatSceneNumber, moveNode, sceneIds } from './binder';

const s = (id: string): BinderNode => ({ id, type: 'scene' });
const f = (id: string, level: 'act' | 'chapter' | undefined, children: BinderNode[]): BinderNode =>
  level ? { id, type: 'folder', title: id.toUpperCase(), level, children } : { id, type: 'folder', title: id.toUpperCase(), children };
const entry = (id: string, words = 0, extra: Partial<SceneIndexEntry> = {}): SceneIndexEntry =>
  ({ id, title: `T-${id}`, synopsis: `syn ${id}`, status: 'outline', pov: 'Ann', words, ...extra });

// root: loose s0, chapter c1 [s1, s2], act a1 [chapter c2 [s3], s4], empty chapter c3, loose s5 after folders
const make = (): BinderNode[] => [
  s('s0'),
  f('c1', 'chapter', [s('s1'), s('s2')]),
  f('a1', 'act', [f('c2', 'chapter', [s('s3')]), s('s4')]),
  f('c3', 'chapter', []),
  s('s5'),
];
const index = ['s0', 's1', 's2', 's3', 's4', 's5'].map((id, i) => entry(id, i * 10));

describe('corkGroups', () => {
  it('puts loose scenes first as “No chapter”, then one group per top-level folder', () => {
    const g = corkGroups(make(), index);
    expect(g.map((x) => [x.folderId, x.title])).toEqual([
      [null, 'No chapter'],
      ['c1', 'C1'],
      ['a1', 'A1'],
      ['c3', 'C3'],
    ]);
  });
  it('lists root scenes in binder order, even after folders', () => {
    expect(corkGroups(make(), index)[0]!.scenes.map((x) => x.id)).toEqual(['s0', 's5']);
  });
  it('flattens nested folders in manuscript order and records where each scene sits', () => {
    const a1 = corkGroups(make(), index)[2]!;
    expect(a1.scenes.map((x) => [x.id, x.parentId, x.index])).toEqual([
      ['s3', 'c2', 0],
      ['s4', 'a1', 1],
    ]);
  });
  it('numbers scenes with the binder formatter', () => {
    const all = corkGroups(make(), index).flatMap((g) => g.scenes);
    for (const sc of all) expect(sc.number).toBe(formatSceneNumber(make(), sc.id));
    expect(all.find((x) => x.id === 's3')!.number).toBe('2.1');
  });
  it('totals words per group and carries the card fields', () => {
    const g = corkGroups(make(), index);
    expect(g[0]!.words).toBe(0 + 50);
    expect(g[1]!.words).toBe(10 + 20);
    expect(g[3]!.words).toBe(0);
    expect(g[1]!.scenes[0]).toMatchObject({ title: 'T-s1', synopsis: 'syn s1', pov: 'Ann', status: 'outline', words: 10 });
  });
  it('shows “Untitled scene” for a blank title and skips scenes with no index row', () => {
    const g = corkGroups([s('a'), s('b')], [entry('a', 0, { title: '' })]);
    expect(g[0]!.scenes.map((x) => x.title)).toEqual(['Untitled scene']);
  });
  it('has no groups for an empty book', () => expect(corkGroups([], [])).toEqual([]));
  it('has no “No chapter” group when nothing sits loose', () => {
    expect(corkGroups([f('c', 'chapter', [s('a')])], [entry('a')]).map((x) => x.folderId)).toEqual(['c']);
  });
});

describe('groupHeading', () => {
  const g = corkGroups(make(), index);
  it('writes level, number, title, count and words', () => {
    expect(groupHeading(g[1]!)).toBe('Chapter 1 · C1 · 2 scenes · 30 words');
    expect(groupHeading(g[2]!)).toBe('Act 1 · A1 · 2 scenes · 70 words');
  });
  it('leaves out the level when the folder has none, and says “No chapter” plainly', () => {
    expect(groupHeading(g[0]!)).toBe('No chapter · 2 scenes · 50 words');
    const plain = corkGroups([f('x', undefined, [s('a')])], [entry('a', 1)]);
    expect(groupHeading(plain[0]!)).toBe('X · 1 scene · 1 word');
  });
  it('says “outline only” when there are no words', () => {
    expect(groupHeading(g[3]!)).toBe('Chapter 3 · C3 · 0 scenes · outline only');
  });
  it('in a screenplay, pages take the place of words (F36); left out until every scene is laid out', () => {
    const rows: Record<string, number> = { s0: 10, s1: 25, s2: 40, s3: 100, s4: 70, s5: 0 };
    const laid = corkGroups(make(), index, (id) => rows[id]!);
    expect(laid[1]!.scenes.map((x) => x.rows)).toEqual([25, 40]);
    expect(groupHeading(laid[0]!)).toBe('No chapter · 2 scenes · under 1 page');
    expect(groupHeading(laid[1]!)).toBe('Chapter 1 · C1 · 2 scenes · 1 page');
    expect(groupHeading(laid[2]!)).toBe('Act 1 · A1 · 2 scenes · 3 pages');
    expect(groupHeading(laid[3]!)).toBe('Chapter 3 · C3 · 0 scenes · outline only');
    const waiting = corkGroups(make(), index, (id) => (id === 's2' ? null : rows[id]!));
    expect(groupHeading(waiting[1]!)).toBe('Chapter 1 · C1 · 2 scenes');
    expect(groupHeading(waiting[2]!)).toBe('Act 1 · A1 · 2 scenes · 3 pages');
    expect(corkGroups(make(), index)[1]!.scenes[0]).not.toHaveProperty('rows'); // a novel
  });
  it('counts complete scenes once any scene is marked complete', () => {
    const marked = corkGroups(make(), index.map((e) => (e.id === 's2' ? { ...e, done: true } : e)));
    expect(groupHeading(marked[1]!)).toBe('Chapter 1 · C1 · 2 scenes · 30 words · 1 of 2 complete');
    expect(groupHeading(marked[2]!)).toBe('Act 1 · A1 · 2 scenes · 70 words');
  });
});

describe('marks on the corkboard', () => {
  it('cards carry the scene’s labels and complete mark; groups carry their folder’s', () => {
    const tree: BinderNode[] = [
      { id: 'c', type: 'folder', title: 'C', level: 'chapter', labels: ['rework'], done: true, labelNotes: { rework: 'why' }, children: [s('a')] },
    ];
    const [g] = corkGroups(tree, [entry('a', 1, { labels: ['x'], done: true })]);
    expect(g!.scenes[0]).toMatchObject({ labels: ['x'], done: true });
    expect(g).toMatchObject({ labels: ['rework'], done: true, labelNotes: { rework: 'why' } });
    const [plain] = corkGroups([f('d', 'chapter', [s('b')])], [entry('b', 1)]);
    expect(plain!.scenes[0]).toMatchObject({ labels: [], done: false });
    expect(plain).toMatchObject({ labels: [], done: false });
  });
});

/** The scene ids of the whole tree, to check nothing is lost or doubled. */
const apply = (b: BinderNode[], id: string, group: string | null, before: string | null) => {
  const t = dropTarget(b, id, group, before);
  return moveNode(b, id, t.parentId, t.index);
};
const order = (b: BinderNode[], group: string | null) =>
  corkGroups(b, index).find((g) => g.folderId === group)!.scenes.map((x) => x.id);

describe('dropTarget', () => {
  it('moves within a group, before a scene above', () => {
    expect(order(apply(make(), 's2', 'c1', 's1'), 'c1')).toEqual(['s2', 's1']);
  });
  it('moves within a group, before a scene below (index shifts after removal)', () => {
    const b: BinderNode[] = [f('c', 'chapter', [s('a'), s('b'), s('d')])];
    const g = (x: BinderNode[]) => (x[0] as Extract<BinderNode, { type: 'folder' }>).children.map((n) => n.id);
    expect(g(apply(b, 'a', 'c', 'd'))).toEqual(['b', 'a', 'd']);
    expect(g(apply(b, 'a', 'c', null))).toEqual(['b', 'd', 'a']);
    expect(g(apply(b, 'd', 'c', 'a'))).toEqual(['d', 'a', 'b']);
  });
  it('moves across groups to first place and last place', () => {
    expect(order(apply(make(), 's1', 'a1', 's3'), 'a1')).toEqual(['s1', 's3', 's4']);
    expect(order(apply(make(), 's1', 'a1', null), 'a1')).toEqual(['s3', 's4', 's1']);
  });
  it('drops into an empty group', () => {
    expect(dropTarget(make(), 's1', 'c3', null)).toEqual({ parentId: 'c3', index: 0 });
  });
  it('lands in the nested folder when dropped before a scene that sits there', () => {
    expect(dropTarget(make(), 's1', 'a1', 's3')).toEqual({ parentId: 'c2', index: 0 });
    expect(dropTarget(make(), 's1', 'a1', 's4')).toEqual({ parentId: 'a1', index: 1 });
  });
  it('drops at the end of a group right after its last scene, even in a nested folder', () => {
    const b: BinderNode[] = [f('a', 'act', [s('x'), f('c', 'chapter', [s('y')])]), s('z')];
    expect(dropTarget(b, 'z', 'a', null)).toEqual({ parentId: 'c', index: 1 });
  });
  it('“No chapter”: before X goes to X’s root index, the end goes after the last root scene', () => {
    expect(dropTarget(make(), 's1', null, 's5')).toEqual({ parentId: null, index: 4 });
    expect(dropTarget(make(), 's1', null, 's0')).toEqual({ parentId: null, index: 0 });
    expect(dropTarget(make(), 's1', null, null)).toEqual({ parentId: null, index: 5 });
  });
  it('moves a loose scene into a chapter and a chapter scene out to “No chapter”', () => {
    expect(order(apply(make(), 's0', 'c1', 's2'), 'c1')).toEqual(['s1', 's0', 's2']);
    expect(order(apply(make(), 's1', null, 's0'), null)).toEqual(['s1', 's0', 's5']);
  });
  it('is a no-op when dropped on its own place', () => {
    const b = make();
    expect(dropTarget(b, 's1', 'c1', 's1')).toEqual({ parentId: 'c1', index: 0 });
    expect(dropTarget(b, 's1', 'c1', 's2')).toEqual({ parentId: 'c1', index: 0 });
    expect(dropTarget(b, 's2', 'c1', null)).toEqual({ parentId: 'c1', index: 1 });
    expect(dropTarget(b, 's5', null, null)).toEqual({ parentId: null, index: 4 });
    expect(apply(b, 's1', 'c1', 's2')).toEqual(b);
  });
  it('is a no-op for the only scene of its group', () => {
    const b: BinderNode[] = [f('c', 'chapter', [f('n', 'chapter', []), s('a')])];
    expect(dropTarget(b, 'a', 'c', null)).toEqual({ parentId: 'c', index: 1 });
  });
  it('never loses or doubles a scene, whatever the move', () => {
    const b = make();
    const ids = sceneIds(b).sort();
    for (const id of ids) {
      for (const group of [null, 'c1', 'a1', 'c3']) {
        const befores: (string | null)[] = [null, ...ids.filter((x) => x !== id)];
        for (const before of befores) {
          if (before !== null && !order(b, group).includes(before)) continue;
          expect(sceneIds(apply(b, id, group, before)).sort()).toEqual(ids);
        }
      }
    }
  });
});

describe('positionInGroup', () => {
  it('gives the group and the 1-based place of a scene', () => {
    expect(positionInGroup(make(), index, 's4')).toEqual({ position: 2, group: 'Act 1 · A1' });
    expect(positionInGroup(make(), index, 's5')).toEqual({ position: 2, group: 'No chapter' });
    expect(positionInGroup(make(), index, 'nope')).toBeNull();
  });
});

describe('groupLabel', () => {
  it('adds the level and number so same-titled chapters differ', () => {
    const g = corkGroups([f('x', 'chapter', [s('a')]), f('y', 'chapter', [s('b')])].map((n) => ({ ...n, title: 'Untitled chapter' }) as BinderNode), [entry('a'), entry('b')]);
    expect(g.map(groupLabel)).toEqual(['Chapter 1 · Untitled chapter', 'Chapter 2 · Untitled chapter']);
    expect(groupLabel(corkGroups(make(), index)[0]!)).toBe('No chapter');
  });
});

describe('dropFromOver', () => {
  const g = corkGroups(make(), index);
  const key = (id: string) => groupKey(g.find((x) => x.folderId === id)!);
  it('over a card above in the same group: before it', () => {
    expect(dropFromOver(g, 's2', 's1')).toEqual({ groupFolderId: 'c1', before: 's1' });
  });
  it('over a card below in the same group: after it', () => {
    expect(dropFromOver(g, 's1', 's2')).toEqual({ groupFolderId: 'c1', before: null });
    expect(dropFromOver(g, 's3', 's4')).toEqual({ groupFolderId: 'a1', before: null });
    expect(dropFromOver(g, 's0', 's5')).toEqual({ groupFolderId: null, before: null });
  });
  it('over a card in another group: before it', () => {
    expect(dropFromOver(g, 's1', 's3')).toEqual({ groupFolderId: 'a1', before: 's3' });
    expect(dropFromOver(g, 's1', 's5')).toEqual({ groupFolderId: null, before: 's5' });
  });
  it('over a group’s blank area: at its end, including an empty group', () => {
    expect(dropFromOver(g, 's1', key('a1'))).toEqual({ groupFolderId: 'a1', before: null });
    expect(dropFromOver(g, 's1', key('c3'))).toEqual({ groupFolderId: 'c3', before: null });
  });
  it('moves nothing over itself or over something unknown', () => {
    expect(dropFromOver(g, 's1', 's1')).toBeNull();
    expect(dropFromOver(g, 's1', 'nope')).toBeNull();
    expect(dropFromOver(g, 's1', 'group:gone')).toBeNull();
  });
  it('lands the same as the tree says, across every pair', () => {
    const ids = g.flatMap((x) => x.scenes.map((sc) => sc.id));
    for (const a of ids) for (const o of [...ids, ...g.map(groupKey)]) {
      const d = dropFromOver(g, a, o);
      if (!d) continue;
      const t = dropTarget(make(), a, d.groupFolderId, d.before);
      expect(sceneIds(moveNode(make(), a, t.parentId, t.index)).sort()).toEqual([...ids].sort());
    }
  });
});

describe('sections and note pages on the corkboard', () => {
  const sec = (id: string, children: BinderNode[]): BinderNode => ({ id, type: 'folder', title: id.toUpperCase(), level: 'section', children });
  const book = (): BinderNode[] => [
    f('c1', 'chapter', [s('a'), s('note1'), sec('sx', [s('b'), s('c')]), s('d')]),
    s('note2'),
  ];
  const rows = ['a', 'note1', 'b', 'c', 'd', 'note2'].map((id) =>
    entry(id, 10, id.startsWith('note') ? { page: 'note' } : {}),
  );

  it('a section’s scenes stay in their chapter’s group, numbered 1.2.1 style, the section sharing the chapter’s one sequence and named by their section', () => {
    const g = corkGroups(book(), rows);
    expect(g.map((x) => x.folderId)).toEqual(['c1']);
    expect(g[0]!.scenes.map((x) => [x.id, x.number, x.section])).toEqual([
      ['a', '1.1', null],
      ['b', '1.2.1', 'Section 1.2 · SX'],
      ['c', '1.2.2', 'Section 1.2 · SX'],
      ['d', '1.3', null],
    ]);
  });

  it('note pages are not cards, not in the words, not in the count, and use up no number', () => {
    const [g] = corkGroups(book(), rows);
    expect(g!.scenes.some((x) => x.id.startsWith('note'))).toBe(false);
    expect(g!.words).toBe(40);
    expect(groupHeading(g!)).toBe('Chapter 1 · C1 · 4 scenes · 40 words');
  });

  it('a book with only a loose note page has no “No chapter” group', () => {
    const g = corkGroups([s('note2')], [entry('note2', 5, { page: 'note' })]);
    expect(g).toEqual([]);
  });

  it('“k of n complete” counts the book’s scenes only', () => {
    const marked = rows.map((r) => ({ ...r, done: true }));
    expect(groupHeading(corkGroups(book(), marked)[0]!)).toContain('4 of 4 complete');
  });

  it('a section that is a top-level group is labelled “Section 1”', () => {
    const g = corkGroups([sec('sx', [s('a')])], [entry('a')]);
    expect(g[0]!.label).toBe('Section 1');
  });

  it('dropping at the end of a chapter whose last scene is in a section lands inside that section', () => {
    const t: BinderNode[] = [f('c1', 'chapter', [s('a'), sec('sx', [s('b'), s('c')])])];
    expect(dropTarget(t, 'a', 'c1', null)).toEqual({ parentId: 'sx', index: 2 });
  });

  it('dropTarget ignores note pages: the end of a group is after its last scene', () => {
    const t: BinderNode[] = [f('c1', 'chapter', [s('a'), s('b'), s('note1')])];
    const notes = new Set(['note1']);
    expect(dropTarget(t, 'a', 'c1', null, notes)).toEqual({ parentId: 'c1', index: 1 });
    // b is already the last scene of the group: the drop is where it already is.
    expect(dropTarget(t, 'b', 'c1', null, notes)).toEqual({ parentId: 'c1', index: 1 });
    expect(dropTarget(t, 'b', 'c1', null)).toEqual({ parentId: 'c1', index: 2 });
  });
});

describe('a folder of note pages only on the corkboard', () => {
  it('has no number in its heading and shifts none', () => {
    const t: BinderNode[] = [
      { id: 'r', type: 'folder', title: 'Research', level: 'chapter', children: [s('n1')] },
      f('c1', 'chapter', [s('a')]),
    ];
    const g = corkGroups(t, [entry('n1', 3, { page: 'note' }), entry('a', 2)]);
    expect(g.map((x) => [x.title, x.label])).toEqual([['Research', ''], ['C1', 'Chapter 1']]);
    expect(groupHeading(g[0]!)).toBe('Research · 0 scenes · outline only');
    expect(g[1]!.scenes[0]!.number).toBe('1.1');
  });
});
