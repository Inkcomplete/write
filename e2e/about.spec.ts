import { expect, test } from '@playwright/test';

test('the home screen links to the About page, made from the README, which loads nothing from other sites', async ({ page: app, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const foreign: string[] = [];
  context.on('request', (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) foreign.push(r.url());
  });

  await app.goto('./');
  // With the app's service worker in control, the About page must still come from the site, not the app shell.
  await app.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await app.reload();
  await expect.poll(() => app.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  const link = app.locator('.home-footer').getByRole('link', { name: 'About' });
  await expect(link).toHaveAttribute('href', '/write/about/');
  const [page] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await expect(page).toHaveURL(/\/write\/about\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inkcomplete');
  await expect(page).toHaveTitle('About Inkcomplete');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', 'Every book starts unfinished.');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  // The README's sections for readers are there; the ones only developers need are not.
  await expect(page.getByRole('heading', { name: 'Your books are yours' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Develop', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Run your own copy' })).toHaveCount(0);

  // Every picture loads, and keeps its description.
  const images = page.locator('.doc img');
  const count = await images.count();
  expect(count).toBeGreaterThan(10);
  for (let i = 0; i < count; i++) {
    const img = images.nth(i);
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    expect(await img.getAttribute('alt')).not.toBe('');
  }

  // Links into the repository go to GitHub; the manual and the privacy page stay on the site.
  await expect(page.getByRole('link', { name: 'manual' }).first()).toHaveAttribute('href', '../manual/');
  await expect(page.getByRole('link', { name: 'privacy page' })).toHaveAttribute('href', '../privacy.html');
  await expect(page.getByRole('link', { name: 'Read more about why I did this' })).toHaveAttribute(
    'href',
    'https://github.com/Inkcomplete/write/blob/main/docs/backstory.md',
  );
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/Inkcomplete/write');

  // A link shows where the keyboard is.
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  expect(outline).not.toBe('none');

  await page.getByRole('link', { name: 'Back to the app' }).click();
  await expect(page).toHaveURL(/\/write\/$/);
  await expect(page.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
  expect(foreign).toEqual([]);
});

test('the About page fits a phone without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./about/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inkcomplete');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the About page answers without the slash too', async ({ page }) => {
  await page.goto('./about');
  await expect(page).toHaveURL(/\/write\/about\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inkcomplete');
});
