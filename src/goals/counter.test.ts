// Counting at the edit (step 10, preflight F4, F14, F15): memory, listeners, and the flush to this
// device's record after a written save.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftWords, countRecovered, countedEdit, countsSettled, flushCounted, onBookInput, onCounted, onRecord, resetCounter, waitingCounts, type Counted } from './counter';
import { deviceId } from './device';
import { setWordictPrefs, usePrefs } from './prefs';
import { localDay } from './days';
import { parseStats, statsPath } from './stats';
import { asClaudesChange } from '../history/claudesChange';
import { freshStore } from '../app/testing';
import * as appStore from '../app/store';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
const stops: (() => void)[] = [];
const listen = <T>(on: (fn: (e: T) => void) => () => void): T[] => {
  const got: T[] = [];
  stops.push(on((e) => got.push(e)));
  return got;
};
const record = async () => {
  const row = await store.db.files.get([pid, statsPath(await deviceId(store))]);
  return row ? parseStats(row.text).days : null;
};
const DAY = '2026-12-08';
const at = new Date(2026, 11, 8, 10, 0); // local time

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  resetCounter();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

describe('countedEdit', () => {
  it('tells input listeners of every edit and counted listeners of each change in words, on the local day of the edit', () => {
    const inputs = listen(onBookInput);
    const counted = listen<Counted>(onCounted);
    countedEdit(pid, 's1', 10, 13, 1, at);
    countedEdit(pid, 's1', 13, 13, 2, at);
    countedEdit(pid, 's1', 13, 11, 3, at);
    expect(inputs).toHaveLength(3);
    expect(counted).toEqual([
      { projectId: pid, sceneId: 's1', day: DAY, delta: 3, at: at.getTime() },
      { projectId: pid, sceneId: 's1', day: DAY, delta: -2, at: at.getTime() },
    ]);
    expect(localDay(at)).toBe(DAY);
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 3, removed: 2 }]);
    expect(waitingCounts('other')).toEqual([]);
  });

  it('a listener that throws stops neither the count nor the other listeners; the error is logged', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    stops.push(
      onCounted(() => {
        throw new Error('listener');
      }),
    );
    const counted = listen<Counted>(onCounted);
    expect(() => countedEdit(pid, 's1', 0, 4, 1, at)).not.toThrow();
    expect(counted).toHaveLength(1);
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 4, removed: 0 }]);
    expect(error).toHaveBeenCalled();
  });
});

describe('flushCounted', () => {
  it('writes what a written save of that scene holds, edit by edit: +120 then −30 is { added: 120, removed: 30 }', async () => {
    countedEdit(pid, 's1', 0, 120, 1, at);
    countedEdit(pid, 's1', 120, 90, 2, at);
    await flushCounted(pid, 's1', 2);
    expect(await record()).toEqual({ [DAY]: { added: 120, removed: 30 } });
    expect(waitingCounts(pid)).toEqual([]);
  });

  it('leaves edits made after the save, and other scenes’ edits, waiting for their own saves', async () => {
    countedEdit(pid, 's1', 0, 5, 1, at);
    countedEdit(pid, 's2', 0, 7, 2, at);
    countedEdit(pid, 's1', 5, 8, 3, at);
    await flushCounted(pid, 's1', 1);
    expect(await record()).toEqual({ [DAY]: { added: 5, removed: 0 } });
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 10, removed: 0 }]);
    await flushCounted(pid, 's1', 3);
    await flushCounted(pid, 's2', 2);
    expect(await record()).toEqual({ [DAY]: { added: 15, removed: 0 } });
    await flushCounted(pid, 's2', 2); // nothing waits: nothing written
    expect(await record()).toEqual({ [DAY]: { added: 15, removed: 0 } });
  });

  it('counts still being written are still waiting, until the record that holds them is told', async () => {
    const real = store.addCounted.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'addCounted').mockImplementation(async (...a) => {
      await gate;
      return real(...a);
    });
    const records = listen<unknown>((fn) => onRecord((projectId, result) => fn({ projectId, result, waiting: waitingCounts(pid) })));
    countedEdit(pid, 's1', 0, 6, 1, at);
    const done = flushCounted(pid, 's1', 1);
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 6, removed: 0 }]);
    release();
    await done;
    expect(records).toEqual([{ projectId: pid, result: { status: 'written', file: expect.objectContaining({ days: { [DAY]: { added: 6, removed: 0 } } }) }, waiting: [] }]);
  });

  it('a failed write keeps the counts for the next save, which writes them once; the error is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const add = vi.spyOn(store, 'addCounted').mockRejectedValueOnce(new Error('quota'));
    countedEdit(pid, 's1', 0, 9, 1, at);
    await flushCounted(pid, 's1', 1);
    expect(error).toHaveBeenCalled();
    expect(await record()).toBeNull();
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 9, removed: 0 }]);
    countedEdit(pid, 's1', 9, 10, 2, at);
    await flushCounted(pid, 's1', 2);
    expect(await record()).toEqual({ [DAY]: { added: 10, removed: 0 } });
    expect(add).toHaveBeenCalledTimes(2);
  });

  it('a store that throws at once, or a device id that cannot be read, never makes it throw or reject', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const transaction = vi.spyOn(store.wordict, 'transaction').mockRejectedValue(new Error('blocked'));
    countedEdit(pid, 's1', 0, 2, 1, at);
    await expect(flushCounted(pid, 's1', 1)).resolves.toBeUndefined();
    transaction.mockRestore();
    vi.spyOn(store, 'addCounted').mockImplementation(() => {
      throw new Error('sync throw');
    });
    await expect(flushCounted(pid, 's1', 1)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(2);
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 2, removed: 0 }]);
  });

  it('when the store cannot be had at all, the counts wait for the next save and are written once (T3 review M7)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    countedEdit(pid, 's1', 0, 4, 1, at);
    vi.spyOn(appStore, 'getStore').mockImplementationOnce(() => {
      throw new Error('no database here');
    });
    await expect(flushCounted(pid, 's1', 1)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(waitingCounts(pid)).toEqual([{ day: DAY, added: 4, removed: 0 }]);
    countedEdit(pid, 's1', 4, 5, 2, at);
    await flushCounted(pid, 's1', 2);
    expect(await record()).toEqual({ [DAY]: { added: 5, removed: 0 } });
    expect(waitingCounts(pid)).toEqual([]);
  });

  it('an unreadable record: nothing is written, the counts are dropped, and the listeners are told', async () => {
    const bad = '{ "formatVersion": 1, "device": ';
    await store.writeRawFile(pid, statsPath(await deviceId(store)), bad);
    const records = listen<unknown>((fn) => onRecord((projectId, result) => fn({ projectId, result })));
    countedEdit(pid, 's1', 0, 3, 1, at);
    await flushCounted(pid, 's1', 1);
    expect((await store.db.files.get([pid, statsPath(await deviceId(store))]))!.text).toBe(bad);
    expect(records).toEqual([{ projectId: pid, result: { status: 'blocked' } }]);
    expect(waitingCounts(pid)).toEqual([]);
  });
});

