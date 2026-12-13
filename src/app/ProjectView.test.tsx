import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, memoryLocks, openApp, typeAtEnd, typeText } from './testing';
import { setBookLocks } from './bookLock';
import { JOURNAL_PREFIX } from './unsavedJournal';
import { bookHref } from './router';
import { useProject } from './useProject';
import { pendingSaveFor, scheduleSave } from './autosave';
import { ProjectStore } from '../store/projectStore';
import { setProviders } from '../storage/providers';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef } from '../storage/types';
import { linkProject, openRemoteProject, syncOnce } from '../sync/syncEngine';
import { requestSync, startSync, useSyncStatus, whenSyncIdle } from '../sync/syncScheduler';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  cleanup();
  setBookLocks(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Fake only timeouts: IndexedDB (fake-indexeddb) schedules with setImmediate. */
const fakeTimeouts = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const flush = () => act(() => flushPendingSave());
const main = () => within(screen.getByRole('main'));

describe('scene editor in the book view', () => {
  it('shows "Chapter 2 · Scene 1" and "3 words · target 1,200" for the open scene', async () => {
    const one = await store.createFolder(pid, null, 'One', 'chapter');
    const two = await store.createFolder(pid, null, 'Two', 'chapter');
    await addScene(store, pid, one, 'Opening');
    const id = await addScene(store, pid, two, 'Low water', 'The river dropped.', { wordTarget: 1200 });
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    expect(main().getByText('Chapter 2 · Scene 1')).toBeVisible();
    expect(main().getByText('3 words · target 1,200')).toBeVisible();
    typeAtEnd(editor, ' Then rose.');
    expect(main().getByText('5 words · target 1,200')).toBeVisible();
  });

  it('omits the chapter for a scene outside a chapter, and says "1 word"', async () => {
    await addScene(store, pid, null, 'First');
    const id = await addScene(store, pid, null, 'Second', 'Alone.');
    openApp(bookHref(pid, id));
    await findEditor();
    expect(main().getByText('Scene 2')).toBeVisible();
    expect(main().getByText('1 word')).toBeVisible();
  });

  it('asks for a first scene, or for a choice, when no scene is open', async () => {
    openApp(bookHref(pid));
    expect(await screen.findByText('Add a scene to start writing.')).toBeVisible();
    cleanup();
    await addScene(store, pid, null, 'First');
    openApp(bookHref(pid));
    expect(await screen.findByText('Choose a scene from the binder.')).toBeVisible();
  });

  it('saves 500 ms after typing stops', async () => {
    const id = await addScene(store, pid, null, 'Low water', 'The river');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const write = vi.spyOn(store, 'writeScene');
    fakeTimeouts();
    typeAtEnd(editor, ' dropped');
    await advance(300);
    typeAtEnd(editor, ' *fast*.');
    await advance(499);
    expect(write).not.toHaveBeenCalled();
    await advance(1);
    await flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![1]).toMatchObject({ id, title: 'Low water' });
    expect(write.mock.calls[0]![2]).toBe('The river dropped \\*fast\\*.');
    expect((await store.readScene(pid, id)).body).toBe('The river dropped \\*fast\\*.');
  });

  // In these tests the 500 ms timer never runs (fake timeouts, not advanced), and
  // the write must start from the event alone; `flush()` only awaits its end.
  it('flushes a pending save on pagehide and on switching scene', async () => {
    const a = await addScene(store, pid, null, 'A', 'Alpha.');
    const b = await addScene(store, pid, null, 'B', 'Beta.');
    openApp(bookHref(pid, a));
    const first = await findEditor();
    const write = vi.spyOn(store, 'writeScene');
    fakeTimeouts();
    typeAtEnd(first.editor, ' One.');
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenLastCalledWith(pid, expect.objectContaining({ id: a }), 'Alpha. One.');
    await flush();

    typeAtEnd(first.editor, ' Two.');
    await act(async () => {
      location.hash = bookHref(pid, b);
    });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(pid, expect.objectContaining({ id: a }), 'Alpha. One. Two.');
    vi.useRealTimers(); // findBy* polls with timeouts
    await screen.findByText('Beta.');
    await flush();
    // The old scene's text went to the old scene, and the new scene is untouched.
    expect((await store.readScene(pid, a)).body).toBe('Alpha. One. Two.');
    expect((await store.readScene(pid, b)).body).toBe('Beta.');
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('flushes when the page becomes hidden and when the book view closes', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const write = vi.spyOn(store, 'writeScene');
    fakeTimeouts();
    typeAtEnd(editor, ' One.');
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(write).toHaveBeenLastCalledWith(pid, expect.objectContaining({ id }), 'Alpha. One.');
    await flush();
    visibility.mockRestore();

    typeAtEnd(editor, ' Two.');
    await act(async () => {
      location.hash = '#/';
    });
    expect(write).toHaveBeenCalledTimes(2);
    await flush();
    expect((await store.readScene(pid, id)).body).toBe('Alpha. One. Two.');
  });

  it('flushPendingSave resolves only once the write has completed', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const write = store.writeScene.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'writeScene').mockImplementation(async (...args) => {
      await gate;
      return write(...args);
    });
    typeAtEnd(editor, ' One.');
    let done = false;
    const flushed = flushPendingSave().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    release();
    await act(() => flushed);
    expect((await store.readScene(pid, id)).body).toBe('Alpha. One.');
  });

  it('a store refresh after a save does not reset the document or move the caret', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha beta.');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    act(() => {
      editor.commands.setTextSelection(6); // after "Alpha"
    });
    typeText(editor, ' and');
    await flush();
    await within(screen.getByRole('navigation', { name: 'Binder' })).findByText('3 words'); // the index refresh has landed
    expect(screen.getByRole('textbox', { name: 'Scene text' })).toBe(box);
    expect(editor.state.selection.from).toBe(10);
    typeText(editor, ' gamma');
    expect(editor.getText()).toBe('Alpha and gamma beta.');
    await flush();
    expect((await store.readScene(pid, id)).body).toBe('Alpha and gamma beta.');
  });

  it('reopening a scene whose save is still being written shows the saved text', async () => {
    const a = await addScene(store, pid, null, 'A', 'Alpha.');
    const b = await addScene(store, pid, null, 'B', 'Beta.');
    openApp(bookHref(pid, a));
    const { editor } = await findEditor();
    const write = store.writeScene.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'writeScene').mockImplementation(async (...args) => {
      await gate;
      return write(...args);
    });
    typeAtEnd(editor, ' One.');
    await act(async () => {
      location.hash = bookHref(pid, b);
    });
    await act(async () => {
      location.hash = bookHref(pid, a);
    });
    release();
    await screen.findByText('Alpha. One.');
  });

  it('the same scene loaded again replaces the text only if no edit is waiting', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' One.');
    await act(() => useProject.getState().openScene(id));
    expect((await findEditor()).editor.getText()).toBe('Alpha. One.');

    await flush();
    await store.writeScene(pid, (await store.readScene(pid, id)).meta, 'Changed elsewhere.');
    await act(() => useProject.getState().openScene(id));
    expect((await findEditor()).editor.getText()).toBe('Changed elsewhere.');
  });

  it('keeps the text and says so when a save fails, then retries on the next edit', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = vi.spyOn(store, 'writeScene').mockRejectedValueOnce(new Error('quota'));
    typeAtEnd(editor, ' One.');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save your last changes on this device.');
    expect(editor.getText()).toBe('Alpha. One.');
    typeAtEnd(editor, ' Two.');
    await flush();
    expect(failing).toHaveBeenCalledTimes(2);
    expect((await store.readScene(pid, id)).body).toBe('Alpha. One. Two.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the top bar says "Not saved", not "Saved on this device", while saving fails', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const status = () => document.querySelector('.topbar-status')!;
    expect(status()).toHaveTextContent('Saved on this device');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'writeScene').mockRejectedValueOnce(new Error('quota'));
    typeAtEnd(editor, ' One.');
    await flush();
    expect(status()).toHaveTextContent('Not saved');
    expect(status()).not.toHaveTextContent('Saved on this device');
    typeAtEnd(editor, ' Two.');
    await flush();
    expect(status()).toHaveTextContent('Saved on this device');
  });

  it('unsaved text survives a lasting save failure across scene switches, for every scene', async () => {
    const a = await addScene(store, pid, null, 'A', 'Alpha.');
    const b = await addScene(store, pid, null, 'B', 'Beta.');
    openApp(bookHref(pid, a));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('quota'));
    typeAtEnd((await findEditor()).editor, ' One.');
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save your last changes on this device.');

    await act(async () => {
      location.hash = bookHref(pid, b);
    });
    await screen.findByText('Beta.');
    typeAtEnd((await findEditor()).editor, ' Two.');

    await act(async () => {
      location.hash = bookHref(pid, a);
    });
    // The editor shows the unsaved text, not the stale stored body.
    await screen.findByText('Alpha. One.');
    typeAtEnd((await findEditor()).editor, ' Three.');

    write.mockRestore();
    await flush();
    expect((await store.readScene(pid, a)).body).toBe('Alpha. One. Three.');
    expect((await store.readScene(pid, b)).body).toBe('Beta. Two.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  describe('a newer save queued behind one still being written', () => {
    /** Holds the first write open until `release`; later writes go through `next`. */
    async function setupHeld(first: 'fail' | 'succeed', next: 'fail' | 'succeed') {
      const a = await addScene(store, pid, null, 'A', 'Alpha.');
      const b = await addScene(store, pid, null, 'B', 'Beta.');
      openApp(bookHref(pid, a));
      const { editor } = await findEditor();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const real = store.writeScene.bind(store);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let calls = 0;
      const write = vi.spyOn(store, 'writeScene').mockImplementation(async (...args) => {
        const outcome = ++calls === 1 ? first : next;
        if (calls === 1) await gate;
        if (outcome === 'fail') throw new Error('quota');
        return real(...args);
      });
      typeAtEnd(editor, ' One.');
      const a1 = flushPendingSave(); // A1 is now being written, held open
      await vi.waitFor(() => expect(calls).toBe(1));
      typeAtEnd(editor, ' Two.');
      const a2 = flushPendingSave(); // A2 waits behind A1
      release();
      await act(() => Promise.all([a1, a2]));
      return { a, b, write };
    }

    it('both fail: A keeps the newer text, and reopening A shows it', async () => {
      const { a, b } = await setupHeld('fail', 'fail');
      expect(pendingSaveFor(pid, a)?.body).toBe('Alpha. One. Two.');
      await act(async () => {
        location.hash = bookHref(pid, b);
      });
      await screen.findByText('Beta.');
      await act(async () => {
        location.hash = bookHref(pid, a);
      });
      await screen.findByText('Alpha. One. Two.');
      expect(pendingSaveFor(pid, a)?.body).toBe('Alpha. One. Two.');
    });

    it('the older fails and the newer succeeds: nothing is left to write', async () => {
      const { a, write } = await setupHeld('fail', 'succeed');
      expect(pendingSaveFor(pid, a)).toBeNull();
      expect((await store.readScene(pid, a)).body).toBe('Alpha. One. Two.');
      const before = write.mock.calls.length;
      await flush();
      expect(write.mock.calls.length).toBe(before);
      expect((await store.readScene(pid, a)).body).toBe('Alpha. One. Two.');
    });

    it('the older succeeds late: the disk ends with the newer text', async () => {
      const { a } = await setupHeld('succeed', 'succeed');
      expect((await store.readScene(pid, a)).body).toBe('Alpha. One. Two.');
      expect(pendingSaveFor(pid, a)).toBeNull();
    });
  });

  it('a save into a scene trashed meanwhile is dropped quietly', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' One.');
    await store.trash(pid, id);
    await flush();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a body edit and a card edit within 500 ms are saved in one write', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const write = vi.spyOn(store, 'writeScene');
    fakeTimeouts();
    typeAtEnd(editor, ' One.');
    fireEvent.change(screen.getByLabelText('Scene title'), { target: { value: 'Arrival' } });
    await advance(500);
    await flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![1]).toMatchObject({ id, title: 'Arrival' });
    expect(write.mock.calls[0]![2]).toBe('Alpha. One.');
  });

  it('shows a reload message when the book cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'sceneIndex').mockRejectedValue(new Error('corrupt'));
    openApp(bookHref(pid));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong reading this book. Reload the page to try again.',
    );
  });

  it('shows a reload message when a binder action fails', async () => {
    openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add chapter' }));
    expect(await screen.findByText('Untitled chapter')).toBeVisible();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'createFolder').mockRejectedValue(new Error('disk'));
    await user.click(screen.getByRole('button', { name: 'Add chapter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong reading this book. Reload the page to try again.',
    );
  });
});

