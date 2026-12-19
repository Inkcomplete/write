import { create } from 'zustand';
import { getStore } from './store';
import { CellTooLongError, NotFoundError, PlotLineNotFoundError, SceneNotFoundError, StorageUnavailableError } from '../store/projectStore';
import type { SceneIndexEntry, WriteOptions } from '../store/projectStore';
import { UNTITLED_NOTE, findNode, moveNode } from '../project/binder';
import { dropTarget, notePageIds } from '../project/corkboard';
import type { BibleMeta, BibleType, BinderNode, FolderLevel, LabelColour, Manifest, PageKind, SceneMeta } from '../project/types';
import { editOpenScene, flushPendingSave, hasPendingSave, onSaved } from './autosave';
import { defaultEntryTitle } from './bibleLabels';
import { requestSync } from '../sync/syncScheduler';
import { resetNotes, useNotes } from '../notes/useNotes';
import { resetWorld, useWorld } from './useWorld';
import { resetPlot, usePlot } from './usePlot';
import type { BeatTemplate } from '../project/beats';
import type { SceneExt } from '../project/paths';

/**
 * How a plot grid change went: saved (or nothing to change), its plot line or scene is no longer
 * in the book (removed by another tab or a sync), the note is too long (MAX_CELL_LENGTH), or it
 * failed unexpectedly (the view shows its failed state).
 */
export type PlotSaveResult = 'saved' | 'line-gone' | 'scene-gone' | 'too-long' | 'failed';

export interface OpenScene {
  meta: SceneMeta;
  body: string;
  /** 'fountain' for a screenplay scene (a .fountain file): never opened in the Markdown editor (preflight F6). Absent otherwise. */
  ext?: 'fountain';
}

/** As the store reads a scene: the file's extension, when known. */
type SceneRead = { meta: SceneMeta; body: string; ext?: SceneExt };

/** The scene as the book's state holds it: `ext` only for a screenplay scene, so a novel's state is as before. */
const openSceneOf = ({ meta, body, ext }: SceneRead, fallback?: OpenScene | null): OpenScene =>
  ext === 'fountain' || (ext === undefined && fallback?.ext === 'fountain' && fallback.meta.id === meta.id)
    ? { meta, body, ext: 'fountain' }
    : { meta, body };

export interface OpenBibleEntry {
  meta: BibleMeta;
  body: string;
}

