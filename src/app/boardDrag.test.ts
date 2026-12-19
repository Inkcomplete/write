// Dragging on the storyline board: which place a drag is over, and where the arrow keys take a
// picked-up happening (cell to cell; card to card within a cell).
import { describe, expect, it, vi } from 'vitest';
import type { ClientRect } from '@dnd-kit/core';
import { boardCollide, boardKeyboardCoordinates } from './boardDrag';

const rect = (left: number, top: number, width: number, height: number): ClientRect => ({ left, top, width, height, right: left + width, bottom: top + height });

// Two rows (Mira at y 100, Tov at y 300) and two columns (x 200 and x 400), each cell 200 × 200.
// Mira|Opening holds cards a (top) and b; Tov|Crossing holds c.
const rects = new Map<string, ClientRect>([
  ['cell:mira|opening', rect(200, 100, 200, 200)],
  ['cell:mira|crossing', rect(400, 100, 200, 200)],
  ['cell:tov|opening', rect(200, 300, 200, 200)],
  ['cell:tov|crossing', rect(400, 300, 200, 200)],
  ['hap:a', rect(210, 110, 180, 60)],
  ['hap:b', rect(210, 180, 180, 60)],
  ['hap:c', rect(410, 310, 180, 60)],
  ['row:mira', rect(0, 100, 200, 200)],
  ['row:tov', rect(0, 300, 200, 200)],
  ['col:opening', rect(200, 0, 200, 100)],
  ['col:crossing', rect(400, 0, 200, 100)],
]);
const containers = [...rects.keys()].map((id) => ({ id, key: id, disabled: false, data: { current: {} }, node: { current: null }, rect: { current: rects.get(id)! } }));
const map = { getEnabled: () => containers, get: (id: string) => containers.find((c) => c.id === id) };

function keys(active: string, at: ClientRect, code: string) {
  const event = { code, preventDefault: vi.fn() } as unknown as KeyboardEvent;
  const context = { active: { id: active }, collisionRect: at, droppableRects: rects, droppableContainers: map, over: null, scrollableAncestors: [] };
  return boardKeyboardCoordinates(event, { active: active, currentCoordinates: { x: at.left, y: at.top }, context } as never);
}

function over(active: string, at: ClientRect, pointer: { x: number; y: number } | null = null) {
  return boardCollide({ active: { id: active } as never, collisionRect: at, droppableRects: rects as never, droppableContainers: containers as never, pointerCoordinates: pointer }).map(
    (c) => c.id,
  );
}

describe('boardKeyboardCoordinates for a happening', () => {
  it('Left and Right go to the next cell in the row', () => {
    expect(keys('hap:a', rects.get('hap:a')!, 'ArrowRight')).toEqual({ x: 404, y: 104 });
    expect(keys('hap:c', rects.get('hap:c')!, 'ArrowLeft')).toEqual({ x: 204, y: 304 });
  });

  it('nothing past the edge of the board', () => {
    expect(keys('hap:a', rects.get('hap:a')!, 'ArrowLeft')).toBeUndefined();
    expect(keys('hap:a', rects.get('hap:a')!, 'ArrowUp')).toBeUndefined();
  });

  it('Down and Up step from card to card in a cell, then to the next row', () => {
    expect(keys('hap:a', rects.get('hap:a')!, 'ArrowDown')).toEqual({ x: 210, y: 180 });
    expect(keys('hap:a', rects.get('hap:b')!, 'ArrowDown')).toEqual({ x: 204, y: 304 });
    expect(keys('hap:b', rects.get('hap:b')!, 'ArrowUp')).toEqual({ x: 210, y: 110 });
  });
});

describe('boardCollide', () => {
  it('a happening moved by the keyboard is over the card nearest in the cell it is in, or the cell when it is empty', () => {
    expect(over('hap:a', rect(204, 304, 180, 60))).toEqual(['cell:tov|opening']);
    expect(over('hap:a', rect(404, 304, 180, 60))).toEqual(['hap:c']);
    expect(over('hap:a', rects.get('hap:b')!)).toEqual(['hap:b']);
  });

  it('a happening under the pointer is over the card or cell under it; nothing off the board', () => {
    expect(over('hap:a', rect(400, 300, 180, 60), { x: 450, y: 450 })).toEqual(['cell:tov|crossing']);
    expect(over('hap:a', rect(400, 300, 180, 60), { x: 450, y: 330 })).toEqual(['hap:c']);
    expect(over('hap:a', rect(0, 0, 10, 10), { x: 900, y: 900 })).toEqual([]);
  });

  it('a column or storyline is only ever over its own kind', () => {
    expect(over('col:opening', rect(380, 0, 200, 100))).toEqual(['col:crossing', 'col:opening']);
    expect(over('row:mira', rect(0, 290, 200, 200))[0]).toBe('row:tov');
  });
});
