// Carrying the old plot grid over to the storyline board (spec, Carrying the old grid over), once,
// when a book with plot lines and no board is opened in Plotris:
// - each plot line becomes a storyline with the same id and title, in the same order;
// - each cell note the grid showed becomes a happening on that storyline, linked to its scene: a
//   note of one line of at most 200 characters is its title alone, with no text; any other note is
//   titled by its first line (cut at 200 characters), with the whole note as its text;
// - columns are one per chapter (top-level folder) that holds such a scene, in binder order, titled
//   by the chapter; scenes outside any chapter go to a last column "Other";
// - within a cell, happenings are in binder order of their scenes.
// Deterministic: ids are derived from the old ids and every register is at EPOCH, so two devices
// carrying one book over apart write the same bytes and sync has nothing to resolve. project.json
// is never written: its plot lines and cells stay as they are.
import { isAppId } from '../project/ids';
import { cellKey } from '../project/manifest';
import { columnPath, happeningPath, storylinePath } from '../project/paths';
import { plotRows } from '../project/plotGrid';
import type { BinderNode, Manifest } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import { EPOCH } from '../world/registers';
import { newColumn, newHappening, newStoryline, oneLine, serializePlotRecord } from './records';
import { MAX_HAPPENING_TITLE, STORYLINE_COLOURS } from './types';

/** The title of the column of scenes outside any chapter. */
export const OTHER_COLUMN = 'Other';
/** A chapter with no title gives its column this name. */
export const UNTITLED_CHAPTER = 'Untitled chapter';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A 32-bit FNV-1a hash of `s` (UTF-16 code units), from `seed`. */
function fnv(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** An app id (12 characters a-z0-9) derived from `kind` and `key` alone: the same on every device, for ever. */
export function derivedId(kind: string, key: string): string {
  const text = `${kind}\u0000${key}`;
  let n = (BigInt(fnv(text, 0x811c9dc5)) << 32n) | BigInt(fnv(text, 0x050c5d1f));
  let id = '';
  for (let i = 0; i < 12; i++) {
    id += ALPHABET[Number(n % 36n)];
    n /= 36n;
  }
  return id;
}

/** The storyline a plot line became: the same id, or one derived from it when it is not an app id (a hand-made file). */
export function storylineIdFor(plotLineId: string): string {
  return isAppId(plotLineId) ? plotLineId : derivedId('storyline', plotLineId);
}

/** The happening a cell note (scene × plot line) became. */
export function carriedHappeningId(sceneId: string, plotLineId: string): string {
  return derivedId('happening', cellKey(sceneId, plotLineId));
}

/** The column a chapter (top-level folder) became; null for the column "Other". */
export function carriedColumnId(folderId: string | null): string {
  return derivedId('column', folderId === null ? '' : `folder:${folderId}`);
}

/** Each scene id under a top-level folder → that folder's id and title. */
function chapters(binder: readonly BinderNode[]): Map<string, { id: string; title: string }> {
  const out = new Map<string, { id: string; title: string }>();
  const walk = (nodes: readonly BinderNode[], top: { id: string; title: string }) => {
    for (const n of nodes) {
      if (n.type === 'scene') out.set(n.id, top);
      else walk(n.children, top);
    }
  };
  for (const n of binder) if (n.type === 'folder') walk(n.children, { id: n.id, title: n.title });
  return out;
}

/** The first line of a note, cut at 200 characters. */
function titleOf(note: string): string {
  const first = note.trim().split(/\r\n|[\r\n\u2028\u2029]/)[0] ?? '';
  return oneLine(first.trim(), MAX_HAPPENING_TITLE).trimEnd();
}

/** The happening's text: none when the title holds the whole note (one line of at most 200 characters), else the whole note. */
function textOf(note: string): string {
  return titleOf(note) === note.trim() ? '' : note;
}

/**
 * The board's files for a book's old plot grid: its storylines, columns and happenings, in path
 * order. None for a book with no plot lines. Cells the grid did not show (a scene in the trash or
 * gone, a note page, a plot line that is gone) are not carried over; they stay in project.json.
 */
export function carryOverFiles(manifest: Pick<Manifest, 'binder' | 'plotLines' | 'cells' | 'beats'>, index: SceneIndexEntry[]): { path: string; text: string }[] {
  if (manifest.plotLines.length === 0) return [];
  const at = new Date(EPOCH);
  const files: { path: string; text: string }[] = [];
  const seenLines = new Set<string>();
  manifest.plotLines.forEach((line, i) => {
    const id = storylineIdFor(line.id);
    if (seenLines.has(id)) return;
    seenLines.add(id);
    const colour = STORYLINE_COLOURS[i % STORYLINE_COLOURS.length]!;
    files.push({ path: storylinePath(id), text: serializePlotRecord({ kind: 'storyline', value: newStoryline(id, line.title.trim() || `Storyline ${i + 1}`, colour, i + 1, at) }) });
  });

  const top = chapters(manifest.binder);
  const rows = plotRows(manifest, index);
  const columns: { id: string; title: string }[] = [];
  let other = false;
  rows.forEach((row, rank) => {
    const chapter = top.get(row.sceneId) ?? null;
    for (const line of manifest.plotLines) {
      const note = row.cells[line.id] ?? '';
      if (note.trim() === '') continue;
      if (chapter === null) other = true;
      else if (!columns.some((c) => c.id === chapter.id)) columns.push(chapter);
      const id = carriedHappeningId(row.sceneId, line.id);
      const h = newHappening(
        id,
        { title: titleOf(note), text: textOf(note), column: carriedColumnId(chapter?.id ?? null), rank: rank + 1, storylines: [storylineIdFor(line.id)], scene: row.sceneId },
        at,
      );
      files.push({ path: happeningPath(id), text: serializePlotRecord({ kind: 'happening', value: h }) });
    }
  });
  // Columns in binder order of their chapters, then Other.
  const order = manifest.binder.filter((n) => n.type === 'folder').map((n) => n.id);
  columns.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const all = [...columns.map((c) => ({ id: carriedColumnId(c.id), title: c.title.trim() || UNTITLED_CHAPTER })), ...(other ? [{ id: carriedColumnId(null), title: OTHER_COLUMN }] : [])];
  all.forEach((c, i) => files.push({ path: columnPath(c.id), text: serializePlotRecord({ kind: 'column', value: newColumn(c.id, c.title, i + 1, at) }) }));
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
