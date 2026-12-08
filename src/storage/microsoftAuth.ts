// Microsoft sign-in for OneDrive: the authorisation-code flow with PKCE for a single-page app,
// written by hand (no MSAL). The sign-in page opens in a pop-up; it redirects to the app's own
// static page auth.html, which hands the `code`, `state` or `error` back with postMessage (to its
// own origin only) and closes. The code is exchanged at the token endpoint with a CORS POST and
// the PKCE verifier; there is no client secret.
//
// The access token is kept in memory only. The refresh token is kept in memory and, since the
// owner's decision of 8 December 2026, in this tab's sessionStorage (one key, SIGN_IN_STORAGE_KEY),
// so a reload or an automatic update in the same tab renews quietly. It is never written to
// localStorage, IndexedDB or a cookie, another tab or window never sees it, and it is gone when
// the tab closes. setRefreshToken() is the only place that changes it, in memory and in storage
// together. Where sessionStorage is missing or throws, the sign-in lives in memory only, as before.
//
// With no refresh token (or one Microsoft refuses), getToken(false) makes one hidden attempt
// (prompt=none in an invisible frame, which can never show a window); when that fails, callers
// show "Sign in to keep saving" and the writer clicks.
//
// Nothing here is logged, and no error carries a token: only a fixed sentence and a short code.
//
// The API details were written from memory (the Microsoft documentation could not be reached);
// each one is listed in the Task 12 report.
import { tabStorage, type SignInStorage } from './tabStorage';
import { AuthRequiredError, OfflineError } from './types';

export type { SignInStorage } from './tabStorage';

export const AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';
/** Exactly these two: the app's own folder in OneDrive, and a refresh token. */
export const MICROSOFT_SCOPES = 'Files.ReadWrite.AppFolder offline_access';
const APP_FOLDER_SCOPE = 'files.readwrite.appfolder';

/** Refresh this long before Microsoft says the token expires. */
const EXPIRY_MARGIN_MS = 60_000;
const CLOSED_POLL_MS = 500;
const SILENT_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;

/** The one sessionStorage key that holds the OneDrive sign-in for this tab. */
export const SIGN_IN_STORAGE_KEY = 'inkcomplete.onedrive.signin';
/**
 * Set (to '1', never a token) while the writer has pressed "Sign out in this tab" and not signed in
 * again since, so a reload in the tab makes no hidden attempt either.
 */
export const SIGNED_OUT_STORAGE_KEY = 'inkcomplete.onedrive.signedout';
const SIGN_IN_STORAGE_VERSION = 1;
/** Longer than any refresh token; a value beyond it is not one. */
const MAX_REFRESH_TOKEN_LENGTH = 16_384;

/** What is stored under SIGN_IN_STORAGE_KEY, as JSON: only what a quiet renewal needs. */
interface StoredSignIn {
  v: typeof SIGN_IN_STORAGE_VERSION;
  /** The client id the refresh token was issued to; one for another client id is removed unread. */
  clientId: string;
  refreshToken: string;
}


/** What public/auth.html posts to the window that opened it (or the frame's parent). */
export interface AuthMessage {
  type: 'inkcomplete-auth';
  code: string | null;
  state: string | null;
  error: string | null;
}

/** The part of a pop-up window used here. */
export interface SignInWindow {
  readonly closed: boolean;
  close(): void;
  location: { href: string };
}

export interface MicrosoftAuthDeps {
  fetch?: typeof fetch;
  /** Opens the sign-in window at once (it must run inside the click); null when it was blocked. */
  openWindow?: (url: string) => SignInWindow | null;
  /** Loads `url` in a hidden frame. */
  openFrame?: (url: string) => { remove(): void };
  /** Delivers messages from auth.html (same origin only); returns the unsubscribe. */
  listen?: (handler: (message: AuthMessage) => void) => () => void;
  /** Where the sign-in is kept for the tab (default: this tab's sessionStorage); null keeps it in memory only. */
  storage?: SignInStorage | null;
}

/** An AuthRequiredError that says why Microsoft sign-in failed, so the UI can word it. */
export class MicrosoftAuthRequiredError extends AuthRequiredError {
  constructor(
    message: string,
    /** popup_blocked, popup_closed, login_required, silent_timeout, missing_scope, sign_in_needed,
     * not_configured, or Microsoft's own error code (access_denied, invalid_grant, …). */
    readonly reason: string,
  ) {
    super(message);
  }
}