describe('unsaved journal', () => {
  const journal = (id: string) => JSON.parse(localStorage.getItem(`inkcomplete:unsaved:${pid}/${id}`) ?? 'null');

  it('is written on every edit, before any save, and removed once the save lands', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' One.');
    expect(journal(id)).toMatchObject({ meta: { id, title: 'A' }, body: 'Alpha. One.' });
    fireEvent.change(screen.getByLabelText('Scene title'), { target: { value: 'Arrival' } });
    expect(journal(id)).toMatchObject({ meta: { title: 'Arrival' }, body: 'Alpha. One.' });
    await flush();
    expect(journal(id)).toBeNull();
  });

  it('keeps the entry when a newer edit happened while the save was being written', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    const real = store.writeScene.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    vi.spyOn(store, 'writeScene').mockImplementation(async (...args) => {
      if (++calls === 1) await gate;
      return real(...args);
    });
    typeAtEnd(editor, ' One.');
    expect(journal(id).duringWrite).toBeUndefined();
    const first = flushPendingSave();
    await vi.waitFor(() => expect(calls).toBe(1));
    typeAtEnd(editor, ' Two.');
    expect(journal(id).duringWrite).toBe(true); // typed while save 1 was being written
    release();
    await act(() => first);
    expect(journal(id)?.body).toBe('Alpha. One. Two.');
    await flush();
    expect(journal(id)).toBeNull();
  });

  it('drops the entry when the scene was trashed before its save', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    typeAtEnd((await findEditor()).editor, ' One.');
    await store.trash(pid, id);
    await flush();
    expect(journal(id)).toBeNull();
  });

  it('saving still works when localStorage refuses writes', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, id));
    typeAtEnd((await findEditor()).editor, ' One.');
    await flush();
    expect((await store.readScene(pid, id)).body).toBe('Alpha. One.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('text journaled before a closed tab is shown when the scene is opened at the next start', async () => {
    const id = await addScene(store, pid, null, 'A', 'Alpha.');
    const meta = (await store.readScene(pid, id)).meta;
    localStorage.setItem(
      `inkcomplete:unsaved:${pid}/${id}`,
      JSON.stringify({
        meta,
        body: 'Alpha. Typed before the tab closed.',
        at: new Date(Date.parse(meta.updated) + 1000).toISOString(),
        token: 'other-tab:1',
      }),
    );
    openApp(bookHref(pid, id));
    expect((await findEditor()).editor.getText()).toBe('Alpha. Typed before the tab closed.');
    expect((await store.readScene(pid, id)).body).toBe('Alpha. Typed before the tab closed.');
    expect(journal(id)).toBeNull();
  });
});

