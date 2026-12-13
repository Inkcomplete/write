// Replace picture… (2026-12-13) in the open book: the part around ProjectStore.replacePicture that
// the open book needs, as replaceInBook.ts is for find and replace. What the writer typed is written
// first, so the texts kept in History and pointed at the new picture hold the newest words; the
// replace runs only in the tab that holds the book, with sync paused; sync then hears of ordinary
// edits. Once the store has replaced the picture the replace is done, whatever follows: the open
// editors are pointed at the new file at once (so words typed meanwhile are saved with it), and each
// open text it changed is then shown afresh where nothing was typed; a failure there is only logged.
// One replace runs at a time in a tab.
import { flushPendingSave, hasPendingSave, lastEditSeq } from './autosave';
import { holdBook } from './bookLock';
import { withSyncPaused } from './bookSync';
import { getStore } from './store';
import { useProject } from './useProject';
import { useWorld } from './useWorld';
import { picturesChanged } from './pictureSource';
import { repointOpenEditors } from './openPictureEditors';
import { requestSync } from '../sync/syncScheduler';
import { BookPicturesFullError, HistoryNotKeptError } from '../store/projectStore';
import { cardIdOf, parsePath } from '../project/paths';
import { plural } from './format';
import { create } from 'zustand';
import type { IntakeResult } from '../project/imageIntake';
import type { Picture } from '../project/types';

export const NOT_REPLACED = 'The picture could not be replaced. Nothing was changed.';
export const ANOTHER_TAB = 'This book is open in another tab. Close it there to replace a picture here.';
export const NOT_SAVED_YET = 'Some of your text has not been saved yet. Wait for it to save, then replace the picture.';
export const NOT_KEPT = 'History could not keep the text as it was, so the picture was not replaced. Nothing was changed.';

/** `Picture replaced. It changed in 3 places.`; `Picture replaced.` for a picture used nowhere. */
export const replacedSentence = (n: number): string => (n > 0 ? `Picture replaced. It changed in ${plural(n, 'place')}.` : 'Picture replaced.');

/** The question before a replace of a picture used in `n` places (one or more). */
export const replaceQuestion = (n: number): string =>
  n === 1 ? 'This picture is used in 1 place. Replacing it changes it there.' : `This picture is used in ${plural(n, 'place')}. Replacing it changes all of them.`;

/** Whether a replace is running in this tab: Replace picture… is unavailable everywhere meanwhile. */
const useBusy = create<{ busy: boolean }>()(() => ({ busy: false }));
export const useReplacing = (): boolean => useBusy((s) => s.busy);
export const replacing = (): boolean => useBusy.getState().busy;

/**
 * How a replace went. `done`: the new picture and how many texts show it now. `refused`: nothing
 * changed, and the sentence says why and what to do (the book's pictures are full, another tab holds
 * the book, a text's last save failed, History could not keep a text). `failed`: nothing changed, for
 * another reason. `busy`: another replace is running in this tab; nothing was tried.
 */
export type ReplaceOutcome =
  | { status: 'done'; picture: Picture; places: number }
  | { status: 'refused'; sentence: string }
  | { status: 'failed' }
  | { status: 'busy' };

export async function replacePictureInOpenBook(projectId: string, id: string, file: IntakeResult): Promise<ReplaceOutcome> {
  if (useBusy.getState().busy) return { status: 'busy' };
  useBusy.setState({ busy: true });
  const hold = holdBook(projectId);
  try {
    if (!(await hold.granted)) return { status: 'refused', sentence: ANOTHER_TAB };
    return await withSyncPaused(projectId, async (): Promise<ReplaceOutcome> => {
      await flushPendingSave();
      const store = getStore();
      const project = useProject.getState();
      const world = useWorld.getState();
      const book = project.manifest?.id === projectId;
      const open = [...(book ? [project.openSceneId, project.openBibleId] : []), world.projectId === projectId ? world.openCardId : null].filter((x): x is string => !!x);
      const uses = (await store.pictureUses(projectId, id)).map((u) => parsePath(u.path)?.id ?? cardIdOf(u.path)).filter((x): x is string => !!x);
      // A text whose last save failed: its newest words are not in the store, so nothing is replaced.
      if ([...uses, ...open].some((item) => hasPendingSave(projectId, item))) return { status: 'refused', sentence: NOT_SAVED_YET };
      const edits = new Map(open.map((item) => [item, lastEditSeq(projectId, item)]));
      const done = await store.replacePicture(projectId, id, file);
      // From here the replace is done. Open editors hold the new picture at once, typed in or not.
      const typed = new Set(open.filter((item) => lastEditSeq(projectId, item) !== edits.get(item)));
      try {
        repointOpenEditors(done.replaced, { id: done.picture.id, ext: done.picture.ext });
      } catch (e) {
        console.error('The open editors could not be pointed at the new picture', e);
      }
      const after = new Map(open.map((item) => [item, lastEditSeq(projectId, item)]));
      try {
        picturesChanged();
        requestSync('edit');
        await project.refreshBook(projectId);
        const written = new Set(done.changed.map((path) => parsePath(path)?.id ?? cardIdOf(path)));
        for (const item of open.filter((o) => written.has(o) && !typed.has(o))) {
          const now = useProject.getState();
          const still = () => lastEditSeq(projectId, item) === after.get(item);
          // Read first, then check: nothing is awaited between the check and the reload.
          if (now.openBibleId === item) {
            const entry = await store.readBibleEntry(projectId, item);
            if (still()) now.showPulledBibleEntry(projectId, item, entry);
          } else if (now.openSceneId === item) {
            const scene = await store.readScene(projectId, item);
            if (still()) now.showPulledScene(projectId, item, scene);
          } else if (useWorld.getState().openCardId === item) {
            const card = await store.readCard(projectId, item);
            if (still()) useWorld.getState().showPulledCard(projectId, item, card);
          }
        }
      } catch (e) {
        console.error('The picture was replaced; showing the texts afresh failed', e);
      }
      return { status: 'done', picture: done.picture, places: done.places };
    });
  } catch (e) {
    if (e instanceof BookPicturesFullError) return { status: 'refused', sentence: e.message };
    if (e instanceof HistoryNotKeptError) return { status: 'refused', sentence: NOT_KEPT };
    console.error(e);
    return { status: 'failed' };
  } finally {
    hold.release();
    useBusy.setState({ busy: false });
  }
}
