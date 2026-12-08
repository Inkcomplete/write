// Google, faked at the network level for end-to-end tests. Every browser context is one device.
// Requests to https://accounts.google.com/gsi/client get a stub of Google Identity Services that
// asks the test (through an exposed function) what the "sign-in window" does; requests to
// https://www.googleapis.com are answered by one in-repo fake Drive shared by every device.
// Any other request that leaves the app is recorded as stray and aborted, so no test can ever
// reach a real Google host. Bodies pass through as bytes both ways, never decoded (a picture
// arrives in the fake and leaves it exactly as sent).
import { expect, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { APP_ORIGIN, APP_URL } from './app';
import { APP_DATA_ID, FOLDER_MIME, MY_DRIVE_ID, fakeDrive, type FakeDrive, type FakeDriveFile } from '../../src/storage/testing/fakeDrive';

const GIS_URL = 'https://accounts.google.com/gsi/client';
const DRIVE_HOST = 'www.googleapis.com';
const SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata';

/**
 * What the sign-in window does when the app asks for a token.
 * `grant`: the writer allows Drive (only when the request comes from a click or key press, as a
 * real pop-up needs one; otherwise the browser blocks the pop-up). `deny`: the writer unticks the
 * Drive permission. `close`: the writer closes the window. `block`: the browser blocks the pop-up
 * even after a click.
 */
export type SignInMode = 'grant' | 'deny' | 'close' | 'block';

export interface Device {
  name: string;
  context: BrowserContext;
  page: Page;
  signIn: SignInMode;
  /** Requests for a token, and how many of them the "browser" blocked for want of a click. */
  tokenRequests: number;
  popupsBlocked: number;
  /** Every URL any page of this device requested, in order. */
  requested: string[];
  /** Drive API requests per page of this device. */
  driveRequests: Map<Page, number>;
  /** Opens another tab on this device, with the same fake clock set-up. */
  newPage(): Promise<Page>;
  /** Network off for this device (navigator.onLine false, Drive unreachable), or back on. */
  setOffline(offline: boolean): Promise<void>;
}

const STUB = `(() => {
  const oauth2 = {
    initTokenClient(config) {
      window.__fakeGoogleInit(config.client_id, config.scope);
      return {
        requestAccessToken(overrides) {
          // A real sign-in pop-up opens only from a user gesture.
          const gesture = !!(navigator.userActivation && navigator.userActivation.isActive);
          window.__fakeGoogleToken(gesture, (overrides && overrides.prompt) || '').then((answer) => {
            if (answer.errorType) config.error_callback({ type: answer.errorType });
            else config.callback(answer.response);
          });
        },
      };
    },
    hasGrantedAllScopes(response, ...scopes) {
      const granted = String(response.scope || '').split(' ');
      return scopes.every((s) => granted.includes(s));
    },
    revoke(token, done) {
      window.__fakeGoogleRevoke(token).then(() => done && done());
    },
  };
  window.google = window.google || {};
  window.google.accounts = window.google.accounts || {};
  window.google.accounts.oauth2 = oauth2;
})();`;

// Sharing (step 11) also removes a link (DELETE), sends a large copy in a resumable upload (PUT to
// the session address, with the X-Upload headers on the first request) and reads that address from
// the Location header.
const CORS = {
  'Access-Control-Allow-Origin': APP_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, content-type, x-upload-content-type, x-upload-content-length',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'retry-after, location',
};
/** Request headers handed to the fake Drive as they came. */
const PASSED_HEADERS = ['authorization', 'content-type', 'x-upload-content-type', 'x-upload-content-length'];

export class FakeGoogle {
  readonly drive: FakeDrive = fakeDrive();
  /** Requests that left the app for a host the fake does not answer. Must stay empty. */
  readonly stray: string[] = [];
  /** client_id values the app passed to initTokenClient. */
  readonly clientIds: string[] = [];
  /** Scopes the app asked for. */
  readonly scopes: string[] = [];
  private readonly devices: Device[] = [];

  constructor(private readonly browser: Browser) {}

  async device(name: string, options: { width?: number; height?: number; deviceScaleFactor?: number } = {}): Promise<Device> {
    const context = await this.browser.newContext({
      baseURL: APP_URL,
      // Requests a service worker makes are not routed; the app's worker does not handle these hosts anyway.
      serviceWorkers: 'block',
      viewport: { width: options.width ?? 1280, height: options.height ?? 800 },
      deviceScaleFactor: options.deviceScaleFactor ?? 1,
    });
    let offline = false;
    const device = {
      name,
      context,
      signIn: 'grant',
      tokenRequests: 0,
      popupsBlocked: 0,
      requested: [],
      driveRequests: new Map(),
    } as unknown as Device;

    await context.exposeFunction('__fakeGoogleInit', (clientId: string, scope: string) => {
      this.clientIds.push(clientId);
      this.scopes.push(scope);
    });
    await context.exposeFunction('__fakeGoogleToken', (gesture: boolean, _prompt: string) => {
      device.tokenRequests++;
      if (device.signIn === 'close') return { errorType: 'popup_closed' };
      if (!gesture || device.signIn === 'block') {
        device.popupsBlocked++;
        return { errorType: 'popup_failed_to_open' };
      }
      if (device.signIn === 'deny') {
        return { response: { access_token: this.drive.issueToken(), expires_in: 3599, scope: '' } };
      }
      return { response: { access_token: this.drive.issueToken(), expires_in: 3599, scope: SCOPES } };
    });
    await context.exposeFunction('__fakeGoogleRevoke', () => undefined);

    // A tab closed in the middle of a request (some tests close one on purpose) is not a failure.
    await context.route('**/*', (route) =>
      this.answer(device, route, () => offline).catch((e: unknown) => {
        if (!/has been closed/.test(String(e))) throw e;
      }),
    );

    device.newPage = async () => {
      const page = await context.newPage();
      // Time runs normally; tests jump it forward instead of waiting for the sync debounce.
      await page.clock.install();
      return page;
    };
    device.setOffline = async (value: boolean) => {
      offline = value;
      await context.setOffline(value);
    };
    device.page = await device.newPage();
    this.devices.push(device);
    return device;
  }

  private async answer(device: Device, route: Route, isOffline: () => boolean): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    device.requested.push(request.url());
    if (url.origin === APP_ORIGIN) return route.fallback();
    if (request.url() === GIS_URL || request.url().startsWith(`${GIS_URL}?`)) {
      if (isOffline()) return route.abort('internetdisconnected');
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: STUB });
    }
    if (url.protocol === 'https:' && url.host === DRIVE_HOST) {
      if (isOffline()) return route.abort('internetdisconnected');
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const page = request.frame().page();
      device.driveRequests.set(page, (device.driveRequests.get(page) ?? 0) + 1);
      const headers: Record<string, string> = {};
      for (const name of PASSED_HEADERS) {
        const value = await request.headerValue(name);
        if (value) headers[name] = value;
      }
      const body = request.postDataBuffer();
      const response = await this.drive.fetch(request.url(), {
        method: request.method(),
        headers,
        ...(body ? { body: new Uint8Array(body) } : {}),
      });
      const out: Record<string, string> = { ...CORS };
      response.headers.forEach((value, key) => {
        out[key] = value;
      });
      return route.fulfill({
        status: response.status,
        headers: out,
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    this.stray.push(`${device.name}: ${request.method()} ${request.url()}`);
    return route.abort('blockedbyclient');
  }

  /** Every device closes; then no request may have strayed and the app must have used the test client id. */
  async close(): Promise<void> {
    for (const device of this.devices) await device.context.close();
    expect(this.stray, 'requests to hosts the fake does not answer').toEqual([]);
    for (const id of this.clientIds) expect(id, 'the test build uses the test client id').toBe('test');
    for (const scope of this.scopes) expect(scope).toBe(SCOPES);
  }

  // ---- Reading the fake Drive ----

  private children(parentId: string): FakeDriveFile[] {
    return [...this.drive.files.values()].filter((f) => f.parents.includes(parentId));
  }

  /** Book folders in My Drive / Inkcomplete, not trashed. */
  bookFolders(): FakeDriveFile[] {
    const roots = this.children(MY_DRIVE_ID).filter((f) => f.name === 'Inkcomplete' && f.mimeType === FOLDER_MIME);
    return roots.flatMap((r) => this.children(r.id)).filter((f) => f.mimeType === FOLDER_MIME && !this.drive.isTrashed(f));
  }

  /** Every file of a book folder by path (`project.json`, `manuscript/<id>.md`, `images/<id>.jpg`, …), not trashed. */
  private bookEntries(folder: FakeDriveFile): Array<[string, FakeDriveFile]> {
    const entries: Array<[string, FakeDriveFile]> = [];
    for (const f of this.children(folder.id)) {
      if (this.drive.isTrashed(f)) continue;
      if (f.mimeType === FOLDER_MIME) {
        for (const g of this.children(f.id)) {
          if (!this.drive.isTrashed(g) && g.mimeType !== FOLDER_MIME) entries.push([`${f.name}/${g.name}`, g]);
        }
      } else {
        entries.push([f.name, f]);
      }
    }
    return entries;
  }

  /** The text files of a book folder by path (`project.json`, `manuscript/<id>.md`, …), not trashed; picture files are left out. */
  bookFiles(folder: FakeDriveFile): Map<string, string> {
    return new Map(
      this.bookEntries(folder)
        .filter(([, f]) => !f.mimeType.startsWith('image/'))
        .map(([path, f]) => [path, this.drive.textOf(f.id)]),
    );
  }

  /** The picture files of a book folder by path (`images/<id>.jpg`, `trash/<id>.png`), with their bytes as stored. */
  bookPictures(folder: FakeDriveFile): Map<string, Uint8Array> {
    return new Map(
      this.bookEntries(folder)
        .filter(([, f]) => f.mimeType.startsWith('image/'))
        .map(([path, f]) => [path, this.drive.bytesOf(f.id)]),
    );
  }

  /** The one book folder with this name. */
  book(title: string): Map<string, string> {
    const folders = this.bookFolders().filter((f) => f.name === title);
    expect(folders.map((f) => f.name), `one Drive folder for “${title}”`).toEqual([title]);
    return this.bookFiles(folders[0]!);
  }

  /** The text of an app file (settings.json, vault.json…) in the hidden app-data folder, or null. */
  appFile(name: string): string | null {
    const file = [...this.drive.files.values()].find(
      (f) => f.name === name && f.parents.includes(APP_DATA_ID) && !this.drive.isTrashed(f),
    );
    return file ? this.drive.textOf(file.id) : null;
  }

  /** Paths that two live files in one folder share (Drive allows it; the app must never make it). */
  duplicates(): string[] {
    const seen = new Map<string, number>();
    for (const f of this.drive.files.values()) {
      if (this.drive.isTrashed(f)) continue;
      const key = `${f.parents[0] ?? ''}/${f.name}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
  }
}
