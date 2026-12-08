import { afterEach, describe, expect, it, vi } from 'vitest';
import { MicrosoftAuth, MicrosoftAuthRequiredError, SIGN_IN_STORAGE_KEY, type AuthMessage, type SignInStorage } from './microsoftAuth';
import { APP_SCOPES, LOGIN, fakeGraph, type FakeGraph } from './testing/fakeGraph';
import { AuthRequiredError, OfflineError } from './types';

const REDIRECT = 'https://inkcomplete.github.io/write/auth.html';

interface FakeWindow {
  opened: string;
  closed: boolean;
  close(): void;
  location: { href: string };
}

function setup(graph: FakeGraph = fakeGraph(), clientId = 'test', storage?: SignInStorage | null) {
  const windows: FakeWindow[] = [];
  const frames: Array<{ url: string; removed: boolean }> = [];
  let handler: ((m: AuthMessage) => void) | null = null;
  let blockWindows = false;
  const auth = new MicrosoftAuth(clientId, REDIRECT, {
    fetch: graph.fetch,
    openWindow: (url) => {
      if (blockWindows) return null;
      const win: FakeWindow = {
        opened: url,
        closed: false,
        close() {
          win.closed = true;
        },
        location: { href: url },
      };
      windows.push(win);
      return win;
    },
    openFrame: (url) => {
      const frame = { url, removed: false };
      frames.push(frame);
      // The hidden frame loads the sign-in page, which redirects to auth.html at once.
      queueMicrotask(() => {
        if (!frame.removed) deliver(graph.authorize(url));
      });
      return { remove: () => void (frame.removed = true) };
    },
    listen: (h) => {
      handler = h;
      return () => {
        handler = null;
      };
    },
    ...(storage === undefined ? {} : { storage }),
  });
  /** What auth.html posts back for a redirect to `location`. */
  function deliver(location: string) {
    const p = new URL(location).searchParams;
    handler?.({ type: 'inkcomplete-auth', code: p.get('code'), state: p.get('state'), error: p.get('error') });
  }
  /** The writer finishes the sign-in page in the newest window. */
  async function finishSignIn() {
    const win = windows.at(-1)!;
    await vi.waitFor(() => expect(win.location.href).toMatch(/^https:\/\/login/));
    deliver(graph.authorize(win.location.href));
  }
  return {
    graph,
    auth,
    windows,
    frames,
    deliver,
    finishSignIn,
    block: (value: boolean) => (blockWindows = value),
    listening: () => handler !== null,
  };
}

