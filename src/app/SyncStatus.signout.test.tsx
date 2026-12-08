// The storage sign-in ends while a book is open (hotfix 2026-12-08, OneDrive sign-out): the top bar
// says so as a warning that cannot be read as "Saved", the writer's work waits on the device, and
// one click signs in again and sends the waiting text and pictures.
//
// Since the owner's decision of 8 December, the OneDrive sign-in is kept for the tab: a reload (or
// the app reloading itself for a new version) renews it quietly from the tab's sessionStorage, and
// only a sign-in Microsoft refuses brings the warning back.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SyncStatus from './SyncStatus';
import { addScene, freshStore } from './testing';
import { linkProject } from '../sync/syncEngine';
import { requestSync, startSync, useSyncStatus, whenPicturesIdle, whenSyncIdle, type SyncStatusState } from '../sync/syncScheduler';
import { GDriveProvider } from '../storage/gdriveProvider';
import { GoogleAuth, type GisApi } from '../storage/googleAuth';
import { MicrosoftAuth, type AuthMessage } from '../storage/microsoftAuth';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeDrive, type FakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph, type FakeGraph } from '../storage/testing/fakeGraph';
import type { ProjectStore } from '../store/projectStore';

const REDIRECT = 'https://inkcomplete.github.io/write/auth.html';
const SIGNED_OUT = 'Not signed in to OneDrive. Your work is saved on this device.';

interface FakeWindow {
  closed: boolean;
  close(): void;
  location: { href: string };
}

let store: ProjectStore;
let pid: string;
let graph: FakeGraph;
let windows: FakeWindow[];
let frames: string[];
let deliver: (m: AuthMessage) => void;
let auth: MicrosoftAuth;
let provider: OneDriveProvider;
let stop: (() => void) | null = null;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.');
  graph = fakeGraph();
  windows = [];
  frames = [];
  graph.silentMode = 'login_required';
  loadPage();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/**
 * What a page load makes: a sign-in object and a OneDrive provider with nothing in memory. The
 * tab's sessionStorage (jsdom's here) is all a reload keeps.
 */
function loadPage() {
  auth = new MicrosoftAuth('test', REDIRECT, {
    fetch: graph.fetch,
    openWindow: (url) => {
      const win: FakeWindow = { closed: false, close: () => void (win.closed = true), location: { href: url } };
      windows.push(win);
      return win;
    },
    // Microsoft has no session it can use without showing anything (or the browser blocks its cookies).
    openFrame: (url) => {
      frames.push(url);
      queueMicrotask(() => answer(graph.authorize(url)));
      return { remove: () => {} };
    },
    listen: (handler) => {
      deliver = handler;
      return () => {};
    },
  });
  provider = new OneDriveProvider(auth, (i, init) => graph.fetch(i, init), { sleep: async () => {} });
}

/** The page is reloaded (by the writer, or by the app for a new version): sync stops, memory is gone. */
async function reloadPage() {
  await settle();
  stop?.();
  stop = null;
  await whenSyncIdle();
  cleanup();
  loadPage();
  stop = startSync(pid, provider);
  await settle();
  render(<SyncStatus projectId={pid} />);
}

afterEach(async () => {
  await whenPicturesIdle();
  stop?.();
  stop = null;
  await whenSyncIdle();
  cleanup();
  vi.restoreAllMocks();
});

/** What auth.html posts back for a redirect to `location`. */
function answer(location: string) {
  const p = new URL(location).searchParams;
  deliver({ type: 'inkcomplete-auth', code: p.get('code'), state: p.get('state'), error: p.get('error') });
}

/** The writer signs in in the newest Microsoft window. */
async function finishSignIn() {
  const win = windows.at(-1)!;
  await waitFor(() => expect(win.location.href).toMatch(/^https:\/\/login/));
  answer(graph.authorize(win.location.href));
}

function jpeg(): Uint8Array {
  const b = Uint8Array.from({ length: 128 }, (_, i) => (i * 31 + 7) & 0xff);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}

