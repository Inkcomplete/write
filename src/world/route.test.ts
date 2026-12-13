// How a line between two cards runs (the owner's "elbows and round corners"): straight when the cards
// face each other, otherwise with one or two bends, the corners rounded; a pair of opposite lines
// running parallel; where the label goes; and that a route never enters either of its cards.
import { describe, expect, it } from 'vitest';
import { cornerRadii, labelPoint, placeLabels, routeBetween, routeLines, routePath, type Route } from './route';
import { distanceToRoute, type Point } from './geometry';
import type { Rect } from './types';

const a: Rect = { x: 0, y: 0, w: 260, h: 100 };
const at = (x: number, y: number, w = 260, h = 100): Rect => ({ x, y, w, h });
const pts = (r: Route | null) => r!.points.map((p) => [p.x, p.y]);
const segments = (p: readonly Point[]) => p.slice(1).map((q, i) => [p[i]!, q] as const);

describe('routeBetween: straight when the cards face each other', () => {
  it('side by side and level: one horizontal line in the middle of their overlap', () => {
    expect(routeBetween(a, at(400, 0), 0)).toMatchObject({ kind: 'straight', radius: 0, label: 0 });
    expect(pts(routeBetween(a, at(400, 0), 0))).toEqual([[260, 50], [400, 50]]);
    // Not quite level, but overlapping by 60: still straight, at the middle of the overlap (40 to 100).
    expect(pts(routeBetween(a, at(400, 40), 0))).toEqual([[260, 70], [400, 70]]);
    // The other way: from the right-hand card's left side to the left-hand card's right side.
    expect(pts(routeBetween(at(400, 40), a, 0))).toEqual([[400, 70], [260, 70]]);
  });

  it('one above the other: one vertical line in the middle of their overlap', () => {
    expect(pts(routeBetween(a, at(0, 300), 0))).toEqual([[130, 100], [130, 300]]);
    expect(pts(routeBetween(a, at(100, 300), 0))).toEqual([[180, 100], [180, 300]]);
    expect(pts(routeBetween(at(100, 300), a, 0))).toEqual([[180, 300], [180, 100]]);
  });

  it('overlapping by 24 is straight; by 23 it bends', () => {
    expect(routeBetween(a, at(400, 76), 0)!.kind).toBe('straight');
    expect(routeBetween(a, at(400, 77), 0)!.kind).not.toBe('straight');
  });
});

