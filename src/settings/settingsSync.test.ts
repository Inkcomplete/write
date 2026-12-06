import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import {
  NOTICE_CONFLICT,
  NOTICE_REMOVED,
  NOTICE_ROTATED,
  SETTINGS_SYNC_INTERVAL_MS,
  followSettings,
  syncSettings,
  useSettingsSync,
} from './settingsSync';
import { applyRemoteSettings, loadSettings, resetSettingsForTests, saveSettings, settingsDb, type Settings } from './settings';
import {
  addPasskey,
  changePassphrase,
  getApiKey,
  getVault,
  removeApiKey,
  resetVaultForTests,
  savedVaultFile,
  setApiKey,
  unlock,
} from '../vault/vault';
import { createVault, unlockWithPassphrase, type VaultFile } from '../vault/crypto';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AppDataUnavailableError, ConflictError, type AppDataStore } from '../storage/types';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

const OTHER_KEY = 'sk-ant-api03-AnotherKeyFromTheSecondDevice-9876543210zyxw';
const OTHER_PASS = 'a different long passphrase';

let backing: MemoryBacking;
let drive: MemoryProvider;
let app: AppDataStore;
let passkeys: ReturnType<typeof fakePasskeys>;

beforeEach(async () => {
  await resetSettingsForTests();
  passkeys = fakePasskeys();
  await resetVaultForTests({ passkeys });
  backing = new Map();
  drive = new MemoryProvider(backing, 'gdrive');
  app = drive.appData!;
  useSettingsSync.setState({ notice: null, refused: null });
});
afterEach(() => vi.restoreAllMocks());

const remoteText = async (name: string) => (await app.readAppFile(name))?.text ?? null;
const remoteJson = async <T>(name: string) => {
  const text = await remoteText(name);
  return text === null ? null : (JSON.parse(text) as T);
};
const putRemote = async (name: string, value: unknown) => {
  const current = await app.readAppFile(name);
  await app.writeAppFile(name, typeof value === 'string' ? value : JSON.stringify(value), current?.revision ?? null);
};
const settingsAt = (updated: string, fix: Settings['assistant']['fix'] = 'ask'): Settings => ({
  version: 1,
  assistant: { fix, continue: 'on', notes: 'off' },
  models: { fast: 'fast-model', deep: 'deep-model' },
  perBook: {},
  updated,
});
const later = (file: VaultFile, ms: number): VaultFile => ({
  ...file,
  updated: new Date(Date.parse(file.updated) + ms).toISOString(),
});

/**
 * Each device has its own settings database. The test keeps one at a time in the shared one and
 * switches by swapping the stored rows, then reloading the vault as a page reload would.
 */
type Device = { vault: { id: string; value: unknown }[]; rows: { id: string; value: unknown }[] };
async function leave(): Promise<Device> {
  const device = { vault: await settingsDb.vault.toArray(), rows: await settingsDb.rows.toArray() };
  return device;
}
async function enter(device: Device): Promise<void> {
  await settingsDb.vault.clear();
  await settingsDb.rows.clear();
  await settingsDb.vault.bulkPut(device.vault);
  await settingsDb.rows.bulkPut(device.rows);
  await resetVaultForTests({ keepStorage: true, passkeys });
}
const fresh: Device = { vault: [], rows: [] };
/** Leaves the current device and enters `next`; returns the one left. */
async function switchTo(next: Device): Promise<Device> {
  const left = await leave();
  await enter(next);
  return left;
}

describe('syncSettings: which storage', () => {
  it('a provider without app files reports unsupported and asks for nothing', async () => {
    const folder = new MemoryProvider(new Map(), 'local', { appData: false });
    expect(await syncSettings(folder)).toBe('unsupported');
  });

  it('a refused app-data folder reports unsupported', async () => {
    const read = vi.spyOn(app, 'readAppFile').mockRejectedValue(new AppDataUnavailableError('no'));
    expect(await syncSettings(drive)).toBe('unsupported');
    expect(useSettingsSync.getState().refused).toBe('gdrive');
    read.mockRestore();
    expect(await syncSettings(drive)).toBe('pushed');
    expect(useSettingsSync.getState().refused).toBeNull();
  });

  it('other failures (offline) are thrown for the caller to ignore', async () => {
    drive.setOffline(true);
    await expect(syncSettings(drive)).rejects.toThrow('Offline');
  });
});

