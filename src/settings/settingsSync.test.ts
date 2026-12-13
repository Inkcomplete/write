import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import {
  SETTINGS_SYNC_INTERVAL_MS,
  SETTINGS_SYNC_TEXT,
  followSettings,
  syncSettings,
  useSettingsSync,
} from './settingsSync';
import {
  loadSettings,
  normaliseSettings,
  resetSettingsForTests,
  saveSettings,
  settingsDb,
  settingsFile,
} from './settings';
import { resetVaultForTests } from '../vault/vault';
import { fakePasskeys } from '../vault/testing';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AppDataUnavailableError, ConflictError, type AppDataStore } from '../storage/types';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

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
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const remoteText = async (name: string) => (await app.readAppFile(name))?.text ?? null;
const remoteJson = async <T>(name: string) => {
  const text = await remoteText(name);
  return text === null ? null : (JSON.parse(text) as T);
};
const putRemote = async (name: string, value: unknown) => {
  const current = await app.readAppFile(name);
  await app.writeAppFile(name, typeof value === 'string' ? value : JSON.stringify(value), current?.revision ?? null);
};
/** Settings in the format before per-field stamps (as HEAD~ wrote them). */
const settingsAt = (updated: string, fix: 'on' | 'ask' | 'off' = 'ask') => ({
  version: 1,
  assistant: { fix, continue: 'on', notes: 'off' },
  models: { fast: 'fast-model', deep: 'deep-model' },
  perBook: {},
  updated,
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
  it('newer remote settings are taken; newer local ones are pushed; equal does nothing', async () => {
    await putRemote('settings.json', settingsAt('2026-11-01T10:00:00.000Z'));
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await loadSettings()).toEqual(normaliseSettings(settingsAt('2026-11-01T10:00:00.000Z')));

    expect(await syncSettings(drive)).toBe('same');

    const saved = await saveSettings({ assistant: { notes: 'on' } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('settings.json')).toEqual(settingsFile(saved));
    expect(await syncSettings(drive)).toBe('same');
  });

  it('merge is per field: a setting changed on each of two devices both survive, on both', async () => {
    await saveSettings({ assistant: { fix: 'ask' } }); // A
    await syncSettings(drive);
    const a = await switchTo(fresh);
    await syncSettings(drive); // B takes A's
    await new Promise((r) => setTimeout(r, 2));
    await saveSettings({ models: { deep: 'b-deep' } }); // B
    await syncSettings(drive);
    const b = await switchTo(a);
    await new Promise((r) => setTimeout(r, 2));
    await saveSettings({ assistant: { notes: 'on' } }); // A, later, without B's change
    expect(await syncSettings(drive)).toBe('pulled');
    await switchTo(b);
    await syncSettings(drive);
    for (const s of [await loadSettings(), normaliseSettings(await remoteJson('settings.json'))]) {
      expect(s.assistant).toEqual({ fix: 'ask', continue: 'off', notes: 'on', worldRules: 'off', worldAsk: 'off' });
      expect(s.models.deep).toBe('b-deep');
    }
  });

  it('a book switched off on B survives a later change of another setting on stale A', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    await syncSettings(drive);
    const a = await switchTo(fresh);
    await syncSettings(drive);
    await saveSettings({ perBook: { book1: { assistantOff: true } } }); // B
    await syncSettings(drive);
    const b = await switchTo(a);
    await new Promise((r) => setTimeout(r, 2));
    await saveSettings({ models: { fast: 'a-fast' } }); // A, newer, has not seen B's switch
    await syncSettings(drive);
    expect((await loadSettings()).perBook.book1?.assistantOff).toBe(true);
    expect(normaliseSettings(await remoteJson('settings.json')).perBook.book1?.assistantOff).toBe(true);
    await switchTo(b);
    await syncSettings(drive);
    expect(await loadSettings()).toMatchObject({ perBook: { book1: { assistantOff: true } }, models: { fast: 'a-fast' } });
  });

  it('a device with no remote settings pushes its own', async () => {
    const saved = await saveSettings({ assistant: { fix: 'on' } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('settings.json')).toEqual(settingsFile(saved));
  });

  it('the look travels like the other settings: one device’s change reaches the other, field by field', async () => {
    await saveSettings({ look: { font: 'eb-garamond', size: 22 } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect((await remoteJson<{ look: unknown }>('settings.json'))?.look).toEqual({ font: 'eb-garamond', size: 22 });
    const first = await switchTo(fresh);
    await saveSettings({ look: { measure: 'wide' } });
    await syncSettings(drive);
    expect((await loadSettings()).look).toEqual({ font: 'eb-garamond', size: 22, measure: 'wide' });
    await switchTo(first);
    await syncSettings(drive);
    expect((await loadSettings()).look).toEqual({ font: 'eb-garamond', size: 22, measure: 'wide' });
  });

  it('remote settings from a newer version are neither used nor overwritten', async () => {
    const before = await saveSettings({ assistant: { fix: 'on' } });
    const newer = { ...settingsAt('2030-01-01T00:00:00.000Z'), version: 2 };
    await putRemote('settings.json', newer);
    expect(await syncSettings(drive)).toBe('unsupported');
    expect(await loadSettings()).toEqual(before);
    expect(await remoteJson('settings.json')).toEqual(newer);
  });

  it('fields this version does not know are carried through unchanged, and sync goes on', async () => {
    const stamp = '2026-11-01T10:00:00.000Z';
    const fromNewer = {
      ...normaliseSettings(settingsAt(stamp, 'on')),
      assistant: { fix: 'on', continue: 'on', notes: 'off', tone: 'warm' },
      perBook: { book1: { assistantOff: true, updated: stamp, colour: 'red' } },
      stamps: { ...normaliseSettings(settingsAt(stamp)).stamps, 'assistant.tone': stamp },
      later: { a: [1, 2] },
    };
    await putRemote('settings.json', fromNewer);
    expect(await syncSettings(drive)).toBe('pulled'); // this device knows none of the extra fields
    const put = vi.spyOn(settingsDb.rows, 'put');
    expect(await syncSettings(drive)).toBe('same'); // an equal stamp never pulls twice
    expect(put).not.toHaveBeenCalled();
    await saveSettings({ models: { deep: 'mine' } });
    expect(await syncSettings(drive)).toBe('pushed');
    const after = (await remoteJson('settings.json')) as Record<string, any>;
    expect(after.models.deep).toBe('mine');
    expect(after.later).toEqual({ a: [1, 2] });
    expect(after.assistant.tone).toBe('warm');
    expect(after.stamps['assistant.tone']).toBe(stamp);
    expect(after.perBook.book1).toEqual({ assistantOff: true, updated: stamp, colour: 'red' });
    // The device that wrote them sees this device's change.
    const mine = await switchTo(fresh);
    await syncSettings(drive);
    expect((await loadSettings()).models.deep).toBe('mine');
    void mine;
  });

  it('a device whose clock is an hour fast cannot make a later change on another device lose', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const real = new Date('2026-12-06T10:00:00Z').getTime();
    vi.setSystemTime(real + 60 * 60_000); // A, an hour fast
    await saveSettings({ perBook: { book1: { assistantOff: false } }, assistant: { fix: 'on' } });
    await syncSettings(drive);
    await switchTo(fresh);
    vi.setSystemTime(real + 20 * 60_000); // B, right, twenty minutes later
    await syncSettings(drive);
    await saveSettings({ perBook: { book1: { assistantOff: true } }, assistant: { fix: 'ask' } });
    await syncSettings(drive);
    expect(await loadSettings()).toMatchObject({ perBook: { book1: { assistantOff: true } }, assistant: { fix: 'ask' } });
    const remote = normaliseSettings(await remoteJson('settings.json'));
    expect(remote.perBook.book1?.assistantOff).toBe(true);
    expect(remote.assistant.fix).toBe('ask');
    vi.useRealTimers();
  });

  it('a stamp more than a day ahead is taken as now, so it pins nothing', async () => {
    await saveSettings({ perBook: { book1: { assistantOff: true } } });
    const forged = {
      ...normaliseSettings(settingsAt('2026-11-01T10:00:00.000Z')),
      perBook: { book1: { assistantOff: false, updated: '9999-01-01T00:00:00.000Z' } },
    };
    await putRemote('settings.json', forged);
    await syncSettings(drive);
    const taken = await loadSettings();
    expect(Date.parse(taken.perBook.book1!.updated)).toBeLessThan(Date.now() + 1000);
    await saveSettings({ perBook: { book1: { assistantOff: true } } }); // the writer switches it off again
    await syncSettings(drive);
    expect((await loadSettings()).perBook.book1?.assistantOff).toBe(true);
    expect(await remoteText('settings.json')).not.toContain('9999');
    expect(normaliseSettings(await remoteJson('settings.json')).perBook.book1?.assistantOff).toBe(true);
  });

  it('a remote file in the format before per-field stamps is read, and not rewritten when nothing differs', async () => {
    await putRemote('settings.json', settingsAt('2026-11-01T10:00:00.000Z'));
    const text = await remoteText('settings.json');
    expect(await syncSettings(drive)).toBe('pulled');
    expect(await syncSettings(drive)).toBe('same');
    expect(await remoteText('settings.json')).toBe(text);
  });

  it('a write conflict is retried once after re-reading', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    const real = app.writeAppFile.bind(app);
    let failures = 1;
    vi.spyOn(app, 'writeAppFile').mockImplementation(async (name, text, rev) => {
      if (failures-- > 0) throw new ConflictError('raced');
      return real(name, text, rev);
    });
    expect(await syncSettings(drive)).toBe('pushed');
    failures = 2;
    await new Promise((r) => setTimeout(r, 2));
    await saveSettings({ assistant: { fix: 'ask' } });
    await expect(syncSettings(drive)).rejects.toBeInstanceOf(ConflictError);
  });

  it('the settings screen sentence says what happens', () => {
    expect(SETTINGS_SYNC_TEXT).toBe(
      'Settings follow you to your other devices through Google Drive, OneDrive or your S3 storage. If you change the same setting on two devices, the latest change wins.',
    );
  });

  it('unreadable remote settings are replaced by this device’s', async () => {
    await putRemote('settings.json', '{not json');
    const saved = await saveSettings({ assistant: { fix: 'on' } });
    expect(await syncSettings(drive)).toBe('pushed');
    expect(await remoteJson('settings.json')).toEqual(settingsFile(saved));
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

  it('a pull never starts another sync', async () => {
    await putRemote('settings.json', settingsAt('2026-11-01T10:00:00.000Z'));
    const read = vi.spyOn(app, 'readAppFile');
    const p = passes();
    const stop = followSettings(drive, p.subscribe);
    p.pass();
    await waitFor(async () => expect((await loadSettings()).assistant.fix).toBe('ask'));
    await settle();
    await settle();
    expect(settingsReads(read)).toBe(1);
    stop();
  });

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
