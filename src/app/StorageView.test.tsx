import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, parseHash } from './router';
import { linkProject } from '../sync/syncEngine';
import { useSyncStatus, whenSyncIdle } from '../sync/syncScheduler';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { GoogleAuthRequiredError } from '../storage/googleAuth';
import { OWNERSHIP_STATEMENT, reportDuplicate, setProviders, useStorageNotices } from '../storage/providers';
import { AuthRequiredError, type ProjectRef } from '../storage/types';
import { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let sceneId: string;
let backing: MemoryBacking;
let drive: MemoryProvider;
let folderBacking: MemoryBacking;
let folder: MemoryProvider;
let n = 0;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
  backing = new Map();
  drive = new MemoryProvider(backing, 'gdrive');
  folderBacking = new Map();
  folder = new MemoryProvider(folderBacking, 'local');
  setProviders({ gdrive: drive, local: folder });
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
  (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => undefined;
});

afterEach(async () => {
  cleanup();
  await whenSyncIdle();
  location.hash = '';
  setProviders(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  useStorageNotices.setState({ duplicates: {}, seen: [] });
});

const topBar = async () => within(await screen.findByRole('banner'));
const card = (name: string) => screen.getByRole('region', { name });
const remotePaths = (b: MemoryBacking) => [...b.values()].flatMap((p) => [...p.files.keys()]).sort();
const sceneFile = (id: string) => `manuscript/${id}.md`;

/** Another device: its own store, with a book linked to the same Drive. */
async function bookOnOtherDevice(title: string, body: string) {
  const other = new ProjectStore(`storage-other-${Date.now()}-${n++}`);
  await other.open();
  const id = (await other.createProject(title, 'novel')).id;
  await addScene(other, id, null, 'Opening', body);
  const ref = await linkProject(other, new MemoryProvider(backing, 'gdrive'), id);
  return { id, ref };
}

/** Counts the provider's listings, which every sync pass starts with. */
function countPasses(provider: MemoryProvider) {
  return vi.spyOn(provider, 'list');
}

describe('storage routes', () => {
  it('parses #/storage and #/p/<id>/storage', () => {
    expect(parseHash('#/storage')).toEqual({ name: 'open' });
    expect(parseHash('#/p/abc123/storage')).toEqual({ name: 'storage', projectId: 'abc123' });
  });
});

describe('book storage screen', () => {
  it('book storage screen offers "Google Drive", "A folder on this computer" and "This device only"', async () => {
    openApp(`#/p/${pid}/storage`);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Where this book is kept' });
    await waitFor(() => expect(heading).toHaveFocus());
    for (const name of ['Google Drive', 'A folder on this computer', 'This device only']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeVisible();
    }
    expect(screen.getByText(OWNERSHIP_STATEMENT)).toBeVisible();
    expect(
      within(card('Google Drive')).getByText(
        'Inkcomplete can only see the files it creates in your Drive, not your other files.',
      ),
    ).toBeVisible();
    expect(within(card('A folder on this computer')).getByText('Chrome and Edge on a computer only.')).toBeVisible();
    expect(within(card('This device only')).getByText('In use')).toBeVisible();
    expect((await topBar()).getByRole('link', { name: 'Storage' })).toHaveAttribute('href', `#/p/${pid}/storage`);
  });

  it('linking a book to Drive connects, uploads it and shows "Saved to Google Drive"', async () => {
    const connect = vi.spyOn(drive, 'connect');
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(await (await topBar()).findByText('Saved to Google Drive')).toBeVisible();
    expect(await screen.findByText('This book is now saved to Google Drive.')).toBeVisible();
    expect(remotePaths(backing)).toEqual([sceneFile(sceneId), 'project.json']);
    expect((await store.getBinding(pid))?.provider).toBe('gdrive');
    expect(within(card('Google Drive')).getByText('In use')).toBeVisible();
    expect(within(card('Google Drive')).getByText('Saved in Google Drive, in Inkcomplete / The Salt Road.')).toBeVisible();
  });

  it('linking to a folder works the same way', async () => {
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use a folder' }));
    expect(await (await topBar()).findByText('Saved to folder')).toBeVisible();
    expect(remotePaths(folderBacking)).toEqual([sceneFile(sceneId), 'project.json']);
  });

  it('Drive is disabled with the not-set-up text when there is no client id', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    openApp(`#/p/${pid}/storage`);
    const use = await screen.findByRole('button', { name: 'Use Google Drive' });
    expect(use).toBeDisabled();
    expect(within(card('Google Drive')).getByText('Google Drive is not set up on this copy of Inkcomplete.')).toBeVisible();
  });

  it('the folder option is disabled with "Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export." when unsupported', async () => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    openApp(`#/p/${pid}/storage`);
    expect(await screen.findByRole('button', { name: 'Use a folder' })).toBeDisabled();
    expect(
      within(card('A folder on this computer')).getByText(
        'Your browser cannot save to a folder. Use Chrome or Edge on a computer, or keep using zip export.',
      ),
    ).toBeVisible();
  });

  it('"Stop syncing" unlinks the book, keeps the local copy and leaves the remote files', async () => {
    await linkProject(store, drive, pid);
    openApp(`#/p/${pid}/storage`);
    expect(await (await topBar()).findByText('Saved to Google Drive')).toBeVisible();
    const before = remotePaths(backing);
    const stop = within(card('Google Drive')).getByRole('button', { name: 'Stop syncing' });
    await userEvent.click(stop);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Stop syncing' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop syncing' }));
    expect(await (await topBar()).findByText('Saved on this device')).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    expect((await store.readScene(pid, sceneId)).body).toBe('The river dropped.');
    expect(remotePaths(backing)).toEqual(before);
    // Every file is new to whatever storage the book is linked to next.
    expect((await store.syncSnapshot(pid)).files.every((f) => f.dirty && f.remoteRev === null)).toBe(true);
    expect(within(card('This device only')).getByText('In use')).toBeVisible();
  });

  it('cancelling "Stop syncing" changes nothing and puts focus back', async () => {
    await linkProject(store, drive, pid);
    openApp(`#/p/${pid}/storage`);
    const stop = await within(await screen.findByRole('region', { name: 'Google Drive' })).findByRole('button', {
      name: 'Stop syncing',
    });
    await userEvent.click(stop);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(stop).toHaveFocus();
    expect((await store.getBinding(pid))?.provider).toBe('gdrive');
  });

  it('a failed link (provider error) leaves the book unlinked and shows the reason', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(drive, 'createProject').mockRejectedValueOnce(new Error('Drive is down'));
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('The book was not linked. Something went wrong. Try again.')).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    expect((await topBar()).getByText('Saved on this device')).toBeVisible();
    expect(error).toHaveBeenCalled();
  });

  it('a link that fails after the book was bound is undone, and no sync runs for it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = drive.write.bind(drive);
    let writes = 0;
    vi.spyOn(drive, 'write').mockImplementation(async (...args) => {
      if (++writes === 2) throw new Error('lost in the middle');
      return write(...args);
    });
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('The book was not linked. Something went wrong. Try again.')).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    expect((await store.syncSnapshot(pid)).files.every((f) => f.dirty && f.remoteRev === null)).toBe(true);
    const passes = countPasses(drive);
    act(() => void window.dispatchEvent(new Event('focus')));
    await whenSyncIdle();
    expect(passes).not.toHaveBeenCalled();
    expect(useSyncStatus.getState().state).toBe('device');
  });

  it('a response lost while creating the folder leaves the book unlinked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    drive.failAfterNext(new Error('response lost'));
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('The book was not linked. Something went wrong. Try again.')).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    // Trying again links it.
    await userEvent.click(screen.getByRole('button', { name: 'Use Google Drive' }));
    expect(await (await topBar()).findByText('Saved to Google Drive')).toBeVisible();
  });

  it('words a blocked Google sign-in window in plain words and links nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    drive.failNext(new GoogleAuthRequiredError('raw', 'popup_failed_to_open'));
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(
      await screen.findByText(
        'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/popup_failed_to_open/)).toBeNull();
    expect(await store.getBinding(pid)).toBeNull();
  });

  it('after a folder permission is refused, "Choose another folder" asks again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    folder.failNext(new AuthRequiredError('Permission to use the folder was not given'));
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use a folder' }));
    expect(await screen.findByText('Inkcomplete was not allowed to use that folder.')).toBeVisible();
    const connect = vi.spyOn(folder, 'connect');
    await userEvent.click(screen.getByRole('button', { name: 'Choose another folder' }));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(await (await topBar()).findByText('Saved to folder')).toBeVisible();
  });

  it('shows a Drive duplicate once as a calm notice for the book it is in', async () => {
    const ref = await linkProject(store, drive, pid);
    reportDuplicate(ref.id, sceneFile(sceneId));
    reportDuplicate('another-book', 'project.json');
    openApp(`#/p/${pid}/storage`);
    const notice = await screen.findByText(
      `Google Drive holds two copies of ${sceneFile(sceneId)}. Inkcomplete uses the newer one.`,
    );
    expect(notice).toBeVisible();
    expect(screen.queryByText(/two copies of project\.json/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByText(/two copies of/)).toBeNull();
  });

  it.each([
    ['remote-format', 'This book was saved by a newer version of Inkcomplete. Update the app on this device.'],
    ['remote-corrupt', 'The book’s file in storage could not be read. Your copy on this device is safe.'],
  ] as const)('explains a %s problem in a plain sentence', async (problem, text) => {
    await linkProject(store, drive, pid);
    const r = (await store.getBinding(pid))!.ref as ProjectRef;
    const { revision } = await drive.read(r, 'project.json');
    const manifest =
      problem === 'remote-format'
        ? JSON.stringify({ ...JSON.parse((await drive.read(r, 'project.json')).text), formatVersion: 99 })
        : '{ not json';
    await drive.write(r, 'project.json', manifest, revision);
    openApp(`#/p/${pid}`);
    await userEvent.click(await (await topBar()).findByRole('button', { name: 'Needs your attention' }));
    expect(location.hash).toBe(`#/p/${pid}/storage`);
    expect(await screen.findByText(text)).toBeVisible();
  });
});