describe('syncSettings: settings.json', () => {
  it('newer remote settings replace local; newer local are pushed; equal does nothing', async () => {
    await putRemote('settings.json', settingsAt('2026-11-01T10:00:00.000Z'));
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await loadSettings()).toEqual(settingsAt('2026-11-01T10:00:00.000Z'));

    expect(await syncSettings(drive)).toBe('same');

    const saved = await saveSettings({ assistant: { notes: 'on' } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('settings.json')).toEqual(saved);
    expect(await syncSettings(drive)).toBe('same');
  });

  it('two different settings with one stamp: every device picks the same by their text', async () => {
    const stamp = '2026-11-01T10:00:00.000Z';
    await putRemote('settings.json', settingsAt(stamp, 'on'));
    await applyRemoteSettings(settingsAt(stamp, 'ask'));
    expect(await syncSettings(drive)).toBe('pulled');
    expect((await loadSettings()).assistant.fix).toBe('on');
    await putRemote('settings.json', settingsAt(stamp, 'ask'));
    await applyRemoteSettings(settingsAt(stamp, 'on'));
    expect(await syncSettings(drive)).toBe('pushed');
    expect((await remoteJson<Settings>('settings.json'))?.assistant.fix).toBe('on');
  });

  it('a device with no remote settings pushes its own', async () => {
    const saved = await saveSettings({ assistant: { fix: 'on' } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('settings.json')).toEqual(saved);
  });

  it('remote settings from a newer version are neither used nor overwritten', async () => {
    const before = await saveSettings({ assistant: { fix: 'on' } });
    const newer = { ...settingsAt('2030-01-01T00:00:00.000Z'), version: 2 };
    await putRemote('settings.json', newer);
    expect(await syncSettings(drive)).toBe('unsupported');
    expect(await loadSettings()).toEqual(before);
    expect(await remoteJson('settings.json')).toEqual(newer);
  });

  it('unreadable remote settings are replaced by this device’s', async () => {
    await putRemote('settings.json', '{not json');
    const saved = await saveSettings({ assistant: { fix: 'on' } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('settings.json')).toEqual(saved);
  });
});

describe('syncSettings: vault.json', () => {
  it('a vault found remotely on a device with none becomes local and the state is locked', async () => {
    const { file } = await createVault(OTHER_KEY, OTHER_PASS);
    await putRemote('vault.json', file);
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await savedVaultFile()).toEqual(file);
    expect((await getVault()).state).toBe('locked');
    expect(await getApiKey()).toBeNull();
    await unlock({ passphrase: OTHER_PASS });
    expect(await getApiKey()).toBe(OTHER_KEY);
    expect(useSettingsSync.getState().notice).toBeNull();
  });

  it('a local vault is pushed when the remote has none', async () => {
    await setApiKey(KEY, PASS);
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('vault.json')).toEqual(await savedVaultFile());
    expect(await syncSettings(drive)).toBe('same');
    expect((await getVault()).state).toBe('unlocked');
  });

  it('only ciphertext reaches the storage', async () => {
    await setApiKey(KEY, PASS);
    await syncSettings(drive);
    const all = (await remoteText('vault.json'))! + (await remoteText('settings.json'))!;
    expect(all).not.toContain(KEY);
    expect(all).not.toContain(PASS);
  });

  it('both sides have different vaults: the newer wins and the older is kept as vault.previous.json', async () => {
    // Remote newer: it is pulled, this device's is kept as vault.previous.json, and this device is told.
    await setApiKey(KEY, PASS);
    const mine = (await savedVaultFile())!;
    const theirs = later((await createVault(OTHER_KEY, OTHER_PASS)).file, 60_000);
    await putRemote('vault.json', theirs);
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await savedVaultFile()).toEqual(theirs);
    expect(await remoteJson('vault.json')).toEqual(theirs);
    expect(await remoteJson('vault.previous.json')).toEqual(mine);
    expect((await getVault()).state).toBe('locked');
    expect(useSettingsSync.getState().notice).toBe(NOTICE_CONFLICT);
  });

  it('both sides different and the local one newer: it is pushed and the remote one kept as vault.previous.json', async () => {
    const theirs = (await createVault(OTHER_KEY, OTHER_PASS)).file;
    await putRemote('vault.json', { ...theirs, updated: '2026-01-01T00:00:00.000Z' });
    await setApiKey(KEY, PASS);
    const mine = (await savedVaultFile())!;
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('vault.json')).toEqual(mine);
    expect(await remoteJson('vault.previous.json')).toEqual({ ...theirs, updated: '2026-01-01T00:00:00.000Z' });
    expect((await getVault()).state).toBe('unlocked');
    expect(useSettingsSync.getState().notice).toBeNull();
  });

  it('a write conflict is retried once after re-reading', async () => {
    await setApiKey(KEY, PASS);
    const real = app.writeAppFile.bind(app);
    let failures = 1;
    vi.spyOn(app, 'writeAppFile').mockImplementation(async (name, text, rev) => {
      if (failures-- > 0) throw new ConflictError('raced');
      return real(name, text, rev);
    });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('vault.json')).toEqual(await savedVaultFile());
    failures = 2;
    await new Promise((r) => setTimeout(r, 2)); // a later stamp than the settings just pushed
    await saveSettings({ assistant: { fix: 'ask' } });
    await expect(syncSettings(drive)).rejects.toBeInstanceOf(ConflictError);
  });

  it.each([
    ['damaged', (f: VaultFile) => ({ ...f, secret: { iv: '!!', data: f.secret.data } })],
    ['from a newer version', (f: VaultFile) => ({ ...f, version: 2 })],
    ['below the iteration floor', (f: VaultFile) => ({ ...f, wraps: [{ ...f.wraps[0]!, iterations: 999 }] })],
    ['not JSON', () => '{"version":1,'],
  ])('a remote vault that is %s is never applied, and never overwritten', async (_label, spoil) => {
    const remote = spoil((await createVault(OTHER_KEY, OTHER_PASS)).file);
    await putRemote('vault.json', remote);
    const before = await remoteText('vault.json');
    // Over a device with none: nothing is taken.
    await syncSettings(drive);
    expect(await savedVaultFile()).toBeNull();
    // Over a working vault: it stays, unlocked.
    await setApiKey(KEY, PASS);
    const mine = await savedVaultFile();
    await syncSettings(drive);
    expect(await savedVaultFile()).toEqual(mine);
    expect(await getApiKey()).toBe(KEY);
    expect(await remoteText('vault.json')).toBe(before);
  });

  it('a vault file missing from storage is pushed again, never taken as a removal', async () => {
    await setApiKey(KEY, PASS);
    await syncSettings(drive);
    // Someone deleted vault.json by hand (OneDrive shows the app folder): an empty storage.
    const store = new MemoryProvider(new Map(), 'gdrive');
    expect(await syncSettings(store)).toBe('pushed');
    expect(await getApiKey()).toBe(KEY);
  });
});

