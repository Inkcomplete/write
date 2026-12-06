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
//
// Settings sync (src/settings/vaultSync.ts) never puts a vault from another device in place of
// this device's until a credential entered here opens it: until then it waits as "pending". A
// removal is remembered by its rotation, so a key saved afterwards continues the count.
import { useEffect } from 'react';
import Dexie from 'dexie';
import { create } from 'zustand';
import {
  addPasskeyWrap,
  changePassphrase as rotate,
  createVault,
  nonExtractableCopy,
  readSecret,
  renewVault,
  isRotation,
  validateVaultFile,
  STORAGE_MAX_ROTATION,
  VaultDamagedError,
  unlockWithPassphrase,
  unlockWithPrf,
  type VaultFile,
} from './crypto';
import { browserPasskeys, type PasskeyAdapter } from './passkey';
import { saveSettings, settingsDb } from '../settings/settings';

export type VaultState = 'none' | 'locked' | 'unlocked';

/**
 * A key from another device that this device has not opened yet: 'changed' when this device has
 * a key of its own (which it keeps using meanwhile), 'waiting' when it has none, 'different' when
 * the writer saved a key here while that one was waiting.
 */
export type PendingState = 'none' | 'changed' | 'waiting' | 'different';

export interface VaultView {
  state: VaultState;
  /** The saved file has at least one passkey wrap. */
  hasPasskey: boolean;
  /** Unlocked from the copy remembered on this device: adding a passkey needs the passphrase first. */
  rewrapNeedsPassphrase: boolean;
  pending: PendingState;
  /** The pending file has a passkey wrap. */
  pendingHasPasskey: boolean;
  /** The saved file's data key (null: none). Changes whenever a different API key is saved, adopted or removed. */
  keyId: string | null;
}

/** What Settings and the assistant panel say about a pending key, exactly. */
export const PENDING_TEXT: Record<Exclude<PendingState, 'none'>, string> = {
  changed: 'Your Claude key was changed on another device. Enter the new passphrase to use it here.',
  waiting: 'A Claude key from another device is waiting. Enter its passphrase to use it here.',
  different:
    "A different Claude key is stored for your other devices. Enter its passphrase to use it here, or keep this device's key.",
};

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
/** A vault file from another device, not yet opened here. */
const PENDING = 'pending';
/** The rotation of the last removal, while no key is saved (a whole number). */
const REMOVED = 'removed';
/**
 * The keyId of a file the writer chose for storage (a key entered afresh, or kept over another):
 * uploaded over a vault in storage that cannot be read, or one at the storage cap.
 */
const UPLOAD_OVER = 'upload-over';
/** The keyId of the pending file when the writer saved a key here while it was waiting. */
const PENDING_BESIDE = 'pending-beside';
const CHANNEL = 'inkcomplete-vault';

const useStore = create<VaultView>(() => ({
  state: 'none',
  hasPasskey: false,
  rewrapNeedsPassphrase: false,
  pending: 'none',
  pendingHasPasskey: false,
  keyId: null,
}));

let file: VaultFile | null = null;
let pending: VaultFile | null = null;
let pendingBeside: string | null = null;
let removed: number | null = null;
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
    pending: !pending ? 'none' : !file ? 'waiting' : pendingBeside === pending.keyId ? 'different' : 'changed',
    pendingHasPasskey: !!pending?.wraps.some((w) => w.kind === 'passkey'),
    keyId: file?.keyId ?? null,
  };
  const now = useStore.getState();
  const same = (Object.keys(next) as (keyof VaultView)[]).every((k) => now[k] === next[k]);
  if (!same) useStore.setState(next);
}

const sameFile = (a: VaultFile | null, b: VaultFile | null) => JSON.stringify(a) === JSON.stringify(b);

/** A stored file, or null for none or one that is damaged (a key entered afresh replaces it). */
function asFile(value: unknown): VaultFile | null {
  if (value === undefined || value === null) return null;
  try {
    return validateVaultFile(value);
  } catch {
    return null;
  }
}

/** A rotation this device can build on: a whole number no higher than storage accepts. */
const usable = (v: unknown): v is number => isRotation(v) && v <= STORAGE_MAX_ROTATION;

