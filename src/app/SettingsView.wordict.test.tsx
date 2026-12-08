// Step 10, T5 group 3 (preflight F8, F18, F32, section F): the two Settings sections for this
// device's choices, after Assistant and Models. Kept in localStorage; the synced settings file is
// not touched.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { FOCUS_KEY, WORDICT_KEY, usePrefs } from '../goals/prefs';

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  await freshStore();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  usePrefs.getState().reread();
});

async function openSettings() {
  openApp('#/settings');
  await screen.findByRole('heading', { level: 1, name: 'Settings' });
}

const section = (name: string) => within(screen.getByRole('region', { name }));

describe('Settings: Wordict and focus mode', () => {
  it('come after Assistant and Models, in that order', async () => {
    await openSettings();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    const models = headings.indexOf('Models');
    expect(headings.indexOf('Assistant')).toBeLessThan(models);
    expect(headings.slice(models + 1, models + 3)).toEqual(['Wordict · progress', 'Focus mode']);
  });

  it('Wordict · progress: one box, on by default, kept on this device', async () => {
    const user = userEvent.setup();
    await openSettings();
    const wordict = section('Wordict progress');
    const box = wordict.getByRole('checkbox', { name: 'Count the words I write on this device' });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription(
      'When this is off, nothing is counted on this device and the promise clock is not offered. Words already counted stay in the book’s files. Kept on this device.',
    );
    await user.click(box);
    expect(box).not.toBeChecked();
    expect(JSON.parse(localStorage.getItem(WORDICT_KEY)!)).toEqual({ count: false });
    expect(usePrefs.getState().wordict.count).toBe(false);
  });

  it('Focus mode: three boxes with their defaults, and the help with the shortcut', async () => {
    const user = userEvent.setup();
    await openSettings();
    const focus = section('Focus mode');
    const full = focus.getByRole('checkbox', { name: 'Use the full screen' });
    const middle = focus.getByRole('checkbox', { name: 'Keep the line you are typing in the middle of the screen' });
    const fade = focus.getByRole('checkbox', { name: 'Fade all paragraphs but the one you are in' });
    expect([full, middle, fade].map((b) => (b as HTMLInputElement).checked)).toEqual([true, true, false]);
    expect(
      focus.getByText('Enter focus mode with the Focus button above the text or Ctrl+Alt+F. Press Escape to leave. Kept on this device.'),
    ).toBeVisible();
    await user.click(fade);
    await user.click(full);
    expect(JSON.parse(localStorage.getItem(FOCUS_KEY)!)).toEqual({ fullScreen: false, typewriter: true, fade: true });
    expect(usePrefs.getState().focus).toEqual({ fullScreen: false, typewriter: true, fade: true });
  });

  it('follow a change made in another tab', async () => {
    await openSettings();
    localStorage.setItem(WORDICT_KEY, JSON.stringify({ count: false }));
    window.dispatchEvent(new StorageEvent('storage', { key: WORDICT_KEY }));
    expect(await section('Wordict progress').findByRole('checkbox', { name: 'Count the words I write on this device' })).not.toBeChecked();
  });
});