/**
 * The merge rule, across two devices (A and B) that share the storage. Each remembers the vault
 * it last agreed with the storage (the base). A side that has not changed since the base takes
 * the other side's file; when both changed, the newer file wins, the older is kept as
 * vault.previous.json, and a device whose key no longer opens the vault is told.
 */
describe('syncSettings: two devices', () => {
  async function bothWithKey() {
    await setApiKey(KEY, PASS);
    await syncSettings(drive);
    const a = await switchTo(fresh);
    await syncSettings(drive);
    await unlock({ passphrase: PASS });
    return { a, b: await leave() };
  }

  it('a passkey added on one device reaches the other, which stays unlocked and is not told', async () => {
    const { a, b } = await bothWithKey();
    await enter(b);
    await unlock({ passphrase: PASS }); // after a reload, adding a passkey needs the passphrase
    await addPasskey();
    expect(await syncSettings(drive)).toBe('pushed');
    await switchTo(a);
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await getVault()).toMatchObject({ state: 'unlocked', hasPasskey: true });
    expect(useSettingsSync.getState().notice).toBeNull();
  });

  it('a passphrase changed on one device locks the other, which is told and opens it with the new one', async () => {
    const { a, b } = await bothWithKey();
    await enter(a);
    await changePassphrase(PASS, OTHER_PASS);
    await syncSettings(drive);
    await switchTo(b);
    expect(await syncSettings(drive)).toBe('pulled');
    expect((await getVault()).state).toBe('locked');
    expect(useSettingsSync.getState().notice).toBe(NOTICE_ROTATED);
    await unlock({ passphrase: OTHER_PASS });
    expect(await getApiKey()).toBe(KEY);
  });

  it('passphrase changed on A, passkey added on stale B, A syncs first: both end with A’s file and B is told', async () => {
    const { a, b } = await bothWithKey();
    await enter(b);
    await unlock({ passphrase: PASS }); // after a reload, adding a passkey needs the passphrase
    await addPasskey(); // B, offline
    const bDevice = await switchTo(a);
    await changePassphrase(PASS, OTHER_PASS); // A
    expect(await syncSettings(drive)).toBe('pushed');
    const aFile = (await savedVaultFile())!;
    const aDevice = await switchTo(bDevice);
    await new Promise((r) => setTimeout(r, 5)); // B's sync is later, and still loses
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await savedVaultFile()).toEqual(aFile);
    expect(await remoteJson('vault.json')).toEqual(aFile);
    expect(await getVault()).toMatchObject({ state: 'locked', hasPasskey: false });
    expect(useSettingsSync.getState().notice).toBe(NOTICE_ROTATED);
    // The old passphrase does not open it, and no copy that it opens is left behind.
    await expect(unlockWithPassphrase(aFile, PASS)).rejects.toThrow();
    expect(await remoteText('vault.previous.json')).toBeNull();
    await unlock({ passphrase: OTHER_PASS });
    expect(await getApiKey()).toBe(KEY);
    useSettingsSync.setState({ notice: null });
    await switchTo(aDevice);
    expect(await syncSettings(drive)).toBe('same');
    expect((await getVault()).state).toBe('unlocked');
    expect(useSettingsSync.getState().notice).toBeNull();
  });

  it('passphrase changed on A, passkey added on stale B, B syncs first and later: A’s change still wins everywhere', async () => {
    const { a, b } = await bothWithKey();
    await enter(a);
    await changePassphrase(PASS, OTHER_PASS); // A, offline
    const aFile = (await savedVaultFile())!;
    const aDevice = await switchTo(b);
    await new Promise((r) => setTimeout(r, 5));
    await unlock({ passphrase: PASS });
    await addPasskey(); // B, later
    expect(await syncSettings(drive)).toBe('pushed');
    const bDevice = await switchTo(aDevice);
    expect(await syncSettings(drive)).toBe('pushed'); // a stale device never undoes a passphrase change
    expect(await savedVaultFile()).toEqual(aFile);
    expect((await getVault()).state).toBe('unlocked');
    expect(useSettingsSync.getState().notice).toBeNull();
    await switchTo(bDevice);
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await savedVaultFile()).toEqual(aFile);
    expect((await getVault()).state).toBe('locked');
    expect(useSettingsSync.getState().notice).toBe(NOTICE_ROTATED);
    await expect(unlock({ passphrase: PASS })).rejects.toThrow();
  });

  it('passkeys added on A and on B at the same rotation both survive', async () => {
    const { a, b } = await bothWithKey();
    await enter(a);
    await unlock({ passphrase: PASS });
    await addPasskey(); // cred-1, on A
    expect(await syncSettings(drive)).toBe('pushed');
    const aDevice = await switchTo(b);
    await unlock({ passphrase: PASS });
    await addPasskey(); // cred-2, on B, which had not seen cred-1
    expect(await syncSettings(drive)).toBe('pulled'); // B takes cred-1 and the storage takes cred-2
    const ids = (f: VaultFile | null) => f!.wraps.flatMap((w) => (w.credentialId ? [w.credentialId] : []));
    expect(ids(await savedVaultFile())).toEqual(['cred-1', 'cred-2']);
    expect(ids(await remoteJson<VaultFile>('vault.json'))).toEqual(['cred-1', 'cred-2']);
    expect((await getVault()).state).toBe('unlocked');
    await switchTo(aDevice);
    expect(await syncSettings(drive)).toBe('pulled');
    expect(ids(await savedVaultFile())).toEqual(['cred-1', 'cred-2']);
    expect((await getVault()).state).toBe('unlocked');
    expect(await syncSettings(drive)).toBe('same');
    expect(useSettingsSync.getState().notice).toBeNull();
    expect(await remoteText('vault.previous.json')).toBeNull();
  });

  it('two devices that each saved a different key: the newer wins, the other device is told and keeps access to the older in vault.previous.json', async () => {
    await setApiKey(KEY, PASS); // A, never synced
    const aFile = (await savedVaultFile())!;
    const aDevice = await switchTo(fresh);
    await new Promise((r) => setTimeout(r, 5));
    await setApiKey(OTHER_KEY, OTHER_PASS); // B, later
    expect(await syncSettings(drive)).toBe('pushed');
    await switchTo(aDevice);
    expect(await syncSettings(drive)).toBe('pulled');
    expect(useSettingsSync.getState().notice).toBe(NOTICE_CONFLICT);
    expect(await remoteJson('vault.previous.json')).toEqual(aFile);
    await unlock({ passphrase: OTHER_PASS });
    expect(await getApiKey()).toBe(OTHER_KEY);
  });

  it('a key removed on one device is removed on the other, which is told', async () => {
    const { a, b } = await bothWithKey();
    await enter(a);
    await removeApiKey();
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteText('vault.json')).not.toContain('secret');
    await switchTo(b);
    expect(await syncSettings(drive)).toBe('pulled');
    expect((await getVault()).state).toBe('none');
    expect(useSettingsSync.getState().notice).toBe(NOTICE_REMOVED);
    // A device that never had the key takes nothing from the removal.
    await switchTo(fresh);
    await syncSettings(drive);
    expect((await getVault()).state).toBe('none');
    expect(await savedVaultFile()).toBeNull();
  });

  it('a key saved on one device wins over a removal on another that it had not seen', async () => {
    const { a, b } = await bothWithKey();
    await enter(a);
    await removeApiKey();
    await syncSettings(drive);
    await switchTo(b);
    await setApiKey(OTHER_KEY, OTHER_PASS); // B, before hearing of the removal
    expect(await syncSettings(drive)).toBe('pushed');
    expect((await getVault()).state).toBe('unlocked');
    await switchTo(a);
    expect(await syncSettings(drive)).toBe('pulled');
    expect((await getVault()).state).toBe('locked');
  });
});

