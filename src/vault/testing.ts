// A stand-in for WebAuthn in tests (not shipped: only tests import this).
import { vi } from 'vitest';
import { PasskeyCancelledError, type CreateOptions, type PasskeyAdapter, type PasskeyResult } from './passkey';

export const TEST_API_KEY = 'sk-ant-api03-Zq8vTestKeyForTheVault-0123456789abcdefWXYZ';
export const TEST_PASSPHRASE = 'correct horse battery staple';

function prfFor(n: number): ArrayBuffer {
  return new Uint8Array(32).map((_, i) => (n * 37 + i * 11) & 0xff).buffer;
}

/** Passkeys that live in memory. `cancelNext()` makes the next prompt behave as if the writer closed it. */
export function fakePasskeys(isSupported = true) {
  const prfs = new Map<string, ArrayBuffer>();
  let n = 0;
  let cancel = false;
  const cancelled = () => {
    if (!cancel) return false;
    cancel = false;
    return true;
  };
  const adapter = {
    prfs,
    cancelNext() {
      cancel = true;
    },
    supported: vi.fn(async () => isSupported),
    create: vi.fn(async (_options: CreateOptions): Promise<PasskeyResult> => {
      if (cancelled()) throw new PasskeyCancelledError();
      const credentialId = `cred-${++n}`;
      prfs.set(credentialId, prfFor(n));
      return { credentialId, prfOutput: prfFor(n) };
    }),
    evaluate: vi.fn(async (ids: string[]): Promise<PasskeyResult> => {
      if (cancelled()) throw new PasskeyCancelledError();
      const credentialId = ids.find((id) => prfs.has(id));
      if (!credentialId) throw new PasskeyCancelledError();
      return { credentialId, prfOutput: prfs.get(credentialId)! };
    }),
  };
  return adapter satisfies PasskeyAdapter;
}
