import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, parseHash } from './router';
import { linkProject, syncOnce } from '../sync/syncEngine';
import { useSyncStatus, whenPicturesIdle, whenSyncIdle } from '../sync/syncScheduler';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { GoogleAuth, GoogleAuthRequiredError, type GisApi } from '../storage/googleAuth';
import { MicrosoftAuth } from '../storage/microsoftAuth';
import {
  OWNERSHIP_STATEMENT,
  PickCancelledError,
  reportDuplicate,
  setGoogleAuth,
  setProviders,
  useStorageNotices,
} from '../storage/providers';
import { AuthRequiredError, OfflineError, type ProjectRef } from '../storage/types';
import { serializeManifest } from '../project/manifest';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { ProjectStore, type ProviderId as ProjectStoreProviderId } from '../store/projectStore';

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
  const ref = (await linkProject(other, new MemoryProvider(backing, 'gdrive'), id)).ref;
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
  it('leads back to the book: a "Back to the book" link above the heading, and the book title in the header', async () => {
    openApp(`#/p/${pid}/storage`);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Where this book is kept' });
    const back = screen.getByRole('link', { name: 'Back to the book' });
    expect(back).toHaveAttribute('href', bookHref(pid));
    expect(back.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const header = screen.getByRole('banner');
    const title = within(header).getByRole('heading', { level: 1 });
    expect(within(title).getByRole('link')).toHaveAttribute('href', bookHref(pid));
    await userEvent.click(back);
    expect(await screen.findByRole('navigation', { name: 'Binder' })).toBeVisible();
  });

  it('book storage screen offers "Google Drive", "A folder on this computer" and "This device only"', async () => {
    openApp(`#/p/${pid}/storage`);
    const heading = await screen.findByRole('heading', { level: 1, name: 'Where this book is kept' });
    await waitFor(() => expect(heading).toHaveFocus());
    for (const name of ['Google Drive', 'A folder on this computer', 'This device only']) {
      expect(await screen.findByRole('heading', { level: 2, name })).toBeVisible(); // the cards load after the heading
    }
    expect(screen.getByText(OWNERSHIP_STATEMENT)).toBeVisible();
    expect(
      within(card('Google Drive')).getByText(
        'Inkcomplete can only see the files it creates in your Drive, not your other files.',
      ),
    ).toBeVisible();
    expect(within(card('A folder on this computer')).getByText('Chrome and Edge on a computer only.')).toBeVisible();
    expect(within(card('This device only')).getByText('In use')).toBeVisible();
    // The header's save status leads here (step 6b).
    expect(await (await topBar()).findByRole('link', { name: 'Saved on this device' })).toHaveAttribute('href', `#/p/${pid}/storage`);
  });

  it('a word record that cannot go up does not make the link say "in a moment": the text is all saved', async () => {
    // This device's record cannot be read, so it is left where it is and never pushed: it stays waiting.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.writeRawFile(pid, 'stats/k3j4h5g6f7d8.json', '{ "formatVersion": 1, "device": ');
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('This book is now saved to Google Drive.')).toBeVisible();
    expect(screen.queryByText('Linked. It will be saved to Google Drive in a moment.')).toBeNull();
    expect(remotePaths(backing)).toEqual([sceneFile(sceneId), 'project.json']);
    expect((await store.syncSnapshot(pid)).files.find((f) => f.path.startsWith('stats/'))).toMatchObject({ dirty: true });
    error.mockRestore();
  });

  it('linking a book whose cover is still to go up says "in a moment", never "now saved", and the top bar says "Saving…" meanwhile', async () => {
    const bytes = new Uint8Array(400).fill(7);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    const cover = await store.addPicture(pid, { bytes, ext: 'jpg', width: 10, height: 15 }, 'Cover of The Salt Road');
    await store.setCover(pid, cover.id);
    // The upload of the picture is held: the text is in Drive, the cover is not yet.
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const real = drive.writeBytes.bind(drive);
    vi.spyOn(drive, 'writeBytes').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('Linked. It will be saved to Google Drive in a moment.')).toBeVisible();
    expect(screen.queryByText('This book is now saved to Google Drive.')).toBeNull();
    expect(remotePaths(backing)).toEqual([sceneFile(sceneId), 'project.json']);
    expect(await (await topBar()).findByText('Saving…')).toBeVisible();
    expect((await topBar()).queryByText('Saved to Google Drive')).toBeNull();
    release();
    await whenPicturesIdle();
    expect(await (await topBar()).findByText('Saved to Google Drive')).toBeVisible();
    expect(remotePaths(backing)).toContain(`images/${cover.id}.jpg`);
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
    expect(within(card('Google Drive')).getByText('In your Google Drive: Inkcomplete / The Salt Road.')).toBeVisible();
    // The card follows the live status, worded as in the top bar.
    expect(within(card('Google Drive')).getByText('Saved to Google Drive')).toBeVisible();
  });

  it('linking to a folder works the same way', async () => {
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use a folder' }));
    expect(await (await topBar()).findByText('Saved to folder')).toBeVisible();
    expect(remotePaths(folderBacking)).toEqual([sceneFile(sceneId), 'project.json']);
  });

  it('the storage screen offers OneDrive and shows the not-set-up text without a client id', async () => {
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', '');
    openApp(`#/p/${pid}/storage`);
    const use = await screen.findByRole('button', { name: 'Use OneDrive' });
    expect(screen.getByRole('heading', { level: 2, name: 'OneDrive' })).toBeVisible();
    expect(
      within(card('OneDrive')).getByText(
        'Inkcomplete can only see its own folder in your OneDrive (in Apps), not your other files.',
      ),
    ).toBeVisible();
    expect(use).toBeDisabled();
    expect(within(card('OneDrive')).getByText('OneDrive is not set up on this copy of Inkcomplete.')).toBeVisible();
    cleanup();
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
    openApp(`#/p/${pid}/storage`);
    expect(await screen.findByRole('button', { name: 'Use OneDrive' })).toBeEnabled();
    expect(within(card('OneDrive')).queryByText('OneDrive is not set up on this copy of Inkcomplete.')).toBeNull();
  });

  it('linking a book to OneDrive shows "Saved to OneDrive" and where the book is', async () => {
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
    const oneBacking: MemoryBacking = new Map();
    setProviders({ gdrive: drive, local: folder, onedrive: new MemoryProvider(oneBacking, 'onedrive') });
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use OneDrive' }));
    expect(await (await topBar()).findByText('Saved to OneDrive')).toBeVisible();
    expect(await screen.findByText('This book is now saved to OneDrive.')).toBeVisible();
    expect(remotePaths(oneBacking)).toEqual([sceneFile(sceneId), 'project.json']);
    expect(within(card('OneDrive')).getByText('In your OneDrive: Apps / Inkcomplete’s own folder / The Salt Road.')).toBeVisible();
  });

  it('a lapsed Microsoft sign-in asks to sign in to Microsoft, not Google', async () => {
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
    const one = new MemoryProvider(new Map(), 'onedrive');
    setProviders({ gdrive: drive, local: folder, onedrive: one });
    await linkProject(store, one, pid);
    openApp(`#/p/${pid}/storage`);
    await screen.findByRole('button', { name: 'Stop syncing' });
    // Let the book's first pass finish, or its status would replace the lapsed sign-in set below.
    await waitFor(() => expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', provider: 'onedrive' }));
    await whenSyncIdle();
    act(() => useSyncStatus.setState({ state: 'auth', provider: 'onedrive' }));
    expect(await within(card('OneDrive')).findByText('Sign in to Microsoft again to keep saving there.')).toBeVisible();
    expect(within(card('OneDrive')).getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  it('pointing at "Use OneDrive" prepares the Microsoft sign-in, asking Microsoft for nothing', async () => {
    vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
    const preload = vi.spyOn(MicrosoftAuth.prototype, 'preload').mockResolvedValue();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    openApp(`#/p/${pid}/storage`);
    const use = await screen.findByRole('button', { name: 'Use OneDrive' });
    expect(preload).not.toHaveBeenCalled();
    fireEvent.pointerEnter(use);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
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
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Stop syncing' })).toHaveFocus());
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
    await screen.findByRole('dialog');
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
    const ref = (await linkProject(store, drive, pid)).ref;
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

describe('fix round 1', () => {
  /** The scene file as saved, with other words in it. */
  async function sceneText(body: string): Promise<string> {
    const local = (await store.syncSnapshot(pid)).files.find((f) => f.path === sceneFile(sceneId))!;
    return serializeSceneFile(parseSceneFile(local.text).meta, body);
  }

  /** Linked to the folder, with this device's newest words pushed. */
  async function linkedFolderNeedingPermission() {
    await linkProject(store, folder, pid);
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, 'Newest words.');
    await syncOnce(store, folder, pid);
    return (await store.getBinding(pid))!.ref as ProjectRef;
  }

  const permissionLapses = () => folder.failNext(new AuthRequiredError('Permission to use the folder has lapsed'));

  it('choosing another folder holding an older copy of the book records a conflict and keeps both texts', async () => {
    const ref = await linkedFolderNeedingPermission();
    // The folder now chosen holds an older copy: same book, other words, other revisions.
    const { revision } = await folder.read(ref, sceneFile(sceneId));
    await folder.write(ref, sceneFile(sceneId), await sceneText('Older words.'), revision);
    permissionLapses();
    openApp(`#/p/${pid}/storage`);
    const choose = await within(await screen.findByRole('region', { name: 'A folder on this computer' })).findByRole(
      'button',
      { name: 'Choose another folder' },
    );
    await userEvent.click(choose);
    expect(await screen.findByText('Linked. Some things need your attention.')).toBeVisible();
    await act(() => whenSyncIdle());
    expect((await store.readScene(pid, sceneId)).body).toBe('Newest words.');
    const conflicts = await store.listConflicts(pid);
    expect(conflicts.map((c) => c.path)).toEqual([sceneFile(sceneId)]);
    expect(conflicts[0]!.remoteText).toContain('Older words.');
  });

  it('choosing another folder holding a different book is refused and the link stays as it was', async () => {
    const ref = await linkedFolderNeedingPermission();
    const manifest = JSON.parse((await folder.read(ref, 'project.json')).text);
    const { revision } = await folder.read(ref, 'project.json');
    await folder.write(ref, 'project.json', serializeManifest({ ...manifest, id: 'otherbook123' }), revision);
    const before = await store.getBinding(pid);
    permissionLapses();
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Choose another folder' }));
    expect(await screen.findByText('That folder holds a different book.')).toBeVisible();
    expect(await store.getBinding(pid)).toEqual(before);
    expect((await store.syncSnapshot(pid)).files.every((f) => !f.dirty && f.remoteRev !== null)).toBe(true);
    expect((await store.readScene(pid, sceneId)).body).toBe('Newest words.');
  });

  it.each([
    ['offline', new OfflineError('down'), 'Linked. It will be saved to Google Drive when you are back online.'],
    ['signed out', new AuthRequiredError('expired'), 'Linked. Sign in to save it to Google Drive.'],
  ])('a link whose first upload ends %s says so instead of claiming a save', async (_, error, text) => {
    vi.spyOn(drive, 'write').mockRejectedValueOnce(error);
    vi.spyOn(drive, 'list').mockRejectedValueOnce(error); // the pass that follows ends the same way
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByText('This book is now saved to Google Drive.')).toBeNull();
    expect((await store.getBinding(pid))?.provider).toBe('gdrive');
  });

  it('a link that meets other words in storage says some things need attention and links to them', async () => {
    await linkProject(store, drive, pid);
    await store.clearBinding(pid);
    await store.resetSyncState(pid);
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, 'Changed here meanwhile.');
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('Linked. Some things need your attention.')).toBeVisible();
    expect(screen.getAllByRole('link', { name: 'See changes that need your choice' })[0]).toHaveAttribute(
      'href',
      `#/p/${pid}/conflicts`,
    );
  });

  it('"Stop syncing" with open conflicts says what will be lost from view', async () => {
    await linkProject(store, drive, pid);
    await store.recordConflict(pid, sceneFile(sceneId), await sceneText('Other words.'), 'rev-x');
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Stop syncing' }));
    expect(
      within(await screen.findByRole('dialog')).getByText(
        /1 scene still needs your attention\. The other version stays in Google Drive, but the side-by-side view will be gone\./,
      ),
    ).toBeVisible();
  });

  it('a refusal from storage that trying again will not fix is shown in its own words', async () => {
    await linkProject(store, drive, pid);
    openApp(`#/p/${pid}/storage`);
    await screen.findByRole('button', { name: 'Stop syncing' });
    await act(() => whenSyncIdle());
    const detail =
      'OneDrive refused the request (accessDenied). Your copy on this device is safe. A work or school account may not allow apps to keep files in OneDrive; try a personal Microsoft account, or ask your administrator. If it is a personal account, open onedrive.com once and check your files load.';
    act(() => useSyncStatus.setState({ state: 'attention', problem: 'failed', detail }));
    expect(await screen.findByText(detail)).toBeVisible();
    expect(screen.queryByText(/Inkcomplete will try again/)).toBeNull();
  });

  it('a book kept in a storage this version does not know says to reload, and syncs nothing (F12)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.setBinding(pid, 'dropbox' as ProjectStoreProviderId, { id: 'later', title: 'The Salt Road' });
    openApp(`#/p/${pid}/storage`);
    expect(
      await screen.findByText('This book is kept in a storage this version of Inkcomplete does not know. Reload the page to update.'),
    ).toBeVisible();
    await act(() => whenSyncIdle());
    expect(await store.getBinding(pid)).toMatchObject({ provider: 'dropbox' });
  });

  it('choosing another folder with open conflicts first warns that the side-by-side view will be gone', async () => {
    await linkedFolderNeedingPermission();
    permissionLapses();
    openApp(`#/p/${pid}/storage`);
    const choose = await screen.findByRole('button', { name: 'Choose another folder' });
    await store.recordConflict(pid, sceneFile(sceneId), await sceneText('Other words.'), 'rev-x');
    const connect = vi.spyOn(folder, 'connect');
    await userEvent.click(choose);
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        /1 scene still needs your attention\. The other version stays in the old folder, but the side-by-side view will be gone\./,
      ),
    ).toBeVisible();
    expect(connect).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Choose another folder' }));
    expect(connect).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/^Linked\.|^This book is now saved/)).toBeVisible();
  });

  it('a move that fails before the book is unlinked does not say it is unlinked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await linkedFolderNeedingPermission();
    const before = await store.getBinding(pid);
    permissionLapses();
    openApp(`#/p/${pid}/storage`);
    const choose = await screen.findByRole('button', { name: 'Choose another folder' });
    vi.spyOn(folder, 'listProjects').mockRejectedValueOnce(new OfflineError('down'));
    await userEvent.click(choose);
    expect(
      await screen.findByText('The book was not moved. You seem to be offline. Try again when you are back online.'),
    ).toBeVisible();
    expect(screen.queryByText(/not linked/)).toBeNull();
    expect(await store.getBinding(pid)).toEqual(before);
  });

  it('a move that fails after the book was unlinked says so, and that the text here is safe', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await linkedFolderNeedingPermission();
    permissionLapses();
    openApp(`#/p/${pid}/storage`);
    const choose = await screen.findByRole('button', { name: 'Choose another folder' });
    await act(() => whenSyncIdle());
    vi.spyOn(folder, 'list').mockRejectedValueOnce(new Error('broke'));
    await userEvent.click(choose);
    expect(
      await screen.findByText(
        'The book is no longer linked to its old folder; your text on this device is safe. Something went wrong. Try again.',
      ),
    ).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    expect((await store.readScene(pid, sceneId)).body).toBe('Newest words.');
  });

  it('cancelling the folder picker shows nothing and changes nothing', async () => {
    folder.failNext(new PickCancelledError());
    openApp(`#/p/${pid}/storage`);
    const use = await screen.findByRole('button', { name: 'Use a folder' });
    await userEvent.click(use);
    await waitFor(() => expect(use).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await store.getBinding(pid)).toBeNull();
  });

  it('if undoing a failed link fails too, no sync starts for the half-linked book', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(drive, 'write').mockRejectedValueOnce(new Error('lost'));
    vi.spyOn(store, 'clearBinding').mockRejectedValueOnce(new Error('storage broke'));
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(
      await screen.findByText('The book was not linked, and the link could not be undone. Reload the page before you go on.'),
    ).toBeVisible();
    const passes = countPasses(drive);
    act(() => void window.dispatchEvent(new Event('focus')));
    await act(() => whenSyncIdle());
    expect(passes).not.toHaveBeenCalled();
    expect(useSyncStatus.getState().state).toBe('device');
  });

  it('a book here but not linked to this storage says so', async () => {
    const other = new ProjectStore(`storage-fix-${Date.now()}-${n++}`);
    await other.open();
    // The same book (say, from a zip), linked to Drive on another device; here it is not linked.
    await other.saveManifest(pid, await store.loadManifest(pid));
    await linkProject(other, new MemoryProvider(backing, 'gdrive'), pid);
    openApp('#/storage');
    await userEvent.click(await screen.findByRole('button', { name: 'Look in Google Drive' }));
    const books = await screen.findByRole('list', { name: 'Books in Google Drive' });
    const item = within(books).getByText('The Salt Road').closest('li')!;
    expect(within(item).getByRole('link', { name: 'Already here' })).toBeVisible();
    expect(within(item).getByText('It is on this device but not linked to this storage.')).toBeVisible();
  });

  describe('Google sign-in script', () => {
    function fakeGis() {
      const requests: unknown[] = [];
      const api: GisApi = {
        initTokenClient: () => ({ requestAccessToken: (o) => void requests.push(o) }),
        hasGrantedAllScopes: () => true,
        revoke: () => {},
      };
      const load = vi.fn(async () => api);
      setGoogleAuth(new GoogleAuth('test-client.apps.googleusercontent.com', load));
      return { requests, load };
    }

    it('is loaded when pointing at "Use Google Drive", so the click opens the window at once', async () => {
      setProviders({ local: folder });
      const gis = fakeGis();
      openApp(`#/p/${pid}/storage`);
      const use = await screen.findByRole('button', { name: 'Use Google Drive' });
      expect(gis.load).not.toHaveBeenCalled(); // visiting the screen asks Google for nothing
      fireEvent.pointerEnter(use);
      await act(async () => {});
      expect(gis.load).toHaveBeenCalledTimes(1);
      fireEvent.click(use);
      expect(gis.requests).toHaveLength(1);
    });

    it('is loaded on focus of "Look in Google Drive"', async () => {
      const gis = fakeGis();
      openApp('#/storage');
      const look = await screen.findByRole('button', { name: 'Look in Google Drive' });
      expect(gis.load).not.toHaveBeenCalled();
      act(() => look.focus());
      await waitFor(() => expect(gis.load).toHaveBeenCalledTimes(1));
    });

    it('is loaded when a book linked to Google Drive is opened, and not for others', async () => {
      const gis = fakeGis();
      openApp(bookHref(pid, sceneId));
      expect(await (await topBar()).findByText('Saved on this device')).toBeVisible();
      await act(() => whenSyncIdle());
      expect(gis.load).not.toHaveBeenCalled();
      cleanup();
      await linkProject(store, drive, pid);
      openApp(bookHref(pid, sceneId));
      await waitFor(() => expect(gis.load).toHaveBeenCalledTimes(1));
      await act(() => whenSyncIdle());
    });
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
    expect(page).toContain('Your connections to third-party apps &amp; services');
    expect(page).toMatch(/forgets the folder/i);
    expect(page).toContain('drive.file');
    expect(page).toContain('drive.appdata');
    expect(page).toContain('Files.ReadWrite.AppFolder');
    expect(page).toContain('login.microsoftonline.com');
    expect(page).toContain('graph.microsoft.com');
    // The folder is named by OneDrive after the app: the page gives no name of its own for it.
    expect(page).toContain('a folder in <em>Apps</em> that OneDrive names after the app');
    expect(page).not.toContain('Apps / Inkcomplete');
    // Pointing at or focusing a Google Drive button loads Google's sign-in code before any click.
    expect(page).toMatch(/pointing at a Google Drive button, or moving the keyboard focus onto it, already loads Google’s sign-in code/);
  });

  it('says what Claude gets for a picture, and what an older version still sends (final review I4)', () => {
    const para = /<p><strong>Pictures are never sent\.<\/strong>[\s\S]*?<\/p>/.exec(page)?.[0] ?? '';
    expect(para).toContain('Nothing else of the picture is sent');
    // Not true across versions: an older version sends the line as written.
    expect(page).not.toContain('its caption and its file name are never sent');
    expect(para).toContain(
      'an older version of Inkcomplete, still open on another device or in another tab, does not know pictures and sends the picture’s line as it is written: its description, its caption and the picture’s file name inside the book, never the picture itself.',
    );
    expect(para).toContain('Reload Inkcomplete on every device after an update.');
  });

  it('points up to the settings item, and names a book zip as another way a picture arrives unchanged (final review M6)', () => {
    expect(page).toContain('page width is one of your settings (see above)');
    expect(page).toContain('is taken as it is, with whatever it holds, and so is a picture inside a book zip you open.');
    expect(page.indexOf('<strong>Your settings and your Claude API key.</strong>')).toBeLessThan(page.indexOf('<strong>How the page looks.</strong>'));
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

describe('auth.html', () => {
  const page = readFileSync(resolve(process.cwd(), 'public/auth.html'), 'utf8');

  it('hands code, state and error back to its own origin only, and loads nothing else', () => {
    expect(page).toContain("postMessage(");
    expect(page).toContain('location.origin');
    expect(page).not.toMatch(/postMessage\([^)]*['"]\*['"]/);
    for (const name of ['code', 'state', 'error']) expect(page).toContain(`'${name}'`);
    expect(page).not.toMatch(/\bsrc=/i);
    expect(page).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
  });

  it('is kept away from the service worker fallback, so the redirect from Microsoft reaches it', () => {
    const config = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(config).toMatch(/navigateFallbackDenylist:\s*\[[^\]]*auth/);
  });
});
