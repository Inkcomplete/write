// The promise on this device (step 10, section H): the store over the rules, with a fake clock.
// Edits come in through the counter, as the editor sends them; the rows go to the Wordict database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WRITE_EVERY_MS, currentPromise, promiseSettled, usePromise } from './usePromise';
import { countedEdit } from './counter';
import { addDays, localDay } from './days';
import { setWordictPrefs, usePrefs } from './prefs';
import { standingKey, type PromiseRow } from './wordictDb';
import { freshStore } from '../app/testing';
import { setStore } from '../app/store';
import { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let seq = 0;
const S = 1000;
const MIN = 60 * S;
const state = () => usePromise.getState();
const current = () => currentPromise(state());
const stored = async (id = current()!.id) => store.wordict.promises.get(id);
const rowsIn = async (s = store, projectId = pid) => s.wordict.promises.where('projectId').equals(projectId).toArray();

/** An edit in the book now (the clock is fake): `words` net words, as the counter sends it. */
const edit = (words = 0, projectId = pid) => countedEdit(projectId, 'scene1', 100, 100 + words, ++seq);
/** Moves the fake clock and runs the timers due, letting the database answer. */
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await promiseSettled();
};
/** A key every second for `seconds`. */
const typeFor = async (seconds: number) => {
  for (let i = 0; i < seconds; i++) {
    await pass(S);
    edit();
  }
};

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10, 0, 0));
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  if (state().projectId) state().close(state().projectId!);
  await promiseSettled();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

describe('making a promise', () => {
  it('nothing until the writer promises; then an open row for today, kept on this device', async () => {
    await state().load(pid);
    expect(current()).toBeNull();
    expect(await state().make(25, null, false)).toBe(true);
    expect(current()).toMatchObject({ projectId: pid, day: '2026-12-08', minutes: 25, words: null, state: 'open', standing: false });
    expect(await stored()).toEqual(current());
  });

  it('refuses a promise out of range, a second one while one is open, and any with counting off', async () => {
    await state().load(pid);
    expect(await state().make(481, null, false)).toBe(false);
    expect(await state().make(null, null, false)).toBe(false);
    expect(await state().make(10, null, false)).toBe(true);
    expect(await state().make(20, null, false)).toBe(false);
    expect(state().rows).toHaveLength(1);
    setWordictPrefs({ count: false });
    await state().stopEarly(null);
    expect(await state().make(20, null, false)).toBe(false);
  });
});

describe('the clock runs only while the writer types', () => {
  it('typing credits time; a 61-second pause credits a minute; words count', async () => {
    await state().load(pid);
    await state().make(10, 50, false);
    edit(3);
    await typeFor(20);
    expect(current()!.typedMs).toBe(20 * S);
    await pass(61 * S);
    edit(2);
    expect(current()).toMatchObject({ typedMs: 20 * S + MIN, wordsDone: 5 });
  });

  it('the device asleep for hours: one edit after the gap credits at most a minute', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit();
    vi.setSystemTime(Date.now() + 5 * 60 * MIN); // asleep: no timer ran
    edit();
    expect(current()!.typedMs).toBe(MIN);
  });

  it('the clock set backwards credits nothing for that edit and runs on from there', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit();
    await typeFor(5);
    vi.setSystemTime(Date.now() - 30 * MIN);
    edit();
    expect(current()!.typedMs).toBe(5 * S);
    await typeFor(3);
    expect(current()!.typedMs).toBe(8 * S);
    expect(state().today).toBe('2026-12-08');
  });

  it('another book’s edits run nothing', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit(0, 'another');
    await pass(5 * S);
    edit(4, 'another');
    expect(current()).toMatchObject({ typedMs: 0, wordsDone: 0 });
  });
});

