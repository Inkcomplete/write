// The encrypted API key across devices (rulings for the Task 4 fix round, rules 1–7): two or more
// devices share one Google Drive (fakeDrive) or OneDrive (fakeGraph). A vault file from storage is
// never adopted until this device has proved it opens; a different key waits as "pending".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEWER_TEXT, NOTICE_REMOVED, syncSettings, useSettingsSync } from './settingsSync';
import { resetSettingsForTests, settingsDb } from './settings';
import {
  PENDING_TEXT,
  addPasskey,
  adoptPendingKey,
  changePassphrase,
  getApiKey,
  getVault,
  keepThisDevicesKey,
  removeApiKey,
  resetVaultForTests,
  savedVaultFile,
  setApiKey,
  unlock,
} from '../vault/vault';
import { MAX_ROTATION, STORAGE_MAX_ROTATION, WrongPassphraseError, createVault, unlockWithPassphrase, type VaultFile } from '../vault/crypto';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { GDriveProvider } from '../storage/gdriveProvider';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { APP_FILE_NAMES, ConflictError, type StorageProvider } from '../storage/types';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

const OTHER_KEY = 'sk-ant-api03-AnotherKeyFromTheSecondDevice-9876543210zyxw';
const OTHER_PASS = 'a different long passphrase';
const THIRD_PASS = 'yet another long passphrase';

