import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ITERATIONS,
  UnsupportedVaultError,
  VaultDamagedError,
  VaultError,
  WeakPassphraseError,
  WrongPasskeyError,
  WrongPassphraseError,
  addPasskeyWrap,
  changePassphrase,
  createVault,
  nonExtractableCopy,
  readSecret,
  replaceSecret,
  unlockWithPassphrase,
  unlockWithPrf,
  type VaultFile,
} from './crypto';

// PBKDF2 at the real 600,000 iterations is slow; most tests use a small count.
// One test below runs at the real default.
const fast = { iterations: 1000 };
const API_KEY = 'sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz';
const PASSPHRASE = 'correct horse battery staple';

function prf(seed: number): ArrayBuffer {
  return new Uint8Array(32).map((_, i) => (seed * 31 + i * 7) & 0xff).buffer;
}

/** Changes one character of a base64url string to another valid character. */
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
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
    expect(await readSecret(file, dataKey)).toBe(API_KEY);
    const unlocked = await unlockWithPassphrase(file, PASSPHRASE);
    expect(await readSecret(file, unlocked)).toBe(API_KEY);
    expect(file.version).toBe(1);
    expect(file.wraps).toHaveLength(1);
    expect(file.wraps[0]).toMatchObject({ kind: 'passphrase', iterations: 1000 });
    expect(Number.isNaN(Date.parse(file.updated))).toBe(false);
  });

  it('a wrong passphrase throws WrongPassphraseError and nothing else', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE, fast);
    await expectVaultError(unlockWithPassphrase(file, 'wrong passphrase!!'), WrongPassphraseError);
  });

  it('the file contains neither the API key nor the passphrase in any encoding', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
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
    const a = (await createVault(API_KEY, PASSPHRASE, fast)).file;
    const b = (await createVault(API_KEY, PASSPHRASE, fast)).file;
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
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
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
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
    const once = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    const twice = await addPasskeyWrap(once, dataKey, prf(3), 'cred-1');
    expect(twice.wraps.filter((w) => w.kind === 'passkey')).toHaveLength(1);
    expect(await readSecret(twice, await unlockWithPrf(twice, prf(3), 'cred-1'))).toBe(API_KEY);
  });

  it('changePassphrase keeps the secret, drops the old passphrase wrap, keeps passkey wraps', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
    const withPasskey = await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    const next = await changePassphrase(withPasskey, dataKey, 'a brand new passphrase', fast);
    expect(next.secret).toEqual(file.secret);
    expect(next.wraps.filter((w) => w.kind === 'passphrase')).toHaveLength(1);
    expect(next.wraps.filter((w) => w.kind === 'passkey')).toEqual(
      withPasskey.wraps.filter((w) => w.kind === 'passkey'),
    );
    await expectVaultError(unlockWithPassphrase(next, PASSPHRASE), WrongPassphraseError);
    expect(await readSecret(next, await unlockWithPassphrase(next, 'a brand new passphrase'))).toBe(API_KEY);
    expect(await readSecret(next, await unlockWithPrf(next, prf(1), 'cred-1'))).toBe(API_KEY);
    await expect(changePassphrase(next, dataKey, 'too short', fast)).rejects.toBeInstanceOf(WeakPassphraseError);
  });

  it('replaceSecret changes the secret under the same data key and a new IV', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
    const next = await replaceSecret(file, dataKey, 'sk-ant-api03-another-key');
    expect(next.wraps).toEqual(file.wraps);
    expect(next.secret.iv).not.toBe(file.secret.iv);
    expect(await readSecret(next, dataKey)).toBe('sk-ant-api03-another-key');
    expect(await readSecret(next, await unlockWithPassphrase(next, PASSPHRASE))).toBe('sk-ant-api03-another-key');
  });

  it('operations that rewrap or re-encrypt refuse a data key that does not belong to the file', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE, fast);
    const other = (await createVault(API_KEY, PASSPHRASE, fast)).dataKey;
    await expectVaultError(addPasskeyWrap(file, other, prf(1), 'cred-1'), VaultDamagedError);
    await expectVaultError(changePassphrase(file, other, 'a brand new passphrase', fast), VaultDamagedError);
    await expectVaultError(replaceSecret(file, other, API_KEY), VaultDamagedError);
  });

  it('a tampered ciphertext, IV or salt fails to unlock', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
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
    await expectVaultError(createVault(API_KEY, 'elevenchars', fast), WeakPassphraseError);
    // Characters, not UTF-16 units: eleven emoji are still eleven characters.
    await expectVaultError(createVault(API_KEY, '🔑'.repeat(11), fast), WeakPassphraseError);
    const { file } = await createVault(API_KEY, 'twelve chars', fast);
    expect(file.wraps).toHaveLength(1);
  });

  it('an unknown file version throws UnsupportedVaultError', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
    const future = { ...file, version: 2 } as unknown as VaultFile;
    await expectVaultError(unlockWithPassphrase(future, PASSPHRASE), UnsupportedVaultError);
    await expectVaultError(unlockWithPrf(future, prf(1), 'cred-1'), UnsupportedVaultError);
    await expectVaultError(readSecret(future, dataKey), UnsupportedVaultError);
    await expectVaultError(replaceSecret(future, dataKey, API_KEY), UnsupportedVaultError);
  });

  it('uses PBKDF2 with 600000 iterations', async () => {
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey');
    const { file } = await createVault(API_KEY, PASSPHRASE);
    expect(DEFAULT_ITERATIONS).toBe(600_000);
    expect(file.wraps[0].iterations).toBe(600_000);
    await unlockWithPassphrase(file, PASSPHRASE);
    const pbkdf2 = deriveKey.mock.calls.map(([alg]) => alg as Pbkdf2Params);
    expect(pbkdf2).toHaveLength(2);
    for (const alg of pbkdf2) {
      expect(alg).toMatchObject({ name: 'PBKDF2', iterations: 600_000, hash: 'SHA-256' });
      expect(new Uint8Array(alg.salt as ArrayBuffer).byteLength).toBe(16);
    }
  });

  it('derives the passkey key by HKDF-SHA-256 over the PRF output', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey');
    await addPasskeyWrap(file, dataKey, prf(1), 'cred-1');
    expect(deriveKey).toHaveBeenCalledTimes(1);
    expect(deriveKey.mock.calls[0][0]).toMatchObject({ name: 'HKDF', hash: 'SHA-256' });
  });

  it('a stored iteration count that is not a sane positive integer is refused', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE, fast);
    for (const iterations of [0, -1, 1.5, 100_000_000]) {
      const bad = { ...file, wraps: [{ ...file.wraps[0], iterations }] };
      await expectVaultError(unlockWithPassphrase(bad, PASSPHRASE), VaultDamagedError);
    }
  });

  it('the session key is extractable so it can be rewrapped; the copy for storage is not', async () => {
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE, fast);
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
});
