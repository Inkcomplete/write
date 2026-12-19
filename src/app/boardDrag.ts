// Dragging on the storyline board (Plotris storylines), with a pointer or the keyboard. A drag
// picks among its own kind only: a column among columns, a storyline among rows, a happening among
// cards and cells. A happening picked up with the keyboard moves cell to cell with Left and Right,
// and card to card within a cell with Up and Down, then on to the next row.
import { KeyboardCode, closestCenter, pointerWithin, type ClientRect, type CollisionDetection, type KeyboardCoordinateGetter } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';

export const kindOf = (id: string) => id.slice(0, id.indexOf(':'));

const ownKind = (active: string) => (id: string) => {
  const k = kindOf(id);
  return kindOf(active) === 'hap' ? k === 'hap' || k === 'cell' : k === kindOf(active);
};
const centre = (r: ClientRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const inside = (r: ClientRect, p: { x: number; y: number }) => p.x >= r.left && p.x < r.left + r.width && p.y >= r.top && p.y < r.top + r.height;

export const boardCollide: CollisionDetection = (args) => {
  const active = String(args.active.id);
  const own = args.droppableContainers.filter((d) => ownKind(active)(String(d.id)));
  const scoped = { ...args, droppableContainers: own };
  if (kindOf(active) !== 'hap') return closestCenter(scoped);
  if (args.pointerCoordinates) {
    const hits = pointerWithin(scoped);
    const cards = hits.filter((h) => kindOf(String(h.id)) === 'hap');
    return cards.length ? cards : hits;
  }
  // The keyboard: the cell the moved card's middle is in, then the card in it nearest to it.
  const at = centre(args.collisionRect);
  const rectOf = (id: string) => args.droppableRects.get(id);
  const cell = own.find((d) => kindOf(String(d.id)) === 'cell' && rectOf(String(d.id)) && inside(rectOf(String(d.id))!, at));
  if (!cell) return [];
  const cellRect = rectOf(String(cell.id))!;
  const cards = own.filter((d) => kindOf(String(d.id)) === 'hap' && rectOf(String(d.id)) && inside(cellRect, centre(rectOf(String(d.id))!)));
  if (!cards.length) return [{ id: cell.id, data: { droppableContainer: cell, value: 0 } }];
  return closestCenter({ ...scoped, droppableContainers: cards }).slice(0, 1);
};

const ARROWS: string[] = [KeyboardCode.Left, KeyboardCode.Right, KeyboardCode.Up, KeyboardCode.Down];
const SAME = 2; // px: rects this close are in the same row or column

export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const { active, collisionRect, droppableRects, droppableContainers } = args.context;
  if (!active) return undefined;
  const id = String(active.id);
  const enabled = droppableContainers.getEnabled().filter((d) => d && !d.disabled && ownKind(id)(String(d.id)));
  if (kindOf(id) !== 'hap') {
    // A column or a storyline: dnd-kit's own step, among its own kind only.
    const scoped = { getEnabled: () => enabled, get: (x: string) => droppableContainers.get(x) };
    return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers: scoped as never } });
  }
  if (!ARROWS.includes(event.code) || !collisionRect) return undefined;
  event.preventDefault();
  const boxes = enabled.flatMap((d) => {
    const r = droppableRects.get(d.id);
    return r ? [{ id: String(d.id), r }] : [];
  });
  const cells = boxes.filter((b) => kindOf(b.id) === 'cell');
  const here = cells.find((c) => inside(c.r, centre(collisionRect)));
  if (!here) return undefined;
  const intoCell = (c: { r: ClientRect } | undefined) => (c ? { x: c.r.left + 4, y: c.r.top + 4 } : undefined);
  const nearest = <T extends { r: ClientRect }>(list: T[], by: (b: T) => number) => list.sort((a, b) => by(a) - by(b))[0];

  if (event.code === KeyboardCode.Left || event.code === KeyboardCode.Right) {
    const right = event.code === KeyboardCode.Right;
    const row = cells.filter((c) => Math.abs(c.r.top - here.r.top) < SAME && (right ? c.r.left > here.r.left : c.r.left < here.r.left));
    return intoCell(nearest(row, (c) => Math.abs(c.r.left - here.r.left)));
  }
  const down = event.code === KeyboardCode.Down;
  const cards = boxes.filter((b) => kindOf(b.id) === 'hap' && inside(here.r, centre(b.r))).sort((a, b) => a.r.top - b.r.top);
  const now = cards.length ? cards.indexOf(nearest([...cards], (c) => Math.abs(c.r.top - collisionRect.top))!) : -1;
  const next = cards[now + (down ? 1 : -1)];
  if (now >= 0 && next) return { x: next.r.left, y: next.r.top };
  const column = cells.filter((c) => Math.abs(c.r.left - here.r.left) < SAME && (down ? c.r.top > here.r.top : c.r.top < here.r.top));
  return intoCell(nearest(column, (c) => Math.abs(c.r.top - here.r.top)));
};
