// Lines on the Board (Task 7, plan D4). Pure: the segment joining two cards' centres, from where it
// leaves the source card's rectangle to where it meets the target's (a pair of opposite lines either
// side of it), which src/world/route.ts keeps as its last resort; hit-testing is the distance from a
// point to the nearest segment of a line's route; the arrowhead sits on its last segment.
import type { Rect } from './types';

export type Point = { x: number; y: number };
export type Segment = { x1: number; y1: number; x2: number; y2: number };

const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Where the ray from `p` (inside `r`) going along `u` (a unit vector) leaves the rectangle. */
function exit(r: Rect, p: Point, u: Point): Point {
  const tx = u.x > 0 ? (r.x + r.w - p.x) / u.x : u.x < 0 ? (r.x - p.x) / u.x : Infinity;
  const ty = u.y > 0 ? (r.y + r.h - p.y) / u.y : u.y < 0 ? (r.y - p.y) / u.y : Infinity;
  const t = Math.max(0, Math.min(tx, ty));
  return { x: p.x + u.x * t, y: p.y + u.y * t };
}

/** Where the segment from the rectangle's centre toward `toward` leaves it (the centre itself when `toward` is the centre). */
export function edgePoint(rect: Rect, toward: Point): Point {
  const c = centre(rect);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  const l = Math.hypot(dx, dy);
  if (l === 0) return c;
  return exit(rect, c, { x: dx / l, y: dy / l });
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The line from `a` to `b`: from where it leaves `a` to where it meets `b`; null when the
 * rectangles overlap. `offset` shifts it sideways, the same side for a→b as for b→a, so one of an
 * opposite pair is drawn at 8 and the other at −8 (16 apart). The side is fixed by the pair, not by
 * the direction: positive is to the right of the way from the left-hand centre (then the upper) to
 * the other, in board coordinates (y down).
 */
export function segmentBetween(a: Rect, b: Rect, offset: number): Segment | null {
  if (overlap(a, b)) return null;
  const ca = centre(a);
  const cb = centre(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const l = Math.hypot(dx, dy);
  if (l === 0) return null;
  const u = { x: dx / l, y: dy / l };
  // The side, the same whichever way the line runs.
  const flip = dx < 0 || (dx === 0 && dy < 0) ? -1 : 1;
  const n = { x: -u.y * flip, y: u.x * flip };
  // Never shifted out of either card.
  const most = Math.max(0, Math.min(a.w, a.h, b.w, b.h) / 2 - 1);
  const o = Math.max(-most, Math.min(most, offset));
  const pa = { x: ca.x + n.x * o, y: ca.y + n.y * o };
  const pb = { x: cb.x + n.x * o, y: cb.y + n.y * o };
  const start = exit(a, pa, u);
  const end = exit(b, pb, { x: -u.x, y: -u.y });
  return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

/** How far `p` is from the segment: across it, or beyond an end to that end. */
export function distanceToSegment(p: Point, s: Segment): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - s.x1) * dx + (p.y - s.y1) * dy) / l2));
  return Math.hypot(p.x - (s.x1 + t * dx), p.y - (s.y1 + t * dy));
}

/** How far `p` is from the nearest segment of a polyline (a line's route; a rounded corner lies within 3.6 of its sharp one). */
export function distanceToRoute(p: Point, points: readonly Point[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) best = Math.min(best, distanceToSegment(p, { x1: points[i - 1]!.x, y1: points[i - 1]!.y, x2: points[i]!.x, y2: points[i]!.y }));
  return best;
}

/** The id of the line (its route's points) nearest `p` within `tolerance`, or null. */
export function hitLine(p: Point, lines: readonly { id: string; points: readonly Point[] }[], tolerance: number): string | null {
  let best: { id: string; d: number } | null = null;
  for (const { id, points } of lines) {
    const d = distanceToRoute(p, points);
    if (d <= tolerance && (!best || d < best.d)) best = { id, d };
  }
  return best?.id ?? null;
}

const num = (n: number): number => +n.toFixed(2) || 0;

/** The arrowhead at the segment's end, as an SVG `points` value: the tip, then the two back corners `size` behind it. */
export function arrowHead(s: Segment, size: number): string {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const l = Math.hypot(dx, dy) || 1;
  const u = { x: dx / l, y: dy / l };
  const bx = s.x2 - u.x * size;
  const by = s.y2 - u.y * size;
  const h = size / 2;
  return [
    [s.x2, s.y2],
    [bx - u.y * h, by + u.x * h],
    [bx + u.y * h, by - u.x * h],
  ]
    .map(([x, y]) => `${num(x!)},${num(y!)}`)
    .join(' ');
}