export interface ProjectState {
  status: 'loading' | 'ready' | 'storage-unavailable' | 'not-found' | 'error';
  /** An action or read failed unexpectedly; the view shows a reload message. */
  failed: boolean;
  manifest: Manifest | null;
  index: SceneIndexEntry[];
  /** The story bible index (every entry, sorted by type then title). */
  bible: BibleMeta[];
  openSceneId: string | null;
  scene: OpenScene | null;
  /**
   * The story bible entry open in the editor, kept apart from the open scene. The view opens
   * one or the other from the route: it calls openScene(null) for an entry and
   * openBibleEntry(null) for a scene.
   */
  openBibleId: string | null;
  bibleEntry: OpenBibleEntry | null;
  /** The entry the view tried to open and found gone (no file, or removed by sync); null otherwise. */
  bibleMissing: string | null;
  /** A change the writer asked for that was not made, in a plain sentence (shown until the next one works). */
  notice: string | null;
  // Actions never reject: an unexpected failure sets `failed` (or status 'error'
  // for load) and the actions that return an id resolve to null.
  load(projectId: string): Promise<void>;
  /** Re-reads the binder and scene index of the loaded project. */
  refresh(): Promise<void>;
  /** As refresh, if `projectId` is the loaded project; otherwise does nothing. */
  refreshBook(projectId: string): Promise<void>;
  /** Shows text pulled by sync for the open scene (the editor reloads), if it is still open. */
  showPulledScene(projectId: string, sceneId: string, scene: SceneRead): void;
  /** Closes the open scene, if it is still open (sync removed its file). */
  closeScene(projectId: string, sceneId: string): void;
  openScene(id: string | null): Promise<void>;
  /** Reads a story bible entry into `bibleEntry` (null closes it); an entry with no file opens as nothing. */
  openBibleEntry(id: string | null): Promise<void>;
  /** As showPulledScene, for the open story bible entry. */
  showPulledBibleEntry(projectId: string, id: string, entry: OpenBibleEntry): void;
  /** As closeScene, for the open story bible entry. */
  closeBibleEntry(projectId: string, id: string): void;
  /** Creates “Untitled <type>” in the story bible; resolves its id (null on failure). */
  addBibleEntry(type: BibleType): Promise<string | null>;
  /**
   * Moves an entry to the trash and closes it if it is open; resolves false (and changes nothing
   * on screen) when the trash failed. The caller flushes pending saves
   * first, so the trashed copy holds the newest words.
   */
  trashBibleEntry(id: string): Promise<boolean>;
  /** A new scene, or (page 'note') a note page, shown as a sketchpad, titled “Untitled sketchpad”. */
  addScene(parentId: string | null, page?: PageKind): Promise<string | null>;
  addFolder(parentId: string | null, level: FolderLevel): Promise<string | null>;
  renameFolder(id: string, title: string): Promise<void>;
  move(id: string, parentId: string | null, index: number): Promise<void>;
  /**
   * The corkboard's move: as `move`, but the place is worked out from the binder as it is when the
   * write happens (before scene `beforeSceneId`, or the end of the group), not from an index read
   * earlier. Resolves 'moved' when the binder changed, 'unchanged' when nothing needed to move (it
   * was already there, or the scene or group is gone), and 'failed' when the write failed.
   */
  placeScene(id: string, groupFolderId: string | null, beforeSceneId: string | null): Promise<'moved' | 'unchanged' | 'failed'>;
  trash(id: string): Promise<void>;
  /**
   * Writes a scene into `projectId` (default: the loaded project). Resolves
   * true when written, false when the scene no longer exists (NotFoundError);
   * rejects on any other write failure. `keep`: the stored text is kept as a version first,
   * whatever the ten minutes say (Claude's change, step 8 F11).
   */
  saveScene(meta: SceneMeta, body: string, projectId?: string, keep?: WriteOptions['keep']): Promise<boolean>;
  /** As saveScene, for a story bible entry. */
  saveBibleEntry(meta: BibleMeta, body: string, projectId?: string, keep?: WriteOptions['keep']): Promise<boolean>;
  // Plot grid. Each runs one store read-modify-write, asks for a sync if it wrote, and refreshes the manifest.
  /** Appends a plot line (an empty title becomes “Plot line N”); resolves its id (null on failure). */
  addPlotLine(title?: string): Promise<string | null>;
  /** Renames a plot line; an empty title, or a line that is gone (another tab or a sync), is left alone. */
  renamePlotLine(id: string, title: string): Promise<void>;
  movePlotLine(id: string, toIndex: number): Promise<void>;
  /** Removes a plot line and all its cells. */
  removePlotLine(id: string): Promise<void>;
  /**
   * Sets a cell (trimmed; empty removes it). Anything but 'saved' changed nothing: the UI keeps
   * the typed text and says why (I3).
   */
  setCell(sceneId: string, plotLineId: string, text: string): Promise<PlotSaveResult>;
  setBeatTemplate(id: BeatTemplate['id'] | null): Promise<void>;
  /** Sets a scene's beat (null clears it). Resolves false when the scene is no longer in the binder. */
  setBeat(sceneId: string, beatId: string | null): Promise<boolean>;
  // Labels and complete marks. A label list or folder change is one project.json read-modify-write;
  // a scene's marks go through its draft when it is open in the editor (F43), else its pending
  // save is written first and then its file. Each asks for a sync if it wrote, and refreshes.
  /** Adds a label (an empty title becomes “New label”); resolves its id (null on failure). */
  addLabel(title?: string, colour?: LabelColour): Promise<string | null>;
  renameLabel(id: string, title: string): Promise<void>;
  setLabelColour(id: string, colour: LabelColour): Promise<void>;
  /** Deletes a label and takes it off every chapter. */
  removeLabel(id: string): Promise<void>;
  /** Puts a label on a chapter or scene, or takes it off. Resolves false when the chapter or scene is gone. */
  setLabel(nodeId: string, labelId: string, on: boolean): Promise<boolean>;
  /** Marks a chapter or scene complete or not. Resolves false when it is gone. */
  setDone(nodeId: string, done: boolean): Promise<boolean>;
  /** Turns a scene into a note page or back. False when it is gone. The text is never touched. */
  setPageKind(nodeId: string, page: PageKind): Promise<boolean>;
  /**
   * Gives a scene or note page a new title (the binder row's Rename), as its card's title field
   * does: through the open scene's draft when it is open, else as a mark is written. False when it
   * is gone, or refused (with a notice) while its last changes could not be saved.
   */
  renameScene(nodeId: string, title: string): Promise<boolean>;
  /** Sets the note for a label on a chapter (empty removes it). Resolves false when the chapter is gone. */
  setFolderLabelNote(folderId: string, labelId: string, text: string): Promise<boolean>;
}

