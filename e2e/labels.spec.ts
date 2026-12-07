import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const MANUSCRIPT = ['# River', '## Dawn\n\nA b c.', '## Mist\n\nD e.', '# Town', '## Market\n\nG h.'].join('\n\n');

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

test('labels and complete marks, set by keyboard, show in the binder, corkboard and plot grid and survive a reload', async ({ page }) => {
  await book(page);

  // Label a scene from its row menu, by keyboard.
  await binder(page).getByRole('button', { name: 'Actions for Dawn' }).focus();
  await page.keyboard.press('Enter');
  await binder(page).getByRole('button', { name: 'Labels…' }).focus();
  await page.keyboard.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Labels for “Dawn”' });
  await expect(picker.getByRole('checkbox', { name: 'Needs review' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(picker.getByRole('checkbox', { name: 'Needs review' })).toBeChecked();

  // Rename the label from Manage labels.
  await picker.getByRole('button', { name: 'Manage labels…' }).click();
  const manager = page.getByRole('dialog', { name: 'Manage labels' });
  await manager.getByRole('textbox', { name: 'Name of the label “Needs review”' }).fill('Check facts');
  await page.keyboard.press('Enter');
  await manager.getByRole('combobox', { name: 'Colour of the label “Check facts”' }).selectOption('Violet');
  await manager.getByRole('button', { name: 'Done' }).click();
  await expect(picker.getByRole('checkbox', { name: 'Check facts' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(binder(page).getByRole('button', { name: 'Actions for Dawn' })).toBeFocused();
  await expect(binder(page).getByRole('link', { name: 'Dawn Check facts' })).toBeVisible();

  // Complete both scenes of River; the binder then offers to mark the chapter.
  for (const scene of ['Dawn', 'Mist']) {
    await binder(page).getByRole('button', { name: `Actions for ${scene}` }).click();
    await binder(page).getByRole('button', { name: 'Mark as complete' }).click();
  }
  await expect(binder(page).getByRole('link', { name: 'Complete Mist' })).toBeVisible();
  await binder(page).getByRole('button', { name: 'Mark chapter as complete' }).click();
  await expect(binder(page).getByRole('button', { name: /^Complete River/ })).toBeVisible();

  // The filter dims rows without the label.
  await binder(page).getByLabel('Show:').selectOption('Check facts');
  await expect(binder(page).locator('.binder-row.dimmed', { hasText: 'Market' })).toBeVisible();
  await expect(binder(page).locator('.binder-row.dimmed', { hasText: 'Dawn' })).toHaveCount(0);
  await binder(page).getByLabel('Show:').selectOption('All');

  await page.reload();
  await expect(binder(page).getByRole('link', { name: 'Complete Dawn Check facts' })).toBeVisible();

  await page.getByRole('link', { name: /corkboard/i }).click();
  const river = page.getByRole('region', { name: /River/ });
  await expect(river.getByRole('heading')).toContainText('2 of 2 complete');
  await expect(river.getByRole('button', { name: 'Complete Dawn', exact: true })).toBeVisible();
  await expect(river.locator('.label-pill', { hasText: 'Check facts' })).toHaveClass(/label-violet/);

  await page.getByRole('link', { name: /plot grid/i }).click();
  const row = page.getByRole('rowheader', { name: /Dawn/ });
  await expect(row.getByRole('link', { name: 'Complete Dawn' })).toBeVisible();
  await expect(row.locator('.label-pill')).toHaveText('Check facts');
});

test('a chapter labelled “Needs review” by keyboard keeps its label after a reload, in the binder and on the corkboard', async ({ page }) => {
  await book(page);
  await binder(page).getByRole('button', { name: 'Actions for River' }).focus();
  await page.keyboard.press('Enter');
  await binder(page).getByRole('button', { name: 'Labels…' }).focus();
  await page.keyboard.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Labels for “River”' });
  await expect(picker.getByRole('checkbox', { name: 'Needs review' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(picker.getByRole('checkbox', { name: 'Needs review' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(binder(page).getByRole('button', { name: 'Actions for River' })).toBeFocused();
  await expect(binder(page).getByRole('button', { name: 'River Needs review' })).toBeVisible();

  await page.reload();
  await expect(binder(page).getByRole('button', { name: 'River Needs review' })).toBeVisible();
  await expect(binder(page).getByRole('button', { name: 'Town', exact: true })).toBeVisible();
  await page.getByRole('link', { name: /corkboard/i }).click();
  await expect(page.getByRole('region', { name: /River/ }).locator('.label-pill', { hasText: 'Needs review' })).toBeVisible();
  await expect(page.getByRole('region', { name: /Town/ }).locator('.label-pill')).toHaveCount(0);
});
