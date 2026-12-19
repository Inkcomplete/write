// The storyline board's lines (Plotris storylines; spec "Lines"): one SVG under the cards, a path per
// storyline between each two of its happenings, in its colour (src/app/storylineRoutes.ts). The
// lines are decoration only: hidden from screen readers, never clicked; each card names its
// storylines in words. Measured again whenever the board's layout changes.
import { useLayoutEffect, useRef, useState } from 'react';
import { storylineRoutes, type CardBox, type StorylinePath } from './storylineRoutes';
import type { Plot } from '../plot/model';

/** Each card's box in the board's own coordinates (its scroll area's content). */
function measure(area: HTMLElement): Map<string, CardBox> {
  const origin = area.getBoundingClientRect();
  const boxes = new Map<string, CardBox>();
  for (const el of area.querySelectorAll<HTMLElement>('[data-happening]')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    boxes.set(el.dataset.happening!, { x: r.left - origin.left + area.scrollLeft, y: r.top - origin.top + area.scrollTop, w: r.width, h: r.height });
  }
  return boxes;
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
      const paths = storylineRoutes(plot, measure(el));
      const w = el.scrollWidth;
      const h = el.scrollHeight;
      const sig = `${w}x${h}|${paths.map((p) => `${p.key}=${p.d}`).join(';')}`;
      setDrawn((had) => (had.sig === sig ? had : { paths, w, h, sig }));
    };
    redraw();
    const table = el.querySelector('table');
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;
    if (watch) {
      watch.observe(el);
      if (table) watch.observe(table);
      for (const card of el.querySelectorAll('[data-happening]')) watch.observe(card);
    }
    window.addEventListener('resize', redraw);
    return () => {
      watch?.disconnect();
      window.removeEventListener('resize', redraw);
    };
  });

  return (
    <svg ref={svg} className="sl-lines" aria-hidden="true" focusable="false" width={drawn.w} height={drawn.h}>
      {drawn.paths.map((p) => (
        <path key={p.key} d={p.d} className={`sl-line sl-stroke-${p.colour}`} data-storyline={p.storylineId} />
      ))}
    </svg>
  );
}
