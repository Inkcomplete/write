// The storage sign-in ends while a book is open (hotfix 2026-12-08, OneDrive sign-out): the top bar
// says so as a warning that cannot be read as "Saved", the writer's work waits on the device, and
// one click signs in again and sends the waiting text and pictures.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SyncStatus from './SyncStatus';
import { addScene, freshStore } from './testing';
import { linkProject } from '../sync/syncEngine';
import { requestSync, startSync, useSyncStatus, whenPicturesIdle, whenSyncIdle, type SyncStatusState } from '../sync/syncScheduler';
import { MicrosoftAuth, type AuthMessage } from '../storage/microsoftAuth';
import { OneDriveProvider } from '../storage/onedriveProvider';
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
  auth = new MicrosoftAuth('test', REDIRECT, {
    fetch: graph.fetch,
    openWindow: (url) => {
      const win: FakeWindow = { closed: false, close: () => void (win.closed = true), location: { href: url } };
      windows.push(win);
      return win;
    },
    // Microsoft has no session it can use without showing anything (or the browser blocks its cookies).
    openFrame: (url) => {
      queueMicrotask(() => answer(graph.authorize(url)));
      return { remove: () => {} };
    },
    listen: (handler) => {
      deliver = handler;
      return () => {};
    },
  });
  graph.silentMode = 'login_required';
  provider = new OneDriveProvider(auth, (i, init) => graph.fetch(i, init), { sleep: async () => {} });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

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
