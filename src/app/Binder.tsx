import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import BibleSection from './BibleSection';
import WordictLine from './WordictLine';
import { BinderList } from './BinderRow';
import type { Destination, Marks, Place, RowContext } from './BinderRow';
import LabelDialogs, { labelUsage, type LabelTarget } from './LabelPicker';
import ConfirmDialog from './ConfirmDialog';
import { flushPendingSave, pendingSaveFor } from './autosave';
import { formatPages, formatWords } from './format';
import { NoteDialogOn } from './NoteDialog';
import ShareDialog from './ShareDialog';
import { chapterChoices } from '../export/manuscript';
import { useNoteCounts } from './noteCounts';
import { bookHref, navigate, notesHref, targetParam } from './router';
import { useProject } from './useProject';
import { UNTITLED_NOTE, findNode, sceneIds } from '../project/binder';
import { notePageIds } from '../project/corkboard';
import { bookWordCount, countWords } from '../project/wordCount';
import type { BibleMeta, BinderNode, Label } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import type { NoteTarget } from '../notes/types';
import { SketchpadIcon } from './NoteMark';

/** What a note added from a binder row is on: the scene (or note page), or the folder itself. */
const rowTarget = (node: BinderNode): NoteTarget => (node.type === 'scene' ? { kind: 'scene', id: node.id } : { kind: 'folder', id: node.id });

