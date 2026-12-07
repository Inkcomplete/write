// Light or dark, chosen in Settings (owner, step 7): kept on this device only and applied before
// the first paint, on the home page too; "Same as this device" is the app as it always was.
import { expect, test } from '@playwright/test';

const bg = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());

// No service worker: the app's scripts must come from the network, where the test can hold them back.
test.use({ colorScheme: 'dark', serviceWorkers: 'block' });

test('a dark device shows the dark theme until Light is chosen; the choice holds from the first paint after a reload', async ({ page }) => {
  await page.goto('./');
  expect(await bg(page)).toBe('#111719');
  await page.getByRole('link', { name: 'Settings' }).click();
  const group = page.getByRole('radiogroup', { name: 'Light or dark' });
  await expect(group.getByRole('radio', { name: 'Same as this device' })).toBeChecked();
  await group.getByRole('radio', { name: 'Light' }).check();
  expect(await bg(page)).toBe('#f4f6f5');

  // Before any of the app's script runs, the page is already light: with the app's scripts kept
  // from loading, only the page's own inline script can have set it (final review M2).
  await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
  await page.goto('./');
  expect(await page.evaluate(() => document.documentElement.dataset.theme ?? 'none')).toBe('light');
  expect(await bg(page)).toBe('#f4f6f5');
  await page.unroute(/\/assets\/.*\.js$/);
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  expect(await bg(page)).toBe('#f4f6f5');

  // Back to the device's own setting.
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('radiogroup', { name: 'Light or dark' }).getByRole('radio', { name: 'Same as this device' }).check();
  expect(await bg(page)).toBe('#111719');
  expect(await page.evaluate(() => localStorage.getItem('inkcomplete.theme'))).toBeNull();
});
