import { describe, expect, it } from 'vitest';
import { setReg } from '../world/registers';
import { isRemoved, removalSeen } from '../plot/model';
import { newColumn, newHappening, newStoryline, serializePlotRecord } from '../plot/records';
import { setText } from '../plot/textReg';
import type { HappeningRec, PlotRecord, StorylineRec } from '../plot/types';
import { mergePlotRecord } from './mergePlot';

const at = (m: number) => new Date(Date.UTC(2026, 11, 19, 10, m));
const S = 's0000000mira';
const T = 's00000000tov';
const C = 'c00000000001';
const H = 'h00000000001';

const line = (v: StorylineRec): PlotRecord => ({ kind: 'storyline', value: v });
const hap = (v: HappeningRec): PlotRecord => ({ kind: 'happening', value: v });
const remove = <R extends PlotRecord>(r: R, m: number): R => ({ ...r, value: { ...r.value, bin: setReg(r.value.bin, { gone: true, seen: removalSeen(r) }, at(m)) } }) as R;
const same = (a: PlotRecord, b: PlotRecord) => serializePlotRecord(a) === serializePlotRecord(b);

const baseLine = newStoryline(S, 'Mira', 'teal', 1, at(0));
const baseHap = newHappening(H, { title: 'Leaves home', text: 'At dawn.', column: C, rank: 1, storylines: [S] }, at(0));

