import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useProject } from './useProject';
import type { OpenScene } from './useProject';
import type { SceneMeta } from '../project/types';

export const SAVE_DELAY_MS = 500;

/** A scene's full text and card, captured when the edit was made. */
interface PendingSave {
  projectId: string;
  meta: SceneMeta;
  body: string;
}

/** One record per scene (keyed by project and scene id), so no scene's unsaved text is ever dropped. */
const pending = new Map<string, PendingSave>();
const keyOf = (projectId: string, sceneId: string) => `${projectId}/${sceneId}`;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Writes run one after another, so an older save can never land after a newer one. */
let queue: Promise<void> = Promise.resolve();

export const useSaveStatus = create<{ failed: boolean }>()(() => ({ failed: false }));

async function write(save: PendingSave): Promise<void> {
  try {
    await useProject.getState().saveScene(save.meta, save.body, save.projectId);
    useSaveStatus.setState({ failed: false });
  } catch (e) {
    console.error(e);
    useSaveStatus.setState({ failed: true });
    // Keep it for the next flush unless a newer edit of that scene has replaced it.
    const key = keyOf(save.projectId, save.meta.id);
    if (!pending.has(key)) pending.set(key, save);
  }
}

/** Writes every pending save now. Resolves when every write so far has finished. */
export function flushPendingSave(): Promise<void> {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const saves = [...pending.values()];
  pending.clear();
  for (const save of saves) queue = queue.then(() => write(save));
  return queue;
}

/** Replaces the scene's pending save with this snapshot and restarts the delay. */
export function scheduleSave(save: PendingSave): void {
  pending.set(keyOf(save.projectId, save.meta.id), save);
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => void flushPendingSave(), SAVE_DELAY_MS);
}

/** The unsaved snapshot of a scene, if a save for it is waiting (or has failed). */
export function pendingSaveFor(projectId: string, sceneId: string): { meta: SceneMeta; body: string } | null {
  return pending.get(keyOf(projectId, sceneId)) ?? null;
}

/** Test-only: forget pending work between tests. */
export function resetAutosave(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  pending.clear();
  queue = Promise.resolve();
  useSaveStatus.setState({ failed: false });
}

/** Flushes when the page is hidden or closed, and when the book view unmounts. */
export function useFlushOnLeave(): void {
  useEffect(() => {
    const onPageHide = () => void flushPendingSave();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flushPendingSave();
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      void flushPendingSave();
    };
  }, []);
}

export interface Draft {
  meta: SceneMeta;
  body: string;
  /** Changes whenever the editor must load new content. */
  key: string;
}

let draftVersion = 0;

/**
 * The open scene as the writer is editing it. It is replaced only when a
 * different scene opens, or when the same scene is loaded again with no edit
 * waiting to be saved; a store refresh after a save leaves it alone. A scene
 * with unsaved text opens from that text, not from the store.
 */
export function useSceneDraft(projectId: string) {
  const scene = useProject((s) => s.scene);
  const openSceneId = useProject((s) => s.openSceneId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [seen, setSeen] = useState<OpenScene | null>(null);

  if (scene !== seen) {
    setSeen(scene);
    // Unsaved text wins over the store: the draft itself if this scene is still
    // the one being edited, else the pending record (a save may have failed).
    const unsaved = scene && pendingSaveFor(projectId, scene.meta.id);
    if (scene && !(unsaved && draft?.meta.id === scene.meta.id)) {
      const source = unsaved ?? scene;
      setDraft({ meta: source.meta, body: source.body, key: `${scene.meta.id}:${++draftVersion}` });
    } else if (!scene && draft && draft.meta.id !== openSceneId) {
      setDraft(null);
    }
  }

  // The latest draft, for edits that arrive before React re-renders.
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
  }, [draft]);

  /** Applies an edit to scene `sceneId`; ignored if that scene is no longer open. */
  const edit = (sceneId: string, change: { meta?: Partial<SceneMeta>; body?: string }) => {
    const cur = latest.current;
    if (!cur || cur.meta.id !== sceneId) return;
    const next = { ...cur, meta: { ...cur.meta, ...change.meta }, body: change.body ?? cur.body };
    latest.current = next;
    setDraft(next);
    scheduleSave({ projectId, meta: next.meta, body: next.body });
  };

  return { draft, edit };
}
