// Restoring an earlier version of a scene, note page, entry or card from History (step 8, preflight
// F14, F16). The store does the careful part (`ProjectStore.restoreVersion`: the current text is
// kept first, then the version's text is written under the card as it is now); this is the part
// around it that the open book needs: nothing unsaved is left behind, another tab's book is not
// touched, sync hears of an ordinary edit, and the editor shows the restored text with an empty
// undo list, so that Ctrl+Z can never mix the two texts.
import { flushPendingSave, hasPendingSave, lastEditSeq } from './autosave';
import { holdBook } from './bookLock';
import { getStore } from './store';
import { useProject } from './useProject';
import { useWorld } from './useWorld';
import { requestSync } from '../sync/syncScheduler';

/**
 * How a restore went:
 * - `restored`: the text is the version's; the text it replaced is in History (`Before you restored an older version`).
 * - `typed`: the version was written, but the writer typed in the same instant and that typing is
 *   saved over it; the item does not hold the version's text (both texts are in History). Not a success to announce.
 * - `same`: the item already holds that text; nothing changed.
 * - `gone`: the version, or the scene, note page or entry it belongs to, is no longer in the book.
 * - `unsaved`: the item's last changes could not be saved on this device yet; nothing changed.
 * - `another-tab`: the book is open for writing in another tab; nothing changed.
 * - `failed`: the write failed; nothing changed.
 */
export type RestoreResult = 'restored' | 'typed' | 'same' | 'gone' | 'unsaved' | 'another-tab' | 'failed';

export async function restoreVersion(projectId: string, versionId: string): Promise<RestoreResult> {
  // Like any edit: only in the tab that holds the book (this tab's own hold is shared).
  const hold = holdBook(projectId);
  try {
    if (!(await hold.granted)) return 'another-tab';
    const store = getStore();
    // The newest words first: the version kept before the restore must hold them.
    await flushPendingSave();
    const got = await store.history.readVersion(versionId);
    if (!got || got.version.projectId !== projectId) return 'gone';
    const itemId = got.version.itemId;
    if (hasPendingSave(projectId, itemId)) return 'unsaved';
    const edits = lastEditSeq(projectId, itemId);
    const done = await store.restoreVersion(projectId, versionId);
    if (!done) return 'gone';
    if (!done.changed) return 'same';
    requestSync('edit');
    const project = useProject.getState();
    await project.refreshBook(projectId);
    // Typed in while it was written or read back: that text is on its way to the store like any
    // edit and goes over the restored one (both are in History), so the editor is left alone, as
    // after a pull, and the answer is `typed`. The text is read first: from the check to the
    // reload nothing is awaited (as in the sync scheduler's settleFile), so no keystroke can fall
    // between the two.
    const typed = () => lastEditSeq(projectId, itemId) !== edits;
    if (done.kind === 'card') {
      // refreshBook read the world again; the open card's editor is given the restored text.
      const card = await store.readCard(projectId, done.id);
      if (typed()) return 'typed';
      useWorld.getState().showPulledCard(projectId, done.id, card);
    } else if (done.kind === 'bible') {
      const entry = await store.readBibleEntry(projectId, done.id);
      if (typed()) return 'typed';
      project.showPulledBibleEntry(projectId, done.id, entry);
    } else {
      const scene = await store.readScene(projectId, done.id);
      if (typed()) return 'typed';
      project.showPulledScene(projectId, done.id, scene);
    }
    return 'restored';
  } catch (e) {
    console.error(e);
    return 'failed';
  } finally {
    hold.release();
  }
}
