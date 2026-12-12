// Autosave and the draft for story bible entries. The scene versions of these tests go through the
// book view (ProjectView.test.tsx); entries have no editor yet (Task 4B), so these drive the same
// machinery directly: scheduleSave, flushPendingSave, useFlushOnLeave, useBibleDraft and useProject.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { addScene, freshStore } from './testing';
import {
  SAVE_DELAY_MS,
  flushPendingSave,
  hasPendingSave,
  pendingBibleSaveFor,
  pendingSaveFor,
  renameEntry,
  scheduleSave,
  useBibleDraft,
  useFlushOnLeave,
  useSaveStatus,
  useSceneDraft,
} from './autosave';
import { BIBLE_JOURNAL_PREFIX, JOURNAL_PREFIX } from './unsavedJournal';
import { useProject } from './useProject';
import type { ProjectStore } from '../store/projectStore';
import type { BibleMeta } from '../project/types';
import { parseBibleFile } from '../project/bibleFile';

let store: ProjectStore;
let pid: string;
let entry: BibleMeta;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const created = await store.createBibleEntry(pid, 'character', 'Mara');
  await store.writeBibleEntry(pid, created, 'Keeps the lighthouse.');
  entry = (await store.readBibleEntry(pid, created.id)).meta;
  localStorage.clear();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await flushPendingSave();
  localStorage.clear();
});

/** Fake only timeouts: IndexedDB (fake-indexeddb) schedules with setImmediate. */
const fakeTimeouts = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const journal = (id: string) => JSON.parse(localStorage.getItem(`${BIBLE_JOURNAL_PREFIX}${pid}/${id}`) ?? 'null');
const saveEntry = (body: string, meta: Partial<BibleMeta> = {}) =>
  scheduleSave({ kind: 'bible', projectId: pid, meta: { ...entry, ...meta }, body });
const stored = () => store.readBibleEntry(pid, entry.id);

describe('autosave of a story bible entry', () => {
  it('saves 500 ms after typing stops, in one write', async () => {
    const write = vi.spyOn(store, 'writeBibleEntry');
    fakeTimeouts();
    saveEntry('Keeps the lighthouse. Tall');
    await advance(300);
    saveEntry('Keeps the lighthouse. Tall and quiet.', { aliases: ['Mar'] });
    await advance(SAVE_DELAY_MS - 1);
    expect(write).not.toHaveBeenCalled();
    await advance(1);
    await act(() => flushPendingSave());
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![1]).toMatchObject({ id: entry.id, title: 'Mara', aliases: ['Mar'] });
    expect((await stored()).body).toBe('Keeps the lighthouse. Tall and quiet.');
    expect((await stored()).meta.aliases).toEqual(['Mar']);
  });

  it('flushPendingSave writes at once and resolves only once the write has completed', async () => {
    const real = store.writeBibleEntry.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'writeBibleEntry').mockImplementation(async (...a) => {
      await gate;
      return real(...a);
    });
    saveEntry('Flushed.');
    let done = false;
    const flushed = flushPendingSave().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    release();
    await flushed;
    expect((await stored()).body).toBe('Flushed.');
  });

  it('flushes on pagehide, when the page becomes hidden, and when the book view closes', async () => {
    const write = vi.spyOn(store, 'writeBibleEntry');
    fakeTimeouts();
    const view = renderHook(() => useFlushOnLeave());
    saveEntry('One.');
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(write).toHaveBeenLastCalledWith(pid, expect.objectContaining({ id: entry.id }), 'One.');
    await act(() => flushPendingSave());

    saveEntry('One. Two.');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(write).toHaveBeenLastCalledWith(pid, expect.objectContaining({ id: entry.id }), 'One. Two.');
    await act(() => flushPendingSave());
    visibility.mockRestore();

    saveEntry('One. Two. Three.');
    await act(async () => view.unmount());
    expect(write).toHaveBeenCalledTimes(3);
    await act(() => flushPendingSave());
    expect((await stored()).body).toBe('One. Two. Three.');
  });

  it('a scene and an entry waiting together are each written to their own file', async () => {
    const sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    const sceneMeta = (await store.readScene(pid, sceneId)).meta;
    scheduleSave({ projectId: pid, meta: sceneMeta, body: 'The river rose.' });
    saveEntry('Tall.');
    expect(pendingSaveFor(pid, sceneId)?.body).toBe('The river rose.');
    expect(pendingSaveFor(pid, entry.id)).toBeNull();
    expect(pendingBibleSaveFor(pid, entry.id)?.body).toBe('Tall.');
    expect(pendingBibleSaveFor(pid, sceneId)).toBeNull();
    expect([hasPendingSave(pid, sceneId), hasPendingSave(pid, entry.id)]).toEqual([true, true]);
    await flushPendingSave();
    expect((await store.readScene(pid, sceneId)).body).toBe('The river rose.');
    expect((await stored()).body).toBe('Tall.');
    expect((await store.listFiles(pid)).map((f) => f.path).sort()).toEqual(
      [`bible/${entry.id}.md`, `manuscript/${sceneId}.md`, 'project.json'].sort(),
    );
    expect(hasPendingSave(pid, entry.id)).toBe(false);
  });

  it('keeps the text and says so when a save fails, then retries on the next flush', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'writeBibleEntry').mockRejectedValueOnce(new Error('quota'));
    saveEntry('Kept.');
    await flushPendingSave();
    expect(useSaveStatus.getState().failed).toBe(true);
    expect(pendingBibleSaveFor(pid, entry.id)?.body).toBe('Kept.');
    expect(journal(entry.id)?.body).toBe('Kept.');
    await flushPendingSave();
    expect(useSaveStatus.getState().failed).toBe(false);
    expect((await stored()).body).toBe('Kept.');
    expect(journal(entry.id)).toBeNull();
  });

  it('a save into an entry trashed meanwhile is dropped quietly, with its journal record', async () => {
    saveEntry('Too late.');
    await store.trashBibleEntry(pid, entry.id);
    await flushPendingSave();
    expect(useSaveStatus.getState().failed).toBe(false);
    expect(journal(entry.id)).toBeNull();
    expect((await store.listFiles(pid)).map((f) => f.path)).not.toContain(`bible/${entry.id}.md`);
  });
});