describe('writing the open row', () => {
  it('at most every 10 s while typing; a crash loses at most 10 s of credit', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    const put = vi.spyOn(store.wordict.promises, 'put');
    edit();
    await typeFor(35);
    expect(put.mock.calls.length).toBeLessThanOrEqual(4);
    expect(put.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(current()!.typedMs - (await stored())!.typedMs).toBeLessThanOrEqual(10 * S);
  });

  it('on pagehide, with the pause after the last edit credited', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit();
    await typeFor(3);
    await pass(20 * S); // the 10-second write has run; then a pause
    window.dispatchEvent(new Event('pagehide'));
    await promiseSettled();
    expect((await stored())!.typedMs).toBe(23 * S);
  });

  it('on a change of state: kept at the edit, and kept by the pause after it', async () => {
    await state().load(pid);
    await state().make(1, null, false);
    edit();
    await typeFor(59);
    const put = vi.spyOn(store.wordict.promises, 'put');
    await pass(S);
    edit();
    await promiseSettled();
    expect(current()!.state).toBe('kept');
    expect((await stored())!.state).toBe('kept');
    expect(put).toHaveBeenCalled();

    // Kept by the pause: no edit at the moment the minute is served.
    await state().make(1, null, false);
    edit();
    await typeFor(30);
    await pass(30 * S);
    expect(current()!.state).toBe('kept');
    expect((await stored())!).toMatchObject({ state: 'kept', typedMs: MIN, overtimeMs: 0 });
  });

  it('a write that fails never throws into the edit; the store says so and the clock runs on', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.wordict, 'transaction').mockRejectedValue(new Error('quota'));
    edit();
    expect(() => edit(2)).not.toThrow();
    await typeFor(12);
    expect(state().failed).toBe(true);
    expect(current()!.typedMs).toBe(12 * S);
    expect(error).toHaveBeenCalled();
    vi.mocked(store.wordict.transaction).mockRestore();
    await typeFor(11);
    expect(state().failed).toBe(false);
  });
});

describe('stopping early', () => {
  it('with an excuse and without', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit();
    await typeFor(5);
    expect(await state().stopEarly('  The cat ')).toBe(true);
    expect(await stored()).toMatchObject({ state: 'broken', excuse: 'The cat', typedMs: 5 * S });
    expect(current()!.state).toBe('broken'); // the chip says so until the day ends or a new promise is made
    expect(await state().stopEarly(null)).toBe(false);
    await state().make(5, null, false);
    expect(await state().stopEarly(null)).toBe(true);
    expect(await stored()).toMatchObject({ state: 'broken', excuse: null });
  });
});

describe('midnight during a running promise', () => {
  it('the open row is settled as it stood at its last edit and the new day’s typing goes elsewhere', async () => {
    vi.setSystemTime(new Date(2026, 11, 8, 23, 59, 0));
    await state().load(pid);
    await state().make(30, null, false);
    const id = current()!.id;
    edit();
    await typeFor(50); // to 23:59:50
    await pass(40 * S); // past midnight, no edit
    edit();
    await promiseSettled();
    expect(state().today).toBe('2026-12-09');
    expect(current()).toBeNull();
    const row = (await stored(id))!;
    expect(row).toMatchObject({ day: '2026-12-08', state: 'broken', endedAt: null });
    // The 50 s typed, and at most the pause credited before midnight (23:59:50 to 00:00:00).
    expect(row.typedMs).toBeGreaterThanOrEqual(50 * S);
    expect(row.typedMs).toBeLessThanOrEqual(60 * S);
  });

  it('the minute check settles it with no edit, and a promise with nothing typed is skipped', async () => {
    vi.setSystemTime(new Date(2026, 11, 8, 23, 58, 0));
    await state().load(pid);
    await state().make(30, null, false);
    const id = current()!.id;
    await pass(3 * MIN);
    expect(state().today).toBe('2026-12-09');
    expect((await stored(id))!.state).toBe('skipped');
  });

  it('an open promise of an earlier day is settled the next time the book is open', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit(4);
    const id = current()!.id;
    state().close(pid);
    await promiseSettled();
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0, 0));
    await state().load(pid);
    await promiseSettled();
    expect((await stored(id))!.state).toBe('broken');
    expect(current()).toBeNull();
  });
});

