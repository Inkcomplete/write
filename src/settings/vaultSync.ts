// The encrypted API key (vault.json) across the writer's devices, through their own Google Drive
// or OneDrive. Only ciphertext ever leaves the device.
//
// A vault file from storage is untrusted input. It never replaces a working vault on this device
// unless this device has proved it opens, and nothing is uploaded over a vault in storage that
// this device has not reconciled with:
// 1. rotation only goes up, also across a removal (the removal marker carries its own rotation);
//    a file or marker whose rotation is not a whole number up to crypto.STORAGE_MAX_ROTATION (half
//    the local limit) is damaged, so storage can never use up the count. A key entered afresh
//    here (vault.setApiKey) always works, and goes to storage over a damaged vault;
// 2. the same data key (keyId and rotation) as here, unlocked: the remote secret is taken only if
//    it opens with the key held here; passkey wraps are joined; this device's passphrase wrap is
//    kept. A secret that does not open, or another passphrase wrap, means the remote is damaged.
//    Locked: nothing is taken until unlocked (except an identical file);
// 3. another key, or a higher rotation: it waits here as "pending" until a credential entered on
//    this device opens it; this device keeps using its own key and uploads nothing over it. The
//    writer may instead keep this device's key, which then gets a rotation above both;
// 4. a removal marker with a higher rotation removes the key here too, and the writer is told;
// 5. a lower rotation in storage (stale storage or a stale device wrote it) is overwritten;
// 6. no vault.previous.json: the pending slot replaces it.
// A damaged vault in storage is never applied, and overwritten only by the writer's choice (Keep
// this device's key instead). A vault written by a newer version of the app is neither applied nor
// ever overwritten: the writer is asked to update the app.
import { STORAGE_MAX_ROTATION, isRotation, validateVaultFile, type VaultFile } from '../vault/crypto';
import {
  applyRemovalFromElsewhere,
  clearUploadOver,
  opensWithKeyHere,
  replaceVaultFile,
  setPendingVault,
  vaultForSync,
  type VaultForSync,
} from '../vault/vault';
import { ConflictError, type AppDataStore } from '../storage/types';

const VAULT = 'vault.json';

export const NOTICE_REMOVED =
  'Your Claude key was removed on another device, so it has been removed here too. You can add it again in Settings.';

export interface VaultSyncOutcome {
  result: 'pulled' | 'pushed' | 'same';
  /** Something the writer should be told once. */
  notice?: string;
  /** The vault in storage cannot be used, so this device keeps its own (shown while true). */
  damaged: boolean;
  /** Its rotation, when that much could be read: "Keep this device's key instead" goes above it. */
  damagedRotation: number | null;
  /** The vault in storage was written by a newer version of the app (shown while true). */
  newer: boolean;
}

type RemoteVault =
  | { kind: 'missing' }
  | { kind: 'removed'; rotation: number }
  | { kind: 'file'; file: VaultFile }
  | { kind: 'damaged'; rotation: number | null }
  | { kind: 'newer' };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readRemoteVault(text: string | null): RemoteVault {
  if (text === null) return { kind: 'missing' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'damaged', rotation: null };
  }
  // A newer app's file (or removal marker): not damaged, and never written over.
  if (isObject(raw) && typeof raw.version === 'number' && raw.version > 1) return { kind: 'newer' };
  const fromStorage = (v: unknown): v is number => isRotation(v) && v <= STORAGE_MAX_ROTATION;
  const rotation = isObject(raw) && fromStorage(raw.rotation) ? raw.rotation : null;
  if (isObject(raw) && raw.version === 1 && typeof raw.removed === 'string' && !('secret' in raw)) {
    // A marker from before markers carried a rotation counts as 0.
    if (raw.rotation === undefined) return { kind: 'removed', rotation: 0 };
    return rotation === null ? { kind: 'damaged', rotation: null } : { kind: 'removed', rotation };
  }
  try {
    const file = validateVaultFile(raw);
    return fromStorage(file.rotation) ? { kind: 'file', file } : { kind: 'damaged', rotation: null };
  } catch {
    return { kind: 'damaged', rotation };
  }
}

/** JSON with sorted keys, so the same file always gives the same text. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const byText = <T>(a: T, b: T) => (canonical(a) >= canonical(b) ? a : b);
type Wrap = VaultFile['wraps'][number];

/**
 * Rule 2, both sides holding one data key and the remote checked: this device's passphrase wrap
 * (equal on both, or the remote would be damaged), every passkey wrap of either (a clash on one
 * credential goes by text, so both devices agree), and the newer secret by its own stamp. Sorted,
 * so both devices build the same file. Wraps are never removed this way: whoever adds a way to
 * remove a passkey must rotate, or the other device's copy brings it back.
 */
