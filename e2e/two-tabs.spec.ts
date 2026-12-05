import { expect, test } from '@playwright/test';

test('a second tab on the same book says the book is open in another tab', async ({ context, page }) => {
  await page.goto('./');
  await page.getByLabel('Book title').fill('One Tab');
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
  const book = page.url();

  const second = await context.newPage();
  await second.goto(book);
  await expect(second.getByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();
  await expect(second.getByLabel('Scene text')).toHaveCount(0);

  // The home screen still works in the second tab.
  await second.getByRole('button', { name: 'Back to books' }).click();
  await expect(second.getByRole('link', { name: /One Tab/ })).toBeVisible();

  // Once the first tab leaves the book, the second can open it.
  await page.getByRole('link', { name: 'All books' }).click();
  await expect(page.getByLabel('Book title')).toBeVisible();
  await second.getByRole('link', { name: /One Tab/ }).click();
  await expect(second.getByRole('navigation', { name: 'Binder' })).toBeVisible();
});
