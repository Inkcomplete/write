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
// Then (routeLines, the second pass) lines sharing a side of a card are spread along it, SLOT (16)
// apart, and each route is rebuilt through its own points; a card with one line on a side keeps the
// route above. Other cards in the way are never avoided: the shape depends on its two cards only. A route is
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
/** An arrowhead's length in board units at 100%: the corners at a route's ends leave it straight. */
export const HEAD = 10;
/** Where no L fits, cards overlapping by this much down (or across) their facing sides are joined straight, not by a Z. */
export const STRAIGHT_NEAR = 16;
/** A Z's label sits on its middle segment when that is at least this long: room for the chip (about 22 high) between two corners of 10. */
const LABEL_ROOM = 64;

const len = (p: Point, q: Point) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
const euclid = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.y - p.y);

type Side = 'L' | 'R' | 'T' | 'B';
type Shape = 'H' | 'V' | 'LA' | 'LU' | 'ZA' | 'ZD';

/** A line's shape and sides, chosen from its two cards alone (the first pass), worked out from `f` (the left-hand card, or the upper) to `s`. */
interface Plan {
  forward: boolean;
  f: Rect;
  s: Rect;
  /** The pair's shift, kept inside both cards. */
  o: number;
  down: boolean;
  shape: Shape | 'diagonal';
  kind: Route['kind'];
  /** The unshifted route from f to s (for a diagonal: already shifted). */
  base: Point[];
  label: number;
  fSide: Side;
  sSide: Side;
  /** For a straight line: the overlap of the facing sides, along them. */
  lo: number;
  hi: number;
}

const orient = (p: Plan, points: Point[], label: number, kind: Route['kind']): Route =>
  p.forward
    ? { kind, points, radius: kind === 'L' || kind === 'Z' ? CORNER : 0, label }
    : { kind, points: [...points].reverse(), radius: kind === 'L' || kind === 'Z' ? CORNER : 0, label: points.length - 2 - label };

/** The route of the line from `a` to `b`, shifted `offset` to one side (the side fixed by the pair, as segmentBetween's); null when the cards overlap or touch. */
export function routeBetween(a: Rect, b: Rect, offset: number): Route | null {
  const p = plan(a, b, offset);
  if (!p) return null;
  return orient(p, p.shape === 'diagonal' ? p.base : shift(p.base, p.o), p.label, p.kind);
}

function plan(a: Rect, b: Rect, offset: number): Plan | null {
  const p = choose(a, b, offset);
  // Vertical shapes run from the upper card, so a pair's sides do not swap when the cards' middles pass each other sideways.
  if (!p || p.down || (p.shape !== 'V' && p.shape !== 'ZD')) return p;
  return { ...p, forward: !p.forward, f: p.s, s: p.f, down: true, base: [...p.base].reverse(), label: p.base.length - 2 - p.label, fSide: p.sSide, sSide: p.fSide };
}

/** No shape lasts for fewer than this many units of a card's movement. */
const BRIEF = 8;

/** Whether an L fits between the two cards (each of its legs LEG or longer). */
function fitsL(a: Rect, b: Rect): boolean {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const forward = dx > 0 || (dx === 0 && dy >= 0);
  const f = forward ? a : b;
  const s = forward ? b : a;
  const fc = { x: f.x + f.w / 2, y: f.y + f.h / 2 };
  const sc = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
  const down = sc.y >= fc.y;
  const fSide = down ? f.y + f.h : f.y;
  const sSide = down ? s.y : s.y + s.h;
  const beyond = (p: number, q: number) => (down ? q - p : p - q) >= LEG;
  return (sc.x - (f.x + f.w) >= LEG && beyond(fc.y, sSide)) || (s.x - fc.x >= LEG && beyond(fSide, sc.y));
}

/** How far `s` must move along `ax` (either way) before an L fits, up to 3 * BRIEF; Infinity beyond. */
function nearestL(f: Rect, s: Rect, ax: 'x' | 'y'): number {
  for (let t = 1; t <= 3 * BRIEF; t++) for (const d of [t, -t]) if (fitsL(f, { ...s, [ax]: s[ax] + d })) return t;
  return Infinity;
}

