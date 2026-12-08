import { tabStorage, type SignInStorage } from './tabStorage';
import { AuthRequiredError, OfflineError } from './types';

export const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

/** Refresh this long before Google says the token expires. */
const EXPIRY_MARGIN_MS = 60_000;

/** The scopes asked of Google, as one string. */
const REQUESTED_SCOPES = `${DRIVE_FILE_SCOPE} ${DRIVE_APPDATA_SCOPE}`;

/** The one sessionStorage key that holds the Google Drive sign-in for this tab. */
export const GOOGLE_SIGN_IN_STORAGE_KEY = 'inkcomplete.gdrive.signin';
/**
 * Set (to '1', never a token) while the writer has pressed "Sign out in this tab" and not signed in
 * again since, so a reload in the tab does not ask Google quietly either.
 */
export const GOOGLE_SIGNED_OUT_STORAGE_KEY = 'inkcomplete.gdrive.signedout';
const SIGN_IN_STORAGE_VERSION = 1;
/** Longer than any access token; a value beyond it is not one. */
const MAX_TOKEN_LENGTH = 16_384;
/** Google's tokens last about an hour; a stored end further away than this is not one of them. */
const MAX_STORED_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** What is stored under GOOGLE_SIGN_IN_STORAGE_KEY, as JSON: the token Google gave and when it ends. */
interface StoredSignIn {
  v: typeof SIGN_IN_STORAGE_VERSION;
  /** The client id the token was issued to; one for another client id is removed unread. */
  clientId: string;
  /** The scopes this version of the app asks for; a token asked for with other scopes is removed. */
  asked: string;
  /** The scopes Google granted with the token (it must hold drive.file, as when it was accepted). */
  granted: string;
  accessToken: string;
  /** When Google's `expires_in` runs out, in milliseconds since 1970. */
  expiry: number;
}

const grantsDriveFile = (scope: string) => scope.split(' ').includes(DRIVE_FILE_SCOPE);

/** The subset of Google Identity Services (`google.accounts.oauth2`) used here. */
export interface GisTokenResponse {
  access_token: string;
  /** Seconds, as a string or number. */
  expires_in: string | number;
  /** Space-separated scopes actually granted. */
  scope?: string;
  error?: string;
}

export interface GisTokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

export interface GisApi {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback: (error: { type: string }) => void;
  }): GisTokenClient;
  hasGrantedAllScopes(response: GisTokenResponse, firstScope: string, ...restScopes: string[]): boolean;
  revoke(accessToken: string, done?: () => void): void;
}

interface Waiter {
  resolve: (token: string) => void;
  reject: (error: Error) => void;
}

let scriptPromise: Promise<GisApi> | null = null;

function loadGisScript(): Promise<GisApi> {
  scriptPromise ??= new Promise<GisApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api = (window as unknown as { google?: { accounts?: { oauth2?: GisApi } } }).google?.accounts?.oauth2;
      if (api) resolve(api);
      else reject(new OfflineError('Google sign-in could not be loaded.'));
    };
    script.onerror = () => reject(new OfflineError('Google sign-in could not be loaded.'));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    scriptPromise = null; // allow a retry once the network is back
    throw error;
  });
  return scriptPromise;
}

/** An AuthRequiredError that says why Google sign-in failed, so the UI can word it. */
export class GoogleAuthRequiredError extends AuthRequiredError {
  constructor(
    message: string,
    /** Google's error_callback type (popup_failed_to_open, popup_closed, unknown), or a short code. */
    readonly reason: string,
  ) {
    super(message);
  }
}

interface InFlight {
  promise: Promise<string>;
  interactive: boolean;
  generation: number;
}

/**
 * Google access token for Drive via the token model.
 *
 * The token model has no true silent refresh and no refresh token; a token lasts as long as Google's
 * `expires_in` says (about an hour), after which the writer may need to press Sign in once. Edits
 * keep saving on the device meanwhile.
 *
 * Since the owner's decision of 8 December 2026 the token and its end are kept in memory and in
 * this tab's sessionStorage (one key, GOOGLE_SIGN_IN_STORAGE_KEY), so a reload or an automatic
 * update in the same tab stays signed in until the token ends. Nothing renews it. It is never
 * written to localStorage, IndexedDB or a cookie, another tab or window never sees it, and it is
 * gone when the tab closes. setToken() is the only place that changes it, in memory and in storage
 * together. Where sessionStorage is missing or throws, the token lives in memory only, as before.
 * Nothing here is logged, and no error carries a token.
 *
 * `getToken(false)` and `getToken(true)` ask Google the same way (prompt ''): no account chooser or
 * consent when already granted, the needed screens otherwise. The difference is only that
 * `getToken(false)` may be blocked by the popup blocker when it is not called from a user gesture.
 * Any failure of it is an AuthRequiredError, and callers then show the sign-in button.
 */
