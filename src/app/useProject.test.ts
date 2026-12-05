import { beforeEach, describe, expect, it } from 'vitest';
import { setStore } from './store';
import { resetProject, useProject } from './useProject';
import { ProjectStore } from '../store/projectStore';

let n = 0;
let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = new ProjectStore(`up-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  resetProject();
  pid = (await store.createProject('P', 'novel')).id;
});

const s = () => useProject.getState();

describe('useProject', () => {
  it('loads a project', async () => {
    await s().load(pid);
    expect(s().status).toBe('ready');
    expect(s().manifest?.title).toBe('P');
  });

  it('reports an unknown project as not-found', async () => {
    await s().load('zzzzzzzzzzzz');
    expect(s().status).toBe('not-found');
    expect(s().manifest).toBeNull();
  });

  it('adds scenes and folders, moves, renames, trashes', async () => {
    await s().load(pid);
    const folder = await s().addFolder(null, 'chapter');
    const scene = await s().addScene(folder);
    expect(s().index.map((e) => e.id)).toEqual([scene]);
    const second = await s().addScene(null);
    await s().move(second, folder, 0);
    const f = s().manifest!.binder[0]!;
    expect(f.type === 'folder' && f.children.map((c) => c.id)).toEqual([second, scene]);
    await s().renameFolder(folder, 'One');
    expect(s().manifest!.binder[0]).toMatchObject({ title: 'One' });
    await s().trash(scene);
    expect(s().index.map((e) => e.id)).toEqual([second]);
  });

  it('opens a scene and loads its content', async () => {
    await s().load(pid);
    const id = await s().addScene(null);
    await s().openScene(id);
    expect(s().openSceneId).toBe(id);
    expect(s().scene?.meta.id).toBe(id);
    await s().openScene(null);
    expect(s().scene).toBeNull();
  });

  it('saves a scene and refreshes the index', async () => {
    await s().load(pid);
    const id = await s().addScene(null);
    await s().openScene(id);
    await s().saveScene({ ...s().scene!.meta, title: 'Low water' }, 'The river dropped.');
    expect(s().index[0]).toMatchObject({ title: 'Low water', words: 3 });
  });

  it('swallows NotFoundError when saving a trashed scene, rethrows others', async () => {
    await s().load(pid);
    const id = await s().addScene(null);
    await s().openScene(id);
    const meta = s().scene!.meta;
    await s().trash(id);
    await expect(s().saveScene(meta, 'late')).resolves.toBeUndefined();
    expect(s().index).toEqual([]);
    store.writeScene = async () => {
      throw new Error('boom');
    };
    await expect(s().saveScene(meta, 'x')).rejects.toThrow('boom');
  });
});
