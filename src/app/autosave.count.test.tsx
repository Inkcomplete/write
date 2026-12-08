// Step 10, T3 (preflight F4, F14, F18, F35): words are counted at the edit in the book view and
// reach this device's record after a written save. Counting rides beside the save and can never
// make it fail, wait or change (constraint 1).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave, scheduleSave, useBibleDraft, useSaveStatus } from './autosave';
import { JOURNAL_PREFIX, recoverBook } from './unsavedJournal';
import { useProject } from './useProject';
import { bookHref } from './router';
import { countsSettled, onCounted, resetCounter, type Counted } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { setWordictPrefs, usePrefs } from '../goals/prefs';
import { parseStats, statsPath } from '../goals/stats';
import { todayWords, useProgress } from '../goals/useProgress';
import { currentPromise, promiseSettled, usePromise } from '../goals/usePromise';
import { readPlaceTime } from '../goals/placeTime';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let sceneId: string;
const today = () => localDay(new Date());

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  await countsSettled();
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

const record = async (projectId = pid) => {
  const row = await store.db.files.get([projectId, statsPath(await deviceId(store))]);
  return row ? parseStats(row.text).days : null;
};
const saved = async () => {
  await act(() => flushPendingSave());
  await countsSettled();
};

describe('counting in the book view', () => {
  it('counts typing once, after the save that holds it, on today’s date', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it fell.');
    expect(await record()).toBeNull(); // counted in memory; the record follows the save
    await saved();
    expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose. Then it fell.');
    expect(await record()).toEqual({ [today()]: { added: 3, removed: 0 } });
    typeAtEnd(editor, ' More');
    await saved();
    await saved(); // a second flush with nothing new counts nothing again
    expect(await record()).toEqual({ [today()]: { added: 4, removed: 0 } });
  });

  it('counts words taken out as removed, edit by edit', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' One two three');
    act(() => {
      editor.commands.setContent('<p>The tide.</p>');
    });
    await saved();
    expect(await record()).toEqual({ [today()]: { added: 3, removed: 4 } });
  });

  it('a record that cannot be written leaves the save as it was: the text lands, the journal clears, no failure is shown, the error is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const fail of [
      () => {
        throw new Error('throws at once');
      },
      () => Promise.reject(new Error('rejects')),
    ]) {
      vi.spyOn(store, 'addCounted').mockImplementation(fail as never);
      openApp(bookHref(pid, sceneId));
      const { editor } = await findEditor();
      typeAtEnd(editor, ' Still saved.');
      await saved();
      expect((await store.readScene(pid, sceneId)).body).toMatch(/Still saved\.$/);
      expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toBeNull();
      expect(useSaveStatus.getState().failed).toBe(false);
      expect(error).toHaveBeenCalled();
      cleanup();
      error.mockClear();
    }
  });

  it('a write of the record that never finishes delays no save', async () => {
    vi.spyOn(store, 'addCounted').mockReturnValue(new Promise(() => {}));
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' One.');
    await act(() => flushPendingSave());
    typeAtEnd(editor, ' Two.');
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose. One. Two.');
    resetCounter(); // the hung write is forgotten, so the test can end
  });

  it('a listener that throws changes nothing about the edit or its save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const stop = onCounted(() => {
      throw new Error('listener');
    });
    try {
      openApp(bookHref(pid, sceneId));
      const { editor } = await findEditor();
      typeAtEnd(editor, ' Then it fell.');
      expect(editor.getText()).toBe('The tide rose. Then it fell.');
      await saved();
      expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose. Then it fell.');
      expect(await record()).toEqual({ [today()]: { added: 3, removed: 0 } });
    } finally {
      stop();
    }
  });

  it('pasted text counts as written (F35)', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      // As a paste lands (jsdom has no clipboard events): one edit that brings a whole paragraph.
      editor.commands.insertContent('<p>Pasted from elsewhere, five words.</p>');
    });
    await saved();
    expect(await record()).toEqual({ [today()]: { added: 5, removed: 0 } });
  });

  it('opening scenes, and a draft loaded again, count nothing', async () => {
    const other = await addScene(store, pid, null, 'Low water', 'Mara waited by the river all day.');
    const counted: Counted[] = [];
    const stop = onCounted((c) => counted.push(c));
    openApp(bookHref(pid, sceneId));
    await findEditor();
    act(() => {
      location.hash = bookHref(pid, other);
    });
    await vi.waitFor(async () => expect((await findEditor()).editor.getText()).toContain('Mara'));
    await saved();
    stop();
    expect(counted).toEqual([]);
    expect(await record()).toBeNull();
  });

  it('a note page is not counted', async () => {
    const note = await addScene(store, pid, null, 'Ideas', 'Scraps.', { page: 'note' });
    openApp(bookHref(pid, note));
    const { editor } = await findEditor('Note page text');
    typeAtEnd(editor, ' More scraps here.');
    await saved();
    expect((await store.readScene(pid, note)).body).toBe('Scraps. More scraps here.');
    expect(await record()).toBeNull();
  });

  it('with counting off on this device nothing is counted (F18)', async () => {
    setWordictPrefs({ count: false });
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it fell.');
    await saved();
    expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose. Then it fell.');
    expect(await record()).toBeNull();
  });

  it('a story bible entry is not counted', async () => {
    const created = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, created, 'Keeps the lighthouse.');
    await act(() => useProject.getState().load(pid));
    await act(() => useProject.getState().openBibleEntry(created.id));
    const { result } = renderHook(() => useBibleDraft(pid));
    await vi.waitFor(() => expect(result.current.draft).not.toBeNull());
    act(() => result.current.edit(created.id, { body: 'Keeps the lighthouse, and a cat.' }));
    await saved();
    expect((await store.readBibleEntry(pid, created.id)).body).toBe('Keeps the lighthouse, and a cat.');
    expect(await record()).toBeNull();
  });

  it('a save scheduled outside a draft (no edit seen) counts nothing', async () => {
    const meta = (await store.readScene(pid, sceneId)).meta;
    scheduleSave({ projectId: pid, meta, body: 'The tide rose. Words from elsewhere.' });
    await saved();
    expect(await record()).toBeNull();
  });
});

