// The old plot grid's rows (scenes down, plot lines across), read once to carry the grid over to
// the storyline board (src/plot/carryOver.ts). The grid itself is no longer shown.
import type { Manifest } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { beatsOf, cellKey } from './manifest';
import { formatSceneNumber, sceneIds } from './binder';
import { UNTITLED_SCENE, notePageIds } from './corkboard';

export interface PlotRow {
  sceneId: string;
  /** "2.1", from the binder's one number formatter. */
  number: string;
  title: string;
  /** The scene's label ids and complete mark. */
  labels: string[];
  done: boolean;
  /** The scene's beat, or null. It may not belong to the chosen template. */
  beatId: string | null;
  /** The note for each plot line of the book, '' when there is none. */
  cells: Record<string, string>;
}

/**
 * One row per scene, in manuscript order, found by walking the binder: notes and beats of scenes in
 * the trash or gone are never reached. Only the book's plot lines get a cell, read through cellKey.
 */
export function plotRows(
  manifest: Pick<Manifest, 'binder' | 'plotLines' | 'cells' | 'beats'>,
  index: SceneIndexEntry[],
): PlotRow[] {
  const rows = new Map(index.map((e) => [e.id, e]));
  const notes = notePageIds(index);
  const beats = beatsOf(manifest as Manifest);
  return sceneIds(manifest.binder, notes).flatMap((sceneId) => {
    const row = rows.get(sceneId);
    if (!row) return [];
    return [
      {
        sceneId,
        number: formatSceneNumber(manifest.binder, sceneId, notes) ?? '',
        title: row.title || UNTITLED_SCENE,
        labels: row.labels ?? [],
        done: row.done === true,
        beatId: beats[sceneId] ?? null,
        cells: Object.fromEntries(manifest.plotLines.map((p) => [p.id, manifest.cells[cellKey(sceneId, p.id)] ?? ''])),
      },
    ];
  });
}
