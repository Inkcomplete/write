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
// Changing the passphrase rotates the data key, so an old copy of the file and the old passphrase
// cannot open what is written afterwards. Passkey wraps are dropped then and must be added again.
//
// Passphrases are normalised (Unicode NFKC) so the same passphrase typed on another device or
// keyboard derives the same key. Iterations are fixed (params.ts); fewer are refused on read.
//
// Errors never carry key material, the passphrase or the underlying cause.
import { PBKDF2_ITERATIONS } from './params';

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

/** PBKDF2 iterations written for every passphrase wrap; a stored count below it is refused. */
export const ITERATIONS = PBKDF2_ITERATIONS;
export const MIN_PASSPHRASE_LENGTH = 12;
const MAX_ITERATIONS = 10_000_000;
const IV_BYTES = 12;
const SALT_BYTES = 16;
const PRF_BYTES = 32;
/** A raw 256-bit key wrapped with AES-GCM: 32 bytes plus the 16-byte tag. */
const WRAPPED_KEY_BYTES = 48;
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
export class UnusablePasskeyError extends VaultError {
  constructor() {
    super('This passkey cannot be used to unlock the API key.');
  }
}
export class VaultUnavailableError extends VaultError {
  constructor() {
    super('This browser cannot encrypt the API key on this page.');
  }
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new VaultUnavailableError();
  return s;
}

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

/** The same passphrase typed as composed or decomposed characters, or full-width, gives the same text. */
const normalise = (passphrase: string) => passphrase.normalize('NFKC');

/** Returns the normalised passphrase, or throws if it is too short once normalised. */
function checkPassphrase(passphrase: string): string {
  const text = normalise(passphrase);
  if (Array.from(text).length < MIN_PASSPHRASE_LENGTH) throw new WeakPassphraseError();
  return text;
}

const isText = (v: unknown) => typeof v === 'string';

function checkWrap(w: unknown): void {
  if (!w || typeof w !== 'object') throw new VaultDamagedError();
  const x = w as Record<string, unknown>;
  if (x.kind !== 'passphrase' && x.kind !== 'passkey') throw new VaultDamagedError();
  if (!isText(x.salt) || !isText(x.iv) || !isText(x.data)) throw new VaultDamagedError();
  if (x.kind === 'passkey' && !isText(x.credentialId)) throw new VaultDamagedError();
}

function checkFile(file: VaultFile): void {
  if (!file || typeof file !== 'object') throw new VaultDamagedError();
  if ((file as { version: unknown }).version !== 1) throw new UnsupportedVaultError();
  if (!file.secret || typeof file.secret !== 'object' || !Array.isArray(file.wraps)) throw new VaultDamagedError();
  file.wraps.forEach(checkWrap);
}

/** A stored count must be at least the fixed count (a weaker file is refused) and not absurdly large. */
function checkIterations(iterations: unknown): number {
  if (
    typeof iterations !== 'number' ||
    !Number.isInteger(iterations) ||
    iterations < PBKDF2_ITERATIONS ||
    iterations > MAX_ITERATIONS
  ) {
    throw new VaultDamagedError();
  }
  return iterations;
}

function checkPrf(prfOutput: ArrayBuffer, failure: () => VaultError): void {
  if (!(prfOutput instanceof ArrayBuffer) || prfOutput.byteLength !== PRF_BYTES) throw failure();
}

/** `passphrase` must already be normalised. */
async function passphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const bytes = new TextEncoder().encode(passphrase);
  let base: CryptoKey;
  try {
    base = await subtle().importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
  } finally {
    bytes.fill(0);
  }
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
  const data = decode(w.data, WRAPPED_KEY_BYTES);
  try {
    return await subtle().unwrapKey('raw', data, wrappingKey, { name: 'AES-GCM', iv }, 'AES-GCM', true, DATA_KEY_USAGES);
  } catch (e) {
    if (e instanceof VaultError) throw e;
    throw failure();
  }
}