async function signedIn(s = setup()) {
  await s.auth.preload();
  const token = s.auth.getToken(true);
  await s.finishSignIn();
  await token;
  return s;
}

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe('MicrosoftAuth', () => {
  it('signs in with the authorisation-code flow with PKCE in a popup and requests exactly Files.ReadWrite.AppFolder and offline_access', async () => {
    const s = setup();
    await s.auth.preload();
    const token = s.auth.getToken(true);
    expect(s.windows).toHaveLength(1);
    const url = new URL(s.windows[0]!.opened);
    expect(`${url.origin}${url.pathname}`).toBe(`${LOGIN}/authorize`);
    const p = url.searchParams;
    expect(p.get('client_id')).toBe('test');
    expect(p.get('response_type')).toBe('code');
    expect(p.get('redirect_uri')).toBe(REDIRECT);
    expect(p.get('response_mode')).toBe('query');
    expect(p.get('scope')).toBe('Files.ReadWrite.AppFolder offline_access');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get('state')).toMatch(/^[A-Za-z0-9_-]{22,}$/);
    // The visible sign-in always asks which account, so a second Microsoft account on the device is never picked silently.
    expect(p.get('prompt')).toBe('select_account');

    await s.finishSignIn();
    await expect(token).resolves.toMatch(/^EwB-fake-access-/);
    // The code went to the token endpoint with the verifier, without a client secret (the fake checks S256).
    const [exchange] = s.graph.tokenRequests;
    expect(exchange).toMatchObject({
      client_id: 'test',
      grant_type: 'authorization_code',
      redirect_uri: REDIRECT,
      scope: APP_SCOPES,
    });
    expect(exchange!.code_verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(exchange).not.toHaveProperty('client_secret');
    expect(s.windows[0]!.closed).toBe(true);
  });

  it('opens the sign-in window synchronously inside the click, with or without preload', async () => {
    const s = setup();
    void s.auth.getToken(true).catch(() => undefined);
    // No await between the call and window.open: the click's user gesture is still live.
    expect(s.windows).toHaveLength(1);
    expect(s.windows[0]!.opened).toBe('about:blank');
    await vi.waitFor(() => expect(s.windows[0]!.location.href).toMatch(/^https:\/\/login\.microsoftonline\.com\//));

    const t = setup();
    await t.auth.preload();
    void t.auth.getToken(true).catch(() => undefined);
    expect(t.windows[0]!.opened).toMatch(/^https:\/\/login\.microsoftonline\.com\//);
  });

  it('preload asks Microsoft for nothing', async () => {
    const s = setup();
    await s.auth.preload();
    expect(s.graph.requests).toEqual([]);
    expect(s.windows).toEqual([]);
    expect(s.frames).toEqual([]);
  });

  it('keeps the access token in memory only and refreshes it silently before expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const s = await signedIn();
    const first = await s.auth.getToken(false);
    expect(s.graph.tokenRequests).toHaveLength(1);
    // The access token is nowhere in the browser's storage; the refresh token only in this tab's
    // sessionStorage (see "the sign-in kept for the tab" below).
    expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie).not.toContain(first);
    expect(JSON.stringify({ ...localStorage }) + document.cookie).not.toContain('M.R3_');

    vi.setSystemTime(1_000_000 + 3599_000 - 61_000);
    expect(await s.auth.getToken(false)).toBe(first);
    vi.setSystemTime(1_000_000 + 3599_000 - 59_000);
    const second = await s.auth.getToken(false);
    expect(second).not.toBe(first);
    expect(s.graph.tokenRequests.at(-1)).toMatchObject({ grant_type: 'refresh_token', client_id: 'test', scope: APP_SCOPES });
    expect(s.windows).toHaveLength(1);
    expect(s.frames).toHaveLength(0);
  });

  it('hasToken stays true after the access token expires, because the refresh token is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const s = await signedIn();
    expect(s.auth.hasToken()).toBe(true);
    vi.setSystemTime(1_000_000 + 7200_000);
    expect(s.auth.hasToken()).toBe(true);
    expect(s.graph.tokenRequests).toHaveLength(1);
  });

  it('a failed silent refresh throws AuthRequiredError', async () => {
    const s = await signedIn();
    s.auth.invalidate();
    s.graph.revokeRefreshTokens();
    const error = await s.auth.getToken(false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthRequiredError);
    expect((error as MicrosoftAuthRequiredError).reason).toBe('invalid_grant');
    expect(s.windows).toHaveLength(1);
  });

  it('a refresh that cannot reach Microsoft is OfflineError and keeps the refresh token', async () => {
    const s = await signedIn();
    s.auth.invalidate();
    s.graph.failNetwork(1);
    await expect(s.auth.getToken(false)).rejects.toBeInstanceOf(OfflineError);
    await expect(s.auth.getToken(false)).resolves.toMatch(/^EwB-/);
  });

  it('invalidate drops the access token only: the next getToken refreshes without a window', async () => {
    const s = await signedIn();
    const first = await s.auth.getToken(false);
    s.auth.invalidate();
    const second = await s.auth.getToken(false);
    expect(second).not.toBe(first);
    expect(s.windows).toHaveLength(1);
  });

  it('after a reload, getToken(false) makes one hidden attempt only and never opens a window', async () => {
    const s = setup();
    const first = await s.auth.getToken(false).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(MicrosoftAuthRequiredError);
    expect((first as MicrosoftAuthRequiredError).reason).toBe('login_required');
    expect(s.frames).toHaveLength(1);
    expect(new URL(s.frames[0]!.url).searchParams.get('prompt')).toBe('none');
    expect(s.frames[0]!.removed).toBe(true);
    await expect(s.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(s.frames).toHaveLength(1);
    expect(s.windows).toHaveLength(0);
  });

  it('the hidden attempt signs in when Microsoft still has a session', async () => {
    const s = setup();
    s.graph.silentMode = 'grant';
    await expect(s.auth.getToken(false)).resolves.toMatch(/^EwB-/);
    expect(s.windows).toHaveLength(0);
  });

  it('a hidden attempt that never answers gives up after 10 s', async () => {
    const graph = fakeGraph();
    const auth = new MicrosoftAuth('test', REDIRECT, {
      fetch: graph.fetch,
      openWindow: () => null,
      openFrame: () => ({ remove: () => undefined }),
      listen: () => () => undefined,
    });
    await auth.preload(); // the digest runs on real time
    vi.useFakeTimers();
    const result = auth.getToken(false).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(((await result) as MicrosoftAuthRequiredError).reason).toBe('silent_timeout');
  });

  it('ignores a reply with another state', async () => {
    const s = setup();
    await s.auth.preload();
    const token = s.auth.getToken(true);
    const settled = vi.fn();
    void token.then(settled, settled);
    const win = s.windows[0]!;
    const real = new URL(s.graph.authorize(win.location.href));
    s.deliver(`${REDIRECT}?code=${real.searchParams.get('code')}&state=forged`);
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).not.toHaveBeenCalled();
    expect(s.graph.tokenRequests).toEqual([]);
    s.deliver(real.toString());
    await expect(token).resolves.toMatch(/^EwB-/);
  });

  it('a blocked window is AuthRequiredError with reason popup_blocked', async () => {
    const s = setup();
    s.block(true);
    const error = await s.auth.getToken(true).catch((e: unknown) => e);
    expect((error as MicrosoftAuthRequiredError).reason).toBe('popup_blocked');
  });

  it('a window closed by the writer is AuthRequiredError with reason popup_closed', async () => {
    const s = setup();
    await s.auth.preload();
    vi.useFakeTimers();
    const result = s.auth.getToken(true).catch((e: unknown) => e);
    s.windows[0]!.close();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(((await result) as MicrosoftAuthRequiredError).reason).toBe('popup_closed');
    expect(s.listening()).toBe(false);
  });

  it('keeps Microsoft\'s error code as the reason when the writer says no', async () => {
    const s = setup();
    s.graph.authorizeMode = 'deny';
    const token = s.auth.getToken(true).catch((e: unknown) => e);
    await s.finishSignIn();
    expect(((await token) as MicrosoftAuthRequiredError).reason).toBe('access_denied');
  });

  it('a token without the app-folder permission is refused with reason missing_scope', async () => {
    const s = setup();
    s.graph.grantedScopes = 'offline_access';
    const token = s.auth.getToken(true).catch((e: unknown) => e);
    await s.finishSignIn();
    expect(((await token) as MicrosoftAuthRequiredError).reason).toBe('missing_scope');
  });

  it('accepts the granted scope written with the Graph prefix', async () => {
    const s = setup();
    s.graph.grantedScopes = 'https://graph.microsoft.com/Files.ReadWrite.AppFolder offline_access';
    const token = s.auth.getToken(true);
    await s.finishSignIn();
    await expect(token).resolves.toMatch(/^EwB-/);
  });

  it('with a refresh token, getToken(true) refreshes instead of opening a window', async () => {
    const s = await signedIn();
    s.auth.invalidate();
    await expect(s.auth.getToken(true)).resolves.toMatch(/^EwB-/);
    expect(s.windows).toHaveLength(1);
  });

  it('concurrent non-interactive calls share one refresh', async () => {
    const s = await signedIn();
    s.auth.invalidate();
    const [a, b] = await Promise.all([s.auth.getToken(false), s.auth.getToken(false)]);
    expect(a).toBe(b);
    expect(s.graph.tokenRequests.filter((r) => r.grant_type === 'refresh_token')).toHaveLength(1);
  });

  it('without a client id it is not configured and asks for nothing', async () => {
    const s = setup(fakeGraph(), '');
    expect(s.auth.isConfigured()).toBe(false);
    await expect(s.auth.getToken(true)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(s.windows).toEqual([]);
  });
  it('forget() drops the remembered sign-in, so the next sign-in shows the account chooser and asks Microsoft afresh', async () => {
    const s = await signedIn();
    expect(s.auth.hasToken()).toBe(true);
    s.auth.forget();
    expect(s.auth.hasToken()).toBe(false);
    const token = s.auth.getToken(true);
    // No refresh: a new window at once, with the account chooser.
    expect(s.windows).toHaveLength(2);
    await vi.waitFor(() => expect(s.windows[1]!.location.href).toMatch(/^https:\/\/login/));
    expect(new URL(s.windows[1]!.location.href).searchParams.get('prompt')).toBe('select_account');
    await s.finishSignIn();
    await expect(token).resolves.toMatch(/^EwB-fake-access-/);
    expect(s.graph.tokenRequests.map((r) => r.grant_type)).toEqual(['authorization_code', 'authorization_code']);
  });
});

// Decided by the owner on 8 December 2026: the OneDrive sign-in is kept for the tab. Every token
// here is the fake's own ("M.R3_fake-refresh-…", "EwB-fake-access-…"); none is real.
describe('the sign-in kept for the tab (sessionStorage)', () => {
  const storedText = () => sessionStorage.getItem(SIGN_IN_STORAGE_KEY);
  const stored = () => JSON.parse(storedText()!) as { v: number; clientId: string; refreshToken: string };
  const refreshes = (graph: FakeGraph) => graph.tokenRequests.filter((r) => r.grant_type === 'refresh_token');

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

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stores one key holding the version, the client id and the refresh token, and nothing else', async () => {
    const s = await signedIn();
    const access = await s.auth.getToken(false);
    expect(Object.keys(sessionStorage)).toEqual(['inkcomplete.onedrive.signin']);
    expect(SIGN_IN_STORAGE_KEY).toBe('inkcomplete.onedrive.signin');
    expect(Object.keys(stored()).sort()).toEqual(['clientId', 'refreshToken', 'v']);
    expect(stored()).toMatchObject({ v: 1, clientId: 'test' });
    expect(stored().refreshToken).toMatch(/^M\.R3_fake-refresh-/);
    expect(storedText()).not.toContain(access);
    expect(Object.keys(localStorage)).toEqual([]);
    expect(document.cookie).toBe('');
  });

  it('a reload keeps the sign-in: a new page redeems the stored token, with no window and no hidden frame', async () => {
    const first = await signedIn();
    const before = stored().refreshToken;

    const reloaded = setup(first.graph);
    expect(reloaded.graph.tokenRequests).toHaveLength(1); // nothing is asked until a token is needed
    expect(reloaded.auth.hasToken()).toBe(true);
    const token = await reloaded.auth.getToken(false);
    expect(token).toMatch(/^EwB-fake-access-/);
    expect(reloaded.windows).toEqual([]);
    expect(reloaded.frames).toEqual([]);
    expect(refreshes(reloaded.graph)).toEqual([expect.objectContaining({ refresh_token: before, client_id: 'test', scope: APP_SCOPES })]);
    expect(await reloaded.auth.getToken(false)).toBe(token);
    expect(refreshes(reloaded.graph)).toHaveLength(1);
  });

  it('a reload keeps the sign-in for a click too: no window opens', async () => {
    const first = await signedIn();
    const reloaded = setup(first.graph);
    await expect(reloaded.auth.getToken(true)).resolves.toMatch(/^EwB-fake-access-/);
    expect(reloaded.windows).toEqual([]);
    expect(reloaded.frames).toEqual([]);
  });

  it('each renewal stores the new refresh token and drops the old one', async () => {
    const first = await signedIn();
    const one = stored().refreshToken;
    const reloaded = setup(first.graph);
    await reloaded.auth.getToken(false);
    const two = stored().refreshToken;
    expect(two).toMatch(/^M\.R3_fake-refresh-/);
    expect(two).not.toBe(one);
    expect(storedText()).not.toContain(one);

    reloaded.auth.invalidate();
    await reloaded.auth.getToken(false);
    const three = stored().refreshToken;
    expect(three).not.toBe(two);
    expect(refreshes(reloaded.graph).map((r) => r.refresh_token)).toEqual([one, two]);

    // And the page after that one uses the newest.
    const again = setup(first.graph);
    await again.auth.getToken(false);
    expect(refreshes(again.graph).at(-1)!.refresh_token).toBe(three);
  });

  it('a stored token Microsoft refuses is removed; the hidden attempt follows, then the sign-in is needed, with no loop', async () => {
    const first = await signedIn();
    first.graph.revokeRefreshTokens(); // ended after its day, or withdrawn
    first.graph.silentMode = 'login_required';

    const reloaded = setup(first.graph);
    const error = await reloaded.auth.getToken(false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthRequiredError);
    expect(storedText()).toBeNull();
    expect(reloaded.auth.hasToken()).toBe(false);
    expect(reloaded.frames).toHaveLength(1);
    expect(reloaded.windows).toEqual([]);

    const asked = reloaded.graph.tokenRequests.length;
    for (let i = 0; i < 3; i++) {
      await expect(reloaded.auth.getToken(false)).rejects.toMatchObject({ reason: 'sign_in_needed' });
    }
    expect(reloaded.graph.tokenRequests).toHaveLength(asked);
    expect(reloaded.frames).toHaveLength(1);

    // The Sign in button: a window, and the new sign-in is stored.
    const token = reloaded.auth.getToken(true);
    expect(reloaded.windows).toHaveLength(1);
    await reloaded.finishSignIn();
    await token;
    expect(stored().refreshToken).toMatch(/^M\.R3_fake-refresh-/);
  });

  it('where Microsoft can still sign in without showing anything, a refused stored token is replaced quietly', async () => {
    const first = await signedIn();
    first.graph.revokeRefreshTokens();
    first.graph.silentMode = 'grant'; // Microsoft's own cookies still hold a session the frame can use
    const reloaded = setup(first.graph);
    await expect(reloaded.auth.getToken(false)).resolves.toMatch(/^EwB-fake-access-/);
    expect(reloaded.frames).toHaveLength(1);
    expect(reloaded.windows).toEqual([]);
    expect(stored().refreshToken).toMatch(/^M\.R3_fake-refresh-/);
  });

  it('offline is not a refusal: the stored token is kept and used once Microsoft answers', async () => {
    const first = await signedIn();
    const before = storedText();
    const reloaded = setup(first.graph);
    reloaded.graph.failNetwork(1);
    await expect(reloaded.auth.getToken(false)).rejects.toBeInstanceOf(OfflineError);
    expect(storedText()).toBe(before);
    expect(reloaded.auth.hasToken()).toBe(true);
    expect(reloaded.frames).toEqual([]);
    await expect(reloaded.auth.getToken(false)).resolves.toMatch(/^EwB-fake-access-/);
    expect(reloaded.windows).toEqual([]);
  });

  it('forget() removes it from storage, so a reload after "Sign in to OneDrive again" starts with no sign-in', async () => {
    const s = await signedIn();
    expect(storedText()).not.toBeNull();
    s.auth.forget();
    expect(storedText()).toBeNull();
    expect(Object.keys(sessionStorage)).toEqual([]);
    const reloaded = setup(s.graph);
    expect(reloaded.auth.hasToken()).toBe(false);
  });

  it('another account signing in replaces what was stored', async () => {
    const s = await signedIn();
    const one = stored().refreshToken;
    s.auth.forget();
    const token = s.auth.getToken(true);
    await s.finishSignIn();
    await token;
    expect(stored().refreshToken).not.toBe(one);
    expect(storedText()).not.toContain(one);
  });

  it('a sign-in that comes without a refresh token leaves nothing stored', async () => {
    const s = await signedIn();
    s.auth.forget();
    sessionStorage.setItem(SIGN_IN_STORAGE_KEY, JSON.stringify({ v: 1, clientId: 'test', refreshToken: 'M.R3_fake-refresh-left-behind' }));
    s.graph.grantedScopes = 'Files.ReadWrite.AppFolder';
    const token = s.auth.getToken(true);
    await s.finishSignIn();
    await token;
    expect(storedText()).toBeNull();
  });

  it('a token stored for another client id is ignored and removed, and nothing is sent', async () => {
    sessionStorage.setItem(SIGN_IN_STORAGE_KEY, JSON.stringify({ v: 1, clientId: 'another-app', refreshToken: 'M.R3_fake-refresh-other' }));
    const s = setup();
    expect(storedText()).toBeNull();
    expect(s.auth.hasToken()).toBe(false);
    s.graph.silentMode = 'login_required';
    await expect(s.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(s.graph.tokenRequests).toEqual([]);
    expect(JSON.stringify(s.graph.requests)).not.toContain('M.R3_fake-refresh-other');
  });

  it.each([
    ['not JSON', 'M.R3_fake-refresh-bare'],
    ['another version', JSON.stringify({ v: 2, clientId: 'test', refreshToken: 'M.R3_fake-refresh-v2' })],
    ['no token', JSON.stringify({ v: 1, clientId: 'test' })],
    ['a token that is not text', JSON.stringify({ v: 1, clientId: 'test', refreshToken: { a: 1 } })],
    ['an empty token', JSON.stringify({ v: 1, clientId: 'test', refreshToken: '' })],
    ['null', 'null'],
  ])('a stored value that is %s is ignored and removed', (_what, value) => {
    sessionStorage.setItem(SIGN_IN_STORAGE_KEY, value);
    const s = setup();
    expect(s.auth.hasToken()).toBe(false);
    expect(storedText()).toBeNull();
  });

  it('a copy of Inkcomplete without a client id removes a stored sign-in and uses none', () => {
    sessionStorage.setItem(SIGN_IN_STORAGE_KEY, JSON.stringify({ v: 1, clientId: '', refreshToken: 'M.R3_fake-refresh-none' }));
    const s = setup(fakeGraph(), '');
    expect(s.auth.hasToken()).toBe(false);
    expect(storedText()).toBeNull();
  });

  it.each([
    ['throws on every use', () => brokenStorage()],
    ['is not there', () => null],
  ])('storage that %s: the sign-in works from memory alone, as before, and nothing is said', async (_what, make) => {
    const said = watchConsole();
    const s = setup(fakeGraph(), 'test', make());
    await signedIn(s);
    expect(s.auth.hasToken()).toBe(true);
    const first = await s.auth.getToken(false);
    s.auth.invalidate();
    const second = await s.auth.getToken(false); // the refresh token in memory still renews
    expect(second).not.toBe(first);
    expect(s.windows).toHaveLength(1);
    expect(storedText()).toBeNull();

    // A reload has nothing: one hidden attempt, as before the change.
    s.graph.silentMode = 'login_required';
    const reloaded = setup(s.graph, 'test', make());
    expect(reloaded.auth.hasToken()).toBe(false);
    await expect(reloaded.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(reloaded.frames).toHaveLength(1);

    s.auth.forget();
    expect(s.auth.hasToken()).toBe(false);
    expect(said()).toEqual([]);
  });

  it('a browser whose sessionStorage cannot even be reached behaves as memory only', async () => {
    const said = watchConsole();
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    const s = await signedIn();
    expect(s.auth.hasToken()).toBe(true);
    s.auth.invalidate();
    await expect(s.auth.getToken(false)).resolves.toMatch(/^EwB-fake-access-/);
    s.auth.forget();
    expect(said()).toEqual([]);
  });

  it('storage with no room left: the sign-in stays in memory and an older stored token does not stay behind', async () => {
    const storage = tabStorage({ [SIGN_IN_STORAGE_KEY]: JSON.stringify({ v: 1, clientId: 'test', refreshToken: 'M.R3_fake-refresh-old' }) });
    storage.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    const s = setup(fakeGraph(), 'test', storage);
    s.auth.forget();
    storage.data.set(SIGN_IN_STORAGE_KEY, JSON.stringify({ v: 1, clientId: 'test', refreshToken: 'M.R3_fake-refresh-old' }));
    await signedIn(s);
    expect(s.auth.hasToken()).toBe(true);
    expect(storage.data.has(SIGN_IN_STORAGE_KEY)).toBe(false);
  });

  it('a duplicated tab: two tabs hold the same stored token; the first to redeem it wins, the second falls back to the sign-in without a loop', async () => {
    const graph = fakeGraph();
    const tabA = tabStorage();
    await signedIn(setup(graph, 'test', tabA));
    const tabB = tabStorage(Object.fromEntries(tabA.data)); // the browser copies sessionStorage into the duplicate
    expect(tabB.data.get(SIGN_IN_STORAGE_KEY)).toBe(tabA.data.get(SIGN_IN_STORAGE_KEY));
    graph.silentMode = 'login_required';

    const a = setup(graph, 'test', tabA); // both pages load
    const b = setup(graph, 'test', tabB);
    await expect(a.auth.getToken(false)).resolves.toMatch(/^EwB-fake-access-/);
    const error = await b.auth.getToken(false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthRequiredError);
    expect(tabB.data.has(SIGN_IN_STORAGE_KEY)).toBe(false);
    expect(b.auth.hasToken()).toBe(false);
    expect(b.windows).toEqual([]);
    expect(b.frames).toHaveLength(1);

    const asked = graph.tokenRequests.length;
    await expect(b.auth.getToken(false)).rejects.toMatchObject({ reason: 'sign_in_needed' });
    await expect(b.auth.getToken(false)).rejects.toMatchObject({ reason: 'sign_in_needed' });
    expect(graph.tokenRequests).toHaveLength(asked);
    expect(b.frames).toHaveLength(1);

    // Tab A is untouched by B's refusal, and B signs in for itself with a click.
    a.auth.invalidate();
    await expect(a.auth.getToken(false)).resolves.toMatch(/^EwB-fake-access-/);
    const token = b.auth.getToken(true);
    expect(b.windows).toHaveLength(1);
    await b.finishSignIn();
    await expect(token).resolves.toMatch(/^EwB-fake-access-/);
    expect(tabB.data.get(SIGN_IN_STORAGE_KEY)).not.toBe(tabA.data.get(SIGN_IN_STORAGE_KEY));
  });

  it('two requests on a reloaded page share one redemption of the stored token', async () => {
    const first = await signedIn();
    const reloaded = setup(first.graph);
    const [a, b] = await Promise.all([reloaded.auth.getToken(false), reloaded.auth.getToken(false)]);
    expect(a).toBe(b);
    expect(refreshes(reloaded.graph)).toHaveLength(1);
  });

  it('no token is ever written to the console, and no error carries one', async () => {
    const said = watchConsole();
    const first = await signedIn();
    const tokens = [stored().refreshToken, await first.auth.getToken(false)];
    const errors: unknown[] = [];

    const reloaded = setup(first.graph);
    reloaded.graph.failNetwork(1);
    errors.push(await reloaded.auth.getToken(false).catch((e: unknown) => e));
    tokens.push(await reloaded.auth.getToken(false), stored().refreshToken);

    reloaded.graph.revokeRefreshTokens();
    reloaded.graph.silentMode = 'login_required';
    const refused = setup(first.graph);
    errors.push(await refused.auth.getToken(false).catch((e: unknown) => e));
    errors.push(await refused.auth.getToken(false).catch((e: unknown) => e));
    setup(first.graph, 'test', brokenStorage()).auth.forget();

    expect(errors).toHaveLength(3);
    const text = (value: unknown) =>
      value instanceof Error ? `${value.name} ${value.message} ${value.stack ?? ''} ${JSON.stringify(value)}` : JSON.stringify(value);
    const everything = said().flat().map(text).concat(errors.map(text)).join('\n');
    for (const token of tokens) expect(everything).not.toContain(token);
    expect(everything).not.toMatch(/M\.R3_|EwB-/);
    expect(said()).toEqual([]);
  });
});

// "Sign out in this tab" (owner, 9 December 2026): the writer forgets the OneDrive sign-in held by
// this tab on purpose. Nothing is revoked at Microsoft and no request is made; every token here is
// the fake's own.
describe('signOut(): "Sign out in this tab"', () => {
  /** Requests to Microsoft go through `gate`: open (the fake answers), held (wait), or refused. */
  function gated() {
    const graph = fakeGraph();
    const state = { mode: 'open' as 'open' | 'refuse' | 'hold', held: [] as Array<() => void>, calls: 0 };
    const fetchThrough: typeof fetch = async (input, init) => {
      state.calls++;
      if (state.mode === 'refuse') throw new Error('no request may be made after signing out');
      if (state.mode === 'hold') await new Promise<void>((go) => state.held.push(go));
      return graph.fetch(input, init);
    };
    return { graph: { ...graph, fetch: fetchThrough } as FakeGraph, state, raw: graph };
  }

  it('forgets the access token, the refresh token and the stored record, and asks Microsoft for nothing', async () => {
    const { graph, state } = gated();
    const s = await signedIn(setup(graph));
    await s.auth.getToken(false);
    expect(sessionStorage.getItem(SIGN_IN_STORAGE_KEY)).toContain('M.R3_fake-refresh-');
    state.mode = 'refuse';
    const calls = state.calls;

    s.auth.signOut();

    expect(s.auth.hasToken()).toBe(false);
    expect(sessionStorage.getItem(SIGN_IN_STORAGE_KEY)).toBeNull();
    const error = await s.auth.getToken(false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthRequiredError);
    expect(state.calls).toBe(calls); // no request: not to revoke, not to renew
    expect(s.frames).toEqual([]); // no hidden attempt either
    expect(s.windows).toHaveLength(1);
  });

  it('a renewal already on its way when the writer signs out cannot bring the sign-in back', async () => {
    const { graph, state } = gated();
    await signedIn(setup(graph));
    const reloaded = setup(graph); // the refresh token only, as after a reload
    state.mode = 'hold';
    const renewing = reloaded.auth.getToken(false);
    await vi.waitFor(() => expect(state.held).toHaveLength(1));

    reloaded.auth.signOut();
    state.mode = 'open';
    state.held.forEach((go) => go());

    await expect(renewing).rejects.toBeInstanceOf(AuthRequiredError);
    expect(reloaded.auth.hasToken()).toBe(false);
    expect(sessionStorage.getItem(SIGN_IN_STORAGE_KEY)).toBeNull();
    await expect(reloaded.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(reloaded.frames).toEqual([]);
  });

  it('a sign-in window still open when the writer signs out cannot bring it back either', async () => {
    const s = setup();
    await s.auth.preload();
    const signingIn = s.auth.getToken(true);
    s.auth.signOut();
    await s.finishSignIn();
    await expect(signingIn).rejects.toBeInstanceOf(AuthRequiredError);
    expect(s.auth.hasToken()).toBe(false);
    expect(sessionStorage.getItem(SIGN_IN_STORAGE_KEY)).toBeNull();
  });

  it('a reload stays signed out with no hidden attempt; the next click signs in as usual', async () => {
    const { graph, state } = gated();
    const s = await signedIn(setup(graph));
    s.auth.signOut();
    state.mode = 'refuse';

    const reloaded = setup(graph);
    expect(reloaded.auth.hasToken()).toBe(false);
    await expect(reloaded.auth.getToken(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(reloaded.frames).toEqual([]);
    expect(reloaded.windows).toEqual([]);
    expect(Object.keys(sessionStorage).join(' ')).not.toMatch(/M\.R3_|EwB-/);

    state.mode = 'open';
    const token = reloaded.auth.getToken(true);
    expect(reloaded.windows).toHaveLength(1); // opened inside the click
    await reloaded.finishSignIn();
    await expect(token).resolves.toMatch(/^EwB-fake-access-/);
    expect(sessionStorage.getItem(SIGN_IN_STORAGE_KEY)).toContain('M.R3_fake-refresh-');
    // Signed in again: a later reload renews quietly once more, and does not count as signed out.
    expect(setup(graph).auth.hasToken()).toBe(true);
  });

  it('tells who listens when the sign-in held here starts and ends', async () => {
    const s = setup();
    const heard = vi.fn();
    const stop = s.auth.subscribe(heard);
    await s.auth.preload();
    const token = s.auth.getToken(true);
    await s.finishSignIn();
    await token;
    expect(heard).toHaveBeenCalled();
    heard.mockClear();
    s.auth.signOut();
    expect(heard).toHaveBeenCalled();
    stop();
    heard.mockClear();
    s.auth.forget();
    expect(heard).not.toHaveBeenCalled();
  });
});
