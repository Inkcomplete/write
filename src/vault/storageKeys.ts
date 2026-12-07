// The writer's S3 storage keys and connection, kept on this device only.
//
// Not part of the Claude key's vault (vault.ts, vault.json): that file is synced and its removal
// travels to every device, so the storage keys have a record of their own. It is never synced,
// never put in settings and never in a zip; on a new device the writer enters it again.
//
// Kept in the settings database's `vault` table under row ids of its own (no schema change):
// - `storage-keys`: a VaultFile (crypto.ts) whose secret is the JSON of the access key id and the
//   secret access key, under a passphrase of at least 12 characters (MIN_PASSPHRASE_LENGTH);
// - `storage-keys-key`: while remembered on this device, a non-extractable copy of its data key;
// - `storage-connection`: the endpoint, region, bucket, folder, address style and probe result,
//   in plain form, so the screens can name the bucket while the keys are locked.
//
// The keys are decrypted on each getStorageKeys() call and never kept in a variable here.
// Several tabs share the database: storage is the truth. Every read goes to storage, and after
// each change a message on a BroadcastChannel tells the other tabs to re-read (where
// BroadcastChannel is missing, Dexie's change event and the page being shown again do it).
//
// Errors never carry key material or the passphrase.
import { useEffect } from 'react';
import Dexie from 'dexie';
import { create } from 'zustand';
import {
  createVault,
  nonExtractableCopy,
  readSecret,
  unlockWithPassphrase,
  validateVaultFile,
  type VaultFile,
} from './crypto';
import { settingsDb } from '../settings/settings';

