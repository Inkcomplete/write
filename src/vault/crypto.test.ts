import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  UnsupportedVaultError,
  UnusablePasskeyError,
  VaultDamagedError,
  VaultError,
  VaultUnavailableError,
  MAX_ROTATION,
  WeakPassphraseError,
  WrongPasskeyError,
  WrongPassphraseError,
  addPasskeyWrap,
  changePassphrase,
  createVault,
  nonExtractableCopy,
  readSecret,
  renewVault,
  replaceSecret,
  unlockWithPassphrase,
  unlockWithPrf,
  validateVaultFile,
  type VaultFile,
} from './crypto';

// PBKDF2 at the real 600,000 iterations is slow, so this file runs with a small count.
// crypto.iterations.test.ts checks the real count without this mock.
vi.mock('./params', () => ({ PBKDF2_ITERATIONS: 1000 }));
const API_KEY = 'sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz';
const PASSPHRASE = 'correct horse battery staple';

function prf(seed: number): ArrayBuffer {
  return new Uint8Array(32).map((_, i) => (seed * 31 + i * 7) & 0xff).buffer;
}

/**
 * Changes the first character of a base64url string to another valid character. Always the first:
 * the last character can carry unused bits, so changing it may decode to the same bytes.
 */
function tamper(text: string): string {
  const first = text[0] === 'A' ? 'B' : 'A';
  return first + text.slice(1);
}

function encodings(text: string): string[] {
  const bytes = new TextEncoder().encode(text);
  const b64 = btoa(String.fromCharCode(...bytes));
  const b64url = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return [text, b64, b64.replace(/=+$/, ''), b64url, hex, hex.toUpperCase()];
}

async function expectVaultError(p: Promise<unknown>, type: new (...a: never[]) => VaultError) {
  const error = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(type);
  expect(error).toBeInstanceOf(VaultError);
  const e = error as Error;
  for (const secret of [API_KEY, PASSPHRASE, 'wrong passphrase!!']) {
    expect(e.message).not.toContain(secret);
    expect(String(e.stack)).not.toContain(secret);
  }
  expect(e.cause).toBeUndefined();
}

afterEach(() => vi.restoreAllMocks());