function joinSameKey(local: VaultFile, remote: VaultFile): VaultFile {
  const passkeys = new Map<string, Wrap>();
  for (const w of [...local.wraps, ...remote.wraps]) {
    if (w.kind !== 'passkey' || !w.credentialId) continue;
    const seen = passkeys.get(w.credentialId);
    passkeys.set(w.credentialId, seen ? byText(seen, w) : w);
  }
  const passphrase = local.wraps.filter((w) => w.kind === 'passphrase');
  const sortedPasskeys = [...passkeys.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, w]) => w);
  const tl = Date.parse(local.secret.updated);
  const tr = Date.parse(remote.secret.updated);
  const secret = tl !== tr ? (tr > tl ? remote.secret : local.secret) : byText(local.secret, remote.secret);
  const updated = Date.parse(remote.updated) > Date.parse(local.updated) ? remote.updated : local.updated;
  return { ...local, secret, wraps: [...passphrase, ...sortedPasskeys], updated };
}

const outcome = (result: VaultSyncOutcome['result'], notice?: string): VaultSyncOutcome => ({
  result,
  ...(notice ? { notice } : {}),
  damaged: false,
  damagedRotation: null,
  newer: false,
});
const damaged = (rotation: number | null): VaultSyncOutcome => ({
  result: 'same',
  damaged: true,
  damagedRotation: rotation,
  newer: false,
});

/** Brings this device's vault and vault.json in step, by the rules above. */
export async function syncVaultFile(store: AppDataStore): Promise<VaultSyncOutcome> {
  const local = await vaultForSync();
  const stored = await store.readAppFile(VAULT);
  const remote = readRemoteVault(stored?.text ?? null);
  const revision = stored?.revision ?? null;
  // This device's place in the count: its key's rotation, or its last removal's.
  const localRotation = local.file ? local.file.rotation : (local.removed ?? -1);
  const push = () => upload(store, local, revision);
  const noLongerPending = async () => {
    if (local.pending) await setPendingVault(null);
  };

  switch (remote.kind) {
    case 'missing':
      // Never taken as a removal: a vault.json deleted by hand is uploaded again.
      if (!local.file && local.removed === null) {
        await noLongerPending();
        return outcome('same');
      }
      return push();

    case 'newer':
      console.warn('The Claude key saved in your storage was made by a newer version of Inkcomplete; the one on this device is kept.');
      return { ...outcome('same'), newer: true };

    case 'damaged':
      if (local.file && local.uploadOver === local.file.keyId) return push(); // the writer's choice
      console.warn('The Claude key saved in your storage could not be used; the one on this device is kept.');
      return local.file ? damaged(remote.rotation) : outcome('same');

    case 'removed':
      if (remote.rotation > localRotation) {
        await noLongerPending();
        const { replaced } = await applyRemovalFromElsewhere(local.file, remote.rotation);
        if (!replaced) throw new ConflictError('The Claude key changed on this device while syncing.');
        return local.file ? outcome('pulled', NOTICE_REMOVED) : outcome('same');
      }
      // A key saved since (a key wins over a removal at its own rotation), or an older marker.
      if (local.file || remote.rotation < localRotation) return push();
      await noLongerPending();
      return outcome('same');

    case 'file': {
      const theirs = remote.file;
      if (theirs.rotation < localRotation) return push();
      const mine = local.file;
      if (mine && same(mine, theirs)) {
        await noLongerPending();
        if (local.uploadOver) await clearUploadOver();
        return outcome('same');
      }
      if (mine && theirs.keyId === mine.keyId && theirs.rotation === mine.rotation) {
        await noLongerPending();
        return joinOneKey(store, mine, theirs, revision);
      }
      // Both at the storage cap, where the count cannot go higher: the writer's choice decides.
      if (mine && mine.rotation === STORAGE_MAX_ROTATION && theirs.rotation === mine.rotation && local.uploadOver === mine.keyId) {
        return push();
      }
      // Rule 3: another key, or a newer one. It waits until a credential entered here opens it.
      await setPendingVault(theirs);
      return outcome('same');
    }
  }
}

async function upload(store: AppDataStore, local: VaultForSync, revision: string | null): Promise<VaultSyncOutcome> {
  const text = local.file
    ? JSON.stringify(local.file)
    : JSON.stringify({ version: 1, removed: new Date().toISOString(), rotation: local.removed });
  await store.writeAppFile(VAULT, text, revision);
  if (local.uploadOver) await clearUploadOver();
  if (local.pending) await setPendingVault(null);
  return outcome('pushed');
}

/** Rule 2. */
async function joinOneKey(
  store: AppDataStore,
  mine: VaultFile,
  theirs: VaultFile,
  revision: string | null,
): Promise<VaultSyncOutcome> {
  const opens = await opensWithKeyHere(theirs);
  if (opens === 'locked') return outcome('same'); // nothing is taken while locked
  const passphrase = (f: VaultFile) => f.wraps.filter((w) => w.kind === 'passphrase');
  if (opens === 'no' || !same(passphrase(mine), passphrase(theirs))) {
    console.warn('The Claude key saved in your storage does not match the one on this device; this device keeps its own.');
    return damaged(theirs.rotation);
  }
  const joined = joinSameKey(mine, theirs);
  const changesLocal = !same(joined, mine);
  if (changesLocal) {
    const { replaced } = await replaceVaultFile(mine, joined);
    if (!replaced) throw new ConflictError('The Claude key changed on this device while syncing.');
  }
  if (!same(joined, theirs)) await store.writeAppFile(VAULT, JSON.stringify(joined), revision);
  else if (!changesLocal) return outcome('same');
  return outcome(changesLocal ? 'pulled' : 'pushed');
}
