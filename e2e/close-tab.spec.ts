import { expect, test } from '@playwright/test';

test('text typed just before closing the tab is kept', async ({ context, page }) => {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Last Minute');
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
  const book = page.url();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Written at the last second.');
  await page.close({ runBeforeUnload: true });

  const reopened = await context.newPage();
  await reopened.goto(book);
  await expect(reopened.getByLabel('Scene text')).toContainText('Written at the last second.');
});
