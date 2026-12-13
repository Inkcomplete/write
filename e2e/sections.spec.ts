import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const MANUSCRIPT = ['# River', '## Dawn\n\nA b c.', '## Mist\n\nD e.', '## Noon\n\nF g h i.'].join('\n\n');

async function book(page: Page) {
  await page.goto('./');
  await page.getByLabel('Book title').fill('The Salt Road');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(MANUSCRIPT),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
}

const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });

test('a section holds scenes (numbered 1.1.2) and a note page stays out of the numbers, counts, corkboard and plot grid', async ({ page }) => {
  await book(page);
  await expect(binder(page).getByText('9 words', { exact: true })).toBeVisible();

  // Add a section to the River chapter (chosen), then move two scenes into it by keyboard.
  await binder(page).getByRole('button', { name: /^River/ }).click();
  await binder(page).getByRole('button', { name: 'Add section' }).click();
  await expect(binder(page).getByRole('button', { name: /^Untitled section/ })).toBeVisible();
  for (const scene of ['Mist', 'Noon']) {
    await binder(page).getByRole('button', { name: `Actions for ${scene}` }).focus();
    await page.keyboard.press('Enter');
    await binder(page).getByRole('button', { name: 'Move into…' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('group', { name: `Move ${scene} into` }).getByRole('button', { name: 'Untitled section' }).press('Enter');
    await expect(binder(page).getByRole('button', { name: `Actions for ${scene}` })).toBeFocused();
  }

  // The scene header names the section.
  await binder(page).getByRole('link', { name: 'Noon' }).click();
  await expect(page.getByText('Chapter 1 · Section 1.2 · Scene 2')).toBeVisible();

  // Turn Dawn into a note page: marked, not counted in the total, text kept.
  await binder(page).getByRole('button', { name: 'Actions for Dawn' }).click();
  await binder(page).getByRole('button', { name: 'Turn into a sketchpad' }).click();
  await expect(binder(page).getByRole('link', { name: 'Sketchpad Dawn' })).toBeVisible();
  await expect(binder(page).getByText('6 words', { exact: true })).toBeVisible();
  await binder(page).getByRole('link', { name: 'Sketchpad Dawn' }).click();
  await expect(page.getByText('Not part of the book.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Sketchpad text' })).toContainText('A b c.');

  // A new note page at the top level opens in the same editor.
  await binder(page).getByRole('button', { name: 'Add sketchpad' }).click();
  await expect(binder(page).getByRole('link', { name: 'Sketchpad Untitled sketchpad' })).toBeVisible();

  await page.reload();
  await expect(binder(page).getByRole('link', { name: 'Sketchpad Dawn' })).toBeVisible();
  // After the reload the book's total still leaves the note page's three words out.
  await expect(binder(page).locator('.binder-total')).toHaveText('6 words');
  await expect(binder(page).getByRole('button', { name: /^Untitled section/ })).toBeVisible();

  await page.getByRole('link', { name: /corkboard/i }).click();
  const river = page.getByRole('region', { name: /River/ });
  await expect(river.getByRole('heading')).toContainText('2 scenes');
  const noon = river.getByRole('button', { name: 'Noon', exact: true }).locator('xpath=ancestor::li');
  await expect(noon.getByText('1.1.2')).toBeVisible();
  await expect(noon.getByText('Section 1.1 · Untitled section')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dawn', exact: true })).toHaveCount(0);

  await page.getByRole('link', { name: /plot grid/i }).click();
  await expect(page.getByRole('rowheader', { name: /Noon/ })).toContainText('1.1.2');
  await expect(page.getByRole('rowheader', { name: /Dawn/ })).toHaveCount(0);
});

test('a section’s menu adds a scene inside that section, last, and opens it (owner, 8 Dec)', async ({ page }) => {
  await book(page);
  await binder(page).getByRole('button', { name: /^River/ }).click();
  await binder(page).getByRole('button', { name: 'Add section' }).click();
  await expect(binder(page).getByRole('button', { name: /^Untitled section/ })).toBeVisible();

  // By keyboard: the section's ⋯ menu, then Add scene, which stands just above Add note page.
  await binder(page).getByRole('button', { name: 'Actions for Untitled section' }).focus();
  await page.keyboard.press('Enter');
  const menu = page.locator('.row-menu');
  const items = await menu.getByRole('button').allTextContents();
  expect(items.indexOf('Add scene')).toBe(items.indexOf('Add sketchpad') - 1);
  await menu.getByRole('button', { name: 'Add scene' }).press('Enter');

  // The new scene is open, in the section (the header names it), after the chapter's three scenes.
  const added = binder(page).getByRole('link', { name: /Untitled scene/ });
  await expect(added).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText(/^Chapter 1 · Section 1\.\d · Scene 1$/)).toBeVisible();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Rain came.');
  await expect(binder(page).getByText('11 words', { exact: true })).toBeVisible();

  // It is still inside the section after a reload.
  await page.reload();
  await binder(page).getByRole('link', { name: /Untitled scene/ }).click();
  await expect(page.getByText(/^Chapter 1 · Section 1\.\d · Scene 1$/)).toBeVisible();
  await expect(page.getByLabel('Scene text')).toHaveText('Rain came.');
});

test('a scene is renamed from its row menu: the binder and the scene card show it, and a reload keeps it', async ({ page }) => {
  await book(page);
  await binder(page).getByRole('link', { name: /^Mist/ }).click();
  await expect(page.getByLabel('Scene text')).toHaveText('D e.');

  await binder(page).getByRole('button', { name: 'Actions for Mist' }).click();
  await binder(page).getByRole('button', { name: 'Rename' }).click();
  const field = binder(page).getByRole('textbox', { name: 'Scene title' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Mist');
  await field.fill('Morning fog');
  await field.press('Enter');

  const row = binder(page).getByRole('link', { name: /^Morning fog/ });
  await expect(row).toBeFocused();
  await expect(page.locator('#card-title')).toHaveValue('Morning fog');

  await page.reload();
  await expect(binder(page).getByRole('link', { name: /^Morning fog/ })).toBeVisible();
  await expect(binder(page).getByRole('link', { name: /^Mist/ })).toHaveCount(0);
  await expect(page.locator('#card-title')).toHaveValue('Morning fog');
});
