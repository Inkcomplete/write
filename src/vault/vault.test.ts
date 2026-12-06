import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { act, renderHook } from '@testing-library/react';
import {
  NeedsPassphraseError,
  addPasskey,
  changePassphrase,
  forgetOnThisDevice,
  getApiKey,
  getVault,
  passkeySupported,
  removeApiKey,
  resetVaultForTests,
  setApiKey,
  subscribeVault,
  unlock,
  useVault,
} from './vault';
import { WrongPasskeyError, WrongPassphraseError, type VaultFile } from './crypto';
import { PasskeyCancelledError } from './passkey';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from './testing';
import { loadSettings, resetSettingsForTests, saveSettings, settingsDb } from '../settings/settings';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('./params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let passkeys: ReturnType<typeof fakePasskeys>;

/** Drops everything held in memory, as a page reload would; storage stays. */
const reload = () => resetVaultForTests({ keepStorage: true, passkeys });

beforeEach(async () => {
  await resetSettingsForTests();
  passkeys = fakePasskeys();
  await resetVaultForTests({ passkeys });
});
afterEach(() => vi.restoreAllMocks());

const storedFile = async () => (await settingsDb.vault.get('file'))?.value as VaultFile | undefined;
const storedKey = async () => (await settingsDb.vault.get('key'))?.value as CryptoKey | undefined;

describe('vault state', () => {
  it('starts as none with no key', async () => {
    expect(await getVault()).toMatchObject({ state: 'none', hasPasskey: false });
    expect(await getApiKey()).toBeNull();
  });

  it('setApiKey then reload: state is unlocked without asking again', async () => {
    await setApiKey(KEY, PASS);
    expect((await getVault()).state).toBe('unlocked');
    await reload();
    expect((await getVault()).state).toBe('unlocked');
    expect(await getApiKey()).toBe(KEY);
  });

  it('the copy remembered on this device is non-extractable', async () => {
    await setApiKey(KEY, PASS);
    const key = await storedKey();
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key!.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key!)).rejects.toThrow();
  });

  it('forgetOnThisDevice locks now and after a reload; the passphrase unlocks and is remembered again', async () => {
    await setApiKey(KEY, PASS);
    await forgetOnThisDevice();
    expect((await getVault()).state).toBe('locked');
    expect(await storedKey()).toBeUndefined();
    expect(await storedFile()).toBeDefined();
    await reload();
    expect((await getVault()).state).toBe('locked');
    await unlock({ passphrase: PASS });
    expect((await getVault()).state).toBe('unlocked');
    expect(await getApiKey()).toBe(KEY);
    await reload();
    expect((await getVault()).state).toBe('unlocked');
  });

  it('a wrong passphrase throws WrongPassphraseError and leaves the vault locked with nothing remembered', async () => {
    await setApiKey(KEY, PASS);
    await forgetOnThisDevice();
    await expect(unlock({ passphrase: 'not the right passphrase' })).rejects.toBeInstanceOf(WrongPassphraseError);
    expect((await getVault()).state).toBe('locked');
    expect(await storedKey()).toBeUndefined();
    expect(await getApiKey()).toBeNull();
  });

  it('getApiKey returns null when locked or none', async () => {
    expect(await getApiKey()).toBeNull();
    await setApiKey(KEY, PASS);
    await forgetOnThisDevice();
    expect(await getApiKey()).toBeNull();
    await reload();
    expect(await getApiKey()).toBeNull();
  });

  it('a remembered key that no longer opens the file is dropped and the vault is locked', async () => {
    await setApiKey(KEY, PASS);
    const old = await storedKey();
    await setApiKey('sk-ant-other', PASS);
    await settingsDb.vault.put({ id: 'key', value: old });
    await reload();
    expect((await getVault()).state).toBe('locked');
    expect(await storedKey()).toBeUndefined();
  });

  it('removeApiKey deletes the vault; the state is none, also after a reload', async () => {
    await setApiKey(KEY, PASS);
    await removeApiKey();
    expect((await getVault()).state).toBe('none');
    expect(await getApiKey()).toBeNull();
    expect(await settingsDb.vault.count()).toBe(0);
    await reload();
    expect((await getVault()).state).toBe('none');
  });

  it('useVault and subscribeVault follow the lock state', async () => {
    const { result } = renderHook(() => useVault());
    const seen: string[] = [];
    const stop = subscribeVault((v) => seen.push(v.state));
    await act(() => setApiKey(KEY, PASS));
    expect(result.current).toMatchObject({ state: 'unlocked', hasPasskey: false });
    await act(() => forgetOnThisDevice());
    expect(result.current.state).toBe('locked');
    stop();
    await act(() => removeApiKey());
    expect(result.current.state).toBe('none');
    expect(seen).toEqual(['unlocked', 'locked']);
  });
});

