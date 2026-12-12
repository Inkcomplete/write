import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Notes beside the text (Task 6b) and Procrastinote (Task 7b): a wide window, so the margin fits.
test.use({ viewport: { width: 1600, height: 900 } });

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function sceneWith(page: Page, text: string) {
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const box = page.getByLabel('Scene text');
  await box.click();
  await page.keyboard.type(text);
  await page.waitForTimeout(800);
  return box;
}

/** Selects the first paragraph of the scene's text. */
async function selectFirstLine(page: Page) {
  await page.getByLabel('Scene text').locator('p').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
}

const QUOTE = 'The lamp was dark.';
const postIt = (page: Page) => page.getByRole('article', { name: `Note on “${QUOTE}”` });
const about = `note on “${QUOTE}”`;

test('a note on selected words: highlight, post-it, reply, colour, resolve, trash, and after a reload', async ({ page }) => {
  await newBook(page, 'The Lamp');
  const text = await sceneWith(page, `${QUOTE}\nShe climbed the stairs.`);
  const before = await text.innerText();

  await selectFirstLine(page);
  await page.getByRole('button', { name: /^Add a note \((Ctrl\+Alt|Cmd\+Option)\+M\)$/ }).click();
  await page.getByLabel('Note on the selected words').fill('Is it really dark? Check the moon.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Note added.');

  await expect(text.locator('.postit-mark')).toHaveText(QUOTE);
  const margin = page.locator('aside[aria-label="Notes on this scene"]');
  await expect(margin).toBeVisible();
  await expect(postIt(page)).toContainText('Is it really dark? Check the moon.');
  await expect(page.getByRole('button', { name: 'Notes, 1 open' })).toHaveAttribute('aria-expanded', 'true');

  // Reply.
  await postIt(page).click();
  await page.getByRole('button', { name: `Reply: ${about}` }).click();
  await page.getByLabel('Reply', { exact: true }).fill('New moon that week.');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(postIt(page)).toContainText('New moon that week.');

  // Colour.
  await page.getByRole('button', { name: `Colour: ${about}` }).click();
  await page.getByRole('radio', { name: 'Green' }).click();
  await expect(postIt(page)).toHaveClass(/postit-green/);
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Colour changed.');

  // The text is as it was: notes are never part of it.
  expect(await text.innerText()).toBe(before);

  await page.reload();
  await expect(text.locator('.postit-mark')).toHaveText(QUOTE);
  await expect(postIt(page)).toHaveClass(/postit-green/);
  await postIt(page).click();
  await expect(postIt(page)).toContainText('New moon that week.');

  // Resolve: it leaves the margin, behind Show resolved.
  await page.getByRole('button', { name: `Resolve: ${about}` }).click();
  await expect(postIt(page)).toHaveCount(0);
  await expect(text.locator('.postit-mark')).toHaveCount(0);
  await page.getByRole('button', { name: 'Notes, none open' }).click();
  await margin.getByRole('button', { name: 'Show resolved (1)' }).click();
  await postIt(page).click();
  await page.getByRole('button', { name: `Reopen: ${about}` }).click();
  await expect(text.locator('.postit-mark')).toHaveText(QUOTE);

  // Move to trash.
  await page.getByRole('button', { name: `Move to trash: ${about}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(postIt(page)).toHaveCount(0);
  // The notes were shown by hand, so Notes stays to hide them again.
  await expect(page.getByRole('button', { name: 'Notes, none open' })).toBeVisible();

  await page.reload();
  // No notes left on the scene: only Add a note, no Notes · 0 (ruling 1).
  await expect(page.getByRole('button', { name: /^Add a note \(/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Notes, / })).toHaveCount(0);
  expect(await page.getByLabel('Scene text').innerText()).toBe(before);
  await expect(page.getByLabel('Scene text').locator('.postit-mark')).toHaveCount(0);
  await expect(postIt(page)).toHaveCount(0);

});

test('hiding the notes is remembered after a reload; a ?note= link shows the note', async ({ page }) => {
  await newBook(page, 'The Stair');
  await sceneWith(page, `${QUOTE}\nShe climbed the stairs.`);
  await selectFirstLine(page);
  await page.keyboard.press('Control+Alt+KeyM');
  await page.getByLabel('Note on the selected words').fill('Count the steps.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(postIt(page)).toBeVisible();
  const noteId = await postIt(page).getAttribute('data-note-id');
  const sceneUrl = page.url();

  const notesButton = page.getByRole('button', { name: 'Notes, 1 open' });
  await notesButton.click();
  await expect(notesButton).toHaveAttribute('aria-expanded', 'false');
  await expect(postIt(page)).toBeHidden();
  await page.reload();
  await expect(page.getByLabel('Scene text').locator('.postit-mark')).toHaveText(QUOTE);
  await expect(page.getByRole('button', { name: 'Notes, 1 open' })).toHaveAttribute('aria-expanded', 'false');
  await expect(postIt(page)).toBeHidden();

  // A link to the note opens it beside the text, its words selected.
  await page.goto(`${sceneUrl.split('?')[0]}?note=${noteId}`);
  await page.reload();
  await expect(postIt(page)).toBeFocused();
  const selected = await page.getByLabel('Scene text').evaluate((el) => {
    const { state } = (el as HTMLElement & { editor: { state: { selection: { from: number; to: number }; doc: { textBetween(a: number, b: number): string } } } }).editor;
    return state.doc.textBetween(state.selection.from, state.selection.to);
  });
  expect(selected).toBe(QUOTE);
});

test('the page sizes down to a phone: the notes open as a panel', async ({ page }) => {
  await newBook(page, 'Small Lamp');
  await sceneWith(page, QUOTE);
  await page.setViewportSize({ width: 390, height: 800 });
  await selectFirstLine(page);
  await page.getByRole('button', { name: /^Add a note/ }).click();
  await page.getByLabel('Note on the selected words').fill('Small screen note.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(postIt(page)).toBeHidden();
  await page.getByRole('button', { name: 'Notes, 1 open' }).click();
  await expect(postIt(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Close notes' }).click();
  await expect(postIt(page)).toBeHidden();
});

test('Procrastinote: a note brought back from the trash, a loose note added, both there after a reload', async ({ page }) => {
  await newBook(page, 'The Gallery');
  await sceneWith(page, `${QUOTE}\nShe climbed the stairs.`);
  await selectFirstLine(page);
  await page.getByRole('button', { name: /^Add a note/ }).click();
  await page.getByLabel('Note on the selected words').fill('Check the moon.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await postIt(page).click();
  await page.getByRole('button', { name: `Move to trash: ${about}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(postIt(page)).toHaveCount(0);

  await page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Procrastinote notes' })).toBeVisible();
  await expect(page.getByText('0 open · 0 resolved · 0 sketchpads')).toBeVisible();
  await page.getByLabel('Show').selectOption('In the trash');
  await expect(page).toHaveURL(/notes\?show=trash$/);
  await page.getByRole('article', { name: /^Note on “The lamp was dark\.”/ }).click();
  await page.getByRole('button', { name: /^Restore: / }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Note restored.');
  await page.getByLabel('Show').selectOption('Open');

  await page.getByRole('button', { name: 'Add a loose note' }).click();
  await page.getByRole('textbox', { name: 'Loose note', exact: true }).fill('Ring the harbour master about the lamp.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Loose note' })).toContainText('Ring the harbour master');
  await expect(page.getByText('2 open · 0 resolved · 0 sketchpads')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Loose notes' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Loose note' })).toContainText('Ring the harbour master');
  const listed = page.getByRole('article', { name: /^Note on “The lamp was dark\.”/ });
  await expect(listed).toContainText('Check the moon.');
  await listed.click();
  await page.getByRole('button', { name: /^Go to: / }).click();
  await expect(page.getByLabel('Scene text').locator('.postit-mark')).toHaveText(QUOTE);
  await expect(postIt(page)).toBeFocused();
});

