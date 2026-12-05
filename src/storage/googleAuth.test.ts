import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleAuth, GoogleAuthRequiredError, GIS_SCRIPT_URL, type GisApi, type GisTokenResponse } from './googleAuth';
import { AuthRequiredError, OfflineError } from './types';

const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_APPDATA = 'https://www.googleapis.com/auth/drive.appdata';
const BOTH = `${DRIVE_FILE} ${DRIVE_APPDATA}`;
const SECRET = 'ya29.super-secret-token';

interface Request {
  prompt: string | undefined;
}

function makeFake() {
  const requests: Request[] = [];
  const configs: Array<{ client_id: string; scope: string }> = [];
  const revoked: string[] = [];
  let respond: (r: Request, cb: (t: GisTokenResponse) => void, err: (e: { type: string }) => void) => void = (
    _r,
    cb,
  ) => cb({ access_token: SECRET, expires_in: '3600', scope: BOTH });
  const api: GisApi = {
    initTokenClient(config) {
      configs.push({ client_id: config.client_id, scope: config.scope });
      return {
        requestAccessToken(overrides) {
          const r = { prompt: overrides?.prompt };
          requests.push(r);
          respond(r, config.callback, config.error_callback);
        },
      };
    },
    hasGrantedAllScopes: (resp, ...scopes) => scopes.every((s) => (resp.scope ?? '').split(' ').includes(s)),
    revoke: (token, done) => {
      revoked.push(token);
      done?.();
    },
  };
  return {
    api,
    requests,
    configs,
    revoked,
    setRespond: (fn: typeof respond) => (respond = fn),
  };
}

