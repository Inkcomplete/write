// Rule the World's whole-board actions (Task 8): a Markdown file of three chapters imported through
// the preview (one left out, one Settled), its cards in a grid; one board merged into the other and
// the merge undone; a board to the trash, one row on the Trash screen, restored.
import { expect, test, type Page } from '@playwright/test';
import { newBook } from './helpers/writing';
import { openWorld, showBoard, showOutline } from './helpers/world';

const DOC = [
  '# The Salt Road bible',
  '## Magic',
  ...['Devourers', 'Salt wells', 'Songs', 'Embers', 'Tides'].flatMap((t) => [`### ${t}`, `About ${t.toLowerCase()}.`]),
  '## Places',
  ...['Harbour', 'Flats'].flatMap((t) => [`### ${t}`, `About ${t.toLowerCase()}.`]),
  '## People',
  ...['Mara', 'Oren', 'Ish'].flatMap((t) => [`### ${t}`, `About ${t}.`]),
].join('\n\n');

const boards = (page: Page) => page.getByRole('navigation', { name: 'Boards' });
const boardMenu = (page: Page, name: string) => boards(page).getByRole('button', { name: `Menu for the board “${name}”` });

test('import a document, merge two boards and undo, a board in the trash and back', async ({ page }) => {
  await newBook(page, 'Salt Road');
  await openWorld(page);
  await page.getByRole('button', { name: 'Import a document…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a document' });
  await dialog.getByLabel('Document').setInputFiles({ name: 'bible.md', mimeType: 'text/markdown', buffer: Buffer.from(DOC) });
  const table = dialog.getByRole('table', { name: 'What will be made' });
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('row', { name: /Magic/ })).toContainText('5 cards');
  await expect(table.getByRole('row', { name: /Places/ })).toContainText('2 cards');
  await expect(table.getByRole('row', { name: /People/ })).toContainText('3 cards');
  await expect(dialog.getByText('This adds 3 boards with 10 cards. It never changes or replaces a board you already have.')).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'Import “Places”' }).uncheck();
  await table.getByRole('row', { name: /People/ }).getByRole('combobox', { name: 'Cards start as' }).selectOption('Settled');
  await expect(dialog.getByText('This adds 2 boards with 8 cards. It never changes or replaces a board you already have.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText('Added 2 boards with 8 cards.')).toBeVisible();
  await expect(boards(page).getByRole('button', { name: 'Magic', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(boards(page).getByRole('button', { name: 'People', exact: true })).toBeVisible();
  await expect(boards(page).getByRole('button', { name: 'Places', exact: true })).toHaveCount(0);

  // Magic's cards in a grid, in document order: four across, the fifth under the first.
  await showBoard(page, 'Magic');
  const box = async (title: string) => (await page.getByRole('button', { name: new RegExp(`^${title}\\.`) }).boundingBox())!;
  const [one, two, four, five] = [await box('Devourers'), await box('Salt wells'), await box('Embers'), await box('Tides')];
  expect(Math.abs(two.y - one.y)).toBeLessThan(1);
  expect(two.x).toBeGreaterThan(one.x);
  expect(four.x).toBeGreaterThan(two.x);
  expect(Math.abs(five.x - one.x)).toBeLessThan(1);
  expect(five.y).toBeGreaterThan(one.y);

  // People's cards are Settled.
  await showOutline(page);
  await boards(page).getByRole('button', { name: 'People', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Outline' }).getByRole('button', { name: 'Mara, Settled' })).toBeVisible();

  // Merge People into Magic, then Undo.
  await boardMenu(page, 'People').click();
  await page.getByRole('button', { name: 'Merge into…' }).click();
  const merge = page.getByRole('dialog', { name: 'Merge “People” into…' });
  await merge.getByRole('radio', { name: 'Magic' }).check();
  await merge.getByRole('button', { name: 'Merge' }).click();
  await expect(page.getByText('Merged “People” into “Magic”.')).toBeVisible();
  await expect(boards(page).getByRole('button', { name: 'People', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Outline' }).getByRole('button', { name: /^Mara/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Undone.')).toBeVisible();
  await expect(boards(page).getByRole('button', { name: 'People', exact: true })).toBeVisible();

  // People to the trash: one row on the Trash screen; restored.
  await boardMenu(page, 'People').click();
  await page.getByRole('button', { name: 'Move to trash' }).click();
  await expect(boards(page).getByRole('button', { name: 'People', exact: true })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Write' }).click();
  await page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: /^Trash( · \d+)?$/ }).click();
  const trash = page.getByRole('region', { name: 'Trash', exact: true });
  await expect(trash.getByRole('row')).toHaveCount(2);
  await expect(trash.getByRole('rowheader', { name: 'Board: People, 3 cards' })).toBeVisible();
  await trash.getByRole('button', { name: 'Restore Board: People, 3 cards' }).click();
  await expect(trash.getByText('Restored the board “People” with its 3 cards.')).toBeVisible();
  await trash.getByRole('link', { name: 'Open it' }).click();
  await expect(boards(page).getByRole('button', { name: 'People', exact: true })).toHaveAttribute('aria-current', 'true');
});
