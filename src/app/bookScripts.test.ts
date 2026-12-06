import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshStore, addScene } from './testing';
import { loadBookScripts } from './bookScripts';
import { scheduleSave } from './autosave';
import { NotFoundError, type ProjectStore } from '../store/projectStore';

let store: ProjectStore;
beforeEach(async () => {
  store = await freshStore();
});

const texts = (scripts: { lines: { text: string }[] }[]) => scripts.map((s) => s.lines.map((l) => l.text).join('\n'));

describe('loadBookScripts', () => {
  it('reads the scenes in binder order and leaves out note pages and folders holding only note pages', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const act = await store.createFolder(pid, null, 'Act one', 'act');
    await addScene(store, pid, act, 'a', 'INT. DOCK - NIGHT');
    await addScene(store, pid, null, 'b', 'INT. OFFICE - DAY');
    const notes = await store.createFolder(pid, null, 'Research', 'act');
    const inFolder = await store.createScene(pid, notes, 'Boats', 'note');
    await store.writeScene(pid, inFolder, 'Boats are slow.');
    const loose = await store.createScene(pid, null, 'Ideas', 'note');
    await store.writeScene(pid, loose, 'An idea.');
    const { manifest, scripts } = await loadBookScripts(pid);
    expect(manifest.title).toBe('Harbour Lights');
    expect(texts(scripts)).toEqual(['INT. DOCK - NIGHT', 'INT. OFFICE - DAY']);
  });

  it('includes text the writer has typed but not yet saved', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const id = await addScene(store, pid, null, 'a', 'INT. DOCK - NIGHT');
    const meta = (await store.readScene(pid, id)).meta;
    scheduleSave({ projectId: pid, meta, body: 'INT. DOCK - NIGHT\n\nTyped just now.', kind: 'script' });
    const { scripts } = await loadBookScripts(pid);
    expect(texts(scripts)).toEqual(['INT. DOCK - NIGHT\nTyped just now.']);
  });

  // (Task 6 review M3) the export must never go out with a scene silently missing
  it('fails when a scene cannot be read, rather than leave it out', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    await addScene(store, pid, null, 'a', 'INT. DOCK - NIGHT');
    const b = await addScene(store, pid, null, 'b', 'INT. OFFICE - DAY');
    const read = store.readScene.bind(store);
    vi.spyOn(store, 'readScene').mockImplementation((p, id) => (id === b ? Promise.reject(new Error('IndexedDB broke')) : read(p, id)));
    await expect(loadBookScripts(pid)).rejects.toThrow('IndexedDB broke');
  });

  it('leaves out a scene deleted since the binder was read', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    await addScene(store, pid, null, 'a', 'INT. DOCK - NIGHT');
    const b = await addScene(store, pid, null, 'b', 'INT. OFFICE - DAY');
    const read = store.readScene.bind(store);
    vi.spyOn(store, 'readScene').mockImplementation((p, id) => (id === b ? Promise.reject(new NotFoundError('gone')) : read(p, id)));
    expect(texts((await loadBookScripts(pid)).scripts)).toEqual(['INT. DOCK - NIGHT']);
  });
});
