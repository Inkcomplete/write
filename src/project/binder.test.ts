import { describe, expect, it } from 'vitest';
import type { BinderNode } from './types';
import { bookScenes, findNode, insertNode, moveNode, removeNode, sceneIds, sceneNumber, formatSceneNumber, folderNumber, scenePositionLabel, updateFolder, formatFolderNumber } from './binder';
import { countWords } from './wordCount';

const s = (id: string): BinderNode => ({ id, type: 'scene' });
const f = (id: string, level: 'act' | 'chapter', children: BinderNode[]): BinderNode =>
  ({ id, type: 'folder', title: id, level, children });
const make = (): BinderNode[] => [
  f('act1', 'act', [f('ch1', 'chapter', [s('s1'), s('s2')]), f('ch2', 'chapter', [s('s3')])]),
  f('act2', 'act', [f('ch3', 'chapter', [s('s4')])]),
  s('s5'),
];
const tree = make();

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

describe('binder', () => {
  it('findNode locates nodes with parent and index', () => {
    expect(findNode(tree, 's2')).toMatchObject({ parentId: 'ch1', index: 1 });
    expect(findNode(tree, 's5')).toMatchObject({ parentId: null, index: 2 });
    expect(findNode(tree, 'nope')).toBeNull();
  });
  it('sceneIds is depth-first', () => expect(sceneIds(tree)).toEqual(['s1', 's2', 's3', 's4', 's5']));
  it('sceneNumber counts chapters across acts', () => {
    expect(sceneNumber(tree, 's2')).toEqual({ chapter: 1, scene: 2 });
    expect(sceneNumber(tree, 's3')).toEqual({ chapter: 2, scene: 1 });
    expect(sceneNumber(tree, 's4')).toEqual({ chapter: 3, scene: 1 });
    expect(sceneNumber(tree, 's5')).toEqual({ chapter: null, scene: 1 });
    expect(sceneNumber(tree, 'nope')).toBeNull();
    expect(sceneNumber(tree, 'ch1')).toBeNull();
  });
  it('moveNode moves between parents', () =>
    expect(sceneIds(moveNode(tree, 's1', 'ch2', 1))).toEqual(['s2', 's3', 's1', 's4', 's5']));
  it('moveNode index is relative to the destination after removal', () => {
    expect(sceneIds(moveNode(tree, 's1', 'ch1', 1))).toEqual(['s2', 's1', 's3', 's4', 's5']);
    expect(sceneIds(moveNode(tree, 's1', null, 0))).toEqual(['s1', 's2', 's3', 's4', 's5']);
  });
  it('moveNode past the end appends', () =>
    expect(sceneIds(moveNode(tree, 's1', 'ch2', 99))).toEqual(['s2', 's3', 's1', 's4', 's5']));
  it('moveNode rejects invalid moves with the same tree', () => {
    expect(moveNode(tree, 'act1', 'ch1', 0)).toBe(tree);
    expect(moveNode(tree, 'act1', 'act1', 0)).toBe(tree);
    expect(moveNode(tree, 's1', 's2', 0)).toBe(tree);
    expect(moveNode(tree, 'nope', 'ch1', 0)).toBe(tree);
    expect(moveNode(tree, 's1', 'nope', 0)).toBe(tree);
  });
  it('removeNode returns the removed subtree', () => {
    const r = removeNode(tree, 'ch1');
    expect(sceneIds([r.removed!])).toEqual(['s1', 's2']);
    expect(sceneIds(r.tree)).toEqual(['s3', 's4', 's5']);
    expect(removeNode(tree, 'nope')).toEqual({ tree, removed: null });
  });
  it('insertNode inserts, appends past the end, and ignores bad parents', () => {
    expect(sceneIds(insertNode(tree, 'ch1', 1, s('new')))).toEqual(['s1', 'new', 's2', 's3', 's4', 's5']);
    expect(sceneIds(insertNode(tree, 'ch1', 99, s('new')))).toEqual(['s1', 's2', 'new', 's3', 's4', 's5']);
    expect(sceneIds(insertNode(tree, null, 0, s('new')))[0]).toBe('new');
    expect(insertNode(tree, 'nope', 0, s('new'))).toBe(tree);
    expect(insertNode(tree, 's1', 0, s('new'))).toBe(tree);
  });
  it('never mutates its input', () => {
    const t = deepFreeze(make());
    expect(() => {
      insertNode(t, 'ch1', 0, s('n'));
      removeNode(t, 'ch1');
      moveNode(t, 's1', 'ch2', 0);
      findNode(t, 's1');
      sceneIds(t);
      sceneNumber(t, 's3');
    }).not.toThrow();
  });
});

