import { create } from 'zustand';

// This device's choices for Wordict and focus mode (step 10, preflight F8): kept in localStorage,
// as the theme is, so a phone and a desk can choose differently and a device that should not count
// can be switched off alone. Not synced, not in the settings file, not in a zip, never sent. Read
// tolerantly (anything unreadable is the default, field by field); another tab's change is followed
// through the `storage` event. Read on every keystroke through `countingOn`, so it is held in memory.

export const WORDICT_KEY = 'inkcomplete.wordict';
export const FOCUS_KEY = 'inkcomplete.focus';

export interface WordictPrefs {
  /** Count the words written on this device (and offer the promise clock). */
  count: boolean;
}

export interface FocusPrefs {
  /** Ask the browser for the full screen in focus mode. */
  fullScreen: boolean;
  /** Keep the line being typed in the middle of the screen. */
  typewriter: boolean;
  /** Fade all paragraphs but the one being written in. */
  fade: boolean;
}

export const DEFAULT_WORDICT: Readonly<WordictPrefs> = { count: true };
export const DEFAULT_FOCUS: Readonly<FocusPrefs> = { fullScreen: true, typewriter: true, fade: false };

/** The object stored under `key`, or an empty one when there is none or it cannot be read. */
function stored(key: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return {};
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Each field of `defaults`, taken from `raw` where it is a boolean. */
function booleans<T extends object>(raw: Record<string, unknown>, defaults: Readonly<T>): T {
  const out = { ...defaults } as Record<string, unknown>;
  for (const k of Object.keys(defaults)) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  return out as T;
}

const readWordict = (): WordictPrefs => booleans(stored(WORDICT_KEY), DEFAULT_WORDICT);
const readFocus = (): FocusPrefs => booleans(stored(FOCUS_KEY), DEFAULT_FOCUS);

/** Writes the choices over what is stored, keeping keys a later version added. */
function keep(key: string, value: object): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ...stored(key), ...value }));
  } catch {
    // Storage refused (private mode, quota): the choice holds in this tab until it is left.
  }
}

interface PrefsState {
  wordict: WordictPrefs;
  focus: FocusPrefs;
  /** Reads both again from localStorage (another tab changed them). */
  reread(): void;
}

export const usePrefs = create<PrefsState>()((set) => ({
  wordict: readWordict(),
  focus: readFocus(),
  reread: () => set({ wordict: readWordict(), focus: readFocus() }),
}));

export const wordictPrefs = (): WordictPrefs => usePrefs.getState().wordict;
export const focusPrefs = (): FocusPrefs => usePrefs.getState().focus;
/** Whether words are counted on this device now. */
export const countingOn = (): boolean => usePrefs.getState().wordict.count;

export function setWordictPrefs(prefs: WordictPrefs): void {
  keep(WORDICT_KEY, prefs);
  usePrefs.setState({ wordict: { ...prefs } });
}

export function setFocusPrefs(prefs: FocusPrefs): void {
  keep(FOCUS_KEY, prefs);
  usePrefs.setState({ focus: { ...prefs } });
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key === null || e.key === WORDICT_KEY || e.key === FOCUS_KEY) usePrefs.getState().reread();
  });
}