describe('counting in a screenplay', () => {
  it('typing in the script editor is counted the same way', async () => {
    const script = (await store.createProject('Harbour Lights', 'screenplay')).id;
    const scene = await addScene(store, script, null, 'Dock', 'INT. DOCK - NIGHT\n\nMara waits.');
    openApp(bookHref(script, scene));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' And waits.');
    await saved();
    expect((await store.readScene(script, scene)).body).toContain('And waits.');
    expect(await record(script)).toEqual({ [today()]: { added: 2, removed: 0 } });
  });
});

describe('the book view and useProgress', () => {
  it('opening a book starts its session; typing moves it at once; leaving the book closes it', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    await vi.waitFor(() => expect(useProgress.getState().projectId).toBe(pid));
    typeAtEnd(editor, ' Then it fell.');
    expect(useProgress.getState().sessionWords).toBe(3);
    expect(todayWords(useProgress.getState())).toBe(3);
    cleanup();
    expect(useProgress.getState().projectId).toBeNull();
  });
});

describe('a failed save, the journal applied in the same tab, then the save retried (T3 review M1)', () => {
  it('counts the words once', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'writeScene').mockRejectedValueOnce(new Error('transient'));
    typeAtEnd(editor, ' Then it fell again.');
    await act(() => flushPendingSave()); // fails once: the save and the journal keep the text
    await recoverBook(store, pid); // entering the book again applies the journal
    await saved(); // the kept save is retried and written
    expect(await record()).toEqual({ [today()]: { added: 4, removed: 0 } });
    expect(todayWords(useProgress.getState())).toBe(4);
  });
});

describe('the promise and time by place beside the save (step 10, T4)', () => {
  const opened = async () => {
    openApp(bookHref(pid, sceneId));
    const found = await findEditor();
    await waitFor(() => expect(usePromise.getState().projectId).toBe(pid));
    await act(() => promiseSettled());
    return found;
  };

  it('typing in a scene runs the promise of the open book', async () => {
    const { editor } = await opened();
    expect(await usePromise.getState().make(10, 5, false)).toBe(true);
    typeAtEnd(editor, ' Then it fell.');
    expect(currentPromise(usePromise.getState())).toMatchObject({ wordsDone: 3, state: 'open' });
    await saved();
  });

  for (const how of ['fails', 'never answers'] as const) {
    it(`a Wordict database that ${how} cannot fail or hold back a save`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { editor } = await opened();
      await usePromise.getState().make(10, null, false);
      if (how === 'fails') vi.spyOn(store.wordict, 'transaction').mockRejectedValue(new Error('quota'));
      else vi.spyOn(store.wordict, 'transaction').mockReturnValue(new Promise(() => {}) as never);
      typeAtEnd(editor, ' Still saved.');
      window.dispatchEvent(new Event('pagehide')); // the promise and the time are written now
      document.dispatchEvent(new KeyboardEvent('keydown'));
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose. Still saved.');
      expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toBeNull();
      expect(useSaveStatus.getState().failed).toBe(false);
      typeAtEnd(editor, ' Twice.');
      await act(() => flushPendingSave());
      expect((await store.readScene(pid, sceneId)).body).toBe('The tide rose. Still saved. Twice.');
      if (how === 'fails') await act(() => promiseSettled());
      await countsSettled();
    });
  }

  it('presses in a scene are timed as the book, on a note page as notes', async () => {
    // The clock moves only by the gaps given here (real milliseconds between presses are far below them).
    const real = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + offset);
    await opened();
    const press = (ms: number) => {
      offset += ms;
      document.dispatchEvent(new KeyboardEvent('keydown'));
    };
    press(0);
    press(4000);
    const note = (await store.createScene(pid, null, 'Ideas', 'note')).id;
    act(() => {
      location.hash = bookHref(pid, note);
    });
    await findEditor('Note page text');
    press(3000);
    const [row] = await readPlaceTime(pid, store);
    expect(Math.round(row!.book / 1000)).toBe(4);
    expect(Math.round(row!.notes / 1000)).toBe(3);
  });
});