export class GoogleAuth {
  private token: string | null = null;
  private expiry = 0;
  private client: GisTokenClient | null = null;
  private api: GisApi | null = null;
  private inFlight: InFlight | null = null;
  private waiter: (Waiter & { generation: number }) | null = null;
  private generation = 0;
  private needConsent = false;
  /** "Sign out in this tab" was pressed: only the writer's click may ask Google for a token. */
  private signedOut = false;
  private readonly listeners = new Set<() => void>();
  private readonly storage: SignInStorage | null;

  constructor(
    private readonly clientId: string,
    private readonly loadScript: () => Promise<GisApi> = loadGisScript,
    /** Where the sign-in is kept for the tab (default: this tab's sessionStorage); null keeps it in memory only. */
    storage?: SignInStorage | null,
  ) {
    this.storage = storage === undefined ? tabStorage() : storage;
    this.signedOut = this.readSignedOut();
    const stored = this.readStored();
    if (stored) {
      this.token = stored.accessToken;
      this.expiry = stored.expiry;
    }
  }

  /**
   * The token this tab stored for this client id and these scopes, if it has not ended. Anything
   * else under the key (ended, another client id, other scopes, another version, not JSON, not a
   * token) is removed. Never throws.
   */
  private readStored(): { accessToken: string; expiry: number } | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(GOOGLE_SIGN_IN_STORAGE_KEY);
      if (raw === null) return null;
      let stored: Partial<StoredSignIn> | null = null;
      try {
        stored = JSON.parse(raw) as Partial<StoredSignIn> | null;
      } catch {
        stored = null;
      }
      const now = Date.now();
      if (
        stored !== null &&
        typeof stored === 'object' &&
        stored.v === SIGN_IN_STORAGE_VERSION &&
        this.clientId !== '' &&
        stored.clientId === this.clientId &&
        stored.asked === REQUESTED_SCOPES &&
        typeof stored.granted === 'string' &&
        grantsDriveFile(stored.granted) &&
        typeof stored.accessToken === 'string' &&
        stored.accessToken !== '' &&
        stored.accessToken.length <= MAX_TOKEN_LENGTH &&
        typeof stored.expiry === 'number' &&
        Number.isFinite(stored.expiry) &&
        now < stored.expiry - EXPIRY_MARGIN_MS &&
        stored.expiry <= now + MAX_STORED_LIFETIME_MS
      ) {
        return { accessToken: stored.accessToken, expiry: stored.expiry };
      }
      this.storage.removeItem(GOOGLE_SIGN_IN_STORAGE_KEY);
    } catch {
      // Storage is blocked: memory only.
    }
    return null;
  }

  private readSignedOut(): boolean {
    try {
      return this.storage?.getItem(GOOGLE_SIGNED_OUT_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private markSignedOut(value: boolean): void {
    this.signedOut = value;
    try {
      if (value) this.storage?.setItem(GOOGLE_SIGNED_OUT_STORAGE_KEY, '1');
      else this.storage?.removeItem(GOOGLE_SIGNED_OUT_STORAGE_KEY);
    } catch {
      // Storage is blocked: this page remembers it, a reload does not.
    }
  }

  /** Calls `listener` whenever the sign-in held here starts or ends; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /**
   * The only place the token changes: in memory and in the tab's storage together, so the two
   * cannot disagree. null ends the sign-in held here. A storage that throws (private mode, no
   * room, switched off) leaves the token in memory only; nothing is shown or logged.
   */
  private setToken(held: { accessToken: string; expiry: number; granted: string } | null): void {
    this.token = held?.accessToken ?? null;
    this.expiry = held?.expiry ?? 0;
    for (const listener of [...this.listeners]) listener();
    if (!this.storage) return;
    try {
      if (held === null) {
        this.storage.removeItem(GOOGLE_SIGN_IN_STORAGE_KEY);
        return;
      }
      const stored: StoredSignIn = {
        v: SIGN_IN_STORAGE_VERSION,
        clientId: this.clientId,
        asked: REQUESTED_SCOPES,
        granted: held.granted,
        accessToken: held.accessToken,
        expiry: held.expiry,
      };
      this.storage.setItem(GOOGLE_SIGN_IN_STORAGE_KEY, JSON.stringify(stored));
    } catch {
      try {
        // Could not be written: an older token must not stay behind in its place.
        this.storage.removeItem(GOOGLE_SIGN_IN_STORAGE_KEY);
      } catch {
        // Storage is blocked: memory only.
      }
    }
  }

  isConfigured(): boolean {
    return this.clientId !== '';
  }

  getToken(interactive: boolean): Promise<string> {
    if (!this.isConfigured()) {
      return Promise.reject(new AuthRequiredError('Google Drive is not set up on this copy of Inkcomplete.'));
    }
    if (this.token && Date.now() < this.expiry - EXPIRY_MARGIN_MS) {
      return Promise.resolve(this.token);
    }
    // Ended (or about to): it is of no more use, in memory or in the tab's storage.
    if (this.token) this.setToken(null);
    if (this.signedOut && !interactive) {
      return Promise.reject(new GoogleAuthRequiredError('Signed out in this tab. Sign in to keep saving.', 'signed_out'));
    }
    const current = this.inFlight;
    if (current && current.generation !== this.generation) {
      // Invalidated while in flight: that response will be discarded, so wait for it and ask again.
      return current.promise.catch(() => undefined).then(() => this.getToken(interactive));
    }
    if (current) {
      if (interactive && !current.interactive) {
        // Do not inherit a failure of a non-interactive attempt; try again interactively.
        return current.promise.catch((error: unknown) => {
          if (error instanceof AuthRequiredError) return this.getToken(true);
          throw error;
        });
      }
      return current.promise;
    }
    const entry: InFlight = {
      interactive,
      generation: this.generation,
      promise: this.request(this.generation).finally(() => {
        if (this.inFlight === entry) this.inFlight = null;
      }),
    };
    this.inFlight = entry;
    return entry.promise;
  }

  /** Whether a token is held that getToken would return without asking Google (so nothing can prompt). */
  hasToken(): boolean {
    return this.token !== null && Date.now() < this.expiry - EXPIRY_MARGIN_MS;
  }

  /** The token was refused (a 401 from Drive) or must not be used: forget it, in memory and in the tab's storage. */
  invalidate(): void {
    this.generation += 1;
    this.setToken(null);
  }

  /**
   * "Sign out in this tab": forgets the token (as invalidate() does, so an answer already on its way
   * is discarded) and asks Google for nothing until the writer clicks to sign in, on this page or
   * after a reload in this tab. Nothing is revoked at Google and no request is made: other tabs
   * and devices stay signed in.
   */
  signOut(): void {
    this.markSignedOut(true);
    this.invalidate();
  }

  /**
   * Loads Google's sign-in script without asking for anything, so a later click can open the
   * sign-in window at once. Safe to call repeatedly; a failure is ignored (getToken tries again).
   */
  async preload(): Promise<void> {
    if (!this.isConfigured() || this.api) return;
    try {
      this.api ??= await this.loadScript();
    } catch {
      // Offline or blocked: getToken will report it when the writer acts.
    }
  }

  /**
   * With the script loaded, requestAccessToken runs synchronously from here, so a getToken(true)
   * called in a click opens Google's window while the click's user gesture is still live.
   */
  private request(generation: number): Promise<string> {
    if (this.api) {
      try {
        return this.ask(this.api, generation);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
    return this.loadScript().then((api) => {
      this.api ??= api;
      return this.ask(this.api, generation);
    });
  }

  private ask(api: GisApi, generation: number): Promise<string> {
    this.client ??= api.initTokenClient({
      client_id: this.clientId,
      scope: REQUESTED_SCOPES,
      callback: (response) => this.onResponse(api, response),
      error_callback: (error) =>
        this.settle(
          new GoogleAuthRequiredError('Google sign-in was closed or blocked. Sign in to keep saving.', error.type),
        ),
    });
    const client = this.client;
    const prompt = this.needConsent ? 'consent' : '';
    return new Promise<string>((resolve, reject) => {
      this.waiter = { resolve, reject, generation };
      client.requestAccessToken({ prompt });
    });
  }

  private onResponse(api: GisApi, response: GisTokenResponse): void {
    if (this.waiter && this.waiter.generation !== this.generation) {
      this.settle(new GoogleAuthRequiredError('The sign-in was cancelled. Sign in to keep saving.', 'invalidated'));
      return;
    }
    if (response.error || !response.access_token) {
      this.settle(new GoogleAuthRequiredError('Google needs you to sign in again.', response.error ?? 'no_token'));
      return;
    }
    if (!api.hasGrantedAllScopes(response, DRIVE_FILE_SCOPE)) {
      this.needConsent = true; // ask again with the consent screen next time
      this.settle(new GoogleAuthRequiredError('Google Drive access was not granted.', 'missing_scope'));
      return;
    }
    this.needConsent = false;
    if (this.signedOut) this.markSignedOut(false);
    // A new sign-in (perhaps another account) replaces whatever was held.
    this.setToken({
      accessToken: response.access_token,
      expiry: Date.now() + Number(response.expires_in) * 1000,
      granted: response.scope ?? '',
    });
    this.settle(response.access_token);
  }

  private settle(result: string | Error): void {
    const waiter = this.waiter;
    this.waiter = null;
    if (!waiter) return;
    if (typeof result === 'string') waiter.resolve(result);
    else waiter.reject(result);
  }
}
