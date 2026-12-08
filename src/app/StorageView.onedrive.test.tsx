// OneDrive refuses: the storage screen offers to sign in again, with the account chooser, and
// says that a tab running an older copy of Inkcomplete should be reloaded.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp, addScene } from './testing';
import { whenSyncIdle } from '../sync/syncScheduler';
import { MemoryProvider } from '../storage/memoryProvider';
import { MicrosoftAuth, type AuthMessage } from '../storage/microsoftAuth';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { setProviders } from '../storage/providers';
import { fakeGraph, type FakeGraph } from '../storage/testing/fakeGraph';
import { DriveError } from '../storage/gdriveProvider';
import type { ProjectStore } from '../store/projectStore';

const REDIRECT = 'https://inkcomplete.github.io/write/auth.html';
const HINT =
  'Sign in to OneDrive again, or reload the page and try once more. If it works in a private window but not here, this tab is running an older copy of Inkcomplete: reload it.';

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
let drive: MemoryProvider;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.');
  graph = fakeGraph();
  windows = [];
  const auth = new MicrosoftAuth('test', REDIRECT, {
    fetch: graph.fetch,
    openWindow: (url) => {
      const win: FakeWindow = { closed: false, close: () => void (win.closed = true), location: { href: url } };
      windows.push(win);
      return win;
    },
    openFrame: () => ({ remove: () => {} }),
    listen: (handler) => {
      deliver = handler;
      return () => {};
    },
  });
  drive = new MemoryProvider(new Map(), 'gdrive');
  setProviders({
    gdrive: drive,
    local: new MemoryProvider(new Map(), 'local'),
    onedrive: new OneDriveProvider(auth, (i, init) => graph.fetch(i, init), { sleep: async () => {} }),
  });
  vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  await whenSyncIdle();
  location.hash = '';
  setProviders(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const card = (name: string) => screen.getByRole('region', { name });

/** The writer signs in in the newest Microsoft window (choosing an account and accepting). */
async function finishSignIn() {
  const win = windows.at(-1)!;
  await waitFor(() => expect(win.location.href).toMatch(/^https:\/\/login/));
  const p = new URL(graph.authorize(win.location.href)).searchParams;
  deliver({ type: 'inkcomplete-auth', code: p.get('code'), state: p.get('state'), error: p.get('error') });
}

/** "Use OneDrive", signing in; Graph answers the first request with 400 invalidRequest. */
async function connectRefused() {
  openApp(`#/p/${pid}/storage`);
  graph.failWith(400, 1, undefined, 'invalidRequest');
  await userEvent.click(await screen.findByRole('button', { name: 'Use OneDrive' }));
  await finishSignIn();
  expect(
    await within(card('OneDrive')).findByText(
      'The book was not linked. OneDrive refused the request (invalidRequest). Your copy on this device is safe. If it keeps happening, open onedrive.com once and check your files load, then choose OneDrive again.',
    ),
  ).toBeVisible();
}

describe('OneDrive refuses the connection', () => {
  it('keeps the sentence and adds the hint and a "Sign in to OneDrive again" button; the book stays on this device', async () => {
    await connectRefused();
    expect(within(card('OneDrive')).getByText(HINT)).toBeVisible();
    expect(within(card('OneDrive')).getByRole('button', { name: 'Sign in to OneDrive again' })).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    expect(within(card('This device only')).getByText('In use')).toBeVisible();
  });

  it('"Sign in to OneDrive again" forgets the sign-in, shows the account chooser and connects the book', async () => {
    await connectRefused();
    const exchanges = () => graph.tokenRequests.filter((r) => r.grant_type === 'authorization_code').length;
    expect(exchanges()).toBe(1);
    await userEvent.click(within(card('OneDrive')).getByRole('button', { name: 'Sign in to OneDrive again' }));
    // The remembered sign-in is gone: a new window at once (no quiet refresh), with the account chooser.
    expect(windows).toHaveLength(2);
    await waitFor(() => expect(windows[1]!.location.href).toMatch(/^https:\/\/login/));
    expect(new URL(windows[1]!.location.href).searchParams.get('prompt')).toBe('select_account');
    await finishSignIn();
    expect(await screen.findByText('This book is now saved to OneDrive.')).toBeVisible();
    expect(exchanges()).toBe(2);
    expect(graph.tokenRequests.some((r) => r.grant_type === 'refresh_token')).toBe(false);
    expect((await store.getBinding(pid))?.provider).toBe('onedrive');
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it('closing the sign-in window leaves the book on this device only, exactly as it was', async () => {
    await connectRefused();
    const before = await store.syncSnapshot(pid);
    await userEvent.click(within(card('OneDrive')).getByRole('button', { name: 'Sign in to OneDrive again' }));
    windows.at(-1)!.closed = true; // the writer closes the window
    expect(await within(card('OneDrive')).findByText('The sign-in window was closed.')).toBeVisible();
    expect(await store.getBinding(pid)).toBeNull();
    expect(await store.syncSnapshot(pid)).toEqual(before);
    expect(within(card('This device only')).getByText('In use')).toBeVisible();
    expect(within(card('OneDrive')).getByRole('button', { name: 'Use OneDrive' })).toBeEnabled();
  });

  it('a Microsoft sign-in error offers the same', async () => {
    openApp(`#/p/${pid}/storage`);
    graph.authorizeMode = 'deny';
    await userEvent.click(await screen.findByRole('button', { name: 'Use OneDrive' }));
    await finishSignIn();
    expect(await within(card('OneDrive')).findByText('OneDrive access was not allowed. Try again and choose Accept.')).toBeVisible();
    expect(within(card('OneDrive')).getByText(HINT)).toBeVisible();
    expect(within(card('OneDrive')).getByRole('button', { name: 'Sign in to OneDrive again' })).toBeVisible();
  });

  it('being offline does not offer it', async () => {
    openApp(`#/p/${pid}/storage`);
    graph.failNetwork(10);
    await userEvent.click(await screen.findByRole('button', { name: 'Use OneDrive' }));
    await finishSignIn();
    expect(await within(card('OneDrive')).findByText(/You seem to be offline/)).toBeVisible();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in to OneDrive again' })).toBeNull();
  });

  it('a Google Drive refusal does not offer it', async () => {
    vi.spyOn(drive, 'createProject').mockRejectedValue(new DriveError(400, 'badRequest'));
    openApp(`#/p/${pid}/storage`);
    await userEvent.click(await screen.findByRole('button', { name: 'Use Google Drive' }));
    expect(await within(card('Google Drive')).findByText(/Google Drive refused the request/)).toBeVisible();
    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.queryByRole('button', { name: /Sign in to OneDrive again/ })).toBeNull();
  });
});

describe('opening a book from OneDrive', () => {
  it('a refusal offers to sign in again, and signing in again lists the books', async () => {
    openApp('#/storage');
    graph.failWith(400, 1, undefined, 'invalidRequest');
    await userEvent.click(await screen.findByRole('button', { name: 'Look in OneDrive' }));
    await finishSignIn();
    expect(await within(card('OneDrive')).findByText(/OneDrive refused the request \(invalidRequest\)/)).toBeVisible();
    expect(within(card('OneDrive')).getByText(HINT)).toBeVisible();
    await userEvent.click(within(card('OneDrive')).getByRole('button', { name: 'Sign in to OneDrive again' }));
    await finishSignIn();
    expect(await screen.findByRole('heading', { name: 'Books in OneDrive' })).toBeVisible();
  });
});
