// A board's miniature (the column of boards, like slides): the whole board fitted in a 16:10 frame
// with a small margin. Pure: its areas as rectangles, its cards at their real places and sizes (the
// height the board measured when known, else a default for the width), and its lines along the same
// routes the board draws (routeLines). Only shapes: no text, arrowheads or labels at this size, and
// nothing is stored. Never NaN: a place or size that is not a finite number is left out.
import { CARD_W } from './layout';
import { routeLines, routePath, type LineIn } from './route';
import type { CardState, CardWidth, Rect } from './types';

/** The frame's width over its height. */
export const MINI_ASPECT = 16 / 10;
/** A card the board has not measured counts as this tall, by its width. */
export const MINI_HEIGHT: Readonly<Record<CardWidth, number>> = { s: 100, m: 120, l: 140 };
/** One of a pair of opposite lines runs this far to one side, as on the board. A copy of PAIR in src/app/WorldLines.tsx (half of SLOT in src/world/route.ts): to be one constant once those files settle. */
const PAIR = 8;

export interface MiniCard {
  id: string;
  x: number;
  y: number;
  width: CardWidth;
  state: CardState;
}

export interface MiniShapes {
  /** The SVG viewBox, in board units: `x y w h`. */
  viewBox: string;
  areas: Rect[];
  cards: (Rect & { id: string; state: CardState })[];
  /** Each line's SVG path. */
  lines: string[];
}

const finite = (...n: number[]) => n.every(Number.isFinite);

export function miniatureOf(board: {
  cards: readonly MiniCard[];
  areas: readonly Rect[];
  lines: readonly { from: string; to: string }[];
  heights?: ReadonlyMap<string, number>;
}): MiniShapes {
  const cards = board.cards.flatMap((c) => {
    const known = board.heights?.get(c.id);
    const h = known !== undefined && Number.isFinite(known) && known > 0 ? known : MINI_HEIGHT[c.width];
    return finite(c.x, c.y) ? [{ id: c.id, x: c.x, y: c.y, w: CARD_W[c.width], h, state: c.state }] : [];
  });
  const areas = board.areas.filter((a) => finite(a.x, a.y, a.w, a.h)).map((a) => ({ x: a.x, y: a.y, w: a.w, h: a.h }));

  const rects = new Map(cards.map((c) => [c.id, c]));
  const keys = new Set(board.lines.map((l) => `${l.from} ${l.to}`));
  const ins: LineIn[] = [];
  for (const l of board.lines) {
    const a = rects.get(l.from);
    const b = rects.get(l.to);
    if (!a || !b || l.from === l.to) continue;
    const offset = keys.has(`${l.to} ${l.from}`) ? (l.from < l.to ? PAIR : -PAIR) : 0;
    ins.push({ key: `${l.from} ${l.to}`, from: l.from, to: l.to, a, b, offset });
  }
  const routes = routeLines(ins);
  const lines: string[] = [];
  const points: { x: number; y: number }[] = [];
  for (const l of ins) {
    const r = routes.get(l.key);
    if (!r || !r.points.every((p) => finite(p.x, p.y))) continue;
    lines.push(routePath(r));
    points.push(...r.points);
  }

  // The bounds of everything, then a margin, then widened or heightened to 16:10 round the middle.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of [...cards, ...areas]) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  if (!finite(x0, y0, x1, y1)) return { viewBox: `0 0 ${160} ${100}`, areas: [], cards: [], lines: [] };
  const pad = Math.max(24, 0.05 * Math.max(x1 - x0, y1 - y0));
  let w = x1 - x0 + 2 * pad;
  let h = y1 - y0 + 2 * pad;
  if (w / h > MINI_ASPECT) h = w / MINI_ASPECT;
  else w = h * MINI_ASPECT;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const n = (v: number) => +v.toFixed(2) || 0;
  return { viewBox: `${n(cx - w / 2)} ${n(cy - h / 2)} ${n(w)} ${n(h)}`, areas, cards, lines };
}
