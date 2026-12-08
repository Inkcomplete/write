import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SyncStatus from './SyncStatus';
import { freshStore } from './testing';
import { useSaveStatus } from './autosave';
import { linkProject } from '../sync/syncEngine';
import { startSync, useSyncStatus, whenSyncIdle, type SyncStatusState } from '../sync/syncScheduler';
import { MemoryProvider } from '../storage/memoryProvider';
import { AuthRequiredError } from '../storage/types';
import { GDriveProvider } from '../storage/gdriveProvider';
import { GoogleAuth, GoogleAuthRequiredError } from '../storage/googleAuth';
import { setGoogleAuth } from '../storage/providers';
import { fakeDrive } from '../storage/testing/fakeDrive';
import type { ProjectStore } from '../store/projectStore';
import { resetStorageKeysForTests, saveStorageKeys } from '../vault/storageKeys';
import { FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';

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
    [{ state: 'saved', provider: 's3' }, 'Saved to S3 storage'],
    [{ state: 'saving', provider: 'gdrive' }, 'Saving…'],
    [{ state: 'offline', provider: 'gdrive', waiting: 2 }, 'Offline · 2 changes waiting'],
    [{ state: 'auth', provider: 'gdrive' }, 'Sign in to keep saving'],
    [{ state: 'attention', provider: 'gdrive' }, 'Needs your attention'],
  ])('status shows each of the exact strings in the matching state: %o', (status, text) => {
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

  it('compact (the focus bar): nothing while all is saved or being saved, the same words otherwise', () => {
    const compact = (status: Partial<SyncStatusState>) => {
      cleanup();
      useSyncStatus.setState({ state: 'device', waiting: 0, provider: null, clashes: [], ...status });
      return render(<SyncStatus projectId={pid} compact />).container;
    };
    // Nothing to see or hear: only the empty live region the not-signed-in warning would arrive in.
    const quiet = (c: HTMLElement) => {
      expect(c).toHaveTextContent('');
      expect(c.querySelectorAll('a, button')).toHaveLength(0);
    };
    quiet(compact({ state: 'device' }));
    quiet(compact({ state: 'saved', provider: 'gdrive' }));
    quiet(compact({ state: 'saving', provider: 'gdrive', waiting: 1 }));
    compact({ state: 'auth', provider: 'onedrive' });
    expect(screen.getByText('Not signed in to OneDrive. Your work is saved on this device.')).toBeVisible();
    compact({ state: 'offline', provider: 'gdrive', waiting: 2 });
    expect(screen.getByText('Offline · 2 changes waiting', { exact: true })).toBeVisible();
    compact({ state: 'attention', provider: 'gdrive' });
    expect(screen.getByRole('button', { name: 'Needs your attention' })).toBeVisible();
    useSaveStatus.setState({ failed: true });
    compact({ state: 'saved', provider: 'gdrive' });
    expect(screen.getByText('Not saved', { exact: true })).toBeVisible();
    useSaveStatus.setState({ failed: false });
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

  describe('with S3 storage (no sign-in: keys to unlock or enter)', () => {
    afterEach(() => resetStorageKeysForTests());
    const connection = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

    it('keys not saved here: "Enter your storage keys to keep saving" goes to the storage screen, never a sign-in', async () => {
      await resetStorageKeysForTests();
      const connect = vi.spyOn(MemoryProvider.prototype, 'connect');
      show({ state: 'auth', provider: 's3' });
      await userEvent.click(await screen.findByRole('button', { name: 'Enter your storage keys to keep saving' }));
      expect(location.hash).toBe(`#/p/${pid}/storage`);
      expect(connect).not.toHaveBeenCalled();
      expect(screen.queryByText(/Sign in|Google|Microsoft/)).toBeNull();
    });

    it('keys saved but locked: "Unlock to keep saving" goes to the storage screen', async () => {
      await saveStorageKeys(connection, FAKE_S3_KEYS, 'correct horse battery staple');
      await resetStorageKeysForTests({ keepStorage: true });
      show({ state: 'auth', provider: 's3' });
      await userEvent.click(await screen.findByRole('button', { name: 'Unlock to keep saving' }));
      expect(location.hash).toBe(`#/p/${pid}/storage`);
    });
  });

  describe('with Google Drive', () => {
    async function expiredDrive() {
      const drive = fakeDrive();
      const auth = drive.auth();
      const provider = new GDriveProvider(auth, drive.fetch, { sleep: async () => {} });
      await linkProject(store, provider, pid);
      const getToken = vi.spyOn(auth, 'getToken');
      getToken.mockRejectedValueOnce(new AuthRequiredError('expired'));
      stop = startSync(pid, provider);
      await act(() => whenSyncIdle());
      return { getToken };
    }

    it('"Sign in to keep saving" asks Google interactively inside the click, then syncs', async () => {
      const { getToken } = await expiredDrive();
      render(<SyncStatus projectId={pid} />);
      getToken.mockClear();
      fireEvent.click(screen.getByRole('button', { name: 'Sign in to keep saving' }));
      // Called synchronously within the click (a user gesture), so the sign-in window may open.
      expect(getToken).toHaveBeenCalledWith(true);
      await act(() => whenSyncIdle());
      expect(await screen.findByText('Saved to Google Drive')).toBeVisible();
    });

    it('pointing at "Sign in to keep saving" loads Google\'s sign-in script ahead of the click', async () => {
      vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
      const auth = new GoogleAuth('test-client.apps.googleusercontent.com', vi.fn());
      const preload = vi.spyOn(auth, 'preload').mockResolvedValue();
      setGoogleAuth(auth);
      try {
        await expiredDrive();
        render(<SyncStatus projectId={pid} />);
        fireEvent.pointerEnter(screen.getByRole('button', { name: 'Sign in to keep saving' }));
        expect(preload).toHaveBeenCalledTimes(1);
      } finally {
        setGoogleAuth(null);
        vi.unstubAllEnvs();
      }
    });

    it('a blocked sign-in window is explained in plain words, never by its code', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { getToken } = await expiredDrive();
      render(<SyncStatus projectId={pid} />);
      getToken.mockRejectedValueOnce(new GoogleAuthRequiredError('raw', 'popup_failed_to_open'));
      await userEvent.click(screen.getByRole('button', { name: 'Sign in to keep saving' }));
      expect(
        await screen.findByText('Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.'),
      ).toBeVisible();
      expect(screen.queryByText(/popup_failed_to_open/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Sign in to keep saving' })).toBeVisible();
    });
  });
});
