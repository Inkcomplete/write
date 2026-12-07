import { useEffect, useMemo, useRef, useState } from 'react';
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
import { CompleteMark, LabelPills } from './LabelPills';
import ModuleName from './ModuleName';
import type { MoveChoice } from './CorkCard';
import { useProject } from './useProject';
import { NoteDialogOn } from './NoteDialog';
import { isShownOpen, useBookNotes } from './noteCounts';
import { compareByTime, type Note } from '../notes/fold';
import { useDismissOutside } from './useMenu';
import { corkGroups, dropFromOver, dropTarget, groupHeading, groupKey, groupLabel, notePageIds, positionInGroup } from '../project/corkboard';
import type { CorkGroup } from '../project/corkboard';
import { findNode } from '../project/binder';
import type { BinderNode, Label } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';

/** Cards win over the group behind them; the keyboard has no pointer, so it falls back to the nearest. */
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  // A pointer that is over no group drops nowhere; only the keyboard, which has no pointer, takes the nearest.
  if (args.pointerCoordinates && !hits.length) return [];
  const found = hits.length ? hits : closestCenter(args);
  const cards = found.filter((h) => !String(h.id).startsWith('group:'));
  return cards.length ? cards : found;
};

function Group({
  group,
  heading,
  labels,
  children,
}: {
  group: CorkGroup;
  heading: string;
  labels: readonly Label[];
  children: React.ReactNode;
}) {
  const drop = useDroppable({ id: groupKey(group) });
  const labelId = `cork-heading-${group.folderId ?? 'root'}`;
  return (
    <section aria-labelledby={labelId} className={drop.isOver ? 'cork-group drop-target' : 'cork-group'} ref={drop.setNodeRef}>
      <h3 id={labelId}>
        <CompleteMark done={group.done} />
        {heading}
        <LabelPills ids={group.labels} labels={labels} notes={group.labelNotes} />
      </h3>
      {children}
    </section>
  );
}

