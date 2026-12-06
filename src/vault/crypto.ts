// Envelope encryption for the writer's Claude API key. Pure over WebCrypto.
//
// A random AES-GCM 256 data key encrypts the API key. The data key is wrapped
// (AES-GCM) by a key derived from the passphrase (PBKDF2-SHA-256) and,
// optionally, by keys derived from passkey PRF outputs (HKDF-SHA-256). Only
// ciphertext, salts and IVs are in the file.
//
// The data key returned by createVault and the unlock functions is extractable,
// so it can be wrapped again during the session (adding a passkey, changing the
// passphrase). Use nonExtractableCopy for the copy kept on the device.
//
// Errors never carry key material, the passphrase or the underlying cause.

export interface WrappedKey {
  kind: 'passphrase' | 'passkey';
  /** base64url */
  salt: string;
  /** base64url */
  iv: string;
  /** base64url */
  data: string;
  /** Passkey wraps: the WebAuthn credential id. */
  credentialId?: string;
  /** Passphrase wraps: the PBKDF2 iteration count. */
  iterations?: number;
}

export interface VaultFile {
  version: 1;
  /** base64url */
  secret: { iv: string; data: string };
  wraps: WrappedKey[];
  /** ISO 8601 */
  updated: string;
}

export interface VaultOptions {
  /** PBKDF2 iterations for a new passphrase wrap. Defaults to DEFAULT_ITERATIONS. */
  iterations?: number;
}

