// Starts background sync for the open book and stops it when the book is left. The book view
// calls useBookSync only once it holds the book's one-tab lock and has applied the unsaved-text
// journal, so sync never runs for a book another tab is editing.
import { useEffect, useSyncExternalStore } from 'react';
import { getStore } from './store';
import { getProvider, preloadGoogleSignIn } from '../storage/providers';
import { startSync, whenSyncIdle } from '../sync/syncScheduler';

let version = 0;
const listeners = new Set<() => void>();
/** Books whose binding is being changed: no sync starts for them meanwhile. */
const paused = new Map<string, number>();
let active: { projectId: string; stop: () => void } | null = null;
/** Books that may be half-linked (undoing a failed link failed): no sync for them this session. */
const stopped = new Set<string>();

/** Keeps sync off for the book until the page is reloaded. */
export function keepSyncStopped(projectId: string): void {
  stopped.add(projectId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getVersion = () => version;

/**
 * Keeps a linked book in sync while it is open (`ready`); an unlinked book starts nothing.
 * Re-reads the binding after withSyncPaused, so linking and unlinking take effect at once.
 */
export function useBookSync(projectId: string, ready: boolean): void {
  const v = useSyncExternalStore(subscribe, getVersion);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    let stop: (() => void) | null = null;
    void getStore()
      .getBinding(projectId)
      .then((binding) => {
        if (!live || !binding || paused.has(projectId) || stopped.has(projectId)) return;
        // Ahead of a sign-in click that may come: no request to Google before a Drive book is opened.
        if (binding.provider === 'gdrive') preloadGoogleSignIn();
        const s = startSync(projectId, getProvider(binding.provider, projectId));
        stop = s;
        active = { projectId, stop: s };
      })
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
      if (!stop) return;
      stop();
      if (active?.stop === stop) active = null;
    };
  }, [projectId, ready, v]);
}

/**
 * Runs `change` (linking, unlinking) with the book's sync stopped and no pass running, then lets
 * the open book view start sync again from the binding as it is now.
 */
export async function withSyncPaused<T>(projectId: string, change: () => Promise<T>): Promise<T> {
  paused.set(projectId, (paused.get(projectId) ?? 0) + 1);
  try {
    if (active?.projectId === projectId) {
      active.stop();
      active = null;
    }
    await whenSyncIdle();
    return await change();
  } finally {
    const left = (paused.get(projectId) ?? 1) - 1;
    if (left > 0) paused.set(projectId, left);
    else paused.delete(projectId);
    version++;
    for (const listener of listeners) listener();
  }
}