/** The shape, worked out from the left-hand card (or the upper). */
function choose(a: Rect, b: Rect, offset: number): Plan | null {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const forward = dx > 0 || (dx === 0 && dy >= 0);
  const f = forward ? a : b;
  const s = forward ? b : a;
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
  const vf: Side = down ? 'B' : 'T';
  const vs: Side = down ? 'T' : 'B';
  const common = { forward, f, s, o, down };

  const horizontal = (): Plan => {
    const y = top + across / 2;
    return { ...common, shape: 'H', kind: 'straight', base: [{ x: fR, y }, { x: s.x, y }], label: 0, fSide: 'R', sSide: 'L', lo: top, hi: top + across };
  };
  const vertical = (): Plan => {
    const x = left + along / 2;
    const base = down ? [{ x, y: fB }, { x, y: s.y }] : [{ x, y: f.y }, { x, y: sB }];
    return { ...common, shape: 'V', kind: 'straight', base, label: 0, fSide: vf, sSide: vs, lo: left, hi: left + along };
  };

  // 1. Facing each other.
  if (hGap > 0 && across >= STRAIGHT) return horizontal();
  if (vGap > 0 && along >= STRAIGHT) return vertical();

  // 2. Elbows, each only where it fits with every leg LEG or longer.
  const fSide = down ? fB : f.y; // f's side toward s, above or below
  const sSide = down ? s.y : sB; // s's side toward f
  const beyond = (p: number, q: number) => (down ? q - p : p - q) >= LEG; // q at least LEG past p, toward s
  const candidates: { shape: Shape; kind: 'L' | 'Z'; points: Point[]; fSide: Side; sSide: Side }[] = [];
  // L, along first: out of f's right side, then up or down into s's top or bottom.
  if (sc.x - fR >= LEG && beyond(fc.y, sSide))
    candidates.push({ shape: 'LA', kind: 'L', points: [{ x: fR, y: fc.y }, { x: sc.x, y: fc.y }, { x: sc.x, y: sSide }], fSide: 'R', sSide: vs });
  // L, up or down first: out of f's top or bottom, then along into s's left side.
  if (s.x - fc.x >= LEG && beyond(fSide, sc.y))
    candidates.push({ shape: 'LU', kind: 'L', points: [{ x: fc.x, y: fSide }, { x: fc.x, y: sc.y }, { x: s.x, y: sc.y }], fSide: vf, sSide: 'L' });
  // Z across the gap between f's right side and s's left side.
  if (hGap >= 2 * LEG && Math.abs(sc.y - fc.y) >= 2) {
    const m = fR + hGap / 2;
    candidates.push({ shape: 'ZA', kind: 'Z', points: [{ x: fR, y: fc.y }, { x: m, y: fc.y }, { x: m, y: sc.y }, { x: s.x, y: sc.y }], fSide: 'R', sSide: 'L' });
  }
  // Z down (or up) the gap between f and s.
  if (vGap >= 2 * LEG && Math.abs(sc.x - fc.x) >= 2) {
    const m = down ? fB + vGap / 2 : f.y - vGap / 2;
    candidates.push({ shape: 'ZD', kind: 'Z', points: [{ x: fc.x, y: fSide }, { x: fc.x, y: m }, { x: sc.x, y: m }, { x: sc.x, y: sSide }], fSide: vf, sSide: vs });
  }
  // Where no L fits, nearly facing cards are joined straight: a Z there would last only a few units of a drag.
  // So also where an L would fit within BRIEF more units of movement, or where the whole stretch between
  // straight and an L leaves a Z less than BRIEF units of its own.
  if (!candidates.some((c) => c.kind === 'L')) {
    // Any overlap will do: routeLines places a pair's two lines together, SLOT_MIN apart at the least, about
    // the overlap's middle (on a sliver, a line can end up to 2 past a card's corner; a Z there would flicker).
    const room = 2;
    if (hGap > 0 && across >= STRAIGHT_NEAR) return horizontal();
    if (vGap > 0 && along >= STRAIGHT_NEAR) return vertical();
    if (hGap > 0 && across >= room) {
      const toL = nearestL(f, s, 'y');
      if (toL <= BRIEF || toL + STRAIGHT_NEAR - across < 2 * BRIEF) return horizontal();
    }
    if (vGap > 0 && along >= room) {
      const toL = nearestL(f, s, 'x');
      if (toL <= BRIEF || toL + STRAIGHT_NEAR - along < 2 * BRIEF) return vertical();
    }
  }
  let best: (typeof candidates)[number] | null = null;
  for (const c of candidates) {
    if (!best || c.points.length < best.points.length || (c.points.length === best.points.length && total(c.points) < total(best.points))) best = c;
  }
  if (best) return { ...common, shape: best.shape, kind: best.kind, base: best.points, label: labelSegment(best.kind, best.points), fSide: best.fSide, sSide: best.sSide, lo: 0, hi: 0 };

  // 3. Too close for an elbow.
  const room = 2 * Math.abs(o) + 2;
  if (hGap > 0 && across >= room) return horizontal();
  if (vGap > 0 && along >= room) return vertical();
  const d = segmentBetween(f, s, o);
  return d && { ...common, shape: 'diagonal', kind: 'diagonal', base: [{ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }], label: 0, fSide: 'R', sSide: 'L', lo: 0, hi: 0 };
}

