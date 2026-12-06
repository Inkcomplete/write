// The context the assistant sends about the scene being written, from the open book: the other
// scenes' cards from the store (unsaved edits first) and this scene with the editor's own text.
import { useProject } from './useProject';
import { pendingSaveFor } from './autosave';
import { getStore } from './store';
import { buildContext, titleOf, type ContextInput } from '../assistant/context';
import type { SceneMeta } from '../project/types';
import { loadContextScenes } from '../assistant/contextScenes';
import type { ContextLoader } from '../editor/continuePlugin';

export function bookContext(projectId: string, sceneId: string): ContextLoader {
  return async (body) => {
    const { manifest, scene } = useProject.getState();
    if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
    const meta = pendingSaveFor(projectId, sceneId)?.meta ?? (scene?.meta.id === sceneId ? scene.meta : null);
    if (!meta) throw new Error('The scene is not open.');
    const scenes = await loadContextScenes(getStore(), projectId, manifest, { meta, body }, {
      unsaved: (id) => pendingSaveFor(projectId, id),
    });
    return buildContext({ manifest, scenes, currentSceneId: sceneId, bible: [] });
  };
}

/** The scene's latest text and card: unsaved edits first, then the store. */
async function latestScene(projectId: string, sceneId: string): Promise<{ meta: SceneMeta; body: string }> {
  return pendingSaveFor(projectId, sceneId) ?? (await getStore().readScene(projectId, sceneId));
}

/** The context of a question about scene `sceneId`, with its latest text, and its title. */
export async function askContext(projectId: string, sceneId: string): Promise<{ stable: string[]; scene: string; title: string }> {
  const latest = await latestScene(projectId, sceneId);
  return { ...(await bookContext(projectId, sceneId)(latest.body)), title: titleOf(latest.meta) };
}

/** Every scene of the open book with its full text (unsaved edits first), for the whole-book check. */
export async function wholeBookInput(projectId: string): Promise<ContextInput> {
  const { manifest } = useProject.getState();
  if (!manifest || manifest.id !== projectId) throw new Error('The book is not open.');
  const scenes = await loadContextScenes(getStore(), projectId, manifest, null, {
    unsaved: (id) => pendingSaveFor(projectId, id),
    allText: true,
  });
  return { manifest, scenes, currentSceneId: '', bible: [] };
}
