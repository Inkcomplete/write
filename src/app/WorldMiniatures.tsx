// The column of boards on Rule the World's Board (the owner: "miniatures of the boards, like slides
// in a PowerPoint"): every board in order, each a miniature of the whole board with its name under
// it, the open one marked. Pressing one opens it; the arrow keys go from one to the next. Each has
// its tab's ⋯ menu (useBoardActions: the same items and moves); a miniature is dragged up or down
// to reorder the boards (Move up and Move down are the keyboard's way). Hide boards at the top, Add
// a board at the bottom. Shown in place of the tabs on a window wide enough (WorldView decides).
//
// A miniature is drawn from the board's own data (miniatureOf), decorative and hidden from screen
// readers (the button's name is the board's). Each is drawn again only when what it shows changes
// (its signature), and not at all until it has been scrolled near: a book of many large boards
// costs nothing for the boards out of sight.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type DragOverEvent } from '@dnd-kit/core';
import { SortableContext, useSortable } from '@dnd-kit/sortable';
import { RenameField } from './BinderRow';
import { DRAG_DISTANCE, useBoardActions } from './WorldBoards';
import { isLive, type World, type WorldBoard } from '../world/model';
import { miniatureOf, type MiniCard } from '../world/miniature';
import type { Rect } from '../world/types';

/** The other miniatures stay where they are while one is dragged: the drop line shows where it goes. */
const still = () => null;

type MiniInput = { cards: MiniCard[]; areas: Rect[]; lines: { from: string; to: string }[]; heights: ReadonlyMap<string, number> };

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function WorldMiniatures({
  world,
  openBoardId,
  renaming,
  heights,
  onOpen,
  onAdd,
  onRename,
  onRenamed,
  onHide,
}: {
  world: World;
  openBoardId: string | null;
  renaming: string | null;
  /** Card heights the board has measured, by card id. */
  heights: ReadonlyMap<string, number>;
  onOpen(boardId: string): void;
  onAdd(): void;
  onRename(boardId: string): void;
  onRenamed(): void;
  onHide(): void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: DRAG_DISTANCE } }));
  // Which open menu goes upwards: decided once it is drawn, before it is painted.
  const [menuDir, setMenuDir] = useState<{ id: string; up: boolean } | null>(null);
  const { boards, busy, openMenu, menuFor, dialogs, rename, drop, announcements } = useBoardActions({
    world,
    onOpen,
    onRename,
    onRenamed,
    renamedFocus: (id) => `[data-board-button="${id}"]`,
    menuUp: menuDir?.up ? menuDir.id : null,
  });
  const [dragging, setDragging] = useState<{ active: string; over: string | null } | null>(null);

  // Each board's cards, areas and lines, and a signature of them: a miniature is drawn again only when it changes.
  const inputs = useMemo(() => {
    const by = new Map<string, MiniInput & { sig: string }>();
    for (const b of world.boards) by.set(b.id, { cards: [], areas: b.areas, lines: [], heights, sig: '' });
    for (const c of world.cards.values()) {
      if (!c.boardId || !isLive(world, c)) continue;
      by.get(c.boardId)?.cards.push({ id: c.id, x: c.x, y: c.y, width: c.width, state: c.state });
    }
    for (const l of world.lines) {
      const a = world.cards.get(l.from)?.boardId;
      if (a && a === world.cards.get(l.to)?.boardId) by.get(a)?.lines.push({ from: l.from, to: l.to });
    }
    for (const m of by.values()) {
      m.sig = [
        m.cards.map((c) => `${c.id},${c.x},${c.y},${c.width},${c.state},${heights.get(c.id) ?? ''}`).join(';'),
        m.areas.map((a) => `${a.x},${a.y},${a.w},${a.h}`).join(';'),
        m.lines.map((l) => `${l.from}>${l.to}`).join(';'),
      ].join('|');
    }
    return by;
  }, [world, heights]);

  const onDragOver = ({ active, over }: DragOverEvent) => setDragging({ active: String(active.id), over: over ? String(over.id) : null });
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over || active.id === over.id) return;
    const to = boards.findIndex((b) => b.id === over.id);
    if (to >= 0) drop(String(active.id), to);
  };
  const dropSide = (id: string): 'before' | 'after' | null => {
    if (!dragging?.over || dragging.over !== id || dragging.over === dragging.active) return null;
    const from = boards.findIndex((b) => b.id === dragging.active);
    const to = boards.findIndex((b) => b.id === id);
    return to < from ? 'before' : 'after';
  };

  // A board's menu opens upwards when it would run past the foot of the column and there is more room above.
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!openMenu) {
      if (menuDir) setMenuDir(null);
      return;
    }
    if (menuDir?.id === openMenu) return;
    const menu = list.current?.querySelector<HTMLElement>(`[data-menu-root="${CSS.escape(openMenu)}"] .world-menu`);
    if (!menu || !list.current) return;
    const box = list.current.getBoundingClientRect();
    const root = menu.parentElement!.getBoundingClientRect();
    const below = box.bottom - root.bottom;
    const above = root.top - box.top;
    setMenuDir({ id: openMenu, up: menu.offsetHeight > below && above > below });
  }, [openMenu, menuDir]);

  // Up and Down go from one miniature to the next (Enter and Space open it, as any button).
  const onKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-board-button]')];
    const at = all.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };

  return (
    <nav className="world-minis" aria-label="Boards">
      <button type="button" className="world-minis-hide" onClick={onHide}>
        Hide boards
      </button>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={({ active }) => setDragging({ active: String(active.id), over: null })}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
        accessibility={{ announcements }}
      >
        <SortableContext items={boards.map((b) => b.id)} strategy={still}>
          <ul ref={list} className="world-mini-list" onKeyDown={onKeyDown}>
            {boards.map((b) => {
              const input = inputs.get(b.id)!;
              return (
                <MiniItem
                  key={b.id}
                  board={b}
                  current={b.id === openBoardId}
                  still={busy}
                  drop={dropSide(b.id)}
                  picture={<Miniature sig={input.sig} input={input} />}
                  renaming={renaming === b.id ? <RenameField initial={b.name} label="Name of the board" selectAll onDone={(name) => void rename(b, name)} /> : null}
                  onOpen={() => onOpen(b.id)}
                  menu={menuFor(b)}
                />
              );
            })}
          </ul>
        </SortableContext>
      </DndContext>
      <button type="button" className="world-add-board" onClick={onAdd}>
        Add a board
      </button>
      {dialogs}
    </nav>
  );
}

