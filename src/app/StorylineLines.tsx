// The storyline board's lines (Plotris storylines; spec "Lines"): one SVG under the cards, a path per
// storyline between each two of its happenings, in its colour (src/app/storylineRoutes.ts). The
// lines are decoration only: hidden from screen readers, never clicked; each card names its
// storylines in words. Measured again when the plot changes or the board's layout changes size
// (several changes in one frame are measured once).
import { useLayoutEffect, useRef, useState } from 'react';
import { storylineRoutes, type BoardGrid, type CardBox, type StorylinePath } from './storylineRoutes';
import type { Plot } from '../plot/model';

/** Each card's box, and the table's columns and rows, in the board's own coordinates (its scroll area's content). */
function measure(area: HTMLElement): { boxes: Map<string, CardBox>; grid: BoardGrid } {
  const origin = area.getBoundingClientRect();
  const dx = area.scrollLeft - origin.left;
  const dy = area.scrollTop - origin.top;
  const boxes = new Map<string, CardBox>();
  for (const el of area.querySelectorAll<HTMLElement>('[data-happening]')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    boxes.set(el.dataset.happening!, { x: r.left + dx, y: r.top + dy, w: r.width, h: r.height });
  }
  // A column heading is sticky only upwards and a row heading only sideways, so their other edges hold.
  const columns = new Map<string, { left: number; right: number }>();
  for (const el of area.querySelectorAll<HTMLElement>('th[data-column]')) {
    const r = el.getBoundingClientRect();
    columns.set(el.dataset.column!, { left: r.left + dx, right: r.right + dx });
  }
  const rows = new Map<string, { top: number; bottom: number }>();
  for (const el of area.querySelectorAll<HTMLElement>('th[data-storyline]')) {
    const r = el.getBoundingClientRect();
    rows.set(el.dataset.storyline!, { top: r.top + dy, bottom: r.bottom + dy });
  }
  return { boxes, grid: { columns, rows } };
}

/**
 * Drawn in its scroll area: the element it is put in (`.sl-scroll`), found from its own SVG. Not from
 * a ref of the board's: a parent's ref is not yet set when this child's layout effect first runs, so
 * a board opened from another view drew no lines.
 */
export default function StorylineLines({ plot }: { plot: Plot }) {
  const svg = useRef<SVGSVGElement>(null);
  const [drawn, setDrawn] = useState<{ paths: StorylinePath[]; w: number; h: number; sig: string }>({ paths: [], w: 0, h: 0, sig: '' });

  useLayoutEffect(() => {
    const el = svg.current?.parentElement;
    if (!el) return;
    const redraw = () => {
      const { boxes, grid } = measure(el);
      const paths = storylineRoutes(plot, boxes, grid);
      const w = el.scrollWidth;
      const h = el.scrollHeight;
      const sig = `${w}x${h}|${paths.map((p) => `${p.key}=${p.d}`).join(';')}`;
      setDrawn((had) => (had.sig === sig ? had : { paths, w, h, sig }));
    };
    redraw();
    // A card growing or a column narrowing changes the layout without a new plot: measured again, once a frame.
    let frame = 0;
    const later = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        redraw();
      });
    };
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(later) : null;
    if (watch) {
      watch.observe(el);
      const table = el.querySelector('table');
      if (table) watch.observe(table);
      for (const card of el.querySelectorAll('[data-happening]')) watch.observe(card);
    }
    window.addEventListener('resize', later);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      watch?.disconnect();
      window.removeEventListener('resize', later);
    };
  }, [plot]);

  return (
    <svg ref={svg} className="sl-lines" aria-hidden="true" focusable="false" width={drawn.w} height={drawn.h}>
      {drawn.paths.map((p) => (
        <path key={p.key} d={p.d} className={`sl-line sl-stroke-${p.colour}`} data-storyline={p.storylineId} />
      ))}
    </svg>
  );
}