describe('assistant switches', () => {
  it('the first key saved switches fix, continue and notes on', async () => {
    await setApiKey(KEY, PASS);
    expect((await loadSettings()).assistant).toEqual({ fix: 'on', continue: 'on', notes: 'on' });
  });

  it('replacing an existing key leaves the switches as the writer set them', async () => {
    await setApiKey(KEY, PASS);
    await saveSettings({ assistant: { fix: 'ask', notes: 'off' } });
    await setApiKey('sk-ant-another-key-1234', PASS);
    expect((await loadSettings()).assistant).toEqual({ fix: 'ask', continue: 'on', notes: 'off' });
    await forgetOnThisDevice();
    await setApiKey('sk-ant-third-key-5678', PASS);
    expect((await loadSettings()).assistant).toEqual({ fix: 'ask', continue: 'on', notes: 'off' });
  });
});

describe('changing the passphrase', () => {
  it('needs the current passphrase, rotates the data key and removes passkey wraps', async () => {
    await setApiKey(KEY, PASS);
    await addPasskey();
    const before = await storedFile();
    await expect(changePassphrase('not the passphrase', 'a brand new passphrase')).rejects.toBeInstanceOf(
      WrongPassphraseError,
    );
    expect(await storedFile()).toEqual(before);
    await changePassphrase(PASS, 'a brand new passphrase');
    const after = (await storedFile())!;
    expect(after.wraps.map((w) => w.kind)).toEqual(['passphrase']);
    expect(after.secret.data).not.toBe(before!.secret.data);
    expect(await getVault()).toMatchObject({ state: 'unlocked', hasPasskey: false, rewrapNeedsPassphrase: false });
    expect(await getApiKey()).toBe(KEY);
    await reload();
    expect(await getApiKey()).toBe(KEY);
    await forgetOnThisDevice();
    await expect(unlock({ passphrase: PASS })).rejects.toBeInstanceOf(WrongPassphraseError);
    await unlock({ passphrase: 'a brand new passphrase' });
    expect(await getApiKey()).toBe(KEY);
  });

  it('works from a locked vault too, and does not switch the assistant on again', async () => {
    await setApiKey(KEY, PASS);
    await saveSettings({ assistant: { fix: 'off' } });
    await forgetOnThisDevice();
    await changePassphrase(PASS, 'a brand new passphrase');
    expect((await getVault()).state).toBe('unlocked');
    expect((await loadSettings()).assistant.fix).toBe('off');
  });
});

