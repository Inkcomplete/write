// How many open notes each thing in the book holds (Tasks 8, 9): binder rows, story bible rows,
// storylines, happenings and corkboard cards show the number with `PostItCount`. A note counts when
// it is open and not in the trash; a note on selected words counts on its scene or entry, like a
// note on the whole of it. Keys are the `target` filter's form (`scene:<id>`, `plotline:<id>`,
// `happening:<id>`). With a storyline board, a note is keyed by where on the board it is
// (src/plot/notes.ts): an old cell's note counts on the happening carried over from the cell, a
// note on a happening merged away on the one it went into.
import { useMemo } from 'react';
import { targetParam } from './router';
import { usePlot } from './usePlot';
import { useNotes } from '../notes/useNotes';
import { compareByTime, type Note } from '../notes/fold';
import type { NoteTarget } from '../notes/types';
import type { Plot } from '../plot/model';
import { plotNoteHome } from '../plot/notes';

/** The key a note on `t` counts under: `targetParam`, or, with a storyline board, its place on the board. */
export function noteKey(t: NoteTarget, plot?: Plot | null): string {
  const home = plot ? plotNoteHome(t, plot) : null;
  if (home?.kind === 'happening') return `happening:${home.id}`;
  if (home?.kind === 'storyline') return `plotline:${home.id}`;
  return targetParam(t);
}

/** A note that is shown where it is attached: open, not in the trash, and not a reply whose note is missing. */
export const isShownOpen = (n: Note): boolean => n.status === 'open' && !n.trashed && !n.missingNote && n.target !== null;

/** Open notes per target, keyed by `targetParam` (anchors aside). */
export function openNoteCounts(notes: readonly Note[], plot?: Plot | null): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of notes) {
    if (!isShownOpen(n)) continue;
    const key = noteKey(n.target!, plot);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The open notes on one target, newest first (by when each was written, then by id). */
export function openNotesOn(notes: readonly Note[], target: NoteTarget, plot?: Plot | null): Note[] {
  const key = noteKey(target, plot);
  return notes
    .filter((n) => isShownOpen(n) && noteKey(n.target!, plot) === key)
    .sort((a, b) => compareByTime(b, a));
}

const NONE: readonly Note[] = [];

/** The open book's notes; none while another book's are still loaded. */
export function useBookNotes(projectId: string): readonly Note[] {
  return useNotes((s) => (s.projectId === projectId ? s.notes : NONE));
}

/** The open book's open-note counts (keyed on its storyline board once read), worked out again only when its notes or board change. */
export function useNoteCounts(projectId: string): ReadonlyMap<string, number> {
  const notes = useBookNotes(projectId);
  const plot = usePlot((s) => (s.projectId === projectId && s.loaded === 'ready' ? s.plot : null));
  return useMemo(() => openNoteCounts(notes, plot), [notes, plot]);
}