export const DEFAULT_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 12;
const MAX_ITERATIONS = 10_000_000;
const IV_BYTES = 12;
const SALT_BYTES = 16;
const HKDF_INFO = new TextEncoder().encode('inkcomplete vault passkey v1');
const DATA_KEY_USAGES: KeyUsage[] = ['encrypt', 'decrypt'];

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}
export class WrongPassphraseError extends VaultError {
  constructor() {
    super('The passphrase did not unlock the API key.');
  }
}
export class WrongPasskeyError extends VaultError {
  constructor() {
    super('The passkey did not unlock the API key.');
  }
}
export class WeakPassphraseError extends VaultError {
  constructor() {
    super(`The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
}
export class UnsupportedVaultError extends VaultError {
  constructor() {
    super('The saved API key was made by a newer version of Inkcomplete.');
  }
}
export class VaultDamagedError extends VaultError {
  constructor() {
    super('The saved API key is damaged and cannot be read.');
  }
}

const subtle = () => globalThis.crypto.subtle;

function random(bytes: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(bytes));
}

function encode(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = '';
  for (const b of view) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(text: unknown, expectedBytes?: number): Uint8Array<ArrayBuffer> {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) throw new VaultDamagedError();
  let binary: string;
  try {
    binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    throw new VaultDamagedError();
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (expectedBytes !== undefined && bytes.length !== expectedBytes) throw new VaultDamagedError();
  return bytes;
}

function checkPassphrase(passphrase: string): void {
  if (Array.from(passphrase).length < MIN_PASSPHRASE_LENGTH) throw new WeakPassphraseError();
}

function checkFile(file: VaultFile): void {
  if (!file || typeof file !== 'object') throw new VaultDamagedError();
  if ((file as { version: unknown }).version !== 1) throw new UnsupportedVaultError();
  if (!file.secret || typeof file.secret !== 'object' || !Array.isArray(file.wraps)) throw new VaultDamagedError();
}

function checkIterations(iterations: unknown): number {
  if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) {
    throw new VaultDamagedError();
  }
  return iterations;
}

async function passphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

async function passkeyKey(prfOutput: ArrayBuffer, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: HKDF_INFO },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}

async function wrap(dataKey: CryptoKey, wrappingKey: CryptoKey, salt: Uint8Array<ArrayBuffer>) {
  const iv = random(IV_BYTES);
  const data = await subtle().wrapKey('raw', dataKey, wrappingKey, { name: 'AES-GCM', iv });
  return { salt: encode(salt), iv: encode(iv), data: encode(data) };
}

/** Unwraps to an extractable session key; throws `failure` if the wrap does not open. */
async function unwrap(w: WrappedKey, wrappingKey: CryptoKey, failure: () => VaultError): Promise<CryptoKey> {
  const iv = decode(w.iv, IV_BYTES);
  const data = decode(w.data);
  try {
    return await subtle().unwrapKey('raw', data, wrappingKey, { name: 'AES-GCM', iv }, 'AES-GCM', true, DATA_KEY_USAGES);
  } catch {
    throw failure();
  }
}

async function newPassphraseWrap(dataKey: CryptoKey, passphrase: string, options?: VaultOptions): Promise<WrappedKey> {
  const iterations = checkIterations(options?.iterations ?? DEFAULT_ITERATIONS);
  const salt = random(SALT_BYTES);
  const key = await passphraseKey(passphrase, salt, iterations);
  return { kind: 'passphrase', ...(await wrap(dataKey, key, salt)), iterations };
}

async function encryptSecret(dataKey: CryptoKey, apiKey: string): Promise<VaultFile['secret']> {
  const iv = random(IV_BYTES);
  const data = await subtle().encrypt({ name: 'AES-GCM', iv }, dataKey, new TextEncoder().encode(apiKey));
  return { iv: encode(iv), data: encode(data) };
}

function now(): string {
  return new Date().toISOString();
}

export async function createVault(
  apiKey: string,
  passphrase: string,
  options?: VaultOptions,
): Promise<{ file: VaultFile; dataKey: CryptoKey }> {
  checkPassphrase(passphrase);
  const dataKey = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, DATA_KEY_USAGES);
  const file: VaultFile = {
    version: 1,
    secret: await encryptSecret(dataKey, apiKey),
    wraps: [await newPassphraseWrap(dataKey, passphrase, options)],
    updated: now(),
  };
  return { file, dataKey };
}

/** Reads the API key. Throws VaultDamagedError if `dataKey` does not open the secret. */
export async function readSecret(file: VaultFile, dataKey: CryptoKey): Promise<string> {
  checkFile(file);
  const iv = decode(file.secret.iv, IV_BYTES);
  const data = decode(file.secret.data);
  try {
    const plain = await subtle().decrypt({ name: 'AES-GCM', iv }, dataKey, data);
    return new TextDecoder().decode(plain);
  } catch {
    throw new VaultDamagedError();
  }
}

/** Returns the data key only once it is known to open the secret, so a caller never holds a useless key. */
async function confirmed(file: VaultFile, dataKey: CryptoKey): Promise<CryptoKey> {
  await readSecret(file, dataKey);
  return dataKey;
}

export async function unlockWithPassphrase(file: VaultFile, passphrase: string): Promise<CryptoKey> {
  checkFile(file);
  const w = file.wraps.find((x) => x.kind === 'passphrase');
  if (!w) throw new WrongPassphraseError();
  const salt = decode(w.salt, SALT_BYTES);
  const key = await passphraseKey(passphrase, salt, checkIterations(w.iterations ?? DEFAULT_ITERATIONS));
  return confirmed(file, await unwrap(w, key, () => new WrongPassphraseError()));
}

export async function unlockWithPrf(file: VaultFile, prfOutput: ArrayBuffer, credentialId: string): Promise<CryptoKey> {
  checkFile(file);
  const w = file.wraps.find((x) => x.kind === 'passkey' && x.credentialId === credentialId);
  if (!w) throw new WrongPasskeyError();
  const key = await passkeyKey(prfOutput, decode(w.salt, SALT_BYTES));
  return confirmed(file, await unwrap(w, key, () => new WrongPasskeyError()));
}

/** Adds (or replaces) the wrap for `credentialId`. `dataKey` must be the extractable session key. */
export async function addPasskeyWrap(
  file: VaultFile,
  dataKey: CryptoKey,
  prfOutput: ArrayBuffer,
  credentialId: string,
): Promise<VaultFile> {
  await confirmed(file, dataKey);
  const salt = random(SALT_BYTES);
  const w: WrappedKey = { kind: 'passkey', ...(await wrap(dataKey, await passkeyKey(prfOutput, salt), salt)), credentialId };
  const others = file.wraps.filter((x) => !(x.kind === 'passkey' && x.credentialId === credentialId));
  return { ...file, wraps: [...others, w], updated: now() };
}

/** Replaces the passphrase wrap and keeps passkey wraps. `dataKey` must be the extractable session key. */
export async function changePassphrase(
  file: VaultFile,
  dataKey: CryptoKey,
  next: string,
  options?: VaultOptions,
): Promise<VaultFile> {
  checkPassphrase(next);
  await confirmed(file, dataKey);
  const w = await newPassphraseWrap(dataKey, next, options);
  return { ...file, wraps: [w, ...file.wraps.filter((x) => x.kind !== 'passphrase')], updated: now() };
}

/** Encrypts a new API key under the same data key, with a fresh IV. Works with either key copy. */
export async function replaceSecret(file: VaultFile, dataKey: CryptoKey, apiKey: string): Promise<VaultFile> {
  await confirmed(file, dataKey);
  return { ...file, secret: await encryptSecret(dataKey, apiKey), updated: now() };
}

/** A non-extractable copy of the data key, for "remember on this device". It cannot wrap or be rewrapped. */
export async function nonExtractableCopy(dataKey: CryptoKey): Promise<CryptoKey> {
  const raw = new Uint8Array(await subtle().exportKey('raw', dataKey));
  try {
    return await subtle().importKey('raw', raw, 'AES-GCM', false, DATA_KEY_USAGES);
  } finally {
    raw.fill(0);
  }
}
