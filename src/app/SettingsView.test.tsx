import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { loadSettings, resetSettingsForTests, settingsDb } from '../settings/settings';
import { parseHash } from './router';

let pid: string;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await resetSettingsForTests();
});
afterEach(() => {
  cleanup();
  location.hash = '';
  vi.restoreAllMocks();
});

describe('settings route', () => {
  it('parses the general and per-book settings hashes', () => {
    expect(parseHash('#/settings')).toEqual({ name: 'settings', projectId: null });
    expect(parseHash('#/p/abc/settings')).toEqual({ name: 'settings', projectId: 'abc' });
  });
});

describe('settings screen', () => {
  it('shows the three switches with their options and saves on change', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const fix = await screen.findByRole('radiogroup', { name: 'Fix spelling and typos' });
    expect(fix.querySelectorAll('input')).toHaveLength(3);
    expect(screen.getByRole('radiogroup', { name: 'Continue my sentence' }).querySelectorAll('input')).toHaveLength(2);
    expect(screen.getByRole('radiogroup', { name: 'Notes on my scene' }).querySelectorAll('input')).toHaveLength(2);
    await user.click(screen.getByRole('radio', { name: 'Ask me first' }));
    await waitFor(async () => expect((await loadSettings()).assistant.fix).toBe('ask'));
    expect(screen.getByRole('radio', { name: 'Ask me first' })).toBeChecked();
    await user.click(within3('Notes on my scene', 'On'));
    await waitFor(async () => expect((await loadSettings()).assistant.notes).toBe('on'));
  });

  it('model fields show the defaults and "Reset to default" restores them', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const fast = await screen.findByLabelText('Model for fixes and continuations');
    expect(fast).toHaveValue(DEFAULT_FAST_MODEL);
    expect(screen.getByLabelText('Model for notes and questions')).toHaveValue(DEFAULT_DEEP_MODEL);
    await user.clear(fast);
    await user.type(fast, 'my-model');
    await user.tab();
    await waitFor(async () => expect((await loadSettings()).models.fast).toBe('my-model'));
    await user.click(screen.getAllByRole('button', { name: 'Reset to default' })[0]!);
    await waitFor(async () => expect((await loadSettings()).models.fast).toBe(DEFAULT_FAST_MODEL));
    expect(fast).toHaveValue(DEFAULT_FAST_MODEL);
  });

  it('per-book switch "Assistant off for this book" is offered when opened from a book', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.queryByRole('checkbox', { name: 'Assistant off for this book' })).toBeNull();
    cleanup();
    openApp(`#/p/${pid}/settings`);
    const box = await screen.findByRole('checkbox', { name: 'Assistant off for this book' });
    expect(await screen.findByText('The Salt Road')).toBeInTheDocument();
    await user.click(box);
    await waitFor(async () => expect((await loadSettings()).perBook[pid]).toEqual({ assistantOff: true }));
    expect(box).toBeChecked();
  });

  it('a storage failure shows "Could not save on this device." and keeps the previous value', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    vi.spyOn(settingsDb.rows, 'put').mockRejectedValue(new Error('full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await user.click(screen.getByRole('radio', { name: 'Ask me first' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save on this device.');
    expect(screen.getByRole('radio', { name: 'Ask me first' })).not.toBeChecked();
    expect(within3('Fix spelling and typos', 'Off')).toBeChecked();
  });
});

function within3(group: string, option: string): HTMLElement {
  const g = screen.getByRole('radiogroup', { name: group });
  return Array.from(g.querySelectorAll('input')).find((i) => i.parentElement?.textContent === option)!;
}
