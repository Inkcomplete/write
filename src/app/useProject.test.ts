import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setStore } from './store';
import { resetProject, useProject } from './useProject';
import { ProjectStore } from '../store/projectStore';
import type { SceneIndexEntry } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
}));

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

afterEach(() => {
  vi.restoreAllMocks();
});

const s = () => useProject.getState();

describe('useProject', () => {
  it('loads a project', async () => {
    await s().load(pid);
    expect(s().status).toBe('ready');
    expect(s().manifest?.title).toBe('P');
  });

  it('keeps the story bible index: loads it, adds, saves a rename, and trashes', async () => {
    const mara = await store.createBibleEntry(pid, 'character', 'Mara');
    await s().load(pid);
    expect(s().bible.map((e) => e.id)).toEqual([mara.id]);
    const id = (await s().addBibleEntry('place'))!;
    expect(s().bible.map((e) => e.title)).toEqual(['Mara', 'Untitled place']);
    expect(await s().saveBibleEntry({ ...mara, title: 'Zed' }, 'x')).toBe(true);
    expect(s().bible.map((e) => e.title)).toEqual(['Zed', 'Untitled place']);
    await s().openBibleEntry(id);
    await s().trashBibleEntry(id);
    expect(s().bible.map((e) => e.id)).toEqual([mara.id]);
    expect(s().openBibleId).toBeNull();
    expect(s().bibleEntry).toBeNull();
    await s().trashBibleEntry(mara.id); // another entry: the open one is left alone
  });

  it('refreshes the story bible index when the book is refreshed', async () => {
    await s().load(pid);
    await store.createBibleEntry(pid, 'note', 'Tides');
    await s().refreshBook(pid);
    expect(s().bible.map((e) => e.title)).toEqual(['Tides']);
  });

  it('reports an unknown project as not-found', async () => {
    await s().load('zzzzzzzzzzzz');
    expect(s().status).toBe('not-found');
    expect(s().manifest).toBeNull();
  });

  it('adds scenes and folders, moves, renames, trashes', async () => {
    await s().load(pid);
    const folder = (await s().addFolder(null, 'chapter'))!;
    const scene = (await s().addScene(folder))!;
    expect(s().index.map((e) => e.id)).toEqual([scene]);
    const second = (await s().addScene(null))!;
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
    const id = (await s().addScene(null))!;
    await s().openScene(id);
    expect(s().openSceneId).toBe(id);
    expect(s().scene?.meta.id).toBe(id);
    await s().openScene(null);
    expect(s().scene).toBeNull();
  });

  it('saves a scene and refreshes the index', async () => {
    await s().load(pid);
    const id = (await s().addScene(null))!;
    await s().openScene(id);
    await s().saveScene({ ...s().scene!.meta, title: 'Low water' }, 'The river dropped.');
    expect(s().index[0]).toMatchObject({ title: 'Low water', words: 3 });
  });

  it('swallows NotFoundError when saving a trashed scene, rethrows others', async () => {
    await s().load(pid);
    const id = (await s().addScene(null))!;
    await s().openScene(id);
    const meta = s().scene!.meta;
    await s().trash(id);
    await expect(s().saveScene(meta, 'late')).resolves.toBe(false);
    expect(s().index).toEqual([]);
    store.writeScene = async () => {
      throw new Error('boom');
    };
    await expect(s().saveScene(meta, 'x')).rejects.toThrow('boom');
  });

  it('names new chapters "Untitled chapter" and leaves new scene titles empty', async () => {
    await s().load(pid);
    const folder = (await s().addFolder(null, 'chapter'))!;
    const scene = (await s().addScene(folder))!;
    expect(s().manifest!.binder[0]).toMatchObject({ title: 'Untitled chapter', level: 'chapter' });
    expect(s().index.find((e) => e.id === scene)?.title).toBe('');
  });

  it('a slow openScene(X) resolving after openScene(Y) leaves Y open', async () => {
    await s().load(pid);
    const x = (await store.createScene(pid, null, 'X')).id;
    const y = (await store.createScene(pid, null, 'Y')).id;
    const read = store.readScene.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'readScene').mockImplementation(async (p, id) => {
      const result = await read(p, id);
      if (id === x) await gate;
      return result;
    });
    const slow = s().openScene(x);
    await s().openScene(y);
    release();
    await slow;
    expect(s().openSceneId).toBe(y);
    expect(s().scene?.meta.title).toBe('Y');
  });

  it('applies refreshes in the order the actions were made', async () => {
    await s().load(pid);
    const index = store.sceneIndex.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    vi.spyOn(store, 'sceneIndex').mockImplementation(async (p): Promise<SceneIndexEntry[]> => {
      const result = await index(p);
      if (++calls === 1) await gate; // the first refresh reads early but answers late
      return result;
    });
    const first = s().addScene(null);
    await vi.waitFor(() => expect(calls).toBe(1));
    await s().addScene(null);
    release();
    await first;
    expect(s().index).toHaveLength(2);
    expect(s().manifest!.binder).toHaveLength(2);
  });

  it('marks an unexpected load failure as an error instead of rejecting', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'loadManifest').mockRejectedValue(new Error('corrupt'));
    await expect(s().load(pid)).resolves.toBeUndefined();
    expect(s().status).toBe('error');
    expect(logged).toHaveBeenCalled();
  });

  it('marks an unexpected binder action failure as failed instead of rejecting', async () => {
    await s().load(pid);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'createScene').mockRejectedValue(new Error('disk'));
    await expect(s().addScene(null)).resolves.toBeNull();
    expect(s().failed).toBe(true);
    vi.spyOn(store, 'readScene').mockRejectedValue(new Error('disk'));
    useProject.setState({ failed: false });
    await expect(s().openScene('aaaaaaaaaaaa')).resolves.toBeUndefined();
    expect(useProject.getState().failed).toBe(true);
  });

  it('saves into the project the save was made in', async () => {
    await s().load(pid);
    const id = (await s().addScene(null))!;
    const meta = (await store.readScene(pid, id)).meta;
    const other = (await store.createProject('Other', 'novel')).id;
    await s().load(other);
    await s().saveScene({ ...meta, title: 'Kept' }, 'Body.', pid);
    expect((await store.readScene(pid, id)).meta.title).toBe('Kept');
    expect(s().manifest!.id).toBe(other);
    expect(s().index).toEqual([]);
  });
  it('moving a row keeps chapters another tab added since this tab read the binder', async () => {
    await s().load(pid);
    const scene = (await s().addScene(null))!;
    const theirs = await store.createFolder(pid, null, 'Theirs', 'chapter'); // not seen by this tab
    await s().move(scene, null, 5);
    expect((await store.loadManifest(pid)).binder.map((n) => n.id)).toEqual([theirs, scene]);
    expect(s().manifest!.binder.map((n) => n.id)).toEqual([theirs, scene]);
  });

  it('renaming a chapter keeps chapters another tab added since this tab read the binder', async () => {
    await s().load(pid);
    const mine = (await s().addFolder(null, 'chapter'))!;
    const theirs = await store.createFolder(pid, null, 'Theirs', 'chapter');
    await s().renameFolder(mine, 'Mine');
    expect((await store.loadManifest(pid)).binder).toMatchObject([
      { id: mine, title: 'Mine' },
      { id: theirs, title: 'Theirs' },
    ]);
  });

  it('a move during a long import keeps the chapters imported so far', async () => {
    await s().load(pid);
    const scene = (await s().addScene(null))!;
    const imported = await store.createFolder(pid, null, 'Imported', 'chapter');
    await store.createScene(pid, imported, 'Imported scene');
    await s().move(scene, imported, 0);
    const binder = (await store.loadManifest(pid)).binder;
    expect(binder.map((n) => n.id)).toEqual([imported]);
    expect(binder[0]!.type === 'folder' && binder[0]!.children).toHaveLength(2);
  });

  it('a move or rename of a row another tab removed does nothing and refreshes', async () => {
    await s().load(pid);
    const folder = (await s().addFolder(null, 'chapter'))!;
    const scene = (await s().addScene(null))!;
    await store.trash(pid, folder);
    const theirs = await store.createFolder(pid, null, 'Theirs', 'chapter');
    const saved = vi.spyOn(store, 'saveManifest');
    await s().renameFolder(folder, 'Gone');
    await s().move(scene, folder, 0);
    expect(saved).not.toHaveBeenCalled();
    expect((await store.loadManifest(pid)).binder.map((n) => n.id)).toEqual([scene, theirs]);
    expect(s().manifest!.binder.map((n) => n.id)).toEqual([scene, theirs]);
    expect(s().failed).toBe(false);
  });

  describe('plot grid actions', () => {
    it('each one changes the store, asks for a sync and refreshes the manifest', async () => {
      await s().load(pid);
      const scene = (await s().addScene(null))!;
      const synced = vi.mocked(requestSync);
      const step = async (action: () => Promise<unknown>) => {
        synced.mockClear();
        const result = await action();
        expect(synced).toHaveBeenCalledWith('edit');
        expect(s().manifest).toEqual(await store.loadManifest(pid));
        return result;
      };
      const debt = (await step(() => s().addPlotLine('Debt'))) as string;
      const love = (await step(() => s().addPlotLine('Love'))) as string;
      expect(s().manifest!.plotLines).toEqual([{ id: debt, title: 'Debt' }, { id: love, title: 'Love' }]);
      await step(() => s().renamePlotLine(debt, 'The debt'));
      await step(() => s().movePlotLine(love, 0));
      expect(s().manifest!.plotLines.map((p) => p.title)).toEqual(['Love', 'The debt']);
      expect(await step(() => s().setCell(scene, debt, ' Owes Kell. '))).toBe(true);
      expect(s().manifest!.cells).toEqual({ [`${scene}:${debt}`]: 'Owes Kell.' });
      await step(() => s().setBeatTemplate('three-acts'));
      expect(await step(() => s().setBeat(scene, 'midpoint'))).toBe(true);
      expect(s().manifest).toMatchObject({ beatTemplate: 'three-acts', beats: { [scene]: 'midpoint' } });
      await step(() => s().removePlotLine(debt));
      expect(s().manifest!.cells).toEqual({});
      expect(s().failed).toBe(false);
    });

    it('a cell or beat for a plot line or scene that is gone resolves false and refreshes, without failing', async () => {
      await s().load(pid);
      const scene = (await s().addScene(null))!;
      const line = (await s().addPlotLine('Debt'))!;
      await store.removePlotLine(pid, line); // another tab or a sync
      await store.trash(pid, scene);
      await expect(s().setCell(scene, line, 'x')).resolves.toBe(false);
      await expect(s().setBeat(scene, 'setup')).resolves.toBe(false);
      expect(s().manifest!.plotLines).toEqual([]);
      expect(s().failed).toBe(false);
    });

    it('an unexpected failure marks the view failed instead of rejecting', async () => {
      await s().load(pid);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(store, 'addPlotLine').mockRejectedValue(new Error('disk'));
      await expect(s().addPlotLine('Debt')).resolves.toBeNull();
      expect(s().failed).toBe(true);
    });
  });
});
