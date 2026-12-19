// A happening's title or text the writer typed that did not save (Plotris storylines). The words are
// never dropped: the card opens again with them and says why, and a happening that has gone keeps
// them in a box under the board until they are copied and discarded. Lives outside the view, so
// leaving the tab and coming back shows them again, and in sessionStorage, so a reload of the page
// does too (it is cleared with the tab), as the old plot grid's kept notes did.
//
// saveEdit is the one way a title or text is saved: usePlot.commitHappening, called when the writer
// is done with the field (leaves it, presses Enter in the title, or leaves the view), never per key.
import { create } from 'zustand';
import { heldAlready, usePlot } from './usePlot';
import type { Plot } from '../plot/model';
import { trackCellSave } from './pendingCellSaves';
import type { PlotProblem } from '../plot/ops';

export interface KeptEdit {
  projectId: string;
  id: string;
  /** What was typed in the title and the text, where each did not save. */
  title?: string;
  text?: string;
  problem: PlotProblem | 'failed' | null;
  /** The happening's title when it was typed, to name it if it goes. */
  label: string;
}

const STORAGE_KEY = 'inkcomplete:plot-kept-happenings';
const same = (a: Pick<KeptEdit, 'projectId' | 'id'>, b: Pick<KeptEdit, 'projectId' | 'id'>) => a.projectId === b.projectId && a.id === b.id;

function load(): KeptEdit[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as KeptEdit[]).filter((e) => e && typeof e.id === 'string' && typeof e.projectId === 'string') : [];
  } catch {
    return [];
  }
}

export const useKeptEdits = create<{ edits: KeptEdit[] }>()(() => ({ edits: load() }));

function put(edits: KeptEdit[]) {
  useKeptEdits.setState({ edits });
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(edits));
  } catch {
    /* storage full or blocked: the words are still kept in memory */
  }
}

export const keptEditFor = (edits: readonly KeptEdit[], projectId: string, id: string): KeptEdit | undefined => edits.find((e) => same(e, { projectId, id }));

/** Keeps what was typed in a field (merged with what is kept already for the other field). */
export function keepEdit(edit: KeptEdit): void {
  const had = keptEditFor(useKeptEdits.getState().edits, edit.projectId, edit.id);
  put([...useKeptEdits.getState().edits.filter((e) => !same(e, edit)), { ...had, ...edit }]);
}

/** Forgets one field's kept words (both when `field` is absent). */
export function dropEdit(key: Pick<KeptEdit, 'projectId' | 'id'>, field?: 'title' | 'text'): void {
  const had = keptEditFor(useKeptEdits.getState().edits, key.projectId, key.id);
  if (!had) return;
  const rest = useKeptEdits.getState().edits.filter((e) => !same(e, key));
  if (field) {
    const left = { ...had };
    delete left[field];
    if (left.title !== undefined || left.text !== undefined) rest.push(left);
  }
  put(rest);
}

/**
 * Forgets kept words the board already holds (as it keeps them: white space it drops is no
 * difference), so a warning kept by mistake, or for words saved since, clears itself.
 */
export function settleKeptEdits(projectId: string, plot: Plot): void {
  const edits = useKeptEdits.getState().edits;
  let changed = false;
  const next = edits.flatMap((e) => {
    if (e.projectId !== projectId || !plot.happenings.has(e.id)) return [e];
    const left = { ...e };
    for (const field of ['title', 'text'] as const) {
      if (left[field] !== undefined && heldAlready(plot, e.id, { [field]: left[field] })) {
        delete left[field];
        changed = true;
      }
    }
    return left.title === undefined && left.text === undefined ? [] : [left];
  });
  if (changed) put(next);
}

/** Test-only. */
export function resetKeptEdits(): void {
  put([]);
}

/** Test-only: reads sessionStorage again, as a new page would. */
export function reloadKeptEdits(): void {
  useKeptEdits.setState({ edits: load() });
}

/**
 * Saves a happening's title or text (one field per call), after any save of the same happening still running. Resolves true when the board holds it (or
 * held it already); otherwise keeps the words (keepEdit) with the reason and resolves false. A save
 * still running is waited for by flushPendingSave, as the old grid's were.
 */
const chains = new Map<string, Promise<unknown>>();

export function saveEdit(projectId: string, id: string, field: 'title' | 'text', value: string, label: string): Promise<boolean> {
  const keep = (problem: KeptEdit['problem']) => keepEdit({ projectId, id, [field]: value, problem, label });
  // Saves of one happening run one after another, so a later one sees what an earlier one wrote.
  const key = `${projectId}\n${id}`;
  const run = (chains.get(key) ?? Promise.resolve()).then(async (): Promise<boolean> => {
    const state = usePlot.getState();
    if (state.projectId !== projectId) {
      keep('failed');
      return false;
    }
    if (heldAlready(state.plot, id, { [field]: value })) {
      dropEdit({ projectId, id }, field);
      return true;
    }
    let ok = false;
    try {
      ok = await state.commitHappening(id, { [field]: value });
    } catch (e) {
      console.error(e);
    }
    if (ok) dropEdit({ projectId, id }, field);
    else keep(usePlot.getState().failure ?? 'failed');
    return ok;
  });
  chains.set(key, run.catch(() => undefined));
  return trackCellSave(run, () => keep('failed'));
}
