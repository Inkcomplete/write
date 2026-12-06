import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function addEntry(page: Page, type: string) {
  await page.getByRole('button', { name: 'Add to story bible' }).click();
  await page.getByRole('button', { name: type, exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(`Untitled ${type.toLowerCase()}`);
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
}

test('story bible: add, rename, alias, write, reload, switch, trash', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await expect(page.getByRole('heading', { name: 'Sideworld story bible' })).toBeVisible();
  await expect(page.getByText('In the beginning there was a map. The book came later. Much later.')).toBeVisible();
  await expect(page.getByText('No sidequests yet. The main quest thanks you.')).toBeVisible();
  await expect(page.getByText('Nothing here yet. Add the people and places of your book.')).toBeVisible();

  await addEntry(page, 'Character');
  const title = page.getByLabel('Title', { exact: true });
  await expect(title).toBeFocused();
  await page.keyboard.type('Mara Venn'); // the title was selected, so this replaces it
  await page.getByLabel('Also called').fill('Mar, the ferrywoman');
  await page.getByLabel('Entry text').click();
  await page.keyboard.type('Keeps the lighthouse.');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Mara Venn');
  await expect(page.getByLabel('Also called')).toHaveValue('Mar, the ferrywoman');
  await expect(page.getByLabel('Entry text')).toContainText('Keeps the lighthouse.');
  await expect(page.getByRole('link', { name: 'Mara Venn' })).toHaveAttribute('aria-current', 'page');

  await addEntry(page, 'Place');
  await page.keyboard.type('The Keep');
  await expect(page.getByRole('heading', { name: 'Places' })).toBeVisible();

  // To a scene and back: nothing lost.
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Low water.');
  await page.getByRole('link', { name: 'Mara Venn' }).click();
  await expect(page.getByLabel('Entry text')).toContainText('Keeps the lighthouse.');
  await page.getByRole('link', { name: 'Untitled scene' }).click();
  await expect(page.getByLabel('Scene text')).toContainText('Low water.');
  await expect(page.getByRole('link', { name: 'The Keep' })).toBeVisible();

  // Trash.
  await page.getByRole('link', { name: 'Mara Venn' }).click();
  await page.getByRole('button', { name: 'Move to trash' }).click();
  await expect(page.getByRole('dialog', { name: 'Move “Mara Venn” to the trash?' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(page.getByRole('link', { name: 'Mara Venn' })).toHaveCount(0);
  await expect(page.getByLabel('Title', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Characters' })).toHaveCount(0);
});

test('story bible at 390 px: no sideways scroll with the menu or an entry open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newBook(page, 'The Salt Road');
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  expect(await sideways()).toBe(false);
  await page.getByRole('button', { name: 'Add to story bible' }).click();
  expect(await sideways()).toBe(false);
  await page.getByRole('button', { name: 'Character', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
  await page.keyboard.type('A very long name for a character who never stops introducing themselves at length');
  await page.getByLabel('Also called').fill('Another very long alias, and one more alias that goes on and on and on');
  await page.getByLabel('Entry text').click();
  await page.keyboard.type('Averyveryverylongwordwithoutanyspacesatalltotestwrappingintheeditorarea.');
  expect(await sideways()).toBe(false);
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  expect(await sideways()).toBe(false);
});
