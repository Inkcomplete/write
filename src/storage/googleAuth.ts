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

/** Google access token for Drive via the token model. The token is kept in memory only. */
export class GoogleAuth {
  private token: string | null = null;
  private expiresAt = 0;
  private scopes: string[] = [];
  private client: GisTokenClient | null = null;
  private api: GisApi | null = null;
  private inFlight: Promise<string> | null = null;
  private waiter: Waiter | null = null;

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

  getToken(interactive: boolean): Promise<string> {
    if (!this.isConfigured()) {
      return Promise.reject(new AuthRequiredError('Google Drive is not set up on this copy of Inkcomplete.'));
    }
    if (this.token && Date.now() < this.expiresAt - EXPIRY_MARGIN_MS) {
      return Promise.resolve(this.token);
    }
    this.inFlight ??= this.request(interactive).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  invalidate(): void {
    this.token = null;
    this.expiresAt = 0;
    this.scopes = [];
  }

  async signOut(): Promise<void> {
    const token = this.token;
    this.invalidate();
    if (token && this.api) {
      const api = this.api;
      await new Promise<void>((resolve) => api.revoke(token, resolve));
    }
  }

  private async request(interactive: boolean): Promise<string> {
    const api = (this.api ??= await this.loadScript());
    this.client ??= api.initTokenClient({
      client_id: this.clientId,
      scope: `${DRIVE_FILE_SCOPE} ${DRIVE_APPDATA_SCOPE}`,
      callback: (response) => this.onResponse(api, response),
      error_callback: () =>
        this.settle(new AuthRequiredError('Google sign-in was closed or blocked. Sign in to keep saving.')),
    });
    const client = this.client;
    return new Promise<string>((resolve, reject) => {
      this.waiter = { resolve, reject };
      client.requestAccessToken({ prompt: interactive ? 'consent' : '' });
    });
  }

  private onResponse(api: GisApi, response: GisTokenResponse): void {
    if (response.error || !response.access_token) {
      this.settle(new AuthRequiredError('Google needs you to sign in again.'));
      return;
    }
    if (!api.hasGrantedAllScopes(response, DRIVE_FILE_SCOPE)) {
      this.settle(new AuthRequiredError('Google Drive access was not granted.'));
      return;
    }
    this.token = response.access_token;
    this.expiresAt = Date.now() + Number(response.expires_in) * 1000;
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