describe('the open scene follows the route', () => {
  it('after "Add scene", the previous scene\'s editor and card are gone at once, so typing cannot rename it', async () => {
    const a = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, a));
    await findEditor();
    const create = store.createScene.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'createScene').mockImplementation(async (...args) => {
      await gate; // the new scene is still being written
      return create(...args);
    });
    const user = userEvent.setup();
    await user.click(within(screen.getByRole('navigation', { name: 'Binder' })).getByRole('button', { name: 'Add scene' }));
    expect(screen.queryByLabelText('Scene title')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull();

    release();
    await vi.waitFor(() => expect(location.hash).not.toBe(bookHref(pid, a)));
    const b = location.hash.split('/s/')[1]!;
    const title = await screen.findByLabelText('Scene title');
    expect(title).toHaveValue('');
    await user.type(title, 'Second');
    await flush();
    expect((await store.readScene(pid, b)).meta.title).toBe('Second');
    expect((await store.readScene(pid, a)).meta.title).toBe('A');
  });

  it('while the routed scene loads, the previous scene\'s editor and card are not shown', async () => {
    const a = await addScene(store, pid, null, 'A', 'Alpha.');
    const b = await addScene(store, pid, null, 'B', 'Beta.');
    openApp(bookHref(pid, a));
    await findEditor();
    const read = store.readScene.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'readScene').mockImplementation(async (p, id) => {
      const result = await read(p, id);
      if (id === b) await gate;
      return result;
    });
    // A pending flush delays openScene(B), so A's draft is still in memory.
    typeAtEnd((await findEditor()).editor, ' More.');
    await act(async () => {
      location.hash = bookHref(pid, b);
    });
    expect(screen.queryByLabelText('Scene title')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull();
    release();
    expect(await screen.findByDisplayValue('B')).toBeVisible();
    expect((await store.readScene(pid, a)).body).toBe('Alpha. More.');
  });

  it('if adding the scene fails, the scene that was open comes back', async () => {
    const a = await addScene(store, pid, null, 'A', 'Alpha.');
    openApp(bookHref(pid, a));
    await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'createScene').mockRejectedValue(new Error('disk'));
    const user = userEvent.setup();
    await user.click(within(screen.getByRole('navigation', { name: 'Binder' })).getByRole('button', { name: 'Add scene' }));
    expect(await screen.findByDisplayValue('A')).toBeVisible();
    expect(location.hash).toBe(bookHref(pid, a));
  });
});

