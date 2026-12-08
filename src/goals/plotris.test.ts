// The Plotris hooks (step 10, section H, G13): built and tested, called by nothing yet.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addOwedTime, plotrisHandicap } from './plotris';
import { addDays } from './days';
import { makePromise, stopEarly } from './promise';
import { promiseSettled, usePromise } from './usePromise';
import { freshStore } from '../app/testing';
import type { ProjectStore } from '../store/projectStore';

const MIN = 60_000;
let store: ProjectStore;
let pid: string;
const NOW = new Date(2026, 11, 8, 10, 0, 0).getTime();
const TODAY = '2026-12-08';

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  if (usePromise.getState().projectId) usePromise.getState().close(usePromise.getState().projectId!);
  await promiseSettled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('addOwedTime', () => {
  it('with no open promise: null, and the game time is still recorded for the day', async () => {
    expect(await addOwedTime(pid, 3 * MIN, store, NOW)).toBeNull();
    expect(await store.wordict.time.get([pid, TODAY])).toMatchObject({ game: 3 * MIN, book: 0 });
  });

  it('with today’s open promise: the time is owed, and the ms now owed comes back', async () => {
    const row = makePromise(pid, TODAY, 10, null, NOW);
    await store.wordict.promises.put(row);
    expect(await addOwedTime(pid, 2 * MIN, store, NOW)).toBe(12 * MIN);
    expect((await store.wordict.promises.get(row.id))!.owedMs).toBe(2 * MIN);
    expect((await store.wordict.time.get([pid, TODAY]))!.game).toBe(2 * MIN);
  });

  it('a broken promise or yesterday’s owes nothing more', async () => {
    await store.wordict.promises.bulkPut([stopEarly(makePromise(pid, TODAY, 10, null, NOW), null, NOW), makePromise(pid, addDays(TODAY, -1), 10, null, NOW)]);
    expect(await addOwedTime(pid, MIN, store, NOW)).toBeNull();
  });

  it('through the store when the book is open in this tab', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(NOW);
    await usePromise.getState().load(pid);
    await usePromise.getState().make(5, null, false);
    expect(await addOwedTime(pid, MIN)).toBe(6 * MIN);
    expect(usePromise.getState().rows[0]!.owedMs).toBe(MIN);
  });

  it('nothing for a time that is not above 0; never rejects', async () => {
    expect(await addOwedTime(pid, 0, store, NOW)).toBeNull();
    expect(await addOwedTime(pid, Number.NaN, store, NOW)).toBeNull();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.wordict, 'transaction').mockRejectedValue(new Error('blocked'));
    await expect(addOwedTime(pid, MIN, store, NOW)).resolves.toBeNull();
  });
});

describe('plotrisHandicap', () => {
  const broken = (day: string) => ({ ...makePromise(pid, day, 10, null, NOW), state: 'broken' as const });

  it('0 with nothing; the days with a broken promise in the last seven, at most 3', async () => {
    expect(await plotrisHandicap(pid, store, NOW)).toBe(0);
    await store.wordict.promises.bulkPut([broken(TODAY), broken(addDays(TODAY, -2))]);
    expect(await plotrisHandicap(pid, store, NOW)).toBe(2);
    await store.wordict.promises.bulkPut([broken(addDays(TODAY, -3)), broken(addDays(TODAY, -4)), broken(addDays(TODAY, -8))]);
    expect(await plotrisHandicap(pid, store, NOW)).toBe(3);
  });

  it('fades by itself after seven days, and goes when the day is removed from the log', async () => {
    const old = broken(addDays(TODAY, -6));
    await store.wordict.promises.put(old);
    expect(await plotrisHandicap(pid, store, NOW)).toBe(1);
    expect(await plotrisHandicap(pid, store, NOW + 86_400_000)).toBe(0);
    await store.wordict.promises.delete(old.id);
    expect(await plotrisHandicap(pid, store, NOW)).toBe(0);
  });

  it('another book’s promises leave no mark; never rejects', async () => {
    await store.wordict.promises.put({ ...broken(TODAY), projectId: 'another' });
    expect(await plotrisHandicap(pid, store, NOW)).toBe(0);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.wordict.promises, 'where').mockImplementation(() => {
      throw new Error('blocked');
    });
    await expect(plotrisHandicap(pid, store, NOW)).resolves.toBe(0);
  });
});
