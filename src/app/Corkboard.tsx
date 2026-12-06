import { useEffect, useRef, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { Announcements, CollisionDetection, DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import CorkCard from './CorkCard';
import type { MoveChoice } from './CorkCard';
import { useProject } from './useProject';
import { corkGroups, dropTarget, groupHeading, positionInGroup } from '../project/corkboard';
import type { CorkGroup } from '../project/corkboard';
import { findNode, moveNode } from '../project/binder';
import type { BinderNode } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

const groupKey = (g: CorkGroup) => `group:${g.folderId ?? 'root'}`;

/** Cards win over the group behind them; the keyboard has no pointer, so it falls back to the nearest. */
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const found = hits.length ? hits : closestCenter(args);
  const cards = found.filter((h) => !String(h.id).startsWith('group:'));
  return cards.length ? cards : found;
};

function Group({ group, heading, children }: { group: CorkGroup; heading: string; children: React.ReactNode }) {
  const drop = useDroppable({ id: groupKey(group) });
  const labelId = `cork-heading-${group.folderId ?? 'root'}`;
  return (
    <section aria-labelledby={labelId} className={drop.isOver ? 'cork-group drop-target' : 'cork-group'} ref={drop.setNodeRef}>
      <h3 id={labelId}>{heading}</h3>
      {children}
    </section>
  );
}

export default function Corkboard({
  projectId,
  binder,
  index,
}: {
  projectId: string;
  binder: BinderNode[];
  index: SceneIndexEntry[];
}) {
  const groups = corkGroups(binder, index);
  const [menu, setMenu] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const root = useRef<HTMLElement>(null);
  const actions = useProject.getState;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Focus to restore once the board has redrawn; `after` waits for the binder to change.
  const pendingFocus = useRef<{ selector: string; after: BinderNode[] | null } | null>(null);
  useEffect(() => {
    const f = pendingFocus.current;
    if (!f || f.after === binder) return;
    const el = root.current?.querySelector<HTMLElement>(f.selector);
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });

  // Close an open menu on a click outside it.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest(`[data-menu-root="${menu}"]`)) setMenu(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menu]);

  const titleOf = (id: string) => groups.flatMap((g) => g.scenes).find((s) => s.id === id)?.title ?? 'Untitled scene';

  /** The one move path: the binder's own move action (which also asks for a sync). */
  const place = (id: string, target: { parentId: string | null; index: number }): boolean => {
    const here = findNode(binder, id);
    if (!here || (here.parentId === target.parentId && here.index === target.index)) return false;
    const where = positionInGroup(moveNode(binder, id, target.parentId, target.index), index, id);
    pendingFocus.current = { selector: `[data-move="${id}"]`, after: binder };
    void actions().move(id, target.parentId, target.index);
    if (where) setAnnouncement(`Moved “${titleOf(id)}” to position ${where.position} in ${where.group}.`);
    return true;
  };

  const choicesFor = (g: CorkGroup, at: number): MoveChoice[] => {
    const scene = g.scenes[at]!;
    const run = (to: CorkGroup, before: string | null) => () => {
      setMenu(null);
      if (!place(scene.id, dropTarget(binder, scene.id, to.folderId, before))) {
        root.current?.querySelector<HTMLElement>(`[data-move="${scene.id}"]`)?.focus();
      }
    };
    return [
      { label: 'Move up', disabled: at === 0, run: run(g, g.scenes[at - 1]?.id ?? null) },
      { label: 'Move down', disabled: at === g.scenes.length - 1, run: run(g, g.scenes[at + 2]?.id ?? null) },
      ...groups.filter((o) => o !== g).map((o) => ({ label: `Move to ${o.title}`, run: run(o, null) })),
    ];
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const id = String(active.id);
    const overId = String(over.id);
    const from = groups.find((g) => g.scenes.some((s) => s.id === id));
    const to = overId.startsWith('group:')
      ? groups.find((g) => groupKey(g) === overId)
      : groups.find((g) => g.scenes.some((s) => s.id === overId));
    if (!to || overId === id) return;
    let before: string | null = null;
    if (!overId.startsWith('group:')) {
      const overAt = to.scenes.findIndex((s) => s.id === overId);
      const sameBelow = from === to && to.scenes.findIndex((s) => s.id === id) < overAt;
      before = sameBelow ? (to.scenes[overAt + 1]?.id ?? null) : overId;
    }
    place(id, dropTarget(binder, id, to.folderId, before));
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up “${titleOf(String(active.id))}”.`,
    onDragOver: ({ active, over }) => {
      if (!over) return undefined;
      const overId = String(over.id);
      if (overId === String(active.id)) return undefined;
      const g = groups.find((x) => groupKey(x) === overId || x.scenes.some((s) => s.id === overId));
      return overId.startsWith('group:') ? `Over ${g?.title}.` : `Over “${titleOf(overId)}” in ${g?.title}.`;
    },
    onDragEnd: () => undefined, // place() says where the card landed
    onDragCancel: ({ active }) => `Cancelled. “${titleOf(String(active.id))}” has not moved.`,
  };

  const addScene = async () => {
    const parent = groups.length ? groups[groups.length - 1]!.folderId : null;
    const id = await actions().addScene(parent);
    if (!id) return;
    pendingFocus.current = { selector: `[data-card-link="${id}"]`, after: null };
    setAnnouncement(`Added a scene to ${groups.length ? groups[groups.length - 1]!.title : 'the book'}.`);
  };

  const empty = groups.every((g) => g.scenes.length === 0);
  return (
    <main className="view-pane corkboard" ref={root}>
      <div className="cork-head">
        <h2>Corkboard</h2>
        <button type="button" className="btn-primary" onClick={() => void addScene()}>
          Add scene
        </button>
      </div>
      <p className="cork-hint">Drag a card to move its scene in the manuscript.</p>
      <p role="status" aria-label="Corkboard changes" className="sr-only">
        {announcement}
      </p>
      {empty && <p className="cork-empty">No scenes yet. Add a scene to start your corkboard.</p>}
      <DndContext
        sensors={sensors}
        collisionDetection={collide}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'To pick up a card, press space or enter. Use the arrow keys to move it, space or enter to drop it, and escape to cancel.',
          },
        }}
      >
        {groups.map((g) => (
          <Group key={groupKey(g)} group={g} heading={groupHeading(g)}>
            <SortableContext items={g.scenes.map((s) => s.id)} strategy={rectSortingStrategy}>
              {g.scenes.length === 0 && <p className="cork-empty-group">No scenes here yet.</p>}
              <ul className="cork-grid">
                {g.scenes.map((s, at) => (
                  <CorkCard
                    key={s.id}
                    projectId={projectId}
                    scene={s}
                    menuOpen={menu === s.id}
                    choices={choicesFor(g, at)}
                    onToggleMenu={() => setMenu((m) => (m === s.id ? null : s.id))}
                    onCloseMenu={() => {
                      setMenu(null);
                      root.current?.querySelector<HTMLElement>(`[data-move="${s.id}"]`)?.focus();
                    }}
                  />
                ))}
              </ul>
            </SortableContext>
          </Group>
        ))}
      </DndContext>
    </main>
  );
}
