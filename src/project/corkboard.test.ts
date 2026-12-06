import { describe, expect, it } from 'vitest';
import type { BinderNode } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { corkGroups, dropTarget, groupHeading, positionInGroup } from './corkboard';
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
    expect(positionInGroup(make(), index, 's4')).toEqual({ position: 2, group: 'A1' });
    expect(positionInGroup(make(), index, 's5')).toEqual({ position: 2, group: 'No chapter' });
    expect(positionInGroup(make(), index, 'nope')).toBeNull();
  });
});
