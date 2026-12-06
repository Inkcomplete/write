// The scenes of the open screenplay as the exports read them: the book's scenes in binder order
// (note pages, and folders that hold only note pages, left out: bookScenes, exactly as the page count
// on screen), each parsed. Text the writer has typed but not yet saved is included.
import { flushPendingSave, pendingSaveFor } from './autosave';
import { getStore } from './store';
import { bookScenes } from '../project/binder';
import { parseFountain, type Script } from '../screenplay/fountain';
import type { Manifest } from '../project/types';

export async function loadBookScripts(projectId: string): Promise<{ manifest: Manifest; scripts: Script[] }> {
  // Writes the open scene's waiting edit first; a save that failed stays pending, and its text is used below.
  await flushPendingSave().catch((e: unknown) => console.error(e));
  const store = getStore();
  const [manifest, index] = await Promise.all([store.loadManifest(projectId), store.sceneIndex(projectId)]);
  const bodies = await Promise.all(
    bookScenes(manifest, index).map(async (id) => {
      const waiting = pendingSaveFor(projectId, id);
      if (waiting) return waiting.body;
      return store.readScene(projectId, id).then(
        (scene) => scene.body,
        () => null, // gone since the index was read
      );
    }),
  );
  return { manifest, scripts: bodies.flatMap((body) => (body === null ? [] : [parseFountain(body)])) };
}