describe('mergePlotRecord', () => {
  it('an unchanged copy and a changed one: the change, nothing said, the same whichever side', () => {
    const changed = line({ ...baseLine, colour: setReg(baseLine.colour, 'red', at(3)) });
    for (const [l, r] of [[line(baseLine), changed], [changed, line(baseLine)]]) {
      const { merged, clashes } = mergePlotRecord(l!, r!);
      expect(same(merged, changed)).toBe(true);
      expect(clashes).toEqual([]);
    }
  });

  it('different fields changed on each side: both changes', () => {
    const a = line({ ...baseLine, colour: setReg(baseLine.colour, 'red', at(3)) });
    const b = line({ ...baseLine, name: setText(baseLine.name, 'Mira Vell', at(4)) });
    const { merged, clashes } = mergePlotRecord(a, b);
    expect(merged.value).toMatchObject({ colour: { v: 'red' }, name: { v: 'Mira Vell' } });
    expect(clashes).toEqual([]);
    expect(same(mergePlotRecord(b, a).merged, merged)).toBe(true);
  });

  it('renamed on both devices: the later name, said in a sentence', () => {
    const a = line({ ...baseLine, name: setText(baseLine.name, 'Mira Vell', at(4)) });
    const b = line({ ...baseLine, name: setText(baseLine.name, 'Mirabel', at(3)) });
    expect(mergePlotRecord(a, b).clashes).toEqual(['A storyline was renamed on both devices, as “Mira Vell” and as “Mirabel”. It keeps “Mira Vell”.']);
    expect(mergePlotRecord(b, a).merged.value).toMatchObject({ name: { v: 'Mira Vell' } });
  });

  it('a happening changed on both devices keeps both texts, or the longer when one holds the other', () => {
    const a = hap({ ...baseHap, text: setText(baseHap.text, 'At dawn, alone.', at(4)) });
    const b = hap({ ...baseHap, text: setText(baseHap.text, 'In the rain.', at(3)) });
    const both = mergePlotRecord(a, b);
    expect((both.merged.value as HappeningRec).text.v).toBe('In the rain.\n\nAt dawn, alone.');
    expect(both.clashes).toEqual(['The happening “Leaves home” was changed on both devices. It now holds both versions.']);
    const c = hap({ ...baseHap, text: setText(baseHap.text, 'At dawn. Then rain.', at(3)) });
    const longer = mergePlotRecord(hap({ ...baseHap, text: setText(baseHap.text, 'At dawn. Then rain. Then sun.', at(5)) }), c);
    expect((longer.merged.value as HappeningRec).text.v).toBe('At dawn. Then rain. Then sun.');
    expect(longer.clashes).toEqual(['The happening “Leaves home” was changed on both devices. The longer version is kept.']);
  });

  it('a storyline removed on one device and changed on the other comes back, said in a sentence for each side', () => {
    const gone = remove(line(baseLine), 5);
    const renamed = line({ ...baseLine, name: setText(baseLine.name, 'Mira Vell', at(3)) });
    const here = mergePlotRecord(gone, renamed);
    expect(isRemoved(here.merged)).toBe(false);
    expect(here.merged.value).toMatchObject({ name: { v: 'Mira Vell' } });
    expect(here.clashes).toEqual(['Storyline “Mira Vell” was removed on this device but changed on the other, so it was kept.']);
    expect(mergePlotRecord(renamed, gone).clashes).toEqual(['Storyline “Mira Vell” was removed on the other device but changed on this one, so it was kept.']);
  });

  it('a removal of what the remover saw stays removed, and nothing is said', () => {
    const gone = remove(line(baseLine), 5);
    const { merged, clashes } = mergePlotRecord(line(baseLine), gone);
    expect(isRemoved(merged)).toBe(true);
    expect(clashes).toEqual([]);
  });

  it('a column and a happening come back too', () => {
    const c = newColumn(C, 'Opening', 1, at(0));
    const gone = remove({ kind: 'column', value: c } as PlotRecord, 5);
    const moved = { kind: 'column', value: { ...c, name: setText(c.name, 'Opening act', at(4)) } } as PlotRecord;
    expect(mergePlotRecord(gone, moved).clashes).toEqual(['Column “Opening act” was removed on this device but changed on the other, so it was kept.']);
    const hGone = remove(hap(baseHap), 5);
    const hMoved = hap({ ...baseHap, on: { ...baseHap.on, [T]: { v: true, at: at(4).toISOString() } } });
    expect(mergePlotRecord(hMoved, hGone).clashes).toEqual(['The happening “Leaves home” was removed on the other device but changed on this one, so it was kept.']);
  });

  it('removed on both devices, one of them after an edit: stays removed, nothing said (whichever side)', () => {
    const renamedThenGone = remove(hap({ ...baseHap, title: setText(baseHap.title, 'Leaves home at last', at(3)) }), 4);
    const goneThere = remove(hap(baseHap), 6);
    for (const [l, r] of [[renamedThenGone, goneThere], [goneThere, renamedThenGone]]) {
      const { merged, clashes } = mergePlotRecord(l!, r!);
      expect(isRemoved(merged)).toBe(true);
      expect(clashes).toEqual([]);
    }
    expect(same(mergePlotRecord(renamedThenGone, goneThere).merged, mergePlotRecord(goneThere, renamedThenGone).merged)).toBe(true);
    const c = newColumn(C, 'Opening', 1, at(0));
    const colA = remove({ kind: 'column', value: { ...c, name: setText(c.name, 'Prologue', at(2)) } } as PlotRecord, 3);
    const colB = remove({ kind: 'column', value: c } as PlotRecord, 7);
    expect(isRemoved(mergePlotRecord(colA, colB).merged)).toBe(true);
    expect(mergePlotRecord(colB, colA).clashes).toEqual([]);
    const lineA = remove(line({ ...baseLine, colour: setReg(baseLine.colour, 'red', at(2)) }), 3);
    expect(isRemoved(mergePlotRecord(remove(line(baseLine), 9), lineA).merged)).toBe(true);
  });

  it('a removed happening whose place in its cell was renumbered on the other device stays removed, nothing said', () => {
    const gone = remove(hap(baseHap), 5);
    const renumbered = hap({ ...baseHap, cell: setReg(baseHap.cell, { column: C, rank: 3 }, at(6)) });
    const { merged, clashes } = mergePlotRecord(gone, renumbered);
    expect(isRemoved(merged)).toBe(true);
    expect(clashes).toEqual([]);
    // Moved to another column is a change: it comes back.
    const moved = hap({ ...baseHap, cell: setReg(baseHap.cell, { column: 'c00000000002', rank: 1 }, at(6)) });
    expect(isRemoved(mergePlotRecord(gone, moved).merged)).toBe(false);
  });

  it('a removed column or storyline whose order was renumbered on the other device stays removed', () => {
    const c = newColumn(C, 'Opening', 1, at(0));
    const gone = remove({ kind: 'column', value: c } as PlotRecord, 5);
    const reordered = { kind: 'column', value: { ...c, order: setReg(c.order, 3, at(6)) } } as PlotRecord;
    expect(isRemoved(mergePlotRecord(gone, reordered).merged)).toBe(true);
    expect(mergePlotRecord(reordered, gone).clashes).toEqual([]);
    expect(isRemoved(mergePlotRecord(remove(line(baseLine), 5), line({ ...baseLine, order: setReg(baseLine.order, 4, at(6)) })).merged)).toBe(true);
  });

  it('memberships merge per storyline', () => {
    const a = hap({ ...baseHap, on: { ...baseHap.on, [T]: { v: true, at: at(4).toISOString() } } });
    const b = hap({ ...baseHap, on: { [S]: setReg(baseHap.on[S]!, false, at(3)) } });
    const { merged } = mergePlotRecord(a, b);
    expect((merged.value as HappeningRec).on).toEqual({ [S]: { v: false, at: at(3).toISOString() }, [T]: { v: true, at: at(4).toISOString() } });
  });

  it('a key this version does not know, on both sides: the copy changed later gives it', () => {
    const older = line({ ...baseLine, extra: { mood: 'old', a: 1 } });
    const later = line({ ...baseLine, colour: setReg(baseLine.colour, 'red', at(5)), extra: { mood: 'new' } });
    for (const [l, r] of [[older, later], [later, older]]) expect(mergePlotRecord(l!, r!).merged.value.extra).toEqual({ a: 1, mood: 'new' });
  });

  it('keys this version does not know are kept from both sides', () => {
    const a = line({ ...baseLine, extra: { a: 1 } });
    const b = line({ ...baseLine, extra: { b: 2 } });
    expect(mergePlotRecord(a, b).merged.value.extra).toEqual({ a: 1, b: 2 });
  });
});
