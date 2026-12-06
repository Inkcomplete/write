// Gathers the scenes buildContext and estimateWholeBook take. The scene index holds no facts,
// so each other scene is read from the store per request; what is kept between requests is
// keyed by the scene's `updated` stamp, which every local write and every file pulled by sync
// changes.
import { sceneIds } from '../project/binder';
import { NotFoundError } from '../store/projectStore';
import type { ProjectStore } from '../store/projectStore';
import type { Manifest, SceneMeta } from '../project/types';
import type { ContextScene } from './context';

type Scene = { meta: SceneMeta; body: string };

export interface LoadOptions {
  /** A scene's unsaved text and card (waiting for autosave), used before the stored copy. */
  unsaved?: (sceneId: string) => Scene | null;
  /** Every scene's text, for the whole-book check. Otherwise only the scene being written has it. */
  allText?: boolean;
}

export class ContextScenes {
  private readonly cards = new Map<string, SceneMeta>();

  constructor(private readonly store: Pick<ProjectStore, 'readScene'>) {}

  /**
   * The scenes of the manuscript in binder order (trashed scenes are not in the binder), with
   * `current` — the editor's copy — standing for the scene being written.
   */
  async load(projectId: string, manifest: Pick<Manifest, 'binder'>, current: Scene, options: LoadOptions = {}): Promise<ContextScene[]> {
    const scenes: ContextScene[] = [];
    for (const id of sceneIds(manifest.binder)) {
      if (id === current.meta.id) {
        scenes.push(current);
        continue;
      }
      const pending = options.unsaved?.(id) ?? null;
      const scene = pending ?? (await this.read(projectId, id));
      if (!scene) continue;
      // Unsaved edits still carry the stamp of the last save, so they are never cached under it.
      const meta = pending ? pending.meta : this.card(projectId, scene.meta);
      scenes.push(options.allText ? { meta, body: scene.body } : { meta });
    }
    return scenes;
  }

  private async read(projectId: string, sceneId: string): Promise<Scene | null> {
    try {
      return await this.store.readScene(projectId, sceneId);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  }

  /** The card kept from an earlier request while the scene's stamp is unchanged. */
  private card(projectId: string, meta: SceneMeta): SceneMeta {
    const key = `${projectId}/${meta.id}`;
    const kept = this.cards.get(key);
    if (kept && kept.updated === meta.updated) return kept;
    this.cards.set(key, meta);
    return meta;
  }
}