export default function Binder({
  projectId,
  binder,
  index,
  openSceneId,
  bible = [],
  openBibleId = null,
  onBibleAdded = () => {},
  onTrashEntry = () => {},
  labels = [],
  pages,
  focusRow = null,
  bookFiles = null,
  pictures = null,
  hidden = false,
}: {
  projectId: string;
  binder: BinderNode[];
  index: SceneIndexEntry[];
  /** The book's labels, as shown (labelsOf). */
  labels?: readonly Label[];
  openSceneId: string | null;
  bible?: BibleMeta[];
  openBibleId?: string | null;
  onBibleAdded?(id: string, title: string): void;
  /** Move to trash from a story bible entry's menu (ProjectView asks first, as the entry editor does). */
  onTrashEntry?(id: string): void;
  /** A screenplay's length in pages, shown in place of the word total (F24); null until laid out. Absent for a novel. */
  pages?: number | null;
  /** A row to scroll to and focus once it is shown (`?row=`, a chapter or section note's Go to). */
  focusRow?: string | null;
  /** Export and Import for the Write view, shown under Sideworld (step 6b). */
  bookFiles?: ReactNode;
  /** The cover and the Pictures link, between Sideworld and Export (step 7, preflight F10). */
  pictures?: ReactNode;
  /** Focus mode (step 10): hidden, its state kept. */
  hidden?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [menuMode, setMenuMode] = useState<RowContext['menuMode']>('actions');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ node: BinderNode; title?: string; text: string } | null>(null);
  const [labelTarget, setLabelTarget] = useState<LabelTarget | null>(null);
  const [noteOn, setNoteOn] = useState<NoteTarget | null>(null);
  /** The chapter a Share dialog was opened from (step 11). */
  const [sharing, setSharing] = useState<string | null>(null);
  const manifest = useProject((s) => (s.manifest?.id === projectId ? s.manifest : null));
  const counts = useNoteCounts(projectId);
  const [chosenFilter, setFilter] = useState<string | null>(null);
  // A label deleted (here or by a sync) no longer filters.
  const filter = chosenFilter !== null && labels.some((l) => l.id === chosenFilter) ? chosenFilter : null;
  const [, setFocusTick] = useState(0);
  const nav = useRef<HTMLElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  // Focus to restore after a re-render; `after` waits for the binder to change.
  const pendingFocus = useRef<{ selector: string; after: BinderNode[] | null } | null>(null);
  useEffect(() => {
    const f = pendingFocus.current;
    if (!f || f.after === binder) return;
    const el = nav.current?.querySelector<HTMLElement>(f.selector);
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });
  const focusLater = (selector: string, waitForBinder: boolean) => {
    pendingFocus.current = { selector, after: waitForBinder ? binder : null };
  };

  // `?row=<id>`: the row is brought into view and focused, once for each time it is asked for.
  const rowFocused = useRef<string | null>(null);
  useEffect(() => {
    if (!focusRow) {
      rowFocused.current = null;
      return;
    }
    if (rowFocused.current === focusRow) return;
    const el = nav.current?.querySelector<HTMLElement>(`[data-row="${focusRow}"]`);
    if (!el) return;
    rowFocused.current = focusRow;
    el.scrollIntoView?.({ block: 'nearest' });
    el.focus();
  });

  // Close an open row menu on a click outside it.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest(`[data-menu-root="${menu}"]`)) setMenu(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menu]);

  const titles = new Map(index.map((e) => [e.id, e.title]));
  const rows = new Map(index.map((e) => [e.id, e]));
  const notes = notePageIds(index);
  const actions = useProject.getState;
  const NONE: readonly string[] = [];
  const marksOf = (node: BinderNode): Marks =>
    node.type === 'folder'
      ? { labels: node.labels ?? NONE, done: node.done === true, notes: node.labelNotes }
      : // A note page is not part of the book: a complete mark left on it is not shown (the file keeps it).
        { labels: rows.get(node.id)?.labels ?? NONE, done: !notes.has(node.id) && rows.get(node.id)?.done === true };
  const usage = (labelId: string) => labelUsage(binder, index, labelId);
  // Sharing is for novels (step 11, F6): the chapters the Word export offers, nothing in a screenplay.
  const shareable = new Set(manifest?.kind === 'novel' ? chapterChoices({ manifest, index }).map((c) => c.id) : []);

  const trashNode = async (node: BinderNode) => {
    const ids = node.type === 'scene' ? [node.id] : sceneIds(node.children);
    await flushPendingSave(); // so the trashed copy holds the latest text
    // A save that failed is still pending: keep the scene, and its text, open.
    if (ids.some((id) => pendingSaveFor(projectId, id))) return;
    focusLater('[data-add-scene]', true);
    await actions().trash(node.id);
    if (openSceneId && ids.includes(openSceneId)) navigate(bookHref(projectId));
  };

  const ctx: RowContext = {
    projectId,
    openSceneId,
    selected,
    menu,
    menuMode,
    renaming,
    titleOf: (node) =>
      node.type === 'folder' ? node.title : titles.get(node.id) || (notes.has(node.id) ? UNTITLED_NOTE : 'Untitled scene'),
    select: setSelected,
    toggleMenu: (id) => {
      setMenuMode('actions');
      setMenu((m) => (m === id ? null : id));
    },
    closeMenu: (id) => {
      setMenu(null);
      nav.current?.querySelector<HTMLElement>(`[data-actions="${id}"]`)?.focus();
    },
    moveBy: (node, parentId, at, delta) => {
      setMenu(null);
      focusLater(`[data-actions="${node.id}"]`, true);
      void actions().move(node.id, parentId, at + delta);
    },
    showDestinations: () => setMenuMode('move'),
    destinationsFor: (node, parentId) => {
      const out: Destination[] = parentId === null ? [] : [{ id: null, title: 'Top level', depth: 0 }];
      const walk = (nodes: BinderNode[], depth: number) => {
        for (const n of nodes) {
          if (n.type !== 'folder' || n.id === node.id) continue; // skip the row and everything inside it
          if (n.id !== parentId) out.push({ id: n.id, title: n.title, depth });
          walk(n.children, depth + 1);
        }
      };
      walk(binder, 1);
      return out;
    },
    moveInto: (node, parentId) => {
      setMenu(null);
      const target = parentId === null ? null : findNode(binder, parentId)?.node;
      const end = target?.type === 'folder' ? target.children.length : binder.length;
      focusLater(`[data-actions="${node.id}"]`, true);
      void actions().move(node.id, parentId, end);
    },
    // A screenplay scene's title is its first scene heading (F11): it has no title of its own to rename.
    canRename: (node) => node.type === 'folder' || manifest?.kind !== 'screenplay' || notes.has(node.id),
    // Unsaved typing in the open card's title counts: the field opens with what the writer sees.
    renameTitleOf: (node) =>
      node.type === 'folder' ? node.title : (pendingSaveFor(projectId, node.id)?.meta.title ?? titles.get(node.id) ?? ''),
    startRename: (id) => {
      setMenu(null);
      setRenaming(id);
    },
    finishRename: (id, title) => {
      setRenaming(null);
      const trimmed = title?.trim();
      const current = findNode(binder, id)?.node;
      if (trimmed && current?.type === 'folder' && trimmed !== current.title) {
        focusLater(`[data-row="${id}"]`, true);
        void actions().renameFolder(id, trimmed);
      } else if (trimmed && current?.type === 'scene' && trimmed !== ctx.renameTitleOf(current)) {
        // The title lives in the scene's file, not the binder: the row is back at the next render.
        focusLater(`[data-row="${id}"]`, false);
        void actions().renameScene(id, trimmed);
      } else {
        focusLater(`[data-row="${id}"]`, false);
      }
    },
    labels,
    marksOf,
    filter,
    canMark: (node) => node.type === 'scene' || node.level === 'chapter' || (node.level as string | undefined) === 'section',
    openLabels: (node) => {
      setMenu(null);
      setLabelTarget({ id: node.id, kind: node.type, title: ctx.titleOf(node) });
    },
    setDone: (node, done) => {
      setMenu(null);
      focusLater(menu === node.id ? `[data-actions="${node.id}"]` : `[data-row="${node.id}"]`, node.type === 'folder');
      void actions().setDone(node.id, done);
    },
    offersCompleteHint: (node) => {
      if (node.type !== 'folder' || node.done || !ctx.canMark(node)) return false;
      const ids = sceneIds(node.children, notes); // note pages are not part of the book
      return ids.length > 0 && ids.every((id) => rows.get(id)?.done === true);
    },
    isNote: (node) => node.type === 'scene' && notes.has(node.id),
    addSection: (parentId) => {
      setMenu(null);
      void addSection(parentId);
    },
    // A screenplay's folders have no Add scene in their menu (owner, 8 Dec); `pages` is set only for a screenplay.
    ...(pages === undefined && {
      addSceneIn: (parentId: string) => {
        setMenu(null);
        void addSceneIn(parentId);
      },
    }),
    addNote: (parentId) => {
      setMenu(null);
      void addNote(parentId);
    },
    setPage: (node, note) => {
      setMenu(null);
      focusLater(`[data-actions="${node.id}"]`, false);
      void actions().setPageKind(node.id, note ? 'note' : 'text');
    },
    noteCount: (node) => counts.get(targetParam(rowTarget(node))) ?? 0,
    addNoteOn: (node) => {
      // The menu goes: the dialog gives focus back to the row's ⋯ button when it closes.
      nav.current?.querySelector<HTMLElement>(`[data-actions="${node.id}"]`)?.focus();
      setMenu(null);
      setNoteOn(rowTarget(node));
    },
    ...(manifest?.kind === 'novel' && {
      canShare: (node: BinderNode) => shareable.has(node.id),
      share: (node: BinderNode) => {
        // The menu goes: the dialog gives focus back to the row's ⋯ button when it closes.
        nav.current?.querySelector<HTMLElement>(`[data-actions="${node.id}"]`)?.focus();
        setMenu(null);
        setSharing(node.id);
      },
    }),
    seeNotes: (node) => {
      setMenu(null);
      navigate(notesHref(projectId, { target: targetParam(rowTarget(node)) }));
    },
    trash: (node) => {
      setMenu(null);
      const name = ctx.titleOf(node);
      if (node.type === 'folder') {
        const scenes = sceneIds(node.children, notes).length;
        const pages = sceneIds(node.children).length - scenes;
        if (scenes + pages > 0) {
          const parts = [
            ...(scenes ? [`${scenes} ${scenes === 1 ? 'scene' : 'scenes'}`] : []),
            ...(pages ? [`${pages} ${pages === 1 ? 'sketchpad' : 'sketchpads'}`] : []),
          ];
          setConfirm({ node, text: `Move “${name}” and its ${parts.join(' and ')} to trash?` });
          return;
        }
      } else {
        // Words not yet saved count too.
        const unsaved = pendingSaveFor(projectId, node.id);
        const words = unsaved ? countWords(unsaved.body) : (index.find((e) => e.id === node.id)?.words ?? 0);
        if (words > 0) {
          setConfirm({
            node,
            title: notes.has(node.id) ? 'Move this sketchpad to the trash?' : 'Move this scene to the trash?',
            text: `“${name}” has ${formatWords(words)}. You can get it back from the Trash page.`,
          });
          return;
        }
      }
      void trashNode(node);
    },
  };

  /** The nearest chapter at or above a node, for Add section; null at the top level. */
  const chapterOf = (id: string | null): string | null => {
    let at: string | null = id;
    while (at !== null) {
      const found = findNode(binder, at);
      if (!found) return null;
      if (found.node.type === 'folder' && found.node.level === 'chapter') return found.node.id;
      at = found.parentId;
    }
    return null;
  };
  const addSection = async (parentId: string) => {
    const id = await actions().addFolder(parentId, 'section');
    if (!id) return;
    focusLater(`[data-row="${id}"]`, false);
    setFocusTick((n) => n + 1); // render once more, so the pending focus is taken
  };
  const addNote = async (parentId: string | null) => {
    void actions().openScene(null);
    const id = await actions().addScene(parentId, 'note');
    if (id) navigate(bookHref(projectId, id));
    else void actions().openScene(openSceneId);
  };

  /** A new scene, last in a folder (or at the top level): the one path for Add scene, above and in a row's menu. */
  const addSceneIn = async (parent: string | null) => {
    // Close the open scene now: typing while the new one is created must not land in the old one.
    void actions().openScene(null);
    const id = await actions().addScene(parent);
    if (id) navigate(bookHref(projectId, id));
    else void actions().openScene(openSceneId);
  };
  const addScene = () => {
    const chosen = selected && findNode(binder, selected)?.node.type === 'folder' ? selected : null;
    return addSceneIn(chosen ?? (openSceneId ? (findNode(binder, openSceneId)?.parentId ?? null) : null));
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || over.id === active.id) return;
    const id = String(active.id);
    const target = over.data.current as Place;
    const dragged = findNode(binder, id)?.node;
    if (target.folder && dragged?.type === 'scene') {
      const folder = findNode(binder, String(over.id))?.node;
      const size = folder?.type === 'folder' ? folder.children.length : 0;
      void actions().move(id, String(over.id), size);
    } else {
      void actions().move(id, target.parentId, target.index);
    }
  };

  // Add section goes into the chosen chapter (or the chapter of the chosen section), else the open
  // scene's chapter. With none, it is off: a section is always inside a chapter.
  const sectionParent = chapterOf(selected && findNode(binder, selected)?.node.type === 'folder' ? selected : (openSceneId ?? null));
  const total = bookWordCount(index);

  return (
    <nav aria-label="Binder" id="binder" className="binder" ref={nav} hidden={hidden}>
      <div className="binder-actions">
        <button type="button" onClick={() => void actions().addFolder(null, 'chapter')}>
          Add chapter
        </button>
        <button
          type="button"
          disabled={sectionParent === null}
          aria-describedby={sectionParent === null ? 'binder-section-reason' : undefined}
          onClick={() => sectionParent !== null && void addSection(sectionParent)}
        >
          Add section
        </button>
        <button type="button" data-add-scene onClick={() => void addScene()}>
          Add scene
        </button>
        <button type="button" onClick={() => void addNote(null)}>
          <SketchpadIcon />
          Add sketchpad
        </button>
      </div>
      {sectionParent === null && (
        <p id="binder-section-reason" className="binder-reason">
          Choose a chapter first.
        </p>
      )}
      {labels.length > 0 && (
        <div className="binder-filter">
          <label htmlFor="binder-filter">Show:</label>
          <select id="binder-filter" value={filter ?? ''} onChange={(e) => setFilter(e.target.value || null)}>
            <option value="">All</option>
            {labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
              </option>
            ))}
          </select>
        </div>
      )}
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={onDragEnd}>
        <BinderList nodes={binder} parentId={null} ctx={ctx} />
      </DndContext>
      <BibleSection projectId={projectId} entries={bible} openBibleId={openBibleId} onAdded={onBibleAdded} onTrash={onTrashEntry} />
      {pictures}
      {bookFiles && <div className="binder-files">{bookFiles}</div>}
      {/* Wordict, directly above the book's total (step 10, preflight F1). */}
      <WordictLine projectId={projectId} />
      <p className="binder-total">{pages === undefined ? formatWords(total) : pages === null ? '' : formatPages(pages)}</p>
      {labelTarget && (
        <LabelDialogs
          target={labelTarget}
          labels={labels}
          applied={findNode(binder, labelTarget.id) ? marksOf(findNode(binder, labelTarget.id)!.node).labels : []}
          notes={(() => {
            const n = findNode(binder, labelTarget.id)?.node;
            return n?.type === 'folder' ? (n.labelNotes ?? {}) : {};
          })()}
          usage={usage}
          onClose={() => {
            const id = labelTarget.id;
            setLabelTarget(null);
            nav.current?.querySelector<HTMLElement>(`[data-actions="${id}"]`)?.focus();
          }}
        />
      )}
      {noteOn && <NoteDialogOn target={noteOn} onClose={() => setNoteOn(null)} />}
      {sharing && (
        <ShareDialog
          projectId={projectId}
          chapterId={sharing}
          onClose={() => {
            const id = sharing;
            setSharing(null);
            nav.current?.querySelector<HTMLElement>(`[data-actions="${id}"]`)?.focus();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          text={confirm.text}
          confirmLabel="Move to trash"
          onConfirm={() => {
            setConfirm(null);
            void trashNode(confirm.node);
          }}
          onCancel={() => {
            setConfirm(null);
            nav.current?.querySelector<HTMLElement>(`[data-actions="${confirm.node.id}"]`)?.focus();
          }}
        />
      )}
    </nav>
  );
}
