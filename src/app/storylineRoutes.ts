// How each storyline's line runs on the storyline board (Plotris storylines; spec "Lines"): through
// its happenings in column order, then cell order (storylineRun). Pure and cheap; the board measures
// its cards and its table's columns and rows, and draws what this returns. The lines are decoration:
// every card also names its storylines in words.
// A line keeps to the gutters, so it never runs under a card it is not on:
//   - Upright runs go in the gutter between two columns (or the one right of the last column).
//   - Level runs go along the edge between two rows, below the cells' Add buttons and above the next
//     row's cards; never through the middle of a cell, which may hold other cards.
//   - Two cards side by side in neighbouring columns: out sideways, along the gutter, and in sideways
//     (a straight line when they are level).
//   - To a card two or more columns on: out to the gutter, along the edge of the row it leaves, and
//     down the gutter before the card it goes to.
//   - Two cards next to each other in one cell: from the bottom of the upper to the top of the lower.
//     Two cards of one column with anything between them: out to the gutter right of the column and
//     back in from the right, a bracket.
// A card on several storylines takes each line at its own height (its home storyline in the middle,
// the others either side). Lines sharing a gutter or an edge for some of their length each take
// their own lane in it, spaced to fit, so lines of different storylines do not lie on top of each
// other.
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

/** The space between two lines on one card. */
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

/** The board's table: each column's left and right edge, and each storyline row's top and bottom, in board coordinates. */
export interface BoardGrid {
  columns: ReadonlyMap<string, { left: number; right: number }>;
  rows: ReadonlyMap<string, { top: number; bottom: number }>;
}

/** The most room between two lanes in a gutter or along an edge. */
export const GUTTER_LANE = 5;
/** How far a row's edge lane may stray from the edge into a cell's padding, at most. */
const EDGE_PAD = 8;

/** A run along a gutter (upright) or a row edge (level), waiting for its lane. */
interface Run {
  /** `g<i>` for the gutter right of column i, `e<i>` for the top edge of row i (i = rows for the last row's bottom). */
  band: string;
  from: number;
  to: number;
  storyline: number;
  lane: number;
}

type Plan =
  /** Straight, or with a jog: two cards next to each other in one cell, or level in neighbouring columns. */
  | { kind: 'cell'; xa: number; ya: number; xb: number; yb: number }
  | { kind: 'next'; xa: number; ya: number; gutter: Run; xb: number; yb: number }
  | { kind: 'bracket'; xa: number; ya: number; gutter: Run; xb: number; yb: number }
  | { kind: 'far'; xa: number; ya: number; out: Run; edge: Run; back: Run; xb: number; yb: number };

/** Gives each run in one band the lowest lane free along its length (runs of one storyline may share). */
function assignLanes(runs: Run[]): number {
  const ends: { to: number; storyline: number }[] = [];
  const gap = 2 * CORNER;
  for (const r of [...runs].sort((a, b) => a.from - b.from || a.storyline - b.storyline || a.to - b.to)) {
    let lane = ends.findIndex((e) => e.storyline === r.storyline || e.to + gap <= r.from);
    if (lane < 0) lane = ends.push({ to: r.to, storyline: r.storyline }) - 1;
    else ends[lane] = { to: Math.max(ends[lane]!.to, r.to), storyline: r.storyline };
    r.lane = lane;
  }
  return ends.length;
}