type Make = () => Promise<StorageProvider>;
const backends: [string, () => Make][] = [
  [
    'Google Drive',
    () => {
      const drive = fakeDrive();
      return async () => {
        const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'OneDrive',
    () => {
      const graph = fakeGraph();
      return async () => {
        const p = new OneDriveProvider(graph.auth(), (input, init) => graph.fetch(input, init), { sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
];

describe.each(backends)('vault sync through %s', (_name, backend) => {
  let make: Make;
  /** The storage as seen from outside every device. */
  let storage: StorageProvider;
  let passkeys: ReturnType<typeof fakePasskeys>;
  /** Every app file name any device wrote. */
  let written: string[];

  type Device = { vault: { id: string; value: unknown }[]; rows: { id: string; value: unknown }[]; provider: StorageProvider };
  let current: Device;

  async function newDevice(): Promise<Device> {
    const provider = await make();
    const real = provider.appData!.writeAppFile.bind(provider.appData);
    provider.appData!.writeAppFile = (name, text, rev) => {
      written.push(name);
      return real(name, text, rev);
    };
    return { vault: [], rows: [], provider };
  }
  async function leave(): Promise<Device> {
    current.vault = await settingsDb.vault.toArray();
    current.rows = await settingsDb.rows.toArray();
    return current;
  }
  async function enter(device: Device): Promise<void> {
    await settingsDb.vault.clear();
    await settingsDb.rows.clear();
    await settingsDb.vault.bulkPut(device.vault);
    await settingsDb.rows.bulkPut(device.rows);
    await resetVaultForTests({ keepStorage: true, passkeys });
    useSettingsSync.setState({ notice: null, refused: null, damaged: false });
    current = device;
  }
  /** Leaves the current device for `next`. */
  async function to(next: Device): Promise<void> {
    await leave();
    await enter(next);
  }
  const sync = () => syncSettings(current.provider);
  const remoteText = async () => (await storage.appData!.readAppFile('vault.json'))?.text ?? null;
  const remoteFile = async () => JSON.parse((await remoteText())!) as VaultFile;
  const putRemote = async (value: unknown) => {
    const now = await storage.appData!.readAppFile('vault.json');
    await storage.appData!.writeAppFile('vault.json', JSON.stringify(value), now?.revision ?? null);
  };
  const ids = (f: VaultFile | null) => f!.wraps.flatMap((w) => (w.credentialId ? [w.credentialId] : []));
  const tick = () => new Promise((r) => setTimeout(r, 3));

  beforeEach(async () => {
    make = backend();
    storage = await make();
    written = [];
    await resetSettingsForTests();
    passkeys = fakePasskeys();
    await resetVaultForTests({ passkeys });
    current = await newDevice();
    useSettingsSync.setState({ notice: null, refused: null, damaged: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    // Rule 6: there is no vault.previous.json any more.
    expect(written.every((name) => name === 'settings.json' || name === 'vault.json')).toBe(true);
  });

  /** A and B both hold KEY under PASS, unlocked; B is current on return. */
  async function bothWithKey(): Promise<{ a: Device; b: Device }> {
    const a = current;
    await setApiKey(KEY, PASS);
    await sync();
    const b = await newDevice();
    await to(b);
    await sync();
    await adoptPendingKey({ passphrase: PASS });
    return { a, b };
  }

  describe('rule 1: rotation only ever goes up', () => {
    it('a key saved after a removal continues from the removal’s rotation', async () => {
      await setApiKey(KEY, PASS); // 0
      await changePassphrase(PASS, OTHER_PASS); // 1
      await removeApiKey(); // the removal marker: 2
      await sync();
      expect(JSON.parse((await remoteText())!)).toMatchObject({ version: 1, rotation: 2 });
      await setApiKey(OTHER_KEY, OTHER_PASS);
      expect((await savedVaultFile())!.rotation).toBe(3);
    });

    it('a forged remote file with a rotation above 1,000,000 is ignored, never applied, and not uploaded over until the writer chooses', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      const mine = (await savedVaultFile())!;
      const forged = { ...(await remoteFile()), rotation: MAX_ROTATION + 1 };
      await putRemote(forged);
      const text = await remoteText();
      expect(await sync()).toBe('same');
      expect(await savedVaultFile()).toEqual(mine);
      expect(await getApiKey()).toBe(KEY);
      expect(await remoteText()).toBe(text);
      expect(useSettingsSync.getState().damaged).toBe(true);
      // The writer's choice: this device's key goes to storage.
      await keepThisDevicesKey(PASS);
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
      expect(useSettingsSync.getState().damaged).toBe(false);
      expect(await getApiKey()).toBe(KEY);
    });

    it('a vault from a newer app version is never overwritten, even a key entered afresh, and the writer is told to update', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      for (const newer of [
        { ...(await remoteFile()), version: 2, rotation: 0 },
        { version: 3, removed: new Date().toISOString(), rotation: 0 },
      ]) {
        await putRemote(newer);
        const text = await remoteText();
        await setApiKey(OTHER_KEY, OTHER_PASS); // the writer's choice for storage, for a damaged vault
        expect(await sync()).toBe('same');
        expect(await remoteText()).toBe(text);
        expect(await getApiKey()).toBe(OTHER_KEY);
        expect(useSettingsSync.getState()).toMatchObject({ newer: true, damaged: false });
      }
      expect(NEWER_TEXT).toEqual({
        withKey:
          'The Claude key stored for your other devices was saved by a newer version of Inkcomplete, so this device keeps its own. Update the app to use it.',
        noKey: 'The Claude key stored for your other devices was saved by a newer version of Inkcomplete. Update the app to use it here.',
      });
      // Once storage holds a vault this version can read again, the message goes.
      await putRemote({ version: 1, removed: new Date().toISOString(), rotation: 0 });
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
      expect(useSettingsSync.getState().newer).toBe(false);
    });

    it('a forged removal marker with a huge rotation removes nothing', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      await putRemote({ version: 1, removed: new Date().toISOString(), rotation: Number.MAX_SAFE_INTEGER });
      await sync();
      expect(await getApiKey()).toBe(KEY);
      expect(useSettingsSync.getState().damaged).toBe(true);
    });
  });

  describe('rule 11: storage can never use up the count, and a key entered afresh always works', () => {
    const CAP = STORAGE_MAX_ROTATION;
    it('the storage cap is half the local one', () => {
      expect(CAP).toBe(MAX_ROTATION / 2);
    });

    async function reachesB(b: Device, key: string, pass: string) {
      await to(b);
      await sync();
      if ((await getVault()).pending !== 'none') await adoptPendingKey({ passphrase: pass });
      expect(await getApiKey()).toBe(key);
    }

    it('a forged removal marker at the cap removes the key, and the key entered again reaches the other device', async () => {
      const { a, b } = await bothWithKey();
      await putRemote({ version: 1, removed: new Date().toISOString(), rotation: CAP });
      await sync(); // B
      expect((await getVault()).state).toBe('none');
      await to(a);
      await sync();
      expect((await getVault()).state).toBe('none');
      await setApiKey(OTHER_KEY, OTHER_PASS);
      expect((await savedVaultFile())!.rotation).toBe(CAP);
      await sync();
      expect((await remoteFile()).rotation).toBe(CAP);
      await reachesB(b, OTHER_KEY, OTHER_PASS);
    });

    it('a forged removal marker above the cap is ignored, and a key entered afresh replaces it in storage', async () => {
      const { a, b } = await bothWithKey();
      await putRemote({ version: 1, removed: new Date().toISOString(), rotation: CAP + 1 });
      await sync(); // B
      expect(await getApiKey()).toBe(KEY);
      expect(useSettingsSync.getState().damaged).toBe(true);
      await to(a);
      await setApiKey(OTHER_KEY, OTHER_PASS);
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
      await reachesB(b, OTHER_KEY, OTHER_PASS);
    });

    it('a forged file at the cap waits; a key entered afresh works, and keeping it reaches the other device', async () => {
      const { a, b } = await bothWithKey();
      // Well-formed at the cap, under a passphrase the writer does not know.
      await putRemote((await createVault(OTHER_KEY, 'the forger knows this one', CAP)).file);
      await to(a);
      await sync();
      expect((await getVault()).pending).toBe('changed');
      await setApiKey(KEY, THIRD_PASS);
      expect(await getApiKey()).toBe(KEY);
      await keepThisDevicesKey(THIRD_PASS);
      expect((await savedVaultFile())!.rotation).toBe(CAP);
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
      await reachesB(b, KEY, THIRD_PASS);
    });

    it('a forged file above the cap is ignored, and a key entered afresh replaces it in storage', async () => {
      const { a, b } = await bothWithKey();
      await putRemote({ ...(await remoteFile()), rotation: CAP + 1 });
      await to(a);
      await sync();
      expect(useSettingsSync.getState().damaged).toBe(true);
      await setApiKey(OTHER_KEY, OTHER_PASS);
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
      await reachesB(b, OTHER_KEY, OTHER_PASS);
    });

    it('a damaged vault on this device is replaced by a key entered afresh', async () => {
      await settingsDb.vault.put({ id: 'file', value: { version: 1, rotation: 'x', wraps: 'none' } });
      await settingsDb.vault.put({ id: 'removed', value: MAX_ROTATION });
      await resetVaultForTests({ keepStorage: true, passkeys });
      await setApiKey(KEY, PASS);
      expect(await getApiKey()).toBe(KEY);
      expect((await savedVaultFile())!.rotation).toBeLessThanOrEqual(CAP);
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
    });
  });

  describe('rule 2: the same data key', () => {
    it('a forged remote with the same keyId and a garbage secret: local is kept, the writer is told, nothing is pushed', async () => {
      const { a, b } = await bothWithKey();
      const good = await remoteFile();
      const data = good.secret.data;
      const garbage = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
      const forged = { ...good, secret: { ...good.secret, data: garbage, updated: new Date(Date.now() + 60_000).toISOString() } };
      await putRemote(forged);
      const text = await remoteText();
      for (const device of [b, a]) {
        await to(device);
        await sync();
        expect(await savedVaultFile()).toEqual(good);
        expect(await getApiKey()).toBe(KEY);
        expect(useSettingsSync.getState().damaged).toBe(true);
        expect(await remoteText()).toBe(text);
      }
      await keepThisDevicesKey(PASS);
      await sync();
      expect(await remoteFile()).toEqual(await savedVaultFile());
      expect(await getApiKey()).toBe(KEY);
    });

    it('a different passphrase wrap under the same keyId never replaces this device’s', async () => {
      const { b } = await bothWithKey();
      const good = await remoteFile();
      const forger = await setApiKeyElsewhere(good);
      await putRemote(forger);
      await sync();
      expect(await savedVaultFile()).toEqual(good);
      expect(await remoteText()).toBe(JSON.stringify(forger));
      expect(useSettingsSync.getState().damaged).toBe(true);
      expect(current).toBe(b);
    });

    /** `file` with its passphrase wrap's bytes changed: well-formed, same keyId and rotation. */
    async function setApiKeyElsewhere(file: VaultFile): Promise<VaultFile> {
      const w = file.wraps[0]!;
      const data = (w.data[0] === 'A' ? 'B' : 'A') + w.data.slice(1);
      return { ...file, wraps: [{ ...w, data }] };
    }

    it('passkeys added on A and on B at the same rotation both survive everywhere', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await unlock({ passphrase: PASS });
      await addPasskey(); // cred-1
      expect(await sync()).toBe('pushed');
      await to(b);
      await unlock({ passphrase: PASS });
      await addPasskey(); // cred-2, B had not seen cred-1
      await sync();
      expect(ids(await savedVaultFile())).toEqual(['cred-1', 'cred-2']);
      expect(ids(await remoteFile())).toEqual(['cred-1', 'cred-2']);
      await to(a);
      await sync();
      expect(ids(await savedVaultFile())).toEqual(['cred-1', 'cred-2']);
      expect((await getVault()).state).toBe('unlocked');
      expect(await sync()).toBe('same');
      expect(useSettingsSync.getState()).toMatchObject({ notice: null, damaged: false });
    });

    it('a locked device takes nothing from the same key until it is unlocked', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await unlock({ passphrase: PASS });
      await addPasskey();
      await sync();
      await to(b);
      await settingsDb.vault.delete('key'); // B: locked (forgotten on this device)
      await resetVaultForTests({ keepStorage: true, passkeys });
      const before = await savedVaultFile();
      await sync();
      expect(await savedVaultFile()).toEqual(before);
      await unlock({ passphrase: PASS });
      await sync();
      expect(ids(await savedVaultFile())).toEqual(['cred-1']);
    });
  });

  describe('rule 3: a different key waits until this device opens it', () => {
    it('a passphrase changed on A: B keeps working with its own key and is asked for the new passphrase', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await changePassphrase(PASS, OTHER_PASS);
      await sync();
      const aFile = (await savedVaultFile())!;
      await to(b);
      const bFile = await savedVaultFile();
      await sync();
      expect(await savedVaultFile()).toEqual(bFile);
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'changed' });
      expect(await getApiKey()).toBe(KEY);
      expect(await remoteFile()).toEqual(aFile);
      expect(PENDING_TEXT.changed).toBe('Your Claude key was changed on another device. Enter the new passphrase to use it here.');
      await expect(adoptPendingKey({ passphrase: PASS })).rejects.toBeInstanceOf(WrongPassphraseError);
      expect((await getVault()).pending).toBe('changed');
      await adoptPendingKey({ passphrase: OTHER_PASS });
      expect(await savedVaultFile()).toEqual(aFile);
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'none' });
      expect(await sync()).toBe('same');
    });

    it('“Keep this device’s key instead” makes this device’s key win; the other device is then asked for it', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await changePassphrase(PASS, OTHER_PASS); // rotation 1
      await sync();
      await to(b);
      await sync();
      await expect(keepThisDevicesKey(OTHER_PASS)).rejects.toBeInstanceOf(WrongPassphraseError);
      await keepThisDevicesKey(PASS);
      const kept = (await savedVaultFile())!;
      expect(kept.rotation).toBe(2); // max(0, 1) + 1
      expect((await getVault()).pending).toBe('none');
      await sync();
      expect(await remoteFile()).toEqual(kept);
      await to(a);
      await sync();
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'changed' });
      await adoptPendingKey({ passphrase: PASS });
      expect(await getApiKey()).toBe(KEY);
    });

    it('a device with no key of its own is told a key is waiting', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      await to(await newDevice());
      await sync();
      expect(await getVault()).toMatchObject({ state: 'none', pending: 'waiting' });
      expect(await savedVaultFile()).toBeNull();
      expect(PENDING_TEXT.waiting).toBe('A Claude key from another device is waiting. Enter its passphrase to use it here.');
      await adoptPendingKey({ passphrase: PASS });
      expect(await getApiKey()).toBe(KEY);
    });

    it('a key saved here while another is waiting: the notice says a different key is stored for the other devices', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      await to(await newDevice());
      await sync();
      expect((await getVault()).pending).toBe('waiting');
      await setApiKey(OTHER_KEY, OTHER_PASS);
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'different' });
      expect(PENDING_TEXT.different).toBe(
        "A different Claude key is stored for your other devices. Enter its passphrase to use it here, or keep this device's key.",
      );
      await sync();
      expect((await getVault()).pending).toBe('different');
    });

    it('a new key saved on a device that already has one goes above a key waiting from another device', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await changePassphrase(PASS, OTHER_PASS); // rotation 1
      await sync();
      await to(b);
      await sync();
      expect((await getVault()).pending).toBe('changed');
      await setApiKey(OTHER_KEY, THIRD_PASS);
      const saved = (await savedVaultFile())!;
      expect(saved.rotation).toBe(2); // above both its own (0) and the waiting one (1)
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'none' });
      await sync();
      expect(await remoteFile()).toEqual(saved);
      await to(a);
      await sync();
      expect(await getVault()).toMatchObject({ pending: 'changed' });
      await adoptPendingKey({ passphrase: THIRD_PASS });
      expect(await getApiKey()).toBe(OTHER_KEY);
    });

    it('two devices that each saved a first key: the second to sync keeps its own and uploads nothing', async () => {
      await setApiKey(KEY, PASS); // A
      await sync();
      const aRemote = await remoteText();
      await to(await newDevice());
      await setApiKey(OTHER_KEY, OTHER_PASS); // B, rotation 0 too, another keyId
      await sync();
      expect(await remoteText()).toBe(aRemote);
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'changed' });
      expect(await getApiKey()).toBe(OTHER_KEY);
    });

    it('the pending file follows storage, and goes once storage holds this device’s key again', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await changePassphrase(PASS, OTHER_PASS);
      await sync();
      await to(b);
      await sync();
      expect((await getVault()).pending).toBe('changed');
      await to(a);
      await changePassphrase(OTHER_PASS, THIRD_PASS);
      await sync();
      await to(b);
      await sync();
      await expect(adoptPendingKey({ passphrase: OTHER_PASS })).rejects.toBeInstanceOf(WrongPassphraseError);
      await adoptPendingKey({ passphrase: THIRD_PASS });
      expect(await getApiKey()).toBe(KEY);
    });
  });

  describe('rule 4: a removal travels', () => {
    it('a key removed on A is removed on B, which is told; a device without a key takes nothing', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await removeApiKey();
      await sync();
      expect(await remoteText()).not.toContain('secret');
      await to(b);
      expect(await sync()).toBe('pulled');
      expect(await getVault()).toMatchObject({ state: 'none', pending: 'none' });
      expect(await settingsDb.vault.get('key')).toBeUndefined();
      expect(useSettingsSync.getState().notice).toBe(NOTICE_REMOVED);
      expect(NOTICE_REMOVED).toBe(
        'Your Claude key was removed on another device, so it has been removed here too. You can add it again in Settings.',
      );
      await to(await newDevice());
      await sync();
      expect(await getVault()).toMatchObject({ state: 'none', pending: 'none' });
      expect(useSettingsSync.getState().notice).toBeNull();
    });

    it('a key saved on B after it saw nothing of A’s removal waits on A rather than being lost', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await removeApiKey(); // marker at rotation 1
      await sync();
      await to(b);
      await setApiKey(OTHER_KEY, OTHER_PASS); // rotation 1, before hearing of the removal
      await sync(); // a key wins over a removal at the same rotation
      expect(await getApiKey()).toBe(OTHER_KEY);
      await to(a);
      await sync();
      expect(await getVault()).toMatchObject({ state: 'none', pending: 'waiting' });
    });
  });

  describe('rule 5: older storage is brought up to date', () => {
    it('a remote file with a lower rotation is overwritten by this device’s, without a notice', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      const old = await remoteFile();
      await changePassphrase(PASS, OTHER_PASS);
      await sync();
      await putRemote(old); // storage rolled back, or a stale device wrote it
      expect(await sync()).toBe('pushed');
      expect(await remoteFile()).toEqual(await savedVaultFile());
      expect(useSettingsSync.getState()).toMatchObject({ notice: null, damaged: false });
      expect((await getVault()).pending).toBe('none');
    });
  });

  it('rule 6: no app file but settings.json and vault.json can be written', () => {
    expect([...APP_FILE_NAMES]).toEqual(['settings.json', 'vault.json']);
  });

  describe('rule 7: sequences', () => {
    async function rotatedOnce(): Promise<{ a: Device; b: Device }> {
      const { a, b } = await bothWithKey();
      await to(a);
      await changePassphrase(PASS, OTHER_PASS); // rotation 1 everywhere
      await sync();
      await to(b);
      await sync();
      await adoptPendingKey({ passphrase: OTHER_PASS });
      return { a, b };
    }

    it('remove on A, add again on A, stale B syncs: A’s new key survives everywhere and B is asked for it', async () => {
      const { a, b } = await rotatedOnce();
      await to(a);
      await removeApiKey(); // 2
      await sync();
      await setApiKey(OTHER_KEY, THIRD_PASS); // 3
      await sync();
      const aFile = (await savedVaultFile())!;
      expect(aFile.rotation).toBe(3);
      await to(b); // stale: rotation 1, has seen neither
      await sync();
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'changed' });
      expect(await remoteFile()).toEqual(aFile);
      await to(a);
      expect(await sync()).toBe('same');
      expect(await getApiKey()).toBe(OTHER_KEY);
    });

    it('the same with A offline between the removal and the new key', async () => {
      const { a, b } = await rotatedOnce();
      await to(a);
      await removeApiKey();
      await setApiKey(OTHER_KEY, THIRD_PASS); // never synced in between
      await sync();
      const aFile = (await savedVaultFile())!;
      await to(b);
      await sync();
      expect((await getVault()).pending).toBe('changed');
      await to(a);
      await sync();
      expect(await remoteFile()).toEqual(aFile);
      expect(await getApiKey()).toBe(OTHER_KEY);
    });

    it('a device offline for weeks that changed its own passphrase keeps its key and is asked, never silently replaced', async () => {
      const { a, b } = await bothWithKey();
      await to(b);
      await changePassphrase(PASS, THIRD_PASS); // B, offline: rotation 1
      const bFile = (await savedVaultFile())!;
      await to(a);
      await changePassphrase(PASS, OTHER_PASS); // 1
      await sync();
      await unlock({ passphrase: OTHER_PASS });
      await addPasskey();
      await sync();
      await removeApiKey(); // 2
      await sync();
      await setApiKey(OTHER_KEY, OTHER_PASS); // 3
      await sync();
      const aFile = (await savedVaultFile())!;
      await to(b); // weeks later
      await tick();
      await sync();
      expect(await savedVaultFile()).toEqual(bFile);
      expect(await getApiKey()).toBe(KEY);
      expect((await getVault()).pending).toBe('changed');
      expect(await remoteFile()).toEqual(aFile);
      await adoptPendingKey({ passphrase: OTHER_PASS });
      expect(await getApiKey()).toBe(OTHER_KEY);
    });

    it('a passphrase change on A while B is uploading: B’s upload meets a conflict, B reads again and is asked for the new passphrase', async () => {
      const { a, b } = await bothWithKey();
      await to(a);
      await changePassphrase(PASS, OTHER_PASS); // not yet in storage
      const aText = JSON.stringify(await savedVaultFile());
      await to(b);
      await unlock({ passphrase: PASS });
      await addPasskey(); // B has something to upload
      const appData = b.provider.appData!;
      const real = appData.writeAppFile;
      let raced = false;
      appData.writeAppFile = async (name, text, rev) => {
        if (name === 'vault.json' && !raced) {
          raced = true;
          await putRemote(JSON.parse(aText)); // A's upload lands first
        }
        return real(name, text, rev);
      };
      const conflicts = vi.fn();
      await sync().catch(conflicts);
      expect(raced).toBe(true);
      expect(conflicts).not.toHaveBeenCalled();
      expect(await remoteText()).toBe(aText);
      expect(await getVault()).toMatchObject({ state: 'unlocked', pending: 'changed', hasPasskey: true });
      expect(await getApiKey()).toBe(KEY);
      await adoptPendingKey({ passphrase: OTHER_PASS });
      expect(await savedVaultFile()).toEqual(JSON.parse(aText));
      expect(a).not.toBe(b);
      void ConflictError;
    });

    it('only ciphertext reaches the storage', async () => {
      await setApiKey(KEY, PASS);
      await sync();
      const text = (await remoteText())! + ((await storage.appData!.readAppFile('settings.json'))?.text ?? '');
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(PASS);
      expect(await unlockWithPassphrase(await remoteFile(), PASS)).toBeTruthy();
    });
  });
});
