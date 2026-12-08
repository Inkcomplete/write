import { afterEach, describe, expect, it, vi } from 'vitest';
import { MicrosoftAuth, MicrosoftAuthRequiredError, type AuthMessage } from './microsoftAuth';
import { APP_SCOPES, LOGIN, fakeGraph, type FakeGraph } from './testing/fakeGraph';
import { AuthRequiredError, OfflineError } from './types';

const REDIRECT = 'https://inkcomplete.github.io/write/auth.html';

interface FakeWindow {
  opened: string;
  closed: boolean;
  close(): void;
  location: { href: string };
}

function setup(graph: FakeGraph = fakeGraph(), clientId = 'test') {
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
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie;
    expect(stored).not.toContain(first);
    expect(stored).not.toContain('M.R3_');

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
