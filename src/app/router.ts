import { useSyncExternalStore } from 'react';

export type BookView = 'write' | 'corkboard' | 'plot';

export type Route =
  | { name: 'list' }
  | { name: 'book'; projectId: string; view: BookView; sceneId: string | null; bibleId: string | null }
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
  const v = /^#\/p\/([^/]+)\/(corkboard|plot)\/?$/.exec(hash);
  if (v) return { name: 'book', projectId: v[1]!, view: v[2] as BookView, sceneId: null, bibleId: null };
  const m = /^#\/p\/([^/]+)(?:\/([sb])\/([^/]+))?\/?$/.exec(hash);
  if (m) {
    const id = m[3] ?? null;
    return {
      name: 'book',
      projectId: m[1]!,
      view: 'write',
      sceneId: m[2] === 's' ? id : null,
      bibleId: m[2] === 'b' ? id : null,
    };
  }
  return { name: 'list' };
}

export type BookTarget = { sceneId?: string | null; bibleId?: string | null; view?: BookView };

/** `bookHref(id)`, `bookHref(id, sceneId)` or `bookHref(id, { sceneId | bibleId | view })`. */
export function bookHref(projectId: string, target?: string | null | BookTarget): string {
  const t: BookTarget = typeof target === 'string' || target == null ? { sceneId: target } : target;
  if (t.view === 'corkboard' || t.view === 'plot') return `#/p/${projectId}/${t.view}`;
  if (t.sceneId) return `#/p/${projectId}/s/${t.sceneId}`;
  if (t.bibleId) return `#/p/${projectId}/b/${t.bibleId}`;
  return `#/p/${projectId}`;
}

// The scene or bible entry last open in each book this session, so the Write tab can return to it.
const lastOpen = new Map<string, BookTarget>();

export function rememberBookTarget(projectId: string, target: { sceneId: string | null; bibleId: string | null }): void {
  if (target.sceneId || target.bibleId) lastOpen.set(projectId, { sceneId: target.sceneId, bibleId: target.bibleId });
  else lastOpen.delete(projectId);
}

export function writeHref(projectId: string): string {
  return bookHref(projectId, lastOpen.get(projectId));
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
