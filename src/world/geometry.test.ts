// Lines on the Board (Task 7, plan D4): where a line leaves one card and meets the other, the pair
// of opposite lines drawn either side, how far a point is from a line, which line a click is on,
// and the arrowhead at the far end.
import { describe, expect, it } from 'vitest';
import { arrowHead, distanceToRoute, distanceToSegment, edgePoint, hitLine, segmentBetween, type Segment } from './geometry';

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.001);

describe('edgePoint', () => {
  it('is where the segment from the centre toward a point leaves the rectangle', () => {
    const r = { x: 0, y: 0, w: 200, h: 100 };
    expect(edgePoint(r, { x: 500, y: 50 })).toEqual({ x: 200, y: 50 });
    expect(edgePoint(r, { x: 100, y: -300 })).toEqual({ x: 100, y: 0 });
    // Toward a corner far off on the diagonal: through the corner.
    const c = edgePoint(r, { x: 100 + 400, y: 50 + 200 });
    near(c.x, 200);
    near(c.y, 100);
    // The centre itself: the centre.
    expect(edgePoint(r, { x: 100, y: 50 })).toEqual({ x: 100, y: 50 });
  });
});

describe('segmentBetween', () => {
  const left = { x: 0, y: 0, w: 200, h: 100 };

  it('two cards side by side: from the first’s right edge to the second’s left edge, at their centres’ height', () => {
    const s = segmentBetween(left, { x: 400, y: 0, w: 200, h: 100 }, 0)!;
    expect(s).toEqual({ x1: 200, y1: 50, x2: 400, y2: 50 });
  });

  it('one above the other: from the bottom edge to the top edge', () => {
    const s = segmentBetween(left, { x: 0, y: 300, w: 200, h: 100 }, 0)!;
    expect(s).toEqual({ x1: 100, y1: 100, x2: 100, y2: 300 });
  });

  it('overlapping rectangles have no line', () => {
    expect(segmentBetween(left, { x: 150, y: 50, w: 200, h: 100 }, 0)).toBeNull();
    expect(segmentBetween(left, left, 8)).toBeNull();
  });

  it('an opposite pair, 8 and −8: two parallel segments 16 px apart, each still from edge to edge', () => {
    const right = { x: 400, y: 120, w: 200, h: 100 };
    const there = segmentBetween(left, right, 8)!;
    const back = segmentBetween(right, left, -8)!;
    const dir = (s: Segment) => {
      const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      return { x: (s.x2 - s.x1) / l, y: (s.y2 - s.y1) / l };
    };
    // Parallel, opposite ways.
    near(dir(there).x, -dir(back).x);
    near(dir(there).y, -dir(back).y);
    // 16 apart: the distance from a point of one to the other's (infinite) line.
    const d = dir(there);
    const cross = Math.abs((back.x1 - there.x1) * d.y - (back.y1 - there.y1) * d.x);
    near(cross, 16);
    // Each starts on its source's edge and ends on its target's.
    const onEdge = (p: { x: number; y: number }, r: typeof left) =>
      (Math.abs(p.x - r.x) < 0.001 || Math.abs(p.x - r.x - r.w) < 0.001 || Math.abs(p.y - r.y) < 0.001 || Math.abs(p.y - r.y - r.h) < 0.001) &&
      p.x >= r.x - 0.001 && p.x <= r.x + r.w + 0.001 && p.y >= r.y - 0.001 && p.y <= r.y + r.h + 0.001;
    expect(onEdge({ x: there.x1, y: there.y1 }, left)).toBe(true);
    expect(onEdge({ x: there.x2, y: there.y2 }, right)).toBe(true);
    expect(onEdge({ x: back.x1, y: back.y1 }, right)).toBe(true);
    expect(onEdge({ x: back.x2, y: back.y2 }, left)).toBe(true);
  });
});

describe('distanceToSegment and hitLine', () => {
  const s: Segment = { x1: 0, y1: 0, x2: 100, y2: 0 };

  it('measures across the segment, and beyond an end to the end point', () => {
    expect(distanceToSegment({ x: 50, y: 7 }, s)).toBe(7);
    expect(distanceToSegment({ x: 103, y: 4 }, s)).toBe(5);
    expect(distanceToSegment({ x: -6, y: -8 }, s)).toBe(10);
    expect(distanceToSegment({ x: 5, y: 5 }, { x1: 5, y1: 0, x2: 5, y2: 0 })).toBe(5);
  });

  it('picks the nearer of two crossing lines, and none at 9 px with a tolerance of 8', () => {
    const lines = [
      { id: 'flat', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] },
      { id: 'steep', points: [{ x: 50, y: -50 }, { x: 50, y: 50 }] },
    ];
    expect(hitLine({ x: 53, y: 1 }, lines, 8)).toBe('flat');
    expect(hitLine({ x: 51, y: 6 }, lines, 8)).toBe('steep');
    expect(hitLine({ x: 20, y: 9 }, lines, 8)).toBeNull();
    expect(hitLine({ x: 20, y: 8 }, lines, 8)).toBe('flat');
    expect(hitLine({ x: 20, y: 0 }, [], 8)).toBeNull();
  });

  it('a line with elbows is taken near any of its segments, round its corner, and not in the empty corner of its L', () => {
    const l = [{ id: 'elbow', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }];
    expect(hitLine({ x: 30, y: 6 }, l, 8)).toBe('elbow');
    expect(hitLine({ x: 95, y: 70 }, l, 8)).toBe('elbow');
    // On the rounded corner (radius 10), 3.5 inside the sharp one.
    expect(hitLine({ x: 97.5, y: 2.5 }, l, 8)).toBe('elbow');
    expect(hitLine({ x: 50, y: 50 }, l, 8)).toBeNull();
    expect(hitLine({ x: 10, y: 90 }, l, 8)).toBeNull();
    expect(distanceToRoute({ x: 104, y: 60 }, l[0]!.points)).toBe(4);
  });
});

describe('arrowHead', () => {
  it('points along the segment, its tip at the segment’s end', () => {
    const pts = arrowHead({ x1: 0, y1: 0, x2: 100, y2: 0 }, 10)
      .split(' ')
      .map((p) => p.split(',').map(Number) as [number, number]);
    expect(pts).toHaveLength(3);
    expect(pts[0]).toEqual([100, 0]);
    // The two back corners are behind the tip, either side of the line.
    for (const [x] of pts.slice(1)) near(x, 90);
    expect(pts[1]![1]).toBeCloseTo(-pts[2]![1], 6);
    expect(Math.abs(pts[1]![1])).toBeGreaterThan(0);

    const down = arrowHead({ x1: 5, y1: 0, x2: 5, y2: 50 }, 10)
      .split(' ')
      .map((p) => p.split(',').map(Number) as [number, number]);
    expect(down[0]).toEqual([5, 50]);
    for (const [, y] of down.slice(1)) near(y, 40);
  });
});
