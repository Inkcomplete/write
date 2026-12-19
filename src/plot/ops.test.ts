import { describe, expect, it } from 'vitest';
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import { buildPlot, cellOf, plotFromRecords, readPlotRecords, type PlotRecords } from './model';
import {
  PlotError,
  addColumn,
  addHappening,
  addStoryline,
  columnRemoval,
  editHappening,
  linkScene,
  mergeHappenings,
  moveColumn,
  moveHappening,
  moveStoryline,
  placeIn,
  recolourStoryline,
  removeColumn,
  removeHappening,
  removeStoryline,
  renameColumn,
  renameStoryline,
  restoreHappening,
  setStorylines,
  splitHappening,
  startStorylineHere,
  storylineRemoval,
  type PlotChange,
} from './ops';
import { serializePlotRecord } from './records';
import type { PlotRecord } from './types';

let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 19, 10, 0, clock++));
let ids = 0;
const nextId = () => `n${String(ids++).padStart(11, '0')}`;

/** A tiny store: the files of a board, changed by each op's writes. */
class Board {
  files = new Map<string, string>();
  get rec(): PlotRecords {
    return readPlotRecords([...this.files].map(([path, text]) => ({ path, text })));
  }
  get plot() {
    return plotFromRecords(this.rec);
  }
  apply<T>(change: PlotChange<T>): T {
    for (const w of change.writes) this.files.set(pathOf(w), serializePlotRecord(w));
    return change.result;
  }
  run<T>(op: (rec: PlotRecords, now: Date, newId: () => string) => PlotChange<T>): T {
    return this.apply(op(this.rec, now(), nextId));
  }
}
const pathOf = (w: PlotRecord) => (w.kind === 'column' ? columnPath(w.value.id) : w.kind === 'storyline' ? storylinePath(w.value.id) : happeningPath(w.value.id));
const problem = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof PlotError) return e.problem;
    throw e;
  }
  return 'none';
};

/** Opening, The crossing, The siege × Mira, Tov. */
function spec() {
  const b = new Board();
  const [c1, c2, c3] = ['Opening', 'The crossing', 'The siege'].map((name) => b.run((r, t, id) => addColumn(r, { name }, t, id)));
  const [mira, tov] = ['Mira', 'Tov'].map((name) => b.run((r, t, id) => addStoryline(r, { name }, t, id)));
  return { b, c1: c1!, c2: c2!, c3: c3!, mira: mira!, tov: tov! };
}
const add = (b: Board, columnId: string, storylineId: string, title: string, extra: { text?: string; index?: number; sceneId?: string } = {}) =>
  b.run((r, t, id) => addHappening(r, { columnId, storylineId, title, ...extra }, t, id));
const titles = (b: Board, s: string, c: string) => cellOf(b.plot, s, c).map((h) => h.title);

describe('placeIn', () => {
  it('between neighbours, before the first, after the last, or numbered again when there is no room', () => {
    const list = [{ id: 'a', order: 1 }, { id: 'b', order: 2 }];
    expect(placeIn(list, 'x', 1)).toEqual([{ id: 'x', order: 1.5 }]);
    expect(placeIn(list, 'x', 0)).toEqual([{ id: 'x', order: 0 }]);
    expect(placeIn(list, 'x', 9)).toEqual([{ id: 'x', order: 3 }]);
    expect(placeIn([], 'x', 0)).toEqual([{ id: 'x', order: 1 }]);
    expect(placeIn([{ id: 'a', order: 1 }, { id: 'b', order: 1 }], 'x', 1)).toEqual([{ id: 'x', order: 2 }, { id: 'b', order: 3 }]);
  });
});

