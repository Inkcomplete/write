// How a line between two cards runs (the owner's "elbows and round corners", chosen automatically).
// Pure and cheap. In this order:
//   1. Straight, horizontal or vertical, in the middle of the overlap, when the cards overlap by
//      STRAIGHT (24) or more down (or across) their facing sides.
//   2. Otherwise an elbow, leaving and arriving at the middle of a side, square to it: an L (one bend)
//      when it fits, else a Z (two bends) between facing sides, its middle half-way across the gap.
//      Every leg is at least LEG (28) long, so no route ever passes through either card, and a
//      pair's 8 either way never changes that. Fewest bends, then the shortest, then a fixed order.
//   3. Too close for an elbow: straight and square to the sides if the cards overlap at all on that
//      side, else (last resort) the line along the centres between the edges, as before.
// Other cards in the way are never avoided: the route depends on its two cards only. A route is
// worked out for the pair's left-hand card (then the upper) to the other and turned round for a line
// the other way, so a line keeps its shape when flipped and the two of a pair run parallel.
import { segmentBetween, type Point } from './geometry';
import type { Rect } from './types';

/** Points from the source's side to the target's; `label`: the segment the label sits on; `radius`: of the corners, at most. */
export interface Route {
  kind: 'straight' | 'L' | 'Z' | 'diagonal';
  points: Point[];
  radius: number;
  label: number;
}

/** Overlapping by this much down (or across) the facing sides, the line is straight. */
export const STRAIGHT = 24;
/** Every leg of an elbow is at least this long (before a pair's shift of 8). */
export const LEG = 28;
/** Corners are rounded with this radius, less where a segment is too short. */
export const CORNER = 10;
/** A Z's label sits on its middle segment when that is at least this long: room for the chip (about 22 high) between two corners of 10. */
const LABEL_ROOM = 64;

const len = (p: Point, q: Point) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
const euclid = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.y - p.y);

/** The route of the line from `a` to `b`, shifted `offset` to one side (the side fixed by the pair, as segmentBetween's); null when the cards overlap or touch. */
export function routeBetween(a: Rect, b: Rect, offset: number): Route | null {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const forward = dx > 0 || (dx === 0 && dy >= 0);
  const r = forward ? canonical(a, b, offset) : canonical(b, a, offset);
  if (!r || forward) return r;
  return { ...r, points: [...r.points].reverse(), label: r.points.length - 2 - r.label };
}

/** From `f` (the left-hand card, or the upper) to `s`. */
function canonical(f: Rect, s: Rect, offset: number): Route | null {
  const fR = f.x + f.w;
  const fB = f.y + f.h;
  const sR = s.x + s.w;
  const sB = s.y + s.h;
  const fc = { x: f.x + f.w / 2, y: f.y + f.h / 2 };
  const sc = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
  const down = sc.y >= fc.y;
  const hGap = s.x - fR;
  const vGap = down ? s.y - fB : f.y - sB;
  if (hGap <= 0 && vGap <= 0) return null;
  const top = Math.max(f.y, s.y);
  const across = Math.min(fB, sB) - top;
  const left = Math.max(f.x, s.x);
  const along = Math.min(fR, sR) - left;
  // Never shifted out of either card.
  const most = Math.max(0, Math.min(f.w, f.h, s.w, s.h) / 2 - 1);
  const o = Math.max(-most, Math.min(most, offset));

  const horizontal = (): Point[] => [{ x: fR, y: top + across / 2 }, { x: s.x, y: top + across / 2 }];
  const vertical = (): Point[] => {
    const x = left + along / 2;
    return down ? [{ x, y: fB }, { x, y: s.y }] : [{ x, y: f.y }, { x, y: sB }];
  };
  const straight = (points: Point[]): Route => ({ kind: 'straight', points: shift(points, o), radius: 0, label: 0 });

  // 1. Facing each other.
  if (hGap > 0 && across >= STRAIGHT) return straight(horizontal());
  if (vGap > 0 && along >= STRAIGHT) return straight(vertical());

  // 2. Elbows, each only where it fits with every leg LEG or longer.
  const fSide = down ? fB : f.y; // f's side toward s, above or below
  const sSide = down ? s.y : sB; // s's side toward f
  const beyond = (p: number, q: number) => (down ? q - p : p - q) >= LEG; // q at least LEG past p, toward s
  const candidates: { kind: 'L' | 'Z'; points: Point[] }[] = [];
  // L, along first: out of f's right side, then up or down into s's top or bottom.
  if (sc.x - fR >= LEG && beyond(fc.y, sSide)) candidates.push({ kind: 'L', points: [{ x: fR, y: fc.y }, { x: sc.x, y: fc.y }, { x: sc.x, y: sSide }] });
  // L, up or down first: out of f's top or bottom, then along into s's left side.
  if (s.x - fc.x >= LEG && beyond(fSide, sc.y)) candidates.push({ kind: 'L', points: [{ x: fc.x, y: fSide }, { x: fc.x, y: sc.y }, { x: s.x, y: sc.y }] });
  // Z across the gap between f's right side and s's left side.
  if (hGap >= 2 * LEG && Math.abs(sc.y - fc.y) >= 2) {
    const m = fR + hGap / 2;
    candidates.push({ kind: 'Z', points: [{ x: fR, y: fc.y }, { x: m, y: fc.y }, { x: m, y: sc.y }, { x: s.x, y: sc.y }] });
  }
  // Z down (or up) the gap between f and s.
  if (vGap >= 2 * LEG && Math.abs(sc.x - fc.x) >= 2) {
    const m = down ? fB + vGap / 2 : f.y - vGap / 2;
    candidates.push({ kind: 'Z', points: [{ x: fc.x, y: fSide }, { x: fc.x, y: m }, { x: sc.x, y: m }, { x: sc.x, y: sSide }] });
  }
  let best: (typeof candidates)[number] | null = null;
  for (const c of candidates) {
    if (!best || c.points.length < best.points.length || (c.points.length === best.points.length && total(c.points) < total(best.points))) best = c;
  }
  if (best) return { kind: best.kind, points: shift(best.points, o), radius: CORNER, label: labelSegment(best.kind, best.points) };

  // 3. Too close for an elbow.
  const room = 2 * Math.abs(o) + 2;
  if (hGap > 0 && across >= room) return straight(horizontal());
  if (vGap > 0 && along >= room) return straight(vertical());
  const d = segmentBetween(f, s, o);
  return d && { kind: 'diagonal', points: [{ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }], radius: 0, label: 0 };
}

