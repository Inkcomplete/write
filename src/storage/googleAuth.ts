import { AuthRequiredError, OfflineError } from './types';

export const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

/** Refresh this long before Google says the token expires. */
const EXPIRY_MARGIN_MS = 60_000;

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

const SIGN_OUT_TIMEOUT_MS = 5_000;

/**
 * Google access token for Drive via the token model. The token is kept in memory only.
 *
 * The token model has no true silent refresh; a token lasts about an hour, after which the writer may
 * need to press Sign in once. Edits keep saving on the device meanwhile.
 *
 * `getToken(false)` and `getToken(true)` ask Google the same way (prompt ''): no account chooser or
 * consent when already granted, the needed screens otherwise. The difference is only that
 * `getToken(false)` may be blocked by the popup blocker when it is not called from a user gesture.
 * Any failure of it is an AuthRequiredError, and callers then show the sign-in button.
 */
export class GoogleAuth {
  private token: string | null = null;
  private expiry = 0;
  private scopes: string[] = [];
  private client: GisTokenClient | null = null;
  private api: GisApi | null = null;
  private inFlight: InFlight | null = null;
  private waiter: (Waiter & { generation: number }) | null = null;
  private generation = 0;
  private needConsent = false;

  constructor(
    private readonly clientId: string,
    private readonly loadScript: () => Promise<GisApi> = loadGisScript,
  ) {}

  isConfigured(): boolean {
    return this.clientId !== '';
  }

  /** Scopes the writer actually granted to the current token (empty without a token). */
  grantedScopes(): string[] {
    return [...this.scopes];
  }

  /** When the current token lapses (ms since epoch), or null without a token. */
  expiresAt(): number | null {
    return this.token ? this.expiry : null;
  }

  getToken(interactive: boolean): Promise<string> {
    if (!this.isConfigured()) {
      return Promise.reject(new AuthRequiredError('Google Drive is not set up on this copy of Inkcomplete.'));
    }
    if (this.token && Date.now() < this.expiry - EXPIRY_MARGIN_MS) {
      return Promise.resolve(this.token);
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

  invalidate(): void {
    this.generation += 1;
    this.token = null;
    this.expiry = 0;
    this.scopes = [];
  }

  async signOut(): Promise<void> {
    const token = this.token;
    this.invalidate();
    if (token && this.api) {
      const api = this.api;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, SIGN_OUT_TIMEOUT_MS);
        api.revoke(token, () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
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
      scope: `${DRIVE_FILE_SCOPE} ${DRIVE_APPDATA_SCOPE}`,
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
    this.token = response.access_token;
    this.expiry = Date.now() + Number(response.expires_in) * 1000;
    this.scopes = (response.scope ?? '').split(' ').filter(Boolean);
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
