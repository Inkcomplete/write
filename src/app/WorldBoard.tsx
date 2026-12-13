// Rule the World's Board (Task 6; spec "Cards", "Areas", "The keyboard on the Board", "Moving
// around"): one surface moved with `translate(x, y) scale(zoom)` inside a viewport, holding the
// board's areas, then the line layer (Task 7), then its cards. During a drag, a pan or a pinch the
// surface and the dragged elements are moved through refs inside requestAnimationFrame; the store
// is written once, on release, and what was dropped stays where it was dropped until the world read
// back says the same (no jump). Every change the writer can take back is a step on the view's undo
// stack. To the keyboard and a screen reader the board is a list of cards in reading order.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import WorldBoardCard from './WorldBoardCard';
import WorldLines, { LINE_TOLERANCE, touchedBy, type LinesHandle } from './WorldLines';
import { RenameField } from './BinderRow';
import { useDismissOutside } from './useMenu';
import { useWorld } from './useWorld';
import { AreaMenu } from './WorldOutline';
import { UNTITLED_AREA, WorldUiContext, addArea, addCard, cardsCount, checked, deleteArea, doneIfAny, linkCards, trashCards, withUndo } from './worldUi';
import { STATE_LABELS, cardName, cardsSaid } from './worldWords';
import { readWorldView, rememberWorldView } from './worldViewMemory';
import { CARD_MAX_H, CARD_W, areaOf, cardMiddle, freeSpot } from '../world/layout';
import { edgePoint } from '../world/geometry';
import { cardsOn, type WorldArea, type WorldCard } from '../world/model';
import type { Rect } from '../world/types';

export const ZOOM = { min: 0.25, max: 2, steps: [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2] } as const;

type View = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };
type Dir = 'left' | 'right' | 'up' | 'down';

const clampZoom = (z: number): number => Math.min(ZOOM.max, Math.max(ZOOM.min, z));

/** The view at `zoom` (clamped to 25%–200%) that keeps the board point under `point` (in the viewport) where it was. */
export function zoomAbout(view: View, point: Point, zoom: number): View {
  const z = clampZoom(zoom);
  const bx = (point.x - view.x) / view.zoom;
  const by = (point.y - view.y) / view.zoom;
  return { x: point.x - bx * z, y: point.y - by * z, zoom: z };
}

/** Space kept round the content when it is fitted. */
const FIT_PAD = 40;

/** The view that shows all of `content` in the viewport, at most at 100%; an empty board is 100% at the origin. */
export function fitView(content: Rect | null, viewport: { w: number; h: number }): View {
  if (!content) return { x: 0, y: 0, zoom: 1 };
  const zoom = clampZoom(Math.min(1, (viewport.w - 2 * FIT_PAD) / Math.max(1, content.w), (viewport.h - 2 * FIT_PAD) / Math.max(1, content.h)));
  return { x: (viewport.w - content.w * zoom) / 2 - content.x * zoom, y: (viewport.h - content.h * zoom) / 2 - content.y * zoom, zoom };
}

/**
 * The card an arrow key goes to: the nearest whose middle lies that way, within 45° of the
 * direction if any does (so Right never goes to a card above), scored by distance along the
 * direction plus twice the distance across it.
 */
export function nearestInDirection(from: WorldCard, cards: WorldCard[], dir: Dir): WorldCard | null {
  const a = cardMiddle(from);
  let best: { card: WorldCard; score: number; cone: boolean } | null = null;
  for (const c of cards) {
    if (c.id === from.id) continue;
    const b = cardMiddle(c);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const along = dir === 'right' ? dx : dir === 'left' ? -dx : dir === 'down' ? dy : -dy;
    const across = Math.abs(dir === 'left' || dir === 'right' ? dy : dx);
    if (along <= 0) continue;
    const cone = across <= along;
    const score = along + 2 * across;
    if (!best || (cone && !best.cone) || (cone === best.cone && score < best.score)) best = { card: c, score, cone };
  }
  return best?.card ?? null;
}

/** A view kept on the device, made safe: numbers that are not, or a zoom out of range, are mended. */
function keptView(v: View | undefined): View {
  if (!v) return { x: 0, y: 0, zoom: 1 };
  const n = (x: unknown, or: number) => (typeof x === 'number' && Number.isFinite(x) ? x : or);
  return { x: n(v.x, 0), y: n(v.y, 0), zoom: clampZoom(n(v.zoom, 1)) };
}

