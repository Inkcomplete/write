// Rule the World's board list (Task 5; spec "Boards"): a row of buttons, one per board, while there
// are at most 8 and the window is wide; else a select. Add a board; each board's menu renames it,
// moves it up or down, or moves it to the trash with its cards. Boards are also reordered by
// dragging (pointer only: Move up and Move down are the keyboard's way). The column of miniatures
// (WorldMiniatures) shows the same boards with the same menu and moves (useBoardActions) instead of
// this row while it is shown.
import { useContext, useId, useMemo, useRef, useState } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { RenameField } from './BinderRow';
import { useDismissOutside, useMenu } from './useMenu';
import { useWideEnough } from './PinnedPanels';
import { useWorld } from './useWorld';
import { WorldUiContext, cardsCount, markAllCards, mergeBoard, moveBoard } from './worldUi';
import { MarkAllDialog, MergeDialog } from './WorldDialogs';
import type { CardState } from '../world/types';
import { cardsOn, isLive, type World, type WorldBoard } from '../world/model';

/** More boards than this are listed in a select. */
const MAX_BUTTONS = 8;

/** A press that moves less than this is a press (it opens the board), not a drag: the tabs, the column and the corkboard alike. */
export const DRAG_DISTANCE = 6;

export const focusMenu = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-menu-root="${id}"] > button`)?.focus());

/** What a screen reader hears while a board is dragged (the move itself is said on the status line). */
export const boardAnnouncements = (nameOf: (id: string) => string, placeOf: (id: string) => number): Announcements => ({
  onDragStart: ({ active }) => `Picked up the board “${nameOf(String(active.id))}”.`,
  onDragOver: ({ active, over }) => {
    if (!over || over.id === active.id) return undefined;
    const side = placeOf(String(over.id)) < placeOf(String(active.id)) ? 'before' : 'after';
    return `Over the board “${nameOf(String(over.id))}”: it would go ${side} it.`;
  },
  onDragEnd: () => undefined,
  onDragCancel: ({ active }) => `Cancelled. The board “${nameOf(String(active.id))}” has not moved.`,
});

/**
 * What the tabs and the column share: each board's ⋯ menu (Rename, Move up, Move down, Merge into…,
 * Mark all cards as…, Move to trash) and its dialogs, Rename's end, and a move (by the menu or a
 * drop). `boards` is the list as shown: after a drop the board is shown at its new place while the
 * write is on its way, and as stored again once the world is read again (or the write failed).
 * `renamedFocus` is where focus goes after a rename.
 */
export function useBoardActions({
  world,
  onOpen,
  onRename,
  onRenamed,
  renamedFocus,
  menuUp = null,
}: {
  world: World;
  onOpen(boardId: string): void;
  onRename(boardId: string): void;
  onRenamed(): void;
  renamedFocus(boardId: string): string;
  /** The menu (`board:<id>`) that opens upwards, if any. */
  menuUp?: string | null;
}) {
  const ui = useContext(WorldUiContext);
  const [menu, setMenu] = useState<string | null>(null);
  // A board's Merge into… or Mark all cards as… dialog; focus goes back to its menu button after.
  const [dialog, setDialog] = useState<{ kind: 'merge' | 'mark'; boardId: string } | null>(null);
  // A move on its way (one at a time: further drops and moves are not taken meanwhile); after a drop,
  // the board at its new place, for the world it was dropped on only.
  const [pending, setPending] = useState<{ world: World; ids: string[] | null } | null>(null);
  const moving = useRef(false);
  useDismissOutside(menu, () => setMenu(null));
  const shownIds = pending?.world === world ? pending.ids : null;
  const boards = shownIds ? shownIds.map((id) => world.boards.find((b) => b.id === id)!) : world.boards;
  const busy = pending !== null;
  // The boards with a card on them (Mark all cards as… is greyed out on the others), once per world.
  const withCards = useMemo(() => new Set([...world.cards.values()].filter((c) => isLive(world, c)).map((c) => c.boardId)), [world]);

  /** Moves a board (`ids`: the list as it is to be shown meanwhile, after a drop); false when another move is still being written. */
  const move = async (board: WorldBoard, to: number, ids: string[] | null = null): Promise<boolean> => {
    if (moving.current) return false;
    moving.current = true;
    const mine = { world, ids };
    setPending(mine);
    try {
      return await moveBoard(ui, world, board.id, to);
    } finally {
      moving.current = false;
      setPending((p) => (p === mine ? null : p));
    }
  };
  /** A drop: shown at once at its new place, then written. */
  const drop = (boardId: string, to: number) => {
    const board = world.boards.find((b) => b.id === boardId);
    if (!board || moving.current) return;
    const ids = world.boards.map((b) => b.id).filter((id) => id !== boardId);
    ids.splice(to, 0, boardId);
    void move(board, to, ids);
  };
  const trash = async (board: WorldBoard) => {
    const n = cardsOn(world, board.id).length;
    const done = await useWorld.getState().act((s, p) => s.trashBoard(p, board.id).then(() => true));
    if (!done) return;
    // The open board's button (another, once this one has gone), or Add a board when none is left.
    ui.focus(['[data-board-button][aria-current="true"]', '.world-board-select select', '.world-add-board', '.world-empty .btn-primary']);
    ui.say(`Moved the board “${board.name}” to the trash${n ? `, with its ${cardsCount(n)}` : ''}.`, async () => (await useWorld.getState().act((s, p) => s.restoreBoard(p, board.id))) !== null || 'failed');
  };
  const rename = async (board: WorldBoard, name: string | null) => {
    onRenamed();
    if (name !== null && name.trim() !== board.name) await useWorld.getState().act((s, p) => s.changeBoard(p, board.id, { name }));
    // Back to the board, unless the writer has already moved on while the name was being saved.
    requestAnimationFrame(() => {
      const away = document.activeElement && document.activeElement !== document.body;
      if (!away) document.querySelector<HTMLElement>(renamedFocus(board.id))?.focus();
    });
  };
  const closeDialog = () => {
    const d = dialog;
    setDialog(null);
    if (d) focusMenu(`board:${d.boardId}`);
  };
  const merge = async (fromId: string, intoId: string) => {
    setDialog(null);
    if (await mergeBoard(ui, world, fromId, intoId)) {
      onOpen(intoId);
      ui.focus(['[data-board-button][aria-current="true"]', '.world-board-select select']);
    } else focusMenu(`board:${fromId}`);
  };
  const markAll = async (boardId: string, state: CardState) => {
    setDialog(null);
    await markAllCards(ui, world, boardId, state);
    focusMenu(`board:${boardId}`);
  };

  const menuFor = (board: WorldBoard) => {
    const at = boards.findIndex((b) => b.id === board.id);
    const id = `board:${board.id}`;
    return (
      <BoardMenu
        id={id}
        name={board.name}
        open={menu === id}
        up={menuUp === id}
        first={at === 0 || busy}
        last={at === boards.length - 1 || busy}
        onToggle={() => setMenu((m) => (m === id ? null : id))}
        onDismiss={() => setMenu(null)}
        onRename={() => {
          setMenu(null);
          onRename(board.id);
        }}
        onUp={() => {
          setMenu(null);
          void move(board, at - 1).then(() => focusMenu(id));
        }}
        onDown={() => {
          setMenu(null);
          void move(board, at + 1).then(() => focusMenu(id));
        }}
        canMerge={boards.length > 1}
        canMark={withCards.has(board.id)}
        onMerge={() => {
          setMenu(null);
          setDialog({ kind: 'merge', boardId: board.id });
        }}
        onMark={() => {
          setMenu(null);
          setDialog({ kind: 'mark', boardId: board.id });
        }}
        onTrash={() => {
          setMenu(null);
          void trash(board);
        }}
      />
    );
  };
  const dialogs = (
    <>
      {dialog?.kind === 'merge' && <MergeDialog world={world} boardId={dialog.boardId} onMerge={(into) => void merge(dialog.boardId, into)} onClose={closeDialog} />}
      {dialog?.kind === 'mark' && <MarkAllDialog world={world} boardId={dialog.boardId} onMark={(state) => void markAll(dialog.boardId, state)} onClose={closeDialog} />}
    </>
  );
  const nameOf = (id: string) => world.boards.find((b) => b.id === id)?.name ?? '';
  return { boards, busy, openMenu: menu, menuFor, dialogs, rename, drop, announcements: boardAnnouncements(nameOf, (id) => boards.findIndex((b) => b.id === id)) };
}

export default function WorldBoards({
  world,
  openBoardId,
  renaming,
  onOpen,
  onAdd,
  onImport,
  onRenamed,
  onRename,
  onShowColumn,
}: {
  world: World;
  openBoardId: string | null;
  /** The board whose name is being typed (a new one, or Rename). */
  renaming: string | null;
  onOpen(boardId: string): void;
  onAdd(): void;
  /** Opens Import a document. */
  onImport(): void;
  onRename(boardId: string): void;
  onRenamed(): void;
  /** Show boards, first in the row: the column of miniatures has room but was hidden. */
  onShowColumn?: () => void;
}) {
  const wide = useWideEnough();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: DRAG_DISTANCE } }));
  const asButtons = wide && world.boards.length <= MAX_BUTTONS;
  const selectId = useId();
  const { boards, busy, menuFor, dialogs, rename, drop, announcements } = useBoardActions({
    world,
    onOpen,
    onRename,
    onRenamed,
    renamedFocus: (id) => (asButtons ? `[data-board-button="${id}"]` : `#${CSS.escape(selectId)}`),
  });

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const to = boards.findIndex((b) => b.id === over.id);
    if (to >= 0) drop(String(active.id), to);
  };

  const open = boards.find((b) => b.id === openBoardId) ?? null;
  return (
    <nav className="world-boards" aria-label="Boards">
      {onShowColumn && (
        <button type="button" className="world-minis-show" onClick={onShowColumn}>
          Show boards
        </button>
      )}
      {asButtons ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={{ announcements }}>
          <SortableContext items={boards.map((b) => b.id)} strategy={horizontalListSortingStrategy}>
            <ul className="world-board-list">
              {boards.map((b) => (
                <BoardItem
                  key={b.id}
                  board={b}
                  current={b.id === openBoardId}
                  still={busy}
                  renaming={renaming === b.id ? <RenameField initial={b.name} label="Name of the board" selectAll onDone={(name) => void rename(b, name)} /> : null}
                  onOpen={() => onOpen(b.id)}
                  menu={menuFor(b)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        <div className="world-board-select">
          {open && renaming === open.id ? (
            <RenameField initial={open.name} label="Name of the board" selectAll onDone={(name) => void rename(open, name)} />
          ) : (
            <>
              <label htmlFor={selectId}>Board</label>
              <select id={selectId} value={openBoardId ?? ''} onChange={(e) => onOpen(e.target.value)}>
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {open && menuFor(open)}
        </div>
      )}
      <button type="button" className="world-add-board" onClick={onAdd}>
        Add a board
      </button>
      <button type="button" className="world-import-button" onClick={onImport}>
        Import a document…
      </button>
      {dialogs}
    </nav>
  );
}

function BoardItem({
  board,
  current,
  still,
  renaming,
  onOpen,
  menu,
}: {
  board: WorldBoard;
  current: boolean;
  /** Not draggable meanwhile (another move is being written). */
  still: boolean;
  /** The name field in place of the button while the board is renamed. */
  renaming: React.ReactNode | null;
  onOpen(): void;
  menu: React.ReactNode;
}) {
  const sort = useSortable({ id: board.id, disabled: renaming !== null || still });
  const style = sort.transform ? { transform: `translate(${sort.transform.x}px, ${sort.transform.y}px)` } : undefined;
  return (
    <li ref={sort.setNodeRef} style={style} className={['world-board-item', current && 'current', sort.isDragging && 'dragging'].filter(Boolean).join(' ')}>
      {renaming ?? (
        // Only the pointer listeners: the button stays a plain button to the keyboard and screen readers.
        <button
          type="button"
          className="world-board-button"
          data-board-button={board.id}
          aria-current={current ? 'true' : undefined}
          ref={sort.setActivatorNodeRef}
          onPointerDown={sort.listeners?.onPointerDown as React.PointerEventHandler<HTMLButtonElement> | undefined}
          onClick={onOpen}
        >
          {board.name}
        </button>
      )}
      {menu}
    </li>
  );
}

export function BoardMenu({
  id,
  name,
  open,
  up = false,
  first,
  last,
  onToggle,
  onDismiss,
  onRename,
  onUp,
  onDown,
  canMerge,
  canMark,
  onMerge,
  onMark,
  onTrash,
}: {
  id: string;
  name: string;
  open: boolean;
  /** Opens upwards (near the foot of the column of miniatures). */
  up?: boolean;
  first: boolean;
  last: boolean;
  onToggle(): void;
  onDismiss(): void;
  onRename(): void;
  onUp(): void;
  onDown(): void;
  canMerge: boolean;
  canMark: boolean;
  onMerge(): void;
  onMark(): void;
  onTrash(): void;
}) {
  const { rootProps, menuProps } = useMenu({
    open,
    onClose: () => {
      onDismiss();
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-menu-root="${id}"] > button`)?.focus());
    },
    onDismiss,
  });
  const menuId = useId();
  return (
    <div className="world-menu-root" data-menu-root={id} {...rootProps}>
      <button type="button" className="row-actions" aria-label={`Menu for the board “${name}”`} aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={onToggle}>
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div id={menuId} className={up ? 'row-menu world-menu up' : 'row-menu world-menu'} {...menuProps}>
          <button type="button" onClick={onRename}>
            Rename
          </button>
          <button type="button" disabled={first} onClick={onUp}>
            Move up
          </button>
          <button type="button" disabled={last} onClick={onDown}>
            Move down
          </button>
          <button type="button" disabled={!canMerge} onClick={onMerge}>
            Merge into…
          </button>
          <button type="button" disabled={!canMark} onClick={onMark}>
            Mark all cards as…
          </button>
          <button type="button" onClick={onTrash}>
            Move to trash
          </button>
        </div>
      )}
    </div>
  );
}