describe('opening a book from storage', () => {
  it('home screen "Open a book from storage" lists remote books not yet on this device and downloads the chosen one', async () => {
    const remote = await bookOnOtherDevice('The Lighthouse', 'The lamp turned.');
    openApp('#/');
    await userEvent.click(await screen.findByRole('link', { name: 'Open a book from storage' }));
    expect(location.hash).toBe('#/storage');
    expect(await screen.findByRole('heading', { level: 1, name: 'Open a book from storage' })).toBeVisible();
    expect(screen.getByText(OWNERSHIP_STATEMENT)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Look in Google Drive' }));
    const books = await screen.findByRole('list', { name: 'Books in Google Drive' });
    await userEvent.click(within(books).getByRole('button', { name: 'Open The Lighthouse' }));
    await waitFor(() => expect(location.hash).toBe(bookHref(remote.id)));
    const local = await store.listProjects();
    expect(local.map((p) => p.title).sort()).toEqual(['The Lighthouse', 'The Salt Road']);
    const [scene] = await store.sceneIndex(remote.id);
    expect((await store.readScene(remote.id, scene!.id)).body).toBe('The lamp turned.');
    expect((await store.getBinding(remote.id))?.provider).toBe('gdrive');
    expect(await (await topBar()).findByText('Saved to Google Drive')).toBeVisible();
  });

  it('a remote book already on this device is shown as "Already here" and links to it', async () => {
    await linkProject(store, drive, pid);
    openApp('#/storage');
    await userEvent.click(await screen.findByRole('button', { name: 'Look in Google Drive' }));
    const books = await screen.findByRole('list', { name: 'Books in Google Drive' });
    const item = within(books).getByText('The Salt Road').closest('li')!;
    expect(within(item).getByRole('link', { name: 'Already here' })).toHaveAttribute('href', bookHref(pid));
    expect(within(item).queryByRole('button')).toBeNull();
  });

  it('an empty book folder says so and nothing is made on this device', async () => {
    backing.set('mem-empty', { title: 'Left over', files: new Map() });
    openApp('#/storage');
    await userEvent.click(await screen.findByRole('button', { name: 'Look in Google Drive' }));
    const books = await screen.findByRole('list', { name: 'Books in Google Drive' });
    const item = within(books).getByText('Left over').closest('li')!;
    expect(within(item).getByText('That folder has no book in it yet.')).toBeVisible();
    expect(within(item).queryByRole('button')).toBeNull();
  });

  it('a book folder emptied after listing says so when opened, and nothing is made', async () => {
    const remote = await bookOnOtherDevice('The Lighthouse', 'The lamp turned.');
    openApp('#/storage');
    await userEvent.click(await screen.findByRole('button', { name: 'Look in Google Drive' }));
    const open = await screen.findByRole('button', { name: 'Open The Lighthouse' });
    backing.get(remote.ref.id)!.files.delete('project.json');
    await userEvent.click(open);
    expect(await screen.findByText('That folder has no book in it yet.')).toBeVisible();
    expect((await store.listProjects()).map((p) => p.id)).toEqual([pid]);
  });

  it('a folder is chosen the same way', async () => {
    const other = new ProjectStore(`storage-folder-${Date.now()}-${n++}`);
    await other.open();
    const id = (await other.createProject('The Orchard', 'novel')).id;
    await linkProject(other, new MemoryProvider(folderBacking, 'local'), id);
    openApp('#/storage');
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a folder' }));
    const books = await screen.findByRole('list', { name: 'Books in the folder' });
    await userEvent.click(within(books).getByRole('button', { name: 'Open The Orchard' }));
    await waitFor(() => expect(location.hash).toBe(bookHref(id)));
    expect((await store.getBinding(id))?.provider).toBe('local');
  });
});

describe('sync follows the open book', () => {
  it('opening a linked book starts sync; leaving stops it', async () => {
    await linkProject(store, drive, pid);
    const passes = countPasses(drive);
    openApp(bookHref(pid, sceneId));
    expect(await (await topBar()).findByText('Saved to Google Drive')).toBeVisible();
    await act(() => whenSyncIdle());
    const opened = passes.mock.calls.length;
    expect(opened).toBeGreaterThan(0);

    // The storage and conflict screens of the same book keep the same sync running.
    act(() => void (location.hash = `#/p/${pid}/storage`));
    await screen.findByRole('heading', { level: 1, name: 'Where this book is kept' });
    act(() => void (location.hash = `#/p/${pid}/conflicts`));
    await screen.findByRole('heading', { level: 1, name: 'Needs your attention' });
    await act(() => whenSyncIdle());
    expect(passes.mock.calls.length).toBe(opened);
    act(() => void window.dispatchEvent(new Event('focus')));
    await act(() => whenSyncIdle());
    expect(passes.mock.calls.length).toBe(opened + 1);

    act(() => void (location.hash = '#/'));
    await screen.findByRole('heading', { level: 1, name: /Inkcomplete/ });
    await act(() => whenSyncIdle());
    passes.mockClear();
    act(() => void window.dispatchEvent(new Event('focus')));
    await whenSyncIdle();
    expect(passes).not.toHaveBeenCalled();
    expect(useSyncStatus.getState().state).toBe('device');
  });

  it('an unlinked book starts no sync', async () => {
    const passes = countPasses(drive);
    openApp(bookHref(pid, sceneId));
    expect(await (await topBar()).findByText('Saved on this device')).toBeVisible();
    act(() => void window.dispatchEvent(new Event('focus')));
    await whenSyncIdle();
    expect(passes).not.toHaveBeenCalled();
  });
});

describe('privacy page', () => {
  let page = '';
  beforeEach(() => {
    page = readFileSync(resolve(process.cwd(), 'public/privacy.html'), 'utf8');
  });

  it('privacy page states what is stored where and that nothing is sent to the project', () => {
    expect(page).toContain(OWNERSHIP_STATEMENT);
    expect(page).toContain('Inkcomplete can only see the files it creates in your Drive, not your other files.');
    expect(page).toMatch(/no analytics/i);
    expect(page).toMatch(/no cookies/i);
    expect(page).toMatch(/memory only/i);
    expect(page).toContain('Google Account → Security → Third-party access');
    expect(page).toContain('drive.file');
    expect(page).toContain('drive.appdata');
  });

  it('is a static page: no scripts and nothing loaded from elsewhere', () => {
    expect(page).not.toMatch(/<script/i);
    // Links are fine (nothing loads until clicked); nothing may be fetched from another site.
    expect(page).not.toMatch(/\bsrc=["']?(https?:)?\/\//i);
    expect(page).not.toMatch(/<link[^>]+href=["']?(https?:)?\/\//i);
    expect(page).not.toMatch(/@import|url\(/i);
    expect(page).toMatch(/prefers-color-scheme:\s*dark/);
  });
});
