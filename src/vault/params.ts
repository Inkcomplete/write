// PBKDF2 iteration count for the vault's passphrase wraps: written exactly, and the minimum accepted
// on read. A constant in its own module so tests can replace it with vi.mock for speed; no code path
// in the app can change it.
export const PBKDF2_ITERATIONS = 600_000;
