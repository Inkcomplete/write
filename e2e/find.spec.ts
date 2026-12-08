// Find and replace (step 8): from the left column or Ctrl+Shift+F; counts across the book; open at
// a match; replace one match, one scene, or all after a confirmation; undo a replace as a whole;
// earlier replaces; a replace that empties a scene comes back with undo; not offered in a
// screenplay. Nothing sleeps.
import { expect, test, type Page } from '@playwright/test';
import { addScene, awayRequests, binder, itemLink, newBook, openScene, storedFiles, waitStored } from './helpers/writing';

function findPage(page: Page) {
  return page.getByRole('region', { name: 'Find and replace' });
}
const findField = (page: Page) => findPage(page).getByRole('textbox', { name: 'Find', exact: true });
const replaceField = (page: Page) => findPage(page).getByRole('textbox', { name: 'Replace with', exact: true });
const findButton = (page: Page) => findPage(page).getByRole('button', { name: 'Find', exact: true });
const said = (page: Page) => findPage(page).locator('.find-said');

/** Opens the page from the left column. It puts focus in Find one frame after it opens: typing elsewhere waits for that. */
async function openFind(page: Page) {
  await binder(page).getByRole('link', { name: 'Find and replace' }).click();
  await expect(findField(page)).toBeFocused();
}

async function find(page: Page, text: string, summary: string) {
  await findField(page).fill(text);
  await findButton(page).click();
  await expect(findPage(page)).toContainText(summary);
}

/** The body of the stored scene whose text holds `marker`. */
async function storedBody(page: Page, marker: string): Promise<string> {
  const file = (await storedFiles(page)).find((f) => f.path.startsWith('manuscript/') && f.text.includes(marker));
  return file ? file.text.slice(file.text.indexOf('\n---\n') + 5).trim() : '';
}

test('find across the book, open at a match, replace one, all after asking, and in a scene; undo a replace; earlier replaces; History has the old text', async ({ page }) => {
  const away = awayRequests(page);
  await newBook(page, 'The Salt Road');
  await addScene(page, 'Dawn', 'Mara crossed the ford. Mara did not look back.');
  await addScene(page, 'Dusk', 'A marabou stork watched Mara rest.');
  await addScene(page, 'Noon', 'Nobody came.');

  // Ctrl+Shift+F from the open scene: the page opens with that scene to look in.
  await openScene(page, 'Dawn');
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+Shift+F');
  await expect(page).toHaveURL(/#\/p\/[a-z0-9]+\/find\?scene=[a-z0-9]+$/);
  await expect(findPage(page).getByRole('heading', { name: 'Find and replace', level: 1 })).toBeVisible();
  await expect(findField(page)).toBeFocused();
  await expect(findPage(page)).toContainText('Find the word you used forty times.');
  await expect(binder(page).getByRole('link', { name: 'Find and replace' })).toBeVisible();

  // Counts: without and with Whole words only, then Match case.
  await find(page, 'mara', '4 matches in 2 scenes.');
  await findPage(page).getByRole('checkbox', { name: 'Whole words only' }).check();
  await expect(findPage(page)).toContainText('Press Find again to replace with these settings.');
  await expect(findPage(page).getByRole('button', { name: 'Replace in Dawn' })).toBeDisabled();
  await findButton(page).click();
  await expect(findPage(page)).toContainText('3 matches in 2 scenes.');
  await findPage(page).getByRole('checkbox', { name: 'Whole words only' }).uncheck();
  await findPage(page).getByRole('checkbox', { name: 'Match case' }).check();
  await findButton(page).click();
  await expect(findPage(page)).toContainText('1 match in 1 scene.');
  await expect(findPage(page).locator('mark')).toHaveText(['mara']);
  await find(page, 'Mara', '3 matches in 2 scenes.');
  await findPage(page).getByRole('radio', { name: 'This scene' }).check();
  await findButton(page).click();
  await expect(findPage(page)).toContainText('2 matches in 1 scene.');
  await findPage(page).getByRole('radio', { name: 'The whole book' }).check();
  await findButton(page).click();
  await expect(findPage(page)).toContainText('3 matches in 2 scenes.');
  await expect(findPage(page).locator('mark')).toHaveText(['Mara', 'Mara', 'Mara']);

  // Open at a match: the scene opens with those words selected.
  await findPage(page).getByRole('link', { name: 'Open match 2 in Dawn' }).click();
  await expect(page.getByLabel('Scene title')).toHaveValue('Dawn');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('Mara');

  // Replace one match.
  await openFind(page);
  await replaceField(page).fill('Maren');
  await findPage(page).getByRole('checkbox', { name: 'Match case' }).check();
  await find(page, 'Mara', '3 matches in 2 scenes.');
  await findPage(page).getByRole('button', { name: 'Replace match 1 in Dusk' }).click();
  await expect(said(page)).toContainText('Replaced 1 match in 1 scene.');
  await expect(findPage(page)).toContainText('2 matches in 1 scene.');
  await waitStored(page, 'A marabou stork watched Maren rest.');

  // Replace all, after asking with the counts; then undo the whole replace.
  await findPage(page).getByRole('button', { name: 'Replace all…' }).click();
  const ask = page.getByRole('dialog', { name: 'Replace all?' });
  await expect(ask).toContainText(
    'Replace 2 matches of “Mara” with “Maren” in 1 scene? Each scene’s text is kept as a version first, and you can undo the whole replace afterwards.',
  );
  await ask.getByRole('button', { name: 'Replace all', exact: true }).click();
  await expect(said(page)).toContainText('Replaced 2 matches in 1 scene.');
  await expect(findPage(page)).toContainText('Nothing found.');
  await waitStored(page, 'Maren crossed the ford. Maren did not look back.');
  await said(page).getByRole('button', { name: 'Undo this replace', exact: true }).click();
  await expect(said(page)).toContainText('Put back 1 scene.');
  await expect(findPage(page)).toContainText('2 matches in 1 scene.');
  await waitStored(page, 'Mara crossed the ford. Mara did not look back.');

  // Replace in one scene.
  await findPage(page).getByRole('button', { name: 'Replace in Dawn' }).click();
  await expect(said(page)).toContainText('Replaced 2 matches in 1 scene.');
  await expect(findPage(page)).toContainText('Nothing found.');

  // Earlier replaces on this device, newest first; the one undone says so.
  const earlier = findPage(page).getByRole('region', { name: 'Earlier replaces on this device' });
  await expect(earlier.getByRole('listitem')).toHaveText([
    /“Mara” → “Maren” · 1 scene/,
    /“Mara” → “Maren” · 1 scene · put back/,
    /“Mara” → “Maren” · 1 scene/,
  ]);

  expect(await storedBody(page, 'crossed the ford')).toBe('Maren crossed the ford. Maren did not look back.');
  expect(await storedBody(page, 'stork')).toBe('A marabou stork watched Maren rest.');
  expect(await storedBody(page, 'Nobody came')).toBe('Nobody came.');

  // The scene's History holds the text before the replace.
  await openScene(page, 'Dawn');
  await page.getByRole('complementary', { name: 'Inspector' }).getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('tabpanel', { name: 'History' }).getByRole('listitem').first()).toContainText('Before find and replace · 9 words');
  expect(away, 'no request leaves the app').toEqual([]);
});

