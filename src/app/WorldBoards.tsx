// Rule the World's board list (Task 5; spec "Boards"): a row of buttons, one per board, while there
// are at most 8 and the window is wide; else a select. Add a board; each board's menu renames it,
// moves it up or down, or moves it to the trash with its cards. Boards are also reordered by
// dragging (pointer only: Move up and Move down are the keyboard's way).
import { useContext, useId, useState } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { RenameField } from './BinderRow';
import { useDismissOutside, useMenu } from './useMenu';
import { useWideEnough } from './PinnedPanels';
import { useWorld } from './useWorld';
import { WorldUiContext, cardsCount, markAllCards, mergeBoard } from './worldUi';
import { MarkAllDialog, MergeDialog } from './WorldDialogs';
import type { CardState } from '../world/types';
import { cardsOn, type World, type WorldBoard } from '../world/model';

/** More boards than this are listed in a select. */
const MAX_BUTTONS = 8;

const focusMenu = (id: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-menu-root="${id}"] > button`)?.focus());

/** The order that puts a board at `to` in `boards` (the list without it): between its new neighbours. */
export function orderAt(boards: WorldBoard[], to: number): number {
  const before = boards[to - 1];
  const after = boards[to];
  if (before && after) return (before.order + after.order) / 2;
  if (before) return before.order + 1;
  if (after) return after.order - 1;
  return 1;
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
}) {
  const ui = useContext(WorldUiContext);
  const wide = useWideEnough();
  const [menu, setMenu] = useState<string | null>(null);
  // A board's Merge into… or Mark all cards as… dialog; focus goes back to its menu button after.
  const [dialog, setDialog] = useState<{ kind: 'merge' | 'mark'; boardId: string } | null>(null);
  useDismissOutside(menu, () => setMenu(null));
  const boards = world.boards;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const asButtons = wide && boards.length <= MAX_BUTTONS;
  const selectId = useId();

  const move = async (board: WorldBoard, to: number) => {
    const rest = boards.filter((b) => b.id !== board.id);
    const order = orderAt(rest, to);
    const done = await useWorld.getState().act((s, p) => s.changeBoard(p, board.id, { order }));
    if (done) ui.say(`Moved the board “${board.name}” to place ${to + 1} of ${boards.length}.`);
  };
  const trash = async (board: WorldBoard) => {
    const n = cardsOn(world, board.id).length;
    const done = await useWorld.getState().act((s, p) => s.trashBoard(p, board.id).then(() => true));
    if (!done) return;
    // The open board's button (another, once this one has gone), or Add a board when none is left.
    ui.focus(['[data-board-button][aria-current="true"]', `#${CSS.escape(selectId)}`, '.world-add-board', '.world-empty .btn-primary']);
    ui.say(`Moved the board “${board.name}” to the trash${n ? `, with its ${cardsCount(n)}` : ''}.`, async () => (await useWorld.getState().act((s, p) => s.restoreBoard(p, board.id))) !== null || 'failed');
  };
  const rename = async (board: WorldBoard, name: string | null) => {
    onRenamed();
    if (name !== null && name.trim() !== board.name) await useWorld.getState().act((s, p) => s.changeBoard(p, board.id, { name }));
    // Back to the board, unless the writer has already moved on while the name was being saved.
    requestAnimationFrame(() => {
      const away = document.activeElement && document.activeElement !== document.body;
      if (!away) document.querySelector<HTMLElement>(asButtons ? `[data-board-button="${board.id}"]` : `#${CSS.escape(selectId)}`)?.focus();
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
      ui.focus(['[data-board-button][aria-current="true"]', `#${CSS.escape(selectId)}`]);
    } else focusMenu(`board:${fromId}`);
  };
  const markAll = async (boardId: string, state: CardState) => {
    setDialog(null);
    await markAllCards(ui, world, boardId, state);
    focusMenu(`board:${boardId}`);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const board = boards.find((b) => b.id === active.id);
    const to = boards.findIndex((b) => b.id === over.id);
    if (board && to >= 0) void move(board, to);
  };

  const menuFor = (board: WorldBoard) => {
    const at = boards.findIndex((b) => b.id === board.id);
    const id = `board:${board.id}`;
    return (
      <BoardMenu
        id={id}
        name={board.name}
        open={menu === id}
        first={at === 0}
        last={at === boards.length - 1}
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
        canMark={cardsOn(world, board.id).length > 0}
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

  const open = boards.find((b) => b.id === openBoardId) ?? null;
  return (
    <nav className="world-boards" aria-label="Boards">
      {asButtons ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={boards.map((b) => b.id)} strategy={horizontalListSortingStrategy}>
            <ul className="world-board-list">
              {boards.map((b) => (
                <BoardItem
                  key={b.id}
                  board={b}
                  current={b.id === openBoardId}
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
      {dialog?.kind === 'merge' && <MergeDialog world={world} boardId={dialog.boardId} onMerge={(into) => void merge(dialog.boardId, into)} onClose={closeDialog} />}
      {dialog?.kind === 'mark' && <MarkAllDialog world={world} boardId={dialog.boardId} onMark={(state) => void markAll(dialog.boardId, state)} onClose={closeDialog} />}
    </nav>
  );
}

function BoardItem({
  board,
  current,
  renaming,
  onOpen,
  menu,
}: {
  board: WorldBoard;
  current: boolean;
  /** The name field in place of the button while the board is renamed. */
  renaming: React.ReactNode | null;
  onOpen(): void;
  menu: React.ReactNode;
}) {
  const sort = useSortable({ id: board.id, disabled: renaming !== null });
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

function BoardMenu({
  id,
  name,
  open,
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
        <div id={menuId} className="row-menu world-menu" {...menuProps}>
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