const decoder = new TextDecoder();
const remote = () => [...graph.items.values()].filter((i) => i.content);
const remoteText = () => remote().map((i) => decoder.decode(i.content!)).join('\n');
const remotePictures = () => remote().filter((i) => i.name.endsWith('.jpg'));
const settle = () =>
  act(async () => {
    await whenSyncIdle();
    await whenPicturesIdle();
    await whenSyncIdle();
  });

describe('the OneDrive sign-in ends while the book is open', () => {
  it('edits and a picture wait behind a warning (never "Saved to OneDrive"); signing in again sends both and the status returns to saved', async () => {
    const connecting = provider.connect();
    await finishSignIn();
    await connecting;
    await linkProject(store, provider, pid);
    stop = startSync(pid, provider);
    await settle();
    render(<SyncStatus projectId={pid} />);
    expect(screen.getByText('Saved to OneDrive')).toBeVisible();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();

    // The hour is up: Microsoft refuses the access token, and will not renew it.
    graph.expireTokens();
    graph.revokeRefreshTokens();
    await addScene(store, pid, null, 'High water', 'Written while signed out.');
    await store.addPicture(pid, { bytes: jpeg(), ext: 'jpg', width: 4, height: 3 }, 'A lighthouse');
    requestSync('now');
    await settle();

    expect(useSyncStatus.getState().state).toBe('auth');
    expect(useSyncStatus.getState().waiting).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(SIGNED_OUT)).toBeVisible();
    expect(screen.queryByText('Saved to OneDrive')).toBeNull();
    expect(screen.queryByText('Saving…')).toBeNull();
    expect(remoteText()).not.toContain('Written while signed out.');
    expect(remotePictures()).toHaveLength(0);
    expect(windows).toHaveLength(1); // no window without a click

    // Another pass (the window's focus, the two minutes) changes nothing: the work still waits.
    requestSync('now');
    await settle();
    expect(screen.getByText(SIGNED_OUT)).toBeVisible();
    expect(windows).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Sign in to keep saving' }));
    expect(windows).toHaveLength(2); // opened inside the click
    await finishSignIn();
    await settle();
    await waitFor(() => expect(remotePictures()).toHaveLength(1));
    await settle();

    expect(remoteText()).toContain('Written while signed out.');
    expect(await screen.findByText('Saved to OneDrive')).toBeVisible();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
  });
});

