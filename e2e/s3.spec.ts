// S3-compatible storage end to end, against a fake S3 served over real HTTP on 127.0.0.1 (step 6,
// Task 9a; F3, F21, F25, F39). The browser makes real cross-origin requests, CORS preflights
// included, and every request is signed and checked. Only the fake's obviously fake keys are used:
// no real key, no real bucket.
//
// Covered: connect; two devices syncing a book both ways; a conflict resolved; notes syncing; lock
// with "Forget on this device", a wrong passphrase, unlock; removing the keys; a storage without
// conditional writes refused; no CORS at all; CORS hiding the ETag; addresses refused before
// anything is sent; a book kept in a storage this version does not know; and the secret key, the
// access key id and the passphrase searched for everywhere the app could have put them.
//
// No fixed sleeps: saves are pushed with the page clock, pulls with a focus event.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { APP_ORIGIN, APP_URL } from './helpers/app';
import { openStorage } from './helpers/book';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { startFakeS3Server, type FakeS3Server } from './helpers/fakeS3Server';
import { FAKE_S3_BUCKET, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3Options } from '../src/storage/testing/fakeS3';
import { createS3Client } from '../src/storage/s3/s3Client';

const PASS = 'a long storage passphrase';
const PASS_B = 'device B has its own passphrase';
const SAVED = 'Saved to S3 storage';

interface Device {
  name: string;
  context: BrowserContext;
  page: Page;
  console: string[];
  urls: string[];
}

/** One fake storage and the devices that use it; stray hosts are recorded and fail the test. */
class Rig {
  readonly stray: string[] = [];
  private readonly contexts: BrowserContext[] = [];
  readonly devices: Device[] = [];
  /** Other storages a test starts itself. */
  private readonly others: string[] = [];

  private constructor(
    private readonly browser: Browser,
    readonly server: FakeS3Server,
  ) {}

  static async start(browser: Browser, options: Omit<FakeS3Options, 'endpoint'> = {}): Promise<Rig> {
    return new Rig(browser, await startFakeS3Server(options));
  }

  async device(name: string): Promise<Device> {
    const context = await this.browser.newContext({ baseURL: APP_URL, serviceWorkers: 'block', acceptDownloads: true });
    const device: Device = { name, context, page: await context.newPage(), console: [], urls: [] };
    context.on('request', (request) => {
      const url = request.url();
      device.urls.push(url);
      const origin = new URL(url).origin;
      const known = origin === APP_ORIGIN || origin === this.server.endpoint || this.others.includes(origin);
      if (!known && !url.startsWith('blob:') && !url.startsWith('data:')) this.stray.push(`${request.method()} ${url}`);
    });
    device.page.on('console', (m) => device.console.push(m.text()));
    await device.page.clock.install();
    this.contexts.push(context);
    this.devices.push(device);
    return device;
  }

  /** Requests to this storage are expected too. */
  allow(endpoint: string): void {
    this.others.push(endpoint);
  }

  /** Object keys in the bucket, sorted. */
  keys(): string[] {
    return this.server.keys();
  }

  async close(): Promise<void> {
    for (const c of this.contexts) await c.close();
    await this.server.close();
    expect(this.stray, 'requests to hosts other than the app and the storage').toEqual([]);
  }
}

const status = (page: Page) => page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });
const regainFocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

async function pushNow(page: Page) {
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText(SAVED);
}

async function newBookWithScene(page: Page, title: string, scene: string, text: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await addScene(page, scene, text);
}

async function addScene(page: Page, scene: string, text: string) {
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill(scene);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(text);
  await expect(binder(page).getByRole('link', { name: scene })).toBeVisible();
}

async function openScene(page: Page, scene: string) {
  await binder(page).getByRole('link', { name: scene }).click();
  await expect(page.getByLabel('Scene title')).toHaveValue(scene);
}

