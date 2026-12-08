// Step 10, T6 (preflight F2, F27, F29): focus mode's state, its full screen and its shortcut.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isFocusChord, useFocus } from './useFocus';
import { DEFAULT_FOCUS, setFocusPrefs, usePrefs } from '../goals/prefs';

let fullscreenElement: Element | null = null;
let request: ReturnType<typeof vi.fn>;
let exit: ReturnType<typeof vi.fn>;

function stubFullScreen(enabled = true, refuse = false) {
  Object.defineProperty(document, 'fullscreenEnabled', { value: enabled, configurable: true });
  Object.defineProperty(document, 'fullscreenElement', { get: () => fullscreenElement, configurable: true });
  request = vi.fn(() => {
    if (refuse) return Promise.reject(new TypeError('Permissions check failed'));
    fullscreenElement = document.documentElement;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  exit = vi.fn(() => {
    fullscreenElement = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  document.documentElement.requestFullscreen = request as unknown as typeof document.documentElement.requestFullscreen;
  document.exitFullscreen = exit as unknown as typeof document.exitFullscreen;
}

beforeEach(() => {
  localStorage.clear();
  usePrefs.getState().reread();
  fullscreenElement = null;
  useFocus.setState({ on: false });
});

afterEach(async () => {
  await useFocus.getState().leave();
  localStorage.clear();
  usePrefs.getState().reread();
});

describe('useFocus', () => {
  it('enters and leaves, and says so once each time', async () => {
    stubFullScreen(false);
    await useFocus.getState().enter();
    expect(useFocus.getState().on).toBe(true);
    expect(useFocus.getState().said.text).toBe('Focus mode. Press Escape to leave.');
    const n = useFocus.getState().said.n;
    await useFocus.getState().enter();
    expect(useFocus.getState().said.n).toBe(n);
    await useFocus.getState().leave();
    expect(useFocus.getState().on).toBe(false);
    expect(useFocus.getState().said.text).toBe('Left focus mode.');
    await useFocus.getState().toggle();
    expect(useFocus.getState().on).toBe(true);
    await useFocus.getState().toggle();
    expect(useFocus.getState().on).toBe(false);
  });

  it('asks for the full screen only when the box is ticked and the browser offers it', async () => {
    stubFullScreen(true);
    setFocusPrefs({ ...DEFAULT_FOCUS, fullScreen: false });
    await useFocus.getState().enter();
    expect(request).not.toHaveBeenCalled();
    await useFocus.getState().leave();

    stubFullScreen(false);
    setFocusPrefs({ ...DEFAULT_FOCUS, fullScreen: true });
    await useFocus.getState().enter();
    expect(request).not.toHaveBeenCalled();
    await useFocus.getState().leave();

    stubFullScreen(true);
    await useFocus.getState().enter();
    expect(request).toHaveBeenCalledTimes(1);
    expect(fullscreenElement).toBe(document.documentElement);
    await useFocus.getState().leave();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(fullscreenElement).toBeNull();
  });

  it('a refused full screen leaves focus mode on, and says nothing more', async () => {
    stubFullScreen(true, true);
    await useFocus.getState().enter();
    expect(request).toHaveBeenCalled();
    expect(useFocus.getState().on).toBe(true);
    expect(useFocus.getState().said.text).toBe('Focus mode. Press Escape to leave.');
    await useFocus.getState().leave();
    expect(exit).not.toHaveBeenCalled();
  });

  it('the browser leaving full screen (its own Escape) leaves focus mode', async () => {
    stubFullScreen(true);
    await useFocus.getState().enter();
    fullscreenElement = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(useFocus.getState().on).toBe(false);
    expect(exit).not.toHaveBeenCalled();
  });

  it('a full screen it did not ask for is neither left nor followed', async () => {
    stubFullScreen(true);
    fullscreenElement = document.body; // a video, say, already full screen
    await useFocus.getState().enter();
    expect(request).not.toHaveBeenCalled();
    fullscreenElement = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    expect(useFocus.getState().on).toBe(true);
    await useFocus.getState().leave();
    expect(exit).not.toHaveBeenCalled();
  });

  it('leaving before the full screen arrives takes it back', async () => {
    stubFullScreen(true);
    let grant: () => void = () => {};
    request.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          grant = () => {
            fullscreenElement = document.documentElement;
            resolve();
          };
        }),
    );
    const entering = useFocus.getState().enter();
    await useFocus.getState().leave();
    grant();
    await entering;
    expect(exit).toHaveBeenCalledTimes(1);
    expect(fullscreenElement).toBeNull();
  });
});

describe('isFocusChord', () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
  it('is Ctrl+Alt+F or Cmd+Option+F, by the key’s place', () => {
    expect(isFocusChord(key({ code: 'KeyF', key: 'f', ctrlKey: true, altKey: true }))).toBe(true);
    // Option changes the character a Mac types; the place stays
    expect(isFocusChord(key({ code: 'KeyF', key: 'ƒ', metaKey: true, altKey: true }))).toBe(true);
  });
  it('is not Ctrl+Shift+F (Find and replace), plain Alt+F, Ctrl+F, or another key', () => {
    expect(isFocusChord(key({ code: 'KeyF', key: 'F', ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isFocusChord(key({ code: 'KeyF', key: 'F', ctrlKey: true, altKey: true, shiftKey: true }))).toBe(false);
    expect(isFocusChord(key({ code: 'KeyF', key: 'f', altKey: true }))).toBe(false);
    expect(isFocusChord(key({ code: 'KeyF', key: 'f', ctrlKey: true }))).toBe(false);
    expect(isFocusChord(key({ code: 'KeyG', key: 'f', ctrlKey: true, altKey: true }))).toBe(false);
  });
  it('is never AltGr', () => {
    const e = key({ code: 'KeyF', key: 'f', ctrlKey: true, altKey: true });
    Object.defineProperty(e, 'getModifierState', { value: (k: string) => k === 'AltGraph' });
    expect(isFocusChord(e)).toBe(false);
  });
});
