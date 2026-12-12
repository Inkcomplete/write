// Rule the World's Outline (Task 5; spec "Outline"): the boards as an accordion, each area a section
// inside its board, the cards outside any area under `Not in an area`, every list in reading order
// (D8), and the cards not on a board yet at the end. A row says the card's title, state and
// connections and opens the side panel; ticked rows get a bar of actions. Nothing here drags.
import { useContext, useEffect, useId, useState } from 'react';
import { RenameField } from './BinderRow';
import { useMenu, useDismissOutside } from './useMenu';
import { useWorld } from './useWorld';
import { MoveAreaDialog, MoveBoardDialog, StateDialog } from './WorldDialogs';
import { STATE_LABELS, cardName } from './worldWords';
import { WorldUiContext, cardsCount, foldOf, moveCardsToArea, moveCardsToBoard, setCardsState, trashCards } from './worldUi';
import { newId } from '../project/ids';
import { areaOf, freeSpot } from '../world/layout';
import { cardsOn, connectionsOf, type World, type WorldArea, type WorldBoard, type WorldCard } from '../world/model';
import { readingOrder } from '../world/layout';

const UNTITLED_AREA = 'Untitled area';
/** A new area's size (Task 5's choice; the Board lets the writer resize it). */
const NEW_AREA = { w: 600, h: 400 };

type Dialog = { kind: 'board' | 'area' | 'state'; ids: string[] } | null;

