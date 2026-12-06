import type { Manifest, PlotLine } from './types';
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

export interface PlotGap {
  plotLineId: string;
  title: string;
  /** First and last scene of the quiet run. */
  fromSceneId: string;
  toSceneId: string;
  /** Scenes in the run. */
  count: number;
  /** The run reaches the last scene of the book. */
  toEnd: boolean;
  /** The last scene that has a note on this line. */
  lastSceneId: string;
}

/**
 * Runs of `min` or more scenes in a row with no note on a plot line, after the line's first note.
 * A line with no notes at all, and a book of fewer than three scenes, report nothing. Blank text is empty.
 */
export function plotGaps(rows: PlotRow[], plotLines: PlotLine[], min = 3): PlotGap[] {
  if (rows.length < 3) return [];
  const gaps: PlotGap[] = [];
  for (const line of plotLines) {
    const has = rows.map((r) => (r.cells[line.id] ?? '').trim() !== '');
    let last = has.indexOf(true);
    if (last < 0) continue;
    let from = -1;
    for (let i = last + 1; i <= rows.length; i++) {
      if (i < rows.length && !has[i]) {
        if (from < 0) from = i;
        continue;
      }
      if (from >= 0 && i - from >= min) {
        gaps.push({
          plotLineId: line.id,
          title: line.title,
          fromSceneId: rows[from]!.sceneId,
          toSceneId: rows[i - 1]!.sceneId,
          count: i - from,
          toEnd: i === rows.length,
          lastSceneId: rows[last]!.sceneId,
        });
      }
      from = -1;
      last = i;
    }
  }
  return gaps;
}

/** The cellKey of every cell inside a gap, for marking the grid. */
export function gapCellKeys(rows: PlotRow[], gaps: PlotGap[]): Set<string> {
  const keys = new Set<string>();
  for (const g of gaps) {
    const a = rows.findIndex((r) => r.sceneId === g.fromSceneId);
    const b = rows.findIndex((r) => r.sceneId === g.toSceneId);
    for (let i = a; i <= b; i++) keys.add(cellKey(rows[i]!.sceneId, g.plotLineId));
  }
  return keys;
}

/** The first cell of each gap (cellKey), with the gap's length: the one cell that says so to a screen reader. */
export function gapStarts(gaps: PlotGap[]): Map<string, number> {
  const starts = new Map<string, number>();
  for (const g of gaps) starts.set(cellKey(g.fromSceneId, g.plotLineId), g.count);
  return starts;
}
