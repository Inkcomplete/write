import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setStore } from './store';
import { resetProject, useProject } from './useProject';
import { ProjectStore } from '../store/projectStore';
import type { SceneIndexEntry } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';
import { useNotes } from '../notes/useNotes';
import { serializeNoteFile } from '../notes/noteFile';
import { notePath } from '../project/paths';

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
      expect(await step(() => s().setCell(scene, debt, ' Owes Kell. '))).toBe('saved');
      expect(s().manifest!.cells).toEqual({ [`${scene}:${debt}`]: 'Owes Kell.' });
      await step(() => s().setBeatTemplate('three-acts'));
      expect(await step(() => s().setBeat(scene, 'midpoint'))).toBe(true);
      expect(s().manifest).toMatchObject({ beatTemplate: 'three-acts', beats: { [scene]: 'midpoint' } });
      await step(() => s().removePlotLine(debt));
      expect(s().manifest!.cells).toEqual({});
      expect(s().failed).toBe(false);
    });

    it('setCell says why a note was not saved: its line or scene is gone, or it is too long; nothing fails', async () => {
      await s().load(pid);
      const scene = (await s().addScene(null))!;
      const other = (await s().addScene(null))!;
      const line = (await s().addPlotLine('Debt'))!;
      const kept = (await s().addPlotLine('Love'))!;
      await expect(s().setCell(scene, kept, 'x'.repeat(2001))).resolves.toBe('too-long');
      await store.removePlotLine(pid, line); // another tab or a sync
      await expect(s().setCell(scene, line, 'x')).resolves.toBe('line-gone');
      await store.trash(pid, other);
      await expect(s().setCell(other, kept, 'x')).resolves.toBe('scene-gone');
      await expect(s().setBeat(other, 'setup')).resolves.toBe(false);
      expect(s().manifest!.plotLines.map((p) => p.id)).toEqual([kept]);
      expect(s().failed).toBe(false);
    });

    it('asks for a sync only when the store wrote something', async () => {
      await s().load(pid);
      const scene = (await s().addScene(null))!;
      const line = (await s().addPlotLine(''))!;
      expect(s().manifest!.plotLines[0]!.title).toBe('Plot line 1');
      await s().setCell(scene, line, 'Owes');
      const synced = vi.mocked(requestSync);
      synced.mockClear();
      await s().setCell(scene, line, ' Owes ');
      await s().renamePlotLine(line, '   ');
      await s().movePlotLine(line, 4);
      await s().setBeat(scene, null);
      await s().setBeatTemplate(null);
      await s().removePlotLine('nosuchline00');
      await s().setCell(scene, 'nosuchline00', 'x');
      expect(synced).not.toHaveBeenCalled();
    });

    it('an unexpected failure marks the view failed instead of rejecting', async () => {
      await s().load(pid);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(store, 'addPlotLine').mockRejectedValue(new Error('disk'));
      await expect(s().addPlotLine('Debt')).resolves.toBeNull();
      expect(s().failed).toBe(true);
      useProject.setState({ failed: false });
      vi.spyOn(store, 'setCell').mockRejectedValue(new Error('disk'));
      await expect(s().setCell('a', 'b', 'c')).resolves.toBe('failed');
      expect(s().failed).toBe(true);
    });
  });
});

