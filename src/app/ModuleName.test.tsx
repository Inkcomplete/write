import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ModuleName, { MODULES } from './ModuleName';

afterEach(cleanup);

describe('ModuleName', () => {
  it('names the progress module Wordict, with the plain word in the accessible name', () => {
    expect(MODULES.wordict).toEqual({ name: 'Wordict', plain: 'progress' });
    render(
      <a href="#/p/x/progress">
        <ModuleName module="wordict" />
      </a>,
    );
    const link = screen.getByRole('link', { name: 'Wordict progress' });
    expect(link.textContent).toBe('Wordict · progress');
    expect(link.querySelector('.module-plain')?.textContent).toBe('· progress');
  });
});
