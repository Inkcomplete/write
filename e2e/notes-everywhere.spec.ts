import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Notes on binder rows and Sideworld entries (Task 8), on Plotris cells and lines and Make a Scene
// cards (Task 9), and Attach to… (Task 9b). Every note survives a reload.
test.use({ viewport: { width: 1600, height: 900 } });

const MANUSCRIPT = ['# The Storm', '## Night ferry', 'The lamp was dark.', '## Landfall', 'They reached the shore.', '# The Calm', '## Morning', 'Gulls.'].join(
  '\n\n',
);

async function book(page: Page) {
  await page.goto('./');
  await page.getByLabel('Book title').fill('The Salt Road');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
  await page.getByLabel('Import a manuscript').setInputFiles({ name: 'draft.md', mimeType: 'text/markdown', buffer: Buffer.from(MANUSCRIPT) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
}

// The count's words are read after the title; a browser may put a space between the two.
const named = (title: string, n: number) => new RegExp(`^${title}\\s?, ${n} notes?$`);
const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });
const live = (page: Page) => page.getByRole('status', { name: 'Note changes' });

async function addInDialog(page: Page, line: string, text: string) {
  const dialog = page.getByRole('dialog', { name: 'Add a note' });
  await expect(dialog).toContainText(line);
  await dialog.getByLabel('Note').fill(text);
  await dialog.getByRole('button', { name: 'Add note' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(live(page)).toHaveText('Note added.');
}

test('a note on a chapter from the binder: counted, See its notes, Go to lands on the row, after a reload', async ({ page }) => {
  await book(page);
  await binder(page).getByRole('button', { name: 'Actions for The Storm' }).click();
  await binder(page).getByRole('button', { name: 'Add a note…' }).click();
  await addInDialog(page, 'On The Storm', 'Split this chapter?');
  await expect(binder(page).getByRole('button', { name: named('The Storm', 1) })).toBeVisible();
  await expect(binder(page).getByRole('button', { name: 'Actions for The Storm' })).toBeFocused();

  await page.reload();
  await expect(binder(page).getByRole('button', { name: named('The Storm', 1) })).toBeVisible();
  await binder(page).getByRole('button', { name: 'Actions for The Storm' }).click();
  await binder(page).getByRole('button', { name: 'See its notes' }).click();
  await expect(page.getByText('Only the notes on The Storm.')).toBeVisible();
  const postIt = page.getByRole('article', { name: 'Note on The Storm' });
  await expect(postIt).toContainText('Split this chapter?');
  await postIt.click();
  await postIt.getByRole('button', { name: /^Go to: / }).click();
  await expect(binder(page).getByRole('button', { name: named('The Storm', 1) })).toBeFocused();
});

test('a scene row with a count still drags by its badge; at 390 px the row keeps its title and nothing scrolls sideways', async ({ page }) => {
  await book(page);
  await binder(page).getByRole('button', { name: 'Actions for Night ferry' }).click();
  await binder(page).getByRole('button', { name: 'Add a note…' }).click();
  await addInDialog(page, 'On scene 1.1 Night ferry', 'Darker?');
  const titles = () => binder(page).locator('[data-row] .row-title').allTextContents();
  expect(await titles()).toEqual(['The Storm', 'Night ferry', 'Landfall', 'The Calm', 'Morning']);
  // Drag Night ferry by its count onto The Calm: it goes to the end of that chapter.
  const from = (await binder(page).locator('[data-row] .postit-count').boundingBox())!;
  const to = (await binder(page).getByRole('button', { name: 'The Calm', exact: true }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 10, { steps: 4 });
  await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(titles).toEqual(['The Storm', 'Landfall', 'The Calm', 'Morning', 'Night ferry']);
  // A click on the count opens the scene, as a click anywhere on the row does.
  await binder(page).locator('[data-row] .postit-count').click();
  await expect(binder(page).getByRole('link', { name: named('Night ferry', 1) })).toHaveAttribute('aria-current', 'page');

  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  const row = binder(page).getByRole('link', { name: named('Night ferry', 1) });
  await expect(row).toBeVisible();
  const title = (await row.locator('.row-title').boundingBox())!;
  const badge = (await row.locator('.postit-count').boundingBox())!;
  const box = (await row.boundingBox())!;
  expect(title.width).toBeGreaterThan(30);
  expect(badge.x + badge.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a note on a Sideworld entry, after a reload', async ({ page }) => {
  await book(page);
  await binder(page).getByRole('button', { name: 'Add to story bible' }).click();
  await binder(page).getByRole('button', { name: 'Character' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Mara');
  await page.waitForTimeout(800);
  await binder(page).getByRole('button', { name: 'Actions for Mara' }).click();
  await binder(page).getByRole('button', { name: 'Add a note…' }).click();
  await addInDialog(page, 'On the story bible entry “Mara”', 'How old is she?');
  await expect(binder(page).getByRole('link', { name: named('Mara', 1) })).toBeVisible();
  await page.reload();
  await expect(binder(page).getByRole('link', { name: named('Mara', 1) })).toBeVisible();
});
