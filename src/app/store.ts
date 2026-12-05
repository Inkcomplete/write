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
