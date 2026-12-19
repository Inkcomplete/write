import { describe, expect, it } from 'vitest';
import { buildPlot, type Plot, type PlotHappening } from '../plot/model';
import { LANE, laneOffset, roundedPath, routeBetween, storylineRoutes, type CardBox } from './storylineRoutes';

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

describe('storyline lines', () => {
  it('runs straight between two cards side by side in its own row', () => {
    const plot = board([
      { id: 'h1', title: 'Leaves home', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 'h2', title: 'Travels', columnId: 'c2', home: 'A', storylines: ['A'] },
    ]);
    const [line] = storylineRoutes(plot, new Map([['h1', box(0, 0)], ['h2', box(1, 0)]]));
    expect(line).toMatchObject({ storylineId: 'A', colour: 'teal' });
    expect(line!.points).toEqual([{ x: 260, y: 80 }, { x: 300, y: 80 }]);
    expect(line!.d).toBe('M 260 80 L 300 80');
  });

  it('turns with rounded corners to a card in another row, in the gap between the columns', () => {
    const plot = board([
      { id: 'h1', title: 'Deserts', columnId: 'c1', home: 'B', storylines: ['B'] },
      { id: 'h2', title: 'Together', columnId: 'c2', home: 'A', storylines: ['A', 'B'] },
    ]);
    const lines = storylineRoutes(plot, new Map([['h1', box(0, 1)], ['h2', box(1, 0)]]));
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
    const [line] = storylineRoutes(plot, new Map([['h1', box(0, 0, 0)], ['h2', box(0, 0, 1)]]));
    expect(line!.points).toEqual([{ x: 180, y: 110 }, { x: 180, y: 120 }]);
  });

  it('draws nothing for a storyline with one happening, and leaves out cards not measured', () => {
    const plot = board([
      { id: 'h1', title: 'One', columnId: 'c1', home: 'A', storylines: ['A'] },
      { id: 'h2', title: 'Two', columnId: 'c2', home: 'B', storylines: ['B'] },
      { id: 'h3', title: 'Three', columnId: 'c3', home: 'B', storylines: ['B'] },
    ]);
    expect(storylineRoutes(plot, new Map([['h1', box(0, 0)], ['h2', box(1, 1)]]))).toEqual([]);
  });

  it('gives each storyline its own height on a shared card, the home storyline in the middle', () => {
    expect([0, 1, 2, 3, 4].map(laneOffset)).toEqual([0, -LANE, LANE, -2 * LANE, 2 * LANE]);
  });

  it('turns each storyline at its own place in the gap', () => {
    const a = routeBetween(box(0, 0), box(1, 1), 0, 0, -2, false);
    const b = routeBetween(box(0, 0), box(1, 1), 0, 0, 2, false);
    expect(a[1]!.x).not.toBe(b[1]!.x);
  });

  it('rounds no corner of a straight line, and keeps short legs short', () => {
    expect(roundedPath([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe('M 0 0 L 10 0');
    expect(roundedPath([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 20 }])).toBe('M 0 0 L 2 0 Q 4 0 4 2 L 4 20');
  });
});
