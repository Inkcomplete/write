// Microsoft, faked at the network level for end-to-end tests. Every browser context is one device.
// Requests to https://login.microsoftonline.com and https://graph.microsoft.com are answered by one
// in-repo fake (src/storage/testing/fakeGraph.ts) shared by every device: the authorize page
// redirects straight back to the app's auth.html with a code (or an error), the token endpoint
// checks PKCE, and Graph serves one fake OneDrive. Any other request that leaves the app is
// recorded as stray and aborted, so no test can ever reach a real Microsoft (or other) host.
// Bodies pass through as bytes both ways, never decoded (a picture arrives in the fake and leaves
// it exactly as sent).
//
// The browser's pop-up blocker is imitated: window.open returns null unless the page has a live
// user gesture (a click or key press), as a real browser does for a sign-in pop-up.
import { expect, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import { APP_ORIGIN, APP_URL } from './app';
import { GRAPH, LOGIN, fakeGraph, type FakeGraph, type FakeGraphItem } from '../../src/storage/testing/fakeGraph';
import { isPicturePath } from '../../src/project/paths';

const REDIRECT_URI = `${APP_ORIGIN}/write/auth.html`;

/**
 * What the sign-in window does. `grant`: the writer signs in and accepts. `deny`: the writer
 * declines. `close`: the writer closes the window.
 */
export type MicrosoftSignInMode = 'grant' | 'deny' | 'close';

export interface MicrosoftDevice {
  name: string;
  context: BrowserContext;
  page: Page;
  signIn: MicrosoftSignInMode;
  /** Sign-in windows opened, and those the "browser" blocked for want of a click. */
  windowsOpened: number;
  popupsBlocked: number;
  /** Hidden prompt=none sign-in attempts. */
  silentAttempts: number;
  /** Every URL any page of this device requested, in order. */
  requested: string[];
  newPage(): Promise<Page>;
  setOffline(offline: boolean): Promise<void>;
}

const CORS = {
  'Access-Control-Allow-Origin': APP_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, content-type, if-match, content-range',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'retry-after',
};

/** Wraps window.open: blocked (null) without a live user gesture, counted either way. */
const POPUP_BLOCKER = `(() => {
  const open = window.open.bind(window);
  window.open = function (url, name, features) {
    const gesture = !!(navigator.userActivation && navigator.userActivation.isActive);
    window.__fakeMicrosoftWindow(gesture);
    return gesture ? open(url, name, features) : null;
  };
})();`;

export class FakeMicrosoft {
  readonly graph: FakeGraph = fakeGraph();
  /** Requests that left the app for a host the fake does not answer. Must stay empty. */
  readonly stray: string[] = [];
  /** client_id values the app sent to the authorize page. */
  readonly clientIds: string[] = [];
  /** scope values the app sent to the authorize page. */
  readonly scopes: string[] = [];
  /** redirect_uri values the app sent to the authorize page. */
  readonly redirectUris: string[] = [];
  private readonly devices: MicrosoftDevice[] = [];

  constructor(private readonly browser: Browser) {}

  async device(name: string): Promise<MicrosoftDevice> {
    const context = await this.browser.newContext({
      baseURL: APP_URL,
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 800 },
    });
    let offline = false;
    const device = {
      name,
      context,
      signIn: 'grant',
      windowsOpened: 0,
      popupsBlocked: 0,
      silentAttempts: 0,
      requested: [],
    } as unknown as MicrosoftDevice;

    await context.exposeFunction('__fakeMicrosoftWindow', (gesture: boolean) => {
      if (gesture) device.windowsOpened++;
      else device.popupsBlocked++;
    });
    await context.addInitScript(POPUP_BLOCKER);
    // A tab closed in the middle of a request (some tests close one on purpose) is not a failure.
    await context.route('**/*', (route) =>
      this.answer(device, route, () => offline).catch((e: unknown) => {
        if (!/has been closed/.test(String(e))) throw e;
      }),
    );

    device.newPage = async () => {
      const page = await context.newPage();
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

  private async answer(device: MicrosoftDevice, route: Route, isOffline: () => boolean): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    device.requested.push(request.url());
    if (url.origin === APP_ORIGIN) return route.fallback();
    if (url.protocol === 'https:' && (url.host === 'login.microsoftonline.com' || url.host === 'graph.microsoft.com')) {
      if (isOffline()) return route.abort('internetdisconnected');
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (request.url().startsWith(`${LOGIN}/authorize?`)) return this.authorizePage(device, route, url);
      if (request.url().startsWith(`${LOGIN}/token`) || request.url().startsWith(`${GRAPH}/`)) {
        const headers: Record<string, string> = {};
        for (const name of ['authorization', 'content-type', 'if-match', 'content-range']) {
          const value = await request.headerValue(name);
          if (value) headers[name] = value;
        }
        const body = request.postDataBuffer();
        const response = await this.graph.fetch(request.url(), {
          method: request.method(),
          headers,
          ...(body ? { body: new Uint8Array(body) } : {}),
        });
        const out: Record<string, string> = { ...CORS };
        response.headers.forEach((value, key) => {
          out[key] = value;
        });
        return route.fulfill({ status: response.status, headers: out, body: Buffer.from(await response.arrayBuffer()) });
      }
    }
    this.stray.push(`${device.name}: ${request.method()} ${request.url()}`);
    return route.abort('blockedbyclient');
  }

  /** The sign-in page: redirects back to auth.html at once, as a signed-in writer who accepts would see. */
  private authorizePage(device: MicrosoftDevice, route: Route, url: URL): Promise<void> {
    const p = url.searchParams;
    this.clientIds.push(p.get('client_id') ?? '');
    this.scopes.push(p.get('scope') ?? '');
    this.redirectUris.push(p.get('redirect_uri') ?? '');
    const silent = p.get('prompt') === 'none';
    if (silent) device.silentAttempts++;
    if (!silent && device.signIn === 'close') {
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<script>window.close()</script>' });
    }
    if (!silent) this.graph.authorizeMode = device.signIn === 'deny' ? 'deny' : 'grant';
    return route.fulfill({ status: 302, headers: { Location: this.graph.authorize(url.toString()) } });
  }

  /** Every device closes; then no request may have strayed and the app must have used the test client id. */
  async close(): Promise<void> {
    for (const device of this.devices) await device.context.close();
    expect(this.stray, 'requests to hosts the fake does not answer').toEqual([]);
    for (const id of this.clientIds) expect(id, 'the test build uses the test client id').toBe('test');
    for (const scope of this.scopes) expect(scope).toBe('Files.ReadWrite.AppFolder offline_access');
    for (const uri of this.redirectUris) expect(uri).toBe(REDIRECT_URI);
  }

  // ---- Reading the fake OneDrive ----

  /** Book folders in the app's own folder (in Apps). */
  bookFolders(): FakeGraphItem[] {
    return this.graph.children(this.graph.approotId()).filter((i) => i.content === null);
  }

  /** Every file of the one book folder with this name, by path. */
  private bookEntries(title: string): Array<[string, FakeGraphItem]> {
    const folders = this.bookFolders().filter((f) => f.name === title);
    expect(folders.map((f) => f.name), `one OneDrive folder for “${title}”`).toEqual([title]);
    const entries: Array<[string, FakeGraphItem]> = [];
    for (const item of this.graph.children(folders[0]!.id)) {
      if (item.content !== null) entries.push([item.name, item]);
      else for (const f of this.graph.children(item.id)) if (f.content !== null) entries.push([`${item.name}/${f.name}`, f]);
    }
    return entries;
  }

  /** The text files of the one book folder with this name, by path; picture files are left out. */
  book(title: string): Map<string, string> {
    return new Map(this.bookEntries(title).filter(([path]) => !isPicturePath(path)).map(([path, item]) => [path, this.graph.textOf(item.id)]));
  }

  /** The picture files of the one book folder with this name, by path, with their bytes as stored. */
  bookPictures(title: string): Map<string, Uint8Array> {
    return new Map(this.bookEntries(title).filter(([path]) => isPicturePath(path)).map(([path, item]) => [path, this.graph.bytesOf(item.id)]));
  }
}
