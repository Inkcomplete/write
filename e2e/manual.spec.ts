import { expect, test } from '@playwright/test';

test('the app links to the manual, which is plain pages that load nothing from other sites', async ({ page }) => {
  const origin = new URL('http://localhost:4173').origin;
  const foreign: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) foreign.push(r.url());
  });

  await page.goto('./#/storage');
  // With the app's service worker in control, the manual must still come from the site, not the app shell.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.getByRole('link', { name: 'Manual' }).click();

  await expect(page).toHaveURL(/\/write\/manual\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Inkcomplete user manual');
  await expect(page).toHaveTitle('Inkcomplete manual');
  const side = page.getByRole('navigation', { name: 'Manual pages' });
  await expect(side.getByRole('link', { name: 'Contents' })).toHaveAttribute('aria-current', 'page');

  await side.getByRole('link', { name: 'Start a book' }).click();
  await expect(page).toHaveURL(/\/write\/manual\/start-a-book\.html$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('1. Start a book');
  await expect(page).toHaveTitle('1. Start a book · Inkcomplete manual');
  await expect(side.getByRole('link', { name: 'Start a book' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Previous and next page' })).toBeVisible();

  await page.getByRole('link', { name: 'Back to the app' }).click();
  await expect(page).toHaveURL(/\/write\/$/);
  await expect(page.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
  expect(foreign).toEqual([]);
});

test('the home screen links to the manual', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'Manual' })).toHaveAttribute('href', '/write/manual/');
});