interface Attempt {
  verifier: string;
  challenge: string;
  state: string;
}

interface Pending {
  state: string;
  resolve: (message: AuthMessage) => void;
  reject: (error: Error) => void;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomText(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function newAttempt(): Promise<Attempt> {
  const verifier = randomText(32); // 43 characters
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)), state: randomText(16) };
}

function defaultOpenWindow(url: string): SignInWindow | null {
  const left = Math.max(0, (window.screenX ?? 0) + ((window.outerWidth ?? 0) - 480) / 2);
  const top = Math.max(0, (window.screenY ?? 0) + ((window.outerHeight ?? 0) - 640) / 2);
  return window.open(url, 'inkcomplete-microsoft-sign-in', `popup,width=480,height=640,left=${left},top=${top}`);
}

function defaultOpenFrame(url: string): { remove(): void } {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Microsoft sign-in check';
  frame.src = url;
  document.body.appendChild(frame);
  return { remove: () => frame.remove() };
}

function defaultListen(handler: (message: AuthMessage) => void): () => void {
  const listener = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data as Partial<AuthMessage> | null;
    if (data?.type !== 'inkcomplete-auth') return;
    handler({ type: 'inkcomplete-auth', code: data.code ?? null, state: data.state ?? null, error: data.error ?? null });
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

function hasAppFolderScope(scope: string | undefined): boolean {
  return (scope ?? '')
    .split(' ')
    .map((s) => s.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//, ''))
    .includes(APP_FOLDER_SCOPE);
}

/**
 * Microsoft access token for OneDrive (Graph). `getToken(true)` may open the sign-in window and
 * must be called from the writer's click; `getToken(false)` never shows anything.
 */
export class MicrosoftAuth {
  private accessToken: string | null = null;
  private expiry = 0;
  private refreshToken: string | null = null;
  private silentTried = false;
  /** Goes up when the sign-in held here is forgotten: an answer to an older request is then discarded. */
  private generation = 0;
  private readonly listeners = new Set<() => void>();
  private prepared: Attempt | null = null;
  private preparing: Promise<void> | null = null;
  private readonly pending = new Set<Pending>();
  private unlisten: (() => void) | null = null;
  private inFlight: { interactive: Promise<string> | null; quiet: Promise<string> | null } = { interactive: null, quiet: null };
  private readonly fetchImpl: typeof fetch;
  private readonly openWindow: (url: string) => SignInWindow | null;
  private readonly openFrame: (url: string) => { remove(): void };
  private readonly listen: (handler: (message: AuthMessage) => void) => () => void;
  private readonly storage: SignInStorage | null;

  constructor(
    private readonly clientId: string,
    private readonly redirectUri: string,
    deps: MicrosoftAuthDeps = {},
  ) {
    this.fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init));
    this.openWindow = deps.openWindow ?? defaultOpenWindow;
    this.openFrame = deps.openFrame ?? defaultOpenFrame;
    this.listen = deps.listen ?? defaultListen;
    this.storage = deps.storage === undefined ? tabStorage() : deps.storage;
    this.refreshToken = this.readStored();
    // Signed out in this tab: no hidden attempt until the writer clicks to sign in.
    try {
      if (this.storage?.getItem(SIGNED_OUT_STORAGE_KEY) === '1') this.silentTried = true;
    } catch {
      // Storage is blocked: memory only.
    }
  }

  /** Calls `listener` whenever the sign-in held here starts or ends; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * The refresh token this tab stored for this client id, or null. Anything else under the key
   * (another client id, another version, not JSON, not a token) is removed. Never throws.
   */
  private readStored(): string | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(SIGN_IN_STORAGE_KEY);
      if (raw === null) return null;
      let stored: Partial<StoredSignIn> | null = null;
      try {
        stored = JSON.parse(raw) as Partial<StoredSignIn> | null;
      } catch {
        stored = null;
      }
      if (
        stored !== null &&
        typeof stored === 'object' &&
        stored.v === SIGN_IN_STORAGE_VERSION &&
        this.clientId !== '' &&
        stored.clientId === this.clientId &&
        typeof stored.refreshToken === 'string' &&
        stored.refreshToken !== '' &&
        stored.refreshToken.length <= MAX_REFRESH_TOKEN_LENGTH
      ) {
        return stored.refreshToken;
      }
      this.storage.removeItem(SIGN_IN_STORAGE_KEY);
    } catch {
      // Storage is blocked: memory only.
    }
    return null;
  }

  /**
   * The only place the refresh token changes: in memory and in the tab's storage together, so the
   * two cannot disagree. null ends the remembered sign-in. A storage that throws (private mode,
   * no room, switched off) leaves the sign-in in memory only; nothing is shown or logged.
   */
  private setRefreshToken(token: string | null): void {
    this.refreshToken = token;
    this.changed();
    if (!this.storage) return;
    try {
      if (token === null) {
        this.storage.removeItem(SIGN_IN_STORAGE_KEY);
        return;
      }
      const stored: StoredSignIn = { v: SIGN_IN_STORAGE_VERSION, clientId: this.clientId, refreshToken: token };
      this.storage.setItem(SIGN_IN_STORAGE_KEY, JSON.stringify(stored));
    } catch {
      try {
        // Could not be written: an older token must not stay behind in its place.
        this.storage.removeItem(SIGN_IN_STORAGE_KEY);
      } catch {
        // Storage is blocked: memory only.
      }
    }
  }

  isConfigured(): boolean {
    return this.clientId !== '';
  }

  /**
   * Prepares the next sign-in (PKCE verifier and state) without asking Microsoft for anything,
   * so a later click can open the sign-in window with its final address at once.
   */
  preload(): Promise<void> {
    if (!this.isConfigured() || this.prepared) return Promise.resolve();
    this.preparing ??= newAttempt()
      .then((attempt) => {
        this.prepared ??= attempt;
      })
      .finally(() => {
        this.preparing = null;
      });
    return this.preparing;
  }

  getToken(interactive: boolean): Promise<string> {
    if (!this.isConfigured()) {
      return Promise.reject(
        new MicrosoftAuthRequiredError('OneDrive is not set up on this copy of Inkcomplete.', 'not_configured'),
      );
    }
    if (this.accessToken && Date.now() < this.expiry - EXPIRY_MARGIN_MS) return Promise.resolve(this.accessToken);
    if (interactive) {
      if (this.inFlight.interactive) return this.inFlight.interactive;
      // Without a refresh token the window opens now, synchronously, while the click is live.
      const run = this.refreshToken ? this.refreshThenSignIn() : this.signInWithWindow();
      return this.track('interactive', run);
    }
    if (this.inFlight.quiet) return this.inFlight.quiet;
    if (this.refreshToken) return this.track('quiet', this.refreshThenHidden());
    if (!this.silentTried) return this.track('quiet', this.signInHiddenOnce());
    return Promise.reject(new MicrosoftAuthRequiredError('Sign in to Microsoft to keep saving.', 'sign_in_needed'));
  }

  /** Whether a token is held: a live access token, or a refresh token that renews one without any window. */
  hasToken(): boolean {
    return (this.accessToken !== null && Date.now() < this.expiry - EXPIRY_MARGIN_MS) || this.refreshToken !== null;
  }

  /** The access token was refused: forget it (the refresh token stays, so a new one is quiet). */
  invalidate(): void {
    this.accessToken = null;
    this.expiry = 0;
    this.changed();
  }

  /**
   * Forgets the sign-in held for this tab (the access token, and the refresh token in memory and
   * in the tab's storage), so the next interactive getToken opens the sign-in window with the
   * account chooser, as a first sign-in does. A renewal or sign-in still on its way is discarded
   * when it answers, so it cannot bring the forgotten sign-in back.
   */
  forget(): void {
    this.generation += 1;
    this.inFlight = { interactive: null, quiet: null };
    this.accessToken = null;
    this.expiry = 0;
    this.setRefreshToken(null);
  }

  /**
   * "Sign out in this tab": forget(), and no hidden attempt either, on this page or after a reload
   * in this tab, until the writer clicks to sign in. Nothing is revoked at Microsoft and no
   * request is made: other tabs and devices stay signed in.
   */
  signOut(): void {
    this.silentTried = true;
    try {
      this.storage?.setItem(SIGNED_OUT_STORAGE_KEY, '1');
    } catch {
      // Storage is blocked: this page remembers it, a reload does not.
    }
    this.forget();
  }

  private track(kind: 'interactive' | 'quiet', run: Promise<string>): Promise<string> {
    const promise = run.finally(() => {
      if (this.inFlight[kind] === promise) this.inFlight[kind] = null;
    });
    this.inFlight[kind] = promise;
    return promise;
  }

  private async refreshThenSignIn(): Promise<string> {
    try {
      return await this.refresh();
    } catch (error) {
      if (!(error instanceof AuthRequiredError)) throw error;
      // Opened after an await: the browser may block it; then the writer clicks again.
      return this.signInWithWindow();
    }
  }

  /**
   * Quiet renewal: the refresh token first (after a reload, the one this tab stored). When
   * Microsoft refuses it, it is gone from memory and storage, and the one hidden attempt follows,
   * as on a page that never had a sign-in. Offline is not a refusal: the token is kept.
   */
  private async refreshThenHidden(): Promise<string> {
    try {
      return await this.refresh();
    } catch (error) {
      if (!(error instanceof AuthRequiredError) || this.silentTried) throw error;
      try {
        return await this.signInHiddenOnce();
      } catch (hidden) {
        // Say why the sign-in ended (Microsoft's refusal), not that the hidden attempt found none.
        throw hidden instanceof AuthRequiredError ? error : hidden;
      }
    }
  }

  private signInHiddenOnce(): Promise<string> {
    this.silentTried = true;
    return this.signInHidden();
  }

  private authorizeUrl(attempt: Attempt, silent: boolean): string {
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      response_mode: 'query',
      scope: MICROSOFT_SCOPES,
      state: attempt.state,
      code_challenge: attempt.challenge,
      code_challenge_method: 'S256',
    });
    // Hidden: answer only without showing anything. Visible: always let the writer choose the
    // account, so a work and a personal account on one device are never picked silently.
    params.set('prompt', silent ? 'none' : 'select_account');
    return `${AUTHORITY}/authorize?${params.toString()}`;
  }

  /** Opens the window synchronously (with its address when prepared, otherwise blank first). */
  private signInWithWindow(): Promise<string> {
    const generation = this.generation;
    const prepared = this.prepared;
    this.prepared = null;
    let win: SignInWindow | null;
    try {
      win = this.openWindow(prepared ? this.authorizeUrl(prepared, false) : 'about:blank');
    } catch {
      win = null;
    }
    if (!win) {
      if (prepared) this.prepared = prepared; // unused: keep it for the next click
      return Promise.reject(
        new MicrosoftAuthRequiredError('The Microsoft sign-in window was blocked.', 'popup_blocked'),
      );
    }
    const opened = win;
    void this.preload().catch(() => undefined);
    return (async () => {
      const attempt = prepared ?? (await newAttempt());
      if (!prepared) opened.location.href = this.authorizeUrl(attempt, false);
      let timer: ReturnType<typeof setInterval> | undefined;
      try {
        const reply = await this.awaitReply(attempt.state, (reject) => {
          timer = setInterval(() => {
            if (opened.closed) reject(new MicrosoftAuthRequiredError('The sign-in window was closed.', 'popup_closed'));
          }, CLOSED_POLL_MS);
        });
        return await this.finish(reply, attempt, generation);
      } finally {
        clearInterval(timer);
        try {
          if (!opened.closed) opened.close();
        } catch {
          // Already gone.
        }
      }
    })();
  }

  /** prompt=none in a hidden frame: answers only if Microsoft can sign in without showing anything. */
  private async signInHidden(): Promise<string> {
    const generation = this.generation;
    const attempt = this.prepared ?? (await newAttempt());
    if (this.prepared === attempt) this.prepared = null;
    let frame: { remove(): void } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await this.awaitReply(attempt.state, (reject) => {
        timer = setTimeout(
          () => reject(new MicrosoftAuthRequiredError('Microsoft did not answer in time.', 'silent_timeout')),
          SILENT_TIMEOUT_MS,
        );
        frame = this.openFrame(this.authorizeUrl(attempt, true));
      });
      return await this.finish(reply, attempt, generation);
    } finally {
      clearTimeout(timer);
      (frame as { remove(): void } | null)?.remove();
    }
  }

  /** Waits for auth.html's message with this state; messages with any other state are ignored. */
  private awaitReply(state: string, start: (reject: (error: Error) => void) => void): Promise<AuthMessage> {
    return new Promise<AuthMessage>((resolve, reject) => {
      const entry: Pending = {
        state,
        resolve: (m) => {
          this.drop(entry);
          resolve(m);
        },
        reject: (e) => {
          this.drop(entry);
          reject(e);
        },
      };
      this.pending.add(entry);
      this.unlisten ??= this.listen((message) => {
        for (const p of [...this.pending]) if (message.state === p.state) p.resolve(message);
      });
      start(entry.reject);
    });
  }

  private drop(entry: Pending): void {
    this.pending.delete(entry);
    if (this.pending.size === 0 && this.unlisten) {
      this.unlisten();
      this.unlisten = null;
    }
  }

  private async finish(reply: AuthMessage, attempt: Attempt, generation: number): Promise<string> {
    if (reply.error || !reply.code) {
      throw new MicrosoftAuthRequiredError('Microsoft sign-in did not finish.', reply.error ?? 'no_code');
    }
    const response = await this.tokenRequest({
      client_id: this.clientId,
      grant_type: 'authorization_code',
      code: reply.code,
      redirect_uri: this.redirectUri,
      code_verifier: attempt.verifier,
      scope: MICROSOFT_SCOPES,
    });
    // A new sign-in (perhaps another account) replaces whatever was remembered, even with nothing.
    return this.keep(response, true, generation);
  }

  private async refresh(): Promise<string> {
    const generation = this.generation;
    const refreshToken = this.refreshToken;
    if (!refreshToken) throw new MicrosoftAuthRequiredError('Sign in to Microsoft to keep saving.', 'sign_in_needed');
    try {
      const response = await this.tokenRequest({
        client_id: this.clientId,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        scope: MICROSOFT_SCOPES,
      });
      // Microsoft sends a new refresh token with each renewal: it replaces the one just used.
      return this.keep(response, false, generation);
    } catch (error) {
      // Refused (invalid_grant: ended, withdrawn, already replaced): forget it everywhere.
      if (error instanceof AuthRequiredError && this.refreshToken === refreshToken) this.setRefreshToken(null);
      throw error;
    }
  }

  /** `fresh`: the answer to a new sign-in, whose refresh token (or lack of one) replaces the old. */
  private keep(response: TokenResponse, fresh: boolean, generation: number): string {
    if (generation !== this.generation) {
      // The sign-in was forgotten while this was on its way: it must not come back.
      throw new MicrosoftAuthRequiredError('The sign-in was cancelled. Sign in to keep saving.', 'signed_out');
    }
    if (!response.access_token) throw new MicrosoftAuthRequiredError('Microsoft sent no token.', 'no_token');
    if (!hasAppFolderScope(response.scope)) {
      throw new MicrosoftAuthRequiredError('OneDrive access was not granted.', 'missing_scope');
    }
    this.accessToken = response.access_token;
    this.expiry = Date.now() + Number(response.expires_in ?? 0) * 1000;
    if (fresh) {
      // Signed in again: a later reload may renew quietly as before.
      try {
        this.storage?.removeItem(SIGNED_OUT_STORAGE_KEY);
      } catch {
        // Storage is blocked: memory only.
      }
    }
    if (response.refresh_token) this.setRefreshToken(response.refresh_token);
    else if (fresh) this.setRefreshToken(null);
    else this.changed();
    return response.access_token;
  }

  /** POST to the token endpoint. Network trouble and 5xx are OfflineError; a refusal is AuthRequired. */
  private async tokenRequest(form: Record<string, string>): Promise<TokenResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let status: number;
    let body: TokenResponse;
    try {
      const response = await this.fetchImpl(`${AUTHORITY}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form).toString(),
        signal: controller.signal,
      });
      status = response.status;
      const text = await response.text(); // a body cut off on the way is OfflineError too
      try {
        body = JSON.parse(text) as TokenResponse;
      } catch {
        body = {};
      }
    } catch {
      throw new OfflineError('Microsoft sign-in could not be reached.');
    } finally {
      clearTimeout(timer);
    }
    if (status >= 500 || status === 429) throw new OfflineError('Microsoft sign-in is not answering.');
    if (status !== 200 || body.error) {
      const code = typeof body.error === 'string' && /^[a-z_]{1,64}$/.test(body.error) ? body.error : 'token_refused';
      throw new MicrosoftAuthRequiredError('Microsoft needs you to sign in again.', code);
    }
    return body;
  }
}
