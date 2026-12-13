import { cellSavesSettled } from './pendingCellSaves';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useProject } from './useProject';
import type { BibleMeta, SceneMeta } from '../project/types';
import { journalBibleEdit, journalCardEdit, journalDrop, journalEdit, journalSaved, journalScriptEdit, type DraftKind } from './unsavedJournal';
import { useWorld } from './useWorld';
import type { CardMeta } from '../world/types';
import { removedBySync, requestSync } from '../sync/syncScheduler';
import { getStore } from './store';
import { serializeSceneFile } from '../project/sceneFile';
import { headingTitle } from '../project/sceneTitle';
import { serializeBibleFile } from '../project/bibleFile';
import type { WriteOptions } from '../store/projectStore';
import { isClaudesChange, onBeforeClaudesChange } from '../history/claudesChange';
import { DraftWords, flushCounted } from '../goals/counter';

export const SAVE_DELAY_MS = 500;

/**
 * A file's full text and card, captured when the edit was made: a scene (no `kind`, or
 * `kind: 'scene'`), a screenplay scene (`kind: 'script'`, a .fountain file: journalled under its
 * own prefix), a story bible entry (`kind: 'bible'`) or a card of Rule the World (`kind: 'card'`). All share one map and one queue,
 * so every flush (navigation, trash, sync pass, letting go of the book, page hide) covers them all.
 */
export type PendingSave = (
  | { kind?: 'scene' | 'script'; projectId: string; meta: SceneMeta; body: string }
  | { kind: 'bible'; projectId: string; meta: BibleMeta; body: string }
  | { kind: 'card'; projectId: string; meta: CardMeta; body: string }
) & {
  /**
   * The stored text is kept as a version before this save is written, whatever the ten minutes of
   * the writing rule say (step 8, F11): `assistant` for Claude's change, set by itself for a save
   * scheduled while the editor applies one. Once set for a file it stays until a save of that file
   * has been written: a newer save takes it over, and so does the next save after a failed one.
   */
  keep?: WriteOptions['keep'];
};

type QueuedSave = PendingSave & {
  /** Increases with every scheduled save; the highest per file is its newest text. */
  seq: number;
};

const kindOf = (save: PendingSave): DraftKind => save.kind ?? 'scene';

/**
 * One record per file, keyed by project and id (`<projectId>/<id>`; scene and entry ids never
 * collide), so no file's unsaved text is ever dropped.
 */
const pending = new Map<string, QueuedSave>();
/** The newest save scheduled per file, waiting or already queued: where the `keep` of a failed older save goes. */
const newest = new Map<string, QueuedSave>();
/** Of two reasons to keep, the one that always keeps (`restore`, `replace`) before the one a minute can hold back. */
const stronger = (a: WriteOptions['keep'], b: WriteOptions['keep']): WriteOptions['keep'] => (a && a !== 'assistant' ? a : b && b !== 'assistant' ? b : (a ?? b));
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

const savedListeners = new Set<(projectId: string, id: string) => void>();
/** Calls `fn` each time a save of a scene or entry has been written. Returns the way to stop. */
export function onSaved(fn: (projectId: string, id: string) => void): () => void {
  savedListeners.add(fn);
  return () => void savedListeners.delete(fn);
}

export const useSaveStatus = create<{ failed: boolean }>()(() => ({ failed: false }));

