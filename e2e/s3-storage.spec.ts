// S3-compatible storage from the writer's side (step 6, Task 5a): connect, a book on two devices,
// lock and unlock the keys, a wrong passphrase, a storage that is refused, and removing the keys.
//
// The storage is the in-memory fake (src/storage/testing/fakeS3.ts) answering the app's requests
// through Playwright routing, signature checks on, one fake shared by both devices (each device is
// its own browser context). Only the fake's obviously fake keys are used. Any request to a host
// other than the app and the fake storage is recorded as stray and fails the test. (Task 9a adds
// the real HTTP server, CORS preflights included, and the secret-leak search.)
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION, type FakeS3, type FakeS3Options } from '../src/storage/testing/fakeS3';

const APP_ORIGIN = 'http://localhost:4173';
const PASS = 'a long storage passphrase';
const SAVED = 'Saved to S3 storage';

interface Device {
  context: BrowserContext;
  page: Page;
}

class Storage {
  readonly fake: FakeS3;
  readonly stray: string[] = [];
  private readonly contexts: BrowserContext[] = [];

  constructor(
    private readonly browser: Browser,
    options: FakeS3Options = {},
  ) {
    this.fake = createFakeS3(options);
  }

  async device(): Promise<Device> {
    const context = await this.browser.newContext({ baseURL: 'http://localhost:4173/write/', serviceWorkers: 'block' });
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === APP_ORIGIN) return route.fallback();
      if (url.origin !== FAKE_S3_ENDPOINT) {
        this.stray.push(`${request.method()} ${request.url()}`);
        return route.abort('blockedbyclient');
      }
      const method = request.method();
      const answer = await this.fake.handle(
        new Request(request.url(), {
          method,
          headers: await request.allHeaders(),
          body: method === 'PUT' ? new Uint8Array(request.postDataBuffer() ?? Buffer.alloc(0)) : undefined,
        }),
      );
      const headers: Record<string, string> = {};
      answer.headers.forEach((value, name) => (headers[name] = value));
      return route.fulfill({ status: answer.status, headers, body: Buffer.from(await answer.arrayBuffer()) });
    });
    const page = await context.newPage();
    await page.clock.install();
    this.contexts.push(context);
    return { context, page };
  }

  /** Keys of the objects in the bucket, sorted. */
  keys(): string[] {
    return [...this.fake.objects.keys()].sort();
  }

  /**
   * The bucket's keys once they have stopped changing for a second: a push still in flight
   * (a scene, the settings) cannot then land after the snapshot is taken.
   */
  async settledKeys(): Promise<string[]> {
    let last = this.keys();
    let since = Date.now();
    await expect
      .poll(
        () => {
          const now = this.keys();
          if (now.join('\n') !== last.join('\n')) {
            last = now;
            since = Date.now();
          }
          return Date.now() - since;
        },
        { message: 'the bucket keeps changing', timeout: 20_000, intervals: [100] },
      )
      .toBeGreaterThanOrEqual(1_000);
    return last;
  }

  async close(): Promise<void> {
    for (const c of this.contexts) await c.close();
    expect(this.stray, 'requests to hosts other than the app and the storage').toEqual([]);
  }
}

function status(page: Page) {
  return page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
}

const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });

async function newBookWithScene(page: Page, title: string, scene: string, text: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill(scene);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(text);
  await expect(binder(page).getByRole('link', { name: scene })).toBeVisible();
}

