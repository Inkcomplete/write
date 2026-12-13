// Rule the World · world building (Task 5): the book's fifth view. Its heading, Board or Outline
// (remembered on this device; a narrow screen opens in Outline), the board list, the status line
// with Undo, what could not be shown, the Board (Task 6) or the Outline, the card's side panel, and
// undo and redo for what was done in this visit.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import ModuleName, { MODULES } from './ModuleName';
import WorldBoards from './WorldBoards';
import WorldMiniatures from './WorldMiniatures';
import WorldOutline from './WorldOutline';
import WorldCardPanel from './WorldCardPanel';
import WorldBoard from './WorldBoard';
import WorldImport, { addsSaid, type ImportChoice } from './WorldImport';
import { useWorldUndo, type UndoResult } from './worldUndo';
import { useWideEnough } from './PinnedPanels';
import { useProject } from './useProject';
import { useWorld } from './useWorld';
import { useRoute } from './router';
import { readMiniaturesShown, readWorldView, rememberMiniaturesShown, rememberWorldView } from './worldViewMemory';
import { WorldUiContext, type WorldUi } from './worldUi';
import { isLive } from '../world/model';
import { buildWorldRules, worldReadsText } from '../assistant/worldRules';
import { useSettings } from '../settings/settings';
import { useVault } from '../vault/vault';
import { flushPendingSave } from './autosave';
import type { ProjectKind } from '../project/types';
import './world.css';

type Said = { text: string; undo?: () => Promise<UndoResult>; next?: Said };

/** A text field or the editor: Ctrl+Z there is its own. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest('[contenteditable="true"]')) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(target.type);
}

/** Narrower than this, the boards are tabs (or a select) above the board, never the column of miniatures. */
const NO_COLUMN = '(max-width: 899.98px)';
/** The column's width with its gap, and the narrowest the board may be beside it (and beside a card's panel, at its narrowest with its gap). */
const COLUMN_W = 168 + 16;
const BOARD_MIN = 360;
const PANEL_MIN = 340 + 16;

/** Whether the window is wide enough for the column of miniatures; follows the window. False where windows cannot be asked. */
function useColumnWindow(): boolean {
  const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia(NO_COLUMN) : null);
  const [ok, setOk] = useState(() => {
    const mq = query();
    return !!mq && !mq.matches;
  });
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const onChange = () => setOk(!mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return ok;
}

/** The width of an element, followed as it changes; 0 until measured (or where it cannot be). */
function useWidth(el: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(node.clientWidth));
    ro.observe(node);
    setW(node.clientWidth);
    return () => ro.disconnect();
  }, []);
  return w;
}

