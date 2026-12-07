import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ProcrastinoteView from './ProcrastinoteView';

afterEach(cleanup);

describe('ProcrastinoteView', () => {
  it('is headed “Procrastinote · notes”, with its tagline under the heading', () => {
    render(<ProcrastinoteView />);
    const h1 = screen.getByRole('heading', { level: 1, name: 'Procrastinote notes' });
    expect(h1).toHaveTextContent('Procrastinote · notes');
    expect(h1.querySelector('.module-plain')?.textContent).toBe('· notes');
    expect(h1.nextElementSibling).toHaveTextContent('Feels like work. Isn’t writing.');
    expect(screen.getByRole('main')).toContainElement(h1);
  });
});
