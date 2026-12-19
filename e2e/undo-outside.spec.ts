// Undo and redo never reach the writer's text from a field outside it.
//
// Chromium keeps one undo list for the whole page. Ctrl+Z in a field with nothing of its own to undo
// (an empty scene title) used to make the browser hand the editor an undo, and three presses
// emptied the scene. These tests press the real keys in the built app; jsdom has no such list.
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

const TEXT = 'The crossing took longer.';

async function newBook(page: Page, title: string, screenplay = false) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  if (screenplay) await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** A book with one chapter and one scene, its text typed by the writer. */
async function bookWithTypedScene(page: Page, title = 'Undo') {
  await newBook(page, title);
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await text.click();
  await page.keyboard.type(TEXT);
  await expect(text).toHaveText(TEXT);
  return text;
}

/** Undo three times, redo both ways, then undo three times again. */
async function undoRedo(page: Page) {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+y');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
}

/** Puts the focus in `field`, presses undo and redo there; `text` must not change. */
async function undoIn(page: Page, field: Locator, text: Locator, expected = TEXT) {
  await field.focus();
  await expect(field).toBeFocused();
  await undoRedo(page);
  await expect(text).toHaveText(expected);
}

test('undo and redo in the scene card, the binder, the labels and a note box never change the scene text', async ({ page }) => {
  const text = await bookWithTypedScene(page);

  // The reviewer's steps: click into the empty Scene title, Ctrl+Z three times.
  await page.getByLabel('Scene title').click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(text).toHaveText(TEXT);

  for (const name of ['Scene title', 'Synopsis', 'POV', 'Place', 'Word target', 'New fact']) {
    await undoIn(page, page.getByLabel(name, { exact: true }), text);
  }
  await undoIn(page, page.getByRole('combobox', { name: 'Status' }), text);
  await undoIn(page, page.getByRole('button', { name: 'Add chapter' }), text);

  // Renaming the chapter in the binder.
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await binder.getByRole('button', { name: /^Actions for / }).first().click();
  await page.getByRole('button', { name: 'Rename' }).click();
  const rename = binder.getByRole('textbox');
  await undoIn(page, rename, text);
  await page.keyboard.press('Escape');

  // A label's name in Manage labels.
  await binder.getByRole('button', { name: /^Actions for Untitled scene/ }).click();
  await binder.getByRole('button', { name: 'Labels…' }).click();
  await page.getByRole('dialog', { name: /^Labels for / }).getByRole('button', { name: 'Manage labels…' }).click();
  const manager = page.getByRole('dialog', { name: 'Manage labels' });
  await undoIn(page, manager.getByRole('textbox').first(), text);
  await manager.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Escape');

  // The box for a new note beside the text.
  await text.locator('p').first().dblclick();
  await page.getByRole('button', { name: /^Add a note \(/ }).click();
  await undoIn(page, page.getByLabel('Note on the selected words'), text);
  await page.getByLabel('Note on the selected words').fill('Check the tide.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Note added.');
  await expect(text).toHaveText(TEXT);

  // And after a reload the text is the same.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Scene text')).toHaveText(TEXT);
});

test('undo in a field still undoes what was typed in that field', async ({ page }) => {
  const text = await bookWithTypedScene(page);
  const title = page.getByLabel('Scene title');
  await title.click();
  await page.keyboard.type('Dawn');
  await expect(title).toHaveValue('Dawn');
  await page.keyboard.press('Control+z');
  await expect(title).toHaveValue('');
  await page.keyboard.press('Control+Shift+z');
  await expect(title).toHaveValue('Dawn');
  await page.keyboard.press('Control+z');
  await expect(title).toHaveValue('');
  // The title has nothing more to undo; the text is not touched.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(title).toHaveValue('');
  await expect(text).toHaveText(TEXT);
});

test('in the text, undo and redo still work, back to the text as it was opened and no further', async ({ page }) => {
  let text = await bookWithTypedScene(page);
  // The writer's own typing undoes and redoes as before.
  await page.keyboard.press('Control+z');
  await expect(text).toHaveText('');
  await page.keyboard.press('Control+Shift+z');
  await expect(text).toHaveText(TEXT);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(text).toHaveText(TEXT);

  // Opened afresh: nothing to undo, and the fields around it cannot undo it either.
  await page.waitForTimeout(800);
  await page.reload();
  text = page.getByLabel('Scene text');
  await expect(text).toHaveText(TEXT);
  await text.click();
  await undoRedo(page);
  await expect(text).toHaveText(TEXT);
  await undoIn(page, page.getByLabel('Scene title'), text);

  // New typing undoes back to the text as it was opened, and stops there.
  await text.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Then the wind.');
  await expect(text).toHaveText(`${TEXT} Then the wind.`);
  await undoIn(page, page.getByLabel('Synopsis'), text, `${TEXT} Then the wind.`);
  await text.click();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z');
  await expect(text).toHaveText(TEXT);
  await page.keyboard.press('Control+Shift+z');
  await expect(text).toHaveText(`${TEXT} Then the wind.`);
});

test('switching to another scene and back leaves nothing to undo', async ({ page }) => {
  const text = await bookWithTypedScene(page);
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(text).toHaveText('');
  await page.keyboard.type('Second.'); // the focus may or may not be in the new scene's text
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await binder.getByRole('link', { name: 'Untitled scene' }).first().click();
  await expect(text).toHaveText(TEXT);
  await text.click();
  await undoRedo(page);
  await expect(text).toHaveText(TEXT);
  await undoIn(page, page.getByLabel('Scene title'), text);
});

test('an imported scene opens with nothing to undo', async ({ page }) => {
  await newBook(page, 'Imported');
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# One\n\n## Dawn\n\n${TEXT}`),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
  await page.getByRole('link', { name: 'Dawn' }).click();
  const text = page.getByLabel('Scene text');
  await expect(text).toHaveText(TEXT);
  await text.click();
  await undoRedo(page);
  await expect(text).toHaveText(TEXT);
  await undoIn(page, page.getByLabel('Scene title'), text);
});

test('undo in the storyline board, Procrastinote and Settings leaves the scene text as it was', async ({ page }) => {
  const text = await bookWithTypedScene(page);
  const sceneUrl = page.url();
  await page.waitForTimeout(800);

  await page.getByRole('link', { name: /storylines/i }).click();
  await page.getByRole('button', { name: 'Add column' }).click();
  await page.getByRole('textbox', { name: 'Column name' }).press('Enter');
  await page.getByRole('button', { name: 'Add storyline' }).click();
  const line = page.getByRole('textbox', { name: 'Storyline name' });
  await line.fill('Debt');
  await line.press('Enter');
  await page.getByRole('button', { name: /^Add a happening to “Debt” in / }).click();
  await page.keyboard.type('Owes Kell.');
  await undoRedo(page);
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await page.getByLabel('Search notes').click();
  await page.keyboard.type('tide');
  await undoRedo(page);

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Your name on notes').click();
  await page.keyboard.type('M. Venn');
  await undoRedo(page);

  await page.goto(sceneUrl);
  await expect(page.getByLabel('Scene text')).toHaveText(TEXT);
  await expect(text).toHaveText(TEXT);
});

test('Sideworld: undo in an entry’s fields never changes the entry text', async ({ page }) => {
  await newBook(page, 'Lighthouse');
  await page.getByRole('button', { name: 'Add to story bible' }).click();
  await page.getByRole('button', { name: 'Character', exact: true }).click();
  const entry = page.getByLabel('Entry text');
  await entry.click();
  await page.keyboard.type('Keeps the lighthouse.');
  await expect(entry).toHaveText('Keeps the lighthouse.');
  for (const name of ['Title', 'Also called']) {
    await undoIn(page, page.getByLabel(name, { exact: true }), entry, 'Keeps the lighthouse.');
  }
  // In the entry text itself, undo still works.
  await entry.click();
  await page.keyboard.press('Control+z');
  await expect(entry).toHaveText('');
});

test('screenplay: undo in a field outside the script never changes it; in the script it stops at the text as opened', async ({ page }) => {
  await newBook(page, 'Harbour Lights', true);
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await text.click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain on the boards.');
  const script = 'INT. DOCK - NIGHTRain on the boards.';
  await expect(text).toHaveText(script);
  for (const name of ['Synopsis', 'POV', 'Place']) await undoIn(page, page.getByLabel(name, { exact: true }), text, script);

  await page.waitForTimeout(800);
  await page.reload();
  await expect(text).toHaveText(script);
  await text.click();
  await undoRedo(page);
  await expect(text).toHaveText(script);
  await undoIn(page, page.getByLabel('Synopsis'), text, script);
});
