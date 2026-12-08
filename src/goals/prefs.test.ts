// This device's Wordict and focus choices (step 10, preflight F8): localStorage, read tolerantly,
// followed across tabs; never synced, never in the settings file.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FOCUS,
  FOCUS_KEY,
  WORDICT_KEY,
  countingOn,
  focusPrefs,
  setFocusPrefs,
  setWordictPrefs,
  usePrefs,
  wordictPrefs,
} from './prefs';

beforeEach(() => {
  localStorage.clear();
  usePrefs.getState().reread();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

describe('prefs', () => {
  it('default to counting on, full screen and typewriter on, fading off', () => {
    expect(wordictPrefs()).toEqual({ count: true });
    expect(countingOn()).toBe(true);
    expect(focusPrefs()).toEqual({ fullScreen: true, typewriter: true, fade: false });
    expect(DEFAULT_FOCUS).toEqual({ fullScreen: true, typewriter: true, fade: false });
  });

  it('are kept under inkcomplete.wordict and inkcomplete.focus', () => {
    setWordictPrefs({ count: false });
    setFocusPrefs({ fullScreen: false, typewriter: true, fade: true });
    expect(WORDICT_KEY).toBe('inkcomplete.wordict');
    expect(FOCUS_KEY).toBe('inkcomplete.focus');
    expect(JSON.parse(localStorage.getItem(WORDICT_KEY)!)).toEqual({ count: false });
    expect(JSON.parse(localStorage.getItem(FOCUS_KEY)!)).toEqual({ fullScreen: false, typewriter: true, fade: true });
    expect(countingOn()).toBe(false);
    expect(usePrefs.getState().focus).toEqual({ fullScreen: false, typewriter: true, fade: true });
  });

  it('read anything unreadable as the default, field by field', () => {
    localStorage.setItem(WORDICT_KEY, 'not json');
    localStorage.setItem(FOCUS_KEY, JSON.stringify({ fullScreen: 'yes', fade: true }));
    usePrefs.getState().reread();
    expect(wordictPrefs()).toEqual({ count: true });
    expect(focusPrefs()).toEqual({ fullScreen: true, typewriter: true, fade: true });
    localStorage.setItem(WORDICT_KEY, JSON.stringify([false]));
    usePrefs.getState().reread();
    expect(countingOn()).toBe(true);
  });

  it('keep keys a later version added', () => {
    localStorage.setItem(WORDICT_KEY, JSON.stringify({ count: true, later: 3 }));
    usePrefs.getState().reread();
    setWordictPrefs({ count: false });
    expect(JSON.parse(localStorage.getItem(WORDICT_KEY)!)).toEqual({ count: false, later: 3 });
  });

  it('follow another tab through the storage event', () => {
    localStorage.setItem(WORDICT_KEY, JSON.stringify({ count: false }));
    window.dispatchEvent(new StorageEvent('storage', { key: WORDICT_KEY }));
    expect(countingOn()).toBe(false);
    localStorage.setItem(FOCUS_KEY, JSON.stringify({ fullScreen: false, typewriter: false, fade: true }));
    window.dispatchEvent(new StorageEvent('storage', { key: FOCUS_KEY }));
    expect(focusPrefs()).toEqual({ fullScreen: false, typewriter: false, fade: true });
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(countingOn()).toBe(true);
  });

  it('still change for this tab when localStorage refuses', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => setWordictPrefs({ count: false })).not.toThrow();
    expect(countingOn()).toBe(false);
  });

  it('never throw when localStorage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => usePrefs.getState().reread()).not.toThrow();
    expect(wordictPrefs()).toEqual({ count: true });
  });
});