describe('passkeys', () => {
  it('addPasskey registers a credential and adds its wrap', async () => {
    await setApiKey(KEY, PASS);
    await addPasskey();
    expect(passkeys.create).toHaveBeenCalledTimes(1);
    const wraps = (await storedFile())!.wraps;
    expect(wraps.map((w) => [w.kind, w.credentialId])).toEqual([
      ['passphrase', undefined],
      ['passkey', 'cred-1'],
    ]);
    expect((await getVault()).hasPasskey).toBe(true);
    await reload();
    expect((await getVault()).hasPasskey).toBe(true);
  });

  it('unlock with a passkey uses the stored credential id and the PRF output', async () => {
    await setApiKey(KEY, PASS);
    await addPasskey();
    await forgetOnThisDevice();
    await reload();
    await unlock({ passkey: true });
    expect(passkeys.evaluate).toHaveBeenCalledWith(['cred-1']);
    expect((await getVault()).state).toBe('unlocked');
    expect(await getApiKey()).toBe(KEY);
  });

  it('a passkey whose PRF output differs does not unlock', async () => {
    await setApiKey(KEY, PASS);
    await addPasskey();
    await forgetOnThisDevice();
    passkeys.prfs.set('cred-1', new Uint8Array(32).fill(1).buffer);
    await expect(unlock({ passkey: true })).rejects.toBeInstanceOf(WrongPasskeyError);
    expect((await getVault()).state).toBe('locked');
  });

  it('a cancelled passkey prompt leaves the state unchanged', async () => {
    await setApiKey(KEY, PASS);
    await addPasskey();
    await forgetOnThisDevice();
    passkeys.cancelNext();
    await expect(unlock({ passkey: true })).rejects.toBeInstanceOf(PasskeyCancelledError);
    expect((await getVault()).state).toBe('locked');
    passkeys.cancelNext();
    await unlock({ passphrase: PASS });
    await expect(addPasskey()).rejects.toBeInstanceOf(PasskeyCancelledError);
    expect((await storedFile())!.wraps).toHaveLength(2);
  });

  it('after a reload, adding a passkey needs the passphrase first', async () => {
    await setApiKey(KEY, PASS);
    await reload();
    expect(await getVault()).toMatchObject({ state: 'unlocked', rewrapNeedsPassphrase: true });
    await expect(addPasskey()).rejects.toBeInstanceOf(NeedsPassphraseError);
    expect(passkeys.create).not.toHaveBeenCalled();
    await unlock({ passphrase: PASS });
    expect((await getVault()).rewrapNeedsPassphrase).toBe(false);
    await addPasskey();
    expect((await getVault()).hasPasskey).toBe(true);
  });

  it('passkeySupported asks the adapter', async () => {
    expect(await passkeySupported()).toBe(true);
    await resetVaultForTests({ passkeys: fakePasskeys(false) });
    expect(await passkeySupported()).toBe(false);
  });
});

describe('settings database', () => {
  it('version 2 adds the vault table and keeps the settings saved by version 1', async () => {
    settingsDb.close();
    await Dexie.delete('inkcomplete-settings');
    const v1 = new Dexie('inkcomplete-settings');
    v1.version(1).stores({ rows: 'id' });
    await v1.table('rows').put({ id: 'settings', value: { version: 1, assistant: { fix: 'ask' }, updated: '2026-01-01T00:00:00.000Z' } });
    v1.close();
    await settingsDb.open();
    expect(settingsDb.verno).toBe(2);
    expect((await loadSettings()).assistant.fix).toBe('ask');
    expect(await settingsDb.vault.count()).toBe(0);
  });
});

describe('the API key in plain form', () => {
  it('is never written to IndexedDB, localStorage or the console', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(...args));
    }
    await setApiKey(KEY, PASS);
    await addPasskey();
    await forgetOnThisDevice();
    await unlock({ passphrase: 'wrong passphrase!!' }).catch(() => undefined);
    await unlock({ passkey: true });
    await reload();
    expect(await getApiKey()).toBe(KEY);

    const dumps: string[] = [JSON.stringify(logged.map(String))];
    for (const table of settingsDb.tables) dumps.push(JSON.stringify(await table.toArray()));
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i)!;
      dumps.push(name, localStorage.getItem(name) ?? '');
    }
    const all = dumps.join('\n');
    const b64 = btoa(KEY);
    for (const form of [KEY, KEY.slice(8, 40), b64, b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), PASS]) {
      expect(all).not.toContain(form);
    }
    expect(all).toContain('"kind":"passkey"');
  });
});