// ---- The second pass: lines sharing a side of a card each get their own point on it. ----

/** Points on one side of a card are this far apart, closer only on a short side, never closer than SLOT_MIN. */
export const SLOT = 16;
const SLOT_MIN = 6;
/** A slotted point keeps this far from the side's ends; a moved leg keeps this far from the other card. */
const SLOT_EDGE = 4;
const CLEAR = 12;

export interface LineIn {
  key: string;
  from: string;
  to: string;
  a: Rect;
  b: Rect;
  /** The pair's shift (±8), or 0. */
  offset: number;
}

interface End {
  i: number;
  /** Which end of the plan's route (f or s) lies on this side. */
  atF: boolean;
  other: Rect;
  key: (number | string)[];
  pos: number;
  straight: boolean;
}

const axisOf = (side: Side): 'x' | 'y' => (side === 'L' || side === 'R' ? 'y' : 'x');
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Every line of a board, with the lines that leave or arrive at the same side of the same card
 * spread along it: SLOT apart, centred on the side's middle (on the overlap's middle when they are
 * all straight), in the order that keeps them from crossing as they leave: those turning toward the
 * side's start first (the earliest turn outermost), then straight ones (by where the other card lies),
 * then those turning toward its end (the earliest turn outermost). A pair falls next to each other in
 * the order its ±8 gave. A card with one line on a side is drawn as routeBetween draws it.
 */
