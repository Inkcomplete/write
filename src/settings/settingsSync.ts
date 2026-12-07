// The writer's settings and their encrypted API key follow them to their other devices, through
// the app files of their own Google Drive or OneDrive (StorageProvider.appData): settings.json and
// vault.json. Only ciphertext ever leaves the device.
//
// Settings merge field by field (settings.mergeSettings): each setting and each book's switch
// keeps its own stamp and the newer wins; a tie on a book's switch goes to off; a stamp more than a
// day ahead is not believed. Settings from a newer app version are never rewritten here; fields
// this version does not know are carried through unchanged.
// The vault: src/settings/vaultSync.ts.
// Book sync never waits for any of this, and its failures never touch the book's sync status.
import { create } from 'zustand';
import {
  applyRemoteSettings,
  loadSettings,
  mergeSettings,
  normaliseSettings,
  settingsFile,
  subscribeSettingsSaves,
  UnsupportedSettingsError,
  type Settings,
} from './settings';
import { canonical, syncVaultFile, NOTICE_REMOVED } from './vaultSync';
import { subscribeVaultFile } from '../vault/vault';
import { onPassDone } from '../sync/syncScheduler';
import type { ProviderId } from '../store/projectStore';
import {
  AppDataUnavailableError,
  ConflictError,
  type AppDataStore,
  type StorageProvider,
} from '../storage/types';

export { NOTICE_REMOVED };

/** Between book opens and local changes, settings sync at most this often. */
export const SETTINGS_SYNC_INTERVAL_MS = 5 * 60_000;

export type SettingsSyncResult = 'pulled' | 'pushed' | 'same' | 'unsupported';

const SETTINGS = 'settings.json';

/** On the settings screen, exactly. */
export const SETTINGS_SYNC_TEXT =
  'Settings follow you to your other devices through Google Drive, OneDrive or your S3 storage. If you change the same setting on two devices, the latest change wins.';
export const DAMAGED_TEXT =
  'The Claude key stored for your other devices could not be read, so this device keeps its own.';
/** With a key on this device, and without one. */
export const NEWER_TEXT = {
  withKey:
    'The Claude key stored for your other devices was saved by a newer version of Inkcomplete, so this device keeps its own. Update the app to use it.',
  noKey: 'The Claude key stored for your other devices was saved by a newer version of Inkcomplete. Update the app to use it here.',
} as const;
export const FOLDER_SETTINGS_TEXT = 'Settings stay on this device with folder storage.';
export const REFUSED_TEXT: Record<Exclude<ProviderId, 'local'>, string> = {
  gdrive: 'Google Drive did not let Inkcomplete keep settings there, so they stay on this device.',
  onedrive: 'OneDrive did not let Inkcomplete keep settings there, so they stay on this device.',
  s3: 'Your S3 storage did not let Inkcomplete keep settings there, so they stay on this device.',
};

interface SettingsSyncState {
  /** Something the writer should know about their key; shown until dismissed. */
  notice: string | null;
  /** The storage whose app files were refused on its last attempt (not settings from a newer version), if any. */
  refused: ProviderId | null;
  /** The vault in storage could not be used on the last sync, so this device keeps its own (DAMAGED_TEXT). */
  damaged: boolean;
  /** That vault's rotation, if it could be read: keeping this device's key goes above it. */
  damagedRotation: number | null;
  /** The vault in storage was written by a newer version of the app (NEWER_TEXT); never overwritten. */
  newer: boolean;
}

export const useSettingsSync = create<SettingsSyncState>()(() => ({
  notice: null,
  refused: null,
  damaged: false,
  damagedRotation: null,
  newer: false,
}));

export function dismissSettingsNotice(): void {
  useSettingsSync.setState({ notice: null });
}

// ---- one sync ----

let queue: Promise<unknown> = Promise.resolve();

/**
 * Brings settings and the vault in step with the provider's app files. 'unsupported': the
 * provider has none (folder storage), refused them, or holds settings from a newer version.
 * Offline, sign-in and other failures are thrown; nothing is half-applied. A write that races
 * another device (ConflictError) is tried once more after reading again.
 */
export function syncSettings(provider: StorageProvider): Promise<SettingsSyncResult> {
  const store = provider.appData;
  if (!store) return Promise.resolve('unsupported');
  const run = async (): Promise<SettingsSyncResult> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await syncOnce(store);
        if (useSettingsSync.getState().refused === provider.id) useSettingsSync.setState({ refused: null });
        return result;
      } catch (e) {
        if (e instanceof AppDataUnavailableError) {
          useSettingsSync.setState({ refused: provider.id });
          return 'unsupported';
        }
        if (e instanceof ConflictError && attempt === 0) continue;
        throw e;
      }
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