/** Fills the connection form in the open dialog and presses Connect. */
async function connect(page: Page, opts: { passphrase?: string } = {}) {
  const dialog = page.getByRole('dialog', { name: 'Connect S3-compatible storage' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Endpoint', { exact: true }).fill(FAKE_S3_ENDPOINT);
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
async function linkToS3(page: Page) {
  await page.getByRole('link', { name: 'Storage' }).click();
  await page.getByRole('button', { name: 'Use S3 storage' }).click();
  await connect(page);
  await expect(page.getByTestId('storage-status')).toHaveText(`Connected to ${FAKE_S3_BUCKET}. This book is now saved to S3 storage.`, {
    timeout: 15_000,
  });
  await page.goBack();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

test('connect on one device, open on another, and edits travel both ways', async ({ browser }) => {
  const storage = new Storage(browser);
  const a = await storage.device();
  await newBookWithScene(a.page, 'The Salt Road', 'Dawn', 'The crossing took longer.');
  await linkToS3(a.page);
  const book = storage.keys().filter((k) => k.endsWith('/project.json'));
  expect(book).toHaveLength(1);
  expect(storage.keys().some((k) => k.includes('probe-'))).toBe(false);

  // Device B: Open a book from storage → Look in S3 storage → the same keys, its own passphrase.
  const b = await storage.device();
  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in S3 storage' }).click();
  await connect(b.page, { passphrase: 'device B has its own passphrase' });
  await b.page.getByRole('button', { name: 'Open The Salt Road' }).click({ timeout: 15_000 });
  await expect(b.page.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
  await binder(b.page).getByRole('link', { name: 'Dawn' }).click();
  await expect(b.page.getByLabel('Scene text')).toHaveText('The crossing took longer.');
  await expect(status(b.page)).toHaveText(SAVED);

  // B writes; A pulls when its window regains focus.
  await b.page.getByLabel('Scene text').click();
  await b.page.keyboard.press('Control+End');
  await b.page.keyboard.type(' Nobody spoke.');
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText(SAVED);
  await binder(a.page).getByRole('link', { name: 'Dawn' }).click();
  await a.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(a.page.getByLabel('Scene text')).toHaveText('The crossing took longer. Nobody spoke.');
  // Every save to the storage was conditional.
  await storage.close();
});

test('locked keys: the top bar says so; a wrong passphrase is refused, the right one syncs again', async ({ browser }) => {
  const storage = new Storage(browser);
  const { page } = await storage.device();
  await newBookWithScene(page, 'Ferry', 'Crossing', 'First line.');
  await linkToS3(page);

  await page.getByRole('link', { name: 'Settings' }).click();
  const block = page.getByRole('region', { name: 'Storage keys' });
  await expect(block.getByText(`Keys saved for ${FAKE_S3_BUCKET} · unlocked on this device`)).toBeVisible();
  await block.getByRole('button', { name: 'Forget on this device' }).click();
  await expect(block.getByText(`Keys saved for ${FAKE_S3_BUCKET} · locked on this device`)).toBeVisible();
  await page.getByRole('link', { name: 'Back to the book' }).click();

  // An edit while locked stays on the device and the top bar asks to unlock.
  await binder(page).getByRole('link', { name: 'Crossing' }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Second line.');
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText('Unlock to keep saving');
  await status(page).click();
  await expect(page.getByRole('heading', { name: 'Where this book is kept' })).toBeVisible();
  const card = page.getByRole('region', { name: 'S3-compatible storage' });
  await expect(card.getByText('Unlock your storage keys to keep saving there.')).toBeVisible();
  await card.getByRole('button', { name: 'Unlock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Unlock your storage keys' });
  await dialog.getByLabel('Passphrase').fill('not the right passphrase');
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('That passphrase did not unlock your keys.');
  await dialog.getByLabel('Passphrase').fill(PASS);
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText(SAVED)).toBeVisible({ timeout: 15_000 });
  const scene = storage.keys().find((k) => k.includes('/manuscript/'))!;
  expect(new TextDecoder().decode(storage.fake.objects.get(scene)!.body)).toContain('First line. Second line.');
  await storage.close();
});

test('a storage that cannot refuse a changed save is not connected, and nothing is stored', async ({ browser }) => {
  const storage = new Storage(browser, { conditionalPut: false });
  const { page } = await storage.device();
  await newBookWithScene(page, 'Weir', 'One', 'Text.');
  await page.getByRole('link', { name: 'Storage' }).click();
  await page.getByRole('button', { name: 'Use S3 storage' }).click();
  const dialog = await connect(page);
  await expect(dialog.getByRole('alert')).toHaveText(
    'This storage cannot refuse a save when the file has changed on another device, so Inkcomplete cannot keep your text safe there. It was not connected.',
    { timeout: 15_000 },
  );
  expect(storage.keys()).toEqual([]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Use S3 storage' })).toBeFocused();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Storage keys' })).toHaveCount(0);
  await storage.close();
});

test('removing the keys asks first, leaves the bucket and the book, and the book asks for the keys', async ({ browser }) => {
  const storage = new Storage(browser);
  const { page } = await storage.device();
  await newBookWithScene(page, 'Harbour', 'Quay', 'Gulls.');
  await linkToS3(page);
  const before = await storage.settledKeys();

  await page.getByRole('link', { name: 'Settings' }).click();
  const block = page.getByRole('region', { name: 'Storage keys' });
  await block.getByRole('button', { name: 'Remove these keys' }).click();
  const confirm = page.getByRole('dialog', { name: 'Remove your storage keys?' });
  await expect(confirm).toContainText('Nothing in the bucket is changed.');
  await confirm.getByRole('button', { name: 'Remove these keys' }).click();
  await expect(page.getByText('Your storage keys were removed from this device.')).toBeVisible();
  expect(await storage.settledKeys()).toEqual(before);

  await page.getByRole('link', { name: 'Back to the book' }).click();
  await binder(page).getByRole('link', { name: 'Quay' }).click();
  await expect(page.getByLabel('Scene text')).toHaveText('Gulls.');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(' More.');
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText('Enter your storage keys to keep saving');
  await storage.close();
});
