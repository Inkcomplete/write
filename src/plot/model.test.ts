import { describe, expect, it } from 'vitest';
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import { setReg } from '../world/registers';
import { buildPlot, cellOf, isRemoved, storylineRun } from './model';
import { newColumn, newHappening, newStoryline, serializePlotRecord } from './records';
import { setText } from './textReg';
import type { ColumnRec, HappeningRec, PlotRecord, StorylineRec } from './types';

const at = (m: number) => new Date(Date.UTC(2026, 11, 19, 10, m));
const C1 = 'c00000000001';
const C2 = 'c00000000002';
const C3 = 'c00000000003';
const MIRA = 's0000000mira';
const TOV = 's00000000tov';
const DEBT = 's0000000debt';
const H = (n: number) => `h0000000000${n}`;

const file = (r: PlotRecord) => {
  const path = r.kind === 'column' ? columnPath(r.value.id) : r.kind === 'storyline' ? storylinePath(r.value.id) : happeningPath(r.value.id);
  return { path, text: serializePlotRecord(r) };
};
const col = (c: ColumnRec) => file({ kind: 'column', value: c });
const line = (s: StorylineRec) => file({ kind: 'storyline', value: s });
const hap = (h: HappeningRec) => file({ kind: 'happening', value: h });
const happening = (n: number, column: string, storylines: string[], rank = n, title = `Happening ${n}`) =>
  newHappening(H(n), { title, text: '', column, rank, storylines }, at(0));

/** The board of the spec: three columns, three storylines, Mira and Tov joining in the second column. */
function board() {
  return [
    col(newColumn(C2, 'The crossing', 2, at(0))),
    col(newColumn(C1, 'Opening', 1, at(0))),
    col(newColumn(C3, 'The siege', 3, at(0))),
    line(newStoryline(TOV, 'Tov', 'amber', 2, at(0))),
    line(newStoryline(MIRA, 'Mira', 'teal', 1, at(0))),
    line(newStoryline(DEBT, 'The debt', 'mauve', 3, at(0))),
    hap(happening(1, C1, [MIRA], 1, 'Leaves home')),
    hap(happening(2, C1, [TOV], 1, 'Deserts')),
    hap(happening(3, C2, [MIRA, TOV], 1, 'Travel together')),
    hap(happening(4, C3, [MIRA], 2, 'Returns')),
    hap(happening(5, C3, [TOV], 1, 'Goes north')),
    hap(happening(6, C1, [DEBT], 1, 'Father signs')),
    hap(happening(7, C3, [DEBT], 1, 'Called in')),
  ];
}

