import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { resetSettingsForTests } from '../settings/settings';
import { fakeWorker, resetAppUpdate, watchForUpdates } from './appUpdate';
import { formatDay } from './format';

let pid: string;
let stop: () => void = () => {};

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await resetSettingsForTests();
});
afterEach(() => {
  cleanup();
  stop();
  resetAppUpdate();
  location.hash = '';
  vi.restoreAllMocks();
});

/** A service-worker registration: `found` makes the check find a new version, `fail` makes it fail. */
function registration(outcome: 'none' | 'found' | 'fail') {
  const reg = {
    installing: null as ReturnType<typeof fakeWorker> | null,
    waiting: null as ReturnType<typeof fakeWorker> | null,
    update: vi.fn(async () => {
      if (outcome === 'fail') throw new TypeError('Failed to fetch');
      if (outcome === 'found') reg.installing = fakeWorker('installing');
    }),
  };
  stop = watchForUpdates(reg);
  return reg;
}

async function openSettings(hash: string) {
  openApp(hash);
  const heading = await screen.findByRole('heading', { name: 'Settings', level: 1 });
  await waitFor(() => expect(heading).toHaveFocus());
}

describe('which copy of the app is running', () => {
  it('says the build date and short commit at the foot of Settings, on the home screen and in a book', async () => {
    for (const hash of ['#/settings', `#/p/${pid}/settings`]) {
      await openSettings(hash);
      // vite.config.ts defines a fixed build for tests.
      expect(screen.getByText('Inkcomplete, version of 8 December 2026 (abc1234)')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Check for a newer version' })).toBeVisible();
      cleanup();
    }
  });

  it('the version is the last thing on the screen', async () => {
    await openSettings('#/settings');
    const main = screen.getByRole('main');
    const button = screen.getByRole('button', { name: 'Check for a newer version' });
    const buttons = main.querySelectorAll('button');
    expect(buttons[buttons.length - 1]).toBe(button);
  });

  it('checking finds nothing newer: "This is the newest version."', async () => {
    const reg = registration('none');
    await openSettings('#/settings');
    await userEvent.click(screen.getByRole('button', { name: 'Check for a newer version' }));
    expect(await screen.findByText('This is the newest version.')).toBeVisible();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  it('checking finds a newer version: says the page reloads in a moment', async () => {
    registration('found');
    await openSettings('#/settings');
    await userEvent.click(screen.getByRole('button', { name: 'Check for a newer version' }));
    expect(await screen.findByText('A newer version is ready. The page reloads in a moment.')).toBeVisible();
  });

  it('a check that cannot run (offline) says to reload', async () => {
    registration('fail');
    await openSettings('#/settings');
    await userEvent.click(screen.getByRole('button', { name: 'Check for a newer version' }));
    expect(await screen.findByText('Could not check right now. Reload the page to get the newest version.')).toBeVisible();
  });

  it('without a service worker (development) the check cannot run either', async () => {
    await openSettings('#/settings');
    await userEvent.click(screen.getByRole('button', { name: 'Check for a newer version' }));
    expect(await screen.findByText('Could not check right now. Reload the page to get the newest version.')).toBeVisible();
  });
});

describe('formatDay', () => {
  it('writes an ISO day with the full month name, whatever the time zone', () => {
    expect(formatDay('2026-12-08')).toBe('8 December 2026');
    expect(formatDay('2027-01-31')).toBe('31 January 2027');
  });
  it('gives nothing for a day it cannot read', () => {
    expect(formatDay('dev')).toBe('');
    expect(formatDay('2026-13-01')).toBe('');
  });
});
