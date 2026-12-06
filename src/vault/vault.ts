// The vault's state on this device: whether an API key is saved, and whether it is unlocked.
//
// Kept in the settings database (table `vault`): the encrypted VaultFile and, while the key is
// remembered on this device, a non-extractable copy of the data key. The API key itself is
// decrypted on each getApiKey() call and never kept in a variable or written anywhere.
//
// In memory the session holds the data key from createVault or an unlock, which is extractable
// so a passkey can be added. After a reload only the remembered non-extractable copy exists, so
// adding a passkey asks for the passphrase first (NeedsPassphraseError).
//
// Several tabs share the database. Storage is the truth, memory only a copy:
// - every change re-reads the stored file first and works from it, and writes only if the
//   stored file is still the one it read (otherwise VaultChangedError, and nothing is written);
// - a tab whose key no longer opens the stored file (another tab rotated it) becomes 'locked';
// - getApiKey reads the stored file and remembered key on every call, so a key forgotten or
//   removed in another tab stops being returned at once;
// - after each change a message on a BroadcastChannel tells the other tabs to re-read. Where
//   BroadcastChannel is missing, Dexie's change event and the page being shown again do it.
import { useEffect } from 'react';
import Dexie from 'dexie';
import { create } from 'zustand';
import {
  addPasskeyWrap,
  changePassphrase as rotate,
  createVault,
  nonExtractableCopy,
  readSecret,
  VaultDamagedError,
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
/** Another tab or window changed the saved key since this one read it; nothing was written. */
export class VaultChangedError extends Error {
  constructor() {
    super('Your API key was changed in another tab or window, so this change was not made. Please try again.');
    this.name = 'VaultChangedError';
  }
}

const FILE = 'file';
const KEY = 'key';
/** A random WebAuthn user handle, kept on this device so new passkeys replace older ones. */
const USER = 'passkey-user';
const CHANNEL = 'inkcomplete-vault';

const useStore = create<VaultView>(() => ({ state: 'none', hasPasskey: false, rewrapNeedsPassphrase: false }));

let file: VaultFile | null = null;
let dataKey: CryptoKey | null = null;
let passkeys: PasskeyAdapter | null = null;
let loading: Promise<void> | null = null;
/**
 * Set when another tab replaced the data key this tab was using (a new passphrase or key): this
 * tab stays locked, ignoring the key remembered by that tab, until the writer unlocks it here.
 */
let staleLock = false;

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

const sameFile = (a: VaultFile | null, b: VaultFile | null) => JSON.stringify(a) === JSON.stringify(b);

async function readStored(): Promise<{ file: VaultFile | null; key: CryptoKey | null }> {
  const [f, k] = await Promise.all([settingsDb.vault.get(FILE), settingsDb.vault.get(KEY)]);
  return {
    file: (f?.value as VaultFile | undefined) ?? null,
    key: k?.value instanceof CryptoKey ? k.value : null,
  };
}

/** 'yes', or why not: 'damaged' only when the key does not open the file (not for a missing WebCrypto). */
async function opens(f: VaultFile, key: CryptoKey): Promise<'yes' | 'damaged' | 'no'> {
  try {
    await readSecret(f, key);
    return 'yes';
  } catch (e) {
    return e instanceof VaultDamagedError ? 'damaged' : 'no';
  }
}

/**
 * Brings memory in step with storage. Without a remembered key the vault is locked. The session
 * key is kept while it opens the stored file (it is extractable). If another tab replaced the data
 * key, this tab is locked (staleLock). Otherwise the remembered copy is used if it opens the file;
 * a remembered copy that does not is dropped.
 */
async function refresh(): Promise<void> {
  const stored = await readStored();
  let key: CryptoKey | null = null;
  if (stored.file && stored.key) {
    if (dataKey && (await opens(stored.file, dataKey)) === 'yes') key = dataKey;
    else if (dataKey && file && file.keyId !== stored.file.keyId) staleLock = true;
    if (!key && !staleLock) {
      const remembered = await opens(stored.file, stored.key);
      if (remembered === 'yes') key = stored.key;
      else if (remembered === 'damaged') await dropKeyFor(stored.file);
    }
  }
  if (!stored.file) staleLock = false;
  file = stored.file;
  dataKey = key;
  publish();
}

/** Deletes a remembered key that does not open `f`, if `f` is still the stored file. */
async function dropKeyFor(f: VaultFile): Promise<void> {
  await settingsDb.transaction('rw', settingsDb.vault, async () => {
    const now = ((await settingsDb.vault.get(FILE))?.value as VaultFile | undefined) ?? null;
    if (sameFile(now, f)) await settingsDb.vault.delete(KEY);
  });
}

function ready(): Promise<void> {
  loading ??= refresh().catch((e: unknown) => {
    console.error('Could not read the saved API key.', (e as Error)?.name);
    loading = null; // try again next time
  });
  return loading;
}

/** Changes run one at a time, after the stored state has been read. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(ready).then(run);
  queue = result.catch(() => undefined);
  return result;
}

/** A change: memory is brought in step with storage first, and again if storage moved meanwhile. */
function change<T>(run: () => Promise<T>): Promise<T> {
  return serial(async () => {
    await refresh();
    try {
      return await run();
    } catch (e) {
      if (e instanceof VaultChangedError) await refresh();
      throw e;
    }
  });
}

// ---- telling other tabs ----

let channel: BroadcastChannel | null = null;
let stopFallback: (() => void) | null = null;

function onOtherTab(): void {
  void serial(refresh).catch(() => undefined);
}

function listen(): void {
  if (channel || stopFallback) return;
  if (typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = onOtherTab;
    (channel as { unref?: () => void }).unref?.();
    return;
  }
  // Dexie carries its change event across tabs only with BroadcastChannel; showing the page again
  // catches up in any browser. Reads (getApiKey) and changes check storage either way.
  const onMutated = (parts: Record<string, unknown>) => {
    if (Object.keys(parts).some((part) => part.includes('inkcomplete-settings/vault'))) onOtherTab();
  };
  const onShown = () => document.visibilityState !== 'hidden' && onOtherTab();
  Dexie.on('storagemutated', onMutated);
  document.addEventListener('visibilitychange', onShown);
  stopFallback = () => {
    Dexie.on('storagemutated').unsubscribe(onMutated);
    document.removeEventListener('visibilitychange', onShown);
  };
}
listen();

function announce(): void {
  channel?.postMessage('changed');
}

/**
 * Writes in one transaction, only if the stored file is still `expected`; otherwise throws
 * VaultChangedError and writes nothing. Other tabs are told afterwards.
 */
async function commit(expected: VaultFile | null, write: () => Promise<unknown>): Promise<void> {
  await settingsDb.transaction('rw', settingsDb.vault, async () => {
    const now = ((await settingsDb.vault.get(FILE))?.value as VaultFile | undefined) ?? null;
    if (!sameFile(now, expected)) throw new VaultChangedError();
    await write();
  });
  announce();
}

/** Writes a new file and remembers its key, if the stored file is still `expected`. */
async function store(expected: VaultFile | null, next: { file: VaultFile; dataKey: CryptoKey }): Promise<void> {
  const remembered = await nonExtractableCopy(next.dataKey);
  await commit(expected, () =>
    settingsDb.vault.bulkPut([
      { id: FILE, value: next.file },
      { id: KEY, value: remembered },
    ]),
  );
  staleLock = false;
  file = next.file;
  dataKey = next.dataKey;
  publish();
  fileChanged();
}

/**
 * Creates or replaces the vault with a new data key; passkey wraps go. A replacement continues the
 * rotation count, so it wins over the old file on other devices. The first key saved switches the
 * assistant on.
 */
export function setApiKey(apiKey: string, passphrase: string): Promise<void> {
  return change(async () => {
    const before = file;
    await store(before, await createVault(apiKey, passphrase, before ? before.rotation + 1 : 0));
    // The key is saved either way; switches that failed to save can still be set by hand.
    if (!before) {
      await saveSettings({ assistant: { fix: 'on', continue: 'on', notes: 'on' } }).catch((e: unknown) =>
        console.error('Could not switch the assistant on.', (e as Error)?.name),
      );
    }
  });
}

/** Unlocks with the passphrase or a passkey and remembers the key on this device. State is unchanged on failure. */
export function unlock(method: { passphrase: string } | { passkey: true }): Promise<void> {
  return change(async () => {
    const f = file;
    if (!f) throw new NoVaultError();
    let key: CryptoKey;
    if ('passphrase' in method) {
      key = await unlockWithPassphrase(f, method.passphrase);
    } else {
      const ids = f.wraps.flatMap((w) => (w.kind === 'passkey' && w.credentialId ? [w.credentialId] : []));
      const answer = await adapter().evaluate(ids);
      key = await unlockWithPrf(f, answer.prfOutput, answer.credentialId);
    }
    const remembered = await nonExtractableCopy(key);
    await commit(f, () => settingsDb.vault.put({ id: KEY, value: remembered }));
    staleLock = false;
    dataKey = key;
    publish();
  });
}

/**
 * Checks the current passphrase, then rotates the data key under the new one (crypto.changePassphrase).
 * Passkey wraps are removed. The vault is unlocked afterwards. Nothing changes on failure.
 */
export function changePassphrase(current: string, next: string): Promise<void> {
  return change(async () => {
    const f = file;
    if (!f) throw new NoVaultError();
    const key = await unlockWithPassphrase(f, current);
    await store(f, await rotate(f, key, next));
  });
}

async function passkeyUser(): Promise<Uint8Array<ArrayBuffer>> {
  const row = await settingsDb.vault.get(USER);
  if (row?.value instanceof Uint8Array) return new Uint8Array(row.value);
  const id = crypto.getRandomValues(new Uint8Array(16));
  await settingsDb.vault.put({ id: USER, value: id });
  return id;
}

/** Creates a passkey and adds its wrap. Needs the session key from setApiKey or an unlock in this session. */
export function addPasskey(): Promise<void> {
  return serial(async () => {
    const had = dataKey;
    await refresh();
    const f = file;
    if (!f) throw new NoVaultError();
    if (had && !dataKey) throw new VaultChangedError(); // another tab rotated it: this tab is locked now
    const key = dataKey;
    if (!key?.extractable) throw new NeedsPassphraseError();
    const exclude = f.wraps.flatMap((w) => (w.kind === 'passkey' && w.credentialId ? [w.credentialId] : []));
    const made = await adapter().create({ exclude, userId: await passkeyUser() });
    const next = await addPasskeyWrap(f, key, made.prfOutput, made.credentialId);
    try {
      await commit(f, () => settingsDb.vault.put({ id: FILE, value: next }));
    } catch (e) {
      if (e instanceof VaultChangedError) await refresh();
      throw e;
    }
    file = next;
    publish();
    fileChanged();
  });
}

/** The API key, or null unless unlocked. Read from storage and decrypted on each call. */
export async function getApiKey(): Promise<string | null> {
  await ready();
  const stored = await readStored();
  if (!sameFile(stored.file, file) || !stored.key !== !dataKey) onOtherTab(); // memory is behind: catch up
  if (!stored.file || !stored.key) return null;
  // Locked here by another tab's new key, or that tab's new key is not this tab's: wait for an unlock.
  if (staleLock || (dataKey && file && file.keyId !== stored.file.keyId)) return null;
  for (const key of [dataKey, stored.key]) {
    if (!key) continue;
    try {
      return await readSecret(stored.file, key);
    } catch {
      // try the next copy
    }
  }
  return null;
}

/** Drops the key remembered on this device and locks, in every tab; the encrypted file stays. */
export function forgetOnThisDevice(): Promise<void> {
  return serial(async () => {
    await settingsDb.vault.delete(KEY);
    announce();
    dataKey = null;
    await refresh();
  });
}

/** Deletes the vault everywhere it is stored. */
export function removeApiKey(): Promise<void> {
  return serial(async () => {
    await settingsDb.vault.bulkDelete([FILE, KEY]);
    announce();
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
  return (await readStored()).file;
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
  return change(async () => {
    if (!sameFile(file, expected)) return { replaced: false, lockedOut: false };
    const wasUnlocked = !!dataKey;
    // A key that opens `next` is the same data key (a passkey added elsewhere): the remembered copy stays.
    const kept = next && dataKey && (await opens(next, dataKey)) === 'yes' ? dataKey : null;
    try {
      await commit(expected, async () => {
        if (next) await settingsDb.vault.put({ id: FILE, value: next });
        else await settingsDb.vault.delete(FILE);
        if (!kept) await settingsDb.vault.delete(KEY);
      });
    } catch (e) {
      if (e instanceof VaultChangedError) return { replaced: false, lockedOut: false };
      throw e;
    }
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

/**
 * Tests only: forgets memory (and storage unless `keepStorage`), as a reload or a fresh device
 * would. `closeChannel` stops listening to other tabs (a tab being closed).
 */
export async function resetVaultForTests(
  opts: { keepStorage?: boolean; passkeys?: PasskeyAdapter; closeChannel?: boolean } = {},
): Promise<void> {
  await queue;
  if (!opts.keepStorage) await settingsDb.vault.clear();
  file = null;
  dataKey = null;
  staleLock = false;
  loading = null;
  passkeys = opts.passkeys ?? null;
  if (opts.closeChannel) {
    channel?.close();
    channel = null;
    stopFallback?.();
    stopFallback = null;
  }
  publish();
}
