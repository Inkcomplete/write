// How many open notes each thing in the book holds (Tasks 8, 9): binder rows, story bible rows,
// plot cells, plot lines and corkboard cards show the number with `PostItCount`. A note counts when
// it is open and not in the trash; a note on selected words counts on its scene or entry, like a
// note on the whole of it. Keys are the `target` filter's form (`scene:<id>`, `cell:<scene>:<line>`).
import { useMemo } from 'react';
import { targetParam } from './router';
import { useNotes } from '../notes/useNotes';
import type { Note } from '../notes/fold';
import type { NoteTarget } from '../notes/types';

/** A note that is shown where it is attached: open, not in the trash, and not a reply whose note is missing. */
export const isShownOpen = (n: Note): boolean => n.status === 'open' && !n.trashed && !n.missingNote && n.target !== null;

/** Open notes per target, keyed by `targetParam` (anchors aside). */
export function openNoteCounts(notes: readonly Note[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of notes) {
    if (!isShownOpen(n)) continue;
    const key = targetParam(n.target!);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The open notes on one target, newest first (by when each was written, then by id). */
export function openNotesOn(notes: readonly Note[], target: NoteTarget): Note[] {
  const key = targetParam(target);
  return notes
    .filter((n) => isShownOpen(n) && targetParam(n.target!) === key)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

const NONE: readonly Note[] = [];

/** The open book's notes; none while another book's are still loaded. */
export function useBookNotes(projectId: string): readonly Note[] {
  return useNotes((s) => (s.projectId === projectId ? s.notes : NONE));
}

/** The open book's open-note counts, worked out again only when its notes change. */
export function useNoteCounts(projectId: string): ReadonlyMap<string, number> {
  const notes = useBookNotes(projectId);
  return useMemo(() => openNoteCounts(notes), [notes]);
}
