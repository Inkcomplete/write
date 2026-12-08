// useProgress (step 10, preflight F16): today and the session move at the edit; the record is read
// when a book opens and again after a sync pass; the minute check moves today at local midnight.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MINUTE_MS, todayWords, useProgress, useProgressFor } from './useProgress';
import { countedEdit, countsSettled, flushCounted } from './counter';
import { deviceId } from './device';
import { localDay } from './days';
import { serializeStats, statsPath } from './stats';
import { usePrefs } from './prefs';
import { freshStore } from '../app/testing';
import type { ProjectStore } from '../store/projectStore';

const B = 'zz9yy8xx7ww6';
let store: ProjectStore;
let pid: string;
const state = () => useProgress.getState();
const today = () => localDay(new Date());

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(() => {
  if (state().projectId) state().close(state().projectId!);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useProgress', () => {
  it('load reads every device’s record and starts the session at 0', async () => {
    await store.writeRawFile(pid, statsPath(B), serializeStats({ formatVersion: 1, device: B, days: { [today()]: { added: 40, removed: 10 }, '2026-01-02': { added: 5, removed: 0 } } }));
    await state().load(pid);
    expect(state()).toMatchObject({ projectId: pid, today: today(), sessionWords: 0, ownBlocked: false, unreadable: [], device: await deviceId(store) });
    expect(state().sessionStart).not.toBeNull();
    expect(todayWords(state())).toBe(30);
    expect(state().totals.get('2026-01-02')).toBe(5);
  });

  it('typing moves today and the session at the edit; the save that writes it counts nothing twice', async () => {
    await state().load(pid);
    countedEdit(pid, 's1', 0, 12, 1);
    countedEdit(pid, 's1', 12, 10, 2);
    expect(state().sessionWords).toBe(10);
    expect(todayWords(state())).toBe(10);
    await flushCounted(pid, 's1', 2);
    expect(todayWords(state())).toBe(10);
    await state().refresh(pid);
    expect(todayWords(state())).toBe(10);
    expect(state().files.map((f) => f.device)).toEqual([await deviceId(store)]);
  });

  it('another book’s counts move nothing', async () => {
    await state().load(pid);
    countedEdit('other-book', 's1', 0, 12, 1);
    expect(state().sessionWords).toBe(0);
    expect(todayWords(state())).toBe(0);
  });

  it('refresh reads a record that arrived from another device', async () => {
    await state().load(pid);
    await store.writeRawFile(pid, statsPath(B), serializeStats({ formatVersion: 1, device: B, days: { [today()]: { added: 50, removed: 0 } } }));
    expect(todayWords(state())).toBe(0);
    await state().refresh(pid);
    expect(todayWords(state())).toBe(50);
    expect(state().sessionWords).toBe(0); // another device’s words are not this session’s
  });

  it('ownBlocked: this device’s record cannot be read, when the book opens or when counting finds it', async () => {
    const own = statsPath(await deviceId(store));
    await store.writeRawFile(pid, own, '{ "formatVersion": 1, "device": ');
    await state().load(pid);
    expect(state()).toMatchObject({ ownBlocked: true, unreadable: [own] });

    state().close(pid);
    const store2 = await freshStore();
    const pid2 = (await store2.createProject('Two', 'novel')).id;
    await useProgress.getState().load(pid2);
    expect(state().ownBlocked).toBe(false);
    await store2.writeRawFile(pid2, statsPath(await deviceId(store2)), 'not json');
    countedEdit(pid2, 's1', 0, 3, 1);
    await flushCounted(pid2, 's1', 1);
    expect(state().ownBlocked).toBe(true);
  });

  it('moves today at local midnight by the minute check; the session is unchanged', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(2026, 11, 8, 23, 59, 30));
    await state().load(pid);
    countedEdit(pid, 's1', 0, 7, 1);
    expect(state().today).toBe('2026-12-08');
    vi.advanceTimersByTime(MINUTE_MS);
    expect(state().today).toBe('2026-12-09');
    expect(state().sessionWords).toBe(7);
    expect(todayWords(state())).toBe(0);
    expect(state().totals.get('2026-12-08')).toBe(7);
    countedEdit(pid, 's1', 7, 9, 2);
    expect(todayWords(state())).toBe(2);
  });

  it('an edit on a new day moves today at once, without waiting for the minute check', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(2026, 11, 8, 23, 59, 50));
    await state().load(pid);
    countedEdit(pid, 's1', 0, 7, 1);
    vi.setSystemTime(new Date(2026, 11, 9, 0, 0, 5)); // midnight passed; no timer has run
    expect(state().today).toBe('2026-12-08');
    countedEdit(pid, 's1', 7, 10, 2);
    expect(state().today).toBe('2026-12-09');
    expect(todayWords(state())).toBe(3);
    expect(state().totals.get('2026-12-08')).toBe(7);
    // An edit stamped with an earlier day (the device's clock set back) does not move today back.
    vi.setSystemTime(new Date(2026, 11, 8, 23, 0, 0));
    countedEdit(pid, 's1', 10, 11, 3);
    expect(state().today).toBe('2026-12-09');
  });

  it('coming back to the tab checks the day (a tab asleep or in the background misses its minute checks)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(2026, 11, 8, 22, 0, 0));
    await state().load(pid);
    vi.setSystemTime(new Date(2026, 11, 9, 7, 0, 0)); // the laptop slept: no timer ran
    expect(state().today).toBe('2026-12-08');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(state().today).toBe('2026-12-09');
    window.dispatchEvent(new Event('focus'));
    expect(state().today).toBe('2026-12-09');
    // After the book is left nothing listens.
    state().close(pid);
    vi.setSystemTime(new Date(2026, 11, 10, 7, 0, 0));
    const left = state().today;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(state().today).toBe(left);
  });

  it('close stops listening and the minute check', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await state().load(pid);
    state().close(pid);
    countedEdit(pid, 's1', 0, 4, 1);
    expect(state()).toMatchObject({ projectId: null, sessionWords: 0, sessionStart: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('useProgressFor loads while the book is ready and closes when it is left', async () => {
    const { rerender, unmount } = renderHook(({ ready }) => useProgressFor(pid, ready), { initialProps: { ready: false } });
    expect(state().projectId).toBeNull();
    rerender({ ready: true });
    await vi.waitFor(() => expect(state().device).not.toBeNull());
    expect(state().projectId).toBe(pid);
    unmount();
    expect(state().projectId).toBeNull();
    await countsSettled();
  });
});
