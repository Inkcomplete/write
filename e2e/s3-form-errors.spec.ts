// A mistake in the S3 form is seen where it is made: the sentence under the field, the field
// marked, both on screen, on a laptop and on a phone (final review I2). Nothing is sent.
import { expect, test, type Page } from '@playwright/test';
import { APP_ORIGIN } from './helpers/app';
import { openStorage } from './helpers/book';

const shots = process.env.SHOTS_DIR;

async function openForm(page: Page) {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Weir');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Weir' })).toBeVisible();
  await openStorage(page);
  await page.getByRole('button', { name: 'Use S3 storage' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect S3-compatible storage' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Fills every field with good values (Amazon's documentation example key), then `changes`. */
async function fill(dialog: ReturnType<Page['locator']>, changes: Record<string, string> = {}) {
  const values: Record<string, string> = {
    Endpoint: 'https://s3.eu-north-1.amazonaws.com',
    Region: 'eu-north-1',
    Bucket: 'my-bucket',
    'Access key ID': 'AKIAIOSFODNN7EXAMPLE',
    'Secret access key': 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    Passphrase: 'a long enough passphrase',
    'Repeat passphrase': 'a long enough passphrase',
    ...changes,
  };
  for (const [label, value] of Object.entries(values)) await dialog.getByLabel(label, { exact: true }).fill(value);
}

async function inView(page: Page, selector: ReturnType<Page['locator']>) {
  const box = (await selector.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
}

for (const [width, height] of [
  [1280, 800],
  [390, 800],
] as const) {
  test.describe(`at ${width}×${height}`, () => {
    test.use({ viewport: { width, height } });

    test('the bucket name in the address: the sentence is under the field, the field is marked, both in view', async ({ page }) => {
      const requests: string[] = [];
      page.on('request', (r) => {
        if (!r.url().startsWith(APP_ORIGIN)) requests.push(r.url());
      });
      const dialog = await openForm(page);
      const endpoint = dialog.getByLabel('Endpoint', { exact: true });
      await fill(dialog, { Endpoint: 'https://s3.example.com/my-bucket', Region: 'eu north' });
      await dialog.getByRole('button', { name: 'Connect' }).click();

      const sentence = dialog.getByText('Enter only the address, without the bucket name.', { exact: true });
      await expect(sentence).toBeVisible();
      await expect(endpoint).toBeFocused();
      await expect(endpoint).toHaveAttribute('aria-invalid', 'true');
      await expect(endpoint).toHaveAccessibleDescription(/Enter only the address, without the bucket name\./);
      await inView(page, sentence);
      await inView(page, endpoint);
      // The field looks different from one that is fine.
      const marked = await endpoint.evaluate((el) => getComputedStyle(el).borderTopColor);
      const plain = await dialog.getByLabel('Region', { exact: true }).evaluate((el) => getComputedStyle(el).borderTopColor);
      expect(marked).not.toBe(plain);
      if (shots) {
        await page.screenshot({ path: `${shots}/s3-form-error-${width}-light.png` });
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.screenshot({ path: `${shots}/s3-form-error-${width}-dark.png` });
        await page.emulateMedia({ colorScheme: 'light', forcedColors: 'active' });
        await page.screenshot({ path: `${shots}/s3-form-error-${width}-forced.png` });
        await page.emulateMedia({ forcedColors: 'none' });
      }

      // Fixing it and trying again moves the sentence to the next field it is about.
      await endpoint.fill('https://s3.example.com');
      await dialog.getByRole('button', { name: 'Connect' }).click();
      await expect(sentence).toHaveCount(0);
      await expect(endpoint).not.toHaveAttribute('aria-invalid', 'true');
      const region = dialog.getByLabel('Region', { exact: true });
      await expect(region).toBeFocused();
      await expect(region).toHaveAttribute('aria-invalid', 'true');
      expect(requests).toEqual([]);
    });

    test('a passphrase too short: the sentence under the passphrase, in view', async ({ page }) => {
      const dialog = await openForm(page);
      await fill(dialog, { Passphrase: 'short', 'Repeat passphrase': 'short' });
      await dialog.getByRole('button', { name: 'Connect' }).click();
      const pass = dialog.getByLabel('Passphrase', { exact: true });
      await expect(pass).toBeFocused();
      await expect(pass).toHaveAttribute('aria-invalid', 'true');
      const alert = dialog.getByRole('alert');
      await expect(alert).toHaveCount(1);
      await inView(page, alert);
      if (shots) await page.screenshot({ path: `${shots}/s3-form-passphrase-${width}.png` });
    });
  });
}