export default function WorldOutline({
  world,
  openBoardId,
  openCardId,
  onOpenCard,
}: {
  world: World;
  openBoardId: string | null;
  openCardId: string | null;
  /** Opens a card in the side panel; `fresh` for a card just added (its title is selected). */
  onOpenCard(id: string, fresh?: boolean): void;
}) {
  const ui = useContext(WorldUiContext);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(openBoardId ? [openBoardId] : []));
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  useDismissOutside(menu, () => setMenu(null));

  // The board opened in the board list unfolds here.
  useEffect(() => {
    if (openBoardId) setExpanded((e) => (e.has(openBoardId) ? e : new Set([...e, openBoardId])));
  }, [openBoardId]);
  // A ticked card that is no longer listed (trashed, here or elsewhere) is no longer ticked.
  const listed = (id: string) => world.unplaced.includes(id) || cardsOnAny(world).has(id);
  const ticked = selected.filter(listed);
  useEffect(() => {
    if (ticked.length !== selected.length) setSelected(ticked);
  });

  const toggle = (id: string) => setExpanded((e) => {
    const next = new Set(e);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const tick = (id: string, on: boolean) => setSelected((s) => (on ? [...s, id] : s.filter((x) => x !== id)));

  const addCard = async (board: WorldBoard) => {
    const spot = freeSpot(world, board.id);
    const id = await useWorld.getState().act((s, p) => s.createCard(p, { boardId: board.id, title: 'Untitled card', x: spot.x, y: spot.y }));
    if (id) onOpenCard(id, true);
  };
  const addArea = async (board: WorldBoard) => {
    const spot = freeSpot(world, board.id);
    const id = newId();
    const done = await useWorld.getState().act((s, p) => s.setArea(p, board.id, id, { name: UNTITLED_AREA, rect: { ...spot, ...NEW_AREA } }));
    if (done) {
      setRenaming(id);
      ui.say(`Added the area “${UNTITLED_AREA}” to “${board.name}”.`);
    }
  };
  const deleteArea = async (board: WorldBoard, area: WorldArea) => {
    setMenu(null);
    const done = await useWorld.getState().act((s, p) => s.setArea(p, board.id, area.id, { gone: true }));
    ui.focus([foldOf(board.id)]);
    if (done) {
      ui.say(`Deleted the area “${area.name || UNTITLED_AREA}”. Its cards stay where they are.`, async () => {
        await useWorld.getState().act((s, p) => s.setArea(p, board.id, area.id, { gone: false }));
      });
    }
  };

  // What the selection bar acts on: the ticked cards, in the order they are listed.
  const order = [...world.boards.flatMap((b) => cardsOn(world, b.id).map((c) => c.id)), ...world.unplaced];
  const ids = order.filter((id) => ticked.includes(id));
  const boardsOf = new Set(ids.map((id) => world.cards.get(id)?.boardId ?? null));
  const oneBoard = boardsOf.size === 1 && [...boardsOf][0] !== null && !ids.some((id) => world.unplaced.includes(id)) ? [...boardsOf][0]! : null;
  const closeDialog = (action: string) => {
    setDialog(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-selection-action="${action}"]`)?.focus());
  };

  return (
    <section className="world-outline" aria-label="Outline">
      {ids.length > 0 && (
        <section className="world-selection" aria-label="Selected cards">
          <p>{`${cardsCount(ids.length)} selected`}</p>
          <button type="button" data-selection-action="area" disabled={!oneBoard || !world.boards.find((b) => b.id === oneBoard)?.areas.length} onClick={() => setDialog({ kind: 'area', ids })}>
            Move to area…
          </button>
          <button type="button" data-selection-action="board" onClick={() => setDialog({ kind: 'board', ids })}>
            Move to board…
          </button>
          <button type="button" data-selection-action="state" onClick={() => setDialog({ kind: 'state', ids })}>
            Change state…
          </button>
          <button type="button" className="btn-warn-quiet" onClick={() => {
              const home = world.cards.get(ids[0]!)?.boardId ?? world.boards[0]?.id ?? '';
              void trashCards(world, ids, ui).then(() => {
                setSelected([]);
                ui.focus([foldOf(home), '.world-add-board']);
              });
            }}>
            Move to trash
          </button>
        </section>
      )}
      {world.boards.map((board) => {
        const open = expanded.has(board.id);
        const cards = cardsOn(world, board.id);
        const areas = readingOrder(board.areas);
        const outside = cards.filter((c) => !areaOf(board, c));
        return (
          <BoardSection key={board.id} boardId={board.id} title={board.name} open={open} onToggle={() => toggle(board.id)}>
            <div className="world-outline-actions">
              <button type="button" onClick={() => void addCard(board)}>
                Add a card
              </button>
              <button type="button" onClick={() => void addArea(board)}>
                Add an area
              </button>
            </div>
            {cards.length === 0 && areas.length === 0 && <p className="muted">No cards on this board yet.</p>}
            {areas.map((area) => {
              const menuId = `area:${area.id}`;
              return (
                <Group
                  key={area.id}
                  heading={
                    renaming === area.id ? (
                      <RenameField
                        initial={area.name}
                        label="Name of the area"
                        selectAll
                        onDone={(name) => {
                          setRenaming(null);
                          if (name !== null && name.trim() !== area.name) void useWorld.getState().act((s, p) => s.setArea(p, board.id, area.id, { name: name.trim() || UNTITLED_AREA }));
                          requestAnimationFrame(() => {
                            if (document.activeElement && document.activeElement !== document.body) return; // moved on already
                            document.querySelector<HTMLElement>(`[data-menu-root="${menuId}"] > button`)?.focus();
                          });
                        }}
                      />
                    ) : (
                      area.name || UNTITLED_AREA
                    )
                  }
                  label={area.name || UNTITLED_AREA}
                  tools={
                    <AreaMenu
                      id={menuId}
                      name={area.name || UNTITLED_AREA}
                      open={menu === menuId}
                      onToggle={() => setMenu((m) => (m === menuId ? null : menuId))}
                      onDismiss={() => setMenu(null)}
                      onRename={() => {
                        setMenu(null);
                        setRenaming(area.id);
                      }}
                      onDelete={() => void deleteArea(board, area)}
                    />
                  }
                >
                  <Rows cards={cards.filter((c) => areaOf(board, c)?.id === area.id)} world={world} ticked={ticked} openCardId={openCardId} onTick={tick} onOpen={onOpenCard} empty="No cards in this area yet." />
                </Group>
              );
            })}
            {outside.length > 0 && (
              <Group heading="Not in an area" label="Not in an area">
                <Rows cards={outside} world={world} ticked={ticked} openCardId={openCardId} onTick={tick} onOpen={onOpenCard} />
              </Group>
            )}
          </BoardSection>
        );
      })}
      {world.unplaced.length > 0 && (
        <Unplaced>
          <Rows
            cards={world.unplaced.map((id) => world.cards.get(id)).filter((c): c is WorldCard => !!c)}
            world={world}
            ticked={ticked}
            openCardId={openCardId}
            onTick={tick}
            onOpen={onOpenCard}
          />
        </Unplaced>
      )}
      {dialog?.kind === 'board' && (
        <MoveBoardDialog
          world={world}
          cardIds={dialog.ids}
          onClose={() => closeDialog('board')}
          onMove={(to) => {
            setDialog(null);
            void moveCardsToBoard(world, dialog.ids, to, ui).then(() => {
              setSelected([]);
              ui.focus([foldOf(to)]);
            });
          }}
        />
      )}
      {dialog?.kind === 'area' && oneBoard && (
        <MoveAreaDialog
          world={world}
          cardIds={dialog.ids}
          boardId={oneBoard}
          current=""
          onClose={() => closeDialog('area')}
          onMove={(to) => {
            closeDialog('area');
            void moveCardsToArea(world, dialog.ids, oneBoard, to, ui);
          }}
        />
      )}
      {dialog?.kind === 'state' && (
        <StateDialog
          world={world}
          cardIds={dialog.ids}
          onClose={() => closeDialog('state')}
          onChange={(state) => {
            closeDialog('state');
            void setCardsState(world, dialog.ids, state, ui);
          }}
        />
      )}
    </section>
  );
}

/** The ids of every card listed under a board. */
function cardsOnAny(world: World): Set<string> {
  return new Set(world.boards.flatMap((b) => cardsOn(world, b.id).map((c) => c.id)));
}

function BoardSection({ boardId, title, open, onToggle, children }: { boardId: string; title: string; open: boolean; onToggle(): void; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="world-outline-board" aria-labelledby={id}>
      <h3>
        <button type="button" id={id} className="world-fold" data-world-fold={boardId} aria-expanded={open} onClick={onToggle}>
          <span className="world-fold-mark" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          {title}
        </button>
      </h3>
      {open && <div className="world-outline-body">{children}</div>}
    </section>
  );
}

function Unplaced({ children }: { children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="world-outline-board" aria-labelledby={id}>
      <h3 id={id} className="world-unplaced-heading">
        Not on a board yet
      </h3>
      <div className="world-outline-body">{children}</div>
    </section>
  );
}

function Group({ heading, label, tools, children }: { heading: React.ReactNode; label: string; tools?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="world-outline-group" aria-label={label}>
      <div className="world-outline-group-head">
        <h4>{heading}</h4>
        {tools}
      </div>
      {children}
    </section>
  );
}

function AreaMenu({
  id,
  name,
  open,
  onToggle,
  onDismiss,
  onRename,
  onDelete,
}: {
  id: string;
  name: string;
  open: boolean;
  onToggle(): void;
  onDismiss(): void;
  onRename(): void;
  onDelete(): void;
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
      <button type="button" className="row-actions" aria-label={`Menu for the area “${name}”`} aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={onToggle}>
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <div id={menuId} className="row-menu world-menu" {...menuProps}>
          <button type="button" onClick={onRename}>
            Rename
          </button>
          <button type="button" onClick={onDelete}>
            Delete area
          </button>
        </div>
      )}
    </div>
  );
}

function Rows({
  cards,
  world,
  ticked,
  openCardId,
  onTick,
  onOpen,
  empty,
}: {
  cards: WorldCard[];
  world: World;
  ticked: string[];
  openCardId: string | null;
  onTick(id: string, on: boolean): void;
  onOpen(id: string): void;
  empty?: string;
}) {
  if (cards.length === 0) return empty ? <p className="muted">{empty}</p> : null;
  return (
    <ul className="world-rows">
      {cards.map((c) => {
        const name = cardName(c);
        const { out, in: into } = connectionsOf(world, c.id);
        const n = out.length + into.length;
        const links = n === 0 ? '' : n === 1 ? '1 connection' : `${n.toLocaleString('en-US')} connections`;
        // The name is spelled out, so it reads the same whatever the layout: title, state, connections.
        const said = [name, STATE_LABELS[c.state], links].filter(Boolean).join(', ');
        return (
          <li key={c.id} className={c.id === openCardId ? 'world-row open' : 'world-row'}>
            <input type="checkbox" aria-label={`Select “${name}”`} checked={ticked.includes(c.id)} onChange={(e) => onTick(c.id, e.target.checked)} />
            <button type="button" data-world-row={c.id} aria-label={said} aria-current={c.id === openCardId ? 'true' : undefined} onClick={() => onOpen(c.id)}>
              <span className="world-row-title">{name}</span>
              {c.state !== 'idea' && (
                <span className={`world-mark world-mark-${c.state}`} title={STATE_LABELS[c.state]}>
                  {c.state === 'settled' ? '✓' : '?'}
                </span>
              )}
              {links && <span className="world-row-links">{links}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