describe('one tab per book', () => {
  it('a book open in another tab shows why and offers to try again, with no editor', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const id = await addScene(store, pid, null, 'First', 'Kept.');
    locks.held.add(`inkcomplete:book:${pid}`);
    openApp(bookHref(pid, id));
    expect(await screen.findByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();
    expect(
      screen.getByText('To keep your text safe, a book can be edited in one tab at a time. Close the other tab, then try again.'),
    ).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Binder' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();
    locks.held.delete(`inkcomplete:book:${pid}`);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const { box } = await findEditor();
    expect(box).toHaveTextContent('Kept.');
    expect(locks.held.has(`inkcomplete:book:${pid}`)).toBe(true);
  });

  it('"Back to books" goes to the home screen, which works while the book is open elsewhere', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    locks.held.add(`inkcomplete:book:${pid}`);
    openApp(bookHref(pid));
    await userEvent.click(await screen.findByRole('button', { name: 'Back to books' }));
    expect(await screen.findByLabelText('Book title')).toBeVisible();
    expect(location.hash).toBe('#/');
  });

  it('leaving the book saves its text, then lets go of the book', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const id = await addScene(store, pid, null, 'First');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    expect(locks.held.has(`inkcomplete:book:${pid}`)).toBe(true);
    typeText(editor, 'Last words.');
    act(() => {
      location.hash = '#/';
    });
    await screen.findByLabelText('Book title');
    await vi.waitFor(() => expect(locks.held.size).toBe(0));
    expect((await store.readScene(pid, id)).body).toBe('Last words.');
  });

  it('text journalled for a book that was open in another tab at start is recovered once this tab opens it', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const id = await addScene(store, pid, null, 'A', 'Older.');
    const meta = (await store.readScene(pid, id)).meta;
    const key = `${JOURNAL_PREFIX}${pid}/${id}`;
    const at = new Date(Date.parse(meta.updated) + 60_000).toISOString();
    localStorage.setItem(key, JSON.stringify({ meta, body: 'Cut off while closing.', at, token: 'gone:1' }));
    locks.held.add(`inkcomplete:book:${pid}`); // the closing tab still holds the book
    openApp(bookHref(pid, id));
    await screen.findByRole('heading', { name: 'This book is open in another tab' });
    expect(localStorage.getItem(key)).not.toBeNull(); // skipped at start
    locks.held.delete(`inkcomplete:book:${pid}`);
    const calls: string[] = [];
    const read = store.readScene.bind(store);
    const write = store.writeScene.bind(store);
    vi.spyOn(store, 'readScene').mockImplementation((...a) => (calls.push('read'), read(...a)));
    vi.spyOn(store, 'writeScene').mockImplementation((...a) => (calls.push('write'), write(...a)));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const { box } = await findEditor();
    expect(box).toHaveTextContent('Cut off while closing.');
    expect(box).not.toHaveTextContent('Older.');
    expect(localStorage.getItem(key)).toBeNull();
    // Recovery reads and writes the scene; the view reads it only after that.
    expect(calls.slice(0, 2)).toEqual(['read', 'write']);
    expect(calls.slice(2)).not.toContain('write');
    expect(calls.length).toBeGreaterThan(2);
  });

  it('a book with no journal entries opens as before', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const id = await addScene(store, pid, null, 'A', 'Stored.');
    const write = vi.spyOn(store, 'writeScene');
    openApp(bookHref(pid, id));
    expect((await findEditor()).box).toHaveTextContent('Stored.');
    expect(write).not.toHaveBeenCalled();
  });

  it('lets go of the book after 5 seconds if its last save never finishes', async () => {
    const locks = memoryLocks();
    setBookLocks(locks);
    const id = await addScene(store, pid, null, 'A');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    fakeTimeouts();
    vi.spyOn(store, 'writeScene').mockReturnValue(new Promise<void>(() => {})); // hangs
    typeText(editor, 'Stuck.');
    act(() => {
      location.hash = '#/';
    });
    await vi.waitFor(() => expect(screen.getByLabelText('Book title')).toBeVisible());
    await advance(4_900);
    expect(locks.held.has(`inkcomplete:book:${pid}`)).toBe(true);
    await advance(200);
    expect(locks.held.size).toBe(0);
  });
});

