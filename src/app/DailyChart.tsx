// Words written each day, as plain SVG (step 10, plan Task 7, preflight F25): no dependency, no
// animation, tokens only (the classes are in app.css), so both themes read it. One bar per day from
// the day counting began (a day before it has no bar: unknown, not zero); a day that took out more
// than it put in draws no height. The goal is a dashed line in the muted colour, labelled. The SVG
// is one image named by the summary sentence above it; the table under it says every day in words.
import { useEffect, useRef, useState } from 'react';
import { formatDay } from './format';
import { words } from './wordictText';
import { formatShortDay } from '../goals/days';
import type { SeriesDay } from '../goals/progress';

export const CHART_HEIGHT = 180;
const TOP = 14;
const BOTTOM = 22;
const LEFT = 44;
const RIGHT = 8;

/** The smallest round number (1, 2 or 5 times a power of ten) at or above `n`. */
export function roundUp(n: number): number {
  if (n <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 5, 10]) if (m * p >= n) return m * p;
  return 10 * p;
}

/** The width of the box `ref` is on, followed as it changes; `fallback` before it is measured (or where nothing can measure it). */
export function useWidth(ref: React.RefObject<HTMLElement | null>, fallback = 600): number {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const w = box.clientWidth;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export default function DailyChart({
  days,
  daily,
  labelledBy,
  width: given,
}: {
  /** Oldest first, as `series` gives them. */
  days: readonly SeriesDay[];
  daily: number | undefined;
  /** The id of the sentence that names the chart. */
  labelledBy: string;
  /** For tests: the width to draw at, in place of the measured one. */
  width?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const measured = useWidth(box);
  const width = Math.max(200, given ?? measured);
  const highest = days.reduce((m, d) => Math.max(m, d.total ?? 0), 0);
  const top = roundUp(Math.max(highest, daily ?? 0));
  const plotW = width - LEFT - RIGHT;
  const plotH = CHART_HEIGHT - TOP - BOTTOM;
  const band = plotW / Math.max(1, days.length);
  const barW = Math.max(1, band * 0.7);
  const y = (n: number) => TOP + plotH - (Math.max(0, n) / top) * plotH;
  const x = (i: number) => LEFT + i * band + (band - barW) / 2;
  const labelled = days.length ? [0, Math.floor((days.length - 1) / 2), days.length - 1] : [];
  return (
    <div className="daily-chart" ref={box}>
      <svg role="img" aria-labelledby={labelledBy} width={width} height={CHART_HEIGHT} viewBox={`0 0 ${width} ${CHART_HEIGHT}`}>
        <g aria-hidden="true">
          <line className="chart-axis" x1={LEFT} x2={width - RIGHT} y1={y(0)} y2={y(0)} />
          <text className="chart-label" x={LEFT - 6} y={y(0)} textAnchor="end" dominantBaseline="middle">
            0
          </text>
          <text className="chart-label" x={LEFT - 6} y={y(top)} textAnchor="end" dominantBaseline="middle">
            {top.toLocaleString('en-US')}
          </text>
          {days.map((d, i) =>
            d.total === null ? null : (
              <rect key={d.day} className="chart-bar" data-day={d.day} x={x(i)} y={y(d.total)} width={barW} height={y(0) - y(d.total)}>
                <title>{`${formatDay(d.day)}: ${words(d.total)}`}</title>
              </rect>
            ),
          )}
          {daily !== undefined && (
            <>
              <line className="chart-goal" x1={LEFT} x2={width - RIGHT} y1={y(daily)} y2={y(daily)} />
              <text className="chart-label" x={width - RIGHT} y={y(daily) - 4} textAnchor="end">
                {`Goal ${daily.toLocaleString('en-US')}`}
              </text>
            </>
          )}
          {[...new Set(labelled)].map((i) => (
            <text
              key={i}
              className="chart-label"
              x={LEFT + i * band + band / 2}
              y={CHART_HEIGHT - 6}
              textAnchor={i === 0 && days.length > 1 ? 'start' : i === days.length - 1 && days.length > 1 ? 'end' : 'middle'}
            >
              {formatShortDay(days[i]!.day)}
            </text>
          ))}
        </g>
      </svg>
    </div>
  );
}
