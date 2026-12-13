// How a line between two cards runs (the owner's "elbows and round corners"): straight when the cards
// face each other, otherwise with one or two bends, the corners rounded; a pair of opposite lines
// running parallel; where the label goes; and that a route never enters either of its cards.
import { describe, expect, it } from 'vitest';
import { HEAD, chipSize, cornerRadii, labelPoint, placeLabels, routeBetween, routeLines, routePath, type Route } from './route';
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

  it('overlapping by 24 is straight; by 23, where no L fits, still straight; an L once it fits', () => {
    expect(routeBetween(a, at(400, 76), 0)!.kind).toBe('straight');
    expect(routeBetween(a, at(400, 77), 0)!.kind).toBe('straight');
    expect(routeBetween(a, at(400, 78), 0)!.kind).toBe('L');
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

  it('two short cards nearly level: a Z between the facing sides, each end 8 inside its side, its middle half-way across the gap', () => {
    // Overlapping by 8: the overlap's middle (38) is 4 past each card's limit, so the ends are 8 apart.
    const r = routeBetween(at(0, 0, 260, 42), at(400, 34, 260, 42), 0)!;
    expect(r).toMatchObject({ kind: 'Z', radius: 10 });
    expect(pts(r)).toEqual([[260, 34], [330, 34], [330, 42], [400, 42]]);
    // And one above the other, nearly in line: the middle half-way down the gap.
    const v = routeBetween(at(0, 0, 42, 42), at(34, 300, 42, 42), 0)!;
    expect(pts(v)).toEqual([[34, 42], [34, 171], [42, 171], [42, 300]]);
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
    // Short of the L: the Z between the facing sides.
    expect(routeBetween(at(0, 0, 260, 60), at(400, 57, 260, 60), 0)!.kind).toBe('Z');
    expect(routeBetween(at(0, 0, 260, 60), at(400, 50, 260, 60), 0)!.kind).toBe('Z');
    // Two 42-tall cards: straight to an overlap of 16 (26), then a Z, to 48, then the L from 49.
    const t = (y: number) => routeBetween(at(0, 0, 260, 42), at(400, y, 260, 42), 0)!.kind;
    expect([t(26), t(27), t(48), t(49)]).toEqual(['straight', 'Z', 'Z', 'L']);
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

  it('with a head of 10, the corners at either end leave the head’s whole length straight', () => {
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 14 }], 10, 10)).toEqual([4]);
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 100 }], 10, 10)).toEqual([3]);
    expect(cornerRadii([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 10, 10)).toEqual([10]);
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
    // A Z whose middle is 34: a label there would cover its corners, so on the longest, the first of equals.
    // (Since the second review a lone Z's middle is always under 64: a Z only lasts between short cards.)
    const short = routeBetween(at(0, 0, 260, 42), at(400, 34, 260, 42), 0)!;
    expect(short.kind).toBe('Z');
    expect(labelPoint(short)).toEqual({ point: { x: 295, y: 34 }, horizontal: true });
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
    // The Z's ends 8 inside each card (the overlap is 2).
    expect(pts(r.get('e>m')!)).toEqual([[780, 114], [870, 114], [870, 128], [960, 128]]);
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
        if (!lastLegOk(route)) throw new Error(`${l.key}: head on a corner: ${JSON.stringify({ cards, links, route })}`);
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


// ---- Review round ----

/** Whether a series ever changes and comes back within `within` steps (a blink). */
function blinks<T>(v: readonly T[], within = 8): number | null {
  const same = (a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
  for (let i = 0; i < v.length; i++)
    for (let j = i + 2; j < Math.min(v.length, i + within); j++)
      if (same(v[i]!, v[j]!) && v.slice(i + 1, j).some((x) => !same(x, v[i]!))) return i;
  return null;
}
const lastLegOk = (r: Route) => {
  const p = r.points;
  if (p.length < 3) return true;
  const radii = cornerRadii(p, r.radius, HEAD);
  const last = Math.hypot(p[p.length - 1]!.x - p[p.length - 2]!.x, p[p.length - 1]!.y - p[p.length - 2]!.y);
  return last >= HEAD + radii[radii.length - 1]! - 1e-9;
};

describe('review: a pair between stacked cards', () => {
  it('keeps each line on its side when one card is dragged sideways past the other’s middle', () => {
    const a = at(0, 0, 260, 42);
    const r40 = routeBetween(a, at(40, -700, 180, 42), 8)!;
    const r41 = routeBetween(a, at(41, -700, 180, 42), 8)!;
    expect(Math.abs(r41.points[0]!.x - r40.points[0]!.x)).toBeLessThanOrEqual(1);
    let before: { kind: string; side: number } | null = null;
    for (let x = -300; x <= 300; x++) {
      const r = routed({ a, b: at(x, -700, 180, 42) }, [['a', 'b'], ['b', 'a']]);
      const there = r.get('a>b')!;
      const back = r.get('b>a')!;
      const now = { kind: there.kind, side: Math.sign(there.points[0]!.x - back.points[back.points.length - 1]!.x) };
      if (before && before.kind === now.kind) expect(now.side, `x=${x}`).toBe(before.side);
      before = now;
    }
  });
});

describe('review: heads never sit on a corner', () => {
  it('a short last leg after spreading leaves the head straight', () => {
    const r = routed({ f: at(0, 0), s: at(500, 80), u: at(500, -400), v: at(500, -250), w: at(450, -100, 260, 60) }, [['f', 's'], ['f', 'u'], ['f', 'v'], ['f', 'w']]);
    for (const [k, route] of r) expect(lastLegOk(route), k).toBe(true);
  });
});

describe('review: no blinking while a card is dragged', () => {
  it('a fan: dragging the middle card 1 unit at a time, no line’s shape or point comes back within 8 units', () => {
    const series = new Map<string, unknown[]>();
    for (let y = -120; y <= 120; y++) {
      const r = routed({ a: at(0, 0), b: at(500, -300), c: at(500, y), d: at(500, 300) }, [['a', 'b'], ['a', 'c'], ['a', 'd']]);
      for (const k of ['a>b', 'a>d']) series.set(k, [...(series.get(k) ?? []), [r.get(k)!.kind, r.get(k)!.points[0]]]);
      series.set('a>c', [...(series.get('a>c') ?? []), r.get('a>c')!.kind]);
    }
    for (const [k, v] of series) expect(blinks(v), k).toBeNull();
  });

  it('a column: dragging one target across, the corners never blink and two down-legs are 16 apart or more', () => {
    const corner: unknown[] = [];
    for (let t = -20; t <= 30; t++) {
      const r = routed({ g: at(0, 0, 260, 42), s: at(450 + t, 150, 260, 76), d: at(450, 400, 260, 76) }, [['g', 's'], ['g', 'd']]);
      const gs = r.get('g>s')!.points;
      const gd = r.get('g>d')!.points;
      corner.push([gs[1], gd[1]]);
      // Both legs go down from y 13 / 29 past 150: where they run side by side, 16 apart at least.
      expect(Math.abs(gs[1]!.x - gd[1]!.x), `t=${t}`).toBeGreaterThanOrEqual(16);
    }
    expect(blinks(corner)).toBeNull();
  });

  it('two cards overlapping by 16 or more where no L fits are joined straight, not by a Z', () => {
    // Overlap 22 down the sides, 140 apart: the L does not fit; before, a Z for 1 unit.
    expect(routeBetween(a, at(400, -78 + 1), 0)!.kind).toBe('straight');
    // Moving down past the facing sides: straight, then an L, never a Z between.
    for (let y = 60; y <= 140; y += 0.5) expect(routeBetween(a, at(400, y), 0)!.kind).not.toBe('Z');
    // Overlapping by 8 with the L 15 units away: a Z.
    expect(routeBetween(at(0, 0, 260, 42), at(400, 34, 260, 42), 0)!.kind).toBe('Z');
  });
});

describe('review: the small Z (gone since the third review)', () => {
  it('a pair on the reviewer’s board is kept straight and apart; a line alone there stays straight, 8 inside both cards', () => {
    const cards = {
      f: at(0, 0, 260, 42), s: at(384, 18, 260, 60),
      p0: at(900, -68, 180, 42), p1: at(910, 9, 180, 42), p2: at(920, -208, 180, 42),
      q0: at(-900, -218, 180, 42), q1: at(-910, -442, 180, 42), q2: at(-920, 187, 180, 42),
    };
    const links: [string, string][] = [['f', 's'], ['s', 'f'], ['f', 'p0'], ['f', 'p1'], ['p2', 'f'], ['s', 'q0'], ['s', 'q1'], ['q2', 's']];
    const r = routed(cards, links);
    const fs = r.get('f>s')!;
    const sf = r.get('s>f')!;
    expect(fs.kind).toBe('straight');
    expect(sf.kind).toBe('straight');
    expect(Math.abs(fs.points[0]!.y - sf.points[1]!.y)).toBeGreaterThanOrEqual(6);
    // Without the pair's other line: straight (no small Z between slots any more), 8 inside both sides.
    const alone = routed(cards, links.filter(([x, y]) => !(x === 's' && y === 'f'))).get('f>s')!;
    expect(alone.kind).toBe('straight');
    expect(alone.points[0]!.y).toBeGreaterThanOrEqual(18 + 8);
    expect(alone.points[0]!.y).toBeLessThanOrEqual(42 - 8);
  });
});

describe('review: label chips', () => {
  it('count wide characters (CJK, emoji) as two narrow ones, and round the zoom’s scale up', () => {
    expect(chipSize('塩', 1).w).toBe(chipSize('ab', 1).w);
    expect(chipSize('🔥', 1).w).toBe(chipSize('ab', 1).w);
    expect(chipSize('塩を食べる', 1).w).toBeGreaterThan(chipSize('feeds', 1).w);
    expect(chipSize('ab', 1.12).w).toBe(chipSize('ab', 1.25).w);
  });

  it('a label moved off a card goes toward its line’s start, never past another card', () => {
    const cards = { g: at(1300, 1450, 260, 42), so: at(1750, 1600, 260, 76), d: at(1750, 1850, 260, 76), e: at(1750, 1380, 260, 76) };
    const r = routed(cards, [['g', 'so'], ['g', 'd'], ['g', 'e']]);
    const hides = r.get('g>d')!;
    const p = placeLabels([{ key: 'g>d', route: hides, w: 50, h: 24, side: 'on' }], Object.values(cards)).get('g>d')!;
    const s = hides.points[hides.label]!;
    const e = hides.points[hides.label + 1]!;
    const mid = labelPoint(hides).point;
    // On its segment, between the segment's start and its middle (or at the middle), and not past South.
    expect(distanceToRoute(p, [s, e])).toBeLessThan(0.001);
    expect(Math.hypot(p.x - s.x, p.y - s.y)).toBeLessThanOrEqual(Math.hypot(mid.x - s.x, mid.y - s.y) + 0.001);
    if (p.x !== mid.x || p.y !== mid.y) expect(p.y + 12).toBeLessThanOrEqual(cards.so.y);
  });

  it('fixed boxes (labels not being moved) are kept clear like cards', () => {
    const route: Route = { kind: 'straight', radius: 0, label: 0, points: [{ x: 0, y: 0 }, { x: 600, y: 0 }] };
    const fixed = { x: 280, y: -12, w: 40, h: 24 };
    const p = placeLabels([{ key: 'k', route, w: 50, h: 24, side: 'on' }], [fixed]).get('k')!;
    expect(p.x + 25 <= fixed.x || p.x - 25 >= fixed.x + fixed.w).toBe(true);
  });
});

describe('second review: a pair is placed as one', () => {
  /** Both lines of a pair: the same kind, each segment parallel to its partner's and at least `min` from it. */
  const apartPair = (x: Route, y: Route, min: number) => {
    const p = x.points;
    const q = [...y.points].reverse();
    if (x.kind !== y.kind || p.length !== q.length) return false;
    for (let i = 1; i < p.length; i++) {
      const across = p[i]!.y === p[i - 1]!.y;
      if (across !== (q[i]!.y === q[i - 1]!.y)) return false;
      const d = across ? Math.abs(p[i]!.y - q[i]!.y) : Math.abs(p[i]!.x - q[i]!.x);
      if (d < min - 1e-9) return false;
    }
    return true;
  };

  it('the reviewer’s board: the pair is not drawn on top of itself, but 16 apart', () => {
    const cards = { f: at(0, 0, 260, 100), s: at(304, 59, 260, 100), p0: at(900, 346, 180, 42), p1: at(910, -12, 180, 42), q0: at(-900, -49, 180, 42), q1: at(-910, 182, 180, 42) };
    const r = routed(cards, [['f', 's'], ['s', 'f'], ['f', 'p0'], ['f', 'p1'], ['q0', 's'], ['q1', 's']]);
    expect(r.get('f>s')!.kind).toBe('straight');
    expect(apartPair(r.get('f>s')!, r.get('s>f')!, 16)).toBe(true);
  });

  it('a lone pair on 42-tall cards overlapping by 16: two Zs, parallel, 6 apart, every end 8 inside its card', () => {
    const cards = { f: at(0, 0, 260, 42), s: at(400, 26, 260, 42) };
    const r = routed(cards, [['f', 's'], ['s', 'f']]);
    expect(apartPair(r.get('f>s')!, r.get('s>f')!, 6)).toBe(true);
    for (const k of ['f>s', 's>f']) {
      const p = r.get(k)!.points;
      const [a, b] = k === 'f>s' ? [cards.f, cards.s] : [cards.s, cards.f];
      expect(p[0]!.y).toBeGreaterThanOrEqual(a.y + 8);
      expect(p[0]!.y).toBeLessThanOrEqual(a.y + a.h - 8);
      expect(p[p.length - 1]!.y).toBeGreaterThanOrEqual(b.y + 8);
      expect(p[p.length - 1]!.y).toBeLessThanOrEqual(b.y + b.h - 8);
    }
  });

  it('on crowded sides, a pair’s two lines are parallel and 6 or more apart, 16 where the overlap is 32 or more', () => {
    const pYs = [346, -12, 150, -200];
    const qYs = [-49, 182, -260, 420];
    const bad: string[] = [];
    for (const hf of [42, 76, 100])
      for (const hs of [42, 76, 100])
        for (let nP = 0; nP <= 4; nP++)
          for (let nQ = 0; nQ <= 4; nQ++)
            for (let y = -hs - 40; y <= hf + 40; y += 3) {
              const cards: Record<string, Rect> = { f: at(0, 0, 260, hf), s: at(304, y, 260, hs) };
              const links: [string, string][] = [['f', 's'], ['s', 'f']];
              pYs.slice(0, nP).forEach((py, k) => {
                cards[`p${k}`] = at(900 + 10 * k, py, 180, 42);
                links.push(['f', `p${k}`]);
              });
              qYs.slice(0, nQ).forEach((qy, k) => {
                cards[`q${k}`] = at(-900 - 10 * k, qy, 180, 42);
                links.push([`q${k}`, 's']);
              });
              const r = routed(cards, links);
              const a = r.get('f>s');
              const b = r.get('s>f');
              if (!a || !b || a.kind === 'diagonal') continue;
              const overlap = Math.min(hf, y + hs) - Math.max(0, y);
              // 16 apart where the overlap leaves room for both lines 8 inside each card (third review: 32).
              const min = a.kind === 'straight' && overlap >= 32 ? 16 : 6;
              if (!apartPair(a, b, min)) bad.push(`${hf}/${hs} p${nP} q${nQ} y=${y}: ${JSON.stringify(pts(a))} ${JSON.stringify(pts(b))}`);
            }
    expect([bad.length, ...bad.slice(0, 5)]).toEqual([0]);
  });
});

/** The route as four points (a straight line as a Z with no middle), to compare one step with the next. */
const four = (r: Route, like?: Route): Point[] => {
  const p = r.points;
  if (p.length === 4 || !like || like.points.length !== 4) return [...p];
  const m = like.points[1]!;
  return p[0]!.y === p[1]!.y ? [p[0]!, { x: m.x, y: p[0]!.y }, { x: like.points[2]!.x, y: p[1]!.y }, p[1]!] : [p[0]!, { x: p[0]!.x, y: m.y }, { x: p[1]!.x, y: like.points[2]!.y }, p[1]!];
};
const jump = (a: Route, b: Route) => {
  const p = four(a, b);
  const q = four(b, a);
  if (p.length !== q.length) return Infinity;
  return Math.max(...p.map((pt, i) => Math.max(Math.abs(pt.x - q[i]!.x), Math.abs(pt.y - q[i]!.y))));
};
const runsOf = (v: string[]) => v.reduce<{ k: string; n: number }[]>((o, k) => (o.length && o[o.length - 1]!.k === k ? (o[o.length - 1]!.n++, o) : [...o, { k, n: 1 }]), []);

/** Steps (index of the later route) where a route moves more than 2, leaving out changes to or from an L. */
const jumps = (rs: Route[]) => rs.flatMap((r, i) => (i > 0 && r.kind !== 'L' && rs[i - 1]!.kind !== 'L' && jump(rs[i - 1]!, r) > 2 ? [i] : []));

describe('second review: no shape lasts under 8 units, and nothing jumps but at the L', () => {
  it('a 42-tall card and an 80-tall one swept past each other, a unit at a time', () => {
    const rs: Route[] = [];
    for (let y = -200; y <= 200; y++) rs.push(routed({ a: at(0, 0, 180, 42), b: at(237, y, 180, 80) }, [['a', 'b']]).get('a>b')!);
    expect(jumps(rs)).toEqual([]);
    // The L comes and goes once on each side: no L run (but the first and last) under 8.
    const runs = runsOf(rs.map((r) => (r.kind === 'L' ? 'L' : 'facing')));
    expect(runs.map((r) => r.k)).toEqual(['L', 'facing', 'L']);
  });

  it('g→s swept beside g→d: g→s jumps once at most (where it swaps places with g→d on a short side), and g→d’s point moves at most once in 8 units', () => {
    const rs: Route[] = [];
    const starts: number[] = [];
    for (let y = -200; y <= 300; y++) {
      const r = routed({ g: at(0, 0, 260, 42), s: at(450, y, 260, 76), d: at(450, 400, 260, 76) }, [['g', 's'], ['g', 'd']]);
      rs.push(r.get('g>s')!);
      const p = r.get('g>d')!.points[0]!;
      starts.push(p.x * 10000 + p.y);
    }
    // On a 42-tall side there is no room for the straight line to slide past g→d's point: one swap.
    expect(jumps(rs).length).toBeLessThanOrEqual(1);
    const changes = starts.flatMap((s, i) => (i > 0 && s !== starts[i - 1] ? [i] : []));
    expect(changes.filter((c, k) => k > 0 && c - changes[k - 1]! < 8)).toEqual([]);
  });

});

describe('third review: straight and Z are one continuous shape', () => {

  for (const hb of [42, 46, 50, 54])
    it(`a 42-tall card and a ${hb}-tall one swept past each other: L, Z, straight, Z, L, every inner run 8 or more, moving at most 2 a step but at the Z ⇄ L changes`, () => {
      for (const pair of [false, true]) {
        const rs: Route[] = [];
        for (let y = -80; y <= 80; y++) {
          const cards = { a: at(0, 0, 180, 42), b: at(237, y, 180, hb) };
          rs.push(routed(cards, pair ? [['a', 'b'], ['b', 'a']] : [['a', 'b']]).get('a>b')!);
        }
        const runs = runsOf(rs.map((r) => r.kind));
        expect(runs.map((r) => r.k)).toEqual(['L', 'Z', 'straight', 'Z', 'L']);
        for (const r of runs.slice(1, -1)) expect(r.n).toBeGreaterThanOrEqual(8);
        for (let i = 1; i < rs.length; i++) {
          // The Z ⇄ L change, and the one between the two Ls (out of a side or out of the top), are single jumps.
          if (rs[i - 1]!.kind === 'L' || rs[i]!.kind === 'L') continue;
          expect(jump(rs[i - 1]!, rs[i]!), `${pair ? 'pair' : 'single'}, y=${i - 80}`).toBeLessThanOrEqual(2);
        }
      }
    });

  it('the worst thin overlaps: every end 8 or more inside its side, nothing in the air, single or pair', () => {
    const cards = { a: at(0, 0, 260, 42), b: at(400, 39, 260, 60) };
    for (const links of [[['a', 'b']], [['a', 'b'], ['b', 'a']]] as [string, string][][]) {
      const r = routed(cards, links);
      for (const [from, to] of links) {
        const p = r.get(`${from}>${to}`)!.points;
        const [f, t] = [cards[from as 'a' | 'b'], cards[to as 'a' | 'b']];
        expect(p[0]!.y).toBeGreaterThanOrEqual(f.y + 8);
        expect(p[0]!.y).toBeLessThanOrEqual(f.y + f.h - 8);
        expect(p[p.length - 1]!.y).toBeGreaterThanOrEqual(t.y + 8);
        expect(p[p.length - 1]!.y).toBeLessThanOrEqual(t.y + t.h - 8);
      }
    }
  });
});

describe('third review: no line ends near the end of its side', () => {
  /** How far an end on a card's edge is from the nearer end of that side, or null when it is fine. */
  const tooNear = (pt: Point, r: Rect): string | null => {
    const onX = Math.abs(pt.x - r.x) < 1e-6 || Math.abs(pt.x - (r.x + r.w)) < 1e-6;
    const onY = Math.abs(pt.y - r.y) < 1e-6 || Math.abs(pt.y - (r.y + r.h)) < 1e-6;
    if (!onX && !onY) return 'off the card';
    const [v, lo, len] = onX && !onY ? [pt.y, r.y, r.h] : [pt.x, r.x, r.w];
    if (len < 22) return Math.abs(v - (lo + len / 2)) < 1e-6 ? null : 'not the middle of a short side';
    return v >= lo + 8 - 1e-6 && v <= lo + len - 8 + 1e-6 ? null : `${Math.min(v - lo, lo + len - v)} from the side's end`;
  };
  const check = (cards: Record<string, Rect>, links: [string, string][], bad: string[], tag: string) => {
    const r = routed(cards, links);
    for (const [from, to] of links) {
      const route = r.get(`${from}>${to}`);
      if (!route || route.kind === 'diagonal') continue;
      const p = route.points;
      const a = tooNear(p[0]!, cards[from]!);
      const b = tooNear(p[p.length - 1]!, cards[to]!);
      if (a || b) bad.push(`${tag} ${from}>${to}: ${a ?? ''} ${b ?? ''} ${JSON.stringify(pts(route))}`);
    }
  };

  it('over random boards', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const bad: string[] = [];
    for (let n = 0; n < 1500; n++) {
      const cards: Record<string, Rect> = {};
      const k = 3 + Math.floor(rnd() * 5);
      for (let i = 0; i < k; i++) cards[`c${i}`] = at(Math.round(rnd() * 1200), Math.round(rnd() * 900), [120, 180, 260][Math.floor(rnd() * 3)]!, [42, 50, 60, 76, 100, 140][Math.floor(rnd() * 6)]!);
      const links: [string, string][] = [];
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++) if (i !== j && rnd() < 0.35) links.push([`c${i}`, `c${j}`]);
      check(cards, links, bad, `#${n}`);
    }
    expect([bad.length, ...bad.slice(0, 4)]).toEqual([0]);
  });

  it('over crowded pairs', () => {
    const bad: string[] = [];
    for (const hf of [42, 76, 100])
      for (const hs of [42, 76, 100])
        for (let nP = 0; nP <= 4; nP += 2)
          for (let y = -hs - 40; y <= hf + 40; y += 3) {
            const cards: Record<string, Rect> = { f: at(0, 0, 260, hf), s: at(304, y, 260, hs) };
            const links: [string, string][] = [['f', 's'], ['s', 'f']];
            [346, -12, 150, -200].slice(0, nP).forEach((py, k) => {
              cards[`p${k}`] = at(900 + 10 * k, py, 180, 42);
              links.push(['f', `p${k}`]);
            });
            [-49, 182].slice(0, nP / 2).forEach((qy, k) => {
              cards[`q${k}`] = at(-900 - 10 * k, qy, 180, 42);
              links.push([`q${k}`, 's']);
            });
            check(cards, links, bad, `${hf}/${hs} p${nP} y=${y}`);
          }
    expect([bad.length, ...bad.slice(0, 4)]).toEqual([0]);
  });
});
