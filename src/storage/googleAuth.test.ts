import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleAuth, GoogleAuthRequiredError, GIS_SCRIPT_URL, GOOGLE_SIGN_IN_STORAGE_KEY, type GisApi, type GisTokenResponse } from './googleAuth';
import type { SignInStorage } from './tabStorage';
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

function setup(clientId = 'client-id', storage?: SignInStorage | null) {
  const fake = makeFake();
  const loadScript = vi.fn(async () => fake.api);
  const auth = storage === undefined ? new GoogleAuth(clientId, loadScript) : new GoogleAuth(clientId, loadScript, storage);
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

  it('hasToken reports a usable token without asking Google for anything', async () => {
    vi.useFakeTimers();
    const { auth, fake } = setup();
    expect(auth.hasToken()).toBe(false);
    expect(fake.requests).toHaveLength(0);
    await auth.getToken(true);
    expect(auth.hasToken()).toBe(true);
    vi.advanceTimersByTime(3600_000 - 59_000);
    expect(auth.hasToken()).toBe(false);
    expect(fake.requests).toHaveLength(1);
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
    await expect(auth.getToken(false)).resolves.toBe('second');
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

  it('never writes the token to localStorage, a cookie or IndexedDB (only to the tab\'s sessionStorage), nor into error messages', async () => {
    const idbOpen = vi.fn();
    vi.stubGlobal('indexedDB', { open: idbOpen });
    const { auth, fake } = setup();
    await auth.getToken(true);
    expect(Object.keys(localStorage)).toEqual([]);
    expect(document.cookie).toBe('');
    expect(Object.keys(sessionStorage)).toEqual(['inkcomplete.gdrive.signin']);
    expect(idbOpen).not.toHaveBeenCalled();
    vi.unstubAllGlobals();

    // Failure paths: even a response carrying a token must not leak it into the error.
    const bad = setup('client-id', null);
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

  it('accepts a token with drive.file and treats a missing drive.file as AuthRequiredError', async () => {
    const { auth, fake } = setup();
    fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_FILE }));
    await expect(auth.getToken(true)).resolves.toBe(SECRET);

    const other = setup('client-id', null); // another tab: nothing is kept for it
    other.fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_APPDATA }));
    await expect(other.auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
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

// Decided by the owner on 8 December 2026: the Google Drive sign-in is kept for the tab. The token
// here is the test's own made-up text; none is real.
describe('the sign-in kept for the tab (sessionStorage)', () => {
  const KEY = 'inkcomplete.gdrive.signin';
  const storedText = () => sessionStorage.getItem(KEY);
  const stored = () => JSON.parse(storedText()!) as Record<string, unknown>;
  const value = (over: Record<string, unknown> = {}) =>
    JSON.stringify({ v: 1, clientId: 'client-id', asked: BOTH, granted: BOTH, accessToken: SECRET, expiry: Date.now() + 3600_000, ...over });

  /** A Storage of its own, as one tab has. */
  function tabStorage(initial: Record<string, string> = {}): SignInStorage & { data: Map<string, string> } {
    const data = new Map(Object.entries(initial));
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    };
  }

  /** A browser that refuses every use of storage (private modes, storage switched off, no room). */
  function brokenStorage(): SignInStorage {
    const refuse = () => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    };
    return { getItem: refuse, setItem: refuse, removeItem: refuse };
  }

  function watchConsole() {
    const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
    const spies = methods.map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    return () => spies.flatMap((spy) => spy.mock.calls);
  }

  it('stores one key holding the version, the client id, the scopes, the access token and when it ends, and nothing else', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { auth } = setup();
    await auth.getToken(true);
    expect(GOOGLE_SIGN_IN_STORAGE_KEY).toBe(KEY);
    expect(Object.keys(sessionStorage)).toEqual([KEY]);
    expect(stored()).toEqual({ v: 1, clientId: 'client-id', asked: BOTH, granted: BOTH, accessToken: SECRET, expiry: 1_000_000 + 3600_000 });
    expect(Object.keys(localStorage)).toEqual([]);
    expect(document.cookie).toBe('');
  });

  it('a reload within the hour keeps the sign-in: the stored token is used, Google is not asked and its script is not even loaded', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    await setup().auth.getToken(true);

    vi.setSystemTime(1_000_000 + 30 * 60_000);
    const reloaded = setup();
    expect(reloaded.auth.hasToken()).toBe(true);
    expect(await reloaded.auth.getToken(false)).toBe(SECRET);
    expect(await reloaded.auth.getToken(true)).toBe(SECRET);
    expect(reloaded.fake.requests).toEqual([]);
    expect(reloaded.fake.configs).toEqual([]);
    expect(reloaded.loadScript).not.toHaveBeenCalled();

    // It still ends when Google said it would, counted from the first sign-in, not from the reload.
    vi.setSystemTime(1_000_000 + 3600_000 - 61_000);
    expect(await reloaded.auth.getToken(false)).toBe(SECRET);
    vi.setSystemTime(1_000_000 + 3600_000 - 59_000);
    expect(reloaded.auth.hasToken()).toBe(false);
  });

  it('a reload after the hour: the stored token is removed and Google is asked, as on a page that never signed in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    await setup().auth.getToken(true);

    vi.setSystemTime(1_000_000 + 3600_000 - 59_000);
    const reloaded = setup();
    expect(storedText()).toBeNull();
    expect(reloaded.auth.hasToken()).toBe(false);
    reloaded.fake.setRespond((_r, _cb, err) => err({ type: 'popup_failed_to_open' }));
    await expect(reloaded.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(reloaded.fake.requests).toHaveLength(1);
    expect(storedText()).toBeNull();
  });

  it('a token that ends while the tab stays open is removed from storage when it is next needed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const { auth, fake } = setup();
    await auth.getToken(true);
    vi.setSystemTime(1_000_000 + 3600_000);
    fake.setRespond((_r, _cb, err) => err({ type: 'popup_failed_to_open' }));
    await expect(auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(storedText()).toBeNull();
    expect(auth.hasToken()).toBe(false);
  });

  it('invalidate() (Drive answered 401) removes it from storage, so a reload does not bring the refused token back', async () => {
    const { auth } = setup();
    await auth.getToken(true);
    expect(storedText()).not.toBeNull();
    auth.invalidate();
    expect(storedText()).toBeNull();
    expect(Object.keys(sessionStorage)).toEqual([]);
    const reloaded = setup();
    expect(reloaded.auth.hasToken()).toBe(false);
  });

  it('a new sign-in (perhaps another account) replaces what was stored', async () => {
    const { auth, fake } = setup();
    await auth.getToken(true);
    auth.invalidate();
    fake.setRespond((_r, cb) => cb({ access_token: 'ya29.fake-second-account', expires_in: 3599, scope: BOTH }));
    await auth.getToken(true);
    expect(stored().accessToken).toBe('ya29.fake-second-account');
    expect(storedText()).not.toContain(SECRET);
  });

  it('a sign-in Google does not grant leaves nothing stored', async () => {
    const { auth, fake } = setup();
    fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_APPDATA }));
    await expect(auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(storedText()).toBeNull();
  });

  it('a token granted drive.file alone is kept, as it is accepted', async () => {
    const { auth, fake } = setup();
    fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: DRIVE_FILE }));
    await auth.getToken(true);
    const reloaded = setup();
    expect(await reloaded.auth.getToken(false)).toBe(SECRET);
    expect(reloaded.fake.requests).toEqual([]);
  });

  it.each([
    ['for another client id', () => value({ clientId: 'another-app' })],
    ['asked for with other scopes', () => value({ asked: DRIVE_FILE })],
    ['granted less than drive.file', () => value({ granted: DRIVE_APPDATA })],
    ['granted nothing', () => value({ granted: '' })],
    ['without its granted scopes', () => value({ granted: undefined })],
    ['of another version', () => value({ v: 2 })],
    ['past its end', () => value({ expiry: Date.now() - 1 })],
    ['within a minute of its end', () => value({ expiry: Date.now() + 59_000 })],
    ['with an end that is not a number', () => value({ expiry: '9999999999999' })],
    ['with an end no Google token has', () => value({ expiry: Date.now() + 7 * 24 * 3600_000 })],
    ['with no token', () => value({ accessToken: undefined })],
    ['with an empty token', () => value({ accessToken: '' })],
    ['with a token that is not text', () => value({ accessToken: { a: 1 } })],
    ['not JSON', () => SECRET],
    ['null', () => 'null'],
  ])('a stored value %s is ignored and removed, and Google is asked as before', async (_what, make) => {
    sessionStorage.setItem(KEY, make());
    const s = setup();
    expect(storedText()).toBeNull();
    expect(s.auth.hasToken()).toBe(false);
    s.fake.setRespond((_r, cb) => cb({ access_token: 'ya29.fake-fresh', expires_in: '3600', scope: BOTH }));
    expect(await s.auth.getToken(true)).toBe('ya29.fake-fresh');
    expect(s.fake.requests).toHaveLength(1);
  });

  it('a copy of Inkcomplete without a client id removes a stored sign-in and uses none', async () => {
    sessionStorage.setItem(KEY, value({ clientId: '' }));
    const s = setup('');
    expect(storedText()).toBeNull();
    expect(s.auth.hasToken()).toBe(false);
    await expect(s.auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it.each([
    ['throws on every use', () => brokenStorage()],
    ['is not there', () => null],
  ])('storage that %s: the sign-in works from memory alone, as before, and nothing is said', async (_what, make) => {
    const said = watchConsole();
    const s = setup('client-id', make());
    expect(await s.auth.getToken(true)).toBe(SECRET);
    expect(s.auth.hasToken()).toBe(true);
    expect(await s.auth.getToken(false)).toBe(SECRET);
    expect(s.fake.requests).toHaveLength(1);
    expect(storedText()).toBeNull();

    // A reload has nothing: Google is asked again, as before the change.
    const reloaded = setup('client-id', make());
    expect(reloaded.auth.hasToken()).toBe(false);
    await reloaded.auth.getToken(false);
    expect(reloaded.fake.requests).toHaveLength(1);

    s.auth.invalidate();
    expect(s.auth.hasToken()).toBe(false);
    expect(said()).toEqual([]);
  });

  it('a browser whose sessionStorage cannot even be reached behaves as memory only', async () => {
    const said = watchConsole();
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    const s = setup();
    expect(await s.auth.getToken(true)).toBe(SECRET);
    expect(s.auth.hasToken()).toBe(true);
    s.auth.invalidate();
    expect(s.auth.hasToken()).toBe(false);
    expect(said()).toEqual([]);
  });

  it('storage with no room left: the token stays in memory and an older stored token does not stay behind', async () => {
    const storage = tabStorage();
    const s = setup('client-id', storage);
    storage.data.set(KEY, value({ accessToken: 'ya29.fake-older' }));
    storage.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    expect(await s.auth.getToken(true)).toBe(SECRET);
    expect(s.auth.hasToken()).toBe(true);
    expect(storage.data.has(KEY)).toBe(false);
  });

  it('a duplicated tab shares the same token while it lasts; a 401 in one clears only its own storage, and that tab asks Google again', async () => {
    const tabA = tabStorage();
    const first = setup('client-id', tabA);
    await first.auth.getToken(true);
    const tabB = tabStorage(Object.fromEntries(tabA.data)); // the browser copies sessionStorage into the duplicate

    const a = setup('client-id', tabA); // both pages load
    const b = setup('client-id', tabB);
    expect(await a.auth.getToken(false)).toBe(SECRET);
    expect(await b.auth.getToken(false)).toBe(SECRET);
    expect(a.fake.requests).toEqual([]);
    expect(b.fake.requests).toEqual([]);

    b.auth.invalidate(); // Drive answered 401 in tab B
    expect(tabB.data.has(KEY)).toBe(false);
    expect(tabA.data.has(KEY)).toBe(true);
    expect(a.auth.hasToken()).toBe(true);
    expect(b.auth.hasToken()).toBe(false);

    // Tab B falls back to the warning and the button: Google is asked once per pass, never in a loop.
    b.fake.setRespond((_r, _cb, err) => err({ type: 'popup_failed_to_open' }));
    await expect(b.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(b.fake.requests).toHaveLength(1);
    expect(tabB.data.has(KEY)).toBe(false);
    b.fake.setRespond((_r, cb) => cb({ access_token: 'ya29.fake-tab-b', expires_in: '3600', scope: BOTH }));
    expect(await b.auth.getToken(true)).toBe('ya29.fake-tab-b');
    expect(await a.auth.getToken(false)).toBe(SECRET);
  });

  it('no token is ever written to the console, and no error carries one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const said = watchConsole();
    const errors: unknown[] = [];
    const first = setup();
    await first.auth.getToken(true);
    const reloaded = setup();
    await reloaded.auth.getToken(false);
    reloaded.auth.invalidate();
    reloaded.fake.setRespond((_r, cb) => cb({ access_token: SECRET, expires_in: '3600', scope: '' }));
    errors.push(await reloaded.auth.getToken(false).catch((e: unknown) => e));
    sessionStorage.setItem(KEY, value({ clientId: 'another-app' }));
    setup();
    sessionStorage.setItem(KEY, value({ expiry: 5 }));
    setup();
    const broken = setup('client-id', brokenStorage());
    await broken.auth.getToken(true);
    broken.auth.invalidate();

    expect(errors).toHaveLength(1);
    const text = (v: unknown) => (v instanceof Error ? `${v.name} ${v.message} ${v.stack ?? ''} ${JSON.stringify(v)}` : JSON.stringify(v));
    const everything = said().flat().map(text).concat(errors.map(text)).join('\n');
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toMatch(/ya29\./);
    expect(said()).toEqual([]);
  });
});

// "Sign out in this tab" (owner, 9 December 2026): the writer forgets the Google Drive sign-in held
// by this tab on purpose. Nothing is revoked at Google and no request is made.
describe('signOut(): "Sign out in this tab"', () => {
  const FAKE = 'ya29.fake-token-for-tests';
  const KEY = 'inkcomplete.gdrive.signin';

  function signedIn() {
    const s = setup();
    s.fake.setRespond((_r, cb) => cb({ access_token: FAKE, expires_in: '3600', scope: BOTH }));
    return s;
  }

  it('forgets the token in memory and the stored record; nothing is asked of Google, revoked or fetched', async () => {
    const { auth, fake, loadScript } = signedIn();
    expect(await auth.getToken(true)).toBe(FAKE);
    expect(sessionStorage.getItem(KEY)).toContain(FAKE);
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no request may be made after signing out')));
    vi.stubGlobal('fetch', fetchSpy);
    const asked = fake.requests.length;

    auth.signOut();

    expect(auth.hasToken()).toBe(false);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    // The token was still good for most of an hour: a quiet request must not get it back.
    const error = await auth.getToken(false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthRequiredError);
    expect(fake.requests).toHaveLength(asked);
    expect(fake.revoked).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(loadScript).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('an answer from Google already on its way when the writer signs out is not kept', async () => {
    const { auth, fake } = signedIn();
    let answer: (() => void) | null = null;
    fake.setRespond((_r, cb) => {
      answer = () => cb({ access_token: FAKE, expires_in: '3600', scope: BOTH });
    });
    const pending = auth.getToken(false);
    await vi.waitFor(() => expect(answer).not.toBeNull());

    auth.signOut();
    answer!();

    await expect(pending).rejects.toBeInstanceOf(AuthRequiredError);
    expect(auth.hasToken()).toBe(false);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(fake.requests).toHaveLength(1); // the one already asked; no new quiet request
  });

  it('a reload stays signed out without asking Google; the next click signs in as usual', async () => {
    const first = signedIn();
    await first.auth.getToken(true);
    first.auth.signOut();

    const reloaded = signedIn();
    expect(reloaded.auth.hasToken()).toBe(false);
    await expect(reloaded.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(reloaded.loadScript).not.toHaveBeenCalled();
    expect(reloaded.fake.requests).toEqual([]);
    expect(Object.values(sessionStorage).join(' ')).not.toContain(FAKE);

    expect(await reloaded.auth.getToken(true)).toBe(FAKE);
    expect(reloaded.auth.hasToken()).toBe(true);
    expect(sessionStorage.getItem(KEY)).toContain(FAKE);
    // Signed in again: a quiet request works once more after the token is refused.
    reloaded.auth.invalidate();
    expect(await reloaded.auth.getToken(false)).toBe(FAKE);
  });

  it('tells who listens when the sign-in held here starts and ends', async () => {
    const { auth } = signedIn();
    const heard = vi.fn();
    const stop = auth.subscribe(heard);
    await auth.getToken(true);
    expect(heard).toHaveBeenCalled();
    heard.mockClear();
    auth.signOut();
    expect(heard).toHaveBeenCalled();
    stop();
    heard.mockClear();
    await auth.getToken(true);
    expect(heard).not.toHaveBeenCalled();
  });
});
