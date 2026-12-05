import { useEffect, useRef, useState } from 'react';
import { DndContext, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import ConfirmDialog from './ConfirmDialog';
import { flushPendingSave } from './autosave';
import { formatWords } from './format';
import { bookHref, navigate } from './router';
import { useProject } from './useProject';
import { findNode, sceneIds } from '../project/binder';
import type { BinderNode } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

const levelLabel = (node: Extract<BinderNode, { type: 'folder' }>) =>
  node.level ? node.level[0]!.toUpperCase() + node.level.slice(1) : 'Folder';

interface RowContext {
  projectId: string;
  openSceneId: string | null;
  selected: string | null;
  menu: string | null;
  renaming: string | null;
  titleOf(node: BinderNode): string;
  select(id: string | null): void;
  toggleMenu(id: string): void;
  closeMenu(id: string): void;
  moveBy(node: BinderNode, parentId: string | null, index: number, delta: number): void;
  startRename(id: string): void;
  finishRename(id: string, title: string | null): void;
  trash(node: BinderNode): void;
}

interface Place {
  parentId: string | null;
  index: number;
  folder: boolean;
}

function RenameField({ initial, label, onDone }: { initial: string; label: string; onDone(title: string | null): void }) {
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      aria-label={label}
      defaultValue={initial}
      autoFocus
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          finish(null);
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function BinderRow({ node, place, count, ctx }: { node: BinderNode; place: Place; count: number; ctx: RowContext }) {
  const title = ctx.titleOf(node);
  const drag = useDraggable({ id: node.id, disabled: ctx.renaming === node.id });
  const drop = useDroppable({ id: node.id, data: place });
  const menuOpen = ctx.menu === node.id;
  const menuId = `menu-${node.id}`;
  const rowClass = ['binder-row', drop.isOver && !drag.isDragging && 'drop-target', drag.isDragging && 'dragging']
    .filter(Boolean)
    .join(' ');
  const style = drag.transform ? { transform: `translate(${drag.transform.x}px, ${drag.transform.y}px)` } : undefined;

  return (
    <li>
      <div
        className="binder-item"
        data-menu-root={node.id}
        onKeyDown={(e) => {
          if (menuOpen && e.key === 'Escape') {
            e.stopPropagation();
            ctx.closeMenu(node.id);
          }
        }}
      >
        {/* Pointer drag only: keyboard users reorder with the row menu. */}
        <div
          ref={(el) => {
            drag.setNodeRef(el);
            drop.setNodeRef(el);
          }}
          className={rowClass}
          style={style}
          {...drag.listeners}
        >
          {node.type === 'scene' ? (
            <a
              href={bookHref(ctx.projectId, node.id)}
              data-row={node.id}
              aria-current={ctx.openSceneId === node.id ? 'page' : undefined}
              onClick={() => ctx.select(null)}
            >
              {title}
            </a>
          ) : ctx.renaming === node.id ? (
            <RenameField
              initial={node.title}
              label={`${levelLabel(node)} title`}
              onDone={(t) => ctx.finishRename(node.id, t)}
            />
          ) : (
            <button
              type="button"
              className="binder-folder"
              data-row={node.id}
              aria-pressed={ctx.selected === node.id}
              onClick={() => ctx.select(ctx.selected === node.id ? null : node.id)}
            >
              {title}
            </button>
          )}
          <button
            type="button"
            className="row-actions"
            data-actions={node.id}
            aria-label={`Actions for ${title}`}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            onClick={() => ctx.toggleMenu(node.id)}
          >
            ⋯
          </button>
        </div>
        {menuOpen && (
          <div id={menuId} className="row-menu">
            <button type="button" disabled={place.index === 0} onClick={() => ctx.moveBy(node, place.parentId, place.index, -1)}>
              Move up
            </button>
            <button
              type="button"
              disabled={place.index === count - 1}
              onClick={() => ctx.moveBy(node, place.parentId, place.index, 1)}
            >
              Move down
            </button>
            {node.type === 'folder' && (
              <button type="button" onClick={() => ctx.startRename(node.id)}>
                Rename
              </button>
            )}
            <button type="button" onClick={() => ctx.trash(node)}>
              Move to trash
            </button>
          </div>
        )}
      </div>
      {node.type === 'folder' && <BinderList nodes={node.children} parentId={node.id} ctx={ctx} />}
    </li>
  );
}

function BinderList({ nodes, parentId, ctx }: { nodes: BinderNode[]; parentId: string | null; ctx: RowContext }) {
  return (
    <ul className="binder-tree">
      {nodes.map((n, index) => (
        <BinderRow
          key={n.id}
          node={n}
          place={{ parentId, index, folder: n.type === 'folder' }}
          count={nodes.length}
          ctx={ctx}
        />
      ))}
    </ul>
  );
}

export default function Binder({
  projectId,
  binder,
  index,
  openSceneId,
}: {
  projectId: string;
  binder: BinderNode[];
  index: SceneIndexEntry[];
  openSceneId: string | null;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ node: BinderNode; title: string; count: number } | null>(null);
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
  const actions = useProject.getState;

  const trashNode = async (node: BinderNode) => {
    const ids = node.type === 'scene' ? [node.id] : sceneIds(node.children);
    focusLater('[data-add-scene]', true);
    await flushPendingSave(); // so the trashed copy holds the latest text
    await actions().trash(node.id);
    if (openSceneId && ids.includes(openSceneId)) navigate(bookHref(projectId));
  };

  const ctx: RowContext = {
    projectId,
    openSceneId,
    selected,
    menu,
    renaming,
    titleOf: (node) => (node.type === 'folder' ? node.title : titles.get(node.id) || 'Untitled scene'),
    select: setSelected,
    toggleMenu: (id) => setMenu((m) => (m === id ? null : id)),
    closeMenu: (id) => {
      setMenu(null);
      nav.current?.querySelector<HTMLElement>(`[data-actions="${id}"]`)?.focus();
    },
    moveBy: (node, parentId, at, delta) => {
      setMenu(null);
      focusLater(`[data-actions="${node.id}"]`, true);
      void actions().move(node.id, parentId, at + delta);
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
    trash: (node) => {
      setMenu(null);
      const count = node.type === 'folder' ? sceneIds(node.children).length : 0;
      if (count > 0) setConfirm({ node, title: ctx.titleOf(node), count });
      else void trashNode(node);
    },
  };

  const addScene = async () => {
    const chosen = selected && findNode(binder, selected)?.node.type === 'folder' ? selected : null;
    const parent = chosen ?? (openSceneId ? (findNode(binder, openSceneId)?.parentId ?? null) : null);
    const id = await actions().addScene(parent);
    if (id) navigate(bookHref(projectId, id));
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
    <nav aria-label="Binder" className="binder" ref={nav}>
      <div className="binder-actions">
        <button type="button" onClick={() => void actions().addFolder(null, 'chapter')}>
          Add chapter
        </button>
        <button type="button" data-add-scene onClick={() => void addScene()}>
          Add scene
        </button>
      </div>
      <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragEnd={onDragEnd}>
        <BinderList nodes={binder} parentId={null} ctx={ctx} />
      </DndContext>
      <p className="binder-total">{formatWords(total)}</p>
      {confirm && (
        <ConfirmDialog
          text={`Move “${confirm.title}” and its ${confirm.count} ${confirm.count === 1 ? 'scene' : 'scenes'} to trash?`}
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
