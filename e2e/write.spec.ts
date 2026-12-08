import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function addScene(page: Page) {
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
}

test('write, reload, text is still there', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await addScene(page);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('The crossing took longer.');
  await expect(page.getByText('4 words').first()).toBeVisible();
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('The crossing took longer.');
  await expect(page.locator('.binder-total')).toHaveText('4 words');
});

test('importing a Markdown manuscript makes chapters and scenes', async ({ page }) => {
  await newBook(page, 'Imported');
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# One\n\n## Dawn\n\nA b c.'),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(
    'Imported 1 chapter, 1 scene, 3 words.',
  );
  await page.getByRole('link', { name: 'Dawn' }).click();
  await expect(page.getByLabel('Scene text')).toContainText('A b c.');
});

test('export then import gives a second identical book', async ({ page }) => {
  await newBook(page, 'Twice Told');
  await addScene(page);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Once upon a draft.');
  await page.waitForTimeout(800);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath('book.zip');
  await (await download).saveAs(file);
  expect((await readFile(file)).length).toBeGreaterThan(0);

  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByLabel('Open a book from a zip file').setInputFiles(file);
  const books = page.locator('.books li').filter({ hasText: 'Twice Told' });
  await expect(books).toHaveCount(2);

  await books.nth(1).getByRole('link').click();
  await page.getByRole('navigation', { name: 'Binder' }).locator('a[data-row]').click();
  await expect(page.getByLabel('Scene text')).toContainText('Once upon a draft.');
});