async function typeAtEnd(page: Page, text: string) {
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

/** Fills the connection form in the open dialog and presses Connect. */
async function connect(page: Page, endpoint: string, opts: { passphrase?: string } = {}) {
  const dialog = page.getByRole('dialog', { name: 'Connect S3-compatible storage' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Endpoint', { exact: true }).fill(endpoint);
  await dialog.getByLabel('Region', { exact: true }).fill(FAKE_S3_REGION);
  await dialog.getByLabel('Bucket', { exact: true }).fill(FAKE_S3_BUCKET);
  await dialog.getByLabel('Access key ID').fill(FAKE_S3_KEYS.accessKeyId);
  await dialog.getByLabel('Secret access key').fill(FAKE_S3_KEYS.secretAccessKey);
  await dialog.getByLabel('Passphrase', { exact: true }).fill(opts.passphrase ?? PASS);
  await dialog.getByLabel('Repeat passphrase').fill(opts.passphrase ?? PASS);
  await dialog.getByRole('button', { name: 'Connect' }).click();
  return dialog;
}

/** From the book: Storage → Use S3 storage → the form → linked, then back to the book. */
async function linkToS3(page: Page, endpoint: string) {
  await openStorage(page);
  await page.getByRole('button', { name: 'Use S3 storage' }).click();
  await connect(page, endpoint);
  await expect(page.getByTestId('storage-status')).toHaveText(`Connected to ${FAKE_S3_BUCKET}. This book is now saved to S3 storage.`, { timeout: 15_000 });
  await page.goBack();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

/** Another device: Open a book from storage → Look in S3 storage → its own passphrase → the book. */
async function openOnSecondDevice(page: Page, endpoint: string, title: string) {
  await page.goto('./#/storage');
  await page.getByRole('button', { name: 'Look in S3 storage' }).click();
  await connect(page, endpoint, { passphrase: PASS_B });
  await page.getByRole('button', { name: `Open ${title}` }).click({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** A note on the whole scene that is open. */
async function noteOnScene(page: Page, text: string) {
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.getByRole('button', { name: /^Add a note \((Ctrl\+Alt|Cmd\+Option)\+M\)$/ }).click();
  await page.getByLabel('Note on the whole scene').fill(text);
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Note added.');
}

/** Everything this page keeps or shows: storage of every kind, the address, the page and its fields. */
function everythingKept(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const out: string[] = [location.href, JSON.stringify(history.state), document.documentElement.outerHTML];
    for (const input of Array.from(document.querySelectorAll('input, textarea'))) out.push((input as HTMLInputElement).value);
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) out.push(store.key(i)!, store.getItem(store.key(i)!) ?? '');
    }
    const text = (v: unknown) =>
      JSON.stringify(v, (_k, x: unknown) =>
        x instanceof ArrayBuffer ? new TextDecoder().decode(x) : ArrayBuffer.isView(x) ? new TextDecoder().decode(x as Uint8Array) : x,
      );
    for (const info of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      for (const name of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const r = db.transaction(name).objectStore(name).getAll();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
        out.push(`${info.name}/${name}`, text(rows));
      }
      db.close();
    }
    return out.join('\n');
  });
}

/** The zip of the open book, every file in it as text. */
async function zipText(page: Page): Promise<string> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath(`zip-${Date.now()}.zip`);
  await (await download).saveAs(file);
  const files = unzipSync(new Uint8Array(await readFile(file)));
  return Object.entries(files)
    .map(([name, bytes]) => `${name}\n${strFromU8(bytes)}`)
    .join('\n');
}

/**
 * F21: the secret key and the passphrases are nowhere; the access key id only inside the
 * Authorization header the storage needs (its credential scope).
 */
async function noSecretAnywhere(rig: Rig, zips: string[]) {
  const secret = FAKE_S3_KEYS.secretAccessKey;
  const keyId = FAKE_S3_KEYS.accessKeyId;
  const everywhere: [string, string][] = [];
  for (const d of rig.devices) {
    const kept = await everythingKept(d.page);
    // The search reached the keys' own rows (the connection is kept in plain words beside them).
    expect(kept).toContain('inkcomplete-settings/vault');
    expect(kept).toContain(rig.server.endpoint);
    everywhere.push([`${d.name}: kept`, kept]);
    everywhere.push([`${d.name}: console`, d.console.join('\n')]);
    everywhere.push([`${d.name}: request URLs`, d.urls.join('\n')]);
  }
  for (const r of rig.server.seen) {
    const { authorization, ...rest } = r.headers;
    everywhere.push([`${r.method} ${r.url}: headers`, JSON.stringify(rest)]);
    everywhere.push([`${r.method} ${r.url}: body`, r.body]);
    if (authorization) {
      expect(authorization).not.toContain(secret);
      expect(authorization).toMatch(new RegExp(`^AWS4-HMAC-SHA256 Credential=${keyId}/\\d{8}/${FAKE_S3_REGION}/s3/aws4_request, `));
    }
  }
  for (const [key, object] of rig.server.fake.objects) everywhere.push([`bucket: ${key}`, `${key}\n${new TextDecoder().decode(object.body)}`]);
  zips.forEach((z, i) => everywhere.push([`zip ${i}`, z]));
  expect(rig.server.seen.length).toBeGreaterThan(20);
  for (const [where, text] of everywhere) {
    for (const needle of [secret, keyId, PASS, PASS_B]) expect(text.includes(needle), `${needle} in ${where}`).toBe(false);
  }
}

test('two devices: connect, a book both ways, notes, a conflict kept both ways, and no secret anywhere', async ({ browser }) => {
  test.setTimeout(150_000);
  const rig = await Rig.start(browser);
  const { endpoint } = rig.server;
  const a = await rig.device('A');
  await newBookWithScene(a.page, 'The Salt Road', 'Dawn', 'The crossing took longer.');
  await linkToS3(a.page, endpoint);
  // The browser asked first: real CORS preflights reached the storage.
  expect(rig.server.seen.some((r) => r.method === 'OPTIONS')).toBe(true);
  expect(rig.keys().filter((k) => k.endsWith('/project.json'))).toHaveLength(1);
  expect(rig.keys().some((k) => k.includes('probe-'))).toBe(false);

  const b = await rig.device('B');
  await openOnSecondDevice(b.page, endpoint, 'The Salt Road');
  await openScene(b.page, 'Dawn');
  await expect(b.page.getByLabel('Scene text')).toHaveText('The crossing took longer.');
  await expect(status(b.page)).toHaveText(SAVED);

  // B → A: a new scene.
  await addScene(b.page, 'Ford', 'Nobody spoke.');
  await pushNow(b.page);
  await regainFocus(a.page);
  await openScene(a.page, 'Ford');
  await expect(a.page.getByLabel('Scene text')).toHaveText('Nobody spoke.', { timeout: 30_000 });

  // A → B: an edit, and a note.
  await openScene(a.page, 'Dawn');
  await typeAtEnd(a.page, ' The tide turned.');
  await noteOnScene(a.page, 'Check the tide tables.');
  await pushNow(a.page);
  // B opens the scene at once, perhaps while its pull is still writing it: either way the editor
  // ends with the pulled text, never the older one it may have read first.
  await regainFocus(b.page);
  await openScene(b.page, 'Dawn');
  await expect(b.page.getByLabel('Scene text')).toHaveText('The crossing took longer. The tide turned.', { timeout: 30_000 });
  await expect(b.page.getByRole('button', { name: 'Notes, 1 open' })).toBeVisible();
  expect(rig.keys().some((k) => /\/notes\/[^/]+$/.test(k))).toBe(true);

  // The same scene changed on both while offline: B gets the conflict screen and keeps both.
  await openScene(a.page, 'Ford');
  await openScene(b.page, 'Ford');
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await typeAtEnd(a.page, ' Left, said A.');
  await a.page.clock.fastForward(5_000);
  await typeAtEnd(b.page, ' Right, said B.');
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText('Offline · 1 change waiting');
  await a.context.setOffline(false);
  await regainFocus(a.page);
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText(SAVED);
  await b.context.setOffline(false);
  await regainFocus(b.page);
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText('Needs your attention');
  await expect(b.page.getByLabel('Scene text')).toHaveText('Nobody spoke. Right, said B.');
  await status(b.page).click();
  await expect(b.page.getByRole('region', { name: 'This device' })).toContainText('Right, said B.');
  await expect(b.page.getByRole('region', { name: 'Other device' })).toContainText('Left, said A.');
  await b.page.getByRole('button', { name: 'Keep both' }).click();
  await expect(b.page.getByText('Nothing needs your attention.')).toBeVisible();
  await expect(status(b.page)).toHaveText(SAVED);
  await b.page.getByRole('link', { name: 'Back to the book' }).click();
  await regainFocus(a.page);
  const stored = rig
    .keys()
    .filter((k) => k.includes('/manuscript/'))
    .map((k) => new TextDecoder().decode(rig.server.fake.objects.get(k)!.body))
    .join('\n');
  expect(stored).toContain('Nobody spoke. Left, said A.');
  expect(stored).toContain('Nobody spoke. Right, said B.');
  for (const d of [a, b]) await expect(binder(d.page).locator('a[data-row]'), d.name).toHaveCount(3);

  // Every save to the storage was conditional (GC2).
  for (const r of rig.server.seen.filter((r) => r.method === 'PUT')) {
    expect(r.headers['if-none-match'] === '*' || typeof r.headers['if-match'] === 'string', r.url).toBe(true);
  }
  await noSecretAnywhere(rig, [await zipText(a.page), await zipText(b.page)]);
  await rig.close();
});

test('locked keys: Forget on this device; the top bar asks to unlock; a wrong passphrase is refused; the right one syncs; Remove these keys', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const rig = await Rig.start(browser);
  const { page } = await rig.device('A');
  await newBookWithScene(page, 'Ferry', 'Crossing', 'First line.');
  await linkToS3(page, rig.server.endpoint);

  await page.getByRole('link', { name: 'Settings' }).click();
  const block = page.getByRole('region', { name: 'Storage keys' });
  await block.getByRole('button', { name: 'Forget on this device' }).click();
  await expect(block.getByText(`Keys saved for ${FAKE_S3_BUCKET} · locked on this device`)).toBeVisible();
  await page.getByRole('link', { name: 'Back to the book' }).click();

  await openScene(page, 'Crossing');
  await typeAtEnd(page, ' Second line.');
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText('Unlock to keep saving');
  const before = rig.server.seen.length;
  await page.reload();
  await expect(page.getByLabel('Scene text')).toHaveText('First line. Second line.'); // kept on the device
  await expect(status(page)).toHaveText('Unlock to keep saving');
  expect(rig.server.seen.length).toBe(before); // nothing is sent while locked

  await status(page).click();
  const card = page.getByRole('region', { name: 'S3-compatible storage' });
  await card.getByRole('button', { name: 'Unlock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Unlock your storage keys' });
  await dialog.getByLabel('Passphrase').fill('not the right passphrase');
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('That passphrase did not unlock your keys.');
  await dialog.getByLabel('Passphrase').fill(PASS);
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText(SAVED)).toBeVisible({ timeout: 15_000 });
  const scene = rig.keys().find((k) => k.includes('/manuscript/'))!;
  expect(new TextDecoder().decode(rig.server.fake.objects.get(scene)!.body)).toMatch(/\n---\nFirst line\. Second line\.$/);

  // Remove these keys: the bucket is untouched, the book stays, and it asks for the keys.
  const objects = rig.keys();
  await page.getByRole('link', { name: 'Settings' }).click();
  await block.getByRole('button', { name: 'Remove these keys' }).click();
  await page.getByRole('dialog', { name: 'Remove your storage keys?' }).getByRole('button', { name: 'Remove these keys' }).click();
  await expect(page.getByText('Your storage keys were removed from this device.')).toBeFocused();
  expect(rig.keys()).toEqual(objects);
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await openScene(page, 'Crossing');
  await typeAtEnd(page, ' Third.');
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText('Enter your storage keys to keep saving');
  expect(rig.keys()).toEqual(objects);
  await noSecretAnywhere(rig, []);
  await rig.close();
});

