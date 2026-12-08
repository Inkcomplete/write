// Time by place (step 10, F21): presses credit the time since the last one, at most a minute, to
// the place the writer is in; written at most once a minute and on pagehide; this device only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLACE_WRITE_MS, addPlaceTime, holdPlaceTime, placeCredit, placeTimeSettled, readPlaceTime, recordPlaceTime, withTime, type Place } from './placeTime';
import { setWordictPrefs, usePrefs } from './prefs';
import { freshStore } from '../app/testing';
import type { ProjectStore } from '../store/projectStore';

const S = 1000;
let store: ProjectStore;
let pid: string;
let stop: (() => Promise<void>) | null = null;

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10, 0, 0));
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  await stop?.();
  stop = null;
  await placeTimeSettled();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

const press = (kind: 'keydown' | 'pointerdown' = 'keydown') => document.dispatchEvent(new Event(kind));
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const rows = () => store.wordict.time.where('projectId').equals(pid).toArray();

describe('the pure parts', () => {
  it('placeCredit: the gap, at most a minute; none for the first press or a clock set back', () => {
    expect(placeCredit(null, 5000)).toBe(0);
    expect(placeCredit(0, 5000)).toBe(5000);
    expect(placeCredit(0, 61_000)).toBe(60_000);
    expect(placeCredit(10_000, 5000)).toBe(0);
  });

  it('withTime adds to one place of a day', () => {
    const row = withTime(undefined, 'b', '2026-12-08', 'notes', 7);
    expect(row).toEqual({ projectId: 'b', day: '2026-12-08', book: 0, notes: 7, sideworld: 0, planning: 0, game: 0 });
    expect(withTime(row, 'b', '2026-12-08', 'notes', 3).notes).toBe(10);
  });
});

describe('recordPlaceTime', () => {
  const start = (where: { place: Place | null }) => {
    const r = recordPlaceTime(pid, () => where.place, store);
    stop = () => r.stop();
    return r;
  };

  it('credits each press to the place the writer is in; pauses over a minute count a minute', async () => {
    const where = { place: 'book' as Place | null };
    start(where);
    press();
    later(5 * S);
    press('pointerdown');
    later(10 * 60 * S); // away for ten minutes
    press();
    where.place = 'notes';
    later(3 * S);
    press();
    where.place = null; // somewhere not timed (Settings)
    later(3 * S);
    press();
    expect(await rows()).toEqual([]); // nothing written yet
    await stop!();
    stop = null;
    await placeTimeSettled();
    expect(await rows()).toEqual([{ projectId: pid, day: '2026-12-08', book: 65 * S, notes: 3 * S, sideworld: 0, planning: 0, game: 0 }]);
  });

  it('while the Plotris game is open nothing is credited to the place, and the first press after it credits nothing', async () => {
    const where = { place: 'planning' as Place | null };
    start(where);
    press();
    later(4 * S);
    press(); // 4 s of planning, then the game opens
    const release = holdPlaceTime();
    later(20 * S);
    press();
    later(30 * S);
    press('pointerdown');
    later(5 * S);
    release(); // the game closes: its time went to `game` through addOwedTime
    later(2 * S);
    press(); // the first press after the game: no credit for the time in it
    later(3 * S);
    press();
    await stop!();
    stop = null;
    await placeTimeSettled();
    expect(await rows()).toEqual([{ projectId: pid, day: '2026-12-08', book: 0, notes: 0, sideworld: 0, planning: 7 * S, game: 0 }]);
  });

  it('a hold released twice is released once; two holds need both released', async () => {
    const where = { place: 'planning' as Place | null };
    start(where);
    const a = holdPlaceTime();
    const b = holdPlaceTime();
    a();
    a();
    press();
    later(4 * S);
    press();
    b();
    press();
    later(2 * S);
    press();
    await stop!();
    stop = null;
    await placeTimeSettled();
    expect(await rows()).toEqual([{ projectId: pid, day: '2026-12-08', book: 0, notes: 0, sideworld: 0, planning: 2 * S, game: 0 }]);
  });

  it('writes at most once a minute, and on pagehide', async () => {
    start({ place: 'book' });
    const put = vi.spyOn(store.wordict.time, 'bulkPut');
    press();
    for (let i = 0; i < 90; i++) {
      later(S);
      press();
    }
    await vi.advanceTimersByTimeAsync(PLACE_WRITE_MS);
    await placeTimeSettled();
    expect(put).toHaveBeenCalledTimes(1);
    later(4 * S);
    press();
    window.dispatchEvent(new Event('pagehide'));
    await placeTimeSettled();
    expect(put).toHaveBeenCalledTimes(2);
    // 90 s typed, then one press 64 s after the last (the timer’s minute and 4 s): a minute.
    expect((await rows())[0]!.book).toBe(90 * S + 60 * S);
    expect((await readPlaceTime(pid, store))[0]!.book).toBe(150 * S);
  });

  it('what waits in memory is in readPlaceTime', async () => {
    start({ place: 'sideworld' });
    press();
    later(8 * S);
    press();
    expect((await readPlaceTime(pid, store))[0]).toMatchObject({ sideworld: 8 * S });
  });

  it('time with the page hidden, or with counting off, is not credited', async () => {
    start({ place: 'book' });
    press();
    later(20 * S);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    press();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    later(20 * S);
    press(); // the first press after coming back
    setWordictPrefs({ count: false });
    later(5 * S);
    press();
    setWordictPrefs({ count: true });
    later(5 * S);
    press();
    expect(await readPlaceTime(pid, store)).toEqual([]);
    later(5 * S);
    press();
    expect((await readPlaceTime(pid, store))[0]).toMatchObject({ book: 5 * S });
  });

  it('a press across midnight goes to the day it was made on', async () => {
    vi.setSystemTime(new Date(2026, 11, 8, 23, 59, 50));
    start({ place: 'book' });
    press();
    later(20 * S);
    press();
    expect((await readPlaceTime(pid, store)).map((r) => [r.day, r.book])).toEqual([['2026-12-09', 20 * S]]);
  });

  it('a write that fails throws nothing and is tried again; a deleted book gets no rows', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = start({ place: 'book' });
    press();
    later(6 * S);
    press();
    const tx = vi.spyOn(store.wordict, 'transaction').mockRejectedValueOnce(new Error('quota'));
    await r.flush();
    expect(error).toHaveBeenCalled();
    tx.mockRestore();
    await r.flush();
    expect((await rows())[0]!.book).toBe(6 * S);
    later(6 * S);
    press();
    await store.deleteProject(pid);
    await r.flush();
    expect(await rows()).toEqual([]);
  });

  it('addPlaceTime adds to what is stored', async () => {
    await addPlaceTime(store.wordict, pid, [{ day: '2026-12-08', place: 'game', ms: 5 }]);
    await addPlaceTime(store.wordict, pid, [{ day: '2026-12-08', place: 'game', ms: 7 }, { day: '2026-12-07', place: 'planning', ms: 1 }]);
    expect((await rows()).map((r) => [r.day, r.game, r.planning])).toEqual([['2026-12-07', 0, 1], ['2026-12-08', 12, 0]]);
  });
});
