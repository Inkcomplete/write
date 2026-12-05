import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'list' }
  | { name: 'book'; projectId: string; sceneId: string | null };

export function parseHash(hash: string): Route {
  const m = /^#\/p\/([^/]+)(?:\/s\/([^/]+))?\/?$/.exec(hash);
  if (m) return { name: 'book', projectId: m[1]!, sceneId: m[2] ?? null };
  return { name: 'list' };
}

export function bookHref(projectId: string, sceneId?: string | null): string {
  return sceneId ? `#/p/${projectId}/s/${sceneId}` : `#/p/${projectId}`;
}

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