describe('the standing promise', () => {
  it('makes today’s promise when the book opens, and marks the days that got away silently', async () => {
    await state().load(pid);
    await state().make(20, null, true);
    expect(state().standing).toEqual({ minutes: 20, words: null, since: '2026-12-08', markedTo: '2026-12-07' });
    expect((await store.wordict.local.get(standingKey(pid)))?.value).toEqual(state().standing);
    state().close(pid);
    await promiseSettled();

    vi.setSystemTime(new Date(2026, 11, 12, 9, 0, 0)); // away for three days
    await state().load(pid);
    await promiseSettled();
    const rows = await rowsIn();
    expect(rows.map((r) => [r.day, r.state, r.standing]).sort()).toEqual([
      ['2026-12-08', 'skipped', false],
      ['2026-12-09', 'skipped', true],
      ['2026-12-10', 'skipped', true],
      ['2026-12-11', 'skipped', true],
      ['2026-12-12', 'open', true],
    ]);
    expect(current()).toMatchObject({ day: '2026-12-12', minutes: 20, state: 'open' });
    expect(state().standing!.markedTo).toBe('2026-12-11');
    // Opened again the same day: nothing new.
    state().close(pid);
    await promiseSettled();
    await state().load(pid);
    await promiseSettled();
    expect(await rowsIn()).toHaveLength(5);
  });

  it('an absence of 40 days marks only the last 14', async () => {
    await state().load(pid);
    await state().make(20, null, true);
    state().close(pid);
    await promiseSettled();
    vi.setSystemTime(new Date(2027, 0, 17, 9, 0, 0)); // 40 days later
    await state().load(pid);
    await promiseSettled();
    const skipped = (await rowsIn()).filter((r) => r.standing && r.state === 'skipped').map((r) => r.day).sort();
    expect(skipped).toHaveLength(14);
    expect(skipped[0]).toBe(addDays('2027-01-17', -14));
  });

  it('at the day change the next day’s promise is made', async () => {
    vi.setSystemTime(new Date(2026, 11, 8, 23, 59, 0));
    await state().load(pid);
    await state().make(20, null, true);
    await pass(2 * MIN);
    expect(current()).toMatchObject({ day: '2026-12-09', state: 'open', standing: true });
  });

  it('Stop promising ends it and leaves the rows; with counting off no day is offered or marked', async () => {
    await state().load(pid);
    await state().make(20, null, true);
    await state().stopPromising();
    expect(state().standing).toBeNull();
    expect(await store.wordict.local.get(standingKey(pid))).toBeUndefined();
    expect(await rowsIn()).toHaveLength(1);

    await state().stopEarly(null);
    await state().make(20, null, true);
    state().close(pid);
    await promiseSettled();
    setWordictPrefs({ count: false });
    vi.setSystemTime(new Date(2026, 11, 12, 9, 0, 0));
    await state().load(pid);
    await promiseSettled();
    expect((await rowsIn()).map((r) => r.day)).toEqual(['2026-12-08', '2026-12-08']);
    expect(state().standing!.markedTo).toBe('2026-12-11'); // passed over, so turning counting on marks nothing old
  });
});

describe('the log', () => {
  it('an excuse added and changed; a day removed; everything cleared', async () => {
    await state().load(pid);
    await state().make(20, null, true);
    state().close(pid);
    await promiseSettled();
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0, 0));
    await state().load(pid);
    await promiseSettled();
    const got = state().rows.find((r) => r.day === '2026-12-09')!;
    await state().setExcuse(got.id, 'Needed a snack');
    expect((await stored(got.id))!.excuse).toBe('Needed a snack');
    await state().setExcuse(got.id, 'Research');
    expect((await stored(got.id))!.excuse).toBe('Research');
    await state().removeDay(got.id);
    expect(await stored(got.id)).toBeUndefined();
    expect(state().rows.some((r) => r.id === got.id)).toBe(false);
    await state().clearAll();
    expect(await rowsIn()).toEqual([]);
    expect(await store.wordict.local.get(standingKey(pid))).toBeUndefined();
    expect(state()).toMatchObject({ rows: [], standing: null });
  });
});