describe('unsaved journal for a story bible entry', () => {
  it('is written on every edit, before any save, under the entry prefix, and removed once the save lands', async () => {
    saveEntry('One.');
    expect(journal(entry.id)).toMatchObject({ meta: { id: entry.id, title: 'Mara', type: 'character' }, body: 'One.' });
    saveEntry('One.', { title: 'Mara Vel' });
    expect(journal(entry.id)).toMatchObject({ meta: { title: 'Mara Vel' }, body: 'One.' });
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${entry.id}`)).toBeNull();
    await flushPendingSave();
    expect(journal(entry.id)).toBeNull();
  });

  it('keeps the record when a newer edit happened while the save was being written', async () => {
    const real = store.writeBibleEntry.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    vi.spyOn(store, 'writeBibleEntry').mockImplementation(async (...a) => {
      if (++calls === 1) await gate;
      return real(...a);
    });
    saveEntry('One.');
    expect(journal(entry.id).duringWrite).toBeUndefined();
    const first = flushPendingSave();
    await vi.waitFor(() => expect(calls).toBe(1));
    saveEntry('One. Two.');
    expect(journal(entry.id).duringWrite).toBe(true);
    release();
    await first;
    expect(journal(entry.id)?.body).toBe('One. Two.');
    await flushPendingSave();
    expect(journal(entry.id)).toBeNull();
    expect((await stored()).body).toBe('One. Two.');
  });
});

describe('the open story bible entry', () => {
  async function openEntry(id = entry.id) {
    await act(() => useProject.getState().load(pid));
    await act(() => useProject.getState().openBibleEntry(id));
  }

  it('opens from the store; an edit goes to the draft, the journal and autosave', async () => {
    await openEntry();
    const { result } = renderHook(() => useBibleDraft(pid));
    expect(result.current.draft).toMatchObject({ meta: { id: entry.id, title: 'Mara' }, body: 'Keeps the lighthouse.' });
    act(() => result.current.edit(entry.id, { body: 'Keeps the lighthouse. Tall.', meta: { aliases: ['Mar'] } }));
    expect(result.current.draft).toMatchObject({ body: 'Keeps the lighthouse. Tall.', meta: { aliases: ['Mar'] } });
    expect(journal(entry.id)?.body).toBe('Keeps the lighthouse. Tall.');
    expect(result.current.metaOf(entry.id)?.aliases).toEqual(['Mar']);
    await act(() => flushPendingSave());
    expect((await stored()).body).toBe('Keeps the lighthouse. Tall.');
    expect((await stored()).meta.aliases).toEqual(['Mar']);
    // A store refresh after the save does not reload the draft.
    const key = result.current.draft!.key;
    await act(() => useProject.getState().refresh());
    expect(result.current.draft!.key).toBe(key);
  });

  it('switching to a scene and back shows the unsaved text, even while saving fails', async () => {
    const sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    await openEntry();
    const { result } = renderHook(() => ({ bible: useBibleDraft(pid), scene: useSceneDraft(pid) }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeBibleEntry').mockRejectedValue(new Error('quota'));
    act(() => result.current.bible.edit(entry.id, { body: 'Unsaved.' }));
    await act(() => flushPendingSave());
    await act(() => useProject.getState().openBibleEntry(null));
    await act(() => useProject.getState().openScene(sceneId));
    expect(result.current.scene.draft?.body).toBe('The river dropped.');
    expect(result.current.bible.draft).toBeNull();
    // Edits meant for the entry are ignored once it is no longer open.
    act(() => result.current.bible.edit(entry.id, { body: 'Stray.' }));
    expect(pendingBibleSaveFor(pid, entry.id)?.body).toBe('Unsaved.');
    await act(() => useProject.getState().openScene(null));
    await act(() => useProject.getState().openBibleEntry(entry.id));
    expect(result.current.bible.draft?.body).toBe('Unsaved.');
    write.mockRestore();
    await act(() => flushPendingSave());
    expect((await stored()).body).toBe('Unsaved.');
    expect((await store.readScene(pid, sceneId)).body).toBe('The river dropped.');
  });

  it('the same entry loaded again replaces the text only if no edit is waiting', async () => {
    await openEntry();
    const { result } = renderHook(() => useBibleDraft(pid));
    act(() => result.current.edit(entry.id, { body: 'Mine.' }));
    await act(() => useProject.getState().openBibleEntry(entry.id));
    expect(result.current.draft?.body).toBe('Mine.');
    await act(() => flushPendingSave());
    await store.writeBibleEntry(pid, (await stored()).meta, 'Changed elsewhere.');
    await act(() => useProject.getState().openBibleEntry(entry.id));
    expect(result.current.draft?.body).toBe('Changed elsewhere.');
  });

  it('reopening an entry whose save is still being written shows the saved text', async () => {
    await openEntry();
    const { result } = renderHook(() => useBibleDraft(pid));
    const real = store.writeBibleEntry.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'writeBibleEntry').mockImplementation(async (...a) => {
      await gate;
      return real(...a);
    });
    act(() => result.current.edit(entry.id, { body: 'Being written.' }));
    const flushed = flushPendingSave();
    await act(() => useProject.getState().openBibleEntry(null));
    release();
    await act(async () => {
      await flushed;
      await useProject.getState().openBibleEntry(entry.id);
    });
    expect(result.current.draft?.body).toBe('Being written.');
  });

  it('an entry with no file opens as not found', async () => {
    await openEntry('ghostghost12');
    expect(useProject.getState()).toMatchObject({ openBibleId: null, bibleEntry: null, failed: false });
  });

  it('showPulledBibleEntry and closeBibleEntry act only on the entry that is open', async () => {
    await openEntry();
    const pulled = { meta: { ...entry, title: 'Mara Vel' }, body: 'Pulled.' };
    act(() => useProject.getState().showPulledBibleEntry(pid, 'otherotherxx', pulled));
    expect(useProject.getState().bibleEntry?.body).toBe('Keeps the lighthouse.');
    act(() => useProject.getState().showPulledBibleEntry(pid, entry.id, pulled));
    expect(useProject.getState().bibleEntry).toEqual(pulled);
    act(() => useProject.getState().closeBibleEntry('another-book', entry.id));
    expect(useProject.getState().openBibleId).toBe(entry.id);
    act(() => useProject.getState().closeBibleEntry(pid, entry.id));
    expect(useProject.getState()).toMatchObject({ openBibleId: null, bibleEntry: null });
  });

  it('saveBibleEntry resolves false, not an error, when the entry is gone', async () => {
    await openEntry();
    await store.trashBibleEntry(pid, entry.id);
    expect(await useProject.getState().saveBibleEntry(entry, 'x', pid)).toBe(false);
    expect(parseBibleFile((await store.listFiles(pid)).find((f) => f.path.startsWith('trash/'))!.text).body).toBe(
      'Keeps the lighthouse.',
    );
  });
});

describe('renameEntry for an entry that is not open', () => {
  it('waits for an earlier save of the entry still being written, so the rename keeps its newer text', async () => {
    const real = store.writeBibleEntry.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    vi.spyOn(store, 'writeBibleEntry').mockImplementation(async (...a) => {
      if (++calls === 1) await gate;
      return real(...a);
    });
    saveEntry('Keeps the lighthouse. And the lamp.');
    const earlier = flushPendingSave();
    await vi.waitFor(() => expect(calls).toBe(1));
    const renamed = renameEntry(pid, entry.id, 'Mara Vel');
    await new Promise((r) => setTimeout(r, 20));
    release();
    await earlier;
    expect(await renamed).toBe(true);
    await flushPendingSave();
    const after = await stored();
    expect(after.meta.title).toBe('Mara Vel');
    expect(after.body).toBe('Keeps the lighthouse. And the lamp.');
  });
});