describe('vault crypto', () => {
  it('round trip: create, unlock with the passphrase, read the same key', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    expect(await readSecret(file, dataKey)).toBe(API_KEY);
    const unlocked = await unlockWithPassphrase(file, PASSPHRASE);
    expect(await readSecret(file, unlocked)).toBe(API_KEY);
    expect(file.version).toBe(1);
    expect(file.wraps).toHaveLength(1);
    expect(file.wraps[0]).toMatchObject({ kind: 'passphrase', iterations: 1000 });
    expect(Number.isNaN(Date.parse(file.updated))).toBe(false);
  });

  it('a wrong passphrase throws WrongPassphraseError and nothing else', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE);
    await expectVaultError(unlockWithPassphrase(file, 'wrong passphrase!!'), WrongPassphraseError);
  });

  it('the file contains neither the API key nor the passphrase in any encoding', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    for (const f of [file, withPasskey]) {
      const json = JSON.stringify(f);
      for (const form of [...encodings(API_KEY), ...encodings(PASSPHRASE)]) {
        expect(json).not.toContain(form);
      }
    }
    // The raw data key is not in the file either.
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey));
    const rawB64 = btoa(String.fromCharCode(...raw)).replace(/=+$/, '');
    expect(JSON.stringify(withPasskey)).not.toContain(rawB64.replace(/\+/g, '-').replace(/\//g, '_'));
  });

  it('two vaults for the same key and passphrase differ (fresh salt and IVs)', async () => {
    const a = (await createVault(API_KEY, PASSPHRASE)).file;
    const b = (await createVault(API_KEY, PASSPHRASE)).file;
    expect(a.secret.iv).not.toBe(b.secret.iv);
    expect(a.secret.data).not.toBe(b.secret.data);
    expect(a.wraps[0].salt).not.toBe(b.wraps[0].salt);
    expect(a.wraps[0].iv).not.toBe(b.wraps[0].iv);
    expect(a.wraps[0].data).not.toBe(b.wraps[0].data);
    // 12-byte IVs and 16-byte salts, base64url without padding.
    expect(a.secret.iv).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(a.wraps[0].iv).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(a.wraps[0].salt).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('a passkey wrap unlocks with the right PRF output and fails with another', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const next = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    expect(next.wraps.map((w) => w.kind)).toEqual(['passphrase', 'passkey']);
    expect(next.wraps[1].credentialId).toBe('cred-1');
    expect(next.secret).toEqual(file.secret);

    const key = await unlockWithPrf(next, prf(1), 'cred-1');
    expect(await readSecret(next, key)).toBe(API_KEY);
    await expectVaultError(unlockWithPrf(next, prf(2), 'cred-1'), WrongPasskeyError);
    await expectVaultError(unlockWithPrf(next, prf(1), 'cred-unknown'), WrongPasskeyError);
    // The passphrase still works.
    expect(await readSecret(next, await unlockWithPassphrase(next, PASSPHRASE))).toBe(API_KEY);
  });

  it('adding a passkey again for the same credential replaces its wrap', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const once = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    const twice = await addPasskeyWrap(once, dataKey, prf(3), 'cred-1');
    expect(twice.wraps.filter((w) => w.kind === 'passkey')).toHaveLength(1);
    expect(await readSecret(twice, await unlockWithPrf(twice, prf(3), 'cred-1'))).toBe(API_KEY);
  });

  it('changePassphrase rotates the data key: new key, secret re-encrypted, new passphrase wrap, passkey wraps removed', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    // Works from the non-extractable copy remembered on a device, too.
    const stored = await nonExtractableCopy(dataKey);
    const next = await changePassphrase(withPasskey, stored, 'a brand new passphrase');
    expect(next.file.wraps.map((w) => w.kind)).toEqual(['passphrase']);
    expect(next.file.secret.data).not.toBe(file.secret.data);
    expect(next.dataKey.extractable).toBe(true);
    const oldRaw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey));
    const newRaw = new Uint8Array(await crypto.subtle.exportKey('raw', next.dataKey));
    expect(newRaw).not.toEqual(oldRaw);
    // Whoever held the old data key cannot read the new file.
    await expectVaultError(readSecret(next.file, dataKey), VaultDamagedError);
    await expectVaultError(unlockWithPassphrase(next.file, PASSPHRASE), WrongPassphraseError);
    await expectVaultError(unlockWithPrf(next.file, prf(1), 'cred-1'), WrongPasskeyError);
    expect(await readSecret(next.file, next.dataKey)).toBe(API_KEY);
    expect(await readSecret(next.file, await unlockWithPassphrase(next.file, 'a brand new passphrase'))).toBe(API_KEY);
    await expectVaultError(changePassphrase(next.file, next.dataKey, 'too short'), WeakPassphraseError);
  });

  it('replaceSecret changes the secret under the same data key and a new IV', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const next = await replaceSecret(file, dataKey, 'sk-ant-api03-another-key');
    expect(next.wraps).toEqual(file.wraps);
    expect(next.secret.iv).not.toBe(file.secret.iv);
    expect(await readSecret(next, dataKey)).toBe('sk-ant-api03-another-key');
    expect(await readSecret(next, await unlockWithPassphrase(next, PASSPHRASE))).toBe('sk-ant-api03-another-key');
  });

  it('operations that rewrap or re-encrypt refuse a data key that does not belong to the file', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE);
    const other = (await createVault(API_KEY, PASSPHRASE)).dataKey;
    await expectVaultError(addPasskeyWrap(file, other, prf(1), 'cred-1'), VaultDamagedError);
    await expectVaultError(changePassphrase(file, other, 'a brand new passphrase'), VaultDamagedError);
    await expectVaultError(replaceSecret(file, other, API_KEY), VaultDamagedError);
  });

  it('a tampered ciphertext, IV or salt fails to unlock', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    const [pass, key] = withPasskey.wraps;
    const wrapCases: VaultFile[] = [
      { ...withPasskey, wraps: [{ ...pass, data: tamper(pass.data) }, key] },
      { ...withPasskey, wraps: [{ ...pass, iv: tamper(pass.iv) }, key] },
      { ...withPasskey, wraps: [{ ...pass, salt: tamper(pass.salt) }, key] },
    ];
    for (const f of wrapCases) await expectVaultError(unlockWithPassphrase(f, PASSPHRASE), WrongPassphraseError);
    const keyCases: VaultFile[] = [
      { ...withPasskey, wraps: [pass, { ...key, data: tamper(key.data) }] },
      { ...withPasskey, wraps: [pass, { ...key, iv: tamper(key.iv) }] },
      { ...withPasskey, wraps: [pass, { ...key, salt: tamper(key.salt) }] },
    ];
    for (const f of keyCases) await expectVaultError(unlockWithPrf(f, prf(1), 'cred-1'), WrongPasskeyError);
    // A damaged secret fails at unlock, so a caller never holds a key for a file it cannot read.
    const secretCases: VaultFile[] = [
      { ...withPasskey, secret: { ...withPasskey.secret, data: tamper(withPasskey.secret.data) } },
      { ...withPasskey, secret: { ...withPasskey.secret, iv: tamper(withPasskey.secret.iv) } },
    ];
    for (const f of secretCases) {
      await expectVaultError(unlockWithPassphrase(f, PASSPHRASE), VaultDamagedError);
      await expectVaultError(unlockWithPrf(f, prf(1), 'cred-1'), VaultDamagedError);
      await expectVaultError(readSecret(f, dataKey), VaultDamagedError);
    }
    // Text that is not base64url at all is damage, not a crash.
    await expectVaultError(
      unlockWithPassphrase({ ...withPasskey, wraps: [{ ...pass, salt: '!!not base64!!' }] }, PASSPHRASE),
      VaultDamagedError,
    );
  });

  it('a passphrase shorter than 12 characters is refused with WeakPassphraseError', async () => {
    await expectVaultError(createVault(API_KEY, 'elevenchars'), WeakPassphraseError);
    // Characters, not UTF-16 units: eleven emoji are still eleven characters.
    await expectVaultError(createVault(API_KEY, '🔑'.repeat(11)), WeakPassphraseError);
    const { file } = await createVault(API_KEY, 'twelve chars');
    expect(file.wraps).toHaveLength(1);
  });

  it('an unknown file version throws UnsupportedVaultError', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const future = { ...file, version: 2 } as unknown as VaultFile;
    await expectVaultError(unlockWithPassphrase(future, PASSPHRASE), UnsupportedVaultError);
    await expectVaultError(unlockWithPrf(future, prf(1), 'cred-1'), UnsupportedVaultError);
    await expectVaultError(readSecret(future, dataKey), UnsupportedVaultError);
    await expectVaultError(replaceSecret(future, dataKey, API_KEY), UnsupportedVaultError);
  });

  it('derives the passkey key by HKDF-SHA-256 over the PRF output', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey');
    await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    expect(deriveKey).toHaveBeenCalledTimes(1);
    expect(deriveKey.mock.calls[0][0]).toMatchObject({ name: 'HKDF', hash: 'SHA-256' });
  });

  it('a stored iteration count that is not a sane positive integer is refused', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE);
    for (const iterations of [0, -1, 1.5, 999, 100_000_000, undefined]) {
      const bad = { ...file, wraps: [{ ...file.wraps[0], iterations }] };
      await expectVaultError(unlockWithPassphrase(bad, PASSPHRASE), VaultDamagedError);
    }
  });

  it('the session key is extractable so it can be rewrapped; the copy for storage is not', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    expect(dataKey.extractable).toBe(true);
    const unlocked = await unlockWithPassphrase(file, PASSPHRASE);
    expect(unlocked.extractable).toBe(true);
    // After a passphrase unlock the key can still add a passkey.
    await addPasskeyWrap(file, unlocked, prf(1), 'cred-1');

    const stored = await nonExtractableCopy(unlocked);
    expect(stored.extractable).toBe(false);
    expect(stored.usages.sort()).toEqual(['decrypt', 'encrypt']);
    await expect(crypto.subtle.exportKey('raw', stored)).rejects.toThrow();
    expect(await readSecret(file, stored)).toBe(API_KEY);
    expect(await readSecret(await replaceSecret(file, stored, 'sk-new'), stored)).toBe('sk-new');
  });
  it('the passphrase is normalised (NFKC) before the length check and the key derivation', async () => {
    const nfd = 'cafe\u0301 cre\u0300me bru\u0302le\u0301e';
    const nfc = nfd.normalize('NFC');
    expect(nfd).not.toBe(nfc);
    const { file } = await createVault(API_KEY, nfd);
    expect(await readSecret(file, await unlockWithPassphrase(file, nfc))).toBe(API_KEY);
    // Full-width letters fold to ASCII.
    const wide = await createVault(API_KEY, '\uff43\uff4f\uff52\uff52\uff45\uff43\uff54 horse battery');
    expect(await readSecret(wide.file, await unlockWithPassphrase(wide.file, 'correct horse battery'))).toBe(API_KEY);
    // Six "ff" ligatures are twelve characters once normalised.
    await createVault(API_KEY, '\ufb00'.repeat(6));
  });

  it('a PRF output that is not exactly 32 bytes is refused before any key is derived', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey');
    for (const bad of [new ArrayBuffer(0), new ArrayBuffer(16), new ArrayBuffer(64)]) {
      await expectVaultError(addPasskeyWrap(file, dataKey, bad, 'cred-2'), UnusablePasskeyError);
      await expectVaultError(unlockWithPrf(withPasskey, bad, 'cred-1'), WrongPasskeyError);
    }
    expect(deriveKey).not.toHaveBeenCalled();
  });

  it('without WebCrypto (an insecure page) every call fails with VaultUnavailableError', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    vi.stubGlobal('crypto', { getRandomValues: <T,>(a: T) => a });
    try {
      await expectVaultError(createVault(API_KEY, PASSPHRASE), VaultUnavailableError);
      await expectVaultError(unlockWithPassphrase(file, PASSPHRASE), VaultUnavailableError);
      await expectVaultError(readSecret(file, dataKey), VaultUnavailableError);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a malformed wrap list or wrapped key is damage, not a crash', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    const [pass, key] = withPasskey.wraps;
    const cases = [
      [null],
      [{ ...pass, kind: 'other' }],
      [pass, { ...key, credentialId: 7 }],
      [{ ...pass, salt: 5 }],
      [{ ...pass, data: pass.data.slice(4) }, { ...key, data: key.data.slice(4) }],
    ] as unknown as VaultFile['wraps'][];
    for (const wraps of cases) {
      await expectVaultError(unlockWithPassphrase({ ...withPasskey, wraps }, PASSPHRASE), VaultDamagedError);
      await expectVaultError(unlockWithPrf({ ...withPasskey, wraps }, prf(1), 'cred-1'), VaultDamagedError);
    }
  });
  it('every data key has a new random keyId; rotation starts at 0 and goes up by one on each passphrase change', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    expect(file.keyId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(file.rotation).toBe(0);
    expect(Number.isNaN(Date.parse(file.secret.updated))).toBe(false);
    const other = (await createVault(API_KEY, PASSPHRASE)).file;
    expect(other.keyId).not.toBe(file.keyId);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    expect([withPasskey.keyId, withPasskey.rotation]).toEqual([file.keyId, 0]);
    const once = await changePassphrase(withPasskey, dataKey, 'a brand new passphrase');
    expect(once.file.rotation).toBe(1);
    expect(once.file.keyId).not.toBe(file.keyId);
    const twice = await changePassphrase(once.file, once.dataKey, 'yet another passphrase');
    expect(twice.file.rotation).toBe(2);
    // A replacement key that follows an existing vault continues its count.
    expect((await createVault(API_KEY, PASSPHRASE, 7)).file.rotation).toBe(7);
  });

  it('the envelope is bound by AES-GCM additional data: a changed version, keyId, rotation, stamp or wrap parameter fails', async () => {
    const encrypt = vi.spyOn(crypto.subtle, 'encrypt');
    const wrapKey = vi.spyOn(crypto.subtle, 'wrapKey');
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    for (const [alg] of [...encrypt.mock.calls, ...wrapKey.mock.calls.map((c) => [c[3]])]) {
      expect((alg as AesGcmParams).additionalData).toBeDefined();
    }
    const [pass, key] = withPasskey.wraps;
    const other = (await createVault(API_KEY, PASSPHRASE)).file.keyId;
    // Secret: opened with the right key, it still fails once its context changes.
    for (const f of [
      { ...withPasskey, keyId: other },
      { ...withPasskey, rotation: 1 },
    ]) {
      await expectVaultError(readSecret(f, dataKey), VaultDamagedError);
      await expectVaultError(unlockWithPassphrase(f, PASSPHRASE), WrongPassphraseError);
      await expectVaultError(unlockWithPrf(f, prf(1), 'cred-1'), WrongPasskeyError);
    }
    const restamped = { ...withPasskey, secret: { ...withPasskey.secret, updated: '2030-01-01T00:00:00.000Z' } };
    await expectVaultError(readSecret(restamped, dataKey), VaultDamagedError);
    await expectVaultError(unlockWithPassphrase(restamped, PASSPHRASE), VaultDamagedError);
    // A passkey wrap moved to another credential id does not open.
    await expectVaultError(
      unlockWithPrf({ ...withPasskey, wraps: [pass, { ...key, credentialId: 'cred-2' }] }, prf(1), 'cred-2'),
      WrongPasskeyError,
    );
    // A passphrase wrap whose iteration count is raised does not open, even had the KDF ignored it.
    await expectVaultError(
      unlockWithPassphrase({ ...withPasskey, wraps: [{ ...pass, iterations: 1001 }, key] }, PASSPHRASE),
      WrongPassphraseError,
    );
  });

  it('validateVaultFile needs a keyId, a whole-number rotation and a stamp on the secret', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE);
    expect(validateVaultFile(file)).toBe(file);
    for (const bad of [
      { ...file, keyId: undefined },
      { ...file, keyId: 'short' },
      { ...file, rotation: -1 },
      { ...file, rotation: 1.5 },
      { ...file, rotation: '1' },
      { ...file, rotation: MAX_ROTATION + 1 },
      { ...file, rotation: Number.MAX_SAFE_INTEGER },
      { ...file, secret: { ...file.secret, updated: 'never' } },
    ]) {
      expect(() => validateVaultFile(bad)).toThrow(VaultDamagedError);
    }
    expect(MAX_ROTATION).toBe(1_000_000);
  });

  it('a rotation above 1,000,000 is never made, and renewVault re-encrypts the same key at a chosen rotation', async () => {
    await expect(createVault(API_KEY, PASSPHRASE, MAX_ROTATION + 1)).rejects.toThrow(VaultDamagedError);
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, 3);
    const renewed = await renewVault(file, dataKey, PASSPHRASE, 9);
    expect(renewed.file.rotation).toBe(9);
    expect(renewed.file.keyId).not.toBe(file.keyId);
    expect(await readSecret(renewed.file, await unlockWithPassphrase(renewed.file, PASSPHRASE))).toBe(API_KEY);
  });
});
