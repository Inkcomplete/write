import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { strFromU8, unzipSync } from 'fflate';
import {
  NoStorageKeysError,
  StorageKeysChangedError,
  forgetStorageKeysHere,
  getS3Connection,
  getStorageKeys,
  getStorageKeysView,
  removeStorageKeys,
  resetStorageKeysForTests,
  saveStorageKeys,
  subscribeStorageKeys,
  unlockStorageKeys,
  useStorageKeys,
  type S3Connection,
  type StorageKeys,
} from './storageKeys';
import { WeakPassphraseError, WrongPassphraseError } from './crypto';
import {
  forgetOnThisDevice,
  getApiKey,
  getVault,
  removeApiKey,
  resetVaultForTests,
  setApiKey,
  unlock,
  vaultForSync,
} from './vault';
import { fakePasskeys, TEST_API_KEY, TEST_PASSPHRASE } from './testing';
import { loadSettings, resetSettingsForTests, settingsDb, settingsFile } from '../settings/settings';
import { syncSettings } from '../settings/settingsSync';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { ProjectStore } from '../store/projectStore';
import { exportZip } from '../io/zip';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('./params', () => ({ PBKDF2_ITERATIONS: 1000 }));

// Obviously fake values: never a real key in a test.
const KEYS: StorageKeys = { accessKeyId: 'AKIDEXAMPLESTORAGE01', secretAccessKey: 'test-secret-not-real/0123456789+abcdefXYZ' };
const OTHER_KEYS: StorageKeys = { accessKeyId: 'AKIDEXAMPLESTORAGE02', secretAccessKey: 'another-test-secret-not-real-9876543210' };
const PASS = 'storage keys passphrase';
const CONN: S3Connection = {
  endpoint: 'https://s3.eu-north-1.example.test',
  region: 'eu-north-1',
  bucket: 'my-novel-bucket-test',
  prefix: 'inkcomplete',
  pathStyle: true,
  conditionalDelete: true,
};
const ENDPOINT_HOST = 's3.eu-north-1.example.test';

/** Everything in the table the keys share with the Claude key's vault, as text. */
const dumpVaultTable = async () => JSON.stringify(await settingsDb.vault.toArray());

/** Drops everything held in memory, as a page reload would; storage stays. */
const reload = () => resetStorageKeysForTests({ keepStorage: true });

let passkeys: ReturnType<typeof fakePasskeys>;

beforeEach(async () => {
  await resetSettingsForTests();
  passkeys = fakePasskeys();
  await resetVaultForTests({ passkeys });
  await resetStorageKeysForTests();
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const tab of tabs.splice(0)) await tab.close();
});

/** Another tab of the app on this device: its own copy of the modules over the same database. */
type Tab = typeof import('./storageKeys');
const tabs: { close(): Promise<void> }[] = [];
async function otherTab(): Promise<Tab> {
  vi.resetModules();
  const keys = await import('./storageKeys');
  const settings = await import('../settings/settings');
  await keys.resetStorageKeysForTests({ keepStorage: true });
  tabs.push({
    close: async () => {
      await keys.resetStorageKeysForTests({ keepStorage: true, closeChannel: true });
      settings.settingsDb.close();
    },
  });
  return keys;
}