describe('buildPlot', () => {
  it('an empty book has no board', () => {
    const p = buildPlot([]);
    expect(p.exists).toBe(false);
    expect(p.columns).toEqual([]);
    expect(p.storylines).toEqual([]);
  });

  it('columns and storylines in order; happenings with their column, storylines (home first), rank and scene', () => {
    const p = buildPlot(board());
    expect(p.exists).toBe(true);
    expect(p.columns.map((c) => c.name)).toEqual(['Opening', 'The crossing', 'The siege']);
    expect(p.storylines.map((s) => [s.name, s.colour])).toEqual([['Mira', 'teal'], ['Tov', 'amber'], ['The debt', 'grey']]);
    expect(p.happenings.get(H(3))).toEqual({ id: H(3), title: 'Travel together', text: '', columnId: C2, home: MIRA, storylines: [MIRA, TOV], rank: 1, sceneId: null });
    // Drawn once, in its home row.
    expect(cellOf(p, MIRA, C2).map((h) => h.id)).toEqual([H(3)]);
    expect(cellOf(p, TOV, C2)).toEqual([]);
    // Each storyline's line runs through its happenings in column order.
    expect(storylineRun(p, MIRA).map((h) => h.id)).toEqual([H(1), H(3), H(4)]);
    expect(storylineRun(p, TOV).map((h) => h.id)).toEqual([H(2), H(3), H(5)]);
  });

  it('within a cell, by rank then id', () => {
    const files = [col(newColumn(C1, 'A', 1, at(0))), line(newStoryline(MIRA, 'Mira', 'teal', 1, at(0))), hap(happening(3, C1, [MIRA], 2)), hap(happening(1, C1, [MIRA], 5)), hap(happening(2, C1, [MIRA], 2))];
    expect(cellOf(buildPlot(files), MIRA, C1).map((h) => h.id)).toEqual([H(2), H(3), H(1)]);
  });

  it('a happening arrives before its column or storyline: it waits, nothing is invented', () => {
    const p = buildPlot([hap(happening(1, C1, [MIRA]))]);
    expect(p.happenings.size).toBe(0);
    expect(p.waiting).toEqual([{ id: H(1), title: 'Happening 1', text: '', columnId: C1, storylines: [MIRA], columnMissing: true, storylinesMissing: [MIRA] }]);
    expect(p.columns).toEqual([]);
  });

  it('a removed happening is not shown; one changed after the remover saw it comes back', () => {
    const h = happening(1, C1, [MIRA]);
    const removed: HappeningRec = { ...h, bin: setReg(h.bin, { gone: true, seen: { title: h.title.at, text: h.text.at, cell: h.cell.at, home: h.home.at, scene: h.scene.at, into: h.into.at, [`on:${MIRA}`]: h.on[MIRA]!.at } }, at(5)) };
    expect(isRemoved({ kind: 'happening', value: removed })).toBe(true);
    const base = [col(newColumn(C1, 'A', 1, at(0))), line(newStoryline(MIRA, 'Mira', 'teal', 1, at(0)))];
    expect(buildPlot([...base, hap(removed)]).happenings.size).toBe(0);
    const changed = { ...removed, title: setText(removed.title, 'Changed elsewhere', at(3)) };
    expect(isRemoved({ kind: 'happening', value: changed })).toBe(false);
    expect(buildPlot([...base, hap(changed)]).happenings.get(H(1))?.title).toBe('Changed elsewhere');
  });

  it('a removed column or storyline that a shown happening is in comes back', () => {
    const c = newColumn(C1, 'A', 1, at(0));
    const s = newStoryline(MIRA, 'Mira', 'teal', 1, at(0));
    const goneC = { ...c, bin: setReg(c.bin, { gone: true, seen: { name: c.name.at, order: c.order.at } }, at(5)) };
    const goneS = { ...s, bin: setReg(s.bin, { gone: true, seen: { name: s.name.at, colour: s.colour.at, order: s.order.at } }, at(5)) };
    expect(buildPlot([col(goneC), line(goneS)]).columns).toEqual([]);
    expect(buildPlot([col(goneC), line(goneS)]).storylines).toEqual([]);
    const p = buildPlot([col(goneC), line(goneS), hap(happening(1, C1, [MIRA]))]);
    expect(p.columns.map((x) => x.id)).toEqual([C1]);
    expect(p.storylines.map((x) => x.id)).toEqual([MIRA]);
  });

  it('a happening taken off every storyline (two devices apart) stays on its home row', () => {
    const h = happening(1, C1, [MIRA, TOV]);
    const off = { ...h, on: { [MIRA]: setReg(h.on[MIRA]!, false, at(2)), [TOV]: setReg(h.on[TOV]!, false, at(3)) } };
    const p = buildPlot([col(newColumn(C1, 'A', 1, at(0))), line(newStoryline(MIRA, 'Mira', 'teal', 1, at(0))), line(newStoryline(TOV, 'Tov', 'red', 2, at(0))), hap(off)]);
    expect(p.happenings.get(H(1))?.storylines).toEqual([MIRA]);
  });

  it('a happening whose home is taken off is drawn in the first of its storylines', () => {
    const h = happening(1, C1, [MIRA, TOV]);
    const moved = { ...h, on: { ...h.on, [MIRA]: setReg(h.on[MIRA]!, false, at(2)) } };
    const p = buildPlot([col(newColumn(C1, 'A', 1, at(0))), line(newStoryline(MIRA, 'Mira', 'teal', 1, at(0))), line(newStoryline(TOV, 'Tov', 'red', 2, at(0))), hap(moved)]);
    expect(p.happenings.get(H(1))).toMatchObject({ home: TOV, storylines: [TOV] });
  });

  it('a merged-away happening points notes at the one it went into', () => {
    const h = happening(2, C1, [MIRA]);
    const merged = { ...h, into: setReg(h.into, H(1), at(5)), bin: setReg(h.bin, { gone: true, seen: { title: h.title.at, text: h.text.at, cell: h.cell.at, home: h.home.at, scene: h.scene.at, into: at(5).toISOString(), [`on:${MIRA}`]: h.on[MIRA]!.at } }, at(5)) };
    const p = buildPlot([col(newColumn(C1, 'A', 1, at(0))), line(newStoryline(MIRA, 'Mira', 'teal', 1, at(0))), hap(happening(1, C1, [MIRA])), hap(merged)]);
    expect(p.happenings.has(H(2))).toBe(false);
    expect(p.mergedInto.get(H(2))).toBe(H(1));
  });

  it('counts records it cannot read, and a later format’s, and builds the rest', () => {
    const p = buildPlot([...board(), { path: columnPath('c0000000000x'), text: 'nope' }, { path: storylinePath('s0000000000x'), text: '{"formatVersion": 9}' }, { path: 'plot/readme.md', text: 'hi' }]);
    expect(p.unreadable).toBe(1);
    expect(p.newer).toBe(1);
    expect(p.columns).toHaveLength(3);
  });

  it('a file that is not a record does not make a board', () => {
    expect(buildPlot([{ path: 'plot/readme.md', text: 'hi' }]).exists).toBe(false);
  });
});
