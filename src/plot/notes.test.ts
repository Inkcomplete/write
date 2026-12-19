import { describe, expect, it } from 'vitest';
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import { setReg } from '../world/registers';
import { carriedHappeningId } from './carryOver';
import { buildPlot, stampsOf } from './model';
import { happeningNoteTarget, plotNoteHome, storylineNoteTarget } from './notes';
import { newColumn, newHappening, newStoryline, serializePlotRecord } from './records';
import type { PlotRecord } from './types';

const at = new Date(Date.UTC(2026, 11, 19, 10));
const S = 'debtline0001';
const C = 'c00000000001';
const H = carriedHappeningId('scene0000001', S);
const rec = (r: PlotRecord) => ({
  path: r.kind === 'column' ? columnPath(r.value.id) : r.kind === 'storyline' ? storylinePath(r.value.id) : happeningPath(r.value.id),
  text: serializePlotRecord(r),
});
const h = newHappening(H, { title: 'Signs', text: '', column: C, rank: 1, storylines: [S] }, at);
const files = [rec({ kind: 'column', value: newColumn(C, 'One', 1, at) }), rec({ kind: 'storyline', value: newStoryline(S, 'Debt', 'teal', 1, at) }), rec({ kind: 'happening', value: h })];

describe('plotNoteHome', () => {
  it('no board yet: nothing (the old grid’s rules apply)', () => {
    expect(plotNoteHome({ kind: 'plotline', id: S }, buildPlot([]))).toBeNull();
  });

  it('a note on an old plot line is on the storyline with that id; one on an old cell on the happening carried over from it', () => {
    const plot = buildPlot(files);
    expect(plotNoteHome({ kind: 'plotline', id: S }, plot)).toEqual({ kind: 'storyline', id: S });
    expect(plotNoteHome({ kind: 'cell', scene: 'scene0000001', line: S }, plot)).toEqual({ kind: 'happening', id: H });
    expect(plotNoteHome({ kind: 'scene', id: 'scene0000001' }, plot)).toBeNull();
  });

  it('new notes: on a storyline, and on a happening (a plot line target that names it, so an older build shows it on the storyline)', () => {
    const plot = buildPlot(files);
    expect(storylineNoteTarget(S)).toEqual({ kind: 'plotline', id: S });
    expect(happeningNoteTarget(plot, H)).toEqual({ kind: 'plotline', id: S, happening: H });
    expect(plotNoteHome(happeningNoteTarget(plot, H)!, plot)).toEqual({ kind: 'happening', id: H });
    expect(happeningNoteTarget(plot, 'nope00000000')).toBeNull();
  });

  it('a note on a happening merged away shows on the one it went into', () => {
    const other = newHappening('h00000000002', { title: 'Other', text: '', column: C, rank: 2, storylines: [S] }, at);
    const into = { ...other, into: setReg(other.into, H, at) };
    const gone = { ...into, bin: setReg(into.bin, { gone: true, seen: stampsOf({ kind: 'happening', value: into }) }, new Date(at.getTime() + 1)) };
    const plot = buildPlot([...files, rec({ kind: 'happening', value: gone })]);
    expect(plotNoteHome({ kind: 'plotline', id: S, happening: 'h00000000002' }, plot)).toEqual({ kind: 'happening', id: H });
  });
});
