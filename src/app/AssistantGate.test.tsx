// The gate when the saved key cannot be read: kept apart because it replaces getVault for the file.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { STATUS_TEXT, getAssistantStatus, resetAssistantStatusForTests } from '../assistant/status';
import { resetSettingsForTests } from '../settings/settings';
import * as vault from '../vault/vault';

const failRead = vi.hoisted(() => ({ times: 0 }));

vi.mock('../vault/vault', async (original) => {
  const real = await original<typeof import('../vault/vault')>();
  return {
    ...real,
    getVault: vi.fn(async () => {
      if (failRead.times > 0) {
        failRead.times--;
        throw new Error('storage blocked');
      }
      return real.getVault();
    }),
  };
});

let pid: string;
let sceneId: string;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
  await resetSettingsForTests();
  await vault.resetVaultForTests();
  resetAssistantStatusForTests();
});
afterEach(() => {
  cleanup();
  failRead.times = 0;
});

describe('assistant gate when the saved key cannot be read', () => {
  it('falls back to the no-key state, and reads again on the next vault change', async () => {
    failRead.times = 1;
    openApp(bookHref(pid, sceneId));
    await findEditor();
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Assistant' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Assistant' }));
    expect(await panel.findByText(STATUS_TEXT['no-key'])).toBeVisible();
    expect(getAssistantStatus()).toBe('no-key');
    const calls = vi.mocked(vault.getVault).mock.calls.length;
    await act(() => vault.setApiKey('sk-ant-api03-AKeySavedAfterTheReadFailed-0123456789', 'correct horse battery staple'));
    expect(vi.mocked(vault.getVault).mock.calls.length).toBeGreaterThan(calls);
    expect(getAssistantStatus()).toBe('ok');
  });
});