describe('small screens: the binder folds away after a choice', () => {
  const screenIsSmall = (small: boolean) => {
    window.matchMedia = ((query: string) => ({ matches: small, media: query }) as MediaQueryList) as typeof window.matchMedia;
  };
  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia;
  });
  const binderButton = () => screen.getByRole('button', { name: 'Binder' });
  const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));

  it('choosing a scene closes the binder and puts focus in that scene’s text', async () => {
    screenIsSmall(true);
    const user = userEvent.setup();
    const first = await addScene(store, pid, null, 'First', 'One.');
    await addScene(store, pid, null, 'Second', 'Two.');
    openApp(bookHref(pid, first));
    await findEditor();
    await user.click(binderButton());
    expect(binderButton()).toHaveAttribute('aria-expanded', 'true');
    await user.click(binder().getByRole('link', { name: 'Second' }));
    await vi.waitFor(async () => {
      const { box } = await findEditor();
      expect(box).toHaveTextContent('Two.');
      expect(box).toHaveFocus();
    });
    expect(binderButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('adding a scene from the binder puts focus in the new scene’s text', async () => {
    screenIsSmall(true);
    const user = userEvent.setup();
    const first = await addScene(store, pid, null, 'First', 'One.');
    openApp(bookHref(pid, first));
    await findEditor();
    await user.click(binderButton());
    await user.click(binder().getByRole('button', { name: 'Add scene' }));
    await vi.waitFor(async () => {
      const { box } = await findEditor();
      expect(box).toHaveTextContent('');
      expect(box).toHaveFocus();
    });
    expect(location.hash).not.toBe(bookHref(pid, first));
  });

  it('trashing the open scene leaves focus on the Binder button', async () => {
    screenIsSmall(true);
    const user = userEvent.setup();
    const id = await addScene(store, pid, null, 'Empty');
    openApp(bookHref(pid, id));
    await findEditor();
    await user.click(binderButton());
    await user.click(binder().getByRole('button', { name: 'Actions for Empty' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    await screen.findByText('Add a scene to start writing.');
    await vi.waitFor(() => expect(location.hash).toBe(bookHref(pid)));
    await vi.waitFor(() => expect(binderButton()).toHaveFocus());
    await vi.waitFor(() => expect(binderButton()).toHaveAttribute('aria-expanded', 'false'));
  });

  it('on a wide screen choosing a scene leaves focus where it was', async () => {
    screenIsSmall(false);
    const user = userEvent.setup();
    const first = await addScene(store, pid, null, 'First', 'One.');
    await addScene(store, pid, null, 'Second', 'Two.');
    openApp(bookHref(pid, first));
    await findEditor();
    await user.click(binderButton());
    const link = binder().getByRole('link', { name: 'Second' });
    await user.click(link);
    await vi.waitFor(async () => expect((await findEditor()).box).toHaveTextContent('Two.'));
    expect(link).toHaveFocus();
  });
});

describe('live updates from sync', () => {
  let backing: MemoryBacking;
  let provider: MemoryProvider;
  let stop: (() => void) | null = null;
  let id: string;

  beforeEach(async () => {
    backing = new Map();
    provider = new MemoryProvider(backing, 'gdrive');
    setProviders({ gdrive: provider });
    id = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    await linkProject(store, provider, pid);
  });

  afterEach(async () => {
    stop?.();
    stop = null;
    await whenSyncIdle();
  });

  /** Another device rewrites the scene and pushes it. */
  async function rewriteElsewhere(body: string) {
    const other = new ProjectStore(`other-${Date.now()}-${Math.random()}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, (await store.getBinding(pid))!.ref as ProjectRef);
    const { meta } = await other.readScene(pid, id);
    await other.writeScene(pid, meta, body);
    await syncOnce(other, otherProvider, pid);
  }

  const remoteScene = async () =>
    (await provider.read((await store.getBinding(pid))!.ref as ProjectRef, `manuscript/${id}.md`)).text;

  async function openAndSync() {
    openApp(bookHref(pid, id));
    const found = await findEditor();
    stop = startSync(pid, provider);
    await act(() => whenSyncIdle());
    return found;
  }

  async function pass() {
    await act(async () => {
      requestSync('now');
      await whenSyncIdle();
    });
  }

  it('a pull that changes the open scene, with no pending edit, reloads the editor with the new text', async () => {
    await openAndSync();
    await rewriteElsewhere('The river rose again.');
    await pass();
    await vi.waitFor(async () => expect((await findEditor()).box).toHaveTextContent('The river rose again.'));
    expect(main().getByText('4 words')).toBeVisible();
  });

  it('a pull for the open scene while the writer has a pending edit does not touch the editor', async () => {
    const { box, editor } = await openAndSync();
    await rewriteElsewhere('The river rose again.');
    typeAtEnd(editor, ' Mine.');
    await pass();
    expect(box).toHaveTextContent('The river dropped. Mine.');
    expect((await findEditor()).box).toBe(box);
    // The edit became a conflict: both texts are kept, and the writer is told.
    const [conflict] = await store.listConflicts(pid);
    expect(conflict!.remoteText).toContain('The river rose again.');
    expect(conflict!.localText).toContain('The river dropped. Mine.');
    expect(useSyncStatus.getState().state).toBe('attention');
  });

  it('a pull that lands while the writer types during the pass keeps both texts', async () => {
    const { box, editor } = await openAndSync();
    await rewriteElsewhere('The river rose again.');
    const applyPull = store.applyPull.bind(store);
    vi.spyOn(store, 'applyPull').mockImplementation(async (...a) => {
      const done = await applyPull(...a);
      if (a[1] === `manuscript/${id}.md`) typeAtEnd(editor, ' Mine.');
      return done;
    });
    await pass();
    expect(box).toHaveTextContent('The river dropped. Mine.');
    vi.mocked(store.applyPull).mockRestore();
    await pass();
    expect(box).toHaveTextContent('The river dropped. Mine.');
    const [conflict] = await store.listConflicts(pid);
    expect(conflict!.remoteText).toContain('The river rose again.');
    expect((await store.readScene(pid, id)).body).toBe('The river dropped. Mine.');
    expect(await remoteScene()).toContain('The river rose again.');
  });

  it('a scene the binder names but that has no file here opens as not found, creating nothing', async () => {
    const ghost = 'ghostghost12';
    await store.updateBinder(pid, (b) => [...b, { id: ghost, type: 'scene' }]);
    const read = vi.spyOn(store, 'readScene');
    openApp(bookHref(pid, ghost));
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(pid, ghost));
    await act(() => (read.mock.results[0]!.value as Promise<unknown>).catch(() => {}));
    expect(await screen.findByText('Choose a scene from the binder.')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull();
    await flush();
    expect((await store.listFiles(pid)).map((f) => f.path)).not.toContain(`manuscript/${ghost}.md`);
  });
});

describe('live updates from sync: a scene opened during a pass', () => {
  let backing: MemoryBacking;
  let provider: MemoryProvider;
  let stop: (() => void) | null = null;
  let first: string;
  let second: string;
  /** Lets a pass held by passOpeningSecond go on (also after a failed test). */
  let release = () => {};

  beforeEach(async () => {
    backing = new Map();
    provider = new MemoryProvider(backing, 'gdrive');
    setProviders({ gdrive: provider });
    first = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    second = await addScene(store, pid, null, 'High water', 'The river rose.');
    await linkProject(store, provider, pid);
    openApp(bookHref(pid, first));
    await findEditor();
    stop = startSync(pid, provider);
    await act(() => whenSyncIdle());
  });

  afterEach(async () => {
    release();
    stop?.();
    stop = null;
    await whenSyncIdle();
  });

  const ref = async () => (await store.getBinding(pid))!.ref as ProjectRef;
  const remoteScene = async (sceneId: string) => (await provider.read(await ref(), `manuscript/${sceneId}.md`)).text;

  /** Another device changes the scene and pushes it. */
  async function elsewhere(change: (other: ProjectStore) => Promise<void>) {
    const other = new ProjectStore(`other-${Date.now()}-${Math.random()}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, await ref());
    await change(other);
    await syncOnce(other, otherProvider, pid);
  }
  const rewrite = (sceneId: string, body: string) =>
    elsewhere(async (other) => other.writeScene(pid, (await other.readScene(pid, sceneId)).meta, body));
  const trashElsewhere = (sceneId: string) => elsewhere((other) => other.trash(pid, sceneId));

  /** Runs a pass; once it has started (after its flush), the writer opens the second scene and does `then`. */
  async function passOpeningSecond(then: (editor: Awaited<ReturnType<typeof findEditor>>['editor']) => void = () => {}) {
    let entered!: () => void;
    const inPass = new Promise<void>((r) => (entered = r));
    const gate = new Promise<void>((r) => (release = r));
    const list = provider.list.bind(provider);
    const spy = vi.spyOn(provider, 'list').mockImplementation(async (r) => {
      spy.mockRestore();
      entered();
      await gate;
      return list(r);
    });
    requestSync('now');
    await inPass;
    act(() => {
      location.hash = bookHref(pid, second);
    });
    await vi.waitFor(async () => expect((await findEditor()).box).toHaveTextContent('The river rose.'));
    then((await findEditor()).editor);
    release();
    await act(() => whenSyncIdle());
  }

  async function pass() {
    await act(async () => {
      requestSync('now');
      await whenSyncIdle();
    });
  }

  it('pulled while the writer only reads it: the editor shows the new text', async () => {
    await rewrite(second, 'The river burst its banks.');
    await passOpeningSecond();
    await vi.waitFor(async () => expect((await findEditor()).box).toHaveTextContent('The river burst its banks.'));
  });

  it('pulled while the writer types in it: both texts survive as a conflict', async () => {
    await rewrite(second, 'The river burst its banks.');
    await passOpeningSecond((editor) => typeAtEnd(editor, ' Mine.'));
    const { box } = await findEditor();
    expect(box).toHaveTextContent('The river rose. Mine.');
    await pass();
    expect(box).toHaveTextContent('The river rose. Mine.');
    const conflicts = await store.listConflicts(pid);
    expect(conflicts.map((c) => c.remoteText).join()).toContain('The river burst its banks.');
    expect((await store.readScene(pid, second)).body).toBe('The river rose. Mine.');
    expect(await remoteScene(second)).toContain('The river burst its banks.');
  });

  it('trashed elsewhere while the writer types in it: the typing is kept and pushed back', async () => {
    await trashElsewhere(second);
    await passOpeningSecond((editor) => typeAtEnd(editor, ' Mine.'));
    await flush();
    expect((await store.readScene(pid, second)).body).toBe('The river rose. Mine.');
    await pass();
    expect(await remoteScene(second)).toContain('The river rose. Mine.');
  });

  it('trashed elsewhere while the writer only reads it: the editor closes', async () => {
    await trashElsewhere(second);
    await passOpeningSecond();
    await vi.waitFor(() => expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull());
    await expect(store.readScene(pid, second)).rejects.toThrow();
  });

  it('a keystroke while the remote trash is being applied lands in the trash, not nowhere', async () => {
    await trashElsewhere(second);
    act(() => {
      location.hash = bookHref(pid, second);
    });
    await vi.waitFor(async () => expect((await findEditor()).box).toHaveTextContent('The river rose.'));
    const { editor } = await findEditor();
    const applyRemoteDelete = store.applyRemoteDelete.bind(store);
    vi.spyOn(store, 'applyRemoteDelete').mockImplementation(async (...a) => {
      const done = applyRemoteDelete(...a);
      typeAtEnd(editor, ' Typed in the gap.');
      return done;
    });
    await pass();
    await flush();
    const trash = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => f.text).join()).toContain('The river rose. Typed in the gap.');
  });

  it('a save that reaches a scene sync has just removed is kept in the trash', async () => {
    await trashElsewhere(second);
    act(() => {
      location.hash = bookHref(pid, second);
    });
    await findEditor();
    await vi.waitFor(() => expect(useProject.getState().scene?.meta.id).toBe(second));
    const { meta } = await store.readScene(pid, second);
    await pass();
    scheduleSave({ projectId: pid, meta, body: 'A late save.' });
    await flush();
    const trash = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => f.text).join()).toContain('A late save.');
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${second}`)).toBeNull();
  });

  it('a leftover journal entry for the open scene turns a pull into one conflict, not a pull every pass', async () => {
    const { meta } = await store.readScene(pid, first);
    localStorage.setItem(
      `${JOURNAL_PREFIX}${pid}/${first}`,
      JSON.stringify({ meta, body: 'Left by another tab.', at: meta.updated, token: 'gone:1' }),
    );
    await rewrite(first, 'The river burst its banks.');
    const read = vi.spyOn(provider, 'read');
    await pass();
    await pass();
    expect(await store.listConflicts(pid)).toHaveLength(1);
    read.mockClear();
    await pass();
    await pass();
    expect(read).not.toHaveBeenCalled();
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${first}`)).toBeNull();
  });
});