test('a replace with nothing that empties a scene is undone as a whole', async ({ page }) => {
  await newBook(page, 'Quiet');
  await addScene(page, 'Hush', 'Hush now.');
  await addScene(page, 'Other', 'Still here.');
  await openFind(page);
  await find(page, 'Hush now.', '1 match in 1 scene.');
  await findPage(page).getByRole('button', { name: 'Replace all…' }).click();
  const ask = page.getByRole('dialog', { name: 'Replace all?' });
  await expect(ask).toContainText('Replace 1 match of “Hush now.” with nothing in 1 scene?');
  await ask.getByRole('button', { name: 'Replace all', exact: true }).click();
  await expect(said(page)).toContainText('Replaced 1 match in 1 scene.');
  await expect.poll(async () => (await storedFiles(page)).some((f) => f.text.includes('Hush now.'))).toBe(false);

  await said(page).getByRole('button', { name: 'Undo this replace', exact: true }).click();
  await expect(said(page)).toContainText('Put back 1 scene.');
  await expect(findPage(page)).toContainText('1 match in 1 scene.');
  await waitStored(page, 'Hush now.');
  await openScene(page, 'Hush');
  await expect(page.getByLabel('Scene text')).toHaveText('Hush now.');
});

test('a screenplay offers no Find and replace: no link, no shortcut, and its address goes back to the book', async ({ page }) => {
  await newBook(page, 'The Script', 'screenplay');
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(binder(page).locator('a[data-row]')).toHaveCount(1);
  await expect(binder(page).getByRole('link', { name: 'Find and replace' })).toHaveCount(0);
  await expect(binder(page).getByRole('link', { name: /^Trash/ })).toBeVisible();
  const book = page.url();
  await page.keyboard.press('Control+Shift+F');
  await expect(findPage(page)).toHaveCount(0);
  expect(page.url()).toBe(book);

  const id = /#\/p\/([a-z0-9]+)/.exec(book)![1];
  await page.goto(`./#/p/${id}/find`);
  await expect(page).not.toHaveURL(/\/find/);
  await expect(findPage(page)).toHaveCount(0);
  await expect(itemLink(page, 'Find and replace')).toHaveCount(0);
});