async function syncOnce(store: AppDataStore): Promise<SettingsSyncResult> {
  const settings = await syncSettingsFile(store);
  const vault = await syncVaultFile(store);
  useSettingsSync.setState({
    damaged: vault.damaged,
    damagedRotation: vault.damagedRotation,
    newer: vault.newer,
    ...(vault.notice ? { notice: vault.notice } : {}),
  });
  if (settings === 'unsupported') return 'unsupported';
  if (settings === 'pulled' || vault.result === 'pulled') return 'pulled';
  if (settings === 'pushed' || vault.result === 'pushed') return 'pushed';
  return 'same';
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
async function syncSettingsFile(store: AppDataStore): Promise<SettingsSyncResult> {
  const remote = await store.readAppFile(SETTINGS);
  const push = async (value: Settings) => {
    await store.writeAppFile(SETTINGS, JSON.stringify(settingsFile(value)), remote?.revision ?? null);
    return 'pushed' as const;
  };
  let raw: unknown = null;
  try {
    raw = remote ? JSON.parse(remote.text) : null;
  } catch {
    // unreadable: settings hold nothing that cannot be set again
  }
  if (!isObject(raw)) return push(await loadSettings());
  if (raw.version !== 1) return 'unsupported'; // a newer app's: neither used nor overwritten
  // Compared in normalised form on both sides, so a field filled in or dropped by normalising
  // never looks like a change and never causes another pull.
  const theirs = normaliseSettings(raw);
  let mine = await loadSettings();
  let pulled = false;
  const file = (x: Settings) => canonical(settingsFile(x));
  if (file(mergeSettings(mine, theirs)) !== file(mine)) {
    try {
      mine = await applyRemoteSettings(raw); // merged again inside the settings queue
    } catch (e) {
      if (e instanceof UnsupportedSettingsError) return 'unsupported';
      throw e;
    }
    pulled = true;
  }
  if (file(mine) !== file(theirs)) {
    await push(mine);
  } else if (!pulled) {
    return 'same';
  } else {
    return 'pulled';
  }
  return pulled ? 'pulled' : 'pushed';
}

// ---- following the open book ----

/**
 * While the returned function is not called, keeps settings and the vault in step with
 * `provider` (the open book's Google Drive or OneDrive): when the storage is first reached (the
 * book opened, or signed in or back online), after each change to the settings or the vault made
 * on this device while it is reachable (never after a change a sync made itself), and otherwise after a pass of book sync at most once every
 * SETTINGS_SYNC_INTERVAL_MS. It never asks for a sign-in, never delays book sync and never
 * changes the book's sync status; failures are only logged. `passes` is for tests.
 */
export function followSettings(
  provider: StorageProvider,
  passes: typeof onPassDone = onPassDone,
  /** Checked before each sync: false skips it (the next change or pass tries again). */
  ready: () => boolean = () => true,
): () => void {
  let reachable = false;
  let running = false;
  let again = false;
  let stopped = false;
  let lastRun = Number.NEGATIVE_INFINITY;

  const run = () => {
    if (stopped || !reachable || !ready()) return;
    lastRun = Date.now();
    if (running) {
      again = true;
      return;
    }
    running = true;
    void (async () => {
      do {
        again = false;
        try {
          await syncSettings(provider);
        } catch (e) {
          console.warn('Settings did not sync this time.', (e as Error)?.name);
        }
      } while (again && !stopped);
      running = false;
    })();
  };

  const stopPasses = passes((from, ok) => {
    if (from !== provider) return;
    const found = ok && !reachable;
    reachable = ok;
    if (found || Date.now() - lastRun >= SETTINGS_SYNC_INTERVAL_MS) run();
  });
  const stopSettings = subscribeSettingsSaves(run);
  const stopVault = subscribeVaultFile(run);
  return () => {
    stopped = true;
    stopPasses();
    stopSettings();
    stopVault();
  };
}

/**
 * As followSettings, for the Settings screen, where no book is open and so no book sync runs:
 * settings and the vault sync when the screen opens and after each change made there (a key saved
 * or removed, a switch), but only while the storage already holds a sign-in token. Never asks for
 * a sign-in (Google's would open a window): without a token nothing is tried, and the change is
 * sent when a book next syncs. Failures are only logged.
 */
export function followSettingsHere(provider: StorageProvider): () => void {
  return followSettings(
    provider,
    (listener) => {
      listener(provider, true);
      return () => undefined;
    },
    () => provider.hasToken?.() ?? true,
  );
}
