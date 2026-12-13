import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_INTERVAL_MS, checkForNewVersion, fakeWorker, resetAppUpdate, watchForUpdates, type UpdatableRegistration } from './appUpdate';

/** A service-worker registration whose update() is counted; `found` makes the next check find a new version. */
function fakeRegistration() {
  const reg = {
    checks: 0,
    fail: false,
    found: false,
    installing: null as ReturnType<typeof fakeWorker> | null,
    waiting: null as ReturnType<typeof fakeWorker> | null,
    update: vi.fn(async () => {
      reg.checks++;
      if (reg.fail) throw new TypeError('Failed to fetch');
      if (reg.found) reg.installing = fakeWorker('installing');
    }),
  };
  return reg satisfies UpdatableRegistration;
}

let visibility: DocumentVisibilityState = 'visible';
const minutes = (n: number) => n * 60_000;

function show() {
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
}
function hide() {
  visibility = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
}
/** Lets a swallowed rejection settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let stop: () => void = () => {};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T09:00:00Z'));
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  stop();
  resetAppUpdate();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('looking for a new version when the writer comes back', () => {
  it('does not look again within 30 minutes of the page registering (it has just looked)', () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    vi.advanceTimersByTime(minutes(29));
    hide();
    show();
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    expect(reg.checks).toBe(0);
  });

  it('looks when the tab becomes visible again after 30 minutes, then not again for another 30', () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    hide();
    expect(reg.checks).toBe(0); // hiding is not coming back
    show();
    expect(reg.checks).toBe(1);
    // Focus arrives together with the visibility change: still one check.
    window.dispatchEvent(new Event('focus'));
    expect(reg.checks).toBe(1);
    vi.advanceTimersByTime(minutes(29));
    show();
    expect(reg.checks).toBe(1);
    vi.advanceTimersByTime(minutes(1));
    show();
    expect(reg.checks).toBe(2);
  });

  it('looks when the window regains focus, and when the browser comes back online', () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    window.dispatchEvent(new Event('focus'));
    expect(reg.checks).toBe(1);
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    window.dispatchEvent(new Event('online'));
    expect(reg.checks).toBe(2);
  });

  it('swallows a failed check (offline) and tries again at the next trigger, without waiting 30 minutes', async () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    reg.fail = true;
    show();
    await settle();
    expect(reg.checks).toBe(1);
    reg.fail = false;
    window.dispatchEvent(new Event('online'));
    expect(reg.checks).toBe(2);
  });

  it('sets no timer: nothing happens while the writer stays on the page', () => {
    const reg = fakeRegistration();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    stop = watchForUpdates(reg);
    vi.advanceTimersByTime(minutes(600));
    expect(reg.checks).toBe(0);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(setIntervalSpy).not.toHaveBeenCalled();
  });

  it('stops listening when stopped', () => {
    const reg = fakeRegistration();
    watchForUpdates(reg)();
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    show();
    window.dispatchEvent(new Event('focus'));
    expect(reg.checks).toBe(0);
  });
});

describe('checking for a newer version on request', () => {
  it('checks at once, whatever the 30 minutes say, and says when this is the newest version', async () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    expect(await checkForNewVersion()).toBe('newest');
    expect(reg.checks).toBe(1);
    expect(await checkForNewVersion()).toBe('newest');
    expect(reg.checks).toBe(2);
  });

  it('says a newer version is ready when the check finds one', async () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    reg.found = true;
    expect(await checkForNewVersion()).toBe('newer');
  });

  it('the check makes the newer version take over, then reloads the page once', async () => {
    const reload = vi.fn();
    resetAppUpdate(reload);
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    reg.found = true;
    await checkForNewVersion();
    const worker = reg.installing!;
    // Still being installed: nothing to ask yet.
    expect(worker.messages).toEqual([]);
    worker.to('installed');
    expect(worker.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(reload).not.toHaveBeenCalled();
    worker.to('activating');
    worker.to('activated');
    worker.to('activated');
    expect(worker.messages).toHaveLength(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a version that was already waiting is told to take over at once', async () => {
    const reload = vi.fn();
    resetAppUpdate(reload);
    const reg = fakeRegistration();
    reg.waiting = fakeWorker('installed');
    stop = watchForUpdates(reg);
    await checkForNewVersion();
    expect(reg.waiting.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    reg.waiting.to('activated');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a version found when coming back to the tab waits: it is not told to take over', async () => {
    const reload = vi.fn();
    resetAppUpdate(reload);
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    reg.found = true;
    vi.setSystemTime(Date.now() + UPDATE_INTERVAL_MS + 1);
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(reg.installing).not.toBeNull());
    reg.installing!.to('installed');
    expect(reg.installing!.messages).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a version already waiting when the app opens takes over at once', () => {
    const reload = vi.fn();
    resetAppUpdate(reload);
    const reg = fakeRegistration();
    reg.waiting = fakeWorker('installed');
    stop = watchForUpdates(reg);
    expect(reg.waiting.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    reg.waiting.to('activated');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says a waiting version is newer too', async () => {
    const reg = fakeRegistration();
    reg.waiting = fakeWorker('installed');
    stop = watchForUpdates(reg);
    expect(await checkForNewVersion()).toBe('newer');
  });

  it('cannot check offline', async () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    reg.fail = true;
    expect(await checkForNewVersion()).toBe('failed');
  });

  it('cannot check without a service worker (in development, or a browser without one)', async () => {
    expect(await checkForNewVersion()).toBe('failed');
  });

  it('a check on request counts for the 30 minutes', async () => {
    const reg = fakeRegistration();
    stop = watchForUpdates(reg);
    vi.advanceTimersByTime(UPDATE_INTERVAL_MS);
    await checkForNewVersion();
    show();
    expect(reg.checks).toBe(1);
  });
});
