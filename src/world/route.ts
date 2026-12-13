// How a line between two cards runs (the owner's "elbows and round corners", chosen automatically).
// Pure and cheap. In this order:
//   1. Straight, horizontal or vertical, in the middle of the overlap, when the cards overlap by
//      STRAIGHT (24) or more down (or across) their facing sides.
//   2. Otherwise an L (one bend), leaving the middle of a side and arriving square on a side of the
//      other, when every leg is at least LEG (28) long (so no route passes through either card, and a
//      pair's 8 either way never changes that); the shorter of the two Ls.
//   3. No L fits: the facing sides joined by one shape that runs continuously from a Z to straight.
//      Each end sits at the middle of the overlap (or of the gap between the cards' ranges), kept INSET
//      (8, the cards' corner radius) inside its own side; as the overlap grows to 16 the ends meet and
//      the Z's middle shrinks to nothing: the straight line. Nothing jumps; only the change to an L does.
//   4. Too close even for that Z: the line along the centres between the edges, as before.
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
/** A line's end keeps this far inside the side it attaches to (card corners are rounded to 8). */
export const INSET = 8;
/** A side shorter than this has its lines at its middle. */
const SHORT_SIDE = 22;
/** A Z needs a gap this wide between the facing sides: two legs of 12, each room for a head of 10. */
const Z_GAP = 24;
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

/** Where a line meeting a side at `v` ends: INSET inside the side's ends, or its middle when the side is short. */
function inner(v: number, start: number, length: number): number {
  return length < SHORT_SIDE ? start + length / 2 : clamp(v, start + INSET, start + length - INSET);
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
  let best: (typeof candidates)[number] | null = null;
  for (const c of candidates) if (!best || total(c.points) < total(best.points)) best = c;
  if (best) return { ...common, shape: best.shape, kind: best.kind, base: best.points, label: labelSegment(best.kind, best.points), fSide: best.fSide, sSide: best.sSide, lo: 0, hi: 0 };

  // 3. No L fits: the facing sides are joined by one shape that runs continuously from a Z to straight.
  // Each end sits at the middle of the overlap (or of the gap between the cards' ranges), kept INSET
  // inside its own side; as the overlap grows to 2 * INSET the two ends meet and the Z's middle shrinks
  // to nothing: the straight line. A pair's two lines need SLOT_MIN more to be straight side by side.
  const need = 2 * INSET + (o ? SLOT_MIN : 0);
  const facingH = (): Plan | null => {
    const mid = top + across / 2;
    const yf = inner(mid, f.y, f.h);
    const ys = inner(mid, s.y, s.h);
    if (yf === ys && across >= need) return { ...horizontal(), base: [{ x: fR, y: yf }, { x: s.x, y: yf }] };
    if (hGap < Z_GAP) return null;
    const m = fR + hGap / 2;
    const base = [{ x: fR, y: yf }, { x: m, y: yf }, { x: m, y: ys }, { x: s.x, y: ys }];
    return { ...common, shape: 'ZA', kind: 'Z', base, label: labelSegment('Z', base), fSide: 'R', sSide: 'L', lo: top, hi: top + across };
  };
  const facingV = (): Plan | null => {
    const mid = left + along / 2;
    const xf = inner(mid, f.x, f.w);
    const xs = inner(mid, s.x, s.w);
    if (xf === xs && along >= need) {
      const v = vertical();
      return { ...v, base: v.base.map((q) => ({ ...q, x: xf })) };
    }
    if (vGap < Z_GAP) return null;
    const m = down ? fB + vGap / 2 : f.y - vGap / 2;
    const base = [{ x: xf, y: fSide }, { x: xf, y: m }, { x: xs, y: m }, { x: xs, y: sSide }];
    return { ...common, shape: 'ZD', kind: 'Z', base, label: labelSegment('Z', base), fSide: vf, sSide: vs, lo: left, hi: left + along };
  };
  // The way the cards overlap more (or are further from not overlapping) first.
  const order = hGap > 0 && (vGap <= 0 || across >= along) ? [facingH, facingV] : [facingV, facingH];
  for (const way of order) {
    if ((way === facingH ? hGap : vGap) <= 0) continue;
    const p = way();
    if (p) return p;
  }

  // 4. Too close for a Z either way: the old line along the centres between the edges.
  const d = segmentBetween(f, s, o);
  return d && { ...common, shape: 'diagonal', kind: 'diagonal', base: [{ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }], label: 0, fSide: 'R', sSide: 'L', lo: 0, hi: 0 };
}

