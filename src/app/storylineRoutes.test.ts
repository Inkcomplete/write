import { describe, expect, it } from 'vitest';
import { buildPlot, type Plot, type PlotHappening } from '../plot/model';
import { LANE, laneOffset, roundedPath, storylineRoutes, type BoardGrid, type CardBox, type Point, type StorylinePath } from './storylineRoutes';

/** A board of columns c1..c3, storylines A (teal), B (amber), and the given happenings. */
function board(happenings: Omit<PlotHappening, 'rank' | 'text' | 'sceneId'>[]): Plot {
  const plot = buildPlot([]);
  plot.columns = ['c1', 'c2', 'c3'].map((id, i) => ({ id, name: id, order: i }));
  plot.storylines = [
    { id: 'A', name: 'Mira', colour: 'teal', order: 0 },
    { id: 'B', name: 'Tov', colour: 'amber', order: 1 },
  ];
  happenings.forEach((h, i) => plot.happenings.set(h.id, { ...h, rank: i, text: '', sceneId: null }));
  return plot;
}
const box = (col: number, row: number, nth = 0): CardBox => ({ x: 100 + col * 200, y: 50 + row * 150 + nth * 70, w: 160, h: 60 });
/** The table's cells: columns 200 wide from x 80 (cards 20 in from each side), rows 150 high from y 40. */
function grid(columns = ['c1', 'c2', 'c3'], rows = ['A', 'B', 'C']): BoardGrid {
  return {
    columns: new Map(columns.map((id, i) => [id, { left: 80 + i * 200, right: 280 + i * 200 }])),
    rows: new Map(rows.map((id, i) => [id, { top: 40 + i * 150, bottom: 190 + i * 150 }])),
  };
}
/** Whether the straight piece p→q (level or upright) passes over the box. */
function crosses(p: Point, q: Point, b: CardBox): boolean {
  const [x1, x2] = [Math.min(p.x, q.x), Math.max(p.x, q.x)];
  const [y1, y2] = [Math.min(p.y, q.y), Math.max(p.y, q.y)];
  return x2 > b.x + 0.5 && x1 < b.x + b.w - 0.5 && y2 > b.y + 0.5 && y1 < b.y + b.h - 0.5;
}
/** The cards each line passes over that it does not join. */
function overCards(lines: StorylinePath[], boxes: ReadonlyMap<string, CardBox>): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const [, ends] = line.key.split(':');
    const [from, to] = ends!.split('>');
    for (const [id, b] of boxes) {
      if (id === from || id === to) continue;
      for (let i = 1; i < line.points.length; i++) if (crosses(line.points[i - 1]!, line.points[i]!, b)) out.push(`${line.key} over ${id}`);
    }
  }
  return [...new Set(out)];
}