describe('columns', () => {
  it('add (an empty name is Column N), rename, reorder', () => {
    const { b, c1, c3 } = spec();
    const c4 = b.run((r, t, id) => addColumn(r, { name: '  ' }, t, id));
    expect(b.plot.columns.map((c) => c.name)).toEqual(['Opening', 'The crossing', 'The siege', 'Column 4']);
    b.run((r, t, id) => addColumn(r, { name: 'Prologue', index: 0 }, t, id));
    expect(b.plot.columns[0]!.name).toBe('Prologue');
    b.run((r, t) => renameColumn(r, c4, ' The end ', t));
    b.run((r, t) => moveColumn(r, c3, 1, t));
    expect(b.plot.columns.map((c) => c.name)).toEqual(['Prologue', 'The siege', 'Opening', 'The crossing', 'The end']);
    expect(b.run((r, t) => renameColumn(r, c1, '', t))).toBe(false);
    expect(problem(() => b.run((r, t) => renameColumn(r, c1, 'x'.repeat(201), t)))).toBe('name-too-long');
    expect(problem(() => b.run((r, t) => renameColumn(r, 'nope00000000', 'x', t)))).toBe('not-found');
  });

  it('removing one with happenings moves them to the column before; the first column’s go to the one after, before its own', () => {
    const { b, c1, c2, c3, mira, tov } = spec();
    add(b, c2, mira, 'Travel');
    add(b, c3, mira, 'Returns');
    add(b, c3, tov, 'Goes north');
    expect(columnRemoval(b.plot, c3)).toEqual({ happenings: 2, to: c2, allowed: true });
    expect(b.run((r, t) => removeColumn(r, c3, t))).toEqual({ moved: 2, to: c2 });
    expect(titles(b, mira, c2)).toEqual(['Travel', 'Returns']);
    expect(titles(b, tov, c2)).toEqual(['Goes north']);
    add(b, c1, mira, 'Leaves home');
    expect(b.run((r, t) => removeColumn(r, c1, t))).toEqual({ moved: 1, to: c2 });
    expect(titles(b, mira, c2)).toEqual(['Leaves home', 'Travel', 'Returns']);
    expect(b.plot.columns.map((c) => c.id)).toEqual([c2]);
  });

  it('the last column cannot be removed while it has happenings; an empty one can', () => {
    const { b, c1, c2, c3, mira } = spec();
    b.run((r, t) => removeColumn(r, c3, t));
    b.run((r, t) => removeColumn(r, c2, t));
    add(b, c1, mira, 'Alone');
    expect(columnRemoval(b.plot, c1)).toEqual({ happenings: 1, to: null, allowed: false });
    expect(problem(() => b.run((r, t) => removeColumn(r, c1, t)))).toBe('last-column');
    b.run((r, t) => removeHappening(r, b.plot.cells.get(`${mira}|${c1}`)![0]!, t));
    expect(b.run((r, t) => removeColumn(r, c1, t))).toEqual({ moved: 0, to: null });
    expect(b.plot.columns).toEqual([]);
  });
});

describe('storylines', () => {
  it('add (an empty name is Storyline N, colours in turn), rename, recolour, reorder', () => {
    const { b, mira, tov } = spec();
    expect(b.plot.storylines.map((s) => [s.name, s.colour])).toEqual([['Mira', 'teal'], ['Tov', 'amber']]);
    const s3 = b.run((r, t, id) => addStoryline(r, { name: '' }, t, id));
    expect(b.plot.storylines.at(-1)).toMatchObject({ id: s3, name: 'Storyline 3', colour: 'red' });
    b.run((r, t) => renameStoryline(r, mira, 'Mira Vell', t));
    b.run((r, t) => recolourStoryline(r, tov, 'violet', t));
    expect(problem(() => b.run((r, t) => recolourStoryline(r, tov, 'mauve' as never, t)))).toBe('bad-colour');
    b.run((r, t) => moveStoryline(r, s3, 0, t));
    expect(b.plot.storylines.map((s) => [s.name, s.colour])).toEqual([['Storyline 3', 'red'], ['Mira Vell', 'teal'], ['Tov', 'violet']]);
  });

  it('removing one: its own happenings go with it; one also on another storyline stays there', () => {
    const { b, c1, c2, mira, tov } = spec();
    add(b, c1, mira, 'Leaves home');
    const both = add(b, c2, mira, 'Travel together');
    b.run((r, t) => setStorylines(r, both, [mira, tov], t));
    expect(storylineRemoval(b.plot, mira)).toEqual({ goWith: 1, stay: 1 });
    expect(b.run((r, t) => removeStoryline(r, mira, t))).toEqual({ removed: 1, stayed: 1 });
    expect(b.plot.storylines.map((s) => s.id)).toEqual([tov]);
    expect(b.plot.happenings.get(both)).toMatchObject({ home: tov, storylines: [tov] });
    expect([...b.plot.happenings.values()].map((h) => h.title)).toEqual(['Travel together']);
  });
});

