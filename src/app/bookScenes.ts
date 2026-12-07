// The scenes of the open novel as the manuscript exports read them (pre-flight F28): the book's
// scenes in binder order (note pages left out: bookScenes), each with the text on screen. Text
// typed but not yet saved is included (the waiting save is written first; if that fails, its text
// is used anyway). Only the store is read: nothing is written and no sync is asked for. Never reads
// notes/, the story bible, the trash or plot notes.
import { flushPendingSave, pendingSaveFor } from './autosave';
import { getStore } from './store';
import { bookScenes } from '../project/binder';
import type { Manifest, SceneMeta } from '../project/types';
import { NotFoundError, type SceneIndexEntry } from '../store/projectStore';

export interface BookScenes {
  manifest: Manifest;
  index: SceneIndexEntry[];
  scenes: { meta: SceneMeta; body: string }[];
}

export async function loadBookScenes(projectId: string): Promise<BookScenes> {
  await flushPendingSave().catch((e: unknown) => console.error(e));
  const store = getStore();
  const [manifest, index] = await Promise.all([store.loadManifest(projectId), store.sceneIndex(projectId)]);
  const scenes = await Promise.all(
    bookScenes(manifest, index).map(async (id) => {
      const waiting = pendingSaveFor(projectId, id);
      if (waiting) return { meta: { ...waiting.meta, id }, body: waiting.body };
      // Only a scene gone since the index was read is left out; any other failure stops the export,
      // which must never go out with a scene silently missing.
      return store.readScene(projectId, id).then(
        ({ meta, body }) => ({ meta: { ...meta, id }, body }),
        (e: unknown) => {
          if (e instanceof NotFoundError) return null;
          throw e;
        },
      );
    }),
  );
  return { manifest, index, scenes: scenes.filter((s): s is NonNullable<typeof s> => s !== null) };
}