describe('routeBetween: elbows otherwise', () => {
  // A card in the middle and one in each quarter round it, 600 across and 400 down from it.
  const mid = at(1000, 1000);
  it('below right: out of the right side, along, then down into the top', () => {
    expect(routeBetween(mid, at(1600, 1400), 0)).toMatchObject({ kind: 'L', radius: 10 });
    expect(pts(routeBetween(mid, at(1600, 1400), 0))).toEqual([[1260, 1050], [1730, 1050], [1730, 1400]]);
  });
  it('above right: out of the right side, along, then up into the bottom', () => {
    expect(pts(routeBetween(mid, at(1600, 600), 0))).toEqual([[1260, 1050], [1730, 1050], [1730, 700]]);
  });
  it('below left: down out of the bottom, then along into the right side (the same route as from there, turned round)', () => {
    expect(pts(routeBetween(mid, at(400, 1400), 0))).toEqual([[1130, 1100], [1130, 1450], [660, 1450]]);
    expect(pts(routeBetween(at(400, 1400), mid, 0))).toEqual([[660, 1450], [1130, 1450], [1130, 1100]]);
  });
  it('above left: up out of the top, then along into the right side', () => {
    expect(pts(routeBetween(mid, at(400, 600), 0))).toEqual([[1130, 1000], [1130, 650], [660, 650]]);
  });

  it('one bend (an L) is chosen over two (a Z) when the L fits', () => {
    // Overlapping by 10 only; both an L and a Z would fit.
    const r = routeBetween(a, at(400, 90), 0)!;
    expect(r.kind).toBe('L');
    expect(pts(r)).toEqual([[260, 50], [530, 50], [530, 90]]);
  });

  it('two short cards nearly level: a Z between the facing sides, its middle half-way across the gap', () => {
    const r = routeBetween(at(0, 0, 260, 60), at(400, 50, 260, 60), 0)!;
    expect(r).toMatchObject({ kind: 'Z', radius: 10 });
    expect(pts(r)).toEqual([[260, 30], [330, 30], [330, 80], [400, 80]]);
    // And one above the other, nearly in line: the middle half-way down the gap.
    const v = routeBetween(at(0, 0, 60, 60), at(50, 300, 60, 60), 0)!;
    expect(pts(v)).toEqual([[30, 60], [30, 180], [80, 180], [80, 300]]);
  });

  it('too close for an elbow and not facing: today’s line between the edges along the centres', () => {
    // Overlapping by 23 down the side, 10 apart: no elbow fits, but a horizontal line still does.
    const r = routeBetween(a, at(270, 77), 0)!;
    expect(r.kind).toBe('straight');
    expect(pts(r)).toEqual([[260, 88.5], [270, 88.5]]);
    // Two short cards corner to corner: no straight and no elbow fits.
    const d = routeBetween(at(0, 0, 260, 40), at(270, 45, 260, 40), 0)!;
    expect(d).toMatchObject({ kind: 'diagonal', radius: 0 });
    expect(pts(d)).toEqual([[250, 40], [280, 45]]);
  });

  it('overlapping cards have no line, and nothing is NaN', () => {
    expect(routeBetween(a, at(150, 50), 0)).toBeNull();
    expect(routeBetween(a, a, 8)).toBeNull();
    expect(routeBetween(a, at(260, 100), 0)).toBeNull(); // corners touching
    expect(routeBetween(at(0, 0, 0, 0), at(0, 0, 0, 0), 0)).toBeNull();
  });
});

describe('routeBetween: always the same, changing only at its thresholds', () => {
  it('the same cards give the same route', () => {
    expect(routeBetween(at(10, 20), at(510, 333), 8)).toEqual(routeBetween(at(10, 20), at(510, 333), 8));
  });
  it('a 1-unit move away from a threshold keeps the shape', () => {
    // Straight at an overlap of 25, and of 26.
    expect(routeBetween(a, at(400, 75), 0)!.kind).toBe('straight');
    expect(routeBetween(a, at(400, 74), 0)!.kind).toBe('straight');
    // The L leaves the right side while the target's top is 28 or more below the middle of its side.
    const ok = routeBetween(at(0, 0, 260, 60), at(400, 58, 260, 60), 0)!;
    const more = routeBetween(at(0, 0, 260, 60), at(400, 59, 260, 60), 0)!;
    expect(ok.kind).toBe('L');
    expect(more.kind).toBe('L');
    expect(routeBetween(at(0, 0, 260, 60), at(400, 57, 260, 60), 0)!.kind).toBe('Z');
    expect(routeBetween(at(0, 0, 260, 60), at(400, 56, 260, 60), 0)!.kind).toBe('Z');
  });
});

describe('a pair of opposite lines', () => {
  it('runs parallel, 16 apart, the shapes the same and turned round', () => {
    const b = at(600, 400);
    const there = routeBetween(a, b, 8)!;
    const back = routeBetween(b, a, -8)!;
    expect(there.kind).toBe('L');
    expect(back.kind).toBe('L');
    // Out of a's right side 8 below its middle, the bend shifted by 8 both ways, into b's top 8 left of its middle.
    expect(pts(there)).toEqual([[260, 58], [722, 58], [722, 400]]);
    expect(pts(back)).toEqual([[738, 400], [738, 42], [260, 42]]);
  });

  it('straight ones too: horizontal, 8 either side of the middle of the overlap', () => {
    expect(pts(routeBetween(a, at(400, 0), 8))).toEqual([[260, 58], [400, 58]]);
    expect(pts(routeBetween(at(400, 0), a, -8))).toEqual([[400, 42], [260, 42]]);
  });
});

