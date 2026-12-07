// The scenes of the open screenplay as the exports read them: the book's scenes in binder order
// (note pages, and folders that hold only note pages, left out: bookScenes, exactly as the page count
// on screen), each parsed. Text the writer has typed but not yet saved is included.
import { flushPendingSave, pendingSaveFor } from './autosave';
import { getStore } from './store';
import { bookScenes } from '../project/binder';
import { parseFountain, type Script } from '../screenplay/fountain';
import type { Manifest } from '../project/types';
import { NotFoundError } from '../store/projectStore';

export async function loadBookScripts(projectId: string): Promise<{ manifest: Manifest; scripts: Script[] }> {
  // Writes the open scene's waiting edit first; a save that failed stays pending, and its text is used below.
  await flushPendingSave().catch((e: unknown) => console.error(e));
  const store = getStore();
  const [manifest, index] = await Promise.all([store.loadManifest(projectId), store.sceneIndex(projectId)]);
  const bodies = await Promise.all(
    bookScenes(manifest, index).map(async (id) => {
      const waiting = pendingSaveFor(projectId, id);
      if (waiting) return waiting.body;
      // Only a scene gone since the index was read is left out; any other failure stops the export,
      // which must never go out with a scene silently missing (Task 6 review M3).
      return store.readScene(projectId, id).then(
        (scene) => scene.body,
        (e: unknown) => {
          if (e instanceof NotFoundError) return null;
          throw e;
        },
      );
    }),
  );
  return { manifest, scripts: bodies.flatMap((body) => (body === null ? [] : [parseFountain(body)])) };
}
