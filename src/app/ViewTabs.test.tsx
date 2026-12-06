import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ViewTabs from './ViewTabs';

describe('ViewTabs', () => {
  it('lists the three views and marks the current one', () => {
    render(<ViewTabs projectId="x" view="corkboard" />);
    const nav = screen.getByRole('navigation', { name: 'Views' });
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Write', 'Corkboard', 'Plot grid']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#/p/x', '#/p/x/corkboard', '#/p/x/plot']);
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null]);
  });
});
