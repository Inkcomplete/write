import { expect, test } from '@playwright/test';
import { APP_ORIGIN } from './helpers/app';

test('the app links to the manual, which is plain pages that load nothing from other sites', async ({ page: app, context }) => {
  const origin = new URL(APP_ORIGIN).origin;
  const foreign: string[] = [];
  context.on('request', (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) foreign.push(r.url());
  });

  await app.goto('./#/storage');
  // With the app's service worker in control, the manual must still come from the site, not the app shell.
  await app.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await app.reload();
  await expect.poll(() => app.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  // The manual opens in a new tab, and the app stays where it was.
  const [page] = await Promise.all([context.waitForEvent('page'), app.getByRole('link', { name: 'Manual' }).click()]);
  await expect(app).toHaveURL(/#\/storage$/);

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

  // Back to the app and the brand are not outside links: they open the app in the same tab.
  await expect(page.getByRole('link', { name: 'Back to the app' })).not.toHaveAttribute('target', /.*/);
  await expect(page.getByRole('link', { name: 'Inkcomplete', exact: true })).not.toHaveAttribute('target', /.*/);
  const tabs = context.pages().length;
  await page.getByRole('link', { name: 'Back to the app' }).click();
  await expect(page).toHaveURL(/\/write\/$/);
  await expect(page.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();
  expect(context.pages()).toHaveLength(tabs);
  // A page that moved keeps its old address, answered by the site (not the app shell) with the service worker in control.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.goto('./manual/procrastinote-note-pages.html');
  await expect(page).toHaveURL(/\/write\/manual\/procrastinote-sketchpads\.html$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('29. Procrastinote: sketchpads');
  expect(foreign).toEqual([]);
});

test('the home screen links to the manual', async ({ page }) => {
  await page.goto('./');
  const manual = page.getByRole('link', { name: 'Manual' });
  await expect(manual).toHaveAttribute('href', '/write/manual/');
  await expect(manual).toHaveAttribute('target', '_blank');
  await expect(manual).toHaveAttribute('rel', 'noopener noreferrer');
});
