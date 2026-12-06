import { describe, expect, it } from 'vitest';
import type { BinderNode, Manifest } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { createManifest, cellKey } from './manifest';
import { gapStarts, plotGaps, plotRows } from './plotGrid';

const s = (id: string): BinderNode => ({ id, type: 'scene' });
const entry = (id: string, title = `T-${id}`): SceneIndexEntry =>
  ({ id, title, synopsis: '', status: 'outline', pov: '', words: 0 });

function book(extra: Partial<Manifest> = {}): Manifest {
  return {
    ...createManifest('Book', 'novel'),
    binder: [
      s('s0'),
      { id: 'c1', type: 'folder', title: 'One', level: 'chapter', children: [s('s1'), s('s2')] },
      { id: 'c2', type: 'folder', title: 'Two', level: 'chapter', children: [s('s3')] },
    ],
    plotLines: [
      { id: 'p1', title: 'Debt' },
      { id: 'p2', title: 'Romance' },
    ],
    ...extra,
  };
}
const index = ['s0', 's1', 's2', 's3', 'gone'].map((id) => entry(id));

describe('plotRows', () => {
  it('lists scenes in manuscript order with their numbers', () => {
    const rows = plotRows(book(), index);
    expect(rows.map((r) => [r.sceneId, r.number, r.title])).toEqual([
      ['s0', '1', 'T-s0'],
      ['s1', '1.1', 'T-s1'],
      ['s2', '1.2', 'T-s2'],
      ['s3', '2.1', 'T-s3'],
    ]);
  });

  it('carries each scene’s labels and complete mark', () => {
    const marked = index.map((e) => (e.id === 's1' ? { ...e, labels: ['rework'], done: true } : e));
    const rows = plotRows(book(), marked);
    expect(rows[1]).toMatchObject({ labels: ['rework'], done: true });
    expect(rows[0]).toMatchObject({ labels: [], done: false });
  });

  it('gives each scene a cell per plot line, empty when there is no note', () => {
    const m = book({ cells: { [cellKey('s1', 'p2')]: 'Kiss at the ford.' } });
    const rows = plotRows(m, index);
    expect(rows[1]!.cells).toEqual({ p1: '', p2: 'Kiss at the ford.' });
    expect(rows[0]!.cells).toEqual({ p1: '', p2: '' });
  });

  it('never shows notes of scenes that are in the trash or gone, or of plot lines that are gone', () => {
    const m = book({
      cells: {
        [cellKey('trashed', 'p1')]: 'Hidden.',
        [cellKey('s1', 'nope')]: 'Orphan line.',
        'not a key': 'Odd.',
        [cellKey('s2', 'p1')]: 'Shown.',
      },
      beats: { trashed: 'set-up', s1: 'set-up' },
    });
    const rows = plotRows(m, index);
    expect(rows.map((r) => r.sceneId)).toEqual(['s0', 's1', 's2', 's3']);
    expect(rows.find((r) => r.sceneId === 's2')!.cells.p1).toBe('Shown.');
    expect(rows.every((r) => !('nope' in r.cells))).toBe(true);
  });

  it('carries each scene’s beat, or null', () => {
    const rows = plotRows(book({ beats: { s2: 'midpoint' } }), index);
    expect(rows.map((r) => r.beatId)).toEqual([null, null, 'midpoint', null]);
  });

  it('names an untitled scene, and skips a binder scene with no index row', () => {
    const rows = plotRows(book(), [entry('s0', ''), entry('s1'), entry('s3')]);
    expect(rows.map((r) => r.sceneId)).toEqual(['s0', 's1', 's3']);
    expect(rows[0]!.title).toBe('Untitled scene');
  });

  it('has no rows and no cells for an empty book', () => {
    expect(plotRows({ ...book(), binder: [] }, [])).toEqual([]);
  });
});

describe('plotRows and note pages', () => {
  it('leaves note pages out, and numbers the rest as if they were not there', () => {
    const rows = plotRows(book(), ['s0', 's1', 's2', 's3'].map((id) => (id === 's1' ? { ...entry(id), page: 'note' as const } : entry(id))));
    expect(rows.map((r) => [r.sceneId, r.number])).toEqual([['s0', '1'], ['s2', '1.1'], ['s3', '2.1']]);
  });

  it('numbers a scene in a section 1.1.1', () => {
    const m = book({
      binder: [{ id: 'c1', type: 'folder', title: 'One', level: 'chapter', children: [{ id: 'x', type: 'folder', title: 'X', level: 'section', children: [s('s1')] }] }],
    });
    expect(plotRows(m, [entry('s1')])[0]!.number).toBe('1.1.1');
  });
});