describe('countWords', () => {
  it('counts words', () => {
    expect(countWords("Mara's eyes — grey.")).toBe(3);
    expect(countWords('A **well-known** *thing*')).toBe(3);
    expect(countWords('')).toBe(0);
  });
  it('formatSceneNumber writes "<chapter>.<scene>", or "<scene>" outside a chapter', () => {
    expect(formatSceneNumber(tree, 's2')).toBe('1.2');
    expect(formatSceneNumber(tree, 's3')).toBe('2.1');
    expect(formatSceneNumber(tree, 's4')).toBe('3.1');
    expect(formatSceneNumber(tree, 's5')).toBe('1');
    expect(formatSceneNumber(tree, 'nope')).toBeNull();
  });
  it('folderNumber counts folders per level in manuscript order', () => {
    expect(folderNumber(tree, 'act2')).toBe(2);
    expect(folderNumber(tree, 'ch3')).toBe(3);
    expect(folderNumber(tree, 'nope')).toBeNull();
    expect(folderNumber([{ id: 'x', type: 'folder', title: 'x', children: [] }], 'x')).toBeNull();
  });
});

describe('updateFolder', () => {
  const tree = (): BinderNode[] => [
    { id: 'a', type: 'folder', title: 'A', children: [{ id: 'b', type: 'folder', title: 'B', children: [{ id: 's', type: 'scene' }] }] },
    { id: 's2', type: 'scene' },
  ];
  it('changes a nested folder and keeps every other node as it was', () => {
    const before = tree();
    const after = updateFolder(before, 'b', (f) => ({ ...f, done: true }));
    expect(after).not.toBe(before);
    const a = after[0] as Extract<BinderNode, { type: 'folder' }>;
    expect(a.children[0]).toMatchObject({ id: 'b', done: true });
    expect(after[1]).toBe(before[1]);
  });
  it('returns the same tree when nothing changes or the folder is gone', () => {
    const before = tree();
    expect(updateFolder(before, 'b', (f) => f)).toBe(before);
    expect(updateFolder(before, 'gone', (f) => ({ ...f, done: true }))).toBe(before);
  });
});

describe('scenePositionLabel', () => {
  it('names the chapter and scene, or the scene alone outside a chapter', () => {
    const tree: BinderNode[] = [
      { id: 's0', type: 'scene' },
      { id: 'c', type: 'folder', title: 'C', level: 'chapter', children: [{ id: 's1', type: 'scene' }, { id: 's2', type: 'scene' }] },
    ];
    expect(scenePositionLabel(tree, 's2')).toBe('Chapter 1 · Scene 2');
    expect(scenePositionLabel(tree, 's0')).toBe('Scene 1');
    expect(scenePositionLabel(tree, 'gone')).toBeNull();
  });
});