describe('happenings', () => {
  it('add with a title (required, up to 200) and text (up to 2,000), in a cell, in order', () => {
    const { b, c1, mira, tov } = spec();
    add(b, c1, mira, 'Second');
    add(b, c1, mira, 'First', { index: 0 });
    add(b, c1, mira, 'Third', { text: 'x'.repeat(2000) });
    expect(titles(b, mira, c1)).toEqual(['First', 'Second', 'Third']);
    expect(problem(() => add(b, c1, mira, '  '))).toBe('title-required');
    expect(problem(() => add(b, c1, mira, 'x'.repeat(201)))).toBe('title-too-long');
    expect(problem(() => add(b, c1, mira, 'ok', { text: 'x'.repeat(2001) }))).toBe('text-too-long');
    expect(problem(() => add(b, 'nope00000000', tov, 'ok'))).toBe('not-found');
  });

  it('edit; a title or text over the limit is refused unless it is no longer than it is now (a merge may have made it long)', () => {
    const { b, c1, mira } = spec();
    const h = add(b, c1, mira, 'A');
    expect(b.run((r, t) => editHappening(r, h, { title: 'B', text: 'More.' }, t))).toBe(true);
    expect(b.plot.happenings.get(h)).toMatchObject({ title: 'B', text: 'More.' });
    expect(b.run((r, t) => editHappening(r, h, { title: 'B' }, t))).toBe(false);
    expect(problem(() => b.run((r, t) => editHappening(r, h, { title: '' }, t)))).toBe('title-required');
    expect(problem(() => b.run((r, t) => editHappening(r, h, { text: 'x'.repeat(2001) }, t)))).toBe('text-too-long');
  });

  it('move to another cell: to another column, and to another row (off the row it was drawn in, onto the new one)', () => {
    const { b, c1, c2, mira, tov } = spec();
    const a = add(b, c1, mira, 'A');
    add(b, c2, tov, 'B');
    b.run((r, t) => moveHappening(r, a, { columnId: c2, storylineId: tov, index: 0 }, t));
    expect(titles(b, tov, c2)).toEqual(['A', 'B']);
    expect(b.plot.happenings.get(a)!.storylines).toEqual([tov]);
    b.run((r, t) => moveHappening(r, a, { columnId: c2, storylineId: tov, index: 9 }, t));
    expect(titles(b, tov, c2)).toEqual(['B', 'A']);
  });

  it('remove, and restore for Undo', () => {
    const { b, c1, mira } = spec();
    const h = add(b, c1, mira, 'A');
    b.run((r, t) => removeHappening(r, h, t));
    expect(b.plot.happenings.size).toBe(0);
    expect(b.run((r, t) => restoreHappening(r, h, t))).toBe(true);
    expect(b.plot.happenings.get(h)?.title).toBe('A');
    expect(b.run((r, t) => restoreHappening(r, h, t))).toBe(false);
  });

  it('storylines…: at least one, each one shown; the home row stays when kept', () => {
    const { b, c1, mira, tov } = spec();
    const h = add(b, c1, tov, 'A');
    b.run((r, t) => setStorylines(r, h, [mira, tov], t));
    expect(b.plot.happenings.get(h)).toMatchObject({ home: tov, storylines: [tov, mira] });
    b.run((r, t) => setStorylines(r, h, [mira], t));
    expect(b.plot.happenings.get(h)).toMatchObject({ home: mira, storylines: [mira] });
    expect(problem(() => b.run((r, t) => setStorylines(r, h, [], t)))).toBe('no-storyline');
    expect(problem(() => b.run((r, t) => setStorylines(r, h, ['nope00000000'], t)))).toBe('not-found');
  });

  it('merge with another in the same column: one card on both storylines, titles and texts joined, the acted-on scene wins', () => {
    const { b, c1, c2, mira, tov } = spec();
    const a = add(b, c1, mira, 'Leaves home', { text: 'At dawn.', sceneId: 'scene0000001' });
    const d = add(b, c1, tov, 'Deserts', { text: 'At night.', sceneId: 'scene0000002' });
    const far = add(b, c2, tov, 'Far');
    expect(problem(() => b.run((r, t) => mergeHappenings(r, a, far, t)))).toBe('other-column');
    expect(problem(() => b.run((r, t) => mergeHappenings(r, a, a, t)))).toBe('same-happening');
    b.run((r, t) => mergeHappenings(r, a, d, t));
    expect(b.plot.happenings.get(a)).toMatchObject({ title: 'Leaves home / Deserts', text: 'At dawn.\n\nAt night.', home: mira, storylines: [mira, tov], sceneId: 'scene0000001' });
    expect(b.plot.happenings.has(d)).toBe(false);
    expect(b.plot.mergedInto.get(d)).toBe(a);
  });

  it('split apart: one copy per storyline, each in its own row', () => {
    const { b, c1, mira, tov } = spec();
    const s3 = b.run((r, t, id) => addStoryline(r, { name: 'Debt' }, t, id));
    const h = add(b, c1, mira, 'Together', { text: 'Both.', sceneId: 'scene0000001' });
    b.run((r, t) => setStorylines(r, h, [mira, tov, s3], t));
    const copies = b.run((r, t, id) => splitHappening(r, h, t, id));
    expect(copies).toHaveLength(2);
    expect(b.plot.happenings.get(h)!.storylines).toEqual([mira]);
    expect(titles(b, tov, c1)).toEqual(['Together']);
    expect(titles(b, s3, c1)).toEqual(['Together']);
    expect(b.plot.happenings.get(copies[0]!)).toMatchObject({ text: 'Both.', sceneId: 'scene0000001' });
    expect(b.run((r, t, id) => splitHappening(r, h, t, id))).toEqual([]);
  });

  it('start a new storyline here: a new row that is also on this happening', () => {
    const { b, c1, mira } = spec();
    const h = add(b, c1, mira, 'Split off');
    const s = b.run((r, t, id) => startStorylineHere(r, h, 'Tov alone', t, id));
    expect(b.plot.storylines.at(-1)).toMatchObject({ id: s, name: 'Tov alone' });
    expect(b.plot.happenings.get(h)!.storylines).toEqual([mira, s]);
  });

  it('link and unlink a scene', () => {
    const { b, c1, mira } = spec();
    const h = add(b, c1, mira, 'A');
    b.run((r, t) => linkScene(r, h, 'scene0000001', t));
    expect(b.plot.happenings.get(h)!.sceneId).toBe('scene0000001');
    b.run((r, t) => linkScene(r, h, null, t));
    expect(b.plot.happenings.get(h)!.sceneId).toBeNull();
  });

  it('moving a waiting happening keeps it on a storyline that cannot be read', () => {
    const { b, c1, c2, mira, tov } = spec();
    const h = add(b, c1, tov, 'T');
    b.files.set(storylinePath(tov), '{ damaged');
    expect(b.plot.waiting.map((w) => w.id)).toEqual([h]);
    b.run((r, t) => moveHappening(r, h, { columnId: c2, storylineId: mira }, t));
    expect(b.rec.happenings.get(h)!.on[tov]!.v).toBe(true);
    expect(b.plot.happenings.get(h)!.storylines).toEqual([mira]);
  });

  it('a scene id the file could not hold is refused; a text keeps its indentation', () => {
    const { b, c1, mira } = spec();
    const h = add(b, c1, mira, 'A', { text: '\n\n    Indented, as written.\n  ' });
    expect(b.plot.happenings.get(h)!.text).toBe('    Indented, as written.');
    expect(problem(() => linkScene(b.rec, h, 'a scene/with a slash', now()))).toBe('bad-scene');
    expect(problem(() => addHappening(b.rec, { columnId: c1, storylineId: mira, title: 'B', sceneId: '' }, now(), nextId))).toBe('bad-scene');
  });

  it('a waiting happening (its column or storyline cannot be read here) can be moved onto the board or removed', () => {
    const { b, c1, c2, mira, tov } = spec();
    const a = add(b, c1, mira, 'A');
    const z = add(b, c2, tov, 'Z');
    b.files.set(columnPath(c1), '{ damaged');
    expect(b.plot.waiting.map((w) => [w.id, w.title, w.columnMissing, w.storylinesMissing])).toEqual([[a, 'A', true, []]]);
    expect(b.run((r, t) => moveHappening(r, a, { columnId: c2, storylineId: tov, index: 0 }, t))).toBe(true);
    expect(titles(b, tov, c2)).toEqual(['A', 'Z']);
    expect(b.plot.waiting).toEqual([]);
    b.files.set(storylinePath(tov), '{ damaged');
    expect(b.plot.waiting.map((w) => [w.id, w.columnMissing, w.storylinesMissing])).toEqual([[a, false, [tov]], [z, false, [tov]]]);
    b.run((r, t) => removeHappening(r, z, t));
    expect(b.plot.waiting.map((w) => w.id)).toEqual([a]);
    // Not shown and not waiting: still not found.
    expect(problem(() => moveHappening(b.rec, z, { columnId: c2, storylineId: mira }, now()))).toBe('not-found');
  });

  it('a storyline this version cannot read keeps its happenings: storylines… leaves it, removing another keeps them', () => {
    const { b, c1, mira, tov } = spec();
    const h = add(b, c1, mira, 'Both');
    b.run((r, t) => setStorylines(r, h, [mira, tov], t));
    b.files.set(storylinePath(tov), '{ damaged');
    expect(b.plot.happenings.get(h)!.storylines).toEqual([mira]);
    const w = b.run((r, t) => addStoryline(r, { name: 'Wren' }, t, nextId));
    b.run((r, t) => setStorylines(r, h, [w], t));
    expect(b.rec.happenings.get(h)!.on[tov]!.v).toBe(true);
    expect(storylineRemoval(b.plot, w)).toEqual({ goWith: 0, stay: 1 });
    expect(b.run((r, t) => removeStoryline(r, w, t))).toEqual({ removed: 0, stayed: 1 });
    expect(b.plot.waiting.map((x) => [x.id, x.storylines])).toEqual([[h, [tov]]]);
  });

  it('a record this version cannot read is never written over', () => {
    const { b, c1, mira } = spec();
    const h = add(b, c1, mira, 'A');
    b.files.set(happeningPath(h), b.files.get(happeningPath(h))!.replace('"formatVersion": 1', '"formatVersion": 2'));
    expect(problem(() => b.run((r, t) => editHappening(r, h, { title: 'B' }, t)))).toBe('not-found');
    expect(buildPlot([...b.files].map(([path, text]) => ({ path, text }))).newer).toBe(1);
  });
});