describe('plotGaps and note pages', () => {
  it('a note page in the middle of a quiet stretch neither breaks nor lengthens it', () => {
    const t: Pick<Manifest, 'binder' | 'plotLines' | 'cells' | 'beats'> = {
      binder: ['a', 'n', 'b', 'c', 'd'].map(s),
      plotLines: [{ id: 'p1', title: 'Debt' }],
      cells: { [cellKey('a', 'p1')]: 'Owes.', [cellKey('n', 'p1')]: 'A note page note.' },
      beats: {},
    };
    const rows = plotRows(t, ['a', 'n', 'b', 'c', 'd'].map((id) => (id === 'n' ? { ...entry(id), page: 'note' as const } : entry(id))));
    expect(rows.map((r) => r.sceneId)).toEqual(['a', 'b', 'c', 'd']);
    const gaps = plotGaps(rows, t.plotLines);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ fromSceneId: 'b', toSceneId: 'd', count: 3, toEnd: true });
  });
});

describe('plotGaps', () => {
  const lines = [{ id: 'p1', title: 'Debt' }];
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  const make = (noted: number[], n = 8) => {
    const m: Manifest = {
      ...createManifest('Book', 'novel'),
      binder: ids(n).map(s),
      plotLines: lines,
      cells: Object.fromEntries(noted.map((i) => [cellKey(`s${i}`, 'p1'), 'x'])),
    };
    return plotRows(m, ids(n).map((id) => entry(id)));
  };

  it('reports nothing for a line with no notes at all', () => {
    expect(plotGaps(make([]), lines)).toEqual([]);
  });
  it('reports nothing for one note followed by too short a run, and ignores the run before it', () => {
    expect(plotGaps(make([5], 7), lines)).toEqual([]);
  });
  it('reports a run after a single note that reaches the end', () => {
    expect(plotGaps(make([1]), lines)).toEqual([
      { plotLineId: 'p1', title: 'Debt', fromSceneId: 's2', toSceneId: 's7', count: 6, toEnd: true, lastSceneId: 's1' },
    ]);
  });
  it('reports nothing when notes are at both ends and the middle is short', () => {
    expect(plotGaps(make([0, 3, 4, 7]), lines)).toEqual([]);
  });
  it('reports a middle run at both ends noted, not toEnd', () => {
    expect(plotGaps(make([0, 5]), lines)).toEqual([
      { plotLineId: 'p1', title: 'Debt', fromSceneId: 's1', toSceneId: 's4', count: 4, toEnd: false, lastSceneId: 's0' },
    ]);
  });
  it('counts a run of exactly three as a gap and two as not', () => {
    expect(plotGaps(make([0, 4], 5), lines).map((g) => g.count)).toEqual([3]);
    expect(plotGaps(make([0, 3], 4), lines)).toEqual([]);
  });
  it('at the end of the book, a trailing run of exactly three is toEnd and exactly two is not a gap', () => {
    expect(plotGaps(make([0], 4), lines).map((g) => [g.count, g.toEnd])).toEqual([[3, true]]);
    expect(plotGaps(make([0], 3), lines)).toEqual([]);
  });
  it('names the first cell of each gap with its length', () => {
    const rows = make([0, 5]);
    expect([...gapStarts(plotGaps(rows, lines))]).toEqual([[cellKey('s1', 'p1'), 4]]);
  });
  it('reports several gaps in one line', () => {
    expect(plotGaps(make([0, 4, 8], 12), lines).map((g) => [g.fromSceneId, g.toSceneId, g.toEnd])).toEqual([
      ['s1', 's3', false],
      ['s5', 's7', false],
      ['s9', 's11', true],
    ]);
  });
  it('respects a different minimum', () => {
    expect(plotGaps(make([0, 3], 4), lines, 2).map((g) => g.count)).toEqual([2]);
  });
  it('treats blank text as empty', () => {
    const rows = make([0, 4], 5);
    rows[2]!.cells.p1 = '   ';
    expect(plotGaps(rows, lines).map((g) => g.count)).toEqual([3]);
    rows[1]!.cells.p1 = 'y';
    expect(plotGaps(rows, lines)).toEqual([]);
  });
  it('ignores scenes in the trash or off the binder', () => {
    const m: Manifest = {
      ...createManifest('Book', 'novel'),
      binder: [s('s0'), s('s1'), s('s2'), s('s3')],
      trash: [s('t1'), s('t2')],
      plotLines: lines,
      cells: { [cellKey('s0', 'p1')]: 'x', [cellKey('t1', 'p1')]: 'x', [cellKey('t2', 'p1')]: 'x' },
    } as Manifest;
    const rows = plotRows(m, ['s0', 's1', 's2', 's3', 't1', 't2', 'gone'].map((id) => entry(id)));
    expect(plotGaps(rows, lines).map((g) => [g.fromSceneId, g.toSceneId, g.count])).toEqual([['s1', 's3', 3]]);
  });
  it('reports nothing in a book with one scene, or two', () => {
    expect(plotGaps(make([0], 1), lines)).toEqual([]);
    expect(plotGaps(make([0], 2), lines, 1)).toEqual([]);
  });
});
