// The real PBKDF2 count, without the speed-up the other vault tests use. Slow on purpose.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ITERATIONS, VaultDamagedError, changePassphrase, createVault, unlockWithPassphrase } from './crypto';

const API_KEY = 'sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz';
const PASSPHRASE = 'correct horse battery staple';

afterEach(() => vi.restoreAllMocks());

const pbkdf2Calls = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map(([alg]) => alg as Pbkdf2Params).filter((alg) => alg.name === 'PBKDF2');

describe('PBKDF2 iterations', () => {
  it('writes and uses exactly 600,000 iterations of PBKDF2-SHA-256 with a 16-byte salt', async () => {
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey');
    expect(ITERATIONS).toBe(600_000);
    const { file, dataKey } = await createVault(API_KEY, PASSPHRASE);
    expect(file.wraps[0].iterations).toBe(600_000);
    await unlockWithPassphrase(file, PASSPHRASE);
    const changed = await changePassphrase(file, dataKey, 'a brand new passphrase');
    expect(changed.file.wraps[0].iterations).toBe(600_000);
    const calls = pbkdf2Calls(deriveKey);
    expect(calls).toHaveLength(3);
    for (const alg of calls) {
      expect(alg).toMatchObject({ name: 'PBKDF2', iterations: 600_000, hash: 'SHA-256' });
      expect(new Uint8Array(alg.salt as ArrayBuffer).byteLength).toBe(16);
    }
  });

  it('a stored count below 600,000 is refused as damage before any key is derived', async () => {
    const { file } = await createVault(API_KEY, PASSPHRASE);
    const deriveKey = vi.spyOn(crypto.subtle, 'deriveKey');
    for (const iterations of [599_999, 1000, 1]) {
      const weak = { ...file, wraps: [{ ...file.wraps[0], iterations }] };
      await expect(unlockWithPassphrase(weak, PASSPHRASE)).rejects.toBeInstanceOf(VaultDamagedError);
    }
    expect(pbkdf2Calls(deriveKey)).toHaveLength(0);
  });
});
