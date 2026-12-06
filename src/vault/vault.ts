// The vault's state on this device: whether an API key is saved, and whether it is unlocked.
//
// Kept in the settings database (table `vault`): the encrypted VaultFile and, while the key is
// remembered on this device, a non-extractable copy of the data key. The API key itself is
// decrypted on each getApiKey() call and never kept in a variable or written anywhere.
//
// In memory the session holds the data key from createVault or an unlock, which is extractable
// so a passkey can be added. After a reload only the remembered non-extractable copy exists, so
// adding a passkey asks for the passphrase first (NeedsPassphraseError).
import { useEffect } from 'react';
import { create } from 'zustand';
import {
  addPasskeyWrap,
  changePassphrase as rotate,
  createVault,
  nonExtractableCopy,
  readSecret,
  unlockWithPassphrase,
  unlockWithPrf,
  type VaultFile,
} from './crypto';
import { browserPasskeys, type PasskeyAdapter } from './passkey';
import { saveSettings, settingsDb } from '../settings/settings';

export type VaultState = 'none' | 'locked' | 'unlocked';

export interface VaultView {
  state: VaultState;
  /** The saved file has at least one passkey wrap. */
  hasPasskey: boolean;
  /** Unlocked from the copy remembered on this device: adding a passkey needs the passphrase first. */
  rewrapNeedsPassphrase: boolean;
}

export class NeedsPassphraseError extends Error {
  constructor() {
    super('Enter your passphrase first.');
    this.name = 'NeedsPassphraseError';
  }
}
export class NoVaultError extends Error {
  constructor() {
    super('No API key is saved.');
    this.name = 'NoVaultError';
  }
}

const FILE = 'file';
const KEY = 'key';

const useStore = create<VaultView>(() => ({ state: 'none', hasPasskey: false, rewrapNeedsPassphrase: false }));

let file: VaultFile | null = null;
let dataKey: CryptoKey | null = null;
let passkeys: PasskeyAdapter | null = null;
let loading: Promise<void> | null = null;

const adapter = () => (passkeys ??= browserPasskeys());

/** Told when this device changes the saved file (settings sync pushes it). */
const fileListeners = new Set<() => void>();
const fileChanged = () => fileListeners.forEach((listener) => listener());

/** Tells subscribers, only when something they can see has changed. */
function publish(): void {
  const next: VaultView = {
    state: !file ? 'none' : dataKey ? 'unlocked' : 'locked',
    hasPasskey: !!file?.wraps.some((w) => w.kind === 'passkey'),
    rewrapNeedsPassphrase: !!dataKey && !dataKey.extractable,
  };
  const now = useStore.getState();
  const same = (Object.keys(next) as (keyof VaultView)[]).every((k) => now[k] === next[k]);
  if (!same) useStore.setState(next);
}

async function load(): Promise<void> {
  try {
    const [f, k] = await Promise.all([settingsDb.vault.get(FILE), settingsDb.vault.get(KEY)]);
    file = (f?.value as VaultFile | undefined) ?? null;
    dataKey = null;
    if (file && k?.value instanceof CryptoKey) {
      try {
        await readSecret(file, k.value);
        dataKey = k.value;
      } catch {
        // The file was replaced (or damaged) since the key was remembered.
        await settingsDb.vault.delete(KEY);
      }
    }
  } catch (e) {
    console.error('Could not read the saved API key.', (e as Error)?.name);
  }
  publish();
}

const ready = () => (loading ??= load());

/** Changes run one at a time, after the stored state has been read. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(ready).then(run);
  queue = result.catch(() => undefined);
  return result;
}

/** Keeps `key` for this session and remembers a non-extractable copy on this device. */
async function remember(key: CryptoKey): Promise<void> {
  await settingsDb.vault.put({ id: KEY, value: await nonExtractableCopy(key) });
  dataKey = key;
}

/** Writes a new file and remembers its key, in one transaction. */
async function store(next: { file: VaultFile; dataKey: CryptoKey }): Promise<void> {
  const remembered = await nonExtractableCopy(next.dataKey);
  await settingsDb.transaction('rw', settingsDb.vault, async () => {
    await settingsDb.vault.put({ id: FILE, value: next.file });
    await settingsDb.vault.put({ id: KEY, value: remembered });
  });
  file = next.file;
  dataKey = next.dataKey;
  publish();
  fileChanged();
}

/** Creates or replaces the vault with a new data key; passkey wraps go. The first key saved switches the assistant on. */
export function setApiKey(apiKey: string, passphrase: string): Promise<void> {
  return serial(async () => {
    const wasNone = !file;
    await store(await createVault(apiKey, passphrase));
    // The key is saved either way; switches that failed to save can still be set by hand.
    if (wasNone) {
      await saveSettings({ assistant: { fix: 'on', continue: 'on', notes: 'on' } }).catch((e: unknown) =>
        console.error('Could not switch the assistant on.', (e as Error)?.name),
      );
    }
  });
}

