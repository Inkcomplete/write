import { describe, expect, it } from 'vitest';
import type { BinderNode, Manifest } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import { cellKey, createManifest } from '../project/manifest';
import { carriedColumnId, carriedHappeningId, carryOverFiles, derivedId, storylineIdFor } from './carryOver';
import { buildPlot, cellOf, storylineRun } from './model';

const s = (id: string): BinderNode => ({ id, type: 'scene' });
const entry = (id: string, page: 'text' | 'note' = 'text'): SceneIndexEntry => ({ id, title: `T-${id}`, synopsis: '', status: 'outline', pov: '', words: 0, page });

const DEBT = 'debtline0001';
const LOVE = 'p2';
function book(): Manifest {
  return {
    ...createManifest('Book', 'novel'),
    binder: [
      s('scene0000000'),
      { id: 'chapter00001', type: 'folder', title: 'The ford', level: 'chapter', children: [s('scene0000001'), { id: 'section00001', type: 'folder', title: 'Deep', level: 'section', children: [s('scene0000002')] }] },
      { id: 'chapter00002', type: 'folder', title: 'Empty', level: 'chapter', children: [s('scene0000003')] },
      { id: 'chapter00003', type: 'folder', title: '', level: 'chapter', children: [s('scene0000004'), s('notepage0001')] },
    ],
    plotLines: [
      { id: DEBT, title: 'Debt' },
      { id: LOVE, title: 'Romance' },
    ],
    cells: {
      [cellKey('scene0000002', DEBT)]: 'Father signs.\nIn red ink, at night.',
      [cellKey('scene0000001', DEBT)]: 'Debt is named.',
      [cellKey('scene0000000', LOVE)]: 'They meet.',
      [cellKey('scene0000004', LOVE)]: `${'Long '.repeat(60)}\nrest`,
      [cellKey('notepage0001', DEBT)]: 'On a note page: never shown on the grid.',
      [cellKey('trashed00001', DEBT)]: 'Of a scene in the trash.',
      [cellKey('scene0000001', 'goneline0001')]: 'Of a plot line that is gone.',
    },
  };
}
const index = ['scene0000000', 'scene0000001', 'scene0000002', 'scene0000003', 'scene0000004'].map((id) => entry(id)).concat(entry('notepage0001', 'note'));

describe('derived ids', () => {
  it('are app ids, the same every time, different for different keys', () => {
    expect(derivedId('column', 'a')).toMatch(/^[a-z0-9]{12}$/);
    expect(derivedId('column', 'a')).toBe(derivedId('column', 'a'));
    expect(derivedId('column', 'a')).not.toBe(derivedId('column', 'b'));
    expect(derivedId('column', 'a')).not.toBe(derivedId('happening', 'a'));
    expect(storylineIdFor(DEBT)).toBe(DEBT);
    expect(storylineIdFor('p2')).toMatch(/^[a-z0-9]{12}$/);
    expect(carriedHappeningId('scene0000001', DEBT)).toBe(derivedId('happening', cellKey('scene0000001', DEBT)));
  });
});

describe('carryOverFiles', () => {
  it('two independent runs give byte-identical files', () => {
    const a = carryOverFiles(book(), index);
    const b = carryOverFiles(structuredClone(book()), structuredClone(index));
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('plot lines become storylines (same id, title and order); cell notes become happenings; one column per chapter that holds one, then Other', () => {
    const plot = buildPlot(carryOverFiles(book(), index));
    expect(plot.storylines.map((x) => [x.id, x.name])).toEqual([[DEBT, 'Debt'], [storylineIdFor(LOVE), 'Romance']]);
    expect(plot.columns.map((c) => [c.id, c.name])).toEqual([
      [carriedColumnId('chapter00001'), 'The ford'],
      [carriedColumnId('chapter00003'), 'Untitled chapter'],
      [carriedColumnId(null), 'Other'],
    ]);
    const signs = plot.happenings.get(carriedHappeningId('scene0000002', DEBT))!;
    expect(signs).toEqual({
      id: carriedHappeningId('scene0000002', DEBT),
      title: 'Father signs.',
      text: 'Father signs.\nIn red ink, at night.',
      columnId: carriedColumnId('chapter00001'),
      home: DEBT,
      storylines: [DEBT],
      rank: 3,
      sceneId: 'scene0000002',
    });
    // Within a cell, in binder order of the scenes.
    expect(cellOf(plot, DEBT, carriedColumnId('chapter00001')).map((h) => h.sceneId)).toEqual(['scene0000001', 'scene0000002']);
    expect(plot.happenings.get(carriedHappeningId('scene0000004', LOVE))!.title).toBe('Long '.repeat(60).slice(0, 200).trimEnd());
    expect(storylineRun(plot, storylineIdFor(LOVE)).map((h) => h.sceneId)).toEqual(['scene0000004', 'scene0000000']);
    // What the grid never showed is not carried over: a note page's, a trashed scene's, a removed line's.
    expect(plot.happenings.size).toBe(4);
  });

  it('a one-line note of up to 200 characters becomes the title alone; a longer or several-line note is also the text', () => {
    const at = (cells: Record<string, string>) => buildPlot(carryOverFiles({ ...book(), cells }, index));
    const one = at({ [cellKey('scene0000001', DEBT)]: '  Debt is named.  ' }).happenings.get(carriedHappeningId('scene0000001', DEBT))!;
    expect(one).toMatchObject({ title: 'Debt is named.', text: '' });
    const full = 'x'.repeat(200);
    expect(at({ [cellKey('scene0000001', DEBT)]: full }).happenings.get(carriedHappeningId('scene0000001', DEBT))).toMatchObject({ title: full, text: '' });
    const long = 'y'.repeat(201);
    expect(at({ [cellKey('scene0000001', DEBT)]: long }).happenings.get(carriedHappeningId('scene0000001', DEBT))).toMatchObject({ title: 'y'.repeat(200), text: long });
    const two = 'Father signs.\nIn red ink.';
    expect(at({ [cellKey('scene0000001', DEBT)]: two }).happenings.get(carriedHappeningId('scene0000001', DEBT))).toMatchObject({ title: 'Father signs.', text: two });
  });

  it('a book with plot lines and no notes gets its storylines and no columns; one with no plot lines gets nothing', () => {
    const files = carryOverFiles({ ...book(), cells: {} }, index);
    expect(buildPlot(files).storylines).toHaveLength(2);
    expect(buildPlot(files).columns).toEqual([]);
    expect(carryOverFiles({ ...book(), plotLines: [] }, index)).toEqual([]);
  });
});
