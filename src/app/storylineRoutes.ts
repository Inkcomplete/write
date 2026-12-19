// How each storyline's line runs on the storyline board (Plotris storylines; spec "Lines"): through
// its happenings in column order, then cell order (storylineRun). Pure and cheap; the board measures
// its cards and draws what this returns. The lines are decoration: every card also names its
// storylines in words.
//   - Between two cards side by side in one row: a straight line, from the right side of one to the
//     left side of the next.
//   - To a card in another row: an elbow, out sideways, down (or up) in the gap between the two
//     columns, and in sideways, its corners rounded.
//   - Two cards in the same column (one above the other): from the bottom of the upper to the top of
//     the lower, straight when they line up, else with a rounded jog.
// A card on several storylines takes each line at its own height (its home storyline in the middle,
// the others either side), and lines turning in the same gap each turn at their own place, so lines
// of different storylines do not lie on top of each other.
import { storylineRun, type Plot } from '../plot/model';
import type { StorylineColour } from '../plot/types';

export interface CardBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface StorylinePath {
  /** `<storyline>:<from>><to>`: unique on the board. */
  key: string;
  storylineId: string;
  colour: StorylineColour;
  points: Point[];
  /** The SVG path, corners rounded. */
  d: string;
}

/** The space between two lines on one card, and between turns in one gap. */
export const LANE = 6;
/** The radius of a rounded corner (smaller where a leg is short). */
export const CORNER = 8;

/** Where on a card a storyline's line sits, off its middle: its home storyline in the middle, the others either side in turn. */
export function laneOffset(index: number): number {
  if (index <= 0) return 0;
  const step = Math.ceil(index / 2) * LANE;
  return index % 2 === 1 ? -step : step;
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));

/** An orthogonal line through `points`, each corner rounded (at most CORNER, at most half of either leg). */
export function roundedPath(points: readonly Point[]): string {
  const pts = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  if (pts.length === 0) return '';
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M ${f(pts[0]!.x)} ${f(pts[0]!.y)}`;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i]!;
    const next = pts[i + 1];
    if (!next) {
      d += ` L ${f(p.x)} ${f(p.y)}`;
      break;
    }
    const prev = pts[i - 1]!;
    const inLen = Math.hypot(p.x - prev.x, p.y - prev.y);
    const outLen = Math.hypot(next.x - p.x, next.y - p.y);
    const r = Math.min(CORNER, inLen / 2, outLen / 2);
    if (r <= 0) {
      d += ` L ${f(p.x)} ${f(p.y)}`;
      continue;
    }
    const a = { x: p.x - ((p.x - prev.x) / inLen) * r, y: p.y - ((p.y - prev.y) / inLen) * r };
    const b = { x: p.x + ((next.x - p.x) / outLen) * r, y: p.y + ((next.y - p.y) / outLen) * r };
    d += ` L ${f(a.x)} ${f(a.y)} Q ${f(p.x)} ${f(p.y)} ${f(b.x)} ${f(b.y)}`;
  }
  return d;
}

/** The points of one storyline's line from card `a` to card `b` (b after a on that storyline). */
export function routeBetween(a: CardBox, b: CardBox, laneA: number, laneB: number, turn: number, sameColumn: boolean): Point[] {
  if (sameColumn) {
    const down = b.y >= a.y;
    const xa = clamp(a.x + a.w / 2 + laneA, a.x + 4, a.x + a.w - 4);
    const xb = clamp(b.x + b.w / 2 + laneB, b.x + 4, b.x + b.w - 4);
    const ya = down ? a.y + a.h : a.y;
    const yb = down ? b.y : b.y + b.h;
    if (Math.abs(xa - xb) < 0.5) return [{ x: xa, y: ya }, { x: xb, y: yb }];
    const midY = (ya + yb) / 2;
    return [{ x: xa, y: ya }, { x: xa, y: midY }, { x: xb, y: midY }, { x: xb, y: yb }];
  }
  const ya = clamp(a.y + a.h / 2 + laneA, a.y + 4, a.y + a.h - 4);
  const yb = clamp(b.y + b.h / 2 + laneB, b.y + 4, b.y + b.h - 4);
  const xa = a.x + a.w;
  const xb = b.x;
  if (Math.abs(ya - yb) < 0.5) return [{ x: xa, y: ya }, { x: xb, y: yb }];
  const gap = xb - xa;
  const midX = gap > 2 * CORNER + 4 ? clamp(xa + gap / 2 + turn, xa + CORNER + 2, xb - CORNER - 2) : xa + gap / 2;
  return [{ x: xa, y: ya }, { x: midX, y: ya }, { x: midX, y: yb }, { x: xb, y: yb }];
}

/** Every storyline's line on the board, from the cards' boxes (in the board's own coordinates). Cards not measured are left out. */
export function storylineRoutes(plot: Plot, boxes: ReadonlyMap<string, CardBox>): StorylinePath[] {
  const out: StorylinePath[] = [];
  const count = plot.storylines.length;
  plot.storylines.forEach((s, row) => {
    const run = storylineRun(plot, s.id).filter((h) => boxes.has(h.id));
    // Lines turning in one gap: each storyline at its own place either side of the middle.
    const turn = (row - (count - 1) / 2) * (LANE - 2);
    for (let i = 1; i < run.length; i++) {
      const from = run[i - 1]!;
      const to = run[i]!;
      const points = routeBetween(
        boxes.get(from.id)!,
        boxes.get(to.id)!,
        laneOffset(from.storylines.indexOf(s.id)),
        laneOffset(to.storylines.indexOf(s.id)),
        turn,
        from.columnId === to.columnId,
      );
      out.push({ key: `${s.id}:${from.id}>${to.id}`, storylineId: s.id, colour: s.colour, points, d: roundedPath(points) });
    }
  });
  return out;
}
