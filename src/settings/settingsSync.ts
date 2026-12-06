// The writer's settings and their encrypted API key follow them to their other devices, through
// the app files of their own Google Drive or OneDrive (StorageProvider.appData): settings.json,
// vault.json and, after a clash, vault.previous.json. Only ciphertext ever leaves the device.
//
// Settings: the newer `updated` wins; settings from a newer app version are neither used nor
// overwritten.
//
// The vault is merged, never blindly overwritten. Each device remembers, per storage, the vault
// it last agreed with that storage (the base, a row in the settings database):
// - a side that has not changed since the base takes the other side's file (a removal travels as
//   a small "removed" marker, never as a missing file: a vault.json deleted by hand is pushed again);
// - when both sides changed, the newer file wins and the older is kept as vault.previous.json; a
//   key saved anywhere wins over a removal that had not seen it;
// - a device whose remembered key no longer opens the vault it takes is locked and told (a notice
//   on the settings screen); a key that still opens it (a passkey added elsewhere) stays unlocked;
// - a remote vault that is damaged, from a newer version or below the iteration floor is never
//   applied and never overwritten.
// Book sync never waits for any of this, and its failures never touch the book's sync status.
import { create } from 'zustand';
import {
  applyRemoteSettings,
  loadSettings,
  settingsDb,
  subscribeSettings,
  UnsupportedSettingsError,
} from './settings';
import { replaceVaultFile, savedVaultFile, subscribeVaultFile } from '../vault/vault';
import { validateVaultFile, type VaultFile } from '../vault/crypto';
import { onPassDone } from '../sync/syncScheduler';
import type { ProviderId } from '../store/projectStore';
import {
  AppDataUnavailableError,
  ConflictError,
  type AppDataStore,
  type StorageProvider,
} from '../storage/types';

export type SettingsSyncResult = 'pulled' | 'pushed' | 'same' | 'unsupported';

const SETTINGS = 'settings.json';
const VAULT = 'vault.json';
const PREVIOUS = 'vault.previous.json';

export const NOTICE_CHANGED =
  'Your API key was changed on another device. Unlock it here with the passphrase or passkey used there.';
export const NOTICE_CONFLICT =
  'Your API key was changed on this device and on another at the same time. The newer change is kept: unlock it with the passphrase or passkey used for it. The other is kept in your storage as vault.previous.json.';
export const NOTICE_REMOVED = 'Your API key was removed on another device.';
export const FOLDER_SETTINGS_TEXT = 'Settings stay on this device with folder storage.';
export const REFUSED_TEXT: Record<'gdrive' | 'onedrive', string> = {
  gdrive: 'Google Drive did not let Inkcomplete keep settings there, so they stay on this device.',
  onedrive: 'OneDrive did not let Inkcomplete keep settings there, so they stay on this device.',
};

interface SettingsSyncState {
  /** Something the writer should know about their key; shown until dismissed. */
  notice: string | null;
  /** The storage whose app files were refused on its last attempt (not settings from a newer version), if any. */
  refused: ProviderId | null;
}

export const useSettingsSync = create<SettingsSyncState>()(() => ({ notice: null, refused: null }));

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
        const result = await syncOnce(provider.id, store);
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

async function syncOnce(providerId: ProviderId, store: AppDataStore): Promise<SettingsSyncResult> {
  const settings = await syncSettingsFile(store);
  const vault = await syncVaultFile(providerId, store);
  if (settings === 'unsupported') return 'unsupported';
  if (settings === 'pulled' || vault === 'pulled') return 'pulled';
  if (settings === 'pushed' || vault === 'pushed') return 'pushed';
  return 'same';
}

async function syncSettingsFile(store: AppDataStore): Promise<SettingsSyncResult> {
  const local = await loadSettings();
  const remote = await store.readAppFile(SETTINGS);
  const push = async () => {
    await store.writeAppFile(SETTINGS, JSON.stringify(local), remote?.revision ?? null);
    return 'pushed' as const;
  };
  if (!remote) return push();
  let raw: unknown;
  try {
    raw = JSON.parse(remote.text);
  } catch {
    return push(); // unreadable: settings hold nothing that cannot be set again
  }
  const remoteTime = Date.parse(String((raw as { updated?: unknown } | null)?.updated));
  const localTime = Date.parse(local.updated);
  // Two different saves in one millisecond: the text decides, so every device picks the same.
  const tieGoesRemote = remoteTime === localTime && canonical(raw) > canonical(local);
  if (remoteTime > localTime || tieGoesRemote) {
    try {
      await applyRemoteSettings(raw);
    } catch (e) {
      if (e instanceof UnsupportedSettingsError) return 'unsupported';
      throw e;
    }
    return 'pulled';
  }
  if ((raw as { version?: unknown } | null)?.version !== 1) {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return 'unsupported'; // a newer app's
    return push();
  }
  return remoteTime === localTime && canonical(raw) === canonical(local) ? 'same' : push();
}

