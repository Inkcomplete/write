import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useBookSync } from './bookSync';
import { addScene, freshStore } from './testing';
import { linkProject } from '../sync/syncEngine';
import { requestSync, signIn, useSyncStatus, whenSyncIdle } from '../sync/syncScheduler';
import { MemoryProvider } from '../storage/memoryProvider';
import { setProviders } from '../storage/providers';
import { AuthRequiredError, OfflineError } from '../storage/types';
import { resetSettingsForTests, saveSettings, type Settings } from '../settings/settings';
import { resetVaultForTests, savedVaultFile, setApiKey } from '../vault/vault';
import { TEST_API_KEY, TEST_PASSPHRASE } from '../vault/testing';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.');
  await resetSettingsForTests();
  await resetVaultForTests();
});

afterEach(async () => {
  await whenSyncIdle();
  setProviders(null);
  vi.restoreAllMocks();
});

async function openBook(provider: MemoryProvider, beforeOpening?: () => void) {
  setProviders({ [provider.id]: provider });
  await linkProject(store, provider, pid);
  beforeOpening?.();
  return renderHook(() => useBookSync(pid, true));
}

const remoteSettings = async (p: MemoryProvider) => {
  const file = await p.appData!.readAppFile('settings.json');
  return file ? (JSON.parse(file.text) as Settings) : null;
};

describe('settings and the API key follow an open book in Google Drive or OneDrive', () => {
  it('settings sync runs after sign-in and after every settings or vault change, and never asks for a sign-in itself', async () => {
    const drive = new MemoryProvider(new Map(), 'gdrive');
    const read = vi.spyOn(drive.appData!, 'readAppFile');
    const view = await openBook(drive, () => drive.failNext(new AuthRequiredError('signed out')));
    await waitFor(() => expect(useSyncStatus.getState().state).toBe('auth'));
    await saveSettings({ assistant: { fix: 'ask' } });
    await whenSyncIdle();
    expect(read).not.toHaveBeenCalled(); // signed out: nothing asked of the storage

    expect(await signIn()).toBeNull();
    await waitFor(async () => expect((await remoteSettings(drive))?.assistant.fix).toBe('ask'));

    await saveSettings({ assistant: { notes: 'on' } });
    await waitFor(async () => expect((await remoteSettings(drive))?.assistant.notes).toBe('on'));

    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    const saved = JSON.stringify(await savedVaultFile());
    await waitFor(async () => expect((await drive.appData!.readAppFile('vault.json'))?.text).toBe(saved));

    // Leaving the book stops it.
    view.unmount();
    await new Promise((r) => setTimeout(r, 50)); // a sync already under way may finish
    const calls = read.mock.calls.length;
    await saveSettings({ assistant: { continue: 'on' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(read.mock.calls.length).toBe(calls);
  });

  it('works the same for OneDrive', async () => {
    const one = new MemoryProvider(new Map(), 'onedrive');
    await openBook(one);
    await waitFor(async () => expect(await remoteSettings(one)).not.toBeNull());
  });

  it('never blocks opening a book or its sync, and never changes the book’s status', async () => {
    const drive = new MemoryProvider(new Map(), 'gdrive');
    let answer: (value: null) => void = () => {};
    const read = vi.spyOn(drive.appData!, 'readAppFile').mockReturnValue(new Promise((r) => (answer = r))); // no answer yet
    const list = vi.spyOn(drive, 'list');
    await openBook(drive);
    await waitFor(() => expect(useSyncStatus.getState().state).toBe('saved'));
    await waitFor(() => expect(read).toHaveBeenCalled());
    const passes = list.mock.calls.length;
    requestSync('now');
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(passes));
    await whenSyncIdle();
    expect(useSyncStatus.getState().state).toBe('saved');
    answer(null); // let the settings sync finish, so the next test starts clean
    read.mockRestore();
  });

  it('a failing settings sync leaves the book’s status alone', async () => {
    const drive = new MemoryProvider(new Map(), 'gdrive');
    const read = vi.spyOn(drive.appData!, 'readAppFile').mockRejectedValue(new OfflineError('gone'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await openBook(drive);
    await waitFor(() => expect(read).toHaveBeenCalled());
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', problem: null });
  });

  it('a book in a folder asks nothing for settings', async () => {
    const folder = new MemoryProvider(new Map(), 'local');
    const read = vi.spyOn(folder.appData!, 'readAppFile');
    await openBook(folder);
    await waitFor(() => expect(useSyncStatus.getState().state).toBe('saved'));
    await saveSettings({ assistant: { fix: 'on' } });
    await whenSyncIdle();
    expect(read).not.toHaveBeenCalled();
  });
});
