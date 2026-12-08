// Step 10, T5 (plan Task 7, preflight F25): the daily chart, plain SVG.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import DailyChart, { CHART_HEIGHT, roundUp } from './DailyChart';
import { todayLine, words, summarySentence } from './wordictText';
import type { SeriesDay } from '../goals/progress';

afterEach(cleanup);

const days: SeriesDay[] = [
  { day: '2026-12-01', total: null, met: null },
  { day: '2026-12-02', total: 400, met: false },
  { day: '2026-12-03', total: -20, met: false },
  { day: '2026-12-04', total: 800, met: true },
];

function draw(daily?: number) {
  render(
    <>
      <p id="sum">Four days</p>
      <DailyChart days={days} daily={daily} labelledBy="sum" width={400} />
    </>,
  );
  return document.querySelector('svg')!;
}

describe('DailyChart', () => {
  it('rounds the scale up to a round number', () => {
    expect([0, 1, 7, 10, 11, 380, 800, 1001, 2600].map(roundUp)).toEqual([10, 1, 10, 10, 20, 500, 1000, 2000, 5000]);
  });

  it('is one image named by the sentence, drawn at the width given and 180 px high', () => {
    const svg = draw();
    expect(screen.getByRole('img', { name: 'Four days' })).toBe(svg);
    expect(svg).toHaveAttribute('width', '400');
    expect(svg).toHaveAttribute('height', String(CHART_HEIGHT));
    expect(svg.querySelector('g')).toHaveAttribute('aria-hidden', 'true');
  });

  it('draws no bar before counting began, a zero-height bar for a negative day, heights in proportion', () => {
    const svg = draw();
    const bars = [...svg.querySelectorAll('rect.chart-bar')];
    expect(bars.map((b) => b.getAttribute('data-day'))).toEqual(['2026-12-02', '2026-12-03', '2026-12-04']);
    const h = bars.map((b) => Number(b.getAttribute('height')));
    expect(h[1]).toBe(0);
    expect(h[2]! / h[0]!).toBeCloseTo(2);
    expect(bars.map((b) => b.querySelector('title')!.textContent)).toEqual([
      '2 December 2026: 400 words',
      '3 December 2026: −20 words',
      '4 December 2026: 800 words',
    ]);
    expect([...svg.querySelectorAll('text')].map((t) => t.textContent)).toEqual(['0', '1,000', '1 Dec', '2 Dec', '4 Dec']);
  });

  it('draws the daily goal as a labelled line, and the scale reaches it', () => {
    const svg = draw(1500);
    expect(svg.querySelector('line.chart-goal')).not.toBeNull();
    const texts = [...svg.querySelectorAll('text')].map((t) => t.textContent);
    expect(texts).toContain('Goal 1,500');
    expect(texts).toContain('2,000');
  });
});

describe('Wordict sentences', () => {
  it('one word, many, and a minus', () => {
    expect(words(1)).toBe('1 word');
    expect(words(1234)).toBe('1,234 words');
    expect(todayLine(-35, undefined)).toBe('−35 words today');
    expect(todayLine(1, undefined)).toBe('1 word today');
    expect(todayLine(1, 500)).toBe('1 of 500 words today');
    expect(todayLine(500, 500)).toBe('Goal met today');
  });

  it('the summary over one day since counting began', () => {
    expect(summarySentence({ sum: 12, average: 12, known: 1, sinceStart: true, metDays: 0, best: null }, 14, 500)).toBe(
      '12 words in the 1 day since counting began, about 12 a day. 0 of those days reached today’s daily goal.',
    );
  });
});
