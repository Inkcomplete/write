import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);
import ViewTabs from './ViewTabs';

describe('ViewTabs', () => {
  it('lists the three views and marks the current one', () => {
    render(<ViewTabs projectId="x" view="corkboard" />);
    const nav = screen.getByRole('navigation', { name: 'Views' });
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Write', 'Make a Scene · corkboard', 'Plotris · plot grid']);
    // The plain word is in each accessible name; the separator is for the eye only.
    expect(screen.getByRole('link', { name: 'Write' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Make a Scene corkboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Plotris plot grid' })).toBeInTheDocument();
    // The plain word is quieter text, in its own element so a phone can hide it from view.
    expect(links[1]!.querySelector('.module-plain')?.textContent).toBe('· corkboard');
    expect(links[0]!.querySelector('.module-plain')).toBeNull();
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#/p/x', '#/p/x/corkboard', '#/p/x/plot']);
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null]);
  });

  it('names the writing view Script in a screenplay (D10)', () => {
    render(<ViewTabs projectId="x" view="write" kind="screenplay" />);
    const links = Array.from(screen.getByRole('navigation', { name: 'Views' }).querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Script', 'Make a Scene · corkboard', 'Plotris · plot grid']);
    expect(screen.getByRole('link', { name: 'Script' })).toHaveAttribute('aria-current', 'page');
  });
});
