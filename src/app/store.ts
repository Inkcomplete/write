import { ProjectStore } from '../store/projectStore';

let store: ProjectStore | null = null;

export function getStore(): ProjectStore {
  store ??= new ProjectStore();
  return store;
}

/** Test-only: inject a store (for example one with a fresh database name). */
export function setStore(s: ProjectStore | null): void {
  store = s;
}

/**
 * Asks the browser not to evict this site's storage under pressure. The answer
 * is ignored: the app works either way, and some browsers never grant it.
 */
export function askToKeepStorage(): void {
  try {
    void navigator.storage?.persist?.().catch(() => {});
  } catch {
    // Not supported here.
  }
}