/** Whether a point lies strictly inside a rectangle (more than 0.01 inside every side). */
const inside = (p: Point, r: Rect) => p.x > r.x + 0.01 && p.x < r.x + r.w - 0.01 && p.y > r.y + 0.01 && p.y < r.y + r.h - 0.01;

describe('over a grid of placements, the three widths and three heights', () => {
  const widths = [180, 260, 380];
  const heights = [60, 120, 240];
  const placements: [Rect, Rect][] = [];
  for (const wa of widths)
    for (const wb of widths)
      for (const h of heights)
        for (let dx = -900; dx <= 900; dx += 53)
          for (let dy = -700; dy <= 700; dy += 47) placements.push([{ x: 0, y: 0, w: wa, h: 100 }, { x: dx, y: dy, w: wb, h }]);

  it('a route never enters either card, stays within the two cards’ bounds, and is axis-aligned unless diagonal', () => {
    let routes = 0;
    for (const [p, q] of placements)
      for (const o of [0, 8, -8]) {
        const r = routeBetween(p, q, o);
        if (!r) continue;
        routes++;
        const box = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), r: Math.max(p.x + p.w, q.x + q.w), b: Math.max(p.y + p.h, q.y + q.h) };
        for (const pt of r.points) {
          expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBe(true);
          expect(pt.x >= box.x - 0.001 && pt.x <= box.r + 0.001 && pt.y >= box.y - 0.001 && pt.y <= box.b + 0.001).toBe(true);
        }
        for (const [s, e] of segments(r.points)) {
          if (r.kind !== 'diagonal') expect(s.x === e.x || s.y === e.y).toBe(true);
          for (let t = 0; t <= 1; t += 0.05) {
            const m = { x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t };
            if (inside(m, p) || inside(m, q)) throw new Error(`${JSON.stringify([p, q, o, r])} enters a card at ${JSON.stringify(m)}`);
          }
        }
      }
    expect(routes).toBeGreaterThan(20000);
  });

  it('the two lines of a pair never lie on each other anywhere', () => {
    for (const [p, q] of placements) {
      const there = routeBetween(p, q, 8);
      const back = routeBetween(q, p, -8);
      expect(!!there).toBe(!!back);
      if (!there || !back) continue;
      expect(back.kind).toBe(there.kind);
      for (const [s, e] of segments(there.points))
        for (let t = 0; t <= 1; t += 0.1) {
          const d = distanceToRoute({ x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t }, back.points);
          if (d < 15.9) throw new Error(`${JSON.stringify([p, q, there, back])} only ${d} apart`);
        }
    }
  });
});

describe('corners', () => {
  it('are rounded with a radius of 10, at most half the shorter segment beside them, and not at all beside a segment under 2', () => {
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 10)).toEqual([10]);
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 12 }], 10)).toEqual([6]);
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 1.5 }, { x: 200, y: 1.5 }], 10)).toEqual([0, 0]);
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10)).toEqual([]);
  });

  it('the path: straight to each corner, a curve round it, and the end drawn short of the tip when asked', () => {
    const l: Route = { kind: 'L', radius: 10, label: 0, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] };
    expect(routePath(l)).toBe('M0 0 L90 0 Q100 0 100 10 L100 100');
    expect(routePath(l, 5)).toBe('M0 0 L90 0 Q100 0 100 10 L100 95');
    expect(routePath({ kind: 'straight', radius: 0, label: 0, points: [{ x: 260, y: 50 }, { x: 400, y: 50 }] }, 5)).toBe('M260 50 L395 50');
  });
});

