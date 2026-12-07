// The Author field on a screenplay's Settings screen (preflight F26): only for screenplays, saved
// into project.json, absent from the file when emptied.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { resetSettingsForTests } from '../settings/settings';
import { resetVaultForTests } from '../vault/vault';
import { fakePasskeys } from '../vault/testing';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
beforeEach(async () => {
  store = await freshStore();
  await resetSettingsForTests();
  await resetVaultForTests({ passkeys: fakePasskeys() });
});
afterEach(() => {
  cleanup();
  location.hash = '';
});

describe('Author on the Settings screen', () => {
  it('a screenplay shows it, saves the trimmed name, and removes the key when emptied', async () => {
    const user = userEvent.setup();
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    openApp(`#/p/${pid}/settings`);
    const field = await screen.findByLabelText('Author');
    await user.type(field, '  Mara Quill ');
    await user.tab();
    await waitFor(async () => expect((await store.loadManifest(pid)).author).toBe('Mara Quill'));
    await user.clear(field);
    await user.tab();
    await waitFor(async () => expect(Object.hasOwn(await store.loadManifest(pid), 'author')).toBe(false));
  });

  it('shows the saved name', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    await store.setAuthor(pid, 'Mara Quill');
    openApp(`#/p/${pid}/settings`);
    expect(await screen.findByLabelText('Author')).toHaveValue('Mara Quill');
  });

  it('a novel and the general settings do not show it', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    openApp(`#/p/${pid}/settings`);
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByLabelText('Author')).toBeNull();
    cleanup();
    openApp('#/settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByLabelText('Author')).toBeNull();
  });

  // (Task 6 review M5) leaving by Alt+Left or closing the tab fires no blur
  it('a name typed and not yet left is saved when the screen goes away without a blur', async () => {
    const user = userEvent.setup();
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    openApp(`#/p/${pid}/settings`);
    await user.type(await screen.findByLabelText('Author'), 'Mara Quill');
    cleanup();
    await waitFor(async () => expect((await store.loadManifest(pid)).author).toBe('Mara Quill'));
  });

  it('a name typed is saved when the page is hidden (the tab closing)', async () => {
    const user = userEvent.setup();
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    openApp(`#/p/${pid}/settings`);
    await user.type(await screen.findByLabelText('Author'), 'Mara Quill');
    window.dispatchEvent(new Event('pagehide'));
    await waitFor(async () => expect((await store.loadManifest(pid)).author).toBe('Mara Quill'));
  });

  it('its heading id is its own', async () => {
    const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
    openApp(`#/p/${pid}/settings`);
    await screen.findByLabelText('Author');
    expect(screen.getByRole('region', { name: 'This screenplay' }).getAttribute('aria-labelledby')).toBe('author-title');
  });
});