describe('useProject labels and complete marks', () => {
  async function book() {
    const ch = await store.createFolder(pid, null, 'One', 'chapter');
    const sc = await store.createScene(pid, ch, 'Scene');
    await store.writeScene(pid, sc, 'Words.');
    await s().load(pid);
    vi.mocked(requestSync).mockClear();
    return { ch, sc: sc.id };
  }

  it('each label action changes the store, asks for a sync and refreshes', async () => {
    const { ch, sc } = await book();
    const id = (await s().addLabel('Ask Sam'))!;
    expect(s().manifest!.labels!.at(-1)).toMatchObject({ id, title: 'Ask Sam' });
    await s().renameLabel(id, 'Ask Anna');
    await s().setLabelColour(id, 'violet');
    expect(s().manifest!.labels!.at(-1)).toEqual({ id, title: 'Ask Anna', colour: 'violet' });
    expect(await s().setLabel(ch, id, true)).toBe(true);
    expect(await s().setFolderLabelNote(ch, id, 'by Friday')).toBe(true);
    expect(s().manifest!.binder[0]).toMatchObject({ labels: [id], labelNotes: { [id]: 'by Friday' } });
    expect(await s().setLabel(sc, id, true)).toBe(true);
    expect(await s().setDone(sc, true)).toBe(true);
    expect(s().index.find((e) => e.id === sc)).toMatchObject({ labels: [id], done: true });
    await s().removeLabel(id);
    expect(s().manifest!.labels!.some((l) => l.id === id)).toBe(false);
    expect(vi.mocked(requestSync).mock.calls.length).toBe(8);
  });

  it('a mark for a node that is gone resolves false and does not fail the view', async () => {
    const { sc } = await book();
    await store.trash(pid, sc);
    expect(await s().setDone(sc, true)).toBe(false);
    expect(await s().setLabel('gone00000000', 'rework', true)).toBe(false);
    expect(await s().setFolderLabelNote('gone00000000', 'rework', 'x')).toBe(false);
    expect(s().failed).toBe(false);
  });

  it('a scene with a save waiting has it written first, so the mark is not overwritten by older text', async () => {
    const { sc } = await book();
    const { meta } = await store.readScene(pid, sc);
    const { scheduleSave, resetAutosave } = await import('./autosave');
    scheduleSave({ projectId: pid, meta, body: 'Words typed just now.' });
    expect(await s().setDone(sc, true)).toBe(true);
    await new Promise((r) => setTimeout(r, 600)); // past the autosave delay
    const after = await store.readScene(pid, sc);
    expect(after.body).toBe('Words typed just now.');
    expect(after.meta.done).toBe(true);
    resetAutosave();
  });

  it('a scene whose last changes keep failing to save is not marked over them, and the writer is told', async () => {
    const { sc } = await book();
    const { meta } = await store.readScene(pid, sc);
    const { scheduleSave, resetAutosave } = await import('./autosave');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    scheduleSave({ projectId: pid, meta, body: 'Words that could not be saved.' });
    expect(await s().setDone(sc, true)).toBe(false);
    expect((await store.readScene(pid, sc)).meta.done).toBeUndefined();
    expect(s().notice).toBe('“Scene” was not marked: its last changes could not be saved on this device yet. Try again once they are saved.');
    write.mockRestore();
    resetAutosave();
    expect(await s().setDone(sc, true)).toBe(true);
    expect(s().notice).toBeNull();
  });

  it('the refused-mark notice clears once that scene’s pending save lands, without another mark', async () => {
    const { sc } = await book();
    const { meta } = await store.readScene(pid, sc);
    const { scheduleSave, flushPendingSave, resetAutosave } = await import('./autosave');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    scheduleSave({ projectId: pid, meta, body: 'Words that could not be saved.' });
    expect(await s().setDone(sc, true)).toBe(false);
    expect(s().notice).not.toBeNull();
    write.mockRestore();
    await flushPendingSave();
    expect(s().notice).toBeNull();
    expect((await store.readScene(pid, sc)).body).toBe('Words that could not be saved.');
    resetAutosave();
  });

  it('a mark on another scene succeeding does not clear the notice for this one', async () => {
    const { sc } = await book();
    const other = await store.createScene(pid, null, 'Other');
    await s().load(pid);
    const { meta } = await store.readScene(pid, sc);
    const { scheduleSave, resetAutosave } = await import('./autosave');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk full'));
    scheduleSave({ projectId: pid, meta, body: 'Unsaved.' });
    expect(await s().setDone(sc, true)).toBe(false);
    expect(await s().setDone(other.id, true)).toBe(true);
    expect(s().notice).not.toBeNull();
    write.mockRestore();
    resetAutosave();
  });

  it('a mark made while the open scene is still loading reaches the editor (its next save keeps it)', async () => {
    const { sc } = await book();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read = store.readScene.bind(store);
    const spy = vi.spyOn(store, 'readScene').mockImplementationOnce(async (p, id) => {
      const got = await read(p, id); // read before the mark lands
      await gate;
      return got;
    });
    const opening = s().openScene(sc);
    await new Promise((r) => setTimeout(r, 0));
    expect(await s().setDone(sc, true)).toBe(true);
    release();
    await opening;
    spy.mockRestore();
    expect(s().scene?.meta.done).toBe(true);
  });
});


