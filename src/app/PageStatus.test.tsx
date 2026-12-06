import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PageStatus, { pageStatusText } from './PageStatus';
import { formatPages, formatScenePages } from './format';

afterEach(cleanup);

const pages = (count: number, pageOf: Record<string, number>) => ({ pages: count, pageOf: new Map(Object.entries(pageOf)), rowsOf: new Map() });

describe('PageStatus', () => {
  it('reads “Page <n> of <m> · about <m> minutes” for the open scene’s first page (D9)', () => {
    const { container } = render(<PageStatus pages={pages(12, { a: 3 })} sceneId="a" />);
    expect(container.textContent).toBe('Page 3 of 12 · about 12 minutes');
  });

  it('says “about 1 minute” for a one-page script', () => {
    const { container } = render(<PageStatus pages={pages(1, { a: 1 })} sceneId="a" />);
    expect(container.textContent).toBe('Page 1 of 1 · about 1 minute');
  });

  it('is hidden for a novel (no pages), and for a scene that is not laid out (a note page)', () => {
    expect(render(<PageStatus pages={null} sceneId="a" />).container.textContent).toBe('');
    expect(render(<PageStatus pages={pages(3, { a: 1 })} sceneId="note" />).container.textContent).toBe('');
  });

  it('writes large numbers as the word counts do', () => {
    expect(pageStatusText(1000, 1200)).toBe('Page 1,000 of 1,200 · about 1,200 minutes');
  });
});

describe('page counts', () => {
  it('a book total: “1 page”, “3 pages” (F24)', () => {
    expect(formatPages(1)).toBe('1 page');
    expect(formatPages(3)).toBe('3 pages');
  });

  it('a scene or group: rows ÷ 55 to the nearest page; under one page reads “under 1 page” (F36)', () => {
    const table: [number, string][] = [
      [0, 'under 1 page'],
      [54, 'under 1 page'],
      [55, '1 page'],
      [82, '1 page'],
      [83, '2 pages'],
      [165, '3 pages'],
    ];
    for (const [rows, text] of table) expect(formatScenePages(rows)).toBe(text);
  });
});