/** Unlocks with the passphrase or a passkey and remembers the key on this device. State is unchanged on failure. */
export function unlock(method: { passphrase: string } | { passkey: true }): Promise<void> {
  return serial(async () => {
    if (!file) throw new NoVaultError();
    const f = file;
    let key: CryptoKey;
    if ('passphrase' in method) {
      key = await unlockWithPassphrase(f, method.passphrase);
    } else {
      const ids = f.wraps.flatMap((w) => (w.kind === 'passkey' && w.credentialId ? [w.credentialId] : []));
      const answer = await adapter().evaluate(ids);
      key = await unlockWithPrf(f, answer.prfOutput, answer.credentialId);
    }
    await remember(key);
    publish();
  });
}

/**
 * Checks the current passphrase, then rotates the data key under the new one (crypto.changePassphrase).
 * Passkey wraps are removed. The vault is unlocked afterwards. Nothing changes on failure.
 */
export function changePassphrase(current: string, next: string): Promise<void> {
  return serial(async () => {
    if (!file) throw new NoVaultError();
    const key = await unlockWithPassphrase(file, current);
    await store(await rotate(file, key, next));
  });
}

/** Creates a passkey and adds its wrap. Needs the session key from setApiKey or an unlock in this session. */
export function addPasskey(): Promise<void> {
  return serial(async () => {
    if (!file) throw new NoVaultError();
    if (!dataKey?.extractable) throw new NeedsPassphraseError();
    const made = await adapter().create();
    const next = await addPasskeyWrap(file, dataKey, made.prfOutput, made.credentialId);
    await settingsDb.vault.put({ id: FILE, value: next });
    file = next;
    publish();
    fileChanged();
  });
}

/** The API key, or null unless unlocked. Decrypted on each call. */
export async function getApiKey(): Promise<string | null> {
  await ready();
  if (!file || !dataKey) return null;
  try {
    return await readSecret(file, dataKey);
  } catch {
    return null;
  }
}

/** Drops the key remembered on this device and locks; the encrypted file stays. */
export function forgetOnThisDevice(): Promise<void> {
  return serial(async () => {
    await settingsDb.vault.delete(KEY);
    dataKey = null;
    publish();
  });
}

/** Deletes the vault everywhere it is stored. */
export function removeApiKey(): Promise<void> {
  return serial(async () => {
    await settingsDb.vault.bulkDelete([FILE, KEY]);
    file = null;
    dataKey = null;
    publish();
    fileChanged();
  });
}

// ---- For settings sync (src/settings/settingsSync.ts) ----

/** The saved file as it is now, or null. Pass it back to replaceVaultFile as `expected`. */
export async function savedVaultFile(): Promise<VaultFile | null> {
  await ready();
  return file;
}

/**
 * Puts `next` (null: no vault) in place of the saved file, only if that is still `expected`;
 * otherwise changes nothing and answers `replaced: false`. The remembered key is kept only if it
 * opens `next`; otherwise the vault is locked. `lockedOut`: this device was unlocked and is not now.
 * `next` must already be checked (crypto.validateVaultFile).
 */
export function replaceVaultFile(
  expected: VaultFile | null,
  next: VaultFile | null,
): Promise<{ replaced: boolean; lockedOut: boolean }> {
  return serial(async () => {
    if (file !== expected) return { replaced: false, lockedOut: false };
    const wasUnlocked = !!dataKey;
    let kept: CryptoKey | null = null;
    if (next && dataKey) {
      try {
        await readSecret(next, dataKey);
        kept = dataKey;
      } catch {
        // Another data key: this device must unlock again.
      }
    }
    await settingsDb.transaction('rw', settingsDb.vault, async () => {
      if (next) await settingsDb.vault.put({ id: FILE, value: next });
      else await settingsDb.vault.delete(FILE);
      if (!kept) await settingsDb.vault.delete(KEY);
    });
    file = next;
    dataKey = kept;
    publish();
    return { replaced: true, lockedOut: wasUnlocked && !kept };
  });
}

/**
 * Calls `listener` after a change made on this device (a key saved, a passkey added, a new passphrase,
 * the key removed); not after replaceVaultFile. Returns the unsubscribe function.
 */
export function subscribeVaultFile(listener: () => void): () => void {
  fileListeners.add(listener);
  return () => fileListeners.delete(listener);
}

/** WebAuthn with the PRF extension is available in this browser. */
export function passkeySupported(): Promise<boolean> {
  return adapter().supported();
}

/** The current state, once the stored vault has been read. For code outside React. */
export async function getVault(): Promise<VaultView> {
  await ready();
  return useStore.getState();
}

/** Calls `listener` on every change of state; returns the unsubscribe function. */
export function subscribeVault(listener: (view: VaultView) => void): () => void {
  return useStore.subscribe(listener);
}

/** The vault's state; re-renders when it changes. */
export function useVault(): VaultView {
  useEffect(() => void ready(), []);
  const state = useStore((s) => s.state);
  const hasPasskey = useStore((s) => s.hasPasskey);
  const rewrapNeedsPassphrase = useStore((s) => s.rewrapNeedsPassphrase);
  return { state, hasPasskey, rewrapNeedsPassphrase };
}

/** Tests only: forgets memory (and storage unless `keepStorage`), as a reload or a fresh device would. */
export async function resetVaultForTests(
  opts: { keepStorage?: boolean; passkeys?: PasskeyAdapter } = {},
): Promise<void> {
  await queue;
  if (!opts.keepStorage) await settingsDb.vault.clear();
  file = null;
  dataKey = null;
  loading = null;
  passkeys = opts.passkeys ?? null;
  publish();
}
