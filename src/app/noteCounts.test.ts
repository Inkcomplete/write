// Open-note counts per target (Task 9), with the storyline board: a happening's notes are its own,
// never its storyline's; an old cell note counts on the happening carried over from the cell.
import { describe, expect, it } from 'vitest';
import { noteKey, openNoteCounts, openNotesOn } from './noteCounts';
import { buildPlot } from '../plot/model';
import { carriedHappeningId } from '../plot/carryOver';
import { newColumn, newHappening, newStoryline, serializePlotRecord } from '../plot/records';
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import type { Note } from '../notes/fold';
import type { NoteTarget } from '../notes/types';

const at = new Date(Date.UTC(2026, 11, 19, 10));
const S = 'debtline0001';
const C = 'c00000000001';
const H = carriedHappeningId('scene0000001', S);
const plot = buildPlot([
  { path: columnPath(C), text: serializePlotRecord({ kind: 'column', value: newColumn(C, 'One', 1, at) }) },
  { path: storylinePath(S), text: serializePlotRecord({ kind: 'storyline', value: newStoryline(S, 'Debt', 'teal', 1, at) }) },
  { path: happeningPath(H), text: serializePlotRecord({ kind: 'happening', value: newHappening(H, { title: 'Signs', text: '', column: C, rank: 1, storylines: [S] }, at) }) },
]);
const note = (id: string, target: NoteTarget): Note => ({ id, target, status: 'open', trashed: false, missingNote: false, at: '2026-12-19T10:00:00.000Z' }) as unknown as Note;

describe('note keys with a storyline board', () => {
  it('a storyline, a happening and an old cell each have their own key; a happening never shares its storyline’s', () => {
    expect(noteKey({ kind: 'plotline', id: S }, plot)).toBe(`plotline:${S}`);
    expect(noteKey({ kind: 'plotline', id: S, happening: H }, plot)).toBe(`happening:${H}`);
    expect(noteKey({ kind: 'cell', scene: 'scene0000001', line: S }, plot)).toBe(`happening:${H}`);
    // No board: as before.
    expect(noteKey({ kind: 'cell', scene: 'scene0000001', line: S }, null)).toBe(`cell:scene0000001:${S}`);
  });

  it('counts a storyline’s notes and a happening’s apart', () => {
    const notes = [note('a', { kind: 'plotline', id: S }), note('b', { kind: 'plotline', id: S, happening: H }), note('c', { kind: 'cell', scene: 'scene0000001', line: S })];
    const counts = openNoteCounts(notes, plot);
    expect(counts.get(`plotline:${S}`)).toBe(1);
    expect(counts.get(`happening:${H}`)).toBe(2);
    expect(openNotesOn(notes, { kind: 'plotline', id: S, happening: H }, plot).map((n) => n.id).sort()).toEqual(['b', 'c']);
    expect(openNotesOn(notes, { kind: 'plotline', id: S }, plot).map((n) => n.id)).toEqual(['a']);
  });
});
