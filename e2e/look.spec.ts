// How the page looks, end to end (step 7, plan Task 9 Step 2): the four controls through `Aa`, kept
// after a reload and shown in Settings; the look reaches a second device through the storage (it is
// a synced setting, G3) while light or dark stays on each device; nothing is fetched from another
// origin. The typeface files themselves are checked in fonts.spec.ts, the theme switch in theme.spec.ts.
import { expect, test as base, type Page } from '@playwright/test';
import { APP_ORIGIN } from './helpers/app';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';

const test = base.extend<{ google: FakeGoogle }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

async function bookWithScene(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill('Dawn');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('The river dropped in the night.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('By morning the barges sat in the mud.');
}

async function chooseLook(page: Page) {
  await page.getByRole('button', { name: 'Aa, how the page looks' }).click();
  const look = page.getByRole('dialog', { name: 'How the page looks' });
  await look.getByLabel('Typeface').selectOption({ label: 'EB Garamond' });
  await look.getByLabel('Text size').fill('22');
  await look.getByLabel('Line spacing').selectOption({ label: 'Double' });
  await look.getByLabel('Page width').selectOption({ label: 'Narrow' });
  await page.keyboard.press('Escape');
  await expect(look).toBeHidden();
}

/** The chosen look, as the scene's text shows it. */
async function expectChosenLook(page: Page) {
  const text = page.locator('.manuscript').first();
  await expect(text).toHaveCSS('font-size', '22px');
  await expect(text).toHaveCSS('line-height', '44px');
  await expect(text).toHaveCSS('font-family', /^"EB Garamond"/);
  await expect(text).toHaveAttribute('data-spacing', 'double');
  // Narrow: 28.5em of 22 px, never wider than the space there is.
  const width = await text.evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeLessThanOrEqual(28.5 * 22 + 1);
  // Double has a first-line indent instead of a gap.
  await expect(text.locator('p').nth(1)).toHaveCSS('text-indent', '33px');
}

test('the four choices apply at once, stay after a reload and show in Settings; nothing comes from another origin', async ({ page, context }) => {
  const foreign: string[] = [];
  context.on('request', (r) => {
    const url = new URL(r.url());
    if (url.origin !== APP_ORIGIN && !['data:', 'blob:'].includes(url.protocol)) foreign.push(r.url());
  });
  await bookWithScene(page, 'The Salt Road');
  // The usual look first: no variables on the text.
  await expect(page.locator('.manuscript').first()).not.toHaveAttribute('style', /--write-/);
  await chooseLook(page);
  await expectChosenLook(page);

  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('The river dropped');
  await expectChosenLook(page);

  await page.getByRole('link', { name: 'Settings' }).click();
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'How the page looks' }) });
  await expect(section.getByLabel('Typeface')).toHaveValue(/garamond/i);
  await expect(section.getByText('22 px')).toBeVisible();
  // Back to the usual look, from Settings: the text is as it always was.
  await section.getByRole('button', { name: 'Back to the usual look' }).click();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'Dawn' }).click();
  await expect(page.getByLabel('Scene text')).toContainText('The river dropped');
  await expect(page.locator('.manuscript').first()).toHaveCSS('font-size', '18px');
  await expect(page.locator('.manuscript').first()).not.toHaveAttribute('data-spacing', 'double');
  expect(foreign).toEqual([]);
});

test('the look reaches a second device through the storage; light or dark stays on each device', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B');
  await bookWithScene(a.page, 'The Salt Road');
  await chooseLook(a.page);
  // Light on A only.
  await a.page.getByRole('link', { name: 'Settings' }).click();
  await a.page.getByRole('radiogroup', { name: 'Light or dark' }).getByRole('radio', { name: 'Light' }).check();
  await a.page.getByRole('link', { name: 'Back to the book' }).click();

  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await expect.poll(() => google.appFile('settings.json')).toContain('"look"');
  // The theme is not in the synced file.
  expect(google.appFile('settings.json')).not.toMatch(/theme|light/i);

  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open The Salt Road' }).click();
  await expect(b.page.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
  await b.page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'Dawn' }).click();
  await expect(b.page.getByLabel('Scene text')).toContainText('The river dropped');
  await expectChosenLook(b.page);
  expect(await b.page.evaluate(() => [localStorage.getItem('inkcomplete.theme'), document.documentElement.dataset.theme ?? null])).toEqual([null, null]);
  expect(await a.page.evaluate(() => localStorage.getItem('inkcomplete.theme'))).toBe('light');
});