test('storage that cannot be used is refused at Connect and nothing is stored: no conditional writes, no CORS, ETag hidden, bad addresses', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const unsafe = await Rig.start(browser, { conditionalPut: false });
  const { page } = await unsafe.device('A');
  await newBookWithScene(page, 'Weir', 'One', 'Text.');
  await openStorage(page);
  const use = page.getByRole('button', { name: 'Use S3 storage' });

  const tryConnect = async (endpoint: string, sentence: string) => {
    await use.click();
    const dialog = await connect(page, endpoint);
    await expect(dialog.getByRole('alert')).toHaveText(sentence, { timeout: 15_000 });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(use).toBeFocused();
  };

  // G1 / F3: a storage that cannot refuse a save when the file changed elsewhere.
  await tryConnect(unsafe.server.endpoint, 'This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected.');
  expect(unsafe.keys()).toEqual([]);

  // F25: no CORS rule at all (the preflight is refused), while the browser is online.
  const other = await startFakeS3Server({ cors: 'none' });
  unsafe.allow(other.endpoint);
  const cors = { endpoint: other.endpoint };
  await tryConnect(cors.endpoint, 'The storage did not answer the browser. The address may be wrong, or the bucket’s CORS settings do not allow this site. See the setup guide.');
  expect(other.seen.filter((r) => r.method !== 'OPTIONS')).toEqual([]); // the browser sent nothing past the preflight
  // CORS that does not expose ETag.
  other.fake.setCors('no-expose-etag');
  await tryConnect(cors.endpoint, 'The storage answered, but the browser may not read the ETag header. Add ETag to the exposed headers in the bucket’s CORS settings. See the setup guide.');
  expect([...other.fake.objects.keys()]).toEqual([]);

  // Addresses refused before anything is sent.
  const sent = other.seen.length + unsafe.server.seen.length;
  await tryConnect(`${other.endpoint}/${FAKE_S3_BUCKET}`, 'Enter only the address, without the bucket name.');
  await tryConnect('http://s3.example.com', 'The address must start with https://.');
  expect(other.seen.length + unsafe.server.seen.length).toBe(sent);

  // Nothing was saved on the device, and the book is not linked.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Storage keys' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');
  await other.close();
  await unsafe.close();
});