export default function Corkboard({
  projectId,
  binder,
  index,
  labels = [],
  sceneRows,
  onOpenCard,
}: {
  projectId: string;
  binder: BinderNode[];
  index: SceneIndexEntry[];
  /** The book's labels, as shown. */
  labels?: readonly Label[];
  /** A screenplay's laid-out rows per scene, for pages in place of words (F36); null until laid out. Absent for a novel. */
  sceneRows?: ReadonlyMap<string, number> | null;
  /** Opens a scene's card to edit in place (the Book holds the scene's one draft). */
  onOpenCard(sceneId: string): void;
}) {
  const groups = useMemo(
    () => corkGroups(binder, index, sceneRows === undefined ? undefined : (id) => sceneRows?.get(id) ?? null),
    [binder, index, sceneRows],
  );
  const [menu, setMenu] = useState<string | null>(null);
  const [noteOn, setNoteOn] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // Each scene's open post-it notes, newest first (Task 9): whole-scene notes and notes on its words.
  const bookNotes = useBookNotes(projectId);
  const notesOf = useMemo(() => {
    const by = new Map<string, Note[]>();
    for (const n of bookNotes) {
      if (!isShownOpen(n) || n.target?.kind !== 'scene') continue;
      const list = by.get(n.target.id) ?? [];
      list.push(n);
      by.set(n.target.id, list);
    }
    for (const list of by.values()) list.sort((a, b) => compareByTime(b, a)); // newest first, as noteCounts has it
    return by;
  }, [bookNotes]);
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

  useDismissOutside(menu, () => setMenu(null));

  const titleOf = (id: string) => groups.flatMap((g) => g.scenes).find((s) => s.id === id)?.title ?? 'Untitled scene';

  /**
   * The one move path: the store's own binder move (which also asks for a sync). The place is worked
   * out at the time of the write. `focus` is where focus goes afterwards: the card's Move… button
   * after the menu, its drag handle after a drag.
   */
  const place = async (
    id: string,
    to: { groupFolderId: string | null; before: string | null },
    focus: 'move' | 'handle',
  ) => {
    const target = dropTarget(binder, id, to.groupFolderId, to.before, notePageIds(index));
    const here = findNode(binder, id);
    const name = titleOf(id);
    const selector = focus === 'move' ? `[data-move="${id}"]` : `[data-handle="${id}"]`;
    if (here && here.parentId === target.parentId && here.index === target.index) {
      setAnnouncement(`“${name}” stays where it is.`);
      root.current?.querySelector<HTMLElement>(selector)?.focus();
      return;
    }
    pendingFocus.current = { selector, after: binder };
    const result = await actions().placeScene(id, to.groupFolderId, to.before);
    if (result !== 'moved') {
      pendingFocus.current = null; // nothing moved: focus must not be pulled later
      if (result === 'unchanged') {
        setAnnouncement(`“${name}” stays where it is.`);
        root.current?.querySelector<HTMLElement>(selector)?.focus();
      }
      return;
    }
    const { manifest, index: rows } = useProject.getState();
    const where = manifest && positionInGroup(manifest.binder, rows, id);
    if (where) setAnnouncement(`Moved “${name}” to position ${where.position} in ${where.group}.`);
  };

  const choicesFor = (g: CorkGroup, at: number): MoveChoice[] => {
    const scene = g.scenes[at]!;
    const run = (groupFolderId: string | null, before: string | null) => () => {
      setMenu(null);
      void place(scene.id, { groupFolderId, before }, 'move');
    };
    const others = groups.filter((o) => o !== g);
    return [
      { key: 'up', label: 'Move up', disabled: at === 0, run: run(g.folderId, g.scenes[at - 1]?.id ?? null) },
      { key: 'down', label: 'Move down', disabled: at === g.scenes.length - 1, run: run(g.folderId, g.scenes[at + 2]?.id ?? null) },
      ...others.map((o) => ({ key: groupKey(o), label: `Move to ${groupLabel(o)}`, run: run(o.folderId, null) })),
      // Nothing sits loose, so there is no “No chapter” group yet: this makes one.
      ...(g.folderId !== null && !groups.some((o) => o.folderId === null)
        ? [{ key: 'root', label: 'Move to No chapter', run: run(null, null) }]
        : []),
    ];
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const to = dropFromOver(groups, String(active.id), String(over.id));
    if (to) void place(String(active.id), to, 'handle');
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up “${titleOf(String(active.id))}”.`,
    onDragOver: ({ active, over }) => {
      if (!over) return undefined;
      const overId = String(over.id);
      if (overId === String(active.id)) return undefined;
      const g = groups.find((x) => groupKey(x) === overId || x.scenes.some((s) => s.id === overId));
      const where = g ? groupLabel(g) : '';
      return overId.startsWith('group:') ? `Over ${where}.` : `Over “${titleOf(overId)}” in ${where}.`;
    },
    onDragEnd: () => undefined, // place() says where the card landed
    onDragCancel: ({ active }) => `Cancelled. “${titleOf(String(active.id))}” has not moved.`,
  };

  const addScene = async () => {
    const last = groups[groups.length - 1];
    const parent = last ? last.folderId : null;
    const id = await actions().addScene(parent);
    if (!id) return;
    pendingFocus.current = { selector: `[data-card-open="${id}"]`, after: null };
    setAnnouncement(parent === null ? 'Added a scene at the top level.' : `Added a scene to ${groupLabel(last!)}.`);
  };

  const empty = groups.every((g) => g.scenes.length === 0);
  return (
    <main className="view-pane corkboard" ref={root}>
      <div className="cork-head">
        <h2>
          <ModuleName module="corkboard" />
        </h2>
        <button type="button" className="btn-primary" onClick={() => void addScene()}>
          Add scene
        </button>
      </div>
      <p className="cork-hint">Drag a card to move its scene in the {sceneRows === undefined ? 'manuscript' : 'script'}.</p>
      <p role="status" aria-label="Corkboard changes" className="sr-only">
        {announcement}
      </p>
      {empty && (
        <>
          <p className="dry-line">No drama yet. Give it time.</p>
          <p className="cork-empty">No scenes yet. Add a scene to start your corkboard.</p>
        </>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={collide}
        autoScroll={{ acceleration: 3, interval: 10, threshold: { x: 0, y: 0.1 } }}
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
          <Group key={groupKey(g)} group={g} heading={groupHeading(g)} labels={labels}>
            <SortableContext items={g.scenes.map((s) => s.id)} strategy={rectSortingStrategy}>
              {g.scenes.length === 0 && <p className="cork-empty-group">No scenes here yet.</p>}
              {g.scenes.length > 0 && <ul className="cork-grid">
                {g.scenes.map((s, at) => (
                  <CorkCard
                    key={s.id}
                    projectId={projectId}
                    scene={s}
                    labels={labels}
                    menuOpen={menu === s.id}
                    choices={choicesFor(g, at)}
                    notes={notesOf.get(s.id)}
                    onAddNote={() => setNoteOn(s.id)}
                    onOpen={onOpenCard}
                    onToggleMenu={() => setMenu((m) => (m === s.id ? null : s.id))}
                    onDismissMenu={() => setMenu(null)}
                    onCloseMenu={() => {
                      setMenu(null);
                      root.current?.querySelector<HTMLElement>(`[data-move="${s.id}"]`)?.focus();
                    }}
                  />
                ))}
              </ul>}
            </SortableContext>
          </Group>
        ))}
      </DndContext>
      {noteOn && <NoteDialogOn target={{ kind: 'scene', id: noteOn }} onClose={() => setNoteOn(null)} />}
    </main>
  );
}