function MiniItem({
  board,
  current,
  still,
  drop,
  picture,
  renaming,
  onOpen,
  menu,
}: {
  board: WorldBoard;
  current: boolean;
  /** Not draggable meanwhile (another move is being written). */
  still: boolean;
  /** Where the dragged board would go, beside this one. */
  drop: 'before' | 'after' | null;
  picture: React.ReactNode;
  /** The name field in place of the button while the board is renamed. */
  renaming: React.ReactNode | null;
  onOpen(): void;
  menu: React.ReactNode;
}) {
  const sort = useSortable({ id: board.id, disabled: renaming !== null || still });
  const style: React.CSSProperties = {};
  if (sort.transform) style.transform = `translate(0px, ${sort.transform.y}px)`;
  if (sort.transition && !reducedMotion()) style.transition = sort.transition;
  const cls = ['world-mini-item', current && 'current', sort.isDragging && 'dragging', drop && `drop-${drop}`].filter(Boolean).join(' ');
  return (
    <li ref={sort.setNodeRef} style={style} className={cls}>
      {renaming ? (
        <div className="world-mini-renaming">
          <span className="world-mini-frame">{picture}</span>
          {renaming}
        </div>
      ) : (
        // Only the pointer listeners: the button stays a plain button to the keyboard and screen readers.
        <button
          type="button"
          className="world-mini-button"
          data-board-button={board.id}
          aria-current={current ? 'true' : undefined}
          title={board.name}
          ref={sort.setActivatorNodeRef}
          onPointerDown={sort.listeners?.onPointerDown as React.PointerEventHandler<HTMLButtonElement> | undefined}
          onClick={onOpen}
        >
          <span className="world-mini-frame">{picture}</span>
          <span className="world-mini-name">{board.name}</span>
        </button>
      )}
      {menu}
    </li>
  );
}

/** The board as shapes in a 16:10 frame; drawn once it is near the column's view, again only when its signature changes. */
const Miniature = memo(
  function Miniature({ input }: { sig: string; input: MiniInput }) {
    const ref = useRef<SVGSVGElement>(null);
    const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
    useEffect(() => {
      const el = ref.current;
      if (seen || !el) return;
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      }, { root: el.closest('.world-mini-list'), rootMargin: '300px 0px' });
      io.observe(el);
      return () => io.disconnect();
    }, [seen]);
    const shapes = useMemo(() => (seen ? miniatureOf(input) : null), [seen, input]);
    return (
      <svg ref={ref} className="world-mini" viewBox={shapes?.viewBox ?? '0 0 160 100'} preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
        {shapes?.areas.map((a, i) => <rect key={`a${i}`} className="world-mini-area" x={a.x} y={a.y} width={a.w} height={a.h} rx={16} vectorEffect="non-scaling-stroke" />)}
        {shapes?.lines.map((d, i) => <path key={`l${i}`} className="world-mini-line" d={d} vectorEffect="non-scaling-stroke" />)}
        {shapes?.cards.map((c) => (
          <rect key={c.id} data-mini-card="" className={`world-mini-card ${c.state}`} x={c.x} y={c.y} width={c.w} height={c.h} rx={12} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    );
  },
  (a, b) => a.sig === b.sig,
);