describe('followSettings: how often', () => {
  type Subscribe = NonNullable<Parameters<typeof followSettings>[1]>;
  type Listener = Parameters<Subscribe>[0];
  function passes() {
    const listeners = new Set<Listener>();
    const subscribe: Subscribe = (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    };
    return { subscribe, pass: (ok = true) => listeners.forEach((l) => l(drive, ok)) };
  }
  const settingsReads = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([name]) => name === 'settings.json').length;
  const settle = () => new Promise((r) => setTimeout(r, 30));

  afterEach(() => vi.useRealTimers());

  it('runs on book open and after a local change, otherwise at most once every 5 minutes: ten passes in a minute make one sync', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
    const read = vi.spyOn(app, 'readAppFile');
    const p = passes();
    const stop = followSettings(drive, p.subscribe);
    for (let i = 0; i < 10; i++) {
      p.pass();
      await settle();
      vi.setSystemTime(Date.now() + 6_000);
    }
    expect(settingsReads(read)).toBe(1);

    await saveSettings({ assistant: { fix: 'ask' } }); // a local change: at once
    await waitFor(() => expect(settingsReads(read)).toBe(2));
    p.pass();
    await settle();
    expect(settingsReads(read)).toBe(2);

    vi.setSystemTime(Date.now() + SETTINGS_SYNC_INTERVAL_MS);
    p.pass();
    await waitFor(() => expect(settingsReads(read)).toBe(3));

    // Storage lost and found again (offline, then signed in): it runs as on opening.
    p.pass(false);
    p.pass(true);
    await waitFor(() => expect(settingsReads(read)).toBe(4));
    stop();
    expect(SETTINGS_SYNC_INTERVAL_MS).toBe(5 * 60_000);
  });
});
