import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SyncStatus from './SyncStatus';
import { freshStore } from './testing';
import { useSaveStatus } from './autosave';
import { linkProject } from '../sync/syncEngine';
import { startSync, useSyncStatus, whenSyncIdle, type SyncStatusState } from '../sync/syncScheduler';
import { MemoryProvider } from '../storage/memoryProvider';
import { AuthRequiredError } from '../storage/types';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let stop: (() => void) | null = null;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  stop?.();
  stop = null;
  await whenSyncIdle();
  cleanup();
  vi.restoreAllMocks();
});

const show = (status: Partial<SyncStatusState>) => {
  useSyncStatus.setState({ state: 'device', waiting: 0, provider: null, clashes: [], ...status });
  render(<SyncStatus projectId={pid} />);
};

describe('top-bar save status', () => {
  it.each<[Partial<SyncStatusState>, string]>([
    [{ state: 'device' }, 'Saved on this device'],
    [{ state: 'saved', provider: 'gdrive' }, 'Saved to Google Drive'],
    [{ state: 'saved', provider: 'onedrive' }, 'Saved to OneDrive'],
    [{ state: 'saved', provider: 'local' }, 'Saved to folder'],
    [{ state: 'saving', provider: 'gdrive' }, 'Saving…'],
    [{ state: 'offline', provider: 'gdrive', waiting: 2 }, 'Offline · 2 changes waiting'],
    [{ state: 'auth', provider: 'gdrive' }, 'Sign in to keep saving'],
    [{ state: 'attention', provider: 'gdrive' }, 'Needs your attention'],
  ])('status shows each of the eight exact strings in the matching state: %o', (status, text) => {
    show(status);
    expect(screen.getByText(text, { exact: true })).toBeVisible();
  });

  it('"Offline · 1 change waiting" / "Offline · 3 changes waiting"', () => {
    show({ state: 'offline', provider: 'gdrive', waiting: 1 });
    expect(screen.getByText('Offline · 1 change waiting', { exact: true })).toBeVisible();
    cleanup();
    show({ state: 'offline', provider: 'gdrive', waiting: 3 });
    expect(screen.getByText('Offline · 3 changes waiting', { exact: true })).toBeVisible();
  });

  it('"Not saved" (a local save failed) wins over every sync status', () => {
    useSaveStatus.setState({ failed: true });
    show({ state: 'saved', provider: 'gdrive' });
    expect(screen.getByText('Not saved', { exact: true })).toBeVisible();
    expect(screen.queryByText('Saved to Google Drive')).toBeNull();
    useSaveStatus.setState({ failed: false });
  });

  it('"Needs your attention" is a button that opens the conflict screen', async () => {
    show({ state: 'attention', provider: 'gdrive' });
    await userEvent.click(screen.getByRole('button', { name: 'Needs your attention' }));
    expect(location.hash).toBe(`#/p/${pid}/conflicts`);
  });

  it('"Sign in to keep saving" is a button that connects, then syncs at once', async () => {
    const provider = new MemoryProvider(new Map(), 'gdrive');
    await linkProject(store, provider, pid);
    provider.failNext(new AuthRequiredError('expired'));
    stop = startSync(pid, provider);
    await whenSyncIdle();
    render(<SyncStatus projectId={pid} />);
    const connect = vi.spyOn(provider, 'connect');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to keep saving' }));
    await whenSyncIdle();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Saved to Google Drive')).toBeVisible();
  });
});