describe('DraftWords', () => {
  const draft = (body: string, key = 'k1', page?: 'note') => ({ key, meta: page ? { id: 's1', page } : { id: 's1' }, body });

  it('counts each body edit against the words of the draft as it was, and a loaded draft from its own count', () => {
    const counted = listen<Counted>(onCounted);
    const words = new DraftWords();
    words.edit(pid, draft('One two'), 'One two three', 1);
    words.edit(pid, draft('One two three'), 'One two three four five', 2);
    // A pull, a restore or a replace loads a draft (a new key): 40 words arriving are not an edit.
    const loaded = 'word '.repeat(40);
    words.edit(pid, draft(loaded, 'k2'), `${loaded}more`, 3);
    expect(counted.map((c) => c.delta)).toEqual([1, 2, 1]);
  });

  it('does not count Claude’s change, and counts the writer’s typing after it from the words it left', () => {
    const counted = listen<Counted>(onCounted);
    const inputs = listen(onBookInput);
    const words = new DraftWords();
    const claudes = 'The tide rose. ' + 'and the quay flooded under the grey sky that morning, slowly and quietly too.';
    asClaudesChange(() => words.edit(pid, draft('The tide rose.'), claudes, 1));
    words.edit(pid, draft(claudes), `${claudes} Six words typed by the writer.`, 2);
    expect(counted.map((c) => c.delta)).toEqual([6]);
    expect(inputs).toHaveLength(1);
  });

  it('counts nothing in a note page, or while counting is off on this device', () => {
    const counted = listen<Counted>(onCounted);
    const inputs = listen(onBookInput);
    const words = new DraftWords();
    words.edit(pid, draft('A note', 'k1', 'note'), 'A note page, longer', 1);
    setWordictPrefs({ count: false });
    words.edit(pid, draft('One'), 'One two', 2);
    setWordictPrefs({ count: true });
    words.edit(pid, draft('One two'), 'One two three', 3);
    expect(counted.map((c) => c.delta)).toEqual([1]);
    expect(inputs).toHaveLength(1);
  });
});

describe('countRecovered', () => {
  it('counts the recovered words once, on the day of the recovery, against the stored text', async () => {
    await countRecovered(store, pid, { id: 's1' }, 'The tide rose.', 'The tide rose. Then it fell.', undefined);
    expect(await record()).toEqual({ [localDay(new Date())]: { added: 3, removed: 0 } });
    await countRecovered(store, pid, { id: 's1' }, 'The tide rose. Then it fell.', 'The tide rose. Then it fell.', undefined);
    await countRecovered(store, pid, { id: 's1' }, 'One two three four', 'One', undefined);
    expect(await record()).toEqual({ [localDay(new Date())]: { added: 3, removed: 3 } });
  });

  it('counts nothing for a note page, for Claude’s change, a restore or a replace, or while counting is off', async () => {
    await countRecovered(store, pid, { id: 's1', page: 'note' }, '', 'Words in a note page.', undefined);
    for (const keep of ['assistant', 'restore', 'replace'] as const) await countRecovered(store, pid, { id: 's1' }, '', 'Words that came by a change.', keep);
    setWordictPrefs({ count: false });
    await countRecovered(store, pid, { id: 's1' }, '', 'Words typed while off.', undefined);
    expect(await record()).toBeNull();
  });

  it('never rejects when the store fails, and logs it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'addCounted').mockRejectedValue(new Error('quota'));
    await expect(countRecovered(store, pid, { id: 's1' }, '', 'Words.', undefined)).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });
});

describe('countsSettled', () => {
  it('waits for every write of counts started so far', async () => {
    countedEdit(pid, 's1', 0, 2, 1, at);
    void flushCounted(pid, 's1', 1);
    await countsSettled();
    expect(await record()).toEqual({ [DAY]: { added: 2, removed: 0 } });
  });
});
