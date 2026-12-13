// Replace picture… (2026-12-13) in the open book: the part around ProjectStore.replacePicture that
// the open book needs, as replaceInBook.ts is for find and replace. What the writer typed is written
// first, so the texts kept in History and pointed at the new picture hold the newest words; the
// replace runs only in the tab that holds the book, with sync paused; sync then hears of ordinary
// edits; and each open scene, sketchpad, entry or card it changed is shown afresh. One the writer
// typed in while it ran is left as it is, with its pictures pointed at the new file in place, so
// that the typing, when it is saved, carries the new picture too.
import { flushPendingSave, hasPendingSave, lastEditSeq } from './autosave';
import { holdBook } from './bookLock';
import { withSyncPaused } from './bookSync';
import { getStore } from './store';
import { useProject } from './useProject';
import { useWorld } from './useWorld';
import { picturesChanged } from './pictureSource';
import { repointOpenEditors } from './openPictureEditors';
import { requestSync } from '../sync/syncScheduler';
import { BookPicturesFullError } from '../store/projectStore';
import { cardIdOf, parsePath } from '../project/paths';
import { plural } from './format';
import type { IntakeResult } from '../project/imageIntake';
import type { Picture } from '../project/types';

export const NOT_REPLACED = 'The picture could not be replaced. Nothing was changed.';

/** `Picture replaced. It changed in 3 places.`; `Picture replaced.` for a picture used nowhere. */
export const replacedSentence = (n: number): string => (n > 0 ? `Picture replaced. It changed in ${plural(n, 'place')}.` : 'Picture replaced.');

/** The question before a replace of a picture used in `n` places (one or more). */
export const replaceQuestion = (n: number): string =>
  n === 1 ? 'This picture is used in 1 place. Replacing it changes it there.' : `This picture is used in ${plural(n, 'place')}. Replacing it changes all of them.`;

/**
 * How a replace went. `done`: the new picture and how many texts show it now. `refused`: the
 * book's pictures are full (the sentence says so). `failed`: nothing changed (another tab holds the
 * book, a text's last save failed, or the write failed).
 */
export type ReplaceOutcome = { status: 'done'; picture: Picture; places: number } | { status: 'refused'; sentence: string } | { status: 'failed' };

export async function replacePictureInOpenBook(projectId: string, id: string, file: IntakeResult): Promise<ReplaceOutcome> {
  const hold = holdBook(projectId);
  try {
    if (!(await hold.granted)) return { status: 'failed' };
    return await withSyncPaused(projectId, async (): Promise<ReplaceOutcome> => {
      await flushPendingSave();
      const store = getStore();
      const project = useProject.getState();
      const world = useWorld.getState();
      const book = project.manifest?.id === projectId;
      const open = [...(book ? [project.openSceneId, project.openBibleId] : []), world.projectId === projectId ? world.openCardId : null].filter((x): x is string => !!x);
      const uses = (await store.pictureUses(projectId, id)).map((u) => parsePath(u.path)?.id ?? cardIdOf(u.path)).filter((x): x is string => !!x);
      // A text whose last save failed: its newest words are not in the store, so nothing is replaced.
      if ([...uses, ...open].some((item) => hasPendingSave(projectId, item))) return { status: 'failed' };
      const edits = new Map(open.map((item) => [item, lastEditSeq(projectId, item)]));
      const done = await store.replacePicture(projectId, id, file);
      picturesChanged();
      requestSync('edit');
      await project.refreshBook(projectId);
      const written = new Set(done.changed.map((path) => parsePath(path)?.id ?? cardIdOf(path)));
      let typed = false;
      for (const item of open.filter((o) => written.has(o))) {
        const now = useProject.getState();
        // Read first, then check: nothing is awaited between the check and the reload.
        if (now.openBibleId === item) {
          const entry = await store.readBibleEntry(projectId, item);
          if (lastEditSeq(projectId, item) !== edits.get(item)) typed = true;
          else now.showPulledBibleEntry(projectId, item, entry);
        } else if (now.openSceneId === item) {
          const scene = await store.readScene(projectId, item);
          if (lastEditSeq(projectId, item) !== edits.get(item)) typed = true;
          else now.showPulledScene(projectId, item, scene);
        } else if (useWorld.getState().openCardId === item) {
          const card = await store.readCard(projectId, item);
          if (lastEditSeq(projectId, item) !== edits.get(item)) typed = true;
          else useWorld.getState().showPulledCard(projectId, item, card);
        }
      }
      if (typed) repointOpenEditors(done.replaced, { id: done.picture.id, ext: done.picture.ext });
      return { status: 'done', picture: done.picture, places: done.places };
    });
  } catch (e) {
    if (e instanceof BookPicturesFullError) return { status: 'refused', sentence: e.message };
    console.error(e);
    return { status: 'failed' };
  } finally {
    hold.release();
  }
}