/**
 * One above the highest usable rotation given, but never above the storage cap, so a key made
 * here is always accepted by the other devices and making one never fails. At the cap it stays
 * at the cap (UPLOAD_OVER then decides in storage).
 */
function rotationAbove(...values: unknown[]): number {
  const highest = Math.max(-1, ...values.filter(usable));
  return Math.min(highest + 1, STORAGE_MAX_ROTATION);
}

async function storedFile(): Promise<VaultFile | null> {
  return asFile((await settingsDb.vault.get(FILE))?.value);
}

interface Stored {
  file: VaultFile | null;
  key: CryptoKey | null;
  pending: VaultFile | null;
  pendingBeside: string | null;
  removed: number | null;
  uploadOver: string | null;
}

async function readStored(): Promise<Stored> {
  const [f, k, p, r, u, b] = await settingsDb.vault.bulkGet([FILE, KEY, PENDING, REMOVED, UPLOAD_OVER, PENDING_BESIDE]);
  return {
    file: asFile(f?.value),
    key: k?.value instanceof CryptoKey ? k.value : null,
    pending: asFile(p?.value),
    pendingBeside: typeof b?.value === 'string' ? b.value : null,
    // A removal above the storage cap (recorded by an earlier version) is not built on.
    removed: usable(r?.value) ? r.value : null,
    uploadOver: typeof u?.value === 'string' ? u.value : null,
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
  pending = stored.pending;
  pendingBeside = stored.pendingBeside;
  removed = stored.removed;
  dataKey = key;
  publish();
}

/** Deletes a remembered key that does not open `f`, if `f` is still the stored file. */
async function dropKeyFor(f: VaultFile): Promise<void> {
  await settingsDb.transaction('rw', settingsDb.vault, async () => {
    const now = await storedFile();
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
 * Writes in one transaction, only if the stored file is still `expected` (and, when given, the
 * pending file still `expectedPending`); otherwise throws VaultChangedError and writes nothing.
 * Other tabs are told afterwards.
 */
async function commit(
  expected: VaultFile | null,
  write: () => Promise<unknown>,
  expectedPending?: VaultFile | null,
): Promise<void> {
  await settingsDb.transaction('rw', settingsDb.vault, async () => {
    const now = await storedFile();
    if (!sameFile(now, expected)) throw new VaultChangedError();
    if (expectedPending !== undefined) {
      const p = asFile((await settingsDb.vault.get(PENDING))?.value);
      if (!sameFile(p, expectedPending)) throw new VaultChangedError();
    }
    await write();
  });
  announce();
}

/**
 * Writes a new file and remembers its key, if the stored file is still `expected`. A recorded
 * removal goes (the new file's rotation is above it); `extra` writes more in the same transaction.
 */
async function store(
  expected: VaultFile | null,
  next: { file: VaultFile; dataKey: CryptoKey },
  extra?: () => Promise<unknown>,
  expectedPending?: VaultFile | null,
): Promise<void> {
  const remembered = await nonExtractableCopy(next.dataKey);
  await commit(
    expected,
    async () => {
      await settingsDb.vault.bulkPut([
        { id: FILE, value: next.file },
        { id: KEY, value: remembered },
      ]);
      await settingsDb.vault.delete(REMOVED);
      await extra?.();
    },
    expectedPending,
  );
  staleLock = false;
  file = next.file;
  dataKey = next.dataKey;
  removed = null;
  publish();
  fileChanged();
}

/**
 * Creates or replaces the vault with a new data key; passkey wraps go. The rotation count goes on
 * from the key it replaces or the last removal, so it wins over older files on other devices.
 * Replacing a key this device had: it also goes above a key waiting from another device, which is
 * dropped, so the new key reaches the other devices. A first key on this device leaves a waiting
 * key waiting (the 'different' notice). The first key saved switches the assistant on.
 */
export function setApiKey(apiKey: string, passphrase: string): Promise<void> {
  return change(async () => {
    const before = file;
    const p = pending;
    const replacesWaiting = !!before && !!p;
    const rotation = replacesWaiting ? rotationAbove(before.rotation, removed, p.rotation) : rotationAbove(before?.rotation, removed);
    const next = await createVault(apiKey, passphrase, rotation);
    // Entered afresh: the writer's choice for storage. Saved while another key waits: say so.
    const beside = !before && p ? p.keyId : null;
    await store(
      before,
      next,
      async () => {
        await settingsDb.vault.put({ id: UPLOAD_OVER, value: next.file.keyId });
        if (beside) await settingsDb.vault.put({ id: PENDING_BESIDE, value: beside });
        if (replacesWaiting) await settingsDb.vault.bulkDelete([PENDING, PENDING_BESIDE]);
      },
      replacesWaiting ? p : undefined,
    );
    if (replacesWaiting) {
      pending = null;
      pendingBeside = null;
      publish();
    }
    if (beside) {
      pendingBeside = beside;
      publish();
    }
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
    const key = await openWith(f, method);
    const remembered = await nonExtractableCopy(key);
    await commit(f, () => settingsDb.vault.put({ id: KEY, value: remembered }));
    staleLock = false;
    dataKey = key;
    publish();
    fileChanged(); // settings sync may now take what it could not while locked
  });
}

async function openWith(f: VaultFile, method: { passphrase: string } | { passkey: true }): Promise<CryptoKey> {
  if ('passphrase' in method) return unlockWithPassphrase(f, method.passphrase);
  const ids = f.wraps.flatMap((w) => (w.kind === 'passkey' && w.credentialId ? [w.credentialId] : []));
  const answer = await adapter().evaluate(ids);
  return unlockWithPrf(f, answer.prfOutput, answer.credentialId);
}

/**
 * Opens the key waiting from another device with its passphrase or a passkey; it then becomes this
 * device's key (remembered here, as after any unlock) and this device's old file is discarded.
 * Nothing changes on failure (WrongPassphraseError and the like).
 */
export function adoptPendingKey(method: { passphrase: string } | { passkey: true }): Promise<void> {
  return change(async () => {
    const p = pending;
    if (!p) throw new NoVaultError();
    const key = await openWith(p, method);
    const before = file;
    await store(before, { file: p, dataKey: key }, () => settingsDb.vault.bulkDelete([PENDING, UPLOAD_OVER, PENDING_BESIDE]), p);
    pending = null;
    publish();
  });
}

/**
 * "Keep this device's key instead": checks this device's passphrase, then saves the same API key
 * under it in a new vault whose rotation is above both this device's and the other's, so it wins
 * everywhere and the other devices ask for this passphrase. `atLeast`: a rotation it must also pass
 * (that of a vault in storage that could not be read). Passkey wraps go. The waiting key is dropped.
 */
export function keepThisDevicesKey(passphrase: string, atLeast = -1): Promise<void> {
  return change(async () => {
    const f = file;
    if (!f) throw new NoVaultError();
    const p = pending;
    const key = await unlockWithPassphrase(f, passphrase);
    const rotation = rotationAbove(f.rotation, p?.rotation, removed, atLeast);
    const next = await renewVault(f, key, passphrase, rotation);
    await store(
      f,
      next,
      async () => {
        await settingsDb.vault.bulkDelete([PENDING, PENDING_BESIDE]);
        await settingsDb.vault.put({ id: UPLOAD_OVER, value: next.file.keyId });
      },
      p,
    );
    pending = null;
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

/**
 * Deletes the vault everywhere it is stored: settings sync uploads a removal marker whose rotation
 * is above this device's key and any key waiting from elsewhere, so other devices remove theirs.
 */
export function removeApiKey(): Promise<void> {
  return serial(async () => {
    await refresh();
    const rotation = rotationAbove(file?.rotation, pending?.rotation, removed);
    await settingsDb.transaction('rw', settingsDb.vault, async () => {
      await settingsDb.vault.bulkDelete([FILE, KEY, PENDING, UPLOAD_OVER, PENDING_BESIDE]);
      await settingsDb.vault.put({ id: REMOVED, value: rotation });
    });
    announce();
    file = null;
    pending = null;
    removed = rotation;
    dataKey = null;
    publish();
    fileChanged();
  });
}

// ---- For settings sync (src/settings/vaultSync.ts) ----

/** What this device holds, as stored now. */
export interface VaultForSync {
  file: VaultFile | null;
  /** The rotation of the last removal, while no key is saved. */
  removed: number | null;
  pending: VaultFile | null;
  /** The keyId of a file the writer chose to upload over an unreadable vault in storage. */
  uploadOver: string | null;
}

export async function vaultForSync(): Promise<VaultForSync> {
  await ready();
  const { file: f, removed: r, pending: p, uploadOver } = await readStored();
  return { file: f, removed: f ? null : r, pending: p, uploadOver };
}

/** The saved file as it is now, or null. */
export async function savedVaultFile(): Promise<VaultFile | null> {
  return (await vaultForSync()).file;
}

/**
 * Whether the data key held on this device opens `other`'s secret: 'locked' when this device has
 * no key that opens its own saved file (nothing can be checked).
 */
export async function opensWithKeyHere(other: VaultFile): Promise<'yes' | 'no' | 'locked'> {
  await ready();
  const stored = await readStored();
  if (!stored.file || staleLock) return 'locked';
  for (const key of [dataKey, stored.key]) {
    if (key && (await opens(stored.file, key)) === 'yes') return (await opens(other, key)) === 'yes' ? 'yes' : 'no';
  }
  return 'locked';
}

/**
 * Puts `next` in place of the saved file, only if that is still `expected`; otherwise changes
 * nothing and answers `replaced: false`. Only for a file of the same data key (same keyId and
 * rotation, checked to open by the caller with opensWithKeyHere): the remembered key stays.
 */
export function replaceVaultFile(expected: VaultFile, next: VaultFile): Promise<{ replaced: boolean }> {
  if (next.keyId !== expected.keyId || next.rotation !== expected.rotation) {
    return Promise.reject(new Error('replaceVaultFile takes only a file of the same data key.'));
  }
  return change(async () => {
    if (!sameFile(file, expected)) return { replaced: false };
    try {
      await commit(expected, () => settingsDb.vault.put({ id: FILE, value: next }));
    } catch (e) {
      if (e instanceof VaultChangedError) return { replaced: false };
      throw e;
    }
    file = next;
    publish();
    return { replaced: true };
  });
}

/**
 * A removal made on another device at `rotation`: the saved file (if still `expected`), the
 * remembered key and any waiting key go, and the removal's rotation is kept for the next key.
 */
export function applyRemovalFromElsewhere(expected: VaultFile | null, rotation: number): Promise<{ replaced: boolean }> {
  return change(async () => {
    if (!sameFile(file, expected)) return { replaced: false };
    const keep = Math.max(rotation, removed ?? -1);
    try {
      await commit(expected, async () => {
        await settingsDb.vault.bulkDelete([FILE, KEY, PENDING, UPLOAD_OVER, PENDING_BESIDE]);
        await settingsDb.vault.put({ id: REMOVED, value: keep });
      });
    } catch (e) {
      if (e instanceof VaultChangedError) return { replaced: false };
      throw e;
    }
    file = null;
    dataKey = null;
    pending = null;
    removed = keep;
    staleLock = false;
    publish();
    return { replaced: true };
  });
}

/** Keeps `next` (already checked: crypto.validateVaultFile) as the key waiting from another device; null: none. */
export function setPendingVault(next: VaultFile | null): Promise<void> {
  return serial(async () => {
    const now = (await readStored()).pending;
    if (sameFile(now, next)) {
      pending = now;
      return publish();
    }
    if (next) await settingsDb.vault.put({ id: PENDING, value: next });
    else await settingsDb.vault.delete(PENDING);
    announce();
    pending = next;
    publish();
  });
}

/** The writer's choice to upload over an unreadable vault has been carried out (or is moot). */
export async function clearUploadOver(): Promise<void> {
  await settingsDb.vault.delete(UPLOAD_OVER);
}

/**
 * Calls `listener` after a change made on this device (a key saved, unlocked, a passkey added, a
 * new passphrase, a waiting key opened or kept over, the key removed); never after a change made by
 * settings sync. Returns the unsubscribe function.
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
  const keyId = useStore((s) => s.keyId);
  const pendingState = useStore((s) => s.pending);
  const pendingHasPasskey = useStore((s) => s.pendingHasPasskey);
  return { state, hasPasskey, rewrapNeedsPassphrase, pending: pendingState, pendingHasPasskey, keyId };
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
  pending = null;
  pendingBeside = null;
  removed = null;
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
