// Looking for a new version of the app. The service worker is registered once at page load, so a
// tab left open for days would never look again: here the registration is asked to look when the
// writer comes back to the tab (it becomes visible, or the window gets focus) and when the browser
// comes back online, at most once every 30 minutes. There is no timer: nothing runs while the
// writer is typing. A new version found that way is installed and then waits, so the app is not
// swapped under someone who is writing. It takes over, and every open tab of the app reloads, when
// the writer asks with Settings' "Check for a newer version", or the next time the app is opened or
// reloaded in any tab (it is found waiting there). The writer's unsaved text is
// journalled synchronously at every edit and flushed on pagehide (src/app/autosave.ts,
// src/app/unsavedJournal.ts), so a reload loses no words.

export const UPDATE_INTERVAL_MS = 30 * 60_000;

/** The part of a ServiceWorker used here. */
export interface UpdatableWorker {
  readonly state: string;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
}

/** The part of a ServiceWorkerRegistration used here. */
export interface UpdatableRegistration {
  update(): Promise<unknown>;
  readonly installing: UpdatableWorker | null;
  readonly waiting: UpdatableWorker | null;
}

/** `newest`: nothing newer; `newer`: a new version is installing or waiting; `failed`: could not check. */
export type CheckResult = 'newest' | 'newer' | 'failed';

let registration: UpdatableRegistration | null = null;
/** When the registration last looked (or was registered, which looks too). */
let lastCheck = 0;

let reload: () => void = () => window.location.reload();
let reloaded = false;
function reloadOnce(): void {
  if (reloaded) return;
  reloaded = true;
  reload();
}

/**
 * Makes the new version take over now. The service worker only stops waiting when asked
 * (its SKIP_WAITING message); once it is the active one, the page reloads to run it.
 */
const takingOver = new WeakSet<UpdatableWorker>();
function takeOver(worker: UpdatableWorker): void {
  if (takingOver.has(worker)) return;
  takingOver.add(worker);
  let asked = false;
  const step = () => {
    if (worker.state === 'installed' && !asked) {
      asked = true;
      worker.postMessage({ type: 'SKIP_WAITING' });
    } else if (worker.state === 'activated') reloadOnce();
  };
  worker.addEventListener('statechange', step);
  step();
}

async function check(now = false): Promise<CheckResult> {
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
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return 'newest';
  if (now) takeOver(worker);
  return 'newer';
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
  // A version that was already waiting when the page opened takes over now: nothing has been typed
  // in this page yet, and it is what makes reloading the page get the newest version.
  if (reg.waiting) takeOver(reg.waiting);
  const onVisibility = () => {
    if (document.visibilityState === 'visible') checkIfDue();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', checkIfDue);
  window.addEventListener('online', checkIfDue);
  // Another tab asked the new version to take over: this tab's files are the old version's, which
  // the new one clears away, so it reloads too. A tab no version controlled yet is only being claimed.
  const workers = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
  const controlled = !!workers?.controller;
  const onController = () => {
    if (controlled) reloadOnce();
  };
  workers?.addEventListener('controllerchange', onController);
  return () => {
    workers?.removeEventListener('controllerchange', onController);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', checkIfDue);
    window.removeEventListener('online', checkIfDue);
  };
}

/** Settings' "Check for a newer version": looks now, whatever the 30 minutes say. */
export function checkForNewVersion(): Promise<CheckResult> {
  return check(true);
}

/** Test-only: forget the registration. */
export function resetAppUpdate(reloadWith?: () => void): void {
  reload = reloadWith ?? (() => window.location.reload());
  reloaded = false;
  registration = null;
  lastCheck = 0;
}

/** Test-only: a service worker in `state`; `to(state)` moves it on and tells its listeners. */
export function fakeWorker(state: string) {
  const listeners: (() => void)[] = [];
  const worker = {
    state,
    messages: [] as unknown[],
    postMessage: (message: unknown) => void worker.messages.push(message),
    addEventListener: (_type: 'statechange', listener: () => void) => void listeners.push(listener),
    to(next: string) {
      worker.state = next;
      listeners.forEach((l) => l());
    },
  };
  return worker;
}
