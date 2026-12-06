// Gathers the scenes buildContext and estimateWholeBook take. The scene index holds no facts,
// so each other scene is read afresh from the store on every request. Nothing is kept between
// requests: a file edited outside the app and pulled by sync keeps its `updated` stamp, so a
// stamp cannot tell whether a scene changed.
import { sceneIds } from '../project/binder';
import { scenePage } from '../project/sceneFile';
import { NotFoundError } from '../store/projectStore';
import type { ProjectStore } from '../store/projectStore';
import type { Manifest, SceneMeta } from '../project/types';
import type { ContextScene } from './context';
import type { SceneExt } from '../project/paths';

type Scene = { meta: SceneMeta; body: string };
type Stored = Scene & { ext?: SceneExt };

export interface LoadOptions {
  /** A scene's unsaved text and card (waiting for autosave), used before the stored copy; `ext`: its file's kind. */
  unsaved?: (sceneId: string) => Stored | null;
  /** Every scene's text, for the whole-book check. Otherwise only the scene being written has it. */
  allText?: boolean;
  /**
   * The book's own scene files (`fountain` in a screenplay): a scene whose stored file is of the
   * other kind (a stray `.fountain` in a novel, a `.md` in a screenplay) is never sent.
   */
  ext?: SceneExt;
}

/**
 * The scenes of the manuscript in binder order (trashed scenes are not in the binder), with
 * `current` — the editor's copy — standing for the scene being written (none for the whole book
 * when no scene is open).
 */
export async function loadContextScenes(
  store: Pick<ProjectStore, 'readScene'>,
  projectId: string,
  manifest: Pick<Manifest, 'binder'>,
  current: Scene | null,
  options: LoadOptions = {},
): Promise<ContextScene[]> {
  const scenes: ContextScene[] = [];
  for (const id of sceneIds(manifest.binder)) {
    if (current && id === current.meta.id) {
      scenes.push(current);
      continue;
    }
    const scene: Stored | null = options.unsaved?.(id) ?? (await readOrNull(store, projectId, id));
    // A note page is not manuscript: never sent as another scene, nor as part of the whole book.
    if (!scene || scenePage(scene.meta) === 'note') continue;
    if (options.ext && scene.ext !== undefined && scene.ext !== options.ext) continue;
    scenes.push(options.allText ? scene : { meta: scene.meta });
  }
  return scenes;
}

async function readOrNull(store: Pick<ProjectStore, 'readScene'>, projectId: string, sceneId: string): Promise<Stored | null> {
  try {
    return await store.readScene(projectId, sceneId);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
}