describe('useProject sections and note pages', () => {
  async function book() {
    const ch = await store.createFolder(pid, null, 'One', 'chapter');
    const sc = await store.createScene(pid, ch, 'Scene');
    await store.writeScene(pid, sc, 'Words.');
    await s().load(pid);
    vi.mocked(requestSync).mockClear();
    return { ch, sc: sc.id };
  }

  it('addFolder makes a section; addScene with note makes a note page titled Untitled note', async () => {
    const { ch } = await book();
    const sec = (await s().addFolder(ch, 'section'))!;
    expect(s().manifest!.binder[0]).toMatchObject({ children: [expect.anything(), { id: sec, level: 'section', title: 'Untitled section' }] });
    const note = (await s().addScene(ch, 'note'))!;
    expect(s().index.find((e) => e.id === note)).toMatchObject({ page: 'note', title: 'Untitled sketchpad' });
    expect(vi.mocked(requestSync).mock.calls.length).toBe(2);
  });

  it('setPageKind changes the kind, asks for a sync, refreshes the index and keeps the text', async () => {
    const { sc } = await book();
    expect(await s().setPageKind(sc, 'note')).toBe(true);
    expect(s().index.find((e) => e.id === sc)).toMatchObject({ page: 'note', words: 1 });
    expect((await store.readScene(pid, sc)).body).toBe('Words.');
    expect(await s().setPageKind(sc, 'text')).toBe(true);
    expect(s().index.find((e) => e.id === sc)!.page).toBe('text');
  });

  it('a scene that is gone resolves false', async () => {
    const { sc } = await book();
    await store.trash(pid, sc);
    expect(await s().setPageKind(sc, 'note')).toBe(false);
    expect(s().failed).toBe(false);
  });

  it('a scene with a save waiting has it written first, so the kind is not overwritten by older text', async () => {
    const { sc } = await book();
    const { meta } = await store.readScene(pid, sc);
    const { scheduleSave, resetAutosave } = await import('./autosave');
    scheduleSave({ projectId: pid, meta, body: 'Words typed just now.' });
    expect(await s().setPageKind(sc, 'note')).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    const after = await store.readScene(pid, sc);
    expect(after.body).toBe('Words typed just now.');
    expect(after.meta.page).toBe('note');
    resetAutosave();
  });
});

describe('useProject and the notes of the open book', () => {
  const noteText = (id: string, text: string) =>
    serializeNoteFile({ id, kind: 'note', note: id, target: null, on: '', source: 'writer', at: '2026-12-06T09:00:00Z', text });

  it('opening the book loads its notes', async () => {
    await store.writeRawFile(pid, notePath('aaaaaaaaaaaa'), noteText('aaaaaaaaaaaa', 'Hello'));
    await s().load(pid);
    expect(useNotes.getState()).toMatchObject({ projectId: pid, notes: [{ id: 'aaaaaaaaaaaa', text: 'Hello' }] });
  });

  it('refreshBook after a pulled note file shows it', async () => {
    await s().load(pid);
    expect(useNotes.getState().notes).toEqual([]);
    expect(await store.applyPull(pid, notePath('bbbbbbbbbbbb'), noteText('bbbbbbbbbbbb', 'From the other device'), 'rev-1', null)).toBe(true);
    await s().refreshBook(pid);
    expect(useNotes.getState().notes.map((x) => x.text)).toEqual(['From the other device']);
  });

  it('a refresh of the book reads its notes again', async () => {
    await s().load(pid);
    await store.writeRawFile(pid, notePath('cccccccccccc'), noteText('cccccccccccc', 'Later'));
    await s().refresh();
    expect(useNotes.getState().notes.map((x) => x.text)).toEqual(['Later']);
  });

  it('opening another book shows only its notes; closing the book clears them', async () => {
    await store.writeRawFile(pid, notePath('aaaaaaaaaaaa'), noteText('aaaaaaaaaaaa', 'Hello'));
    await s().load(pid);
    const other = (await store.createProject('Q', 'novel')).id;
    await s().load(other);
    expect(useNotes.getState()).toMatchObject({ projectId: other, notes: [] });
    resetProject();
    expect(useNotes.getState()).toMatchObject({ projectId: null, notes: [], unreadable: 0 });
  });
});

describe('useProject and the world of the open book (Rule the World)', () => {
  it('opening the book loads its world; a refresh reads it again; closing the book clears it', async () => {
    const { useWorld } = await import('./useWorld');
    const board = await store.createBoard(pid, 'Places');
    await store.createCard(pid, { boardId: board, title: 'Devourers', x: 80, y: 80 });
    await s().load(pid);
    expect(useWorld.getState().projectId).toBe(pid);
    expect([...useWorld.getState().world.cards.values()].map((c) => c.title)).toEqual(['Devourers']);
    await store.createCard(pid, { boardId: board, title: 'Tide', x: 380, y: 80 });
    await s().refresh();
    expect([...useWorld.getState().world.cards.values()].map((c) => c.title).sort()).toEqual(['Devourers', 'Tide']);
    resetProject();
    expect(useWorld.getState().projectId).toBeNull();
    expect(useWorld.getState().world.cards.size).toBe(0);
  });
});