describe('storage keys on this device', () => {
  it('a save that is no longer wanted once encrypted writes nothing (final review m12-m14)', async () => {
    expect(await saveStorageKeys(CONN, KEYS, PASS, { stillWanted: () => false })).toBe(false);
    expect(await dumpVaultTable()).not.toContain('storage-');
    expect(await getStorageKeysView()).toEqual({ state: 'none', connection: null });
    expect(await saveStorageKeys(CONN, KEYS, PASS, { stillWanted: () => true })).toBe(true);
    expect((await getStorageKeysView()).state).toBe('unlocked');
  });

  it('start as none, with no keys and no connection', async () => {
    expect(await getStorageKeysView()).toEqual({ state: 'none', connection: null });
    expect(await getStorageKeys()).toBeNull();
    expect(await getS3Connection()).toBeNull();
  });

  it('save, then reload: unlocked without asking again; keys and connection read back', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    expect(await getStorageKeysView()).toEqual({ state: 'unlocked', connection: CONN });
    await reload();
    expect((await getStorageKeysView()).state).toBe('unlocked');
    expect(await getStorageKeys()).toEqual(KEYS);
    expect(await getS3Connection()).toEqual(CONN);
  });

  it('reading the connection does not open the keys (review M4a-3)', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    const decrypt = vi.spyOn(crypto.subtle, 'decrypt');
    expect(await getS3Connection()).toEqual(CONN);
    expect(decrypt).not.toHaveBeenCalled();
    decrypt.mockRestore();
  });

  it('a passphrase shorter than 12 characters is refused and nothing is stored', async () => {
    await expect(saveStorageKeys(CONN, KEYS, 'short pass')).rejects.toBeInstanceOf(WeakPassphraseError);
    expect(await settingsDb.vault.toArray()).toEqual([]);
    expect((await getStorageKeysView()).state).toBe('none');
  });

  it('forget locks now and after a reload; the connection stays readable; the passphrase unlocks again', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    expect(await getStorageKeysView()).toEqual({ state: 'locked', connection: CONN });
    expect(await getStorageKeys()).toBeNull();
    expect(await getS3Connection()).toEqual(CONN);
    await reload();
    expect((await getStorageKeysView()).state).toBe('locked');
    await unlockStorageKeys(PASS);
    expect((await getStorageKeysView()).state).toBe('unlocked');
    expect(await getStorageKeys()).toEqual(KEYS);
    await reload();
    expect(await getStorageKeys()).toEqual(KEYS);
  });

  it('a wrong passphrase reveals nothing: WrongPassphraseError, still locked, nothing remembered', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    const before = await dumpVaultTable();
    const error = await unlockStorageKeys('not the right passphrase').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WrongPassphraseError);
    const shown = JSON.stringify({ message: (error as Error).message, stack: (error as Error).stack, ...(error as object) });
    expect(shown).not.toContain(KEYS.secretAccessKey);
    expect(shown).not.toContain(KEYS.accessKeyId);
    expect((await getStorageKeysView()).state).toBe('locked');
    expect(await getStorageKeys()).toBeNull();
    expect(await dumpVaultTable()).toBe(before);
  });

  it('unlocking with nothing saved throws NoStorageKeysError', async () => {
    await expect(unlockStorageKeys(PASS)).rejects.toBeInstanceOf(NoStorageKeysError);
  });

  it('saving again replaces the keys, the connection and the passphrase', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    const next = { ...CONN, bucket: 'another-bucket-test', conditionalDelete: false };
    await saveStorageKeys(next, OTHER_KEYS, 'a second passphrase');
    expect(await getStorageKeys()).toEqual(OTHER_KEYS);
    expect(await getS3Connection()).toEqual(next);
    await forgetStorageKeysHere();
    await expect(unlockStorageKeys(PASS)).rejects.toBeInstanceOf(WrongPassphraseError);
    await unlockStorageKeys('a second passphrase');
    expect(await getStorageKeys()).toEqual(OTHER_KEYS);
  });

  it('remove deletes keys and connection on this device, also after a reload', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await removeStorageKeys();
    expect(await getStorageKeysView()).toEqual({ state: 'none', connection: null });
    expect(await getStorageKeys()).toBeNull();
    expect(await getS3Connection()).toBeNull();
    await reload();
    expect((await getStorageKeysView()).state).toBe('none');
    expect(await settingsDb.vault.toArray()).toEqual([]);
  });

  it('only the fields of a connection are kept', async () => {
    await saveStorageKeys({ ...CONN, extra: 'x' } as S3Connection, { ...KEYS, extra: 'y' } as StorageKeys, PASS);
    expect(await getS3Connection()).toEqual(CONN);
    expect(await getStorageKeys()).toEqual(KEYS);
  });

  it('a damaged record reads as none and gives no keys', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await settingsDb.vault.put({ id: 'storage-keys', value: { version: 1, nonsense: true } });
    await reload();
    expect(await getStorageKeysView()).toEqual({ state: 'none', connection: null });
    expect(await getStorageKeys()).toBeNull();
  });

  it('the remembered key copy is non-extractable', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    const key = (await settingsDb.vault.get('storage-keys-key'))?.value as CryptoKey;
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key.extractable).toBe(false);
  });

  it('the stored rows contain neither the secret nor the access key id', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    await unlockStorageKeys(PASS);
    const rows = await dumpVaultTable();
    expect(rows).not.toContain(KEYS.secretAccessKey);
    expect(rows).not.toContain(KEYS.accessKeyId);
    // The connection is plain on purpose (the card names the bucket while locked).
    expect(rows).toContain(CONN.bucket);
  });

  it('nothing written to the console carries key material', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    await unlockStorageKeys('not the right passphrase').catch(() => undefined);
    await unlockStorageKeys(PASS);
    await getStorageKeys();
    await removeStorageKeys();
    const said = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(said).not.toContain(KEYS.secretAccessKey);
    expect(said).not.toContain(KEYS.accessKeyId);
    expect(said).not.toContain(PASS);
  });

  it('subscribers are told of each change of state', async () => {
    const seen: string[] = [];
    const stop = subscribeStorageKeys((v) => seen.push(v.state));
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    await unlockStorageKeys(PASS);
    await removeStorageKeys();
    stop();
    expect(seen).toEqual(['unlocked', 'locked', 'unlocked', 'none']);
  });

  it('useStorageKeys follows the state', async () => {
    const { result } = renderHook(() => useStorageKeys());
    await waitFor(() => expect(result.current.state).toBe('none'));
    await act(() => saveStorageKeys(CONN, KEYS, PASS));
    expect(result.current).toEqual({ state: 'unlocked', connection: CONN });
    await act(() => forgetStorageKeysHere());
    expect(result.current).toEqual({ state: 'locked', connection: CONN });
  });
});

