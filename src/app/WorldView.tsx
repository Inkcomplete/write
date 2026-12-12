// Rule the World · world building (Task 5): the book's fifth view. Its heading, Board or Outline
// (remembered on this device; a narrow screen opens in Outline), the board list, the status line
// with Undo, what could not be shown, and the card's side panel. Until the Board is drawn (Task 6),
// Board says so and the Outline carries every action.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import ModuleName, { MODULES } from './ModuleName';
import WorldBoards from './WorldBoards';
import WorldOutline from './WorldOutline';
import WorldCardPanel from './WorldCardPanel';
import { useWideEnough } from './PinnedPanels';
import { useProject } from './useProject';
import { useWorld } from './useWorld';
import { useRoute } from './router';
import { readWorldView, rememberWorldView } from './worldViewMemory';
import { WorldUiContext, type WorldUi } from './worldUi';
import { isLive } from '../world/model';
import { flushPendingSave } from './autosave';
import type { ProjectKind } from '../project/types';
import './world.css';

type Said = { text: string; undo?: () => Promise<void> };

export default function WorldView({ projectId }: { projectId: string; kind?: ProjectKind }) {
  const world = useWorld((s) => s.world);
  const loadedFor = useWorld((s) => s.projectId);
  const bookTitle = useProject((s) => s.manifest?.title ?? '');
  const wide = useWideEnough();
  const route = useRoute();
  const query = route.name === 'book' ? route.query.toString() : '';
  const memory = useMemo(() => readWorldView(projectId), [projectId]);
  const [mode, setMode] = useState<'board' | 'outline'>(() => (wide ? memory.mode : 'outline'));
  const [boardId, setBoardId] = useState<string | null>(memory.boardId);
  const [panel, setPanel] = useState<{ cardId: string; fresh: boolean } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const saying = useRef(0);
  const root = useRef<HTMLElement>(null);
  const headingId = useId();
  // Where focus goes once the screen has drawn what changed (a selector), and the row a panel came from.
  const pendingFocus = useRef<string[] | null>(null);
  const [, redraw] = useState(0);
  const cameFrom = useRef<string | null>(null);

  useEffect(() => {
    if (loadedFor !== projectId) void useWorld.getState().load(projectId);
  }, [loadedFor, projectId]);

  // The document title names the module with its plain words.
  useEffect(() => {
    const before = document.title;
    const { name, plain } = MODULES.world;
    document.title = `${name} · ${plain} – ${bookTitle ? `${bookTitle} – ` : ''}Inkcomplete`;
    return () => {
      document.title = before;
    };
  }, [bookTitle]);

  const open = world.boards.find((b) => b.id === boardId) ?? world.boards[0] ?? null;
  const openId = open?.id ?? null;

  const showCard = (id: string, fresh = false) => {
    const card = useWorld.getState().world.cards.get(id);
    if (!card) return;
    // Never a card in the trash: sync would close it under the writer (Task 4 review).
    const w = useWorld.getState().world;
    if (!isLive(w, card) && !w.unplaced.includes(id)) return;
    if (card.boardId && card.boardId !== openId && w.boards.some((b) => b.id === card.boardId)) openBoard(card.boardId);
    if (!panel) cameFrom.current = `[data-world-row="${id}"]`;
    setPanel({ cardId: id, fresh });
  };
  const ui: WorldUi = useMemo(
    () => ({
      say: (text, undo) => {
        // Emptied first and filled a frame later, so the same sentence twice in a row is said twice.
        const n = ++saying.current;
        setSaid(null);
        requestAnimationFrame(() => {
          if (n === saying.current) setSaid({ text, ...(undo ? { undo } : {}) });
        });
      },
      showCard: (id) => showCard(id),
      focus: (selectors) => {
        pendingFocus.current = selectors;
        redraw((n) => n + 1);
      },
    }),
    // showCard reads the world afresh each time; the panel and the open board are read when called.
    [panel, openId],
  );

  const openBoard = (id: string) => {
    setBoardId(id);
    rememberWorldView(projectId, { boardId: id });
  };
  const chooseMode = (m: 'board' | 'outline') => {
    setMode(m);
    rememberWorldView(projectId, { mode: m });
  };

  // `?board=…&card=…` (a link from Sideworld or the Trash): that board, and that card in the panel.
  const ready = loadedFor === projectId;
  useEffect(() => {
    if (!ready) return;
    const q = new URLSearchParams(query);
    const b = q.get('board');
    const c = q.get('card');
    if (b && world.boards.some((x) => x.id === b)) openBoard(b);
    if (c) showCard(c);
    // Only when the address changes (or the world first arrives).
  }, [query, ready]);

  useEffect(() => {
    const f = pendingFocus.current;
    if (!f) return;
    const el = f.map((s) => root.current?.querySelector<HTMLElement>(s)).find((e) => !!e);
    if (el) {
      pendingFocus.current = null;
      el.focus();
    }
  });

  const closePanel = () => {
    setPanel(null);
    pendingFocus.current = [...(cameFrom.current ? [cameFrom.current] : []), `#${CSS.escape(headingId)}`];
    cameFrom.current = null;
  };

  // A card in the trash (here, with its board, or from another device) is never left open: what was
  // typed is saved first, then the panel closes, before a sync pass could close it mid-word.
  const panelCard = panel ? world.cards.get(panel.cardId) : undefined;
  const panelDead = !!panel && ready && (!panelCard || (!isLive(world, panelCard) && !world.unplaced.includes(panel.cardId)));
  useEffect(() => {
    if (!panelDead) return;
    void flushPendingSave().finally(() => {
      // Focus moves only from inside the panel (or from nowhere); where the writer already is, it stays.
      const at = document.activeElement;
      if (!at || at === document.body || root.current?.querySelector('.world-panel')?.contains(at)) closePanel();
      else {
        setPanel(null);
        cameFrom.current = null;
      }
    });
  }, [panelDead]);

  const addBoard = async () => {
    const id = await useWorld.getState().act((s, p) => s.createBoard(p, ''));
    if (!id) return;
    openBoard(id);
    setRenaming(id);
  };

  const empty = world.boards.length === 0;
  // No board and nothing waiting for one: the empty state. A card that arrived before its board is listed instead.
  const nothing = empty && world.unplaced.length === 0;
  const notices = [
    world.unreadable > 0 &&
      (world.unreadable === 1
        ? '1 file in this book’s world folder could not be read and is left as it is.'
        : `${world.unreadable.toLocaleString('en-US')} files in this book’s world folder could not be read and are left as they are.`),
    world.newer > 0 &&
      (world.newer === 1
        ? '1 card was made by a newer version of Inkcomplete and is not shown. Update the app to see it.'
        : `${world.newer.toLocaleString('en-US')} cards were made by a newer version of Inkcomplete and are not shown. Update the app to see them.`),
  ].filter((n): n is string => !!n);

  return (
    <WorldUiContext.Provider value={ui}>
      <main className={panel ? 'view-pane world panel-open' : 'view-pane world'} ref={root}>
        <div className="world-head">
          <h2 id={headingId} tabIndex={-1}>
            <ModuleName module="world" />
          </h2>
          {!empty && (
            <div role="group" aria-label="View" className="world-modes">
              <button type="button" aria-pressed={mode === 'board'} onClick={() => chooseMode('board')}>
                Board
              </button>
              <button type="button" aria-pressed={mode === 'outline'} onClick={() => chooseMode('outline')}>
                Outline
              </button>
            </div>
          )}
        </div>
        {notices.map((n) => (
          <p key={n} className="world-notice">
            {n}
          </p>
        ))}
        <div className="world-said">
          <p role="status">{said?.text}</p>
          {said?.undo && (
            <button
              type="button"
              onClick={() => {
                const undo = said.undo!;
                ui.say('Undone.');
                pendingFocus.current = [`#${CSS.escape(headingId)}`];
                void undo();
              }}
            >
              Undo
            </button>
          )}
        </div>
        {nothing ? (
          <div className="world-empty">
            <p className="dry-line">No world yet. The book has been waiting anyway.</p>
            <p>Add a board, or import a document you already have.</p>
            <div className="world-empty-actions">
              <button type="button" className="btn-primary" onClick={() => void addBoard()}>
                Add a board
              </button>
              <button type="button" disabled>
                Import a document…
              </button>
            </div>
          </div>
        ) : (
          <WorldBoards
            world={world}
            openBoardId={openId}
            renaming={renaming}
            onOpen={openBoard}
            onAdd={() => void addBoard()}
            onRename={setRenaming}
            onRenamed={() => setRenaming(null)}
          />
        )}
        <div className={panel ? 'world-body with-panel' : 'world-body'}>
          {(!empty || world.unplaced.length > 0) && (
            <div className="world-main">
              {mode === 'board' && !empty ? (
                <p className="world-board-soon">The board is drawn in the next step.</p>
              ) : (
                <WorldOutline world={world} openBoardId={openId} openCardId={panel?.cardId ?? null} onOpenCard={(id, fresh) => showCard(id, fresh)} />
              )}
            </div>
          )}
          {panel && <WorldCardPanel key={projectId} projectId={projectId} cardId={panel.cardId} selectTitle={panel.fresh} onClose={closePanel} />}
        </div>
      </main>
    </WorldUiContext.Provider>
  );
}