const initial = {
  status: 'loading' as const,
  failed: false,
  manifest: null,
  index: [],
  bible: [],
  openSceneId: null,
  scene: null,
  openBibleId: null,
  bibleEntry: null,
  bibleMissing: null,
  notice: null,
};

let loadToken = 0;
let refreshToken = 0;
let openToken = 0;
let openBibleToken = 0;

export const useProject = create<ProjectState>()((set, get) => {
  const pid = (): string => {
    const m = get().manifest;
    if (!m) throw new Error('No project is loaded');
    return m.id;
  };

  /**
   * Re-reads manifest and scene index; the store is the source of truth.
   * Only the latest refresh is applied, so results cannot land out of order.
   */
  const refresh = async (projectId: string): Promise<void> => {
    if (get().manifest?.id !== projectId) return;
    const token = ++refreshToken;
    const store = getStore();
    const notes = useNotes.getState().load(projectId); // never rejects
    const world = useWorld.getState().load(projectId); // never rejects
    const plot = usePlot.getState().load(projectId); // the storyline board too; never rejects
    const [manifest, index, bible] = await Promise.all([
      store.loadManifest(projectId),
      store.sceneIndex(projectId),
      store.bibleIndex(projectId),
    ]);
    if (token === refreshToken && get().manifest?.id === projectId) set({ manifest, index, bible });
    await Promise.all([notes, world, plot]);
  };

  /** The store changed here: a linked book pushes it once the writer pauses. */
  const changed = () => requestSync('edit');

  const isOpen = (projectId: string, sceneId: string) =>
    get().manifest?.id === projectId && get().openSceneId === sceneId;
  const isBibleOpen = (projectId: string, id: string) => get().manifest?.id === projectId && get().openBibleId === id;
  const same = (a: { meta: object; body: string } | null, b: { meta: object; body: string }) =>
    !!a && a.body === b.body && JSON.stringify(a.meta) === JSON.stringify(b.meta);

  /**
   * Runs a store change to the loaded book's manifest (resolving whether it wrote), asks for a
   * sync only if it wrote, and refreshes. An unexpected failure is shown, not thrown.
   */
  const changeBook = async (change: (projectId: string) => Promise<boolean>): Promise<PlotSaveResult> =>
    (await guard(async (): Promise<PlotSaveResult> => {
      const projectId = pid();
      let result: PlotSaveResult = 'saved';
      try {
        if (await change(projectId)) changed();
      } catch (e) {
        if (e instanceof PlotLineNotFoundError) result = 'line-gone';
        else if (e instanceof SceneNotFoundError) result = 'scene-gone';
        else if (e instanceof CellTooLongError) result = 'too-long';
        else throw e;
      }
      await refresh(projectId);
      return result;
    })) ?? 'failed';

  /** A mark on a chapter or scene: false when it is gone (another tab or a sync); other failures are shown. */
  const mark = async (change: (projectId: string) => Promise<boolean>): Promise<boolean> =>
    (await guard(async () => {
      const projectId = pid();
      let found = true;
      try {
        if (await change(projectId)) changed();
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        found = false;
      }
      await refresh(projectId);
      return found;
    })) ?? false;

  /** The scene whose mark was refused, so its notice clears when that scene is marked or saved. */
  let refused: { projectId: string; nodeId: string } | null = null;
  const clearRefused = (projectId: string, nodeId: string) => {
    if (refused?.projectId !== projectId || refused.nodeId !== nodeId) return;
    refused = null;
    set({ notice: null });
  };
  let watchingSaves = false;
  const watchSaves = () => {
    if (watchingSaves) return;
    watchingSaves = true; // registered on first use: autosave and this store import each other
    onSaved((projectId, id) => {
      if (!hasPendingSave(projectId, id)) clearRefused(projectId, id);
    });
  };

  /** A scene's marks: through the open scene's draft if it is open (F43), else after its pending save lands. */
  const markScene = async (
    nodeId: string,
    draftChange: (meta: SceneMeta) => Partial<SceneMeta> | null,
    storeChange: (projectId: string) => Promise<boolean>,
    /** What the refusal notice says was not done to the scene. */
    verb: 'marked' | 'renamed' = 'marked',
  ): Promise<boolean> => {
    const projectId = get().manifest?.id;
    if (projectId && editOpenScene(projectId, nodeId, draftChange)) {
      await flushPendingSave(); // the binder shows it now, not after the autosave delay
      if (!hasPendingSave(projectId, nodeId)) clearRefused(projectId, nodeId);
      return true;
    }
    await flushPendingSave();
    if (projectId && hasPendingSave(projectId, nodeId)) {
      // Its last changes keep failing to save: a mark written now would be overwritten when they land.
      const title = get().index.find((e) => e.id === nodeId)?.title || 'Untitled scene';
      refused = { projectId, nodeId };
      watchSaves();
      set({ notice: `“${title}” was not ${verb}: its last changes could not be saved on this device yet. Try again once they are saved.` });
      return false;
    }
    const done = await mark(storeChange);
    if (!done || !projectId) return done;
    clearRefused(projectId, nodeId);
    // The scene may be opening, from a read made before this mark: give the editor the marked card.
    if (get().openSceneId === nodeId && !editOpenScene(projectId, nodeId, draftChange)) {
      const scene = await guard(() => getStore().readScene(projectId, nodeId));
      if (scene && !editOpenScene(projectId, nodeId, draftChange) && !hasPendingSave(projectId, nodeId)) {
        get().showPulledScene(projectId, nodeId, scene);
      }
    }
    return true;
  };

  /** Runs an action; an unexpected failure is shown rather than thrown. */
  const guard = async <T>(action: () => Promise<T>): Promise<T | null> => {
    try {
      return await action();
    } catch (e) {
      console.error(e);
      set({ failed: true });
      return null;
    }
  };

  return {
    ...initial,

    async load(projectId) {
      const token = ++loadToken;
      set({ ...initial });
      const store = getStore();
      // The book's notes load alongside (an earlier book's are cleared at once); this never rejects.
      const notes = useNotes.getState().load(projectId);
      const world = useWorld.getState().load(projectId); // the world too, the same way
      const plot = usePlot.getState().load(projectId); // and the storyline board
      try {
        await store.open();
        const [manifest, index, bible] = await Promise.all([
          store.loadManifest(projectId),
          store.sceneIndex(projectId),
          store.bibleIndex(projectId),
        ]);
        if (token === loadToken) set({ status: 'ready', manifest, index, bible });
        await Promise.all([notes, world, plot]);
      } catch (e) {
        if (token !== loadToken) return;
        if (e instanceof StorageUnavailableError) set({ status: 'storage-unavailable' });
        else if (e instanceof NotFoundError) set({ status: 'not-found' });
        else {
          console.error(e);
          set({ status: 'error' });
        }
      }
    },

    async refresh() {
      await guard(() => refresh(pid()));
    },

    async refreshBook(projectId) {
      await guard(() => refresh(projectId));
    },

    showPulledScene(projectId, sceneId, pulled) {
      if (!isOpen(projectId, sceneId)) return;
      const shown = get().scene;
      const scene = openSceneOf(pulled, shown);
      // Already showing these words (the scene was read after the pull): keep the editor as it is.
      if (shown && shown.body === scene.body && JSON.stringify(shown.meta) === JSON.stringify(scene.meta)) return;
      openToken++; // a read still in flight must not put the older text back
      set({ scene });
    },

    closeScene(projectId, sceneId) {
      if (isOpen(projectId, sceneId)) {
        openToken++;
        set({ openSceneId: null, scene: null });
      }
    },

    async openScene(id) {
      const token = ++openToken;
      set({ openSceneId: id, scene: null });
      if (id === null) return;
      const projectId = get().manifest?.id;
      if (!projectId) return;
      try {
        const scene = openSceneOf(await getStore().readScene(projectId, id));
        if (token === openToken) set({ scene });
      } catch (e) {
        if (token !== openToken) return;
        if (e instanceof NotFoundError) set({ openSceneId: null });
        else {
          console.error(e);
          set({ failed: true });
        }
      }
    },

    showPulledBibleEntry(projectId, id, entry) {
      if (!isBibleOpen(projectId, id) || same(get().bibleEntry, entry)) return;
      openBibleToken++; // a read still in flight must not put the older text back
      set({ bibleEntry: entry });
    },

    closeBibleEntry(projectId, id) {
      if (isBibleOpen(projectId, id)) {
        openBibleToken++;
        set({ openBibleId: null, bibleEntry: null, bibleMissing: id });
      }
    },

    async openBibleEntry(id) {
      const token = ++openBibleToken;
      set({ openBibleId: id, bibleEntry: null, bibleMissing: null });
      if (id === null) return;
      const projectId = get().manifest?.id;
      if (!projectId) return;
      try {
        const bibleEntry = await getStore().readBibleEntry(projectId, id);
        if (token === openBibleToken) set({ bibleEntry });
      } catch (e) {
        if (token !== openBibleToken) return;
        if (e instanceof NotFoundError) set({ openBibleId: null, bibleMissing: id });
        else {
          console.error(e);
          set({ failed: true });
        }
      }
    },

    addBibleEntry(type) {
      return guard(async () => {
        const projectId = pid();
        const meta = await getStore().createBibleEntry(projectId, type, defaultEntryTitle(type));
        changed();
        await refresh(projectId);
        return meta.id;
      });
    },

    async trashBibleEntry(id) {
      try {
        await getStore().trashBibleEntry(pid(), id);
      } catch (e) {
        console.error(e);
        return false;
      }
      changed();
      await guard(() => refresh(pid()));
      if (get().openBibleId === id) {
        openBibleToken++;
        set({ openBibleId: null, bibleEntry: null });
      }
      return true;
    },

    addScene(parentId, page = 'text') {
      return guard(async () => {
        const projectId = pid();
        const meta = await getStore().createScene(projectId, parentId, page === 'note' ? UNTITLED_NOTE : '', page);
        changed();
        await refresh(projectId);
        return meta.id;
      });
    },

    addFolder(parentId, level) {
      return guard(async () => {
        const projectId = pid();
        const id = await getStore().createFolder(projectId, parentId, `Untitled ${level}`, level);
        changed();
        await refresh(projectId);
        return id;
      });
    },

    async renameFolder(id, title) {
      await guard(async () => {
        const projectId = pid();
        const rename = (nodes: BinderNode[]): BinderNode[] =>
          nodes.map((n) =>
            n.type !== 'folder' ? n : { ...n, title: n.id === id ? title : n.title, children: rename(n.children) },
          );
        await getStore().updateBinder(projectId, (binder) =>
          findNode(binder, id)?.node.type === 'folder' ? rename(binder) : binder,
        );
        changed();
        await refresh(projectId);
      });
    },

    async move(id, parentId, index) {
      await guard(async () => {
        const projectId = pid();
        // moveNode returns the same tree when either node is gone.
        await getStore().updateBinder(projectId, (binder) => moveNode(binder, id, parentId, index));
        changed();
        await refresh(projectId);
      });
    },

    async placeScene(id, groupFolderId, beforeSceneId) {
      const done = await guard(async () => {
        const projectId = pid();
        let moved = false;
        await getStore().updateBinder(projectId, (binder) => {
          const target = dropTarget(binder, id, groupFolderId, beforeSceneId, notePageIds(get().index));
          const here = findNode(binder, id);
          if (!here || (here.parentId === target.parentId && here.index === target.index)) return binder;
          const next = moveNode(binder, id, target.parentId, target.index);
          moved = next !== binder;
          return next;
        });
        if (moved) changed();
        await refresh(projectId);
        return moved ? ('moved' as const) : ('unchanged' as const);
      });
      return done ?? 'failed';
    },

    async trash(id) {
      await guard(async () => {
        const projectId = pid();
        await getStore().trash(projectId, id);
        changed();
        await refresh(projectId);
        if (get().openSceneId === id) set({ openSceneId: null, scene: null });
      });
    },

    async saveScene(meta, body, projectId = pid(), keep) {
      let written = true;
      try {
        await getStore().writeScene(projectId, meta, body, ...(keep ? [{ keep }] : []));
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        written = false;
      }
      await guard(() => refresh(projectId));
      return written;
    },

    async saveBibleEntry(meta, body, projectId = pid(), keep) {
      try {
        await getStore().writeBibleEntry(projectId, meta, body, ...(keep ? [{ keep }] : []));
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        await guard(() => refresh(projectId)); // the entry is gone: the index must say so
        return false;
      }
      await guard(() => refresh(projectId));
      return true;
    },

    async addPlotLine(title) {
      let id: string | null = null;
      const result = await changeBook(async (projectId) => {
        id = (await getStore().addPlotLine(projectId, title)).id;
        return true;
      });
      return result === 'saved' ? id : null;
    },

    async renamePlotLine(id, title) {
      await changeBook((projectId) => getStore().renamePlotLine(projectId, id, title));
    },

    async movePlotLine(id, toIndex) {
      await changeBook((projectId) => getStore().movePlotLine(projectId, id, toIndex));
    },

    async removePlotLine(id) {
      await changeBook((projectId) => getStore().removePlotLine(projectId, id));
    },

    async setCell(sceneId, plotLineId, text) {
      return changeBook((projectId) => getStore().setCell(projectId, sceneId, plotLineId, text));
    },

    async setBeatTemplate(id) {
      await changeBook((projectId) => getStore().setBeatTemplate(projectId, id));
    },

    async setBeat(sceneId, beatId) {
      return (await changeBook((projectId) => getStore().setBeat(projectId, sceneId, beatId))) === 'saved';
    },

    async addLabel(title, colour) {
      let id: string | null = null;
      const result = await changeBook(async (projectId) => {
        id = (await getStore().addLabel(projectId, title, colour)).id;
        return true;
      });
      return result === 'saved' ? id : null;
    },

    async renameLabel(id, title) {
      await changeBook((projectId) => getStore().renameLabel(projectId, id, title));
    },

    async setLabelColour(id, colour) {
      await changeBook((projectId) => getStore().setLabelColour(projectId, id, colour));
    },

    async removeLabel(id) {
      await changeBook((projectId) => getStore().removeLabel(projectId, id));
    },

    async setLabel(nodeId, labelId, on) {
      return markScene(
        nodeId,
        (meta) => {
          const has = meta.labels?.includes(labelId) ?? false;
          if (has === on) return null;
          const labels = on ? [...(meta.labels ?? []), labelId] : meta.labels!.filter((l) => l !== labelId);
          return { labels: labels.length ? labels : undefined };
        },
        (projectId) => getStore().setLabel(projectId, nodeId, labelId, on),
      );
    },

    async setDone(nodeId, done) {
      return markScene(
        nodeId,
        (meta) => ((meta.done === true) === done ? null : { done: done || undefined }),
        (projectId) => getStore().setDone(projectId, nodeId, done),
      );
    },

    async setPageKind(nodeId, page) {
      return markScene(
        nodeId,
        (meta) => ((meta.page === 'note') === (page === 'note') ? null : { page: page === 'note' ? 'note' : undefined }),
        (projectId) => getStore().setPageKind(projectId, nodeId, page),
      );
    },

    async renameScene(nodeId, title) {
      return markScene(
        nodeId,
        (meta) => (meta.title === title ? null : { title }),
        (projectId) => getStore().setSceneTitle(projectId, nodeId, title),
        'renamed',
      );
    },

    async setFolderLabelNote(folderId, labelId, text) {
      return mark((projectId) => getStore().setFolderLabelNote(projectId, folderId, labelId, text));
    },
  };
});

export function resetProject(): void {
  loadToken++;
  useProject.setState({ ...initial });
  resetNotes();
  resetWorld();
  resetPlot();
}