test('Procrastinote at 390 px: one column, no sideways scroll', async ({ page }) => {
  await newBook(page, 'Narrow');
  await page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await page.getByRole('button', { name: 'Add a loose note' }).click();
  await page.getByRole('textbox', { name: 'Loose note', exact: true }).fill('x'.repeat(3000));
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByRole('article', { name: 'Loose note' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('three notes on neighbouring lines: a reply box on the upper one pushes the others down (final review I1)', async ({ page }) => {
  await newBook(page, 'Three Lines');
  const lines = ['The first line of the scene.', 'The second line of the scene.', 'The third line of the scene.'];
  await sceneWith(page, lines.join('\n'));
  for (const [i, line] of lines.entries()) {
    await page.getByLabel('Scene text').locator('p').nth(i).click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await page.getByRole('button', { name: /^Add a note \((Ctrl\+Alt|Cmd\+Option)\+M\)$/ }).click();
    await page.getByLabel('Note on the selected words').fill(`Note ${i + 1} about this line.`);
    await page.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(page.getByRole('article', { name: `Note on “${line}”` })).toBeVisible();
  }
  const first = page.getByRole('article', { name: `Note on “${lines[0]}”` });
  await first.click();
  await page.getByRole('button', { name: `Reply: note on “${lines[0]}”` }).click();
  await page.getByLabel('Reply', { exact: true }).fill('A reply that needs the buttons.');

  const postIts = page.locator('aside[aria-label="Notes on this scene"] article.postit');
  await expect(postIts).toHaveCount(3);
  const overlaps = async () => {
    const boxes = await postIts.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ top: r.top, bottom: r.bottom })));
    return boxes.some((a, i) => boxes.some((b, j) => i < j && a.top < b.bottom && b.top < a.bottom));
  };
  await expect.poll(overlaps).toBe(false);
  await page.screenshot({ path: 'test-results/final-i1-reply-open.png' });
  // Both buttons are reachable by a pointer: nothing covers them.
  await first.getByRole('button', { name: 'Cancel' }).click({ trial: true, timeout: 2000 });
  await first.getByRole('button', { name: 'Reply', exact: true }).click({ timeout: 2000 });
  await expect(first).toContainText('A reply that needs the buttons.');
  await expect.poll(overlaps).toBe(false);
  // The same in the dark theme, with the reply box open again.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: `Reply: note on “${lines[0]}”` }).click();
  await expect.poll(overlaps).toBe(false);
  await page.screenshot({ path: 'test-results/final-i1-reply-open-dark.png' });
});
