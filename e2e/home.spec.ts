// The home page (step 6b): the books first, then starting a new book; the Manual in the top right corner.
import { expect, test, type Page } from '@playwright/test';

const shots = process.env.SHOTS_DIR;
test.use({ deviceScaleFactor: 2, colorScheme: 'dark' });

const sideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test('the home page: Manual top right; with no books the new-book form; with books, the books first', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./');
  await expect(page.getByText('No books on this device yet.')).toBeVisible();
  await expect(page.getByLabel('Book title')).toBeVisible();

  const manual = page.getByRole('link', { name: 'Manual' });
  await expect(manual).toHaveCount(1);
  await expect(manual).toHaveAttribute('target', '_blank');
  await expect(manual).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(manual.locator('svg')).toBeVisible();
  // The top right corner: above the form, at the right edge of the page's column.
  const box = (await manual.boundingBox())!;
  const form = (await page.getByLabel('Book title').boundingBox())!;
  const column = (await page.locator('main.home').boundingBox())!;
  expect(box.y + box.height).toBeLessThan(form.y);
  expect(column.x + column.width - (box.x + box.width)).toBeLessThan(40);
  await expect(page.locator('.home-footer').getByRole('link', { name: 'Privacy' })).toBeVisible();
  await expect(page.locator('.home-footer').getByRole('link', { name: 'Buy me a coffee' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/home-empty-1280.png`, fullPage: true });

  for (const title of ['The Salt Road', 'Harbour Lights']) {
    await page.getByLabel('Book title').fill(title);
    await page.getByRole('button', { name: 'Create book' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.getByRole('link', { name: 'All books' }).click();
  }
  const books = page.getByRole('list').first();
  await expect(books.getByRole('link')).toHaveCount(2);
  expect((await books.boundingBox())!.y).toBeLessThan((await page.getByLabel('Book title').boundingBox())!.y);
  await expect(page.getByText('No books on this device yet.')).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/home-books-1280.png`, fullPage: true });

  for (const width of [768, 360]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await sideScroll(page), `${width}`).toBe(false);
    await expect(manual).toBeInViewport({ ratio: 1 });
    if (shots) await page.screenshot({ path: `${shots}/home-books-${width}.png`, fullPage: true });
  }
});
