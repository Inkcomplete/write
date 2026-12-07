// Where each post-it goes in the notes margin (plan D15): as near the height of its words as it can
// be, pushed down when it would overlap the one above. Pure.

/** The gap between two post-its in the margin, in pixels. */
export const MARGIN_GAP = 8;

/**
 * The top of each item, in the order given: its wanted top, or just below the item before it
 * (plus `gap`) when that is lower. Items never overlap and keep their order; a long list simply
 * runs on below the text.
 */
export function layoutMargin(items: readonly { id: string; want: number; height: number }[], gap = MARGIN_GAP): Map<string, number> {
  const tops = new Map<string, number>();
  let next = -Infinity;
  for (const item of items) {
    const top = Math.max(item.want, next, 0);
    tops.set(item.id, top);
    next = top + item.height + gap;
  }
  return tops;
}
