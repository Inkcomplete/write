// Looking for a new version of the app. The service worker is registered once at page load, so a
// tab left open for days would never look again: here the registration is asked to look when the
// writer comes back to the tab (it becomes visible, or the window gets focus) and when the browser
// comes back online, at most once every 30 minutes. There is no timer: nothing runs while the
// writer is typing. When a new version is found, vite-plugin-pwa (registerType 'autoUpdate')
// installs it and reloads the page; the writer's unsaved text is journalled synchronously at every
// edit and flushed on pagehide (src/app/autosave.ts, src/app/unsavedJournal.ts), so a reload loses
// no words.

export const UPDATE_INTERVAL_MS = 30 * 60_000;

/** The part of a ServiceWorkerRegistration used here. */
export interface UpdatableRegistration {
  update(): Promise<unknown>;
  readonly installing: unknown;
  readonly waiting: unknown;
}

/** `newest`: nothing newer; `newer`: a new version is installing (the page reloads); `failed`: could not check. */
export type CheckResult = 'newest' | 'newer' | 'failed';

let registration: UpdatableRegistration | null = null;
/** When the registration last looked (or was registered, which looks too). */
let lastCheck = 0;

async function check(): Promise<CheckResult> {
  const reg = registration;
  if (!reg) return 'failed';
  const before = lastCheck;
  lastCheck = Date.now();
  try {
    await reg.update();
  } catch {
    // Offline, or the server did not answer: the next trigger may try again at once.
    lastCheck = before;
    return 'failed';
  }
  return reg.installing || reg.waiting ? 'newer' : 'newest';
}

function checkIfDue(): void {
  if (Date.now() - lastCheck < UPDATE_INTERVAL_MS) return;
  void check();
}

/**
 * Starts looking for new versions with `reg` (from registerSW's onRegisteredSW). Registering has
 * just looked, so the first look is 30 minutes from now at the earliest. Returns the stop.
 */
export function watchForUpdates(reg: UpdatableRegistration): () => void {
  registration = reg;
  lastCheck = Date.now();
  const onVisibility = () => {
    if (document.visibilityState === 'visible') checkIfDue();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', checkIfDue);
  window.addEventListener('online', checkIfDue);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', checkIfDue);
    window.removeEventListener('online', checkIfDue);
  };
}

/** Settings' "Check for a newer version": looks now, whatever the 30 minutes say. */
export function checkForNewVersion(): Promise<CheckResult> {
  return check();
}

/** Test-only: forget the registration. */
export function resetAppUpdate(): void {
  registration = null;
  lastCheck = 0;
}