describe('the label', () => {
  it('sits at the middle of the longest segment; of a Z, the middle one when it is 64 or longer', () => {
    // An L of 270 then 40: on the first.
    const l = routeBetween(a, at(400, 90), 0)!;
    expect(labelPoint(l)).toEqual({ point: { x: 395, y: 50 }, horizontal: true });
    // A Z whose middle is 67: on the middle, though the others are 70.
    const z = routeBetween(a, at(400, 77, 260, 80), 0)!;
    expect(pts(z)).toEqual([[260, 50], [330, 50], [330, 117], [400, 117]]);
    expect(labelPoint(z)).toEqual({ point: { x: 330, y: 83.5 }, horizontal: false });
    // A Z whose middle is 50: a label there would cover its corners, so on the longest, the first of equals.
    const short = routeBetween(at(0, 0, 260, 60), at(400, 50, 260, 60), 0)!;
    expect(short.kind).toBe('Z');
    expect(labelPoint(short)).toEqual({ point: { x: 295, y: 30 }, horizontal: true });
  });

  it('of a pair, on the same segment of each, whatever the shift does to their lengths', () => {
    const b = at(600, 400);
    const there = routeBetween(a, b, 8)!;
    const back = routeBetween(b, a, -8)!;
    expect(labelPoint(there)).toEqual({ point: { x: 491, y: 58 }, horizontal: true });
    expect(labelPoint(back)).toEqual({ point: { x: 499, y: 42 }, horizontal: true });
  });
});

// ---- Spread round: lines sharing a side of a card each get their own point on it. ----

type In = { key: string; from: string; to: string; a: Rect; b: Rect; offset: number };
/** The board's lines as routeLines takes them: cards by id, pairs at ±8 (from < to: +8) as the Board gives them. */
function board(cards: Record<string, Rect>, links: [string, string][]): In[] {
  const keys = new Set(links.map(([f, t]) => `${f}>${t}`));
  return links.map(([from, to]) => ({ key: `${from}>${to}`, from, to, a: cards[from]!, b: cards[to]!, offset: keys.has(`${to}>${from}`) ? (from < to ? 8 : -8) : 0 }));
}
const routed = (cards: Record<string, Rect>, links: [string, string][]) => routeLines(board(cards, links));

describe('routeLines: lines sharing a side are spread along it', () => {
  it('a card with one line on a side is drawn exactly as before, and so is a pair alone', () => {
    const cards = { a: at(0, 0), b: at(600, 400), c: at(0, 300) };
    const r = routed(cards, [['a', 'b'], ['b', 'a'], ['a', 'c']]);
    expect(r.get('a>b')).toEqual(routeBetween(cards.a, cards.b, 8));
    expect(r.get('b>a')).toEqual(routeBetween(cards.b, cards.a, -8));
    expect(r.get('a>c')).toEqual(routeBetween(cards.a, cards.c, 0));
  });

  it('three lines out of one right side: 16 apart, the one turning up on top, the straight one in the middle, the one turning down below', () => {
    const r = routed({ a: at(0, 0), b: at(500, -300), c: at(500, 0), d: at(500, 300) }, [['a', 'd'], ['a', 'c'], ['a', 'b']]);
    expect(pts(r.get('a>b')!)).toEqual([[260, 34], [630, 34], [630, -200]]);
    expect(pts(r.get('a>c')!)).toEqual([[260, 50], [500, 50]]);
    expect(pts(r.get('a>d')!)).toEqual([[260, 66], [630, 66], [630, 300]]);
  });

  it('the owner’s board: the line to Salt leaves above the Z to Mages, and runs down beside Mages’ own line into Salt, not on it', () => {
    const cards = { e: at(520, 80, 260, 42), m: at(960, 120, 260, 42), s: at(960, 460, 260, 105) };
    const r = routed(cards, [['e', 'm'], ['e', 's'], ['m', 's']]);
    expect(pts(r.get('e>s')!)).toEqual([[780, 93], [1082, 93], [1082, 460]]);
    expect(pts(r.get('e>m')!)).toEqual([[780, 109], [866, 109], [866, 141], [960, 141]]);
    expect(pts(r.get('m>s')!)).toEqual([[1098, 162], [1098, 460]]);
  });

  it('a straight line stays straight when slots move its ends: at the slot of the busier end, inside the overlap', () => {
    const r = routed({ a: at(0, 0), b: at(400, 0), c: at(400, 300) }, [['a', 'b'], ['a', 'c']]);
    expect(pts(r.get('a>b')!)).toEqual([[260, 42], [400, 42]]);
    expect(pts(r.get('a>c')!)).toEqual([[260, 58], [530, 58], [530, 300]]);
  });

  it('is the same for the same board, whatever order the lines come in', () => {
    const cards = { a: at(0, 0), b: at(500, -300), c: at(500, 0), d: at(500, 300), e: at(-600, 20) };
    const links: [string, string][] = [['a', 'b'], ['c', 'a'], ['a', 'd'], ['e', 'a'], ['a', 'e']];
    const one = routed(cards, links);
    const two = routed(cards, [...links].reverse());
    for (const [k, v] of one) expect(two.get(k)).toEqual(v);
  });
});

