// Find and replace in the open book (step 8, T5; preflight F16, F44): the part around the engine
// (src/search/book.ts) that the open book needs, as restoreVersion.ts is for History. What the
// writer typed is written before the find reads and before the replace writes; the replace runs
// only in the tab that holds the book, with sync paused; sync then hears of an ordinary edit; and
// the open scene or entry is shown afresh, its undo list empty, so that Ctrl+Z can never mix the
// two texts. The Find and replace page (T7) calls these three, and `listReplaces` directly.
import { flushPendingSave, hasPendingSave, lastEditSeq } from './autosave';
import { holdBook } from './bookLock';
import { withSyncPaused } from './bookSync';
import { getStore } from './store';
import { useProject } from './useProject';
import { requestSync } from '../sync/syncScheduler';
import {
  ScreenplayNotSearchedError,
  findInBook,
  replaceInBook,
  undoReplace,
  type FindResult,
  type FindScope,
  type ReplaceChoice,
  type ReplaceResult,
  type UndoResult,
} from '../search/book';
import type { Query } from '../search/text';

/**
 * How a replace or an undo went. `done`: the engine's counts; `typed` names the open items where
 * the writer typed while it ran: their editor is left alone and that typing is saved over the
 * text written, so the engine's counts still include them and the page reports them as not
 * changed (T5 review M3). The text from before the replace is in History; the text the replace
 * wrote there may not be. `another-tab`, `screenplay`, `failed`: nothing written.
 */
export type ReplaceOutcome = { status: 'done'; result: ReplaceResult; typed: string[] } | { status: 'another-tab' | 'screenplay' | 'failed' };
export type UndoOutcome = { status: 'done'; result: UndoResult; typed: string[] } | { status: 'another-tab' | 'screenplay' | 'failed' };

/** Writes what is unsaved, then finds: the counts are of the text as the writer sees it. Throws ScreenplayNotSearchedError in a screenplay. */
export async function findInOpenBook(projectId: string, query: Query, scope: FindScope): Promise<FindResult> {
  await flushPendingSave();
  return findInBook(getStore(), projectId, query, scope);
}

/** Runs `change` with the book held and sync paused, then asks for a sync and shows the written items afresh. */
async function inHeldBook<R>(
  projectId: string,
  change: () => Promise<R>,
  writtenOf: (r: R) => string[],
): Promise<{ status: 'done'; result: R; typed: string[] } | { status: 'another-tab' | 'screenplay' | 'failed' }> {
  const hold = holdBook(projectId);
  try {
    if (!(await hold.granted)) return { status: 'another-tab' };
    return await withSyncPaused(projectId, async () => {
      await flushPendingSave();
      const store = getStore();
      const project = useProject.getState();
      const open = project.manifest?.id === projectId ? [project.openSceneId, project.openBibleId].filter((id): id is string => !!id) : [];
      const edits = new Map(open.map((id) => [id, lastEditSeq(projectId, id)]));
      const result = await change();
      const written = writtenOf(result);
      const typed: string[] = [];
      if (written.length) {
        requestSync('edit');
        await project.refreshBook(projectId);
        for (const id of written.filter((w) => open.includes(w))) {
          const isEntry = project.openBibleId === id;
          // Read first, then check: nothing is awaited between the check and the reload.
          const got = isEntry ? await store.readBibleEntry(projectId, id) : await store.readScene(projectId, id);
          if (lastEditSeq(projectId, id) !== edits.get(id)) {
            typed.push(id);
            continue;
          }
          if (isEntry) project.showPulledBibleEntry(projectId, id, got as Awaited<ReturnType<typeof store.readBibleEntry>>);
          else project.showPulledScene(projectId, id, got as Awaited<ReturnType<typeof store.readScene>>);
        }
      }
      return { status: 'done' as const, result, typed };
    });
  } catch (e) {
    if (e instanceof ScreenplayNotSearchedError) return { status: 'screenplay' };
    console.error(e);
    return { status: 'failed' };
  } finally {
    hold.release();
  }
}

/**
 * Replaces the chosen matches (F43–F45) in the open book. A scene whose last save failed (its
 * words are not in the store yet) is left alone, counted as changed meanwhile.
 */
export function replaceInOpenBook(projectId: string, query: Query, replacement: string, selection: readonly ReplaceChoice[]): Promise<ReplaceOutcome> {
  return inHeldBook(
    projectId,
    async () => {
      const ready = selection.filter((c) => !hasPendingSave(projectId, c.itemId));
      const result = await replaceInBook(getStore(), projectId, query, replacement, ready);
      return { ...result, skippedChanged: result.skippedChanged + selection.length - ready.length };
    },
    (r) => r.written,
  );
}

/** `Undo this replace`: the whole batch, or one scene of it (`itemId`). */
export function undoReplaceInOpenBook(projectId: string, batchId: string, itemId?: string): Promise<UndoOutcome> {
  return inHeldBook(
    projectId,
    async () => {
      // Only a batch of this book: the book held is the one written.
      const batch = await getStore().history.db.batches.get(batchId);
      if (batch?.projectId !== projectId) return { restored: 0, skipped: 0, skippedChanged: 0, skippedNoVersion: 0, skippedConflict: 0, stopped: false, gone: true, restoredIds: [] };
      return undoReplace(getStore(), batchId, itemId);
    },
    (r) => r.restoredIds,
  );
}
