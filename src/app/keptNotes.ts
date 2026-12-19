// Notes typed on the old plot grid that did not save (kept in sessionStorage by the build before the
// storyline board, under the same key). The grid is gone, but such words are never dropped: the
// storyline board shows them under the board, read only, until they are copied and discarded.
import { create } from 'zustand';

export interface KeptNote {
  projectId: string;
  sceneId: string;
  plotLineId: string;
  text: string;
  /** “Debt, Low water”: the plot line and the scene it was typed in. */
  label: string;
}

const STORAGE_KEY = 'inkcomplete:plot-kept-notes';
const same = (a: KeptNote, b: Pick<KeptNote, 'projectId' | 'sceneId' | 'plotLineId'>) =>
  a.projectId === b.projectId && a.sceneId === b.sceneId && a.plotLineId === b.plotLineId;

function load(): KeptNote[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as KeptNote[]).filter((n) => n && typeof n.text === 'string' && typeof n.projectId === 'string') : [];
  } catch {
    return [];
  }
}

export const useKeptNotes = create<{ notes: KeptNote[] }>()(() => ({ notes: load() }));

function put(notes: KeptNote[]) {
  useKeptNotes.setState({ notes });
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    /* storage full or blocked: forgotten with the tab anyway */
  }
}

export const dropNote = (key: Pick<KeptNote, 'projectId' | 'sceneId' | 'plotLineId'>) => {
  if (useKeptNotes.getState().notes.some((n) => same(n, key))) put(useKeptNotes.getState().notes.filter((n) => !same(n, key)));
};

/** Test-only: reads sessionStorage again, as a new page would. */
export function reloadKeptNotes(): void {
  useKeptNotes.setState({ notes: load() });
}