describe('several tabs', () => {
  it('an unlock whose record was replaced in another tab meanwhile is refused, and the new record is kept (final review m34)', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    const b = await otherTab();
    // Hold this tab's key derivation, so the other tab's save lands while it runs.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const derive = crypto.subtle.deriveKey.bind(crypto.subtle);
    let first = true;
    vi.spyOn(crypto.subtle, 'deriveKey').mockImplementation(async (...args: Parameters<SubtleCrypto['deriveKey']>) => {
      if (first) {
        first = false;
        await held;
      }
      return derive(...args);
    });
    const unlocking = unlockStorageKeys(PASS);
    await b.saveStorageKeys({ ...CONN, bucket: 'another-bucket-test' }, OTHER_KEYS, 'another long passphrase');
    release();
    await expect(unlocking).rejects.toBeInstanceOf(StorageKeysChangedError);
    expect(await b.getStorageKeys()).toEqual(OTHER_KEYS);
    expect((await getS3Connection())?.bucket).toBe('another-bucket-test');
  });

  it('a forget in one tab stops the keys being returned in another at once, and its view follows', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    const b = await otherTab();
    expect(await b.getStorageKeys()).toEqual(KEYS);
    await forgetStorageKeysHere();
    expect(await b.getStorageKeys()).toBeNull();
    await waitFor(async () => expect((await b.getStorageKeysView()).state).toBe('locked'));
  });

  it('a removal in one tab is seen by another through the channel', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    const b = await otherTab();
    expect((await b.getStorageKeysView()).state).toBe('unlocked');
    await removeStorageKeys();
    await waitFor(async () => expect((await b.getStorageKeysView()).state).toBe('none'));
  });

  it('an unlock in one tab unlocks the other', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetStorageKeysHere();
    const b = await otherTab();
    expect((await b.getStorageKeysView()).state).toBe('locked');
    await unlockStorageKeys(PASS);
    await waitFor(async () => expect((await b.getStorageKeysView()).state).toBe('unlocked'));
    expect(await b.getStorageKeys()).toEqual(KEYS);
  });
});