const total = (p: readonly Point[]) => p.slice(1).reduce((n, q, i) => n + len(p[i]!, q), 0);

/** The label's segment, chosen on the unshifted route so both of a pair choose the same one: a Z's middle when it has room, else the longest (the first of equals). */
function labelSegment(kind: 'L' | 'Z', p: readonly Point[]): number {
  if (kind === 'Z' && len(p[1]!, p[2]!) >= LABEL_ROOM) return 1;
  let best = 0;
  for (let i = 1; i < p.length - 1; i++) if (len(p[i]!, p[i + 1]!) > len(p[best]!, p[best + 1]!)) best = i;
  return best;
}

/**
 * The axis-aligned polyline moved `o` to the right of its way (y down), each segment by `o` square
 * to itself: the ends slide along their cards' sides, each corner moves with both its segments.
 */
function shift(p: Point[], o: number): Point[] {
  if (!o) return p;
  const normals = p.slice(1).map((q, i) => {
    const l = euclid(p[i]!, q) || 1;
    return { x: -(q.y - p[i]!.y) / l, y: (q.x - p[i]!.x) / l };
  });
  return p.map((pt, i) => {
    const before = normals[i - 1] ?? { x: 0, y: 0 };
    const after = normals[i] ?? { x: 0, y: 0 };
    // At an end, its one segment's normal; at a corner the two are square, so their sum moves each line.
    const n = i === 0 ? after : i === p.length - 1 ? before : { x: before.x + after.x, y: before.y + after.y };
    return { x: pt.x + n.x * o, y: pt.y + n.y * o };
  });
}

/** Each corner's radius: `radius`, at most half the shorter segment beside it, none beside a segment under 2. */
export function cornerRadii(p: readonly Point[], radius: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < p.length - 1; i++) {
    const shorter = Math.min(euclid(p[i - 1]!, p[i]!), euclid(p[i]!, p[i + 1]!));
    out.push(shorter < 2 ? 0 : Math.min(radius, shorter / 2));
  }
  return out;
}

const num = (n: number): number => +n.toFixed(2) || 0;
const xy = (p: Point) => `${num(p.x)} ${num(p.y)}`;
const toward = (p: Point, q: Point, d: number): Point => {
  const l = euclid(p, q);
  return l === 0 ? p : { x: p.x + ((q.x - p.x) * d) / l, y: p.y + ((q.y - p.y) * d) / l };
};

/** The SVG path of a route: straight to each corner, a quadratic curve round it, and the end stopped `back` short of the tip (under the arrowhead). */
export function routePath(route: Route, back = 0): string {
  const p = route.points;
  const radii = cornerRadii(p, route.radius);
  let d = `M${xy(p[0]!)}`;
  for (let i = 1; i < p.length - 1; i++) {
    const r = radii[i - 1]!;
    if (!r) {
      d += ` L${xy(p[i]!)}`;
      continue;
    }
    d += ` L${xy(toward(p[i]!, p[i - 1]!, r))} Q${xy(p[i]!)} ${xy(toward(p[i]!, p[i + 1]!, r))}`;
  }
  const last = p[p.length - 1]!;
  const prev = p[p.length - 2]!;
  return `${d} L${xy(toward(last, prev, Math.min(back, euclid(prev, last) / 2)))}`;
}

/** Where the label sits: the middle of its segment, and whether that segment runs across. */
export function labelPoint(route: Route): { point: Point; horizontal: boolean } {
  const p = route.points[route.label]!;
  const q = route.points[route.label + 1]!;
  return { point: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, horizontal: Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) };
}
