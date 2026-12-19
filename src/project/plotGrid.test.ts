import { describe, expect, it } from 'vitest';
import type { BinderNode, Manifest } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { createManifest, cellKey } from './manifest';
import { plotRows } from './plotGrid';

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