export function routeLines(lines: readonly LineIn[]): Map<string, Route> {
  const plans = lines.map((l) => plan(l.a, l.b, l.offset));
  const groups = new Map<string, { rect: Rect; side: Side; ends: End[] }>();
  const ends: { f?: End; s?: End; fGroup?: End[]; sGroup?: End[] }[] = lines.map(() => ({}));
  plans.forEach((p, i) => {
    if (!p || p.shape === 'diagonal') return;
    const l = lines[i]!;
    const shifted = shift(p.base, p.o);
    for (const atF of [true, false]) {
      const card = atF === p.forward ? l.from : l.to;
      const rect = atF ? p.f : p.s;
      const other = atF ? p.s : p.f;
      const side = atF ? p.fSide : p.sSide;
      const ax = axisOf(side);
      const view = atF ? p.base : [...p.base].reverse();
      const turn = view.length < 3 ? 0 : Math.sign(view[2]![ax] - view[1]![ax]);
      const d = len(view[0]!, view[1]!);
      const mine = (atF ? shifted[0] : shifted[shifted.length - 1])!;
      const key = [turn, turn < 0 ? d : turn > 0 ? -d : 0, other[ax] + (ax === 'x' ? other.w : other.h) / 2, mine[ax], l.key];
      const end: End = { i, atF, other, key, pos: 0, straight: p.kind === 'straight' };
      const id = `${card}\u0000${side}`;
      const g = groups.get(id) ?? { rect, side, ends: [] };
      g.ends.push(end);
      groups.set(id, g);
      if (atF) ends[i]!.f = end;
      else ends[i]!.s = end;
    }
  });
  const cmp = (a: End, b: End) => {
    for (let k = 0; k < a.key.length; k++) {
      const x = a.key[k]!;
      const y = b.key[k]!;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
  for (const g of groups.values()) {
    g.ends.sort(cmp);
    const ax = axisOf(g.side);
    const start = ax === 'y' ? g.rect.y : g.rect.x;
    const length = ax === 'y' ? g.rect.h : g.rect.w;
    const allStraight = g.ends.every((e) => plans[e.i]!.kind === 'straight');
    const centre = allStraight ? g.ends.reduce((n, e) => n + (plans[e.i]!.lo + plans[e.i]!.hi) / 2, 0) / g.ends.length : start + length / 2;
    const n = g.ends.length;
    const spacing = n > 1 ? Math.max(SLOT_MIN, Math.min(SLOT, (length - 2 * SLOT_EDGE) / (n - 1))) : 0;
    g.ends.forEach((e, k) => {
      e.pos = n === 1 ? centre : clamp(centre + (k - (n - 1) / 2) * spacing, start + SLOT_EDGE, start + length - SLOT_EDGE);
      if (e.atF) ends[e.i]!.fGroup = g.ends;
      else ends[e.i]!.sGroup = g.ends;
    });
  }
  const fixed = placePairs(lines, plans, ends);
  const built = plans.map((p, i) => (p && p.shape !== 'diagonal' ? build(p, ends[i]!.f!, ends[i]!.s!, ends[i]!.fGroup!, ends[i]!.sGroup!, fixed.get(i)) : null));
  for (const g of groups.values()) apart(g.ends, plans, built);
  keepPairsApart(lines, plans, built);
  const out = new Map<string, Route>();
  plans.forEach((p, i) => {
    if (!p) return;
    const b = built[i];
    out.set(lines[i]!.key, b ? orient(p, b.pts, b.label, b.kind) : orient(p, p.base, p.label, p.kind));
  });
  return out;
}

/**
 * Two Ls out of one side of a card into cards in one column (or row) would run on each other down
 * their second legs. In the side's order, each such L whose second leg lies on an earlier one's turns
 * SLOT earlier (its corner and its far end move toward the card), while its far end stays on its side.
 */
function apart(group: End[], plans: (Plan | null)[], built: ({ pts: Point[] } | null)[]) {
  const legs: { ax: 'x' | 'y'; c: number; lo: number; hi: number }[] = [];
  for (const e of group) {
    const p = plans[e.i]!;
    const b = built[e.i]!;
    if (b.pts.length !== 3) continue;
    // Seen from this card: the leg off its side, the corner, the leg to the other card.
    const [p0, p1, p2] = e.atF ? b.pts : [b.pts[2]!, b.pts[1]!, b.pts[0]!];
    const ax: 'x' | 'y' = p1.x === p2.x ? 'x' : 'y';
    const other = e.atF ? p.s : p.f;
    const toward = Math.sign(p0[ax] - p1[ax]);
    const [min, max] = ax === 'x' ? [other.x + SLOT_EDGE, other.x + other.w - SLOT_EDGE] : [other.y + SLOT_EDGE, other.y + other.h - SLOT_EDGE];
    const span = (c: number) => ({ ax, c, lo: Math.min(p1[ax === 'x' ? 'y' : 'x'], p2[ax === 'x' ? 'y' : 'x']), hi: Math.max(p1[ax === 'x' ? 'y' : 'x'], p2[ax === 'x' ? 'y' : 'x']) });
    // Moved to SLOT past (toward this card) each earlier leg it would lie on or near.
    let c = p1[ax];
    for (let n = 0; n <= legs.length; n++) {
      const near = legs.find((l) => l.ax === ax && Math.abs(l.c - c) < SLOT && Math.min(l.hi, span(c).hi) - Math.max(l.lo, span(c).lo) > 0);
      if (!near) break;
      const next = near.c + toward * SLOT;
      if (next < min || next > max || Math.abs(next - p0[ax]) < CLEAR) {
        c = p1[ax];
        break;
      }
      c = next;
    }
    if (c !== p1[ax]) {
      const q1 = { ...p1, [ax]: c };
      const q2 = { ...p2, [ax]: c };
      b.pts = e.atF ? [p0, q1, q2] : [q2, q1, p0];
    }
    legs.push(span(c));
  }
}

/**
 * The two straight lines of a pair are placed as one: a shared centre, chosen against the other lines'
 * points on both sides, and SLOT either side of it (closer, evenly, only where the overlap is short, never
 * under SLOT_MIN), both SLOT_EDGE inside the overlap. Chosen from the slots alone, then written back as the
 * pair's points, so the other straight lines keep clear of where the pair really is. Line index → coordinate.
 */
function placePairs(lines: readonly LineIn[], plans: (Plan | null)[], ends: { f?: End; s?: End; fGroup?: End[]; sGroup?: End[] }[]): Map<number, number> {
  const pairs = new Map<string, number[]>();
  plans.forEach((p, i) => {
    if (!p || p.kind !== 'straight' || p.shape === 'diagonal' || !p.o) return;
    const l = lines[i]!;
    const k = l.from < l.to ? `${l.from}\u0000${l.to}` : `${l.to}\u0000${l.from}`;
    pairs.set(k, [...(pairs.get(k) ?? []), i]);
  });
  const out = new Map<number, number>();
  const moves: [End, number][] = [];
  for (const ij of pairs.values()) {
    if (ij.length !== 2) continue;
    const [i, j] = ij as [number, number];
    const P = plans[i]!;
    const Q = plans[j]!;
    if (P.shape !== Q.shape) continue;
    const ax = P.shape === 'H' ? 'y' : 'x';
    const { lo, hi } = P;
    const g = Math.max(SLOT_MIN, Math.min(SLOT, hi - lo - 2 * SLOT_EDGE));
    let cmin = lo + SLOT_EDGE + g / 2;
    let cmax = hi - SLOT_EDGE - g / 2;
    if (cmin > cmax) cmin = cmax = (lo + hi) / 2;
    const [ei, ej] = [ends[i]!, ends[j]!];
    const mine = new Set([ei.f, ei.s, ej.f, ej.s]);
    const others = [...ei.fGroup!, ...ei.sGroup!].filter((o) => !mine.has(o));
    const free = (c: number) => [c - g / 2, c + g / 2].every((v) => others.every((o) => Math.abs(o.pos - v) >= SLOT_MIN));
    const busierF = ei.fGroup!.length >= ei.sGroup!.length;
    const pref = clamp(busierF ? (ei.f!.pos + ej.f!.pos) / 2 : (ei.s!.pos + ej.s!.pos) / 2, cmin, cmax);
    let c: number | undefined;
    for (let d = 0; c === undefined && d <= cmax - cmin; d++) c = [pref - d, pref + d].find((t) => t >= cmin && t <= cmax && free(t));
    c ??= pref;
    // Each keeps the side its ±SLOT/2 gave it.
    const iLow = shift(P.base, P.o)[0]![ax] <= shift(Q.base, Q.o)[0]![ax];
    const ci = iLow ? c - g / 2 : c + g / 2;
    const cj = iLow ? c + g / 2 : c - g / 2;
    out.set(i, ci).set(j, cj);
    moves.push([ei.f!, ci], [ei.s!, ci], [ej.f!, cj], [ej.s!, cj]);
  }
  for (const [e, v] of moves) e.pos = v;
  return out;
}

/**
 * A pair's two bent lines, each slotted and clamped on its own, can come closer than SLOT_MIN on a
 * crowded short side, or be clamped onto one coordinate. Each of their legs is put back in the order
 * the pair's shift gives, SLOT_MIN apart at least, centred where the two were, inside the leg's bounds
 * where those leave room.
 */
function keepPairsApart(lines: readonly LineIn[], plans: (Plan | null)[], built: ({ pts: Point[]; kind: Route['kind'] } | null)[]) {
  const seen = new Map<string, number>();
  plans.forEach((P, i) => {
    const b = built[i];
    if (!P || !b || !P.o || b.kind === 'straight' || b.kind === 'diagonal') return;
    const l = lines[i]!;
    const k = l.from < l.to ? `${l.from}\u0000${l.to}` : `${l.to}\u0000${l.from}`;
    const j = seen.get(k);
    if (j === undefined) return void seen.set(k, i);
    const Q = plans[j]!;
    const c = built[j]!;
    if (Q.shape !== P.shape || c.kind !== b.kind || c.pts.length !== b.pts.length) return;
    const { f, s, down } = P;
    const fR = f.x + f.w;
    const fB = f.y + f.h;
    const sB = s.y + s.h;
    const E = SLOT_EDGE;
    // Each leg's coordinate: which points carry it, on which axis, and its bounds.
    type Leg = { ax: 'x' | 'y'; at: number[]; lo: number; hi: number };
    const legs: Leg[] =
      P.shape === 'LA'
        ? [
            { ax: 'y', at: [0, 1], lo: down ? f.y + E : Math.max(f.y + E, sB + CLEAR), hi: down ? Math.min(fB - E, s.y - CLEAR) : fB - E },
            { ax: 'x', at: [1, 2], lo: Math.max(s.x + E, fR + CLEAR), hi: s.x + s.w - E },
          ]
        : P.shape === 'LU'
          ? [
              { ax: 'x', at: [0, 1], lo: f.x + E, hi: Math.min(fR - E, s.x - CLEAR) },
              { ax: 'y', at: [1, 2], lo: down ? Math.max(s.y + E, fB + CLEAR) : s.y + E, hi: down ? sB - E : Math.min(sB - E, f.y - CLEAR) },
            ]
          : P.shape === 'ZA'
            ? [
                { ax: 'y', at: [0, 1], lo: f.y + E, hi: fB - E },
                { ax: 'x', at: [1, 2], lo: fR + CLEAR, hi: s.x - CLEAR },
                { ax: 'y', at: [2, 3], lo: s.y + E, hi: sB - E },
              ]
            : [
                { ax: 'x', at: [0, 1], lo: f.x + E, hi: fR - E },
                { ax: 'y', at: [1, 2], lo: down ? fB + CLEAR : sB + CLEAR, hi: down ? s.y - CLEAR : f.y - CLEAR },
                { ax: 'x', at: [2, 3], lo: s.x + E, hi: s.x + s.w - E },
              ];
    const want = { p: shift(P.base, P.o), q: shift(Q.base, Q.o) };
    for (const leg of legs) {
      const n = leg.at[0]!;
      const vi = b.pts[n]![leg.ax];
      const vj = c.pts[n]![leg.ax];
      const iLow = want.p[n]![leg.ax] <= want.q[n]![leg.ax];
      if ((iLow ? vj - vi : vi - vj) >= SLOT_MIN) continue;
      const half = SLOT_MIN / 2;
      const mid = leg.hi - leg.lo >= SLOT_MIN ? clamp((vi + vj) / 2, leg.lo + half, leg.hi - half) : (leg.lo + leg.hi) / 2;
      const [ni, nj] = iLow ? [mid - half, mid + half] : [mid + half, mid - half];
      for (const m of leg.at) {
        b.pts[m] = { ...b.pts[m]!, [leg.ax]: ni };
        c.pts[m] = { ...c.pts[m]!, [leg.ax]: nj };
      }
    }
  });
}

/** The plan's route through its slotted ends (a pair's straight line at its `fixed` coordinate). */
function build(p: Plan, F: End, S: End, fGroup: End[], sGroup: End[], fixed?: number): { pts: Point[]; kind: Route['kind']; label: number } {
  const { f, s, down } = p;
  const fR = f.x + f.w;
  const fB = f.y + f.h;
  const sB = s.y + s.h;
  const fc = { x: f.x + f.w / 2, y: f.y + f.h / 2 };
  const sc = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
  const ys = (r: Rect, v: number) => clamp(v, r.y + SLOT_EDGE, r.y + r.h - SLOT_EDGE);
  const xs = (r: Rect, v: number) => clamp(v, r.x + SLOT_EDGE, r.x + r.w - SLOT_EDGE);
  const sign = down ? -1 : 1;
  let pts: Point[];
  let kind: Route['kind'] = p.kind;
  let label = p.label;
  switch (p.shape) {
    case 'H':
    case 'V': {
      const horizontal = p.shape === 'H';
      const ends = (c: number): Point[] => (horizontal ? [{ x: fR, y: c }, { x: s.x, y: c }] : [{ x: c, y: p.base[0]!.y }, { x: c, y: p.base[1]!.y }]);
      if (fixed !== undefined) {
        pts = ends(fixed);
        break;
      }
      if (fGroup.length === 1 && sGroup.length === 1) {
        pts = p.base;
        break;
      }
      const lo = p.hi - p.lo >= 2 * SLOT_EDGE ? p.lo + SLOT_EDGE : (p.lo + p.hi) / 2;
      const hi = p.hi - p.lo >= 2 * SLOT_EDGE ? p.hi - SLOT_EDGE : (p.lo + p.hi) / 2;
      const free = (group: End[], me: End, c: number) => group.every((o) => o === me || Math.abs(o.pos - c) >= SLOT_MIN);
      const tries = fGroup.length >= sGroup.length ? [F.pos, S.pos] : [S.pos, F.pos];
      // The busier end's slot, clamped into the overlap, if that is clear of both ends' other slots, else the
      // other end's. Clamping is refused where another straight line on these sides would clamp to the same edge.
      const clash = (raw: number) =>
        [...fGroup, ...sGroup].some((o) => o !== F && o !== S && o.straight && (raw > hi ? o.pos > hi : raw < lo ? o.pos < lo : false));
      let c = tries.map((t) => [clamp(t, lo, hi), t] as const).find(([t, raw]) => free(fGroup, F, t) && free(sGroup, S, t) && !clash(raw))?.[0];
      // Else the clear coordinate inside the overlap nearest the busier end's slot, a unit at a time.
      const from = clamp(tries[0]!, lo, hi);
      for (let d = 1; c === undefined && d <= hi - lo; d++)
        c = [from - d, from + d].find((t) => t >= lo && t <= hi && free(fGroup, F, t) && free(sGroup, S, t));
      const gap = horizontal ? s.x - fR : p.base[1]!.y - p.base[0]!.y;
      // A pair's line stays straight (beside its partner) rather than turning into a Z.
      if (c !== undefined || Math.abs(gap) < 2 * CLEAR || p.o !== 0) {
        pts = ends(c ?? clamp(tries[0]!, lo, hi));
        break;
      }
      // No coordinate fits both ends: a small Z between the two slots.
      const m = horizontal ? fR + gap / 2 : p.base[0]!.y + gap / 2;
      pts = horizontal
        ? [{ x: fR, y: F.pos }, { x: m, y: F.pos }, { x: m, y: S.pos }, { x: s.x, y: S.pos }]
        : [{ x: F.pos, y: p.base[0]!.y }, { x: F.pos, y: m }, { x: S.pos, y: m }, { x: S.pos, y: p.base[1]!.y }];
      kind = 'Z';
      label = labelSegment('Z', pts);
      break;
    }
    case 'LA': {
      let y = ys(f, F.pos);
      y = down ? Math.min(y, s.y - CLEAR) : Math.max(y, sB + CLEAR);
      const x = Math.max(xs(s, S.pos), fR + CLEAR);
      pts = [{ x: fR, y }, { x, y }, { x, y: p.base[2]!.y }];
      break;
    }
    case 'LU': {
      const x = Math.min(xs(f, F.pos), s.x - CLEAR);
      let y = ys(s, S.pos);
      y = down ? Math.max(y, fB + CLEAR) : Math.min(y, f.y - CLEAR);
      pts = [{ x, y: p.base[0]!.y }, { x, y }, { x: s.x, y }];
      break;
    }
    case 'ZA': {
      const y0 = ys(f, F.pos);
      const y1 = ys(s, S.pos);
      const m = clamp(p.base[1]!.x + (sign * (y0 - fc.y + (y1 - sc.y))) / 2, fR + CLEAR, s.x - CLEAR);
      pts = [{ x: fR, y: y0 }, { x: m, y: y0 }, { x: m, y: y1 }, { x: s.x, y: y1 }];
      break;
    }
    default: {
      // ZD
      const x0 = xs(f, F.pos);
      const x1 = xs(s, S.pos);
      const near = down ? fB + CLEAR : sB + CLEAR;
      const far = down ? s.y - CLEAR : f.y - CLEAR;
      const m = clamp(p.base[1]!.y + (sign * (x0 - fc.x + (x1 - sc.x))) / 2, near, far);
      pts = [{ x: x0, y: p.base[0]!.y }, { x: x0, y: m }, { x: x1, y: m }, { x: x1, y: p.base[3]!.y }];
    }
  }
  return { pts, kind, label };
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
export function cornerRadii(p: readonly Point[], radius: number, head = 0): number[] {
  const out: number[] = [];
  for (let i = 1; i < p.length - 1; i++) {
    const before = euclid(p[i - 1]!, p[i]!);
    const after = euclid(p[i]!, p[i + 1]!);
    const shorter = Math.min(before, after);
    let r = shorter < 2 ? 0 : Math.min(radius, shorter / 2);
    // The head (at the end) and the tail (at the start) keep their whole length on a straight stretch.
    if (i === p.length - 2) r = Math.min(r, Math.max(0, after - head));
    if (i === 1) r = Math.min(r, Math.max(0, before - head));
    out.push(r);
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
  const radii = cornerRadii(p, route.radius, HEAD);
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

/** Which side of its point a label's chip is drawn on (one of a pair: its own side of the line). */
export type LabelSide = 'on' | 'above' | 'below' | 'left' | 'right';
type Box = { x0: number; y0: number; x1: number; y1: number };

/** The rectangle a label chip covers when drawn at `p` on `side` (for chips held still while others are placed). */
export function chipRect(p: Point, w: number, h: number, side: LabelSide): Rect {
  const b = chipBox(p, w, h, side);
  return { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 };
}

function chipBox(p: Point, w: number, h: number, side: LabelSide): Box {
  if (side === 'above') return { x0: p.x - w / 2, y0: p.y - 3 - h, x1: p.x + w / 2, y1: p.y - 3 };
  if (side === 'below') return { x0: p.x - w / 2, y0: p.y + 3, x1: p.x + w / 2, y1: p.y + 3 + h };
  if (side === 'left') return { x0: p.x - 3 - w, y0: p.y - h / 2, x1: p.x - 3, y1: p.y + h / 2 };
  if (side === 'right') return { x0: p.x + 3, y0: p.y - h / 2, x1: p.x + 3 + w, y1: p.y + h / 2 };
  return { x0: p.x - w / 2, y0: p.y - h / 2, x1: p.x + w / 2, y1: p.y + h / 2 };
}
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Where each label sits: the middle of its segment, unless its chip (`w` by `h`, about) would cover a
 * label already placed or lie under one of `cards` (a line passing behind a card); then the first
 * point along the same segment, a chip's length (and 4) at a time either way, that is clear, keeping
 * the chip off the corners; failing that, the middle. Labels on the shortest segments are placed first
 * (they have least room to move), then by key.
 */
export function placeLabels(items: readonly { key: string; route: Route; w: number; h: number; side: LabelSide }[], cards: readonly Rect[] = []): Map<string, Point> {
  const under = cards.map((c) => ({ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }));
  const order = items
    .map((it) => {
      const s = it.route.points[it.route.label]!;
      const e = it.route.points[it.route.label + 1]!;
      return { it, s, e, l: euclid(s, e) };
    })
    .sort((a, b) => a.l - b.l || (a.it.key < b.it.key ? -1 : a.it.key > b.it.key ? 1 : 0));
  const placed: Box[] = [];
  const out = new Map<string, Point>();
  for (const { it, s, e, l } of order) {
    const middle = labelPoint(it.route).point;
    const across = Math.abs(e.x - s.x) >= Math.abs(e.y - s.y);
    // How far the chip reaches along its segment either side of its point.
    const reach = it.side === 'on' || (across ? it.side === 'above' || it.side === 'below' : it.side === 'left' || it.side === 'right') ? (across ? it.w : it.h) / 2 : 0;
    const room = (it.route.radius || SLOT_EDGE) + 2 + reach;
    // Moved off the middle toward the line's start first (so it reads as its source's), toward its end only
    // when nothing toward the start is free, and never where a card lies between it and the segment's start.
    const tries = [l / 2];
    const step = 2 * reach + 4;
    for (let j = 1; j <= 20 && j * step < l / 2; j++) tries.push(l / 2 - j * step);
    for (let j = 1; j <= 20 && j * step < l / 2; j++) tries.push(l / 2 + j * step);
    let at = middle;
    for (const d of tries) {
      if (d !== l / 2 && (d < room || d > l - room)) continue;
      const p = d === l / 2 ? middle : toward(s, e, d);
      const box = chipBox(p, it.w, it.h, it.side);
      const stretch = { x0: Math.min(s.x, p.x), y0: Math.min(s.y, p.y), x1: Math.max(s.x, p.x), y1: Math.max(s.y, p.y) };
      const free = d === l / 2 || !under.some((c) => stretch.x0 < c.x1 && stretch.x1 > c.x0 && stretch.y0 < c.y1 && stretch.y1 > c.y0);
      if (free && !placed.some((b) => overlaps(b, box)) && !under.some((b) => overlaps(b, box))) {
        at = p;
        break;
      }
    }
    placed.push(chipBox(at, it.w, it.h, it.side));
    out.set(it.key, at);
  }
  return out;
}

/** A label chip's size, roughly, in board units: text-sm at about 7.2 a character (CJK and emoji count two), padding 8 either side and a border, grown by the zoom's label scale rounded up to a quarter. */
export function chipSize(label: string, scale: number): { w: number; h: number } {
  const k = Math.ceil(scale * 4) / 4;
  let n = 0;
  for (const ch of label) {
    const cp = ch.codePointAt(0)!;
    n += cp >= 0x2e80 || (cp >= 0x1100 && cp <= 0x115f) ? 2 : 1;
  }
  return { w: (n * 7.2 + 18) * k, h: 24 * k };
}
