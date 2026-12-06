import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'list' }
  | { name: 'book'; projectId: string; sceneId: string | null }
  | { name: 'conflicts'; projectId: string }
  | { name: 'storage'; projectId: string }
  | { name: 'settings'; projectId: string | null }
  | { name: 'open' };

export function parseHash(hash: string): Route {
  if (/^#\/storage\/?$/.test(hash)) return { name: 'open' };
  if (/^#\/settings\/?$/.test(hash)) return { name: 'settings', projectId: null };
  const st = /^#\/p\/([^/]+)\/settings\/?$/.exec(hash);
  if (st) return { name: 'settings', projectId: st[1]! };
  const c = /^#\/p\/([^/]+)\/(conflicts|storage)\/?$/.exec(hash);
  if (c) return { name: c[2] === 'storage' ? 'storage' : 'conflicts', projectId: c[1]! };
  const m = /^#\/p\/([^/]+)(?:\/s\/([^/]+))?\/?$/.exec(hash);
  if (m) return { name: 'book', projectId: m[1]!, sceneId: m[2] ?? null };
  return { name: 'list' };
}

export function bookHref(projectId: string, sceneId?: string | null): string {
  return sceneId ? `#/p/${projectId}/s/${sceneId}` : `#/p/${projectId}`;
}

export function conflictsHref(projectId: string): string {
  return `#/p/${projectId}/conflicts`;
}

export function storageHref(projectId: string): string {
  return `#/p/${projectId}/storage`;
}

export function settingsHref(projectId?: string | null): string {
  return projectId ? `#/p/${projectId}/settings` : '#/settings';
}

/** The home screen's "Open a book from storage". */
export const OPEN_FROM_STORAGE_HREF = '#/storage';

export function navigate(hash: string): void {
  location.hash = hash;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

const getHash = () => location.hash;

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getHash);
  return parseHash(hash);
}
