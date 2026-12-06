// The context the assistant sends about the scene being written, from the open book: the other
// scenes' cards from the store (unsaved edits first) and this scene with the editor's own text.
import { useProject } from './useProject';
import { pendingSaveFor } from './autosave';
import { getStore } from './store';
import { buildContext } from '../assistant/context';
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