describe('sections and note pages', () => {
  const sec = (id: string, children: BinderNode[]): BinderNode => ({ id, type: 'folder', title: id, level: 'section', children });
  const ch = (id: string, children: BinderNode[]): BinderNode => ({ id, type: 'folder', title: id, level: 'chapter', children });
  const tree: BinderNode[] = [
    ch('c1', [s('a'), s('b')]),
    ch('c2', [s('x'), sec('sa', [s('n1'), s('p'), s('q'), s('r')]), sec('sb', [s('t')]), s('y')]),
  ];
  const notes = new Set(['n1']);

  it('bookScenes: the book’s scenes in reading order, note pages and note-only folders left out (F7)', () => {
    const row = (id: string, page: 'note' | 'text' = 'text') => ({ id, title: '', synopsis: '', status: 'to-write' as const, pov: '', words: 0, page });
    const withNoteFolder: BinderNode[] = [...tree, ch('c3', [s('n2')])];
    expect(bookScenes({ binder: withNoteFolder }, [row('n1', 'note'), row('n2', 'note'), row('a')])).toEqual(['a', 'b', 'x', 'p', 'q', 'r', 't', 'y']);
  });

  it('in a chapter with sections, loose scenes and sections share one sequence (scene, section, scene: 2.1, 2.2, 2.3)', () => {
    expect(formatSceneNumber(tree, 'x', notes)).toBe('2.1');
    expect(formatFolderNumber(tree, 'sa')).toBe('2.2');
    expect(formatSceneNumber(tree, 'r', notes)).toBe('2.2.3');
    expect(formatFolderNumber(tree, 'sb')).toBe('2.3');
    expect(formatSceneNumber(tree, 't', notes)).toBe('2.3.1');
    expect(formatSceneNumber(tree, 'y', notes)).toBe('2.4');
    expect(sceneNumber(tree, 'r', notes)).toEqual({ chapter: 2, sections: [2], scene: 3 });
    expect(sceneNumber(tree, 'a')).toEqual({ chapter: 1, scene: 1 });
  });

  it('a section first in its chapter is 2.1, as before', () => {
    const t: BinderNode[] = [ch('c1', [s('a')]), ch('c2', [sec('sa', [s('p'), s('q')]), s('y')])];
    expect(formatFolderNumber(t, 'sa')).toBe('2.1');
    expect(formatSceneNumber(t, 'q')).toBe('2.1.2');
    expect(formatSceneNumber(t, 'y')).toBe('2.2');
  });

  it('a chapter without sections is numbered scene by scene, unchanged', () => {
    expect(formatSceneNumber(tree, 'b', notes)).toBe('1.2');
  });

  it('a note page has no number and does not use one up', () => {
    expect(formatSceneNumber(tree, 'n1', notes)).toBeNull();
    expect(sceneNumber(tree, 'n1', notes)).toBeNull();
    expect(formatSceneNumber(tree, 'p', notes)).toBe('2.2.1');
    expect(formatSceneNumber(tree, 'p')).toBe('2.2.2');
  });

  it('a note page does not use up a chapter number: a chapter that held only that page is unnumbered', () => {
    const t: BinderNode[] = [ch('c1', [s('a')]), ch('c2', [s('b')])];
    expect(formatSceneNumber(t, 'b', new Set(['a']))).toBe('1.1');
    const u: BinderNode[] = [ch('c1', [s('a'), s('x')]), ch('c2', [s('b')])];
    expect(formatSceneNumber(u, 'b', new Set(['a']))).toBe('2.1');
  });

  it('sections outside a chapter are numbered among their siblings', () => {
    const t: BinderNode[] = [sec('s1', [s('a')]), sec('s2', [s('b')])];
    expect(formatSceneNumber(t, 'b')).toBe('2.1');
  });

  it('a folder whose scenes are all note pages takes no number and shifts none; an empty folder keeps its number', () => {
    const t: BinderNode[] = [ch('research', [s('n1'), s('n2')]), ch('empty', []), ch('c2', [s('a'), sec('sn', [s('n3')]), sec('sr', [s('b')])])];
    const all = new Set(['n1', 'n2', 'n3']);
    expect(formatFolderNumber(t, 'research', all)).toBeNull();
    expect(formatFolderNumber(t, 'empty', all)).toBe('1');
    expect(formatFolderNumber(t, 'c2', all)).toBe('2');
    expect(formatSceneNumber(t, 'a', all)).toBe('2.1');
    expect(formatFolderNumber(t, 'sn', all)).toBeNull();
    expect(formatFolderNumber(t, 'sr', all)).toBe('2.2');
    expect(formatSceneNumber(t, 'b', all)).toBe('2.2.1');
    // Without the note set the folder counts, as any folder.
    expect(formatFolderNumber(t, 'research')).toBe('1');
  });

  it('a folder with a real scene deep inside, besides note pages, is still numbered', () => {
    const t: BinderNode[] = [ch('c1', [s('n1'), ch('inner', [s('a')])])];
    expect(formatFolderNumber(t, 'c1', new Set(['n1']))).toBe('1');
  });

  it('formatFolderNumber: chapters, acts, sections', () => {
    expect(formatFolderNumber(tree, 'c2')).toBe('2');
    expect(formatFolderNumber(tree, 'nope')).toBeNull();
  });

  it('scenePositionLabel names the section as the corkboard does', () => {
    expect(scenePositionLabel(tree, 'r', notes)).toBe('Chapter 2 · Section 2.2 · Scene 3');
    expect(scenePositionLabel(tree, 'y', notes)).toBe('Chapter 2 · Scene 4');
    expect(scenePositionLabel([sec('s1', [s('a')])], 'a')).toBe('Section 1 · Scene 1');
  });

  it('at the top of the book and inside an act, loose scenes and sections also share one sequence', () => {
    const root: BinderNode[] = [s('a'), sec('sx', [s('p'), s('q')]), s('b')];
    expect(formatSceneNumber(root, 'a')).toBe('1');
    expect(formatFolderNumber(root, 'sx')).toBe('2');
    expect(formatSceneNumber(root, 'q')).toBe('2.2');
    expect(formatSceneNumber(root, 'b')).toBe('3');
    const inAct: BinderNode[] = [f('act', 'act', [s('a'), sec('sx', [s('p')]), s('b')])];
    expect(formatSceneNumber(inAct, 'a')).toBe('1');
    expect(formatFolderNumber(inAct, 'sx')).toBe('2');
    expect(formatSceneNumber(inAct, 'p')).toBe('2.1');
    expect(formatSceneNumber(inAct, 'b')).toBe('3');
  });

  it('sceneIds can leave out note pages', () => {
    expect(sceneIds(tree)).toContain('n1');
    expect(sceneIds(tree, notes)).not.toContain('n1');
  });
});