describe('the Claude key and the storage keys are separate', () => {
  it('saving, forgetting and removing the Claude key leaves the storage keys as they were', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    expect(await getStorageKeys()).toEqual(KEYS);
    await forgetOnThisDevice();
    expect(await getStorageKeys()).toEqual(KEYS);
    expect((await getStorageKeysView()).state).toBe('unlocked');
    await removeApiKey();
    expect(await getStorageKeys()).toEqual(KEYS);
    expect(await getS3Connection()).toEqual(CONN);
  });

  it('saving, forgetting and removing the storage keys leaves the Claude key as it was', async () => {
    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    const before = JSON.stringify(await vaultForSync());
    await saveStorageKeys(CONN, KEYS, PASS);
    expect(await getApiKey()).toBe(TEST_API_KEY);
    await forgetStorageKeysHere();
    expect(await getApiKey()).toBe(TEST_API_KEY);
    expect((await getVault()).state).toBe('unlocked');
    await removeStorageKeys();
    expect(await getApiKey()).toBe(TEST_API_KEY);
    expect(JSON.stringify(await vaultForSync())).toBe(before);
  });

  it('the Claude key locked: unlocking it does not unlock the storage keys, nor the reverse', async () => {
    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    await saveStorageKeys(CONN, KEYS, PASS);
    await forgetOnThisDevice();
    await forgetStorageKeysHere();
    await unlock({ passphrase: TEST_PASSPHRASE });
    expect((await getStorageKeysView()).state).toBe('locked');
    await forgetOnThisDevice();
    await unlockStorageKeys(PASS);
    expect((await getVault()).state).toBe('locked');
  });

  it('what settings sync reads (vaultForSync, settingsFile) is byte for byte the same with storage keys saved', async () => {
    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    const vaultBefore = JSON.stringify(await vaultForSync());
    const settingsBefore = JSON.stringify(settingsFile(await loadSettings()));
    await saveStorageKeys(CONN, KEYS, PASS);
    expect(JSON.stringify(await vaultForSync())).toBe(vaultBefore);
    expect(JSON.stringify(settingsFile(await loadSettings()))).toBe(settingsBefore);
  });
});

describe('the storage keys never leave this device', () => {
  const absent = (text: string) => {
    expect(text).not.toContain(KEYS.secretAccessKey);
    expect(text).not.toContain(KEYS.accessKeyId);
    expect(text).not.toContain(CONN.bucket);
    expect(text).not.toContain(ENDPOINT_HOST);
  };

  it('a settings sync through a provider uploads none of secret, access key id, bucket or endpoint', async () => {
    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    await saveStorageKeys(CONN, KEYS, PASS);
    const backing: MemoryBacking = new Map();
    const drive = new MemoryProvider(backing, 'gdrive');
    expect(await syncSettings(drive)).toBe('pushed');
    const settings = await drive.appData!.readAppFile('settings.json');
    const vault = await drive.appData!.readAppFile('vault.json');
    expect(settings).not.toBeNull();
    expect(vault).not.toBeNull(); // the Claude key's file did go, so the check is real
    absent(JSON.stringify([settings, vault, [...backing.entries()]]));
  });

  it('a zip export (with settings, as the app makes it) holds none of secret, access key id, bucket or endpoint', async () => {
    await saveStorageKeys(CONN, KEYS, PASS);
    const store = new ProjectStore(`storage-keys-zip-${Date.now()}`);
    await store.open();
    const m = await store.createProject('The Salt Road', 'novel');
    await store.createScene(m.id, null, 'One');
    const bytes = await exportZip(store, m.id, JSON.stringify(settingsFile(await loadSettings())));
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toContain('settings.json');
    absent(Object.entries(files).map(([path, data]) => `${path}\n${strFromU8(data)}`).join('\n'));
  });
});