export interface StorageKeys {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3Connection {
  /** `https://host[:port]`, without a path. */
  endpoint: string;
  region: string;
  bucket: string;
  /** The folder in the bucket, without leading or trailing `/`. */
  prefix: string;
  pathStyle: boolean;
  /** The probe found that the storage refuses a DELETE with a wrong If-Match. */
  conditionalDelete: boolean;
}

export type StorageKeysState = 'none' | 'locked' | 'unlocked';

export interface StorageKeysView {
  state: StorageKeysState;
  /** Present exactly when keys are saved on this device (locked or not). */
  connection: S3Connection | null;
}

export class NoStorageKeysError extends Error {
  constructor() {
    super('No storage keys are saved on this device.');
    this.name = 'NoStorageKeysError';
  }
}

/** Another tab or window changed the saved keys since this one read them; nothing was written. */
export class StorageKeysChangedError extends Error {
  constructor() {
    super('Your storage keys were changed in another tab or window, so this change was not made. Please try again.');
    this.name = 'StorageKeysChangedError';
  }
}

const FILE = 'storage-keys';
const KEY = 'storage-keys-key';
const CONNECTION = 'storage-connection';
const CHANNEL = 'inkcomplete-storage-keys';

const useStore = create<StorageKeysView>(() => ({ state: 'none', connection: null }));

const isText = (v: unknown): v is string => typeof v === 'string';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Only the known fields, or null when the value is not a connection. */
function asConnection(v: unknown): S3Connection | null {
  if (!isObject(v)) return null;
  const { endpoint, region, bucket, prefix, pathStyle, conditionalDelete } = v;
  if (![endpoint, region, bucket, prefix].every(isText)) return null;
  if (typeof pathStyle !== 'boolean' || typeof conditionalDelete !== 'boolean') return null;
  return { endpoint, region, bucket, prefix, pathStyle, conditionalDelete } as S3Connection;
}

/** Only the two keys, or null when the value is not a pair of non-empty strings. */
function asKeys(v: unknown): StorageKeys | null {
  if (!isObject(v)) return null;
  const { accessKeyId, secretAccessKey } = v;
  if (!isText(accessKeyId) || !isText(secretAccessKey) || !accessKeyId || !secretAccessKey) return null;
  return { accessKeyId, secretAccessKey };
}

function asFile(value: unknown): VaultFile | null {
  if (value === undefined || value === null) return null;
  try {
    return validateVaultFile(value);
  } catch {
    return null;
  }
}

const sameFile = (a: VaultFile | null, b: VaultFile | null) => JSON.stringify(a) === JSON.stringify(b);

interface Read {
  view: StorageKeysView;
  keys: StorageKeys | null;
}

async function storedFile(): Promise<VaultFile | null> {
  return asFile((await settingsDb.vault.get(FILE))?.value);
}

/** Reads the record as stored now and opens it with the remembered key, if any. */
async function readAll(): Promise<Read> {
  const [f, k, c] = await settingsDb.vault.bulkGet([FILE, KEY, CONNECTION]);
  const file = asFile(f?.value);
  const connection = asConnection(c?.value);
  // A record needs both parts; one without the other (damaged) counts as none.
  if (!file || !connection) return { view: { state: 'none', connection: null }, keys: null };
  const key = k?.value instanceof CryptoKey ? k.value : null;
  let keys: StorageKeys | null = null;
  if (key) {
    try {
      keys = asKeys(JSON.parse(await readSecret(file, key)));
    } catch {
      keys = null; // a remembered key that does not open the record: locked
    }
  }
  return { view: { state: keys ? 'unlocked' : 'locked', connection }, keys };
}

/** Tells subscribers, only when something they can see has changed. */
function publish(view: StorageKeysView): void {
  const now = useStore.getState();
  if (now.state !== view.state || JSON.stringify(now.connection) !== JSON.stringify(view.connection)) {
    useStore.setState(view);
  }
}

async function refresh(): Promise<void> {
  publish((await readAll()).view);
}

let loading: Promise<void> | null = null;
function ready(): Promise<void> {
  loading ??= refresh().catch((e: unknown) => {
    console.error('Could not read the saved storage keys.', (e as Error)?.name);
    loading = null; // try again next time
  });
  return loading;
}

/** Changes run one at a time. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(ready).then(run);
  queue = result.catch(() => undefined);
  return result;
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

/** After a change: the other tabs re-read, and this one too. */
async function changed(): Promise<void> {
  channel?.postMessage('changed');
  await refresh();
}

// ---- the interface ----

/**
 * Encrypts the keys under `passphrase` (WeakPassphraseError when shorter than 12 characters) and
 * stores them with the connection, remembered on this device. Replaces any earlier record.
 * `stillWanted` is asked once the (slow) encryption is done: when it says no, nothing is written
 * and the result is false.
 */
export function saveStorageKeys(
  conn: S3Connection,
  keys: StorageKeys,
  passphrase: string,
  opts: { stillWanted?: () => boolean } = {},
): Promise<boolean> {
  return serial(async () => {
    const connection = asConnection(conn);
    const pair = asKeys(keys);
    if (!connection || !pair) throw new TypeError('saveStorageKeys needs a connection and both keys.');
    const next = await createVault(JSON.stringify(pair), passphrase);
    const remembered = await nonExtractableCopy(next.dataKey);
    if (opts.stillWanted && !opts.stillWanted()) return false;
    await settingsDb.vault.bulkPut([
      { id: FILE, value: next.file },
      { id: KEY, value: remembered },
      { id: CONNECTION, value: connection },
    ]);
    await changed();
    return true;
  });
}

/** The keys, or null when none are saved or they are locked. Read from storage and decrypted on each call. */
export async function getStorageKeys(): Promise<StorageKeys | null> {
  await ready();
  const read = await readAll();
  publish(read.view); // memory catches up with a change made in another tab
  return read.keys;
}

/** The connection, or null when no keys are saved. Readable while the keys are locked. */
export async function getS3Connection(): Promise<S3Connection | null> {
  // The plain rows only: the keys are not opened just to name the storage (review M4a-3).
  const [f, c] = await settingsDb.vault.bulkGet([FILE, CONNECTION]);
  const connection = asConnection(c?.value);
  return asFile(f?.value) && connection ? connection : null;
}

/**
 * Opens the keys with the passphrase and remembers them on this device again. WrongPassphraseError
 * (crypto.ts) on a wrong one, NoStorageKeysError when none are saved; nothing changes on failure.
 */
export function unlockStorageKeys(passphrase: string): Promise<void> {
  return serial(async () => {
    const file = await storedFile();
    if (!file) throw new NoStorageKeysError();
    const remembered = await nonExtractableCopy(await unlockWithPassphrase(file, passphrase));
    await settingsDb.transaction('rw', settingsDb.vault, async () => {
      if (!sameFile(await storedFile(), file)) throw new StorageKeysChangedError();
      await settingsDb.vault.put({ id: KEY, value: remembered });
    });
    await changed();
  });
}

/** Drops the key remembered on this device: the keys are locked in every tab; the record stays. */
export function forgetStorageKeysHere(): Promise<void> {
  return serial(async () => {
    await settingsDb.vault.delete(KEY);
    await changed();
  });
}

/** Deletes the keys and the connection on this device. Touches nothing in the bucket. */
export function removeStorageKeys(): Promise<void> {
  return serial(async () => {
    await settingsDb.vault.bulkDelete([FILE, KEY, CONNECTION]);
    await changed();
  });
}

/** The current state, once the stored record has been read. For code outside React. */
export async function getStorageKeysView(): Promise<StorageKeysView> {
  await ready();
  return useStore.getState();
}

/**
 * Calls `listener` on every change of state (also one made in another tab), with the state before
 * it; returns the unsubscribe function.
 */
export function subscribeStorageKeys(listener: (view: StorageKeysView, before: StorageKeysView) => void): () => void {
  return useStore.subscribe(listener);
}

/** The keys' state and the connection; re-renders when they change. */
export function useStorageKeys(): StorageKeysView {
  useEffect(() => void ready(), []);
  const state = useStore((s) => s.state);
  const connection = useStore((s) => s.connection);
  return { state, connection };
}

/**
 * Tests only: forgets memory (and storage unless `keepStorage`), as a reload or a fresh device
 * would. `closeChannel` stops listening to other tabs (a tab being closed).
 */
export async function resetStorageKeysForTests(opts: { keepStorage?: boolean; closeChannel?: boolean } = {}): Promise<void> {
  await queue;
  if (!opts.keepStorage) await settingsDb.vault.bulkDelete([FILE, KEY, CONNECTION]);
  loading = null;
  useStore.setState({ state: 'none', connection: null });
  if (opts.closeChannel) {
    channel?.close();
    channel = null;
    stopFallback?.();
    stopFallback = null;
  }
}
