import { useEffect, useRef, useState } from 'react';
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import BibleSection from './BibleSection';
import { BinderList } from './BinderRow';
import type { Destination, Marks, Place, RowContext } from './BinderRow';
import LabelDialogs, { labelUsage, type LabelTarget } from './LabelPicker';
import ConfirmDialog from './ConfirmDialog';
import { flushPendingSave, pendingSaveFor } from './autosave';
import { formatWords } from './format';
import { bookHref, navigate } from './router';
import { useProject } from './useProject';
import { findNode, sceneIds } from '../project/binder';
import { countWords } from '../project/wordCount';
import type { BibleMeta, BinderNode, Label } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

export default function Binder({
  projectId,
  binder,
  index,
  openSceneId,
  bible = [],
  openBibleId = null,
  onBibleAdded = () => {},
  labels = [],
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
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [menuMode, setMenuMode] = useState<RowContext['menuMode']>('actions');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ node: BinderNode; title?: string; text: string } | null>(null);
  const [labelTarget, setLabelTarget] = useState<LabelTarget | null>(null);
  const [chosenFilter, setFilter] = useState<string | null>(null);
  // A label deleted (here or by a sync) no longer filters.
  const filter = chosenFilter !== null && labels.some((l) => l.id === chosenFilter) ? chosenFilter : null;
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
  const actions = useProject.getState;
  const NONE: readonly string[] = [];
  const marksOf = (node: BinderNode): Marks =>
    node.type === 'folder'
      ? { labels: node.labels ?? NONE, done: node.done === true, notes: node.labelNotes }
      : { labels: rows.get(node.id)?.labels ?? NONE, done: rows.get(node.id)?.done === true };
  const usage = (labelId: string) => labelUsage(binder, index, labelId);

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
    titleOf: (node) => (node.type === 'folder' ? node.title : titles.get(node.id) || 'Untitled scene'),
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
      const ids = sceneIds(node.children);
      return ids.length > 0 && ids.every((id) => rows.get(id)?.done === true);
    },
    trash: (node) => {
      setMenu(null);
      const name = ctx.titleOf(node);
      if (node.type === 'folder') {
        const count = sceneIds(node.children).length;
        if (count > 0) {
          const scenes = `${count} ${count === 1 ? 'scene' : 'scenes'}`;
          setConfirm({ node, text: `Move “${name}” and its ${scenes} to trash?` });
          return;
        }
      } else {
        // Words not yet saved count too.
        const unsaved = pendingSaveFor(projectId, node.id);
        const words = unsaved ? countWords(unsaved.body) : (index.find((e) => e.id === node.id)?.words ?? 0);
        if (words > 0) {
          setConfirm({
            node,
            title: 'Move this scene to the trash?',
            text: `“${name}” has ${formatWords(words)}. You can get it back from an exported zip.`,
          });
          return;
        }
      }
      void trashNode(node);
    },
  };

  const addScene = async () => {
    const chosen = selected && findNode(binder, selected)?.node.type === 'folder' ? selected : null;
    const parent = chosen ?? (openSceneId ? (findNode(binder, openSceneId)?.parentId ?? null) : null);
    // Close the open scene now: typing while the new one is created must not land in the old one.
    void actions().openScene(null);
    const id = await actions().addScene(parent);
    if (id) navigate(bookHref(projectId, id));
    else void actions().openScene(openSceneId);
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

  const total = index.reduce((sum, e) => sum + e.words, 0);

  return (
    <nav aria-label="Binder" id="binder" className="binder" ref={nav}>
      <div className="binder-actions">
        <button type="button" onClick={() => void actions().addFolder(null, 'chapter')}>
          Add chapter
        </button>
        <button type="button" data-add-scene onClick={() => void addScene()}>
          Add scene
        </button>
      </div>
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
      <BibleSection projectId={projectId} entries={bible} openBibleId={openBibleId} onAdded={onBibleAdded} />
      <p className="binder-total">{formatWords(total)}</p>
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
