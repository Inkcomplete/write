// The open book's storyline board (Plotris storylines): its columns, storylines and happenings as
// buildPlot derives them from the files under plot/. Every change runs through `act`: one store
// change (src/store/projectStore.ts, the plot methods), the board read again, a sync asked for. A
// change that cannot be made resolves null and says why in `failure` (a PlotError's problem, or
// 'failed' for any other error), so the screen can say so; nothing was written then.
import { create } from 'zustand';
import type { StoreApi, UseBoundStore } from 'zustand';
import { getStore } from './store';
import type { ProjectStore } from '../store/projectStore';
import { buildPlot, type Plot } from '../plot/model';
import { PlotError, normalHappeningText, normalHappeningTitle, type PlotProblem } from '../plot/ops';
import { requestSync } from '../sync/syncScheduler';

export interface PlotState {
  /** The book whose board this is; null when no book is open. */
  projectId: string | null;
  plot: Plot;
  /** `loading` until the first read is done, `ready` once read, `failed` when that first read failed. */
  loaded: 'loading' | 'ready' | 'failed';
  /** Why the last change was not made, or null when it was (or none was tried). */
  failure: PlotProblem | 'failed' | null;
  /** Reads the book's files under plot/ and builds the board. Never rejects: a failed read keeps what is shown. */
  load(projectId: string): Promise<void>;
  /** Runs one store change, reads the board again, asks for a sync. Resolves the change's own result, or null when it failed (see `failure`). */
  act<T>(change: (store: ProjectStore, projectId: string) => Promise<T>): Promise<T | null>;
  /**
   * Carries the old plot grid over (store.carryOverPlotGrid) for the loaded book, once: only when it
   * has plot lines and no board. Call it when Plotris opens. Resolves whether it wrote. Never rejects.
   */
  carryOver(): Promise<boolean>;
  /**
   * The save-on-commit path for a happening's title or text: call it when the writer is done with
   * the field (it loses focus, or Enter in the title), never on each key. Keep what is typed in the
   * screen until then. True when the board holds it afterwards: saved, or held already as the board
   * keeps it (white space it drops is no change; nothing written, no sync). False only when refused or
   * failed (see `failure`).
   */
  commitHappening(id: string, change: { title?: string; text?: string }): Promise<boolean>;
}

const EMPTY: Plot = buildPlot([]);

/** The board already holds this title and text, as it would keep them. */
export function heldAlready(plot: Plot, id: string, change: { title?: string; text?: string }): boolean {
  const now = plot.happenings.get(id);
  if (!now) return false;
  return (change.title === undefined || normalHappeningTitle(change.title) === now.title) && (change.text === undefined || normalHappeningText(change.text) === now.text);
}
const initial = { projectId: null, plot: EMPTY, loaded: 'loading' as const, failure: null };

let loadToken = 0;

export const usePlot: UseBoundStore<StoreApi<PlotState>> = create<PlotState>()((set, get) => {
  const load = async (projectId: string, reload = false): Promise<void> => {
    if (reload && get().projectId !== projectId) return;
    const token = ++loadToken;
    if (get().projectId !== projectId) set({ ...initial, projectId });
    try {
      const files = await getStore().plotFiles(projectId);
      if (token !== loadToken || get().projectId !== projectId) return;
      set({ plot: buildPlot(files), loaded: 'ready' });
    } catch (e) {
      console.error(e);
      if (token === loadToken && get().projectId === projectId && get().loaded !== 'ready') set({ loaded: 'failed' });
    }
  };

  return {
    ...initial,
    load: (projectId) => load(projectId),

    async act<T>(change: (store: ProjectStore, projectId: string) => Promise<T>): Promise<T | null> {
      const projectId = get().projectId;
      if (!projectId) return null;
      let result: T | null = null;
      try {
        result = await change(getStore(), projectId);
        set({ failure: null });
        requestSync('edit');
      } catch (e) {
        if (e instanceof PlotError) set({ failure: e.problem });
        else {
          console.error(e);
          set({ failure: 'failed' });
        }
        result = null;
      }
      await load(projectId, true);
      return result;
    },

    async commitHappening(id, change) {
      // Held already, as the board keeps it (white space the board drops is no change): a success, with no write.
      if (heldAlready(get().plot, id, change)) return true;
      // Written, or nothing to write after all: either way the board holds it. Only a refusal or a failure is false.
      return (await get().act((store, projectId) => store.editHappening(projectId, id, change))) !== null;
    },

    async carryOver() {
      const projectId = get().projectId;
      if (!projectId) return false;
      let wrote = false;
      try {
        wrote = await getStore().carryOverPlotGrid(projectId);
        if (wrote) requestSync('edit');
      } catch (e) {
        console.error(e);
      }
      await load(projectId, true);
      return wrote;
    },
  };
});

/** Forgets the open book's board (the book is closed). */
export function resetPlot(): void {
  loadToken++;
  usePlot.setState({ ...initial });
}