async function write(save: QueuedSave): Promise<void> {
  const key = keyOf(save.projectId, save.meta.id);
  const kind = kindOf(save);
  try {
    const project = useProject.getState();
    const written =
      save.kind === 'card'
        ? await useWorld.getState().saveCard(save.meta, save.body, save.projectId, save.keep)
        : save.kind === 'bible'
          ? await project.saveBibleEntry(save.meta, save.body, save.projectId, save.keep)
          : await project.saveScene(save.meta, save.body, save.projectId, save.keep);
    if (written) {
      journalSaved(save.projectId, save.meta.id, save.seq, kind);
      // Words counted at the edits this save holds go to this device's record, apart and never awaited (step 10, F4).
      void flushCounted(save.projectId, save.meta.id, save.seq);
    } else {
      // Sync removed the file (trashed on another device) under the writer: keep the words in the trash.
      if (save.kind === 'card') {
        // A card has no trash copy: its words, removed by sync under the writer, become a new Idea card.
        if (removedBySync(save.projectId, save.meta.id)) {
          await getStore().keepCardWords(save.projectId, save.meta, save.body);
          // The new card shows at once in the open book's world (another book's is left alone).
          if (useWorld.getState().projectId === save.projectId) await useWorld.getState().load(save.projectId);
        }
      } else if (removedBySync(save.projectId, save.meta.id)) {
        const text = save.kind === 'bible' ? serializeBibleFile(save.meta, save.body) : serializeSceneFile(save.meta, save.body);
        await getStore().keepTrashCopy(save.projectId, text, 'this device', save.kind === 'script' ? 'fountain' : 'md');
      }
      journalDrop(save.projectId, save.meta.id, kind);
    }
    // Written: no older save can hand its `keep` to this one any more (T2 review M8).
    if (newest.get(key) === save) newest.delete(key);
    useSaveStatus.setState({ failed: false });
    savedListeners.forEach((fn) => fn(save.projectId, save.meta.id));
  } catch (e) {
    console.error(e);
    useSaveStatus.setState({ failed: true });
    // Keep it for the next flush only if it is still the newest text for its
    // scene: a newer save may be pending or already queued behind this one.
    if (latestSeq.get(key) === save.seq) pending.set(key, save);
    else if (save.keep) {
      // The newer save, waiting or queued behind this one, is now the one that replaces the stored text.
      const later = newest.get(key);
      if (later && later !== save) later.keep = stronger(later.keep, save.keep);
    }
  } finally {
    bump(key, -1);
  }
}

// Before the editor applies a change of Claude's, what the writer typed up to it is written, so
// the version kept "before Claude's change" holds every word of the writer's (F11). Writes run in
// order, so the save of the change itself lands after this one.
onBeforeClaudesChange(() => void flushPendingSave());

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
  return queue.then(cellSavesSettled);
}

/** Replaces the file's pending save with this snapshot and restarts the delay. */
export function scheduleSave(save: PendingSave): void {
  const key = keyOf(save.projectId, save.meta.id);
  const seq = ++seqCounter;
  latestSeq.set(key, seq);
  // A save that has not been written yet hands its `keep` on: the stored text is still the one to keep.
  const keep = stronger(save.keep ?? (isClaudesChange() ? 'assistant' : undefined), pending.get(key)?.keep);
  const queued: QueuedSave = keep ? { ...save, keep, seq } : { ...save, seq };
  pending.set(key, queued);
  newest.set(key, queued);
  // Survives a tab closing before the IndexedDB write lands; see unsavedJournal.
  // An edit made while an earlier save of the file is unfinished may be dated
  // before that save's stamp; the journal marks it so recovery still applies it.
  if (save.kind === 'card') journalCardEdit(save.projectId, save.meta, save.body, seq, outstanding.has(key), keep);
  else if (save.kind === 'bible') journalBibleEdit(save.projectId, save.meta, save.body, seq, outstanding.has(key), keep);
  else if (save.kind === 'script') journalScriptEdit(save.projectId, save.meta, save.body, seq, outstanding.has(key), keep);
  else journalEdit(save.projectId, save.meta, save.body, seq, outstanding.has(key), keep);
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => void flushPendingSave(), SAVE_DELAY_MS);
  // A linked book pushes 5 s after the last edit (every pass first writes pending saves).
  requestSync('edit');
}

/** The seq of the newest edit of any scene: an edit with a higher lastEditSeq came later. */
export function editCount(): number {
  return seqCounter;
}

/** Increases with every edit of the scene (or entry); compare two readings to see whether the writer typed in between. */
export function lastEditSeq(projectId: string, id: string): number {
  return latestSeq.get(keyOf(projectId, id)) ?? 0;
}

/** The unsaved snapshot of a scene, if a save for it is waiting (or has failed). */
export function pendingSaveFor(projectId: string, sceneId: string): { meta: SceneMeta; body: string } | null {
  const save = pending.get(keyOf(projectId, sceneId));
  return save && (save.kind === undefined || save.kind === 'scene' || save.kind === 'script') ? { meta: save.meta, body: save.body } : null;
}

/** The kind of file an unsaved scene snapshot is for (`fountain` for a screenplay scene), or null when none waits. */
export function pendingSaveExt(projectId: string, sceneId: string): 'md' | 'fountain' | null {
  const save = pending.get(keyOf(projectId, sceneId));
  if (!save || save.kind === 'bible' || save.kind === 'card') return null;
  return save.kind === 'script' ? 'fountain' : 'md';
}

/** The unsaved snapshot of a story bible entry, if a save for it is waiting (or has failed). */
export function pendingBibleSaveFor(projectId: string, id: string): { meta: BibleMeta; body: string } | null {
  const save = pending.get(keyOf(projectId, id));
  return save?.kind === 'bible' ? { meta: save.meta, body: save.body } : null;
}