/** The longest stretch two routes share (collinear and overlapping), counting only what lies within `near` of `card`. */
function sharedNear(p: readonly Point[], q: readonly Point[], card: Rect, near: number): number {
  const box = { x0: card.x - near, y0: card.y - near, x1: card.x + card.w + near, y1: card.y + card.h + near };
  let most = 0;
  for (const [s, e] of segments(p))
    for (const [u, v] of segments(q)) {
      const flat = s.y === e.y && u.y === v.y && Math.abs(s.y - u.y) < 0.5;
      const tall = s.x === e.x && u.x === v.x && Math.abs(s.x - u.x) < 0.5;
      if (!flat && !tall) continue;
      const c = flat ? s.y : s.x;
      if (flat ? c < box.y0 || c > box.y1 : c < box.x0 || c > box.x1) continue;
      const [lo0, hi0] = flat ? [box.x0, box.x1] : [box.y0, box.y1];
      const a0 = Math.max(Math.min(flat ? s.x : s.y, flat ? e.x : e.y), Math.min(flat ? u.x : u.y, flat ? v.x : v.y), lo0);
      const a1 = Math.min(Math.max(flat ? s.x : s.y, flat ? e.x : e.y), Math.max(flat ? u.x : u.y, flat ? v.x : v.y), hi0);
      most = Math.max(most, a1 - a0);
    }
  return most;
}

