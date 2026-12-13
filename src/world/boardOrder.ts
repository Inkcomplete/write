// A board's new place in the list of boards (the column of miniatures and the tabs: dragging, Move up
// and Move down). Pure. A board's order is a register merged by time (src/sync/mergeWorld.ts), so the
// fewer boards written the fewer a move made on another device can be crossed with: where there is
// room only the moved board gets a new value, between its new neighbours; else every board is
// numbered again 1, 2, 3… in the new order, and only those whose value changes are written.

export interface OrderWrite {
  id: string;
  order: number;
}

/**
 * The writes that put board `id` at place `to` (0 is the first) of `boards`, given in the order shown
 * (by order, then id). None when it is already there or is not in the list.
 */
export function orderWrites(boards: readonly { id: string; order: number }[], id: string, to: number): OrderWrite[] {
  const from = boards.findIndex((b) => b.id === id);
  if (from < 0 || from === to) return [];
  const rest = boards.filter((b) => b.id !== id);
  const at = Math.max(0, Math.min(rest.length, to));
  const before = rest[at - 1];
  const after = rest[at];
  const fits = (v: number) => Number.isFinite(v) && (!before || v > before.order) && (!after || v < after.order);
  const value = before && after ? (before.order + after.order) / 2 : before ? before.order + 1 : after ? after.order - 1 : 1;
  if (fits(value)) return [{ id, order: value }];
  // No room: number them all again, writing only what changes.
  const ordered = [...rest.slice(0, at), boards[from]!, ...rest.slice(at)];
  return ordered.flatMap((b, i) => (b.order === i + 1 ? [] : [{ id: b.id, order: i + 1 }]));
}