/** The unsaved snapshot of a card (Rule the World), if a save for it is waiting (or has failed). */
export function pendingCardSaveFor(projectId: string, id: string): { meta: CardMeta; body: string } | null {
  const save = pending.get(keyOf(projectId, id));
  return save?.kind === 'card' ? { meta: save.meta, body: save.body } : null;
}

/** Whether a save of this scene or entry is waiting (or has failed). */
export function hasPendingSave(projectId: string, id: string): boolean {
  return pending.has(keyOf(projectId, id));
}

/** Test-only: forget pending work between tests. */
export function resetAutosave(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  pending.clear();
  newest.clear();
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

export interface Draft<M extends SceneMeta | BibleMeta | CardMeta = SceneMeta> {
  meta: M;
  body: string;
  /** Changes whenever the editor must load new content. */
  key: string;
  /** 'fountain' for a screenplay scene: never given to the Markdown editor (preflight F6). Absent otherwise. */
  ext?: 'fountain';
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
  // Only a scene's draft counts words (step 10, F4): never a story bible entry's.
  const [words] = useState(() => new DraftWords());
  const draft = useDraft(
    projectId,
    scene,
    openSceneId,
    pendingSaveFor,
    (meta, body, ext) => scheduleSave(ext === 'fountain' ? { kind: 'script', projectId, meta, body } : { projectId, meta, body }),
    words,
  );
  // A screenplay scene's front-matter title follows its first scene heading, but only in a save that
  // changed the body, so opening and leaving never rewrites a file (F11). A scene with no heading
  // keeps its title; a note page keeps its own.
  const edit: typeof draft.edit = (sceneId, change) => {
    const cur = draft.metaOf(sceneId);
    const heading = change.body !== undefined && draft.draft?.ext === 'fountain' && cur?.page !== 'note' ? headingTitle(change.body) : null;
    draft.edit(sceneId, heading !== null && heading !== cur?.title ? { ...change, meta: { ...change.meta, title: heading } } : change);
  };
  // Card changes made outside the scene card (a label or the complete mark, from the binder) go
  // through this draft while it is open, so its next save cannot put the old card back (F43).
  useLayoutEffect(() => {
    const editor = { projectId, editMeta: draft.editMeta, metaOf: draft.metaOf };
    openSceneEditor = editor;
    return () => {
      if (openSceneEditor === editor) openSceneEditor = null;
    };
  });
  return { ...draft, edit };
}

let openSceneEditor: {
  projectId: string;
  editMeta(sceneId: string, change: (meta: SceneMeta) => Partial<SceneMeta> | null): void;
  metaOf(sceneId: string): SceneMeta | null;
} | null = null;

/**
 * Changes the card of scene `sceneId` through its draft, if it is the scene open in the editor
 * (journalled and saved like the writer's own edits). Resolves false, changing nothing, otherwise.
 */
export function editOpenScene(projectId: string, sceneId: string, change: (meta: SceneMeta) => Partial<SceneMeta> | null): boolean {
  const editor = openSceneEditor;
  if (!editor || editor.projectId !== projectId || !editor.metaOf(sceneId)) return false;
  editor.editMeta(sceneId, change);
  return true;
}

/**
 * The open story bible entry as the writer is editing it, with the same rules as useSceneDraft:
 * `draft` (give the editor `key={draft.key}`), `edit(id, { meta?, body? })`, `editMeta` and
 * `metaOf`. Edits are journalled at once and autosaved like a scene's.
 */
export function useBibleDraft(projectId: string) {
  const entry = useProject((s) => s.bibleEntry);
  const openBibleId = useProject((s) => s.openBibleId);
  const draft = useDraft(projectId, entry, openBibleId, pendingBibleSaveFor, (meta, body) =>
    scheduleSave({ kind: 'bible', projectId, meta, body }),
  );
  // A rename from the binder's menu goes through this draft while the entry is open, so its title
  // field shows the new title and its next save cannot put the old one back (as for a scene's card).
  useLayoutEffect(() => {
    const editor = { projectId, editMeta: draft.editMeta, metaOf: draft.metaOf };
    openEntryEditor = editor;
    return () => {
      if (openEntryEditor === editor) openEntryEditor = null;
    };
  });
  return draft;
}

let openEntryEditor: {
  projectId: string;
  editMeta(id: string, change: (meta: BibleMeta) => Partial<BibleMeta> | null): void;
  metaOf(id: string): BibleMeta | null;
} | null = null;

/**
 * Gives story bible entry `id` a new title (the Sideworld row's Rename…), through the same save as
 * typing in the entry's Title field: journalled, autosaved (History's rule), synced. Through the
 * open entry's draft when it is the entry open in the editor, else from its unsaved or stored copy.
 * The save is written at once. Resolves false when the entry could not be read.
 */
export async function renameEntry(projectId: string, id: string, title: string): Promise<boolean> {
  const editor = openEntryEditor;
  if (editor && editor.projectId === projectId && editor.metaOf(id)) {
    editor.editMeta(id, (meta) => (meta.title === title ? null : { title }));
  } else {
    // An earlier save of the entry may still be being written: wait for it, so the stored copy read
    // below is the newest and the rename never puts an older body back.
    await flushPendingSave();
    let entry = pendingBibleSaveFor(projectId, id);
    if (!entry) {
      try {
        entry = await getStore().readBibleEntry(projectId, id);
      } catch (e) {
        console.error(e);
        return false;
      }
    }
    if (entry.meta.title !== title) scheduleSave({ kind: 'bible', projectId, meta: { ...entry.meta, title }, body: entry.body });
  }
  await flushPendingSave();
  return true;
}

/**
 * The card open in Rule the World's side panel as the writer is editing it, with the same rules as
 * useBibleDraft (reading useWorld): journalled at once and autosaved like a scene. No words are
 * counted: a card's words are lore, not progress (as an entry's).
 */
export function useCardDraft(projectId: string) {
  const card = useWorld((s) => s.card);
  const openCardId = useWorld((s) => s.openCardId);
  return useDraft(projectId, card, openCardId, pendingCardSaveFor, (meta, body) => scheduleSave({ kind: 'card', projectId, meta, body }));
}

function useDraft<M extends SceneMeta | BibleMeta | CardMeta>(
  projectId: string,
  /** The file as last loaded into the book's state (a new object whenever it is loaded again). */
  loaded: { meta: M; body: string; ext?: 'fountain' } | null,
  openId: string | null,
  pendingFor: (projectId: string, id: string) => { meta: M; body: string } | null,
  save: (meta: M, body: string, ext: 'fountain' | undefined) => void,
  /** Counts the writer's words in a scene's body edits (step 10); absent for an entry. */
  words?: DraftWords,
) {
  const [draft, setDraft] = useState<Draft<M> | null>(null);
  const [seen, setSeen] = useState<{ meta: M; body: string; ext?: 'fountain' } | null>(null);

  if (loaded !== seen) {
    setSeen(loaded);
    // Unsaved text wins over the store: the draft itself if this file is still
    // the one being edited, else the pending record (a save may have failed).
    const unsaved = loaded && pendingFor(projectId, loaded.meta.id);
    if (loaded && !(unsaved && draft?.meta.id === loaded.meta.id)) {
      const source = unsaved ?? loaded;
      const key = `${loaded.meta.id}:${++draftVersion}`;
      setDraft(loaded.ext === 'fountain' ? { meta: source.meta, body: source.body, key, ext: 'fountain' } : { meta: source.meta, body: source.body, key });
    } else if (!loaded && draft && draft.meta.id !== openId) {
      setDraft(null);
    }
  }

  // The latest draft, for edits that arrive before React re-renders.
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
  }, [draft]);

  /** Applies an edit to scene `sceneId`; ignored if that scene is no longer open. */
  const edit = (sceneId: string, change: { meta?: Partial<M>; body?: string }) => {
    const cur = latest.current;
    if (!cur || cur.meta.id !== sceneId) return;
    const next = { ...cur, meta: { ...cur.meta, ...change.meta }, body: change.body ?? cur.body };
    latest.current = next;
    setDraft(next);
    save(next.meta, next.body, next.ext);
    if (change.body !== undefined) words?.edit(projectId, cur, next.body, lastEditSeq(projectId, sceneId));
  };

  /**
   * Changes scene `sceneId`'s card from its latest state (`change` returns what to change, or null
   * for nothing); ignored if that scene is no longer open. Saved like any edit.
   */
  const editMeta = (sceneId: string, change: (meta: M) => Partial<M> | null) => {
    const cur = latest.current;
    if (!cur || cur.meta.id !== sceneId) return;
    const meta = change(cur.meta);
    if (meta) edit(sceneId, { meta });
  };

  /** Scene `sceneId`'s card as it is now, edits not yet rendered included; null if it is not open. */
  const metaOf = (sceneId: string): M | null => (latest.current?.meta.id === sceneId ? latest.current.meta : null);

  return { draft, edit, editMeta, metaOf };
}