describe('Rule the World and time by place', () => {
  it('with the route on world, time is credited to planning', async () => {
    const { placeTimeSettled, readPlaceTime } = await import('../goals/placeTime');
    openApp(bookHref(pid, { view: 'world' }));
    await screen.findByText('The Salt Road');
    await vi.waitFor(() => expect(useProject.getState().status).toBe('ready'));
    const now = vi.spyOn(Date, 'now');
    const at = (ms: number) => now.mockReturnValue(Date.UTC(2026, 11, 12, 10) + ms);
    // The recorder starts in an effect once the book is ready: press until a press is counted.
    let t = 0;
    await vi.waitFor(async () => {
      at(t);
      fireEvent.keyDown(document.body, { key: 'Shift' });
      t += 3000;
      at(t);
      fireEvent.keyDown(document.body, { key: 'Shift' });
      const rows = await readPlaceTime(pid, store);
      expect(rows.map((r) => r.planning)[0] ?? 0).toBeGreaterThan(0);
    });
    const rows = await readPlaceTime(pid, store);
    expect(rows.map((r) => [r.book, r.notes, r.sideworld, r.game])).toEqual([[0, 0, 0, 0]]);
    expect(rows[0]!.planning % 3000).toBe(0);
    now.mockRestore();
    await placeTimeSettled();
  });
});

