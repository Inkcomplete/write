import { describe, expect, it, vi } from 'vitest';
import { PRF_INPUT, PasskeyCancelledError, PasskeyUnsupportedError, webAuthnAdapter } from './passkey';

const RAW_ID = new Uint8Array([1, 2, 3, 250, 251, 252]);
const RAW_ID_TEXT = 'AQID-vv8';
const PRF_OUT = new Uint8Array(32).fill(9).buffer;
const USER_ID = new Uint8Array(16).fill(3);
const OPTS = { userId: USER_ID, exclude: [] as string[] };

function credential(prf: AuthenticationExtensionsPRFOutputs | undefined) {
  return {
    rawId: RAW_ID.buffer,
    getClientExtensionResults: () => (prf ? { prf } : {}),
  } as unknown as PublicKeyCredential;
}

const isError = (v: unknown) => v instanceof Error || v instanceof DOMException;

function fakeCredentials(create: unknown, get?: unknown) {
  return {
    create: vi.fn(async (): Promise<Credential | null> => (isError(create) ? Promise.reject(create) : (create as Credential))),
    get: vi.fn(async (): Promise<Credential | null> => (isError(get) ? Promise.reject(get) : (get as Credential))),
  };
}

const prfOf = (c: ReturnType<typeof fakeCredentials>['get']) =>
  (c.mock.calls[0] as unknown as [CredentialRequestOptions])[0].publicKey!;

describe('WebAuthn passkey adapter', () => {
  it('creates a credential for this host with user verification required and the PRF extension', async () => {
    const creds = fakeCredentials(credential({ enabled: true, results: { first: PRF_OUT } }));
    const out = await webAuthnAdapter(creds, 'example.org').create(OPTS);
    const options = (creds.create.mock.calls[0] as unknown as [CredentialCreationOptions])[0].publicKey!;
    expect(options.rp).toEqual({ id: 'example.org', name: 'Inkcomplete' });
    expect(options.authenticatorSelection?.userVerification).toBe('required');
    expect(options.extensions?.prf).toEqual({ eval: { first: PRF_INPUT } });
    expect(options.pubKeyCredParams.map((p) => p.alg)).toEqual([-7, -257]);
    expect(options.user.id).toBe(USER_ID);
    expect(options.excludeCredentials).toEqual([]);
    expect(out).toEqual({ credentialId: RAW_ID_TEXT, prfOutput: PRF_OUT });
    expect(creds.get).not.toHaveBeenCalled();
  });

  it('passes the stable user handle and excludes the credentials the vault already has', async () => {
    const creds = fakeCredentials(credential({ enabled: true, results: { first: PRF_OUT } }));
    await webAuthnAdapter(creds, 'example.org').create({ userId: USER_ID, exclude: [RAW_ID_TEXT] });
    const options = (creds.create.mock.calls[0] as unknown as [CredentialCreationOptions])[0].publicKey!;
    expect(options.excludeCredentials?.map((c) => new Uint8Array(c.id as ArrayBuffer))).toEqual([RAW_ID]);
  });

  it('asks the passkey again for the PRF output when creation only reports it enabled', async () => {
    const creds = fakeCredentials(credential({ enabled: true }), credential({ results: { first: PRF_OUT } }));
    const out = await webAuthnAdapter(creds, 'example.org').create(OPTS);
    const get = prfOf(creds.get);
    expect(get.rpId).toBe('example.org');
    expect(get.userVerification).toBe('required');
    expect(get.allowCredentials?.map((c) => new Uint8Array(c.id as ArrayBuffer))).toEqual([RAW_ID]);
    expect(get.extensions?.prf).toEqual({ eval: { first: PRF_INPUT } });
    expect(out.prfOutput).toEqual(PRF_OUT);
  });

  it('refuses a passkey without PRF', async () => {
    const creds = fakeCredentials(credential({ enabled: false }));
    await expect(webAuthnAdapter(creds, 'example.org').create(OPTS)).rejects.toBeInstanceOf(PasskeyUnsupportedError);
    const none = fakeCredentials(credential({ enabled: true }), credential(undefined));
    await expect(webAuthnAdapter(none, 'example.org').create(OPTS)).rejects.toBeInstanceOf(PasskeyUnsupportedError);
  });

  it('hands over exactly the 32-byte PRF result and refuses any other length', async () => {
    const view = new Uint8Array(40).fill(7).subarray(4, 36);
    const creds = fakeCredentials(credential({ enabled: true, results: { first: view } }));
    const out = await webAuthnAdapter(creds, 'example.org').create(OPTS);
    expect(out.prfOutput.byteLength).toBe(32);
    expect(new Uint8Array(out.prfOutput)).toEqual(new Uint8Array(32).fill(7));
    for (const size of [0, 16, 64]) {
      const odd = fakeCredentials(null, credential({ results: { first: new ArrayBuffer(size) } }));
      await expect(webAuthnAdapter(odd, 'example.org').evaluate(['AQID'])).rejects.toBeInstanceOf(PasskeyUnsupportedError);
    }
  });

  it('evaluate asks only for the stored credential ids and returns which one answered', async () => {
    const creds = fakeCredentials(null, credential({ results: { first: PRF_OUT } }));
    const out = await webAuthnAdapter(creds, 'example.org').evaluate([RAW_ID_TEXT, 'BAUG']);
    const get = prfOf(creds.get);
    expect(get.allowCredentials?.map((c) => Array.from(new Uint8Array(c.id as ArrayBuffer)))).toEqual([
      Array.from(RAW_ID),
      [4, 5, 6],
    ]);
    expect(out).toEqual({ credentialId: RAW_ID_TEXT, prfOutput: PRF_OUT });
  });

  it('a cancelled or timed-out prompt is PasskeyCancelledError', async () => {
    const cancel = new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError');
    await expect(webAuthnAdapter(fakeCredentials(cancel), 'h').create(OPTS)).rejects.toBeInstanceOf(PasskeyCancelledError);
    await expect(webAuthnAdapter(fakeCredentials(null, cancel), 'h').evaluate(['AQID'])).rejects.toBeInstanceOf(
      PasskeyCancelledError,
    );
    const abort = new DOMException('aborted', 'AbortError');
    await expect(webAuthnAdapter(fakeCredentials(abort), 'h').create(OPTS)).rejects.toBeInstanceOf(PasskeyCancelledError);
  });

  it('supported() needs WebAuthn and the PRF client capability', async () => {
    const creds = fakeCredentials(null);
    expect(await webAuthnAdapter(creds, 'h', undefined).supported()).toBe(false);
    const pkc = (caps: Record<string, boolean>) => ({ getClientCapabilities: async () => caps });
    expect(await webAuthnAdapter(creds, 'h', pkc({ 'extension:prf': true })).supported()).toBe(true);
    expect(await webAuthnAdapter(creds, 'h', pkc({ 'extension:prf': false })).supported()).toBe(false);
    expect(await webAuthnAdapter(creds, 'h', {}).supported()).toBe(false);
    const broken = { getClientCapabilities: async () => Promise.reject(new Error('no')) };
    expect(await webAuthnAdapter(creds, 'h', broken).supported()).toBe(false);
  });
});