/** `passphrase` must already be checked and normalised. */
async function newPassphraseWrap(dataKey: CryptoKey, passphrase: string): Promise<WrappedKey> {
  const iterations = PBKDF2_ITERATIONS;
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

/** A new vault: a fresh random data key, the secret under it and one passphrase wrap. */
export async function createVault(apiKey: string, passphrase: string): Promise<{ file: VaultFile; dataKey: CryptoKey }> {
  const text = checkPassphrase(passphrase);
  const dataKey = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, DATA_KEY_USAGES);
  const file: VaultFile = {
    version: 1,
    secret: await encryptSecret(dataKey, apiKey),
    wraps: [await newPassphraseWrap(dataKey, text)],
    updated: now(),
  };
  return { file, dataKey };
}

/** Reads the API key. Throws VaultDamagedError if `dataKey` does not open the secret. */
export async function readSecret(file: VaultFile, dataKey: CryptoKey): Promise<string> {
  checkFile(file);
  const iv = decode(file.secret.iv, IV_BYTES);
  const data = decode(file.secret.data);
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt({ name: 'AES-GCM', iv }, dataKey, data);
  } catch (e) {
    if (e instanceof VaultError) throw e;
    throw new VaultDamagedError();
  }
  const bytes = new Uint8Array(plain);
  try {
    return new TextDecoder().decode(bytes);
  } finally {
    bytes.fill(0);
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
  const key = await passphraseKey(normalise(passphrase), salt, checkIterations(w.iterations));
  return confirmed(file, await unwrap(w, key, () => new WrongPassphraseError()));
}

export async function unlockWithPrf(file: VaultFile, prfOutput: ArrayBuffer, credentialId: string): Promise<CryptoKey> {
  checkFile(file);
  checkPrf(prfOutput, () => new WrongPasskeyError());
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
  checkPrf(prfOutput, () => new UnusablePasskeyError());
  await confirmed(file, dataKey);
  const salt = random(SALT_BYTES);
  const w: WrappedKey = { kind: 'passkey', ...(await wrap(dataKey, await passkeyKey(prfOutput, salt), salt)), credentialId };
  const others = file.wraps.filter((x) => !(x.kind === 'passkey' && x.credentialId === credentialId));
  return { ...file, wraps: [...others, w], updated: now() };
}

/**
 * Changes the passphrase and rotates the data key: a new random data key, the secret re-encrypted
 * under it and one new passphrase wrap. Passkey wraps are removed; they cannot be rewrapped without
 * each authenticator. Either copy of the current data key works.
 */
export async function changePassphrase(
  file: VaultFile,
  dataKey: CryptoKey,
  next: string,
): Promise<{ file: VaultFile; dataKey: CryptoKey }> {
  const text = checkPassphrase(next);
  const apiKey = await readSecret(file, dataKey);
  return createVault(apiKey, text);
}

/** Encrypts a new API key under the same data key, with a fresh IV. Works with either key copy. */
export async function replaceSecret(file: VaultFile, dataKey: CryptoKey, apiKey: string): Promise<VaultFile> {
  await confirmed(file, dataKey);
  return { ...file, secret: await encryptSecret(dataKey, apiKey), updated: now() };
}

/**
 * Checks a file from elsewhere (another device, through the writer's storage) without any key:
 * UnsupportedVaultError for an unknown version; VaultDamagedError for anything malformed, a
 * passphrase wrap below the iteration floor, or no passphrase wrap at all. Returns it typed.
 */
export function validateVaultFile(raw: unknown): VaultFile {
  const file = raw as VaultFile;
  checkFile(file);
  decode(file.secret.iv, IV_BYTES);
  if (decode(file.secret.data).length === 0) throw new VaultDamagedError();
  for (const w of file.wraps) {
    decode(w.salt, SALT_BYTES);
    decode(w.iv, IV_BYTES);
    decode(w.data, WRAPPED_KEY_BYTES);
    if (w.kind === 'passphrase') checkIterations(w.iterations);
  }
  if (!file.wraps.some((w) => w.kind === 'passphrase')) throw new VaultDamagedError();
  if (typeof file.updated !== 'string' || Number.isNaN(Date.parse(file.updated))) throw new VaultDamagedError();
  return file;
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