describe('kept on this device', () => {
  it('rows survive a new store on the same database; another database name is another device', async () => {
    await state().load(pid);
    await state().make(25, null, false);
    edit();
    await typeFor(4);
    state().close(pid);
    await promiseSettled();
    const again = new ProjectStore(store.db.name);
    await again.open();
    setStore(again);
    await state().load(pid);
    expect(current()).toMatchObject({ minutes: 25, typedMs: 4 * S });

    const elsewhere = new ProjectStore(`${store.db.name}-other`);
    await elsewhere.open();
    expect(await rowsIn(elsewhere)).toEqual([]);
  });

  it('deleting the book clears its rows, and leaving it afterwards brings none back', async () => {
    await state().load(pid);
    await state().make(20, null, true);
    edit();
    await typeFor(3);
    await store.deleteProject(pid);
    state().close(pid);
    await promiseSettled();
    expect(await rowsIn()).toEqual([]);
    expect(await store.wordict.local.get(standingKey(pid))).toBeUndefined();
  });
});

describe('two tabs of one book', () => {
  it('leaving one book for another in the same moment keeps the first book’s last seconds of credit', async () => {
    const other = (await store.createProject('Second Book', 'novel')).id;
    await state().load(pid);
    await state().make(25, null, false);
    const id = current()!.id;
    edit();
    await typeFor(5); // five seconds of credit, not yet written (the write is every 10 s)
    expect((await stored(id))!.typedMs).toBe(0);
    // As the book view does when the route changes: close and load with nothing in between.
    state().close(pid);
    const loaded = state().load(other);
    await loaded;
    await promiseSettled();
    expect((await stored(id))!.typedMs).toBe(5 * S);
    expect(state().projectId).toBe(other);
    expect(state().rows).toEqual([]);
  });

  it('a day whose removal fails for a book already left does not mark the next book as failed', async () => {
    const other = (await store.createProject('Second Book', 'novel')).id;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await state().load(pid);
    await state().make(25, null, false);
    const id = current()!.id;
    vi.spyOn(store.wordict.promises, 'delete').mockRejectedValueOnce(new Error('blocked'));
    const removed = state().removeDay(id);
    state().close(pid);
    await state().load(other);
    await removed;
    await promiseSettled();
    expect(error).toHaveBeenCalled();
    expect(state().projectId).toBe(other);
    expect(state().failed).toBe(false);
  });

  it('a row changed by another tab is taken as stored: never overwritten, never credited twice', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit();
    await typeFor(10);
    await pass(0);
    const id = current()!.id;
    const theirs: PromiseRow = { ...(await stored(id))!, typedMs: 7 * MIN };
    await store.wordict.promises.put(theirs); // the other tab (no Web Locks) wrote its own credit
    await pass(S);
    edit();
    await pass(WRITE_EVERY_MS); // this tab's next write finds it changed
    expect(await stored(id)).toEqual(theirs);
    expect(current()).toEqual(theirs);
    // From here this tab goes on from the stored row; its own earlier credit is not added again.
    edit();
    await typeFor(11);
    await pass(WRITE_EVERY_MS);
    // At most the 32 s that passed since the other tab wrote: this tab's first 10 s are not in it.
    const after = (await stored(id))!.typedMs;
    expect(after).toBeGreaterThanOrEqual(7 * MIN + 11 * S);
    expect(after).toBeLessThanOrEqual(7 * MIN + 32 * S);
  });

  it('a row another tab removed is not brought back', async () => {
    await state().load(pid);
    await state().make(30, null, false);
    edit();
    await typeFor(11);
    const id = current()!.id;
    await store.wordict.promises.delete(id);
    await typeFor(11);
    expect(await stored(id)).toBeUndefined();
    expect(current()).toBeNull();
  });
});

describe('addOwed', () => {
  it('adds game time to today’s open promise; null with none', async () => {
    await state().load(pid);
    expect(await state().addOwed(MIN)).toBeNull();
    await state().make(1, null, false);
    expect(await state().addOwed(2 * MIN)).toBe(3 * MIN);
    expect((await stored())!.owedMs).toBe(2 * MIN);
  });
});

it('today is the device’s local day', () => {
  expect(state().today).toBe(localDay(new Date()));
});