describe('storyline lines', () => {
  it('runs straight between two cards side by side in its own row', () => {
    const plot = board([
      { id: 'h1', title: 'Leaves home', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 'h2', title: 'Travels', columnId: 'c2', home: 'A', storylines: ['A'] },
    ]);
    const [line] = storylineRoutes(plot, new Map([['h1', box(0, 0)], ['h2', box(1, 0)]]), grid());
    expect(line).toMatchObject({ storylineId: 'A', colour: 'teal' });
    expect(line!.points).toEqual([{ x: 260, y: 80 }, { x: 300, y: 80 }]);
    expect(line!.d).toBe('M 260 80 L 300 80');
  });

  it('turns with rounded corners to a card in another row, in the gap between the columns', () => {
    const plot = board([
      { id: 'h1', title: 'Deserts', columnId: 'c1', home: 'B', storylines: ['B'] },
      { id: 'h2', title: 'Together', columnId: 'c2', home: 'A', storylines: ['A', 'B'] },
    ]);
    const lines = storylineRoutes(plot, new Map([['h1', box(0, 1)], ['h2', box(1, 0)]]), grid());
    expect(lines).toHaveLength(1);
    const pts = lines[0]!.points;
    expect(pts).toHaveLength(4);
    expect(pts[0]).toEqual({ x: 260, y: 230 });
    // Tov is the second storyline on the shared card: its line arrives off the middle.
    expect(pts[3]).toEqual({ x: 300, y: 80 + laneOffset(1) });
    expect(pts[1]!.x).toBe(pts[2]!.x);
    expect(pts[1]!.x).toBeGreaterThan(260);
    expect(pts[1]!.x).toBeLessThan(300);
    expect(lines[0]!.d).toContain('Q');
  });

  it('joins two cards of one cell from the bottom of the upper to the top of the lower', () => {
    const plot = board([
      { id: 'h1', title: 'One', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 'h2', title: 'Two', columnId: 'c1', home: 'A', storylines: ['A'] },
    ]);
    const [line] = storylineRoutes(plot, new Map([['h1', box(0, 0, 0)], ['h2', box(0, 0, 1)]]), grid());
    expect(line!.points).toEqual([{ x: 180, y: 110 }, { x: 180, y: 120 }]);
  });

  it('draws nothing for a storyline with one happening, and leaves out cards not measured', () => {
    const plot = board([
      { id: 'h1', title: 'One', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 'h2', title: 'Two', columnId: 'c2', home: 'B', storylines: ['B'] },
      { id: 'h3', title: 'Three', columnId: 'c3', home: 'B', storylines: ['B'] },
    ]);
    expect(storylineRoutes(plot, new Map([['h1', box(0, 0)], ['h2', box(1, 1)]]), grid())).toEqual([]);
  });

  it('gives each storyline its own height on a shared card, the home storyline in the middle', () => {
    expect([0, 1, 2, 3, 4].map(laneOffset)).toEqual([0, -LANE, LANE, -2 * LANE, 2 * LANE]);
  });

  it('rounds no corner of a straight line, and keeps short legs short', () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M 0 0 L 10 0');
    expect(roundedPath([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 20 }])).toBe('M 0 0 L 2 0 Q 4 0 4 2 L 4 20');
  });
});

