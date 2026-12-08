// The Share dialog with the app's own Google target and the app's own Google sign-in (step 11 T5;
// preflight F16, F17): in a book kept only on this device, signing in to share causes the share's
// own requests and no other. No settings or key sync starts, nothing touches the hidden app-data
// folder, and no sync pass sends anything. The sync scheduler is the real one here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, settingsHref } from './router';
import type { ProjectStore } from '../store/projectStore';
import { resetSettingsForTests } from '../settings/settings';
import { resetVaultForTests } from '../vault/vault';
import ShareDialog from './ShareDialog';
import { LINK_TARGETS } from './shareTargets';
import { GoogleAuth, type GisApi } from '../storage/googleAuth';
import { setGoogleAuth } from '../storage/providers';
import { fakeDrive, type FakeDrive } from '../storage/testing/fakeDrive';

const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_APPDATA = 'https://www.googleapis.com/auth/drive.appdata';

let store: ProjectStore;
let pid: string;
let drive: FakeDrive;
let sent: string[];
let fetchSpy: ReturnType<typeof vi.fn>;
let signIns: Array<{ scope: string; prompt: string | undefined }>;
let loadScript: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await resetSettingsForTests();
  await resetVaultForTests();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  await addScene(store, pid, ch, 'Dawn', 'The river dropped overnight.');
  drive = fakeDrive();
  sent = [];
  fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${String(input).split('?')[0]}`);
    return drive.fetch(input, init);
  });
  vi.stubGlobal('fetch', fetchSpy);
  signIns = [];
  const api: GisApi = {
    initTokenClient: (config) => ({
      requestAccessToken: (overrides) => {
        signIns.push({ scope: config.scope, prompt: overrides?.prompt });
        config.callback({ access_token: drive.issueToken(), expires_in: '3600', scope: `${DRIVE_FILE} ${DRIVE_APPDATA}` });
      },
    }),
    hasGrantedAllScopes: (response, ...scopes) => scopes.every((s) => (response.scope ?? '').split(' ').includes(s)),
    revoke: (_token, done) => done?.(),
  };
  loadScript = vi.fn(async () => api);
  setGoogleAuth(new GoogleAuth('fake-client-id.apps.example.com', loadScript as unknown as () => Promise<GisApi>, null));
});
afterEach(() => {
  cleanup();
  setGoogleAuth(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a share sign-in in a book kept on this device only (F17)', () => {
  it('causes the share’s own requests and no other: no settings or key sync, nothing in the app-data folder, no sync pass', async () => {
    const user = userEvent.setup();
    openApp(bookHref(pid));
    await screen.findByRole('navigation', { name: 'Binder' });
    expect(await store.getBinding(pid)).toBeNull();
    const onClose = vi.fn();
    const view = render(<ShareDialog projectId={pid} onClose={onClose} />);
    const dialog = await screen.findByRole('dialog');

    // The targets of this build; Google Docs is set up here by the fake client id, OneDrive is not (no client id in a test).
    expect(LINK_TARGETS.map((t) => t.where)).toEqual(['gdocs', 'onedrive']);
    expect(within(dialog).getByRole('radio', { name: 'As a OneDrive link' })).toBeDisabled();
    const google = within(dialog).getByRole('radio', { name: 'As a Google Docs link' });
    expect(google).toBeEnabled();
    expect(loadScript).not.toHaveBeenCalled();

    // F16: choosing the radio loads Google's sign-in script, and that is all.
    await user.click(google);
    expect(loadScript).toHaveBeenCalledTimes(1);
    expect(signIns).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });

    // One sign-in, the same one a book kept in Google Drive uses (googleAuth.ts is not changed: both permissions, as before).
    expect(signIns).toEqual([{ scope: `${DRIVE_FILE} ${DRIVE_APPDATA}`, prompt: '' }]);
    const copy = [...drive.files.values()].find((f) => f.mimeType === 'application/vnd.google-apps.document')!;
    const own = [
      'GET https://www.googleapis.com/drive/v3/about',
      'GET https://www.googleapis.com/drive/v3/files',
      'POST https://www.googleapis.com/drive/v3/files',
      'GET https://www.googleapis.com/drive/v3/files',
      'POST https://www.googleapis.com/drive/v3/files',
      'POST https://www.googleapis.com/upload/drive/v3/files',
      `POST https://www.googleapis.com/drive/v3/files/${copy.id}/permissions`,
    ];
    expect(sent).toEqual(own);
    for (const r of drive.requests) {
      expect(r.url).not.toContain('appDataFolder');
      expect(r.url).not.toContain('spaces=');
      expect(r.url).not.toContain('fake-token');
    }
    expect([...drive.files.values()].some((f) => drive.inAppData(f))).toBe(false);
    // Only the copy and its two folders are in Drive: no book folder, no project.json, no scene.
    expect([...drive.files.values()].map((f) => f.name).sort()).toEqual(['Inkcomplete', 'Shared copies', 'The Salt Road']);
    // The token is in this tab's memory only for this test (no storage given), and in no record.
    expect(JSON.stringify(await store.listShares(pid))).not.toContain('fake-token');
    expect(document.body.innerHTML).not.toContain('fake-token');

    // The record waits to be synced like any file of the book; with no storage chosen, no pass sends anything.
    expect((await store.listShares(pid))[0]).toMatchObject({ where: 'gdocs', remoteId: copy.id });

    // Signed in now, the writer opens Settings: with no book kept in Google Drive, settings and keys still go nowhere.
    const bindings = vi.spyOn(store, 'getBinding');
    view.unmount();
    act(() => openApp(settingsHref(pid)));
    await screen.findByRole('heading', { level: 1, name: /Settings/ });
    await waitFor(() => expect(bindings).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(sent).toEqual(own);
    expect(signIns).toHaveLength(1);
  });
});