/** Every storyline's line on the board, from the cards' boxes and the table's grid (both in the board's own coordinates). Cards not measured are left out. */
export function storylineRoutes(plot: Plot, boxes: ReadonlyMap<string, CardBox>, grid: BoardGrid): StorylinePath[] {
  const colIndex = new Map(plot.columns.map((c, i) => [c.id, i]));
  const rowIndex = new Map(plot.storylines.map((s, i) => [s.id, i]));
  const cols = plot.columns.map((c) => grid.columns.get(c.id));
  const rows = plot.storylines.map((s) => grid.rows.get(s.id));
  // The cards' outer edges in each column and row, so lanes keep off them.
  const colRight = cols.map(() => -Infinity);
  const colLeft = cols.map(() => Infinity);
  const rowTop = rows.map(() => Infinity);
  const rowBottom = rows.map(() => -Infinity);
  for (const h of plot.happenings.values()) {
    const b = boxes.get(h.id);
    const c = colIndex.get(h.columnId);
    const r = rowIndex.get(h.home);
    if (!b || c === undefined || r === undefined) continue;
    colRight[c] = Math.max(colRight[c]!, b.x + b.w);
    colLeft[c] = Math.min(colLeft[c]!, b.x);
    rowTop[r] = Math.min(rowTop[r]!, b.y);
    rowBottom[r] = Math.max(rowBottom[r]!, b.y + b.h);
  }
  /** The span of gutter i (right of column i): from the cards of column i to those of the next. */
  const gutterSpan = (i: number): [number, number] => {
    const edge = cols[i]!.right;
    const lo = Math.max(edge - 2 * EDGE_PAD, Number.isFinite(colRight[i]!) ? colRight[i]! : -Infinity);
    const next = cols[i + 1] ? (Number.isFinite(colLeft[i + 1]!) ? colLeft[i + 1]! : edge + 2 * EDGE_PAD) : edge;
    return [lo + 2, Math.min(next, edge + 2 * EDGE_PAD) - 2];
  };
  /** The span of edge i (the top of row i; rows.length for the last row's bottom). */
  const edgeSpan = (i: number): [number, number] => {
    const y = i < rows.length ? rows[i]!.top : rows[rows.length - 1]!.bottom;
    const lo = i > 0 ? Math.max(y - EDGE_PAD, rowBottom[i - 1]!) : y;
    const hi = i < rows.length ? Math.min(y + EDGE_PAD, rowTop[i]!) : y;
    return [lo + 1, hi - 1];
  };
  const edgeY = (i: number) => (i < rows.length ? rows[i]!.top : rows[rows.length - 1]!.bottom);

  const runs: Run[] = [];
  const run = (band: string, a: number, b: number, storyline: number): Run => {
    const r = { band, from: Math.min(a, b), to: Math.max(a, b), storyline, lane: 0 };
    runs.push(r);
    return r;
  };
  const planned: { key: string; storylineId: string; colour: StorylineColour; plan: Plan }[] = [];

  plot.storylines.forEach((s, row) => {
    const line = storylineRun(plot, s.id).filter((h) => boxes.has(h.id) && grid.columns.has(h.columnId) && grid.rows.has(h.home));
    for (let i = 1; i < line.length; i++) {
      const from = line[i - 1]!;
      const to = line[i]!;
      const a = boxes.get(from.id)!;
      const b = boxes.get(to.id)!;
      const ca = colIndex.get(from.columnId)!;
      const cb = colIndex.get(to.columnId)!;
      const laneA = laneOffset(from.storylines.indexOf(s.id));
      const laneB = laneOffset(to.storylines.indexOf(s.id));
      const ya = clamp(a.y + a.h / 2 + laneA, a.y + 4, a.y + a.h - 4);
      const yb = clamp(b.y + b.h / 2 + laneB, b.y + 4, b.y + b.h - 4);
      let plan: Plan;
      if (ca === cb) {
        const down = b.y >= a.y;
        const [top, bottom] = down ? [a.y + a.h, b.y] : [b.y + b.h, a.y];
        const between = [...boxes].some(
          ([id, o]) => id !== from.id && id !== to.id && o.x < a.x + a.w && o.x + o.w > a.x && o.y + o.h > top && o.y < bottom,
        );
        if (from.home === to.home && !between) {
          plan = {
            kind: 'cell',
            xa: clamp(a.x + a.w / 2 + laneA, a.x + 4, a.x + a.w - 4),
            ya: down ? a.y + a.h : a.y,
            xb: clamp(b.x + b.w / 2 + laneB, b.x + 4, b.x + b.w - 4),
            yb: down ? b.y : b.y + b.h,
          };
        } else {
          plan = { kind: 'bracket', xa: a.x + a.w, ya, gutter: run(`g${ca}`, ya, yb, row), xb: b.x + b.w, yb };
        }
      } else if (cb === ca + 1 && Math.abs(ya - yb) < 0.5) {
        plan = { kind: 'cell', xa: a.x + a.w, ya, xb: b.x, yb };
      } else if (cb === ca + 1) {
        plan = { kind: 'next', xa: a.x + a.w, ya, gutter: run(`g${ca}`, ya, yb, row), xb: b.x, yb };
      } else {
        const ra = rowIndex.get(from.home)!;
        const rb = rowIndex.get(to.home)!;
        const edge = rb < ra ? ra : ra + 1;
        const ey = edgeY(edge);
        plan = {
          kind: 'far',
          xa: a.x + a.w,
          ya,
          out: run(`g${ca}`, ya, ey, row),
          edge: run(`e${edge}`, cols[ca]!.right, cols[cb - 1]!.right, row),
          back: run(`g${cb - 1}`, ey, yb, row),
          xb: b.x,
          yb,
        };
      }
      planned.push({ key: `${s.id}:${from.id}>${to.id}`, storylineId: s.id, colour: s.colour, plan });
    }
  });

  // Each band's lanes, spread evenly about its middle, as far apart as fit (at most GUTTER_LANE).
  const bands = new Map<string, Run[]>();
  for (const r of runs) bands.set(r.band, [...(bands.get(r.band) ?? []), r]);
  const at = new Map<Run, number>();
  for (const [band, list] of bands) {
    const count = assignLanes(list);
    const i = Number(band.slice(1));
    const [lo, hi] = band[0] === 'g' ? gutterSpan(i) : edgeSpan(i);
    const step = count > 1 ? Math.max(0, Math.min(GUTTER_LANE, (hi - lo) / (count - 1))) : 0;
    const mid = (lo + hi) / 2;
    for (const r of list) at.set(r, mid + (r.lane - (count - 1) / 2) * step);
  }

  return planned.map(({ key, storylineId, colour, plan }) => {
    let points: Point[];
    switch (plan.kind) {
      case 'cell': {
        const { xa, ya, xb, yb } = plan;
        const midY = (ya + yb) / 2;
        points = Math.abs(xa - xb) < 0.5 || Math.abs(ya - yb) < 0.5 ? [{ x: xa, y: ya }, { x: xb, y: yb }] : [{ x: xa, y: ya }, { x: xa, y: midY }, { x: xb, y: midY }, { x: xb, y: yb }];
        break;
      }
      case 'next':
      case 'bracket': {
        const { xa, ya, xb, yb } = plan;
        const gx = at.get(plan.gutter)!;
        points = [{ x: xa, y: ya }, { x: gx, y: ya }, { x: gx, y: yb }, { x: xb, y: yb }];
        break;
      }
      case 'far': {
        const { xa, ya, xb, yb } = plan;
        const g1 = at.get(plan.out)!;
        const ey = at.get(plan.edge)!;
        const g2 = at.get(plan.back)!;
        points = [{ x: xa, y: ya }, { x: g1, y: ya }, { x: g1, y: ey }, { x: g2, y: ey }, { x: g2, y: yb }, { x: xb, y: yb }];
        break;
      }
    }
    return { key, storylineId, colour, points, d: roundedPath(points) };
  });
}