describe('storyline lines keep to the gutters', () => {
  /** Storylines A, B and C, and columns c1..c3: a busy board where a line has other cards in its way. */
  function busy(happenings: Omit<PlotHappening, 'rank' | 'text' | 'sceneId'>[]): Plot {
    const plot = board(happenings);
    plot.storylines.push({ id: 'C', name: 'Ash', colour: 'violet', order: 2 });
    return plot;
  }

  it('never runs over a card it is not on, to a card two columns on and another row', () => {
    const plot = busy([
      { id: 'b1', title: 'Leaves', columnId: 'c1', home: 'B', storylines: ['B'] },
      { id: 'a2', title: 'Waits', columnId: 'c2', home: 'A', storylines: ['A'] },
      { id: 'b2x', title: 'Other', columnId: 'c2', home: 'C', storylines: ['C'] },
      { id: 's3', title: 'Meet', columnId: 'c3', home: 'A', storylines: ['A', 'B'] },
      { id: 'c1', title: 'Rain', columnId: 'c1', home: 'C', storylines: ['C'] },
      { id: 'c3', title: 'Sun', columnId: 'c3', home: 'C', storylines: ['C'] },
    ]);
    const boxes = new Map([
      ['b1', box(0, 1)],
      ['a2', box(1, 0)],
      ['b2x', box(1, 2)],
      ['s3', box(2, 0)],
      ['c1', box(0, 2)],
      ['c3', box(2, 2)],
    ]);
    const lines = storylineRoutes(plot, boxes, grid());
    expect(lines.map((l) => l.key).sort()).toEqual(['A:a2>s3', 'B:b1>s3', 'C:c1>b2x', 'C:b2x>c3'].sort());
    expect(overCards(lines, boxes)).toEqual([]);
  });

  it('runs along the edge of the row, not through the cell between, to a card further along the same row', () => {
    const plot = busy([
      { id: 's1', title: 'One', columnId: 'c1', home: 'A', storylines: ['A', 'B'] },
      { id: 'a2', title: 'Alone', columnId: 'c2', home: 'A', storylines: ['A'] },
      { id: 's3', title: 'Three', columnId: 'c3', home: 'A', storylines: ['A', 'B'] },
    ]);
    const boxes = new Map([['s1', box(0, 0)], ['a2', box(1, 0)], ['s3', box(2, 0)]]);
    const lines = storylineRoutes(plot, boxes, grid()).filter((l) => l.storylineId === 'B');
    expect(lines.map((l) => l.key)).toEqual(['B:s1>s3']);
    expect(overCards(lines, boxes)).toEqual([]);
    // Along the bottom edge of Mira's row (y 190), between the rows' cards.
    expect(lines[0]!.points.some((p) => p.y > 180 && p.y < 200)).toBe(true);
  });

  it('goes round a card between two of its own in one cell, in the gutter beside the column', () => {
    const plot = busy([
      { id: 's1', title: 'Up', columnId: 'c1', home: 'A', storylines: ['A', 'B'] },
      { id: 'm', title: 'Between', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 's2', title: 'Down', columnId: 'c1', home: 'A', storylines: ['A', 'B'] },
    ]);
    const tall: CardBox = { x: 100, y: 50, w: 160, h: 60 };
    const boxes = new Map([['s1', tall], ['m', { ...tall, y: 120 }], ['s2', { ...tall, y: 190 }]]);
    const g = grid();
    g.rows = new Map([['A', { top: 40, bottom: 270 }], ['B', { top: 270, bottom: 420 }], ['C', { top: 420, bottom: 570 }]]);
    const lines = storylineRoutes(plot, boxes, g);
    expect(lines.find((l) => l.key === 'B:s1>s2')).toBeDefined();
    expect(overCards(lines, boxes)).toEqual([]);
    // Next to each other in the cell, Mira's line still runs straight down between the cards.
    expect(lines.find((l) => l.key === 'A:s1>m')!.points).toEqual([{ x: 180, y: 110 }, { x: 180, y: 120 }]);
  });

  it('keeps lines sharing a gutter apart, and inside the gutter', () => {
    const plot = busy([
      { id: 'a1', title: 'A1', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 'b1', title: 'B1', columnId: 'c1', home: 'B', storylines: ['B'] },
      { id: 's2', title: 'S2', columnId: 'c2', home: 'C', storylines: ['C', 'A', 'B'] },
    ]);
    const boxes = new Map([['a1', box(0, 0)], ['b1', box(0, 1)], ['s2', box(1, 2)]]);
    const lines = storylineRoutes(plot, boxes, grid());
    const upright = (l: StorylinePath) => l.points.find((p, i) => i > 0 && p.x === l.points[i - 1]!.x && p.y !== l.points[i - 1]!.y)!.x;
    const xa = upright(lines.find((l) => l.storylineId === 'A')!);
    const xb = upright(lines.find((l) => l.storylineId === 'B')!);
    expect(Math.abs(xa - xb)).toBeGreaterThanOrEqual(3);
    for (const x of [xa, xb]) {
      expect(x).toBeGreaterThan(260);
      expect(x).toBeLessThan(300);
    }
  });

  it('stays clear of every card on a 12 × 12 board with many shared happenings', () => {
    const cols = Array.from({ length: 12 }, (_, i) => `k${i}`);
    const rows = Array.from({ length: 12 }, (_, i) => `r${i}`);
    const plot = buildPlot([]);
    plot.columns = cols.map((id, i) => ({ id, name: id, order: i }));
    plot.storylines = rows.map((id, i) => ({ id, name: id, colour: 'teal', order: i }));
    const boxes = new Map<string, CardBox>();
    let rank = 0;
    rows.forEach((r, ri) =>
      cols.forEach((c, ci) => {
        if ((ri * 7 + ci * 3) % 5 > 1) return;
        const id = `h${ri}-${ci}`;
        const on = ci % 2 === 0 && ri < 6 ? [r, rows[(ri + 3) % 12]!, rows[(ri + 7) % 12]!] : [r];
        plot.happenings.set(id, { id, title: id, text: '', columnId: c, home: r, storylines: on, rank: rank++, sceneId: null });
        boxes.set(id, box(ci, ri));
      }),
    );
    const lines = storylineRoutes(plot, boxes, grid(cols, rows));
    expect(lines.length).toBeGreaterThan(40);
    expect(overCards(lines, boxes)).toEqual([]);
  });
});