describe('routeLines over fan-outs', () => {
  const boards: { cards: Record<string, Rect>; links: [string, string][] }[] = [];
  // One card linked to 2 to 6 others on the same side (right, left, below), out and in.
  for (const h of [60, 100, 200])
    for (const n of [2, 3, 4, 5, 6])
      for (const step of [90, 130, 250])
        for (const dist of [380, 700])
          for (const dir of ['right', 'left', 'down'] as const)
            for (const inward of [false, true]) {
              const cards: Record<string, Rect> = { a: at(0, 0, 260, h) };
              const links: [string, string][] = [];
              for (let i = 0; i < n; i++) {
                const along = (i - (n - 1) / 2) * step;
                const id = `t${i}`;
                cards[id] = dir === 'right' ? at(dist, along, 260, 60) : dir === 'left' ? at(-dist, along, 260, 60) : at(along * 2.2, dist, 260, 60);
                links.push(inward && i % 2 ? [id, 'a'] : ['a', id]);
              }
              boards.push({ cards, links });
            }
  // Two cards both linked to a third.
  for (let dx = -900; dx <= 900; dx += 150)
    for (let dy = -600; dy <= 600; dy += 120)
      for (const bx of [420, -500])
        boards.push({ cards: { c: at(0, 0), a: at(dx, dy, 260, 80), b: at(dx + bx, dy + 60, 260, 80) }, links: [['a', 'c'], ['b', 'c'], ['c', 'a']] });

  it('two lines never share more than 10 of a stretch within 40 of a card they both touch, and no line enters its own cards', () => {
    let checked = 0;
    for (const { cards, links } of boards) {
      const r = routed(cards, links);
      const ins = board(cards, links);
      for (const l of ins) {
        const route = r.get(l.key);
        if (!route) continue;
        for (const [s, e] of segments(route.points))
          for (let t = 0.02; t < 1; t += 0.04) {
            const m = { x: s.x + (e.x - s.x) * t, y: s.y + (e.y - s.y) * t };
            if (inside(m, l.a) || inside(m, l.b)) throw new Error(`${l.key} enters its card: ${JSON.stringify({ cards, links })}`);
          }
      }
      for (let i = 0; i < ins.length; i++)
        for (let j = i + 1; j < ins.length; j++) {
          const p = ins[i]!;
          const q = ins[j]!;
          const shared = [p.from, p.to].filter((c) => c === q.from || c === q.to);
          const rp = r.get(p.key);
          const rq = r.get(q.key);
          if (!rp || !rq) continue;
          for (const c of shared) {
            checked++;
            const d = sharedNear(rp.points, rq.points, cards[c]!, 40);
            if (d > 10) throw new Error(`${p.key} and ${q.key} share ${d} near ${c}: ${JSON.stringify({ cards, links, rp, rq })}`);
          }
        }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('a pair alone is drawn as before over a grid of placements', () => {
    for (let dx = -900; dx <= 900; dx += 61)
      for (let dy = -700; dy <= 700; dy += 53) {
        const cards = { a: at(0, 0), b: at(dx, dy, 180, 120) };
        const r = routed(cards, [['a', 'b'], ['b', 'a']]);
        expect(r.get('a>b') ?? null).toEqual(routeBetween(cards.a, cards.b, 8));
        expect(r.get('b>a') ?? null).toEqual(routeBetween(cards.b, cards.a, -8));
      }
  });
});

describe('placeLabels', () => {
  const box = (p: Point, w: number, h: number) => ({ x0: p.x - w / 2, y0: p.y - h / 2, x1: p.x + w / 2, y1: p.y + h / 2 });
  it('labels of lines leaving the same side never overlap: one moves along its segment', () => {
    const r = routed({ a: at(0, 0), b: at(500, -300), c: at(500, 0), d: at(500, 300) }, [['a', 'b'], ['a', 'c'], ['a', 'd']]);
    const items = ['a>b', 'a>c', 'a>d'].map((key) => ({ key, route: r.get(key)!, w: 100, h: 24, side: 'on' as const }));
    const placed = placeLabels(items);
    const boxes = items.map((i) => box(placed.get(i.key)!, i.w, i.h));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [p, q] = [boxes[i]!, boxes[j]!];
        expect(p.x1 <= q.x0 || q.x1 <= p.x0 || p.y1 <= q.y0 || q.y1 <= p.y0).toBe(true);
      }
    // Each still on its own line's label segment.
    for (const i of items) {
      const s = i.route.points[i.route.label]!;
      const e = i.route.points[i.route.label + 1]!;
      expect(distanceToRoute(placed.get(i.key)!, [s, e])).toBeLessThan(0.001);
    }
    // A label with nothing near stays at the middle.
    expect(placeLabels([items[1]!]).get('a>c')).toEqual(labelPoint(items[1]!.route).point);
  });
});

describe('routeLines: Ls out of one side into cards in one column', () => {
  it('turn at their own places, the lower one first, instead of running down on each other', () => {
    const r = routed({ g: at(0, 0, 260, 42), s: at(450, 150, 260, 76), d: at(450, 400, 260, 76) }, [['g', 's'], ['g', 'd']]);
    expect(pts(r.get('g>s')!)).toEqual([[260, 13], [580, 13], [580, 150]]);
    expect(pts(r.get('g>d')!)).toEqual([[260, 29], [564, 29], [564, 400]]);
  });
});

describe('placeLabels and cards', () => {
  it('a label whose middle would lie under a card moves along its segment clear of it', () => {
    const route: Route = { kind: 'L', radius: 10, label: 1, points: [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 400 }] };
    const card = { x: 500, y: 150, w: 260, h: 100 };
    const p = placeLabels([{ key: 'k', route, w: 60, h: 24, side: 'on' }], [card]).get('k')!;
    expect(p.x).toBe(600);
    expect(p.y + 12 <= card.y || p.y - 12 >= card.y + card.h).toBe(true);
  });
});
