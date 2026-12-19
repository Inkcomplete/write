// The open book as the notes see it (src/notes/place.ts `BookShape`): its binder, scene index,
// story bible and plot lines from the book's state, its storyline board once read (src/app/usePlot.ts),
// and the ids of its files under trash/. Every
// screen that names a note's target or works out where a note belongs reads it here.
import { useEffect, useMemo, useState } from 'react';
import { getStore } from './store';
import { useProject } from './useProject';
import { usePlot } from './usePlot';
import type { Plot } from '../plot/model';
import { splitBookPath } from '../project/paths';
import type { BookShape } from '../notes/place';

/** The ids of the files under trash/ among a book's paths (scenes and entries keep their id there). */
export function trashedIds(paths: readonly string[]): Set<string> {
  const ids = new Set<string>();
  for (const path of paths) {
    const p = splitBookPath(path);
    if (p?.area === 'trash') ids.add(p.id);
  }
  return ids;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The open book's shape as it is this moment, for naming a target (`onText`, `describeTarget`)
 * when a note is added or attached. Its trash ids are left empty: naming never needs them.
 */
export function bookShapeNow(): BookShape {
  const { manifest, index, bible } = useProject.getState();
  return { binder: manifest?.binder ?? [], index, bible, plotLines: manifest?.plotLines ?? [], trashed: NONE, plot: boardOf(manifest?.id ?? null, usePlot.getState()) };
}

/** The board read for `projectId`, or null while it is not (another book's, or not read yet). */
function boardOf(projectId: string | null, s: { projectId: string | null; loaded: string; plot: Plot }): Plot | null {
  return projectId !== null && s.projectId === projectId && s.loaded === 'ready' ? s.plot : null;
}

/**
 * The open book's shape. The trash ids are read again from the book's file paths whenever its
 * binder, scene index or story bible change (trashing, restoring and sync all change one of them).
 */
export function useBookShape(projectId: string): BookShape {
  const manifest = useProject((s) => s.manifest);
  const index = useProject((s) => s.index);
  const bible = useProject((s) => s.bible);
  const plotFor = usePlot((s) => s.projectId);
  const plotLoaded = usePlot((s) => s.loaded);
  const plotRead = usePlot((s) => s.plot);
  const plot = boardOf(projectId, { projectId: plotFor, loaded: plotLoaded, plot: plotRead });
  const [trashed, setTrashed] = useState<{ projectId: string; ids: ReadonlySet<string> } | null>(null);

  useEffect(() => {
    let live = true;
    getStore()
      .filePaths(projectId)
      .then((paths) => {
        if (!live) return;
        const ids = trashedIds(paths);
        setTrashed((had) =>
          had && had.projectId === projectId && had.ids.size === ids.size && [...ids].every((id) => had.ids.has(id)) ? had : { projectId, ids },
        );
      })
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId, manifest, index, bible]);

  const ids = trashed?.projectId === projectId ? trashed.ids : NONE;
  return useMemo(
    () => ({ binder: manifest?.binder ?? [], index, bible, plotLines: manifest?.plotLines ?? [], trashed: ids, plot }),
    [manifest, index, bible, ids, plot],
  );
}
