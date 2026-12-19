import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(cleanup);
import ViewTabs from './ViewTabs';

describe('ViewTabs', () => {
  it('lists the five views and marks the current one', () => {
    render(<ViewTabs projectId="x" view="corkboard" />);
    const nav = screen.getByRole('navigation', { name: 'Views' });
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Write', 'Make a Scene · corkboard', 'Plotris · storylines', 'Rule the World · world building', 'Procrastinote · notes']);
    // The plain word is in each accessible name; the separator is for the eye only.
    expect(screen.getByRole('link', { name: 'Write' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Make a Scene corkboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Plotris storylines' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rule the World world building' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Procrastinote notes' })).toBeInTheDocument();
    // The plain word is quieter text, in its own element so a phone can hide it from view.
    expect(links[1]!.querySelector('.module-plain')?.textContent).toBe('· corkboard');
    expect(links[0]!.querySelector('.module-plain')).toBeNull();
    expect(links[3]!.querySelector('.module-plain')?.textContent).toBe('· world building');
    expect(links[4]!.querySelector('.module-plain')?.textContent).toBe('· notes');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#/p/x', '#/p/x/corkboard', '#/p/x/plot', '#/p/x/world', '#/p/x/notes']);
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null, null, null]);
  });

  it('marks Procrastinote current on the notes route, filters or not', () => {
    render(<ViewTabs projectId="x" view="notes" />);
    const links = Array.from(screen.getByRole('navigation', { name: 'Views' }).querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, null, null, null, 'page']);
    // The tab leads to the page with no filters.
    expect(screen.getByRole('link', { name: 'Procrastinote notes' })).toHaveAttribute('href', '#/p/x/notes');
  });

  it('names the writing view Script in a screenplay (D10)', () => {
    render(<ViewTabs projectId="x" view="write" kind="screenplay" />);
    const links = Array.from(screen.getByRole('navigation', { name: 'Views' }).querySelectorAll('a'));
    expect(links.map((a) => a.textContent)).toEqual(['Script', 'Make a Scene · corkboard', 'Plotris · storylines', 'Rule the World · world building', 'Procrastinote · notes']);
    expect(screen.getByRole('link', { name: 'Script' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Rule the World world building' })).toHaveAttribute('href', '#/p/x/world');
  });

  it('marks Rule the World current on the world route', () => {
    render(<ViewTabs projectId="x" view="world" />);
    expect(screen.getByRole('link', { name: 'Rule the World world building' })).toHaveAttribute('aria-current', 'page');
  });
});
