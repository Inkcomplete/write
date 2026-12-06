import { create } from 'zustand';
import { useProject } from './useProject';
import type { PlotSaveResult } from './useProject';
import { trackCellSave } from './pendingCellSaves';
import { MAX_CELL_LENGTH } from '../project/manifest';

const LIMIT = MAX_CELL_LENGTH.toLocaleString('en-US');
export const LINE_GONE = 'This plot line was removed on another device, so this note could not be saved. Your text is still here.';
export const SCENE_GONE = 'This scene was removed, so this note could not be saved. Your text is still here.';
export const TOO_LONG = `This note is too long to save. Shorten it to ${LIMIT} characters or fewer.`;
export const FAILED = 'Could not save this note. Your text is still here. Try again.';

export type Unsaved = Exclude<PlotSaveResult, 'saved'>;

export function problemFor(result: Unsaved): string {
  if (result === 'line-gone') return LINE_GONE;
  if (result === 'scene-gone') return SCENE_GONE;
  if (result === 'too-long') return TOO_LONG;
  return FAILED;
}

/** A note the writer typed that the book does not hold. It stays here until it is saved or discarded. */
export interface KeptNote {
  projectId: string;
  sceneId: string;
  plotLineId: string;
  text: string;
  result: Unsaved;
  /** The note as the book held it when this text was typed; if the book holds something else now, saving keeps both. */
  base?: string;
  /** “Debt, Low water”, for when the plot line or scene is gone. */
  label: string;
}

const STORAGE_KEY = 'inkcomplete:plot-kept-notes';
const same = (a: KeptNote, b: Pick<KeptNote, 'projectId' | 'sceneId' | 'plotLineId'>) =>
  a.projectId === b.projectId && a.sceneId === b.sceneId && a.plotLineId === b.plotLineId;

function load(): KeptNote[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as KeptNote[]).filter((n) => n && typeof n.text === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Notes that did not save. Lives outside the Plot view, so leaving the tab and coming back shows
 * them again, and in sessionStorage, so a reload of the page does too (it is cleared with the tab).
 */
export const useKeptNotes = create<{ notes: KeptNote[] }>()(() => ({ notes: load() }));

function put(notes: KeptNote[]) {
  useKeptNotes.setState({ notes });
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    /* storage full or blocked: the note is still kept in memory */
  }
}

export const keepNote = (note: KeptNote) => put([...useKeptNotes.getState().notes.filter((n) => !same(n, note)), note]);
export const dropNote = (key: Pick<KeptNote, 'projectId' | 'sceneId' | 'plotLineId'>) => {
  if (useKeptNotes.getState().notes.some((n) => same(n, key))) put(useKeptNotes.getState().notes.filter((n) => !same(n, key)));
};
export const keptNoteFor = (notes: KeptNote[], projectId: string, sceneId: string, plotLineId: string) =>
  notes.find((n) => same(n, { projectId, sceneId, plotLineId }));

/** Test-only. */
export function resetKeptNotes() {
  put([]);
}

const chains = new Map<string, Promise<unknown>>();

/**
 * The one way a plot grid note is saved. Anything but 'saved' keeps the text (and says why through
 * the kept notes), so no path can drop it, a write that throws included. Saves of one cell run one
 * after another, so a later failure is never undone by an earlier success. Running saves are tracked
 * so flushPendingSave waits (for a while).
 */
export function saveNote(
  projectId: string,
  sceneId: string,
  plotLineId: string,
  text: string,
  label: string,
  base?: string,
): Promise<PlotSaveResult> {
  const key = `${projectId}\n${sceneId}\n${plotLineId}`;
  const typedAgainst = base ?? useProject.getState().manifest?.cells[`${sceneId}:${plotLineId}`] ?? '';
  const keep = (result: Unsaved) => keepNote({ projectId, sceneId, plotLineId, text, result, base: typedAgainst, label });
  const run = (chains.get(key) ?? Promise.resolve()).then(async (): Promise<PlotSaveResult> => {
    if (useProject.getState().manifest?.id !== projectId) {
      keep('failed');
      return 'failed';
    }
    let result: PlotSaveResult;
    try {
      result = await useProject.getState().setCell(sceneId, plotLineId, text);
    } catch (e) {
      console.error(e);
      result = 'failed';
    }
    if (result === 'saved') dropNote({ projectId, sceneId, plotLineId });
    else keep(result);
    return result;
  });
  chains.set(key, run);
  return trackCellSave(run, () => keep('failed'));
}