/** What the status line says after an undo or a redo. */
function undoSaid(half: 'undo' | 'redo', done: UndoResult): string {
  if (done === 'failed') return half === 'undo' ? 'That could not be undone.' : 'That could not be redone.';
  if (done === 'partly') return half === 'undo' ? 'Some of that could not be undone.' : 'Some of that could not be redone.';
  if (half === 'undo') return done ? 'Undone.' : 'Nothing to undo.';
  return done ? 'Redone.' : 'Nothing to redo.';
}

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
  const [importing, setImporting] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const root = useRef<HTMLElement>(null);
  const headingId = useId();
  // Where focus goes once the screen has drawn what changed (a selector), and the row a panel came from.
  const pendingFocus = useRef<string[] | null>(null);
  const [, redraw] = useState(0);
  const cameFrom = useRef<string | null>(null);
  // The column of miniatures: wanted on this device, and with room for it beside the board.
  const columnWindow = useColumnWindow();
  const [miniatures, setMiniatures] = useState(readMiniaturesShown);
  const frame = useRef<HTMLDivElement>(null);
  const frameW = useWidth(frame);
  // Card heights the board has measured, for the miniatures.
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
  const stack = useWorldUndo();
  const [selected, setSelected] = useState<string[]>([]);
  // A card arrived at from a line's tag: the Board brings it to the middle and focuses it.
  const [goTo, setGoTo] = useState<{ id: string; n: number } | null>(null);
  // What Claude reads of the boards (Task 9): said only once a key is saved.
  const settings = useSettings();
  const { state: vault } = useVault();
  const loaded = useWorld((s) => s.loaded);
  const why = settings.perBook[projectId]?.assistantOff
    ? 'book-off'
    : settings.assistant.worldRules !== 'on'
      ? 'switch-off'
      : loaded === 'failed'
        ? 'unreadable'
        : 'on';
  const rules = useMemo(() => (why === 'on' ? buildWorldRules(world) : null), [why, world]);
  const leftOut = useMemo(() => new Set(rules?.leftOut.map((c) => c.cardId) ?? []), [rules]);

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
    // On the Board, Escape goes back to the card shown; in the Outline, to the row the panel was opened from.
    if (mode === 'board') cameFrom.current = `[data-world-card="${id}"]`;
    else if (!panel) cameFrom.current = `[data-world-row="${id}"]`;
    setPanel({ cardId: id, fresh });
  };
  const ui: WorldUi = useMemo(
    () => ({
      // Emptied first and filled a frame after that empty line is on the screen (the effect below),
      // so the same sentence twice in a row is said twice.
      say: (text, undo) => setSaid({ text: '', next: { text, ...(undo ? { undo } : {}) } }),
      showCard: (id, fresh) => showCard(id, fresh),
      focus: (selectors) => {
        pendingFocus.current = selectors;
        redraw((n) => n + 1);
      },
      undo: {
        ...stack,
        push(step) {
          stack.push(step);
          // An Undo on the status line takes back the latest step only: a newer step takes its place,
          // also from a sentence not drawn yet.
          const bare = (x: Said | undefined): Said | undefined => x && { text: x.text, ...(x.next ? { next: bare(x.next) } : {}) };
          setSaid((s) => (s && (s.undo || s.next?.undo) ? bare(s)! : s));
        },
      },
    }),
    // showCard reads the world afresh each time; the panel, the mode and the open board are read when called.
    [panel, openId, mode, stack],
  );

  /**
   * Goes to a card (a tag of a line to another board): its board, the card selected and in the
   * middle, with focus. Its panel opens beside it on a wide screen; on a narrow one the panel would
   * cover the card, so it stays closed (Enter on the card opens it).
   */
  const goToCard = (id: string) => {
    const w = useWorld.getState().world;
    const card = w.cards.get(id);
    if (!card || !isLive(w, card)) return;
    if (wide) showCard(id);
    else {
      setPanel(null);
      if (card.boardId) openBoard(card.boardId);
    }
    setSelected([id]);
    setGoTo((g) => ({ id, n: (g?.n ?? 0) + 1 }));
  };

  const openBoard = (id: string) => {
    if (id !== openId) setSelected([]);
    setBoardId(id);
    rememberWorldView(projectId, { boardId: id });
  };
  const chooseMode = (m: 'board' | 'outline') => {
    setMode(m);
    rememberWorldView(projectId, { mode: m });
  };

  // `?board=…&card=…` (a link from Sideworld or the Trash): that board, and that card in the panel,
  // once the book's world has been read (the empty world shown meanwhile has neither).
  const ready = loadedFor === projectId && loaded === 'ready';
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
    const next = said?.next;
    if (!next) return;
    // Only if nothing newer was said meanwhile (a later sentence may not have been drawn yet).
    const frame = requestAnimationFrame(() => setSaid((now) => (now === said ? next : now)));
    return () => cancelAnimationFrame(frame);
  }, [said]);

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
  const panelNow = useRef(panel);
  panelNow.current = panel;
  useEffect(() => {
    if (!panelDead || !panel) return;
    const dead = panel.cardId;
    void flushPendingSave().finally(() => {
      // Another card opened meanwhile: its panel stays.
      if (panelNow.current?.cardId !== dead) return;
      // Focus moves only from inside the panel (or from nowhere); where the writer already is, it stays.
      const at = document.activeElement;
      if (!at || at === document.body || root.current?.querySelector('.world-panel')?.contains(at)) closePanel();
      else {
        setPanel(null);
        cameFrom.current = null;
      }
    });
  }, [panelDead]);

  // Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z, anywhere in the view but a text field or the editor (whose own undo it is).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'z' || e.defaultPrevented) return;
    if (typing(e.target) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
    e.preventDefault();
    const redo = e.shiftKey;
    void (redo ? stack.redo() : stack.undo()).then((done) => ui.say(undoSaid(redo ? 'redo' : 'undo', done)));
  };

  const addBoard = async () => {
    const id = await useWorld.getState().act((s, p) => s.createBoard(p, ''));
    if (!id) return;
    openBoard(id);
    setRenaming(id);
  };

  /** Import a document: the new boards, the first of them opened. Not an undo step (the boards can be moved to the trash). */
  const importBoards = async (boards: ImportChoice[]): Promise<boolean> => {
    const ids = await useWorld.getState().act((s, p) => s.importWorld(p, boards));
    if (!ids) return false;
    setImporting(false);
    if (ids[0]) openBoard(ids[0]);
    ui.say(`Added ${addsSaid(ids.length, boards.reduce((n, b) => n + b.cards.length, 0))}.`);
    ui.focus(['[data-board-button][aria-current="true"]', '.world-board-select select', `#${CSS.escape(headingId)}`]);
    return true;
  };
  const closeImport = () => {
    setImporting(false);
    ui.focus(['.world-import-button', `#${CSS.escape(headingId)}`]);
  };

  const empty = world.boards.length === 0;
  // Room for the column: the window, and the board left at least BOARD_MIN wide beside it (and beside an open panel).
  const room = columnWindow && mode === 'board' && !empty && (frameW === 0 || frameW - COLUMN_W - (panel ? PANEL_MIN : 0) >= BOARD_MIN);
  const column = room && miniatures;
  const showMiniatures = (shown: boolean) => {
    setMiniatures(shown);
    rememberMiniaturesShown(shown);
    ui.focus([shown ? '.world-minis-hide' : '.world-minis-show']);
  };
  const keepHeights = (next: ReadonlyMap<string, number>) =>
    setHeights((was) => {
      if ([...next].every(([id, h]) => was.get(id) === h)) return was;
      return new Map([...was, ...next]);
    });
  // No board and nothing waiting for one: the empty state. A card that arrived before its board is listed instead.
  const nothing = empty && world.unplaced.length === 0;
  const notices = [
    world.unreadable > 0 &&
      (world.unreadable === 1
        ? '1 file in this book’s world folder could not be read and is left as it is.'
        : `${world.unreadable.toLocaleString('en-US')} files in this book’s world folder could not be read and are left as they are.`),
    world.newer > 0 &&
      (world.newer === 1
        ? '1 card or board was made by a newer version of Inkcomplete and is not shown. Update the app to see it.'
        : `${world.newer.toLocaleString('en-US')} cards or boards were made by a newer version of Inkcomplete and are not shown. Update the app to see them.`),
  ].filter((n): n is string => !!n);

  return (
    <WorldUiContext.Provider value={ui}>
      <main className={panel ? 'view-pane world panel-open' : 'view-pane world'} ref={root} onKeyDown={onKeyDown}>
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
        {vault !== 'none' && (loaded !== 'loading' || why !== 'on') && <p className="world-claude">{worldReadsText(rules, why)}</p>}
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
                pendingFocus.current = [`#${CSS.escape(headingId)}`];
                void undo().then((done) => ui.say(undoSaid('undo', done)));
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
              <button type="button" className="world-import-button" onClick={() => setImporting(true)}>
                Import a document…
              </button>
            </div>
          </div>
        ) : column ? null : (
          <WorldBoards
            world={world}
            openBoardId={openId}
            renaming={renaming}
            onOpen={openBoard}
            onAdd={() => void addBoard()}
            onImport={() => setImporting(true)}
            onRename={setRenaming}
            onRenamed={() => setRenaming(null)}
            {...(room && !miniatures ? { onShowColumn: () => showMiniatures(true) } : {})}
          />
        )}
        <div ref={frame} className={column ? 'world-frame with-column' : 'world-frame'}>
          {column && (
            <WorldMiniatures
              world={world}
              openBoardId={openId}
              renaming={renaming}
              heights={heights}
              onOpen={openBoard}
              onAdd={() => void addBoard()}
              onRename={setRenaming}
              onRenamed={() => setRenaming(null)}
              onHide={() => showMiniatures(false)}
            />
          )}
          <div className={panel ? 'world-body with-panel' : 'world-body'}>
            {(!empty || world.unplaced.length > 0) && (
              <div className="world-main">
                {mode === 'board' && !empty ? (
                  <WorldBoard
                    key={openId}
                    projectId={projectId}
                    boardId={openId!}
                    selected={selected}
                    onSelect={setSelected}
                    onOpen={(id, fresh) => showCard(id, fresh)}
                    onGo={goToCard}
                    goTo={goTo}
                    onArrived={() => setGoTo(null)}
                    openCardId={panel?.cardId ?? null}
                    onHeights={keepHeights}
                    toolsEnd={
                      column ? (
                        <button type="button" className="world-import-button" onClick={() => setImporting(true)}>
                          Import a document…
                        </button>
                      ) : null
                    }
                  />
                ) : (
                  <WorldOutline world={world} leftOut={leftOut} openBoardId={openId} openCardId={panel?.cardId ?? null} onOpenCard={(id, fresh) => showCard(id, fresh)} />
                )}
              </div>
            )}
            {importing && <WorldImport onImport={importBoards} onClose={closeImport} />}
            {panel && <WorldCardPanel key={projectId} projectId={projectId} cardId={panel.cardId} selectTitle={panel.fresh} onClose={closePanel} />}
          </div>
        </div>
      </main>
    </WorldUiContext.Provider>
  );
}