// ---- The second pass: lines sharing a side of a card each get their own point on it. ----

/** Points on one side of a card are this far apart, closer only on a short side, never closer than SLOT_MIN. */
export const SLOT = 16;
/** One of a pair of opposite lines is drawn this far to one side, the other as far to the other: half a slot. */
export const PAIR = SLOT / 2;
const SLOT_MIN = 6;
/** A moved leg keeps this far from the other card. */
const CLEAR = 12;
const pairOf = (l: LineIn) => (l.from < l.to ? `${l.from}\u0000${l.to}` : `${l.to}\u0000${l.from}`);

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
  /** Where the plan's own (unshifted) route meets the side. */
  base: number;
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
      const end: End = { i, atF, other, key, pos: 0, straight: p.kind === 'straight', base: view[0]![ax] };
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
    // Lines facing the other card (straight, or the Z that becomes straight) centre on where their own
    // routes meet the side; any others on the side's middle.
    const facing = g.ends.every((e) => plans[e.i]!.kind === 'straight' || plans[e.i]!.kind === 'Z');
    let centre = facing ? g.ends.reduce((n, e) => n + e.base, 0) / g.ends.length : start + length / 2;
    const n = g.ends.length;
    // A pair's two Zs alone on the side: as far apart as they will be once straight (see placePairs), so
    // nothing jumps when they straighten.
    const lone = n === 2 && pairOf(lines[g.ends[0]!.i]!) === pairOf(lines[g.ends[1]!.i]!) && plans[g.ends[0]!.i]!.kind === 'Z';
    const p0 = plans[g.ends[0]!.i]!;
    const spacing = n < 2 ? 0 : lone ? Math.max(SLOT_MIN, Math.min(SLOT, p0.hi - p0.lo - 2 * INSET)) : Math.max(SLOT_MIN, Math.min(SLOT, (length - 2 * INSET) / (n - 1)));
    // The whole block kept INSET inside the side (each end on its own where the block does not fit).
    const half = ((n - 1) / 2) * spacing;
    centre = start + INSET + half <= start + length - INSET - half ? clamp(centre, start + INSET + half, start + length - INSET - half) : start + length / 2;
    const at = (k: number) => inner(centre + (k - (n - 1) / 2) * spacing, start, length);
    // A line facing its other card (not one of a pair) can only end within its overlap (straight) or at
    // one point (the Z): where its place in the order puts its slot outside that, and the nearest point it
    // can reach is too close to another line's slot, it takes the place whose slot is nearest, and the
    // others keep their order round it.
    const reach = (e: End): [number, number] | null => {
      const q = plans[e.i]!;
      if ((q.kind !== 'straight' && q.kind !== 'Z') || q.o) return null;
      const wide = q.hi - q.lo >= 2 * INSET;
      return [inner(wide ? q.lo + INSET : (q.lo + q.hi) / 2, start, length), inner(wide ? q.hi - INSET : (q.lo + q.hi) / 2, start, length)];
    };
    const off = (v: number, r: [number, number]) => Math.max(0, r[0] - v, v - r[1]);
    if (n > 1)
      for (const e of [...g.ends]) {
        const r = reach(e);
        if (!r) continue;
        const k0 = g.ends.indexOf(e);
        const now = off(at(k0), r);
        // Only where, held at the nearest point it can reach, it would come too close to another line's slot.
        const held = clamp(at(k0), r[0], r[1]);
        if (now < 1e-9 || g.ends.every((x, k) => x === e || Math.abs(at(k) - held) >= SLOT_MIN)) continue;
        const rest = g.ends.filter((x) => x !== e);
        let best = g.ends.indexOf(e);
        let least = now;
        for (let k = 0; k < n; k++) {
          const d = off(at(k), r);
          if (d < least - 1e-9) [best, least] = [k, d];
        }
        g.ends.splice(0, n, ...rest.slice(0, best), e, ...rest.slice(best));
      }
    g.ends.forEach((e, k) => {
      e.pos = at(k);
      if (e.atF) ends[e.i]!.fGroup = g.ends;
      else ends[e.i]!.sGroup = g.ends;
    });
  }
  const fixed = placePairs(lines, plans, ends);
  const turns = pairTurns(lines, plans, ends);
  const built = plans.map((p, i) => (p && p.shape !== 'diagonal' ? build(p, ends[i]!.f!, ends[i]!.s!, ends[i]!.fGroup!, ends[i]!.sGroup!, fixed.get(i), turns.get(i)) : null));
  for (const g of groups.values()) apart(g.ends, plans, built);
  keepPairsApart(lines, plans, built, turns);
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
    const [min, max] = ax === 'x' ? [other.x + INSET, other.x + other.w - INSET] : [other.y + INSET, other.y + other.h - INSET];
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
 * under SLOT_MIN), both INSET inside the overlap. Chosen from the slots alone, then written back as the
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
    const g = Math.max(SLOT_MIN, Math.min(SLOT, hi - lo - 2 * INSET));
    let cmin = lo + INSET + g / 2;
    let cmax = hi - INSET - g / 2;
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
function keepPairsApart(lines: readonly LineIn[], plans: (Plan | null)[], built: ({ pts: Point[]; kind: Route['kind'] } | null)[], turns: Map<number, number>) {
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
    const E = INSET;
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
      // The order the pair's shift gives (where it gives none, as at a Z's middle with no length, the order they have).
      const dw = want.q[n]![leg.ax] - want.p[n]![leg.ax];
      // A pair of Zs' middles: in the order pairTurns gave them.
      const ti = turns.get(i);
      const tj = turns.get(j);
      const iLow = (P.shape === 'ZA' || P.shape === 'ZD') && n === 1 && ti !== undefined && tj !== undefined && ti !== tj ? ti < tj : Math.abs(dw) > 1e-9 ? dw > 0 : vi <= vj;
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

/**
 * Where each of a pair of Zs turns, from the Zs' shared middle: the line further along the way the Zs
 * step turns first, the other last, so the two never cross; by half of how far each lies from the pair's
 * centre line. Measured from the pair's own centre, not from the plan, so it changes smoothly. Index → move.
 */
function pairTurns(lines: readonly LineIn[], plans: (Plan | null)[], ends: { f?: End; s?: End }[]): Map<number, number> {
  const seen = new Map<string, number>();
  const out = new Map<number, number>();
  plans.forEach((P, i) => {
    if (!P || P.kind !== 'Z' || !P.o) return;
    const k = pairOf(lines[i]!);
    const j = seen.get(k);
    if (j === undefined) return void seen.set(k, i);
    if (plans[j]!.kind !== 'Z' || plans[j]!.shape !== P.shape) return;
    const [ei, ej] = [ends[i]!, ends[j]!];
    const c0 = (ei.f!.pos + ej.f!.pos) / 2;
    const c1 = (ei.s!.pos + ej.s!.pos) / 2;
    const step = Math.sign(c1 - c0);
    for (const [n, e] of [[i, ei], [j, ej]] as const) out.set(n, -step * ((e.f!.pos - c0 + (e.s!.pos - c1)) / 2));
  });
  return out;
}

/** The plan's route through its slotted ends (a pair's straight line at its `fixed` coordinate; a pair's Z turning `turn` from its middle). */
function build(p: Plan, F: End, S: End, fGroup: End[], sGroup: End[], fixed?: number, turn?: number): { pts: Point[]; kind: Route['kind']; label: number } {
  const { f, s, down } = p;
  const fR = f.x + f.w;
  const fB = f.y + f.h;
  const sB = s.y + s.h;
  const ys = (r: Rect, v: number) => inner(v, r.y, r.h);
  const xs = (r: Rect, v: number) => inner(v, r.x, r.w);
  const kind = p.kind;
  const label = p.label;
  if (p.shape === 'LA') {
    let y = ys(f, F.pos);
    y = down ? Math.min(y, s.y - CLEAR) : Math.max(y, sB + CLEAR);
    const x = Math.max(xs(s, S.pos), fR + CLEAR);
    return { pts: [{ x: fR, y }, { x, y }, { x, y: p.base[2]!.y }], kind, label };
  }
  if (p.shape === 'LU') {
    const x = Math.min(xs(f, F.pos), s.x - CLEAR);
    let y = ys(s, S.pos);
    y = down ? Math.max(y, fB + CLEAR) : Math.min(y, f.y - CLEAR);
    return { pts: [{ x, y: p.base[0]!.y }, { x, y }, { x: s.x, y }], kind, label };
  }
  // Facing sides: straight, or the Z that becomes straight as the overlap grows. A coordinate `c` is
  // chosen in the overlap (kept INSET inside it; its middle when it is too thin), and each end goes as
  // near to it as its own side allows: the same coordinate for both while the overlap is wide enough.
  const across = p.shape === 'H' || p.shape === 'ZA';
  const first = p.base[0]!;
  const last = p.base[p.base.length - 1]!;
  const at = (c: number): [number, number] => (across ? [ys(f, c), ys(s, c)] : [xs(f, c), xs(s, c)]);
  const wide = p.hi - p.lo >= 2 * INSET;
  const lo = wide ? p.lo + INSET : (p.lo + p.hi) / 2;
  const hi = wide ? p.hi - INSET : (p.lo + p.hi) / 2;
  let e: [number, number];
  if (fixed !== undefined) e = [fixed, fixed];
  else if (turn !== undefined) e = [F.pos, S.pos]; // a pair's Zs, placed together on each side
  else if (fGroup.length === 1 && sGroup.length === 1) e = at(clamp((p.lo + p.hi) / 2, lo, hi));
  else {
    const free = (group: End[], me: End, v: number) => group.every((o) => o === me || Math.abs(o.pos - v) >= SLOT_MIN);
    const ok = (c: number) => {
      const [a, b] = at(c);
      return free(fGroup, F, a) && free(sGroup, S, b);
    };
    const tries = fGroup.length >= sGroup.length ? [F.pos, S.pos] : [S.pos, F.pos];
    // The busier end's slot, clamped into the overlap, if that is clear of both ends' other slots, else the
    // other end's. Clamping is refused where another straight line on these sides would clamp to the same edge.
    const clash = (raw: number) =>
      [...fGroup, ...sGroup].some((o) => o !== F && o !== S && o.straight && (raw > hi ? o.pos > hi : raw < lo ? o.pos < lo : false));
    let c = tries.map((t) => [clamp(t, lo, hi), t] as const).find(([t, raw]) => ok(t) && !clash(raw))?.[0];
    // Else the clear coordinate inside the overlap nearest the busier end's slot, a unit at a time.
    const from = clamp(tries[0]!, lo, hi);
    for (let d = 1; c === undefined && d <= hi - lo; d++) c = [from - d, from + d].find((t) => t >= lo && t <= hi && ok(t));
    // With no coordinate clear of the others, the busier end's (it may come closer than SLOT_MIN to another
    // line's point): a jump to the slots would be worse.
    e = at(c ?? from);
  }
  const [e0, e1] = e;
  if (e0 === e1) {
    const pts = across ? [{ x: fR, y: e0 }, { x: s.x, y: e0 }] : [{ x: e0, y: first.y }, { x: e0, y: last.y }];
    return { pts, kind: 'straight', label: 0 };
  }
  // The Z's middle half-way across the gap, moved by half its ends' moves from the plan's (a pair's by `turn`).
  const sign = down ? -1 : 1;
  const half = across ? (fR + s.x) / 2 : (first.y + last.y) / 2;
  const moved = turn ?? (sign * (across ? e0 - first.y + (e1 - last.y) : e0 - first.x + (e1 - last.x))) / 2;
  const [near, far] = across ? [fR + CLEAR, s.x - CLEAR] : down ? [fB + CLEAR, s.y - CLEAR] : [sB + CLEAR, f.y - CLEAR];
  const m = near <= far ? clamp(half + moved, near, far) : half;
  const pts = across
    ? [{ x: fR, y: e0 }, { x: m, y: e0 }, { x: m, y: e1 }, { x: s.x, y: e1 }]
    : [{ x: e0, y: first.y }, { x: e0, y: m }, { x: e1, y: m }, { x: e1, y: last.y }];
  return { pts, kind: 'Z', label: labelSegment('Z', pts) };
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
    const room = (it.route.radius || 4) + 2 + reach;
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
