// Light or dark (owner, step 7): “Same as this device” (the default: the device's own setting, as
// the app always did), “Light” or “Dark”. Kept on this device only, in localStorage: not synced,
// not in the settings file, not in a zip. index.html applies it before the first paint with the
// same key; this module applies a change at once.

export const THEME_KEY = 'inkcomplete.theme';

export type ThemeChoice = 'device' | 'light' | 'dark';

export const THEME_CHOICES: readonly { id: ThemeChoice; label: string }[] = [
  { id: 'device', label: 'Same as this device' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/** The theme chosen on this device; anything unreadable is “Same as this device”. */
export function chosenTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'device';
  } catch {
    return 'device';
  }
}

/** Sets the page's theme from the choice kept on this device (no attribute: the device decides). */
export function applyTheme(choice: ThemeChoice = chosenTheme()): void {
  const root = document.documentElement;
  if (choice === 'device') delete root.dataset.theme;
  else root.dataset.theme = choice;
}

/** Keeps the choice on this device and applies it. */
export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'device') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage refused (private mode): the choice still applies until the page is left.
  }
  applyTheme(choice);
}

/** Another tab of this device changed the choice: this one follows. Returns the unsubscribe. */
export function followOtherTabs(): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === THEME_KEY || e.key === null) applyTheme();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