function setup(clientId = 'client-id') {
  const fake = makeFake();
  const loadScript = vi.fn(async () => fake.api);
  const auth = new GoogleAuth(clientId, loadScript);
  return { fake, loadScript, auth };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('GoogleAuth', () => {
  it('loads the Google script only on the first getToken, once', async () => {
    const { auth, loadScript } = setup();
    expect(loadScript).not.toHaveBeenCalled();
    await auth.getToken(true);
    auth.invalidate();
    await auth.getToken(false);
    expect(loadScript).toHaveBeenCalledTimes(1);
  });

  it('preload loads the script only, once, asking Google for nothing', async () => {
    const { auth, loadScript, fake } = setup();
    await auth.preload();
    await auth.preload();
    expect(loadScript).toHaveBeenCalledTimes(1);
    expect(fake.configs).toEqual([]);
    expect(fake.requests).toEqual([]);
  });

  it('preload swallows a failure, and does nothing without a client id', async () => {
    const failing = new GoogleAuth('client-id', vi.fn(async () => Promise.reject(new OfflineError('down'))));
    await expect(failing.preload()).resolves.toBeUndefined();
    const { auth, loadScript } = setup('');
    await auth.preload();
    expect(loadScript).not.toHaveBeenCalled();
  });

  it('once the script is loaded, getToken(true) opens Google\'s window synchronously, inside the click', async () => {
    const { auth, fake } = setup();
    fake.setRespond(() => {}); // the window stays open
    await auth.preload();
    void auth.getToken(true);
    // No await between the call and requestAccessToken: the user gesture is still live.
    expect(fake.requests).toHaveLength(1);
  });

  it('requests exactly the drive.file and drive.appdata scopes', async () => {
    const { auth, fake } = setup();
    await auth.getToken(true);
    expect(fake.configs).toEqual([{ client_id: 'client-id', scope: BOTH }]);
  });

  it('returns the cached token until 60 s before expiry', async () => {
    vi.useFakeTimers();
    const { auth, fake } = setup();
    expect(await auth.getToken(true)).toBe(SECRET);
    vi.advanceTimersByTime(3600_000 - 61_000);
    await auth.getToken(false);
    expect(fake.requests).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    await auth.getToken(false);
    expect(fake.requests).toHaveLength(2);
  });

  it('getToken(false) refreshes silently (prompt "") and throws AuthRequiredError if Google needs interaction', async () => {
    const { auth, fake } = setup();
    await auth.getToken(false);
    expect(fake.requests[0]).toEqual({ prompt: '' });
    auth.invalidate();
    fake.setRespond((_r, cb) => cb({ error: 'interaction_required' } as GisTokenResponse));
    await expect(auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it('getToken(true) also uses prompt "", and consent is used only after a response that lacked drive.file', async () => {
    const { auth, fake } = setup();
    await auth.getToken(true);
    expect(fake.requests[0]).toEqual({ prompt: '' });
    auth.invalidate();
    fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_APPDATA }));
    await expect(auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
    fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: BOTH }));
    await auth.getToken(true);
    expect(fake.requests.map((r) => r.prompt)).toEqual(['', '', 'consent']);
    auth.invalidate();
    await auth.getToken(true);
    expect(fake.requests[3]).toEqual({ prompt: '' });
  });

  it('an interactive call joining a failing non-interactive request starts its own request', async () => {
    const { auth, fake } = setup();
    let n = 0;
    fake.setRespond((_r, cb, err) => {
      n += 1;
      if (n === 1) err({ type: 'popup_failed_to_open' });
      else cb({ access_token: SECRET, expires_in: '3600', scope: BOTH });
    });
    const silent = auth.getToken(false);
    const interactive = auth.getToken(true);
    await expect(silent).rejects.toBeInstanceOf(AuthRequiredError);
    await expect(interactive).resolves.toBe(SECRET);
    expect(fake.requests).toHaveLength(2);
  });

  it('keeps Google\'s error type as reason on the AuthRequiredError', async () => {
    const { auth, fake } = setup();
    fake.setRespond((_r, _cb, err) => err({ type: 'popup_failed_to_open' }));
    const e = await auth.getToken(false).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GoogleAuthRequiredError);
    expect((e as GoogleAuthRequiredError).reason).toBe('popup_failed_to_open');
  });

  it('a response arriving after invalidate() is not cached, and a later getToken asks again', async () => {
    const { auth, fake } = setup();
    let pending: ((t: GisTokenResponse) => void) | undefined;
    fake.setRespond((_r, cb) => {
      if (!pending) pending = cb;
      else cb({ access_token: 'second', expires_in: '3600', scope: BOTH });
    });
    const first = auth.getToken(true);
    await vi.waitFor(() => expect(pending).toBeDefined());
    auth.invalidate();
    const second = auth.getToken(true);
    pending!({ access_token: 'stale', expires_in: '3600', scope: BOTH });
    await expect(first).rejects.toBeInstanceOf(AuthRequiredError);
    await expect(second).resolves.toBe('second');
    expect(auth.expiresAt()).not.toBeNull();
  });

  it('expiresAt is null without a token and the expiry time with one', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { auth } = setup();
    expect(auth.expiresAt()).toBeNull();
    await auth.getToken(true);
    expect(auth.expiresAt()).toBe(1_000_000 + 3600_000);
    auth.invalidate();
    expect(auth.expiresAt()).toBeNull();
  });

  it('signOut clears the token first and resolves after 5 s if Google never calls back', async () => {
    vi.useFakeTimers();
    const { auth, fake } = setup();
    await auth.getToken(true);
    fake.api.revoke = () => undefined;
    const done = vi.fn();
    const p = auth.signOut().then(done);
    expect(auth.expiresAt()).toBeNull();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await p;
    expect(done).toHaveBeenCalled();
  });

  it('invalidate() forces the next getToken to fetch a new token', async () => {
    const { auth, fake } = setup();
    await auth.getToken(true);
    auth.invalidate();
    await auth.getToken(false);
    expect(fake.requests).toHaveLength(2);
  });

  it('a closed or blocked popup throws AuthRequiredError', async () => {
    for (const type of ['popup_closed', 'popup_failed_to_open']) {
      const { auth, fake } = setup();
      fake.setRespond((_r, _cb, err) => err({ type }));
      await expect(auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
    }
  });

  it('isConfigured is false for an empty client id and getToken then throws AuthRequiredError', async () => {
    const { auth, loadScript } = setup('');
    expect(auth.isConfigured()).toBe(false);
    await expect(auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(loadScript).not.toHaveBeenCalled();
    expect(setup('x').auth.isConfigured()).toBe(true);
  });

  it('never writes the token to localStorage, sessionStorage or IndexedDB, nor into error messages', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const idbOpen = vi.fn();
    vi.stubGlobal('indexedDB', { open: idbOpen });
    const { auth, fake } = setup();
    await auth.getToken(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(SECRET);
    expect(idbOpen).not.toHaveBeenCalled();
    vi.unstubAllGlobals();

    // Failure paths: even a response carrying a token must not leak it into the error.
    const bad = setup();
    bad.fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: '' }));
    const err = await bad.auth.getToken(true).catch((e: Error) => e);
    expect(err).toBeInstanceOf(AuthRequiredError);
    expect((err as Error).message).not.toContain(SECRET);
    expect(fake.revoked).toEqual([]);
  });

  it('two simultaneous getToken calls share one request to Google', async () => {
    const { auth, fake, loadScript } = setup();
    const [a, b] = await Promise.all([auth.getToken(true), auth.getToken(false)]);
    expect(a).toBe(b);
    expect(fake.requests).toHaveLength(1);
    expect(loadScript).toHaveBeenCalledTimes(1);
  });

  it('exposes granted scopes and treats a missing drive.file as AuthRequiredError', async () => {
    const { auth, fake } = setup();
    expect(auth.grantedScopes()).toEqual([]);
    fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_FILE }));
    await auth.getToken(true);
    expect(auth.grantedScopes()).toEqual([DRIVE_FILE]);

    const other = setup();
    other.fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_APPDATA }));
    await expect(other.auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(other.auth.grantedScopes()).toEqual([]);
  });

  it('signOut revokes the token and clears it', async () => {
    const { auth, fake } = setup();
    await auth.getToken(true);
    await auth.signOut();
    expect(fake.revoked).toEqual([SECRET]);
    await auth.getToken(false);
    expect(fake.requests).toHaveLength(2);
  });

  it('a script that fails to load throws OfflineError, and a later call retries the load', async () => {
    const fake = makeFake();
    const loadScript = vi
      .fn<() => Promise<GisApi>>()
      .mockRejectedValueOnce(new OfflineError('x'))
      .mockResolvedValue(fake.api);
    const auth = new GoogleAuth('id', loadScript);
    await expect(auth.getToken(true)).rejects.toBeInstanceOf(OfflineError);
    await expect(auth.getToken(true)).resolves.toBe(SECRET);
  });

  it('the default loader injects only the accounts.google.com script and maps a load error to OfflineError', async () => {
    const appended: HTMLScriptElement[] = [];
    vi.spyOn(document.head, 'appendChild').mockImplementation((node) => {
      const s = node as HTMLScriptElement;
      appended.push(s);
      queueMicrotask(() => s.onerror?.(new Event('error')));
      return node;
    });
    const auth = new GoogleAuth('id');
    await expect(auth.getToken(true)).rejects.toBeInstanceOf(OfflineError);
    expect(appended).toHaveLength(1);
    expect(appended[0]!.src).toBe(GIS_SCRIPT_URL);
    expect(GIS_SCRIPT_URL).toBe('https://accounts.google.com/gsi/client');
  });
});
