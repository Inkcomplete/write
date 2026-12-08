// "Sign out in this tab" on the Google Drive and OneDrive cards (owner, 9 December 2026): shown
// only while this tab holds a sign-in for that storage; pressing it forgets the sign-in here only,
// makes no request, and a linked book then behaves as when the sign-in ends. Every token here is a
// fake's own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { whenPicturesIdle, whenSyncIdle } from '../sync/syncScheduler';
import { GDriveProvider } from '../storage/gdriveProvider';
import { GoogleAuth, type GisApi } from '../storage/googleAuth';
import { MicrosoftAuth, type AuthMessage } from '../storage/microsoftAuth';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { MemoryProvider } from '../storage/memoryProvider';
import { setProviders } from '../storage/providers';
import { fakeDrive, type FakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph, type FakeGraph } from '../storage/testing/fakeGraph';
import type { ProjectStore } from '../store/projectStore';

const SIGN_OUT = 'Sign out in this tab';
const SAID = 'Signed out in this tab. Your work is saved on this device.';
const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata';
const REDIRECT = 'https://inkcomplete.github.io/write/auth.html';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'Low water', 'The river dropped.');
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'test-client.apps.googleusercontent.com');
  vi.stubEnv('VITE_MICROSOFT_CLIENT_ID', 'test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await whenPicturesIdle();
  await whenSyncIdle();
  cleanup();
  location.hash = '';
  setProviders(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const card = (name: string) => screen.getByRole('region', { name });
const settle = () =>
  act(async () => {
    await whenSyncIdle();
    await whenPicturesIdle();
    await whenSyncIdle();
  });

/**
 * Waits until `count` (requests made so far) has not changed for a while: the settings and the
 * vault follow a new sign-in with requests of their own, which no idle helper covers.
 */
async function quiet(count: () => number) {
  let last = -1;
  let still = 0;
  while (still < 5) {
    await act(() => new Promise((go) => setTimeout(go, 10)));
    const now = count();
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

describe('Google Drive card', () => {
  let drive: FakeDrive;
  let asked: number;

  beforeEach(() => {
    drive = fakeDrive();
    asked = 0;
    const api: GisApi = {
      initTokenClient: (config) => ({
        requestAccessToken: () => {
          asked++;
          config.callback({ access_token: drive.issueToken(), expires_in: 3599, scope: SCOPES });
        },
      }),
      hasGrantedAllScopes: (response, ...scopes) => scopes.every((x) => (response.scope ?? '').split(' ').includes(x)),
      revoke: () => {
        throw new Error('nothing is revoked');
      },
    };
    const google = new GoogleAuth('test-client.apps.googleusercontent.com', async () => api);
    setProviders({
      gdrive: new GDriveProvider(google, drive.fetch, { sleep: async () => {} }),
      local: new MemoryProvider(new Map(), 'local'),
    });
  });

  it('shows the button only while signed in here; pressing it signs out in this tab only and the book waits on this device', async () => {
    openApp(`#/p/${pid}/storage`);
    const google = () => card('Google Drive');
    await screen.findByRole('button', { name: 'Use Google Drive' });
    expect(within(google()).queryByRole('button', { name: SIGN_OUT })).toBeNull();

    await userEvent.click(within(google()).getByRole('button', { name: 'Use Google Drive' }));
    expect(await screen.findByText('This book is now saved to Google Drive.')).toBeVisible();
    await settle();
    const button = await within(google()).findByRole('button', { name: SIGN_OUT });
    await quiet(() => drive.requests.length);
    expect(button).not.toHaveClass('btn-primary');
    expect(sessionStorage.getItem('inkcomplete.gdrive.signin')).not.toBeNull();
    const requests = drive.requests.length;
    const askedBefore = asked;

    await userEvent.click(button);

    expect(within(google()).queryByRole('button', { name: SIGN_OUT })).toBeNull();
    expect(within(google()).getByRole('status')).toHaveTextContent(SAID);
    expect(google().querySelector('h2')).toHaveFocus();
    expect(sessionStorage.getItem('inkcomplete.gdrive.signin')).toBeNull();
    await settle();
    expect((await store.getBinding(pid))?.provider).toBe('gdrive'); // still linked
    expect(drive.requests).toHaveLength(requests); // no request to Drive
    expect(asked).toBe(askedBefore); // and none to Google for a token

    await userEvent.click(screen.getByRole('link', { name: 'Back to the book' }));
    expect(await screen.findByText('Not signed in to Google Drive. Your work is saved on this device.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sign in to keep saving' })).toBeVisible();
    await settle();
    expect(drive.requests).toHaveLength(requests);
    expect(asked).toBe(askedBefore);
  });
});

describe('OneDrive card', () => {
  let graph: FakeGraph;
  let windows: Array<{ closed: boolean; close(): void; location: { href: string } }>;
  let frames: string[];
  let deliver: (m: AuthMessage) => void;

  beforeEach(() => {
    graph = fakeGraph();
    windows = [];
    frames = [];
    const auth = new MicrosoftAuth('test', REDIRECT, {
      fetch: graph.fetch,
      openWindow: (url) => {
        const win = { closed: false, close: () => void (win.closed = true), location: { href: url } };
        windows.push(win);
        return win;
      },
      openFrame: (url) => {
        frames.push(url);
        return { remove: () => {} };
      },
      listen: (handler) => {
        deliver = handler;
        return () => {};
      },
    });
    setProviders({
      onedrive: new OneDriveProvider(auth, (i, init) => graph.fetch(i, init), { sleep: async () => {} }),
      gdrive: new MemoryProvider(new Map(), 'gdrive'),
      local: new MemoryProvider(new Map(), 'local'),
    });
  });

  async function finishSignIn() {
    const win = windows.at(-1)!;
    await waitFor(() => expect(win.location.href).toMatch(/^https:\/\/login/));
    const p = new URL(graph.authorize(win.location.href)).searchParams;
    deliver({ type: 'inkcomplete-auth', code: p.get('code'), state: p.get('state'), error: p.get('error') });
  }

  it('shows the button only while signed in here; pressing it signs out in this tab only and the book waits on this device', async () => {
    openApp(`#/p/${pid}/storage`);
    const onedrive = () => card('OneDrive');
    await screen.findByRole('button', { name: 'Use OneDrive' });
    expect(within(onedrive()).queryByRole('button', { name: SIGN_OUT })).toBeNull();

    await userEvent.click(within(onedrive()).getByRole('button', { name: 'Use OneDrive' }));
    await finishSignIn();
    expect(await screen.findByText('This book is now saved to OneDrive.')).toBeVisible();
    await settle();
    const button = await within(onedrive()).findByRole('button', { name: SIGN_OUT });
    await quiet(() => graph.requests.length);
    expect(sessionStorage.getItem('inkcomplete.onedrive.signin')).toContain('M.R3_fake-refresh-');
    const requests = graph.requests.length;
    const tokenRequests = graph.tokenRequests.length;

    await userEvent.click(button);

    expect(within(onedrive()).queryByRole('button', { name: SIGN_OUT })).toBeNull();
    expect(within(onedrive()).getByRole('status')).toHaveTextContent(SAID);
    expect(onedrive().querySelector('h2')).toHaveFocus();
    expect(sessionStorage.getItem('inkcomplete.onedrive.signin')).toBeNull();
    await settle();
    expect((await store.getBinding(pid))?.provider).toBe('onedrive');

    await userEvent.click(screen.getByRole('link', { name: 'Back to the book' }));
    expect(await screen.findByText('Not signed in to OneDrive. Your work is saved on this device.')).toBeVisible();
    await settle();
    // Nothing was asked of Microsoft: no request, no renewal, no hidden attempt, no window.
    expect(graph.requests).toHaveLength(requests);
    expect(graph.tokenRequests).toHaveLength(tokenRequests);
    expect(frames).toEqual([]);
    expect(windows).toHaveLength(1);
  });
});