test('a book kept in a storage this version does not know says to reload, and nothing is sent', async ({ browser }) => {
  const rig = await Rig.start(browser);
  const { page } = await rig.device('A');
  await newBookWithScene(page, 'Later', 'One', 'Written by a newer version.');
  await page.clock.fastForward(2_000);
  const bookId = new URL(page.url()).hash.split('/')[2]!;
  // What a newer version would leave: the book linked to a storage this version has no code for.
  await page.evaluate(async (projectId) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('inkcomplete');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('bindings', 'readwrite');
      tx.objectStore('bindings').put({ projectId, provider: 'webdav', ref: { id: 'x' } });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, bookId);
  await page.reload();
  await expect(status(page)).toHaveText('Needs your attention');
  await status(page).click();
  await expect(page.getByText('This book is kept in a storage this version of Inkcomplete does not know. Reload the page to update.').first()).toBeVisible();
  await page.goBack();
  await openScene(page, 'One');
  await expect(page.getByLabel('Scene text')).toHaveText('Written by a newer version.');
  expect(rig.server.seen).toEqual([]);
  await rig.close();
});

test('the fake S3 server carries a picture’s bytes over real HTTP exactly as sent, both ways (step 7, F31)', async () => {
  const server = await startFakeS3Server();
  try {
    const client = createS3Client({
      config: { endpoint: server.endpoint, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true },
      keys: async () => FAKE_S3_KEYS,
    });
    // Every byte value, and sequences that are not valid UTF-8 (a lone continuation byte, an overlong form, a cut-off sequence).
    const bytes = new Uint8Array([...Array.from({ length: 256 }, (_, i) => i), 0x80, 0xc0, 0xaf, 0xe2, 0x82, 0xff, 0xfe, 0xef, 0xbb, 0xbf]);
    const key = 'inkcomplete/book-abc123/images/k3v9q2m8x1ab.png';
    const { etag } = await client.putBytes(key, bytes, 'image/png', { ifNoneMatch: true });
    expect(server.fake.objects.get(key)!.body).toEqual(bytes);
    const put = server.seen.find((r) => r.method === 'PUT')!;
    expect(put.bytes).toEqual(bytes);
    expect(put.headers['content-type']).toBe('image/png');
    expect(put.status).toBe(200);
    expect(await client.getBytes(key)).toEqual({ bytes, etag });
    await expect(client.putBytes(key, bytes, 'image/png', { ifNoneMatch: true })).rejects.toThrow('refused the change (412)');
  } finally {
    await server.close();
  }
});
