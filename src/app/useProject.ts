import { create } from 'zustand';
import { getStore } from './store';
import { NotFoundError, StorageUnavailableError } from '../store/projectStore';
import type { SceneIndexEntry } from '../store/projectStore';
import { moveNode } from '../project/binder';
import type { FolderLevel, Manifest, SceneMeta } from '../project/types';

export interface OpenScene {
  meta: SceneMeta;
  body: string;
}

export interface ProjectState {
  status: 'loading' | 'ready' | 'storage-unavailable' | 'not-found';
  manifest: Manifest | null;
  index: SceneIndexEntry[];
  openSceneId: string | null;
  scene: OpenScene | null;
  load(projectId: string): Promise<void>;
  openScene(id: string | null): Promise<void>;
  addScene(parentId: string | null): Promise<string>;
  addFolder(parentId: string | null, level: FolderLevel): Promise<string>;
  renameFolder(id: string, title: string): Promise<void>;
  move(id: string, parentId: string | null, index: number): Promise<void>;
  trash(id: string): Promise<void>;
  saveScene(meta: SceneMeta, body: string): Promise<void>;
}

const initial = {
  status: 'loading' as const,
  manifest: null,
  index: [],
  openSceneId: null,
  scene: null,
};

let loadToken = 0;

export const useProject = create<ProjectState>()((set, get) => {
  const pid = (): string => {
    const m = get().manifest;
    if (!m) throw new Error('No project is loaded');
    return m.id;
  };

  /** Re-reads manifest and scene index; the store is the source of truth. */
  const refresh = async (projectId: string): Promise<void> => {
    const store = getStore();
    const [manifest, index] = await Promise.all([store.loadManifest(projectId), store.sceneIndex(projectId)]);
    if (get().manifest?.id === projectId) set({ manifest, index });
  };

  return {
    ...initial,

    async load(projectId) {
      const token = ++loadToken;
      set({ ...initial });
      const store = getStore();
      try {
        await store.open();
        const [manifest, index] = await Promise.all([store.loadManifest(projectId), store.sceneIndex(projectId)]);
        if (token === loadToken) set({ status: 'ready', manifest, index });
      } catch (e) {
        if (token !== loadToken) return;
        if (e instanceof StorageUnavailableError) set({ status: 'storage-unavailable' });
        else if (e instanceof NotFoundError) set({ status: 'not-found' });
        else throw e;
      }
    },

    async openScene(id) {
      set({ openSceneId: id, scene: null });
      if (id === null) return;
      const projectId = get().manifest?.id;
      if (!projectId) return;
      try {
        const scene = await getStore().readScene(projectId, id);
        if (get().openSceneId === id) set({ scene });
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        if (get().openSceneId === id) set({ openSceneId: null });
      }
    },

    async addScene(parentId) {
      const projectId = pid();
      const meta = await getStore().createScene(projectId, parentId, 'Untitled scene');
      await refresh(projectId);
      return meta.id;
    },

    async addFolder(parentId, level) {
      const projectId = pid();
      const id = await getStore().createFolder(projectId, parentId, `New ${level}`, level);
      await refresh(projectId);
      return id;
    },

    async renameFolder(id, title) {
      const projectId = pid();
      const manifest = get().manifest!;
      const rename = (nodes: Manifest['binder']): Manifest['binder'] =>
        nodes.map((n) =>
          n.type !== 'folder' ? n : { ...n, title: n.id === id ? title : n.title, children: rename(n.children) },
        );
      await getStore().saveManifest(projectId, { ...manifest, binder: rename(manifest.binder) });
      await refresh(projectId);
    },

    async move(id, parentId, index) {
      const projectId = pid();
      const manifest = get().manifest!;
      await getStore().saveManifest(projectId, { ...manifest, binder: moveNode(manifest.binder, id, parentId, index) });
      await refresh(projectId);
    },

    async trash(id) {
      const projectId = pid();
      await getStore().trash(projectId, id);
      await refresh(projectId);
      if (get().openSceneId === id) set({ openSceneId: null, scene: null });
    },

    async saveScene(meta, body) {
      const projectId = pid();
      try {
        await getStore().writeScene(projectId, meta, body);
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
      }
      await refresh(projectId);
    },
  };
});

export function resetProject(): void {
  loadToken++;
  useProject.setState({ ...initial });
}