describe('text formatting buttons in the row above the text', () => {
  const FORMAT_NAMES = [
    'Bold (Ctrl+B)',
    'Italic (Ctrl+I)',
    'Underline (Ctrl+U)',
    'Strike through (Ctrl+Shift+X)',
    'Bullet list (Ctrl+Shift+8)',
    'Numbered list (Ctrl+Shift+7)',
  ];
  /** The names of the row's buttons, in order, with the six formatting buttons as one entry. */
  const rowOrder = () =>
    [...document.querySelectorAll<HTMLElement>('.scene-header .scene-tools button, .scene-header .scene-tools [role="group"]')]
      .filter((el) => !el.closest('.format-tools') || el.matches('.format-tools'))
      .map((el) => (el.matches('.format-tools') ? 'Text formatting' : el.getAttribute('aria-label') ?? el.textContent));

  it('a scene has the six buttons after Aa and before Insert picture, and Bold works on its text', async () => {
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    openApp(bookHref(pid, id));
    const { box, editor } = await findEditor();
    const group = await main().findByRole('group', { name: 'Text formatting' });
    await vi.waitFor(() => expect(within(group).getByRole('button', { name: 'Bold (Ctrl+B)' })).toBeEnabled());
    expect(within(group).getAllByRole('button').map((b) => b.getAttribute('title'))).toEqual(FORMAT_NAMES);
    const order = rowOrder();
    expect(order.slice(0, 3)).toEqual(['Aa, how the page looks', 'Text formatting', 'Insert picture']);
    expect(order.at(-1)).toBe('Focus');
    act(() => {
      editor.commands.setTextSelection({ from: 5, to: 10 });
    });
    const user = userEvent.setup();
    await user.click(within(group).getByRole('button', { name: 'Bold (Ctrl+B)' }));
    await vi.waitFor(() => expect(box.querySelector('strong')?.textContent).toBe('river'));
    await vi.waitFor(() => expect(within(group).getByRole('button', { name: 'Bold (Ctrl+B)' })).toHaveAttribute('aria-pressed', 'true'));
  });

  it('a sketchpad has them too', async () => {
    const page = await store.createScene(pid, null, 'Ideas', 'note');
    openApp(bookHref(pid, page.id));
    await findEditor('Sketchpad text');
    const group = await main().findByRole('group', { name: 'Text formatting' });
    await vi.waitFor(() => expect(within(group).getByRole('button', { name: 'Numbered list (Ctrl+Shift+7)' })).toBeEnabled());
    expect(rowOrder().slice(0, 2)).toEqual(['Aa, how the page looks', 'Text formatting']);
  });

  it('a screenplay scene and a screenplay sketchpad have none', async () => {
    const sp = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const id = await addScene(store, sp, null, 'Dock', 'INT. DOCK - NIGHT\n\nMara waits.');
    const page = await store.createScene(sp, null, 'Ideas', 'note');
    openApp(bookHref(sp, id));
    await findEditor();
    expect(document.querySelector('.scene-header .scene-tools')).not.toBeNull();
    expect(screen.queryByRole('group', { name: 'Text formatting' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bold (Ctrl+B)' })).toBeNull();
    cleanup();
    openApp(bookHref(sp, page.id));
    await findEditor('Sketchpad text');
    expect(document.querySelector('.scene-header .scene-tools')).not.toBeNull();
    expect(screen.queryByRole('group', { name: 'Text formatting' })).toBeNull();
  });
});
