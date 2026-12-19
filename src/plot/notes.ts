// Notes (Procrastinote) on the storyline board. No note file is ever rewritten for the board: an
// old target is resolved when it is read.
// - A note on an old plot line ({ kind: 'plotline', id }) is on the storyline with that id (the
//   carry-over keeps it: storylineIdFor).
// - A note on an old plot grid cell ({ kind: 'cell', scene, line }) is on the happening carried
//   over from that cell (carriedHappeningId).
// - A new note on a storyline is { kind: 'plotline', id }; a new note on a happening is
//   { kind: 'plotline', id: <its home storyline>, happening: <its id> }. An older build reads that
//   as a note on the plot line (the extra key is not read there), so it still shows the note, on
//   the storyline it was made from; this build reads the happening.
// - A note on a happening merged into another (Merge with…) shows on that one.
import type { NoteTarget } from '../notes/types';
import { carriedHappeningId, storylineIdFor } from './carryOver';
import { happeningFor, type Plot } from './model';

export type PlotNoteHome = { kind: 'storyline'; id: string } | { kind: 'happening'; id: string };

/**
 * What on the board a note's target is: a storyline or a happening (by id; it may be removed:
 * check the board), or null for a target that is not on the board, and for every target while
 * the book has no board (the old grid's rules apply then).
 */
export function plotNoteHome(target: NoteTarget, plot: Plot): PlotNoteHome | null {
  if (!plot.exists) return null;
  if (target.kind === 'plotline') {
    if (target.happening !== undefined) return { kind: 'happening', id: happeningFor(plot, target.happening) ?? target.happening };
    return { kind: 'storyline', id: storylineIdFor(target.id) };
  }
  if (target.kind === 'cell') {
    const id = carriedHappeningId(target.scene, target.line);
    return { kind: 'happening', id: happeningFor(plot, id) ?? id };
  }
  return null;
}

/** The target of a new note on a storyline. */
export function storylineNoteTarget(storylineId: string): NoteTarget {
  return { kind: 'plotline', id: storylineId };
}

/** The target of a new note on a happening shown on the board; null when it is not shown. */
export function happeningNoteTarget(plot: Plot, happeningId: string): NoteTarget | null {
  const h = plot.happenings.get(happeningId);
  return h ? { kind: 'plotline', id: h.home, happening: h.id } : null;
}
