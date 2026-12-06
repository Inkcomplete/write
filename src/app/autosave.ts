import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useProject } from './useProject';
import type { OpenScene } from './useProject';
import type { SceneMeta } from '../project/types';
import { journalDrop, journalEdit, journalSaved } from './unsavedJournal';
import { removedBySync, requestSync } from '../sync/syncScheduler';
import { getStore } from './store';
import { serializeSceneFile } from '../project/sceneFile';

export const SAVE_DELAY_MS = 500;

/** A scene's full text and card, captured when the edit was made. */
interface PendingSave {
  projectId: string;
  meta: SceneMeta;
  body: string;
}

interface QueuedSave extends PendingSave {
  /** Increases with every scheduled save; the highest per scene is its newest text. */
  seq: number;
}

/** One record per scene (keyed by project and scene id), so no scene's unsaved text is ever dropped. */
const pending = new Map<string, QueuedSave>();
/** Highest seq ever scheduled per scene, including saves already taken out of `pending`. */
const latestSeq = new Map<string, number>();
let seqCounter = 0;
/** Saves per scene taken out of `pending` whose write has not finished (queued or running). */
const outstanding = new Map<string, number>();
const bump = (key: string, by: number) => {
  const n = (outstanding.get(key) ?? 0) + by;
  if (n > 0) outstanding.set(key, n);
  else outstanding.delete(key);
};
const keyOf = (projectId: string, sceneId: string) => `${projectId}/${sceneId}`;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Writes run one after another, so an older save can never land after a newer one. */
let queue: Promise<void> = Promise.resolve();

export const useSaveStatus = create<{ failed: boolean }>()(() => ({ failed: false }));

async function write(save: QueuedSave): Promise<void> {
  const key = keyOf(save.projectId, save.meta.id);
  try {
    const written = await useProject.getState().saveScene(save.meta, save.body, save.projectId);
    if (written) journalSaved(save.projectId, save.meta.id, save.seq);
    else {
      // Sync removed the scene (trashed on another device) under the writer: keep the words in the trash.
      if (removedBySync(save.projectId, save.meta.id)) {
        await getStore().keepTrashCopy(save.projectId, serializeSceneFile(save.meta, save.body));
      }
      journalDrop(save.projectId, save.meta.id);
    }
    useSaveStatus.setState({ failed: false });
  } catch (e) {
    console.error(e);
    useSaveStatus.setState({ failed: true });
    // Keep it for the next flush only if it is still the newest text for its
    // scene: a newer save may be pending or already queued behind this one.
    if (latestSeq.get(key) === save.seq) pending.set(key, save);
  } finally {
    bump(key, -1);
  }
}

/** Writes every pending save now. Resolves when every write so far has finished. */
export function flushPendingSave(): Promise<void> {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const saves = [...pending.values()];
  pending.clear();
  for (const save of saves) {
    bump(keyOf(save.projectId, save.meta.id), 1);
    queue = queue.then(() => write(save));
  }
  return queue;
}

/** Replaces the scene's pending save with this snapshot and restarts the delay. */
export function scheduleSave(save: PendingSave): void {
  const key = keyOf(save.projectId, save.meta.id);
  const seq = ++seqCounter;
  latestSeq.set(key, seq);
  pending.set(key, { ...save, seq });
  // Survives a tab closing before the IndexedDB write lands; see unsavedJournal.
  // An edit made while an earlier save of the scene is unfinished may be dated
  // before that save's stamp; the journal marks it so recovery still applies it.
  journalEdit(save.projectId, save.meta, save.body, seq, outstanding.has(key));
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => void flushPendingSave(), SAVE_DELAY_MS);
  // A linked book pushes 5 s after the last edit (every pass first writes pending saves).
  requestSync('edit');
}

/** The seq of the newest edit of any scene: an edit with a higher lastEditSeq came later. */
export function editCount(): number {
  return seqCounter;
}

/** Increases with every edit of the scene; compare two readings to see whether the writer typed in between. */
export function lastEditSeq(projectId: string, sceneId: string): number {
  return latestSeq.get(keyOf(projectId, sceneId)) ?? 0;
}

/** The unsaved snapshot of a scene, if a save for it is waiting (or has failed). */
export function pendingSaveFor(projectId: string, sceneId: string): { meta: SceneMeta; body: string } | null {
  const save = pending.get(keyOf(projectId, sceneId));
  return save ? { meta: save.meta, body: save.body } : null;
}

/** Test-only: forget pending work between tests. */
export function resetAutosave(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  pending.clear();
  latestSeq.clear();
  outstanding.clear();
  queue = Promise.resolve();
  useSaveStatus.setState({ failed: false });
}

/**
 * Flushes when the page is hidden or closed, and when the book view unmounts.
 * A flush may not finish before a closing tab dies; the journal covers that.
 */
export function useFlushOnLeave(): void {
  useEffect(() => {
    const onLeave = () => void flushPendingSave();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flushPendingSave();
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onLeave);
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

  /**
   * Changes scene `sceneId`'s card from its latest state (`change` returns what to change, or null
   * for nothing); ignored if that scene is no longer open. Saved like any edit.
   */
  const editMeta = (sceneId: string, change: (meta: SceneMeta) => Partial<SceneMeta> | null) => {
    const cur = latest.current;
    if (!cur || cur.meta.id !== sceneId) return;
    const meta = change(cur.meta);
    if (meta) edit(sceneId, { meta });
  };

  /** Scene `sceneId`'s card as it is now, edits not yet rendered included; null if it is not open. */
  const metaOf = (sceneId: string): SceneMeta | null => (latest.current?.meta.id === sceneId ? latest.current.meta : null);

  return { draft, edit, editMeta, metaOf };
}
