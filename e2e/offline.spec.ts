import { expect, test } from '@playwright/test';

test('loads and saves with the network off', async ({ context, page }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Reload so the page is controlled by the active worker.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inkcomplete' })).toBeVisible();

  await page.getByLabel('Book title').fill('Offline Book');
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('No signal, still writing.');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('No signal, still writing.');
});

test('the lazily loaded manuscript importer works offline', async ({ context, page }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await page.getByLabel('Book title').fill('Offline Import');
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# One\n\n## Dawn\n\nA b c.'),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(
    'Imported 1 chapter, 1 scene, 3 words.',
  );
});