describe('the page is reloaded while the book is kept in OneDrive', () => {
  const STORED = 'inkcomplete.onedrive.signin';

  /** Signed in, linked and saved; then an edit and a picture are made that have not gone up yet. */
  async function signedInWithWorkWaiting() {
    const connecting = provider.connect();
    await finishSignIn();
    await connecting;
    await linkProject(store, provider, pid);
    stop = startSync(pid, provider);
    await settle();
    stop();
    stop = null;
    await whenSyncIdle();
    await addScene(store, pid, null, 'High water', 'Written just before the reload.');
    await store.addPicture(pid, { bytes: jpeg(), ext: 'jpg', width: 4, height: 3 }, 'A lighthouse');
    expect(remoteText()).not.toContain('Written just before the reload.');
    expect(sessionStorage.getItem(STORED)).toContain('M.R3_fake-refresh-');
  }

  it('with the sign-in kept for the tab: no warning, no window, no hidden frame; the waiting edit and picture go up', async () => {
    await signedInWithWorkWaiting();
    // The hour is up as well: the access token the old page held would be refused anyway.
    graph.expireTokens();

    await reloadPage();
    await waitFor(() => expect(remotePictures()).toHaveLength(1));
    await settle();

    expect(remoteText()).toContain('Written just before the reload.');
    expect(await screen.findByText('Saved to OneDrive')).toBeVisible();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in to keep saving' })).toBeNull();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
    expect(windows).toHaveLength(1); // only the first sign-in
    expect(frames).toEqual([]);
    expect(graph.tokenRequests.map((r) => r.grant_type)).toEqual(['authorization_code', 'refresh_token']);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('when Microsoft refuses the kept sign-in: it is removed, the warning shows, and the work goes up after the click', async () => {
    await signedInWithWorkWaiting();
    graph.expireTokens();
    graph.revokeRefreshTokens(); // its day is over, or it was withdrawn

    await reloadPage();

    expect(useSyncStatus.getState().state).toBe('auth');
    expect(screen.getByText(SIGNED_OUT)).toBeVisible();
    expect(screen.queryByText('Saved to OneDrive')).toBeNull();
    expect(sessionStorage.getItem(STORED)).toBeNull();
    expect(remoteText()).not.toContain('Written just before the reload.');
    expect(remotePictures()).toHaveLength(0);
    expect(windows).toHaveLength(1);
    expect(frames).toHaveLength(1); // the one hidden attempt, as on a page that never signed in

    // Later passes ask Microsoft for nothing more.
    const asked = graph.tokenRequests.length;
    requestSync('now');
    await settle();
    expect(graph.tokenRequests).toHaveLength(asked);
    expect(frames).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Sign in to keep saving' }));
    expect(windows).toHaveLength(2);
    await finishSignIn();
    await settle();
    await waitFor(() => expect(remotePictures()).toHaveLength(1));
    await settle();
    expect(remoteText()).toContain('Written just before the reload.');
    expect(await screen.findByText('Saved to OneDrive')).toBeVisible();
    expect(screen.queryByText(SIGNED_OUT)).toBeNull();
    expect(sessionStorage.getItem(STORED)).toContain('M.R3_fake-refresh-');
  });
});

// Decided by the owner on 8 December: the Google Drive sign-in is kept for the tab as well. Google
// gives no way to renew it, so a reload keeps it only until Google's hour is up.
describe('the page is reloaded while the book is kept in Google Drive', () => {
  const STORED = 'inkcomplete.gdrive.signin';
  const GOOGLE_SIGNED_OUT = 'Not signed in to Google Drive. Your work is saved on this device.';
  const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata';
  let drive: FakeDrive;
  /** Every time the page asked Google for a token (each may open Google's window). */
  let asked: number;
  /** Whether Google answers a request made outside a click (false: the browser blocks its window). */
  let quietAllowed: boolean;
  let google: GoogleAuth;
  let gdrive: GDriveProvider;

  /** A page load: a sign-in object and a Drive provider with nothing in memory, and Google's script as the page would load it. */
  function loadGooglePage() {
    const api: GisApi = {
      initTokenClient: (config) => ({
        requestAccessToken: () => {
          asked++;
          if (quietAllowed) config.callback({ access_token: drive.issueToken(), expires_in: 3599, scope: SCOPES });
          else config.error_callback({ type: 'popup_failed_to_open' });
        },
      }),
      hasGrantedAllScopes: (response, ...scopes) => scopes.every((x) => (response.scope ?? '').split(' ').includes(x)),
      revoke: () => {},
    };
    google = new GoogleAuth('test-client.apps.googleusercontent.com', async () => api);
    gdrive = new GDriveProvider(google, drive.fetch, { sleep: async () => {} });
  }

  async function reloadGooglePage() {
    await settle();
    stop?.();
    stop = null;
    await whenSyncIdle();
    cleanup();
    loadGooglePage();
    stop = startSync(pid, gdrive);
    await settle();
    render(<SyncStatus projectId={pid} />);
  }

  const driveFiles = () => [...drive.files.values()];
  const driveText = () =>
    driveFiles()
      .filter((f) => f.name.endsWith('.md'))
      .map((f) => drive.textOf(f.id))
      .join('\n');
  const drivePictures = () => driveFiles().filter((f) => f.name.endsWith('.jpg'));

  /** Signed in, linked and saved; then an edit and a picture are made that have not gone up yet. */
  async function signedInWithWorkWaiting() {
    drive = fakeDrive();
    asked = 0;
    quietAllowed = true;
    loadGooglePage();
    await gdrive.connect();
    expect(asked).toBe(1);
    await linkProject(store, gdrive, pid);
    stop = startSync(pid, gdrive);
    await settle();
    stop();
    stop = null;
    await whenSyncIdle();
    await addScene(store, pid, null, 'High water', 'Written just before the reload.');
    await store.addPicture(pid, { bytes: jpeg(), ext: 'jpg', width: 4, height: 3 }, 'A lighthouse');
    expect(driveText()).not.toContain('Written just before the reload.');
    expect(sessionStorage.getItem(STORED)).toContain('"accessToken"');
    quietAllowed = false; // from here on, only a click may open Google's window
  }

  it('within the hour: no warning and Google is not asked; the waiting edit and picture go up', async () => {
    await signedInWithWorkWaiting();

    await reloadGooglePage();
    await waitFor(() => expect(drivePictures()).toHaveLength(1));
    await settle();

    expect(driveText()).toContain('Written just before the reload.');
    expect(await screen.findByText('Saved to Google Drive')).toBeVisible();
    expect(screen.queryByText(GOOGLE_SIGNED_OUT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in to keep saving' })).toBeNull();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
    expect(asked).toBe(1); // only the first sign-in: requestAccessToken was not called again
    expect(console.error).not.toHaveBeenCalled();
  });

  it('when Google refuses the kept token (the hour is up): it is removed, the warning shows, and the work goes up after the click', async () => {
    await signedInWithWorkWaiting();
    drive.expireTokens();

    await reloadGooglePage();

    expect(useSyncStatus.getState().state).toBe('auth');
    expect(screen.getByText(GOOGLE_SIGNED_OUT)).toBeVisible();
    expect(screen.queryByText('Saved to Google Drive')).toBeNull();
    expect(sessionStorage.getItem(STORED)).toBeNull();
    expect(driveText()).not.toContain('Written just before the reload.');
    expect(drivePictures()).toHaveLength(0);

    quietAllowed = true; // the click
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to keep saving' }));
    await settle();
    await waitFor(() => expect(drivePictures()).toHaveLength(1));
    await settle();
    expect(driveText()).toContain('Written just before the reload.');
    expect(await screen.findByText('Saved to Google Drive')).toBeVisible();
    expect(screen.queryByText(GOOGLE_SIGNED_OUT)).toBeNull();
    expect(sessionStorage.getItem(STORED)).toContain('"accessToken"');
  });
});

describe('the signed-out warning in the top bar', () => {
  const show = (status: Partial<SyncStatusState>) => {
    useSyncStatus.setState({ state: 'device', waiting: 0, provider: null, clashes: [], ...status });
    return render(<SyncStatus projectId={pid} />);
  };

  it.each([
    ['onedrive', 'Not signed in to OneDrive. Your work is saved on this device.'],
    ['gdrive', 'Not signed in to Google Drive. Your work is saved on this device.'],
  ] as const)('%s: says who signed out and that the work is safe, with an icon, beside the sign-in button', (provider, text) => {
    const { container } = show({ state: 'auth', provider });
    const warning = container.querySelector('.topbar-signout')!;
    expect(warning).toHaveTextContent(text);
    expect(warning.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in to keep saving' })).toHaveClass('warn');
  });

  it('is said once to screen readers: a polite live region that is there before the warning and holds it only while signed out', () => {
    const { container } = show({ state: 'saved', provider: 'onedrive' });
    const region = container.querySelector('.topbar-signout')!;
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();
    act(() => useSyncStatus.setState({ state: 'auth' }));
    expect(container.querySelector('.topbar-signout')).toBe(region);
    expect(region).toHaveTextContent(SIGNED_OUT);
    // A second pass that still needs the sign-in changes nothing in the region.
    const said = region.firstChild;
    act(() => useSyncStatus.setState({ state: 'auth', waiting: 3 }));
    expect(region.firstChild).toBe(said);
    act(() => useSyncStatus.setState({ state: 'saved', waiting: 0 }));
    expect(region).toBeEmptyDOMElement();
  });

  it('a folder or S3 storage that needs the writer is not called a sign-out', () => {
    const { container } = show({ state: 'auth', provider: 'local' });
    expect(container.querySelector('.topbar-signout')).toBeEmptyDOMElement();
    expect(screen.queryByText(/Not signed in/)).toBeNull();
  });
});
