import { expect, type Page } from '@playwright/test';

/**
 * From a book: its storage screen, through the header's save status, which links there (step 6b).
 * Storage is no longer a header button; Settings has a Storage section that leads to the same screen.
 */
export async function openStorage(page: Page): Promise<void> {
  await page.getByRole('banner').locator('a.topbar-status').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeVisible();
}
