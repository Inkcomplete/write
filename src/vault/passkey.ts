// The WebAuthn side of passkey unlock, behind a small interface so the vault can be tested with a fake.
//
// A passkey unlocks the API key through the PRF extension: the authenticator turns a fixed input
// into 32 secret bytes that only it can produce, and the vault derives a wrapping key from them.
// There is no server, so the challenge is random and never checked; the passkey is used only for
// its PRF output, never to prove who the writer is.

export interface PasskeyResult {
  /** base64url of the credential's raw id */
  credentialId: string;
  prfOutput: ArrayBuffer;
}

export interface CreateOptions {
  userId: Uint8Array<ArrayBuffer>;
  exclude: string[];
}

export interface PasskeyAdapter {
  /** WebAuthn and the PRF extension are available. */
  supported(): Promise<boolean>;
  /**
   * Creates a passkey and returns its PRF output. `userId` is the same for every passkey made on
   * this device, so a password manager replaces an older entry; `exclude` lists credential ids the
   * vault already has, which the authenticator then refuses to duplicate.
   */
  create(options: CreateOptions): Promise<PasskeyResult>;
  /** Asks for one of the given passkeys and returns the PRF output of the one used. */
  evaluate(credentialIds: string[]): Promise<PasskeyResult>;
}

export class PasskeyCancelledError extends Error {
  constructor() {
    super('The passkey prompt was closed.');
    this.name = 'PasskeyCancelledError';
  }
}
export class PasskeyUnsupportedError extends Error {
  constructor() {
    super('This passkey cannot unlock the API key.');
    this.name = 'PasskeyUnsupportedError';
  }
}
export class PasskeyFailedError extends Error {
  constructor() {
    super('The passkey could not be used.');
    this.name = 'PasskeyFailedError';
  }
}

/** The fixed PRF input. The browser hashes it with a WebAuthn-specific prefix before the authenticator sees it. */
export const PRF_INPUT = new TextEncoder().encode('inkcomplete vault passkey prf v1');
const TIMEOUT_MS = 120_000;
/** WebAuthn PRF outputs are 32 bytes; the vault refuses anything else. */
const PRF_BYTES = 32;

function encode(bytes: ArrayBuffer): string {
  let text = '';
  for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(text: string): ArrayBuffer {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

type Credentials = Pick<CredentialsContainer, 'create' | 'get'>;
type PublicKeyCredentialStatic = { getClientCapabilities?: () => Promise<Record<string, boolean | undefined>> };

/** Maps browser errors to ours; never passes on the browser's message. */
async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof PasskeyUnsupportedError) throw e;
    const name = (e as { name?: unknown })?.name;
    if (name === 'NotAllowedError' || name === 'AbortError') throw new PasskeyCancelledError();
    throw new PasskeyFailedError();
  }
}

/** The PRF output as its own 32-byte buffer, or null if there is none or it has another length. */
function prfResult(credential: Credential | null): ArrayBuffer | null {
  const first = (credential as PublicKeyCredential | null)?.getClientExtensionResults().prf?.results?.first;
  if (!first) return null;
  const bytes =
    first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
  return bytes.byteLength === PRF_BYTES ? bytes.slice().buffer : null;
}

export function webAuthnAdapter(
  credentials: Credentials,
  rpId: string,
  pkc: PublicKeyCredentialStatic | undefined = (globalThis as { PublicKeyCredential?: PublicKeyCredentialStatic })
    .PublicKeyCredential,
): PasskeyAdapter {
  const assert = async (ids: string[]): Promise<PasskeyResult> => {
    const credential = (await credentials.get({
      publicKey: {
        challenge: random(32),
        rpId,
        allowCredentials: ids.map((id) => ({ type: 'public-key', id: decode(id) })),
        userVerification: 'required',
        timeout: TIMEOUT_MS,
        extensions: { prf: { eval: { first: PRF_INPUT } } },
      },
    })) as PublicKeyCredential | null;
    const prfOutput = prfResult(credential);
    if (!credential || !prfOutput) throw new PasskeyUnsupportedError();
    return { credentialId: encode(credential.rawId), prfOutput };
  };

  return {
    async supported() {
      if (!pkc?.getClientCapabilities) return false;
      try {
        return (await pkc.getClientCapabilities())['extension:prf'] === true;
      } catch {
        return false;
      }
    },
    create: ({ userId, exclude }) =>
      call(async () => {
        const credential = (await credentials.create({
          publicKey: {
            rp: { id: rpId, name: 'Inkcomplete' },
            user: { id: userId, name: 'Inkcomplete', displayName: 'Inkcomplete API key' },
            excludeCredentials: exclude.map((id) => ({ type: 'public-key', id: decode(id) })),
            challenge: random(32),
            pubKeyCredParams: [
              { type: 'public-key', alg: -7 },
              { type: 'public-key', alg: -257 },
            ],
            authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
            timeout: TIMEOUT_MS,
            // Some authenticators answer the PRF at creation; the others only say whether it is enabled.
            extensions: { prf: { eval: { first: PRF_INPUT } } },
          },
        })) as PublicKeyCredential | null;
        if (!credential) throw new PasskeyFailedError();
        const prf = credential.getClientExtensionResults().prf;
        if (!prf || prf.enabled === false) throw new PasskeyUnsupportedError();
        const prfOutput = prfResult(credential);
        if (prfOutput) return { credentialId: encode(credential.rawId), prfOutput };
        return assert([encode(credential.rawId)]);
      }),
    evaluate: (ids) => call(() => assert(ids)),
  };
}

/** The adapter for this page: relying party is the page's host. */
export function browserPasskeys(): PasskeyAdapter {
  const credentials: Credentials = navigator.credentials ?? {
    create: () => Promise.reject(new PasskeyFailedError()),
    get: () => Promise.reject(new PasskeyFailedError()),
  };
  return webAuthnAdapter(credentials, location.hostname);
}