const transformOf = (v: View) => `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
/** Below 100%, line widths, arrowheads and labels grow by this much, so they stay readable when zoomed out. */
const unzoom = (v: View) => String(Math.max(1, 1 / v.zoom));
const unzoomLabel = (v: View) => String(Math.sqrt(Math.max(1, 1 / v.zoom)));
const percent = (zoom: number) => `${Math.round(zoom * 100)}%`;
/** A pointer that moves less than this many pixels has clicked, not dragged. */
const SLOP = 4;
/** Alt+arrow moves a card this far; the arrow keys pan the viewport this far. */
const NUDGE = 20;
const PAN_STEP = 80;
/** An area drawn smaller than this (a click) is made at the usual size instead. */
const NEW_AREA = { w: 480, h: 320 };
const MIN_AREA = { w: 120, h: 80 };
/** A card whose height is not known yet (jsdom, or not drawn) counts as this tall. */
const SOME_HEIGHT = 120;
const ARROWS: Record<string, Dir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const STEP: Record<Dir, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };

type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Move = { id: string; from: Point; to: Point };
/** Puts the lines and tags of moving cards where the cards are (WorldLines.track). */
type Follow = (at: ReadonlyMap<string, Point>) => void;
type Gesture =
  | { kind: 'card'; id: string; ids: string[]; start: Point; origin: Map<string, Point>; els: HTMLElement[]; d: Point; moved: boolean; shift: boolean; follow: Follow }
  | { kind: 'pan'; start: Point; origin: View; moved: boolean; shift: boolean; line: string | null }
  | { kind: 'link'; from: string; now: Point; target: string | null; targetEl: HTMLElement | null }
  | { kind: 'box'; start: Point; now: Point; moved: boolean }
  | { kind: 'draw'; start: Point; now: Point }
  | { kind: 'area'; area: WorldArea; start: Point; el: HTMLElement | null; cards: Map<string, Point>; els: HTMLElement[]; d: Point; moved: boolean; follow: Follow }
  | { kind: 'size'; area: WorldArea; corner: Corner; start: Point; el: HTMLElement | null; rect: Rect }
  | { kind: 'pinch'; ids: [number, number]; startDist: number; startMid: Point; origin: View };

function useReducedMotion(): boolean {
  const query = () => (typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null);
  const [reduced, setReduced] = useState(() => !!query()?.matches);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

/** Each place moved by `d`. */
const shifted = (places: ReadonlyMap<string, Point>, d: Point): Map<string, Point> => new Map([...places].map(([id, o]) => [id, { x: o.x + d.x, y: o.y + d.y }] as const));
const near = (a: Point, b: Point, d: number) => Math.hypot(a.x - b.x, a.y - b.y) < d;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const normal = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export default function WorldBoard({
  projectId,
  boardId,
  selected,
  onSelect,
  onOpen,
  onGo = () => {},
  goTo = null,
  onArrived = () => {},
  openCardId = null,
  onHeights,
  toolsEnd = null,
}: {
  projectId: string;
  boardId: string;
  selected: string[];
  onSelect(ids: string[]): void;
  /** Opens a card in the side panel; `fresh` for a card just made (its title is selected). */
  onOpen(cardId: string, fresh?: boolean): void;
  /** Goes to a card on another board (a line's tag). */
  onGo?(cardId: string): void;
  /** A card to bring to the middle and focus (arrived at from a tag); `n` tells one request from the next. */
  goTo?: { id: string; n: number } | null;
  /** Called once `goTo` is done. */
  onArrived?(): void;
  /** The card open in the side panel: kept in sight beside it. */
  openCardId?: string | null;
  /** Each card's height as drawn, whenever one changes (the board's miniature uses them). */
  onHeights?(heights: ReadonlyMap<string, number>): void;
  /** At the end of the toolbar (Import a document… while the column of boards shows). */
  toolsEnd?: React.ReactNode;
}) {
  const ui = useContext(WorldUiContext);
  const world = useWorld((s) => s.world);
  const board = world.boards.find((b) => b.id === boardId) ?? null;
  const cards = useMemo(() => cardsOn(world, boardId), [world, boardId]);
  const cardIds = cards.map((c) => c.id).join(' ');
  const reduced = useReducedMotion();
  const [view, setViewState] = useState<View>(() => keptView(readWorldView(projectId).boards[boardId]));
  const [animate, setAnimate] = useState(false);
  // Where a card or area was dropped, until the world read back after the write says the same.
  const [cardsAt, setCardsAt] = useState<ReadonlyMap<string, Point>>(new Map());
  const [areasAt, setAreasAt] = useState<ReadonlyMap<string, Rect>>(new Map());
  const [drawing, setDrawing] = useState(false);
  const [renamingArea, setRenamingArea] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  useDismissOutside(menu, () => setMenu(null));

  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const boxEl = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const frame = useRef<number | null>(null);
  const lastTap = useRef<{ at: number; p: Point; line?: string } | null>(null);
  const run = useRef<{ id: string; from: Point; to: Point; timer: number } | null>(null);
  const keep = useRef<{ last: number; timer: number | null }>({ last: 0, timer: null });
  const settleTimer = useRef<number | null>(null);

  const posOf = (c: WorldCard): Point => cardsAt.get(c.id) ?? { x: c.x, y: c.y };
  const rectOf = (a: WorldArea): Rect => areasAt.get(a.id) ?? a;
  const placed = cards.map((c) => ({ ...c, ...posOf(c) }));
  // Each card's height as drawn, from one ResizeObserver for the board (CARD_MAX_H / 2 until measured).
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(new Map());
  const rects = useMemo(
    () => new Map(cards.map((c) => [c.id, { ...posOf(c), w: CARD_W[c.width], h: heights.get(c.id) ?? CARD_MAX_H / 2 }] as const)),
    [cards, cardsAt, heights],
  );
  const lines = useRef<LinesHandle>(null);
  // The handlers read what is on the screen now.
  const now = useRef({ placed, board, selected, world });
  now.current = { placed, board, selected, world };

  // ---- The view: kept on the device at most once a second -------------------------------------
  const remember = () => {
    if (keep.current.timer !== null) return;
    const write = () => {
      keep.current = { last: Date.now(), timer: null };
      rememberWorldView(projectId, { boards: { [boardId]: viewRef.current } });
    };
    const wait = keep.current.last + 1000 - Date.now();
    if (wait <= 0) write();
    else keep.current.timer = window.setTimeout(write, wait);
  };
  useEffect(
    () => () => {
      if (keep.current.timer !== null) {
        clearTimeout(keep.current.timer);
        rememberWorldView(projectId, { boards: { [boardId]: viewRef.current } });
      }
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      // A run of Alt+arrow moves still waiting is written all the same.
      if (run.current) commitRun();
    },
    [],
  );

  const setView = (v: View, animated = false) => {
    viewRef.current = v;
    setAnimate(animated && !reduced);
    setViewState(v);
    remember();
  };
  /** Stops an eased zoom at once: a gesture follows the pointer exactly. */
  const still = () => {
    if (surface.current) surface.current.style.transition = 'none';
    setAnimate(false);
  };
  const paintView = () => {
    if (surface.current) {
      surface.current.style.transform = transformOf(viewRef.current);
      surface.current.style.setProperty('--world-k', unzoom(viewRef.current));
      surface.current.style.setProperty('--world-kl', unzoomLabel(viewRef.current));
    }
    if (readout.current) readout.current.textContent = percent(viewRef.current.zoom);
  };
  /** After a burst of wheel events, the view is said in React's state too (the readout, what is remembered). */
  const settle = () => {
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      setView(viewRef.current);
    }, 150);
  };

  const size = () => ({ w: viewport.current?.clientWidth ?? 0, h: viewport.current?.clientHeight ?? 0 });
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = viewport.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toBoard = (p: Point, v = viewRef.current): Point => ({ x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom });
  const cardEl = (id: string) => surface.current?.querySelector<HTMLElement>(`[data-world-card-item="${id}"]`) ?? null;
  const heightOf = (id: string) => cardEl(id)?.offsetHeight || SOME_HEIGHT;
  const boxOf = (c: WorldCard & Point): Rect => ({ x: c.x, y: c.y, w: CARD_W[c.width], h: heightOf(c.id) });

  /** Pans (eased) just enough that `r` (board units) is in sight. */
  const reveal = (r: Rect) => {
    const { w, h } = size();
    if (!w || !h) return;
    const v = viewRef.current;
    const m = 24;
    let { x, y } = v;
    const left = r.x * v.zoom + x;
    const top = r.y * v.zoom + y;
    const right = (r.x + r.w) * v.zoom + x;
    const bottom = (r.y + r.h) * v.zoom + y;
    if (left < m) x += m - left;
    else if (right > w - m) x -= Math.min(right - (w - m), left - m);
    if (top < m) y += m - top;
    else if (bottom > h - m) y -= Math.min(bottom - (h - m), top - m);
    if (x !== v.x || y !== v.y) setView({ ...v, x, y }, true);
  };

  const zoomStep = (dir: 1 | -1) => {
    const z = viewRef.current.zoom;
    const steps: readonly number[] = ZOOM.steps;
    const next = dir > 0 ? (steps.find((s) => s > z + 0.001) ?? ZOOM.max) : ([...steps].reverse().find((s) => s < z - 0.001) ?? ZOOM.min);
    const { w, h } = size();
    setView(zoomAbout(viewRef.current, { x: w / 2, y: h / 2 }, next), true);
  };
  /**
   * The tags of lines to other boards, in board units: Fit shows them too. From each tag's own place
   * (its translate, in board units) and the button's layout size, never its box on the screen, which
   * is wrong while the surface is still easing to a new view.
   */
  const tagBoxes = (): Rect[] =>
    [...(surface.current?.querySelectorAll<HTMLElement>('.world-tag') ?? [])].flatMap((tag) => {
      const button = tag.querySelector<HTMLElement>('.world-tag-button');
      const w = button?.offsetWidth ?? 0;
      const h = button?.offsetHeight ?? 0;
      if (!w) return [];
      const at = new DOMMatrix(tag.style.transform);
      // An outgoing tag starts at its anchor, an incoming one ends there; both are centred on it across.
      return [{ x: tag.classList.contains('in') ? at.e - w : at.e, y: at.f - h / 2, w, h }];
    });
  const fit = () => {
    const boxes: Rect[] = [...now.current.placed.map(boxOf), ...(now.current.board?.areas ?? []).map(rectOf), ...tagBoxes()];
    const content = boxes.length
      ? boxes.reduce((a, b) => {
          const x = Math.min(a.x, b.x);
          const y = Math.min(a.y, b.y);
          return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        })
      : null;
    setView(fitView(content, size()), true);
  };

  // ---- Writing moves --------------------------------------------------------------------------
  const sayMoved = (moves: Move[]) => {
    const b = now.current.board;
    if (moves.length !== 1 || !b) return ui.say(`${cardsCount(moves.length)} moved.`);
    const [m] = moves as [Move];
    const c = now.current.world.cards.get(m.id);
    if (!c) return;
    const name = `“${cardName(c)}”`;
    const was = areaOf(b, { ...c, ...m.from });
    const is = areaOf(b, { ...c, ...m.to });
    if (was?.id === is?.id) ui.say(`${name} moved.`);
    else if (is) ui.say(`${name} moved into the area “${is.name || UNTITLED_AREA}”.`);
    else ui.say(`${name} moved out of its area.`);
  };
  const holdCards = (moves: Move[]) => setCardsAt((m) => new Map([...m, ...moves.map((mv) => [mv.id, mv.to] as const)]));
  const letGoCards = (moves: Move[]) =>
    setCardsAt((m) => {
      const n = new Map(m);
      for (const mv of moves) if (n.get(mv.id) === mv.to) n.delete(mv.id);
      return n;
    });
  const commitMoves = async (moves: Move[]) => {
    holdCards(moves);
    const n = moves.length;
    const done = await withUndo(
      ui,
      async (s, p) => doneIfAny(await s.placeCardsChecked(p, moves.map((m) => ({ id: m.id, ...m.to, onBoard: boardId }))), n),
      async (s, p) => checked(await s.placeCardsChecked(p, moves.map((m) => ({ id: m.id, ...m.from, onBoard: boardId, was: m.to }))), n),
      async (s, p) => checked(await s.placeCardsChecked(p, moves.map((m) => ({ id: m.id, ...m.to, onBoard: boardId, was: m.from }))), n),
    );
    letGoCards(moves);
    if (done !== null) sayMoved(moves);
    else ui.say(moves.length === 1 ? `${cardsSaid(now.current.world, [moves[0]!.id])} could not be moved.` : `${cardsCount(moves.length)} could not be moved.`);
  };
  function commitRun() {
    const r = run.current;
    if (!r) return;
    run.current = null;
    clearTimeout(r.timer);
    void commitMoves([{ id: r.id, from: r.from, to: r.to }]);
  }
  /** Alt+arrow: the card moves at once; the store is written, and the move said, half a second after the last key. */
  const nudge = (id: string, dir: Dir) => {
    if (run.current && run.current.id !== id) commitRun();
    const c = now.current.placed.find((x) => x.id === id);
    if (!c) return;
    const r = run.current ?? { id, from: { x: c.x, y: c.y }, to: { x: c.x, y: c.y }, timer: 0 };
    clearTimeout(r.timer);
    r.to = { x: r.to.x + STEP[dir].x * NUDGE, y: r.to.y + STEP[dir].y * NUDGE };
    r.timer = window.setTimeout(commitRun, 500);
    run.current = r;
    holdCards([{ id, from: r.from, to: r.to }]);
    reveal({ x: r.to.x, y: r.to.y, w: CARD_W[c.width], h: heightOf(id) });
  };

  const focusCard = (id: string) => {
    surface.current?.querySelector<HTMLElement>(`[data-world-card="${id}"]`)?.focus({ preventScroll: true });
  };

  // ---- Making things --------------------------------------------------------------------------
  const newCardAt = async (at: Point) => {
    const id = await addCard(ui, boardId, at);
    if (!id) return;
    onSelect([id]);
    onOpen(id, true);
  };
  const newCardInView = () => {
    const { w, h } = size();
    const c = toBoard({ x: w / 2, y: h / 2 });
    void newCardAt({ x: c.x - CARD_W.m / 2, y: c.y - 60 });
  };
  const newArea = async (rect: Rect) => {
    const b = now.current.board;
    if (!b) return;
    const id = await addArea(ui, b, { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) });
    if (!id) return;
    reveal(rect);
    setRenamingArea(id);
  };
  const areaByKeyboard = () => void newArea({ ...freeSpot(now.current.world, boardId), ...NEW_AREA });

  // ---- Lines ----------------------------------------------------------------------------------
  /** The card (other than `not`) whose rectangle holds a board point: the one drawn on top. */
  const cardAt = (p: Point, not: string): string | null => {
    let found: string | null = null;
    for (const [id, r] of rects) if (id !== not && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) found = id;
    return found;
  };
  const endLink = (g: Extract<Gesture, { kind: 'link' }>) => {
    lines.current?.draft(null);
    g.targetEl?.classList.remove('link-target');
  };

  // ---- Pointer --------------------------------------------------------------------------------
  const paintGesture = (g: Gesture) => {
    if (g.kind === 'card') {
      for (const el of g.els) {
        const o = g.origin.get(el.dataset.worldCardItem!)!;
        el.style.transform = `translate(${o.x + g.d.x}px, ${o.y + g.d.y}px)`;
      }
      g.follow(shifted(g.origin, g.d));
    } else if (g.kind === 'area') {
      if (g.el) g.el.style.transform = `translate(${g.area.x + g.d.x}px, ${g.area.y + g.d.y}px)`;
      for (const el of g.els) {
        const o = g.cards.get(el.dataset.worldCardItem!)!;
        el.style.transform = `translate(${o.x + g.d.x}px, ${o.y + g.d.y}px)`;
      }
      g.follow(shifted(g.cards, g.d));
    } else if (g.kind === 'link') {
      const from = rects.get(g.from);
      lines.current?.draft(from ? edgePoint(from, g.now) : null, g.now);
      const target = cardAt(g.now, g.from);
      if (target !== g.target) {
        g.targetEl?.classList.remove('link-target');
        g.target = target;
        g.targetEl = target ? cardEl(target) : null;
        g.targetEl?.classList.add('link-target');
      }
    } else if (g.kind === 'size') {
      if (g.el) Object.assign(g.el.style, { transform: `translate(${g.rect.x}px, ${g.rect.y}px)`, width: `${g.rect.w}px`, height: `${g.rect.h}px` });
    } else if (g.kind === 'pan' || g.kind === 'pinch') {
      paintView();
    } else if (boxEl.current) {
      const v = viewRef.current;
      const r = g.kind === 'box' ? normal(g.start, g.now) : normal({ x: g.start.x * v.zoom + v.x, y: g.start.y * v.zoom + v.y }, { x: g.now.x * v.zoom + v.x, y: g.now.y * v.zoom + v.y });
      Object.assign(boxEl.current.style, { display: 'block', transform: `translate(${r.x}px, ${r.y}px)`, width: `${r.w}px`, height: `${r.h}px` });
    }
  };
  const requestPaint = () => {
    if (frame.current === null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        if (gesture.current) paintGesture(gesture.current);
      });
  };
  const hideBox = () => {
    if (boxEl.current) boxEl.current.style.display = 'none';
  };
  /** Puts dragged elements back as React drew them (a gesture given up). */
  const undoPaint = (g: Gesture) => {
    if (g.kind === 'card') {
      for (const el of g.els) el.style.transform = `translate(${g.origin.get(el.dataset.worldCardItem!)!.x}px, ${g.origin.get(el.dataset.worldCardItem!)!.y}px)`;
      g.follow(g.origin);
    }
    if (g.kind === 'area') g.follow(g.cards);
    if (g.kind === 'link') endLink(g);
    if (g.kind === 'area' || g.kind === 'size') {
      if (g.el) Object.assign(g.el.style, { transform: `translate(${g.area.x}px, ${g.area.y}px)`, width: `${g.area.w}px`, height: `${g.area.h}px` });
      if (g.kind === 'area') for (const el of g.els) el.style.transform = `translate(${g.cards.get(el.dataset.worldCardItem!)!.x}px, ${g.cards.get(el.dataset.worldCardItem!)!.y}px)`;
    }
    hideBox();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const t = e.target as HTMLElement;
    // The area's menu and its name field are its own (and a press there is not the first of a double-click).
    if (t.closest('button, input, .world-menu')) {
      lastTap.current = null;
      return;
    }
    const vp = viewport.current!;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    try {
      vp.setPointerCapture?.(e.pointerId);
    } catch {
      // A pointer the browser no longer knows: the gesture still follows its events over the viewport.
    }
    still();
    if (pointers.current.size === 2) {
      // A second finger: whatever the first began gives way to a pinch.
      if (gesture.current) undoPaint(gesture.current);
      if (gesture.current?.kind === 'card') for (const el of gesture.current.els) el.classList.remove('dragging');
      const [a, b] = [...pointers.current.entries()] as [[number, Point], [number, Point]];
      gesture.current = { kind: 'pinch', ids: [a[0], b[0]], startDist: Math.max(1, Math.hypot(a[1].x - b[1].x, a[1].y - b[1].y)), startMid: { x: (a[1].x + b[1].x) / 2, y: (a[1].y + b[1].y) / 2 }, origin: viewRef.current };
      return;
    }
    if (pointers.current.size > 2) return;
    if (drawing) {
      const b = toBoard(p);
      gesture.current = { kind: 'draw', start: b, now: b };
      return;
    }
    const handle = t.closest<HTMLElement>('[data-world-handle]');
    if (handle) {
      // Drawing a line from the card's handle.
      gesture.current = { kind: 'link', from: handle.dataset.worldHandle!, now: toBoard(p), target: null, targetEl: null };
      return;
    }
    const item = t.closest<HTMLElement>('[data-world-card-item]');
    if (item) {
      const id = item.dataset.worldCardItem!;
      const on = new Set(now.current.placed.map((c) => c.id));
      const ids = now.current.selected.includes(id) && !e.shiftKey ? now.current.selected.filter((x) => on.has(x)) : [id];
      const origin = new Map(now.current.placed.filter((c) => ids.includes(c.id)).map((c) => [c.id, { x: c.x, y: c.y }] as const));
      const els = ids.map(cardEl).filter((x): x is HTMLElement => !!x);
      for (const el of els) el.classList.add('dragging');
      const follow = lines.current?.track(ids) ?? (() => {});
      gesture.current = { kind: 'card', id, ids, start: p, origin, els, d: { x: 0, y: 0 }, moved: false, shift: e.shiftKey, follow };
      return;
    }
    const areaEl = t.closest<HTMLElement>('[data-area]');
    const area = areaEl ? now.current.board?.areas.find((a) => a.id === areaEl.dataset.area) : undefined;
    const corner = t.closest<HTMLElement>('[data-area-corner]')?.dataset.areaCorner as Corner | undefined;
    if (area && corner) {
      gesture.current = { kind: 'size', area: { ...area, ...rectOf(area) }, corner, start: p, el: areaEl, rect: rectOf(area) };
      return;
    }
    if (area && t.closest('[data-area-bar]')) {
      const b = now.current.board!;
      const inside = now.current.placed.filter((c) => areaOf(b, c)?.id === area.id);
      gesture.current = {
        kind: 'area',
        area: { ...area, ...rectOf(area) },
        start: p,
        el: areaEl,
        cards: new Map(inside.map((c) => [c.id, { x: c.x, y: c.y }] as const)),
        els: inside.map((c) => cardEl(c.id)).filter((x): x is HTMLElement => !!x),
        d: { x: 0, y: 0 },
        moved: false,
        follow: lines.current?.track([...inside.map((c) => c.id)]) ?? (() => {}),
      };
      return;
    }
    // Empty board (or an area's inside): Shift draws the selection box, else it pans (D10); on a line (or its label), a click takes the line.
    const chip = t.closest<HTMLElement>('[data-line-label]')?.dataset.lineLabel ?? null;
    const line = chip ?? lines.current?.pick(toBoard(p), LINE_TOLERANCE / viewRef.current.zoom) ?? null;
    gesture.current = e.shiftKey ? { kind: 'box', start: p, now: p, moved: false } : { kind: 'pan', start: p, origin: viewRef.current, moved: false, shift: false, line };
  };

  /** Follows the pointer: the gesture's numbers change here; the screen changes in the next frame. */
  const track = (e: { pointerId: number; clientX: number; clientY: number }) => {
    if (!pointers.current.has(e.pointerId)) return false;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return false;
    const zoom = viewRef.current.zoom;
    switch (g.kind) {
      case 'pinch': {
        const a = pointers.current.get(g.ids[0]);
        const b = pointers.current.get(g.ids[1]);
        if (!a || !b) return false;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const moved = { ...g.origin, x: g.origin.x + mid.x - g.startMid.x, y: g.origin.y + mid.y - g.startMid.y };
        viewRef.current = zoomAbout(moved, mid, (g.origin.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / g.startDist);
        break;
      }
      case 'card':
      case 'area':
        if (!g.moved && near(p, g.start, SLOP)) return false;
        g.moved = true;
        g.d = { x: (p.x - g.start.x) / zoom, y: (p.y - g.start.y) / zoom };
        break;
      case 'pan':
        if (!g.moved && near(p, g.start, SLOP)) return false;
        g.moved = true;
        viewRef.current = { ...g.origin, x: g.origin.x + p.x - g.start.x, y: g.origin.y + p.y - g.start.y };
        break;
      case 'box':
        g.now = p;
        g.moved = g.moved || !near(p, g.start, SLOP);
        break;
      case 'draw':
      case 'link':
        g.now = toBoard(p);
        break;
      case 'size': {
        const dx = (p.x - g.start.x) / zoom;
        const dy = (p.y - g.start.y) / zoom;
        const a = g.area;
        const west = g.corner === 'nw' || g.corner === 'sw';
        const north = g.corner === 'nw' || g.corner === 'ne';
        const w = Math.max(MIN_AREA.w, west ? a.w - dx : a.w + dx);
        const h = Math.max(MIN_AREA.h, north ? a.h - dy : a.h + dy);
        g.rect = { x: west ? a.x + a.w - w : a.x, y: north ? a.y + a.h - h : a.y, w, h };
        break;
      }
    }
    return true;
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (track(e)) requestPaint();
  };

  const finish = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!pointers.current.has(e.pointerId)) return;
    if (!cancelled) track(e);
    pointers.current.delete(e.pointerId);
    try {
      viewport.current?.releasePointerCapture?.(e.pointerId);
    } catch {
      // Already released.
    }
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'card') for (const el of g.els) el.classList.remove('dragging');
    if (g.kind === 'pinch') {
      // One of its two fingers lifted ends the pinch (also with a third finger still down); the
      // fingers left do nothing more until they are lifted too. A third finger lifted changes nothing.
      if (pointers.current.size < 2 || g.ids.includes(e.pointerId)) {
        gesture.current = null;
        paintView();
        setView(viewRef.current);
      }
      return;
    }
    gesture.current = null;
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    if (cancelled) {
      undoPaint(g);
      if (g.kind === 'pan') setView(viewRef.current);
      return;
    }
    release(g);
  };
  /** What a released gesture does. */
  const release = (g: Exclude<Gesture, { kind: 'pinch' }>) => {
    const b = now.current.board;
    switch (g.kind) {
      case 'card': {
        if (!g.moved) {
          if (g.shift) {
            const sel = now.current.selected;
            onSelect(sel.includes(g.id) ? sel.filter((x) => x !== g.id) : [...sel, g.id]);
          } else {
            onSelect([g.id]);
            onOpen(g.id);
          }
          return;
        }
        // Painted where it was dropped; React's own drawing agrees once the place is held.
        paintGesture(g);
        const moves = g.ids.flatMap((id) => {
          const o = g.origin.get(id);
          return o ? [{ id, from: o, to: { x: Math.round(o.x + g.d.x), y: Math.round(o.y + g.d.y) } }] : [];
        });
        if (!g.ids.every((id) => now.current.selected.includes(id))) onSelect(g.ids);
        void commitMoves(moves);
        return;
      }
      case 'pan': {
        if (g.moved) return setView(viewRef.current);
        const t = Date.now();
        const tap = lastTap.current;
        if (g.line) {
          // A click on a line selects it; two quick clicks open its label.
          if (tap && tap.line === g.line && t - tap.at < 450 && near(tap.p, g.start, 10)) {
            lastTap.current = null;
            lines.current?.edit(g.line);
          } else {
            lastTap.current = { at: t, p: g.start, line: g.line };
            if (now.current.selected.length) onSelect([]);
            lines.current?.select(g.line);
          }
          return;
        }
        lines.current?.select(null);
        // A click on empty board: the selection goes; two quick clicks make a card there.
        if (tap && !tap.line && t - tap.at < 450 && near(tap.p, g.start, 10)) {
          lastTap.current = null;
          const at = toBoard(g.start);
          void newCardAt({ x: at.x - CARD_W.m / 2, y: at.y - 30 });
        } else {
          lastTap.current = { at: t, p: g.start };
          if (now.current.selected.length) onSelect([]);
        }
        return;
      }
      case 'box': {
        hideBox();
        if (!g.moved) return;
        const v = viewRef.current;
        const r = normal(toBoard(g.start, v), toBoard(g.now, v));
        onSelect(now.current.placed.filter((c) => overlaps(boxOf(c), r)).map((c) => c.id));
        return;
      }
      case 'link': {
        endLink(g);
        const to = cardAt(g.now, g.from);
        if (!to) return;
        const from = g.from;
        // Already linked this way: nothing is written; the label field opens with its label.
        if (now.current.world.lines.some((l) => l.from === from && l.to === to)) {
          lines.current?.edit(`${from}>${to}`);
          return;
        }
        void linkCards(ui, now.current.world, from, to).then((ok) => {
          if (ok) lines.current?.edit(`${from}>${to}`);
        });
        return;
      }
      case 'draw': {
        hideBox();
        setDrawing(false);
        const r = normal(g.start, g.now);
        void newArea(r.w < 40 || r.h < 40 ? { x: g.start.x, y: g.start.y, ...NEW_AREA } : r);
        return;
      }
      case 'area': {
        if (!g.moved || !b) return;
        paintGesture(g);
        const rect = { x: Math.round(g.area.x + g.d.x), y: Math.round(g.area.y + g.d.y), w: g.area.w, h: g.area.h };
        const before = { x: g.area.x, y: g.area.y, w: g.area.w, h: g.area.h };
        const moves = [...g.cards].map(([id, o]) => ({ id, from: o, to: { x: Math.round(o.x + g.d.x), y: Math.round(o.y + g.d.y) } }));
        void moveArea(g.area, before, rect, moves, `The area “${g.area.name || UNTITLED_AREA}” moved.`, `The area “${g.area.name || UNTITLED_AREA}” could not be moved.`);
        return;
      }
      case 'size': {
        if (!b) return;
        const rect = { x: Math.round(g.rect.x), y: Math.round(g.rect.y), w: Math.round(g.rect.w), h: Math.round(g.rect.h) };
        const before = { x: g.area.x, y: g.area.y, w: g.area.w, h: g.area.h };
        if (rect.x === before.x && rect.y === before.y && rect.w === before.w && rect.h === before.h) return;
        void moveArea(g.area, before, rect, [], `The area “${g.area.name || UNTITLED_AREA}” was resized.`, `The area “${g.area.name || UNTITLED_AREA}” could not be resized.`);
        return;
      }
    }
  };
  /** An area half and its cards' half as one: true when both were applied, false when neither was, otherwise 'partly'. */
  const both = (area: boolean, cards: boolean | 'partly' | null): boolean | 'partly' =>
    cards === null ? area : area && cards === true ? true : !area && cards === false ? false : 'partly';
  /** An area's new place or size, and the cards that move with it: one write, one undo step. */
  const moveArea = async (area: WorldArea, before: Rect, rect: Rect, moves: Move[], said: string, failed: string) => {
    setAreasAt((m) => new Map(m).set(area.id, rect));
    holdCards(moves);
    const done = await withUndo(
      ui,
      async (s, p) => {
        const ok = await s.setArea(p, boardId, area.id, { rect });
        if (moves.length) await s.placeCards(p, moves.map((m) => ({ id: m.id, ...m.to, onBoard: boardId })));
        return ok;
      },
      // Each half changes the area only while it is where the other half left it, and each card
      // likewise (never over a newer change from another device): all of it, none, or 'partly'.
      async (s, p) => both(await s.setArea(p, boardId, area.id, { rect: before, was: rect }), moves.length ? checked(await s.placeCardsChecked(p, moves.map((m) => ({ id: m.id, ...m.from, onBoard: boardId, was: m.to }))), moves.length) : null),
      async (s, p) => both(await s.setArea(p, boardId, area.id, { rect, was: before }), moves.length ? checked(await s.placeCardsChecked(p, moves.map((m) => ({ id: m.id, ...m.to, onBoard: boardId, was: m.from }))), moves.length) : null),
    );
    setAreasAt((m) => {
      const n = new Map(m);
      if (n.get(area.id) === rect) n.delete(area.id);
      return n;
    });
    letGoCards(moves);
    ui.say(done ? said : failed);
  };

  // Wheel: pans; with Ctrl or Cmd (and a trackpad's pinch, which arrives so) it zooms about the pointer.
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e: WheelEvent) => {
    e.preventDefault();
    still();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const v = viewRef.current;
    viewRef.current =
      e.ctrlKey || e.metaKey ? zoomAbout(v, local(e), v.zoom * Math.exp(-e.deltaY * k * 0.002)) : { ...v, x: v.x - e.deltaX * k, y: v.y - e.deltaY * k };
    if (frame.current === null) frame.current = requestAnimationFrame(() => {
      frame.current = null;
      paintView();
    });
    settle();
  };
  useEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => wheel.current(e);
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  // ---- Keyboard -------------------------------------------------------------------------------
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    // Ctrl/Cmd+Z (handled by the view) takes back a run of Alt+arrow moves still waiting: it is written first.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && run.current) commitRun();
    if (e.ctrlKey || e.metaKey || t.closest('input, [data-menu-root]')) return;
    const id = t.dataset.worldCard;
    const dir = ARROWS[e.key];
    if (id) {
      if (dir && e.altKey) {
        e.preventDefault();
        nudge(id, dir);
      } else if (dir) {
        e.preventDefault();
        const from = now.current.placed.find((c) => c.id === id);
        const next = from && nearestInDirection(from, now.current.placed, dir);
        if (next) focusCard(next.id);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect([id]);
        onOpen(id);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (run.current?.id === id) commitRun();
        void trashCards(now.current.world, [id], ui);
        viewport.current?.focus({ preventScroll: true });
      } else if (e.key === 'Escape' && now.current.selected.length) {
        onSelect([]);
      }
      return;
    }
    if (t !== viewport.current || e.altKey) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && lines.current?.selectedLine()) {
      e.preventDefault();
      lines.current.removeSelected();
      return;
    }
    if (e.key === 'Escape' && lines.current?.selectedLine()) {
      lines.current.select(null);
      return;
    }
    if (dir) {
      e.preventDefault();
      const v = viewRef.current;
      setView({ ...v, x: v.x - STEP[dir].x * PAN_STEP, y: v.y - STEP[dir].y * PAN_STEP }, true);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomStep(1);
    } else if (e.key === '-' || e.key === '−' || e.key === '_') {
      e.preventDefault();
      zoomStep(-1);
    } else if (e.key === '0') {
      e.preventDefault();
      fit();
    } else if (e.key === 'Escape') {
      if (drawing) setDrawing(false);
      else if (now.current.selected.length) onSelect([]);
    }
  };
  // A card reached by Tab is brought into sight; the viewport itself never scrolls (it is moved by its transform).
  const onFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const vp = viewport.current!;
    vp.scrollLeft = 0;
    vp.scrollTop = 0;
    // Not under a pointer: a card pressed to be dragged must stay where the pointer has it.
    if (pointers.current.size) return;
    const id = (e.target as HTMLElement).dataset.worldCard;
    const c = id ? now.current.placed.find((x) => x.id === id) : undefined;
    if (c) reveal(boxOf(c));
  };

  // One ResizeObserver for the board: each card's height, for its lines.
  useEffect(() => {
    const root = surface.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      setHeights((was) => {
        let next: Map<string, number> | null = null;
        for (const e of entries) {
          const el = e.target as HTMLElement;
          const id = el.dataset.worldCardItem;
          const h = el.offsetHeight;
          if (!id || !h || Math.abs((was.get(id) ?? 0) - h) < 0.5) continue;
          next ??= new Map(was);
          next.set(id, h);
        }
        return next ?? was;
      });
    });
    for (const el of root.querySelectorAll('[data-world-card-item]')) ro.observe(el);
    return () => ro.disconnect();
    // Made again only when the cards on the board change, not on every change to the world.
  }, [cardIds]);

  useEffect(() => {
    if (heights.size) onHeights?.(heights);
  }, [heights]);

  // Arrived from a tag: the card in the middle of what is in sight, and focused.
  useEffect(() => {
    if (!goTo) return;
    const c = now.current.placed.find((x) => x.id === goTo.id);
    if (!c) return;
    const { w, h } = size();
    const r = { ...boxOf(c), h: rects.get(c.id)?.h ?? heightOf(c.id) };
    const v = viewRef.current;
    setView({ ...v, x: w / 2 - (r.x + r.w / 2) * v.zoom, y: h / 2 - (r.y + r.h / 2) * v.zoom });
    focusCard(goTo.id);
    onArrived();
  }, [goTo?.n]);

  // A card opened in the side panel stays in sight beside it (the panel narrows the board).
  useEffect(() => {
    if (!openCardId) return;
    const f = requestAnimationFrame(() => {
      const c = now.current.placed.find((x) => x.id === openCardId);
      if (c && !pointers.current.size) reveal(boxOf(c));
    });
    return () => cancelAnimationFrame(f);
  }, [openCardId]);

  // ---- Drawing --------------------------------------------------------------------------------
  const name = board?.name ?? '';
  const links = useMemo(() => {
    const n = new Map<string, number>();
    for (const l of world.lines) {
      n.set(l.from, (n.get(l.from) ?? 0) + 1);
      n.set(l.to, (n.get(l.to) ?? 0) + 1);
    }
    return n;
  }, [world]);
  const spoken = (c: WorldCard) => {
    const area = board ? areaOf(board, c) : null;
    const n = links.get(c.id) ?? 0;
    return [
      cardName(c),
      STATE_LABELS[c.state],
      area ? `In the area ${area.name || UNTITLED_AREA}` : 'Not in an area',
      n === 0 ? 'No connections' : n === 1 ? '1 connection' : `${n.toLocaleString('en-US')} connections`,
    ].join('. ') + '.';
  };
  // Larger areas first, so a smaller one inside a larger is drawn above it (and wins its cards, D6).
  const areas = [...(board?.areas ?? [])].map((a) => ({ ...a, ...rectOf(a) })).sort((a, b) => b.w * b.h - a.w * a.h || (a.id < b.id ? -1 : 1));
  const many = selected.filter((id) => placed.some((c) => c.id === id)).length;
  // With exactly one card selected, what its lines do not reach is dimmed (WorldLines dims lines and tags).
  const touched = selected.length === 1 && rects.has(selected[0]!) ? touchedBy(world, selected[0]!) : null;

  return (
    <div className="world-board">
      <div
        className="world-board-tools"
        onKeyDown={(e) => {
          // The hint says Escape stops: from the toolbar (where focus is after Area) too.
          if (e.key === 'Escape' && drawing) {
            e.stopPropagation();
            setDrawing(false);
          }
        }}
      >
        <button type="button" onClick={newCardInView}>
          Card
        </button>
        <button
          type="button"
          aria-pressed={drawing}
          onClick={(e) => {
            // From the keyboard (no pointer: detail 0) an area is made at once; with a pointer, the next drag draws it.
            if (e.detail === 0) areaByKeyboard();
            else setDrawing((d) => !d);
          }}
        >
          Area
        </button>
        <span className="world-zoom">
          <button type="button" aria-label="Zoom out" disabled={view.zoom <= ZOOM.min} onClick={() => zoomStep(-1)}>
            <span aria-hidden="true">−</span>
          </button>
          <span ref={readout} className="world-zoom-readout">
            {percent(view.zoom)}
          </span>
          <button type="button" aria-label="Zoom in" disabled={view.zoom >= ZOOM.max} onClick={() => zoomStep(1)}>
            <span aria-hidden="true">+</span>
          </button>
        </span>
        <button type="button" onClick={fit}>
          Fit
        </button>
        {drawing && <span className="world-board-hint">Drag on the board to draw the area. Escape stops.</span>}
        {!drawing && many > 1 && <span className="world-board-hint">{`${cardsCount(many)} selected`}</span>}
        {toolsEnd}
      </div>
      <div
        ref={viewport}
        className={drawing ? 'world-viewport drawing' : 'world-viewport'}
        role="region"
        aria-label={`Board ${name}`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        // Capture lost with neither an up nor a cancel (the browser took it): the gesture is given up.
        onLostPointerCapture={(e) => finish(e, true)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
      >
        <div
          ref={surface}
          className="world-surface"
          style={{ transform: transformOf(view), transition: animate && !reduced ? 'transform 160ms ease-out' : 'none', ['--world-k' as string]: unzoom(view), ['--world-kl' as string]: unzoomLabel(view) }}
        >
          {areas.map((a) => {
            const menuId = `area:${a.id}`;
            const label = a.name || UNTITLED_AREA;
            return (
              <div key={a.id} className={touched ? 'world-area dim' : 'world-area'} data-area={a.id} style={{ transform: `translate(${a.x}px, ${a.y}px)`, width: a.w, height: a.h }}>
                <div className="world-area-bar" data-area-bar={a.id}>
                  {renamingArea === a.id ? (
                    <RenameField
                      initial={a.name}
                      label="Name of the area"
                      selectAll
                      onDone={(next) => {
                        setRenamingArea(null);
                        if (next !== null && next.trim() !== a.name) void useWorld.getState().act((s, p) => s.setArea(p, boardId, a.id, { name: next.trim() || UNTITLED_AREA }));
                        requestAnimationFrame(() => {
                          if (document.activeElement && document.activeElement !== document.body) return; // moved on already
                          document.querySelector<HTMLElement>(`[data-menu-root="${menuId}"] > button`)?.focus({ preventScroll: true });
                        });
                      }}
                    />
                  ) : (
                    <span className="world-area-name">{label}</span>
                  )}
                  <AreaMenu
                    id={menuId}
                    name={label}
                    open={menu === menuId}
                    onToggle={() => setMenu((m) => (m === menuId ? null : menuId))}
                    onDismiss={() => setMenu(null)}
                    onRename={() => {
                      setMenu(null);
                      setRenamingArea(a.id);
                    }}
                    onDelete={() => {
                      setMenu(null);
                      if (board) void deleteArea(ui, board, a).then(() => ui.focus(['.world-viewport']));
                    }}
                  />
                </div>
                {(['nw', 'ne', 'sw', 'se'] as const).map((c) => (
                  <span key={c} className={`world-area-corner ${c}`} data-area-corner={c} aria-hidden="true" />
                ))}
              </div>
            );
          })}
          <ul className="world-cards" aria-label={`Cards on the board ${name}`}>
            {placed.map((c) => (
              <WorldBoardCard
                key={c.id}
                id={c.id}
                title={c.title}
                body={c.body}
                state={c.state}
                width={c.width}
                x={c.x}
                y={c.y}
                selected={selected.includes(c.id)}
                dim={!!touched && !touched.has(c.id)}
                name={spoken(c)}
              />
            ))}
          </ul>
          {/* After the cards, so they come first in Tab order; drawn under them by z-index (world.css). */}
          <WorldLines ref={lines} world={world} boardId={boardId} rects={rects} selected={selected} onGo={onGo} labelScale={Math.round(Number(unzoomLabel(view)) * 4) / 4} />
        </div>
        <div ref={boxEl} className="world-select-box" aria-hidden="true" />
      </div>
    </div>
  );
}
