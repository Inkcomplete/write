import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from './App';

describe('App', () => {
  it('shows the name and tagline', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
    expect(screen.getByText('Every book starts unfinished.')).toBeVisible();
  });
});