// ---- vault.json ----

/** What vault.json holds. */
type RemoteVault =
  | { kind: 'missing' }
  | { kind: 'removed' }
  | { kind: 'file'; file: VaultFile }
  | { kind: 'refused' };

function readRemoteVault(text: string | null): RemoteVault {
  if (text === null) return { kind: 'missing' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'refused' };
  }
  const r = raw as Record<string, unknown> | null;
  if (r && r.version === 1 && typeof r.removed === 'string' && !('secret' in r)) return { kind: 'removed' };
  try {
    return { kind: 'file', file: validateVaultFile(raw) };
  } catch {
    return { kind: 'refused' };
  }
}

/** JSON with sorted keys, so the same file always gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const NONE = 'none';
const keyOf = (file: VaultFile | null) => (file ? canonical(file) : NONE);

const baseRow = (providerId: ProviderId) => `vault-sync-base:${providerId}`;

async function readBase(providerId: ProviderId): Promise<string | null> {
  const row = await settingsDb.rows.get(baseRow(providerId));
  return typeof row?.value === 'string' ? row.value : null;
}

async function writeBase(providerId: ProviderId, key: string): Promise<void> {
  await settingsDb.rows.put({ id: baseRow(providerId), value: key });
}

/** The newer of two different files by `updated`; equal times go by their text, so every device picks the same. */
function newer(a: VaultFile, b: VaultFile): VaultFile {
  const ta = Date.parse(a.updated);
  const tb = Date.parse(b.updated);
  if (ta !== tb) return ta > tb ? a : b;
  return canonical(a) > canonical(b) ? a : b;
}

async function keepPrevious(store: AppDataStore, file: VaultFile): Promise<void> {
  const current = await store.readAppFile(PREVIOUS);
  await store.writeAppFile(PREVIOUS, JSON.stringify(file), current?.revision ?? null);
}

async function syncVaultFile(providerId: ProviderId, store: AppDataStore): Promise<'pulled' | 'pushed' | 'same'> {
  const local = await savedVaultFile();
  const stored = await store.readAppFile(VAULT);
  const remote = readRemoteVault(stored?.text ?? null);
  if (remote.kind === 'refused') {
    console.warn('The API key saved in your storage could not be used; the one on this device is kept.');
    return 'same';
  }
  if (remote.kind === 'missing' && !local) return 'same';

  const remoteFile = remote.kind === 'file' ? remote.file : null;
  const localKey = keyOf(local);
  const remoteKey = keyOf(remoteFile);
  if (remote.kind !== 'missing' && localKey === remoteKey) {
    await writeBase(providerId, localKey);
    return 'same';
  }

  let pull: boolean;
  let clash = false;
  const base = await readBase(providerId);
  if (remote.kind === 'missing') pull = false;
  else if (base === localKey) pull = true;
  else if (base === remoteKey) pull = false;
  else if (!local || !remoteFile) pull = !local; // a key wins over a removal it had not seen
  else {
    clash = true;
    pull = newer(local, remoteFile) === remoteFile;
    await keepPrevious(store, pull ? local : remoteFile);
  }

  if (pull) {
    const { replaced, lockedOut } = await replaceVaultFile(local, remoteFile);
    if (!replaced) throw new ConflictError('The API key changed on this device while syncing.');
    await writeBase(providerId, remoteKey);
    if (clash) useSettingsSync.setState({ notice: NOTICE_CONFLICT });
    else if (lockedOut) useSettingsSync.setState({ notice: remoteFile ? NOTICE_CHANGED : NOTICE_REMOVED });
    return 'pulled';
  }
  const text = local ? JSON.stringify(local) : JSON.stringify({ version: 1, removed: new Date().toISOString() });
  await store.writeAppFile(VAULT, text, stored?.revision ?? null);
  await writeBase(providerId, localKey);
  return 'pushed';
}

// ---- following the open book ----

/**
 * While the returned function is not called, keeps settings and the vault in step with
 * `provider` (the open book's Google Drive or OneDrive): after each pass of book sync that
 * reached the storage (so after connecting, signing in and pulling), and after each change to
 * the settings or the vault made while the storage was reachable. It never asks for a sign-in,
 * never delays book sync and never changes the book's sync status; failures are only logged.
 */
export function followSettings(provider: StorageProvider): () => void {
  let reachable = false;
  let running = false;
  let again = false;
  let stopped = false;

  const run = () => {
    if (stopped || !reachable) return;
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

  const stopPasses = onPassDone((from, ok) => {
    if (from !== provider) return;
    reachable = ok;
    run();
  });
  const stopSettings = subscribeSettings(run);
  const stopVault = subscribeVaultFile(run);
  return () => {
    stopped = true;
    stopPasses();
    stopSettings();
    stopVault();
  };
}
