// Text formatting (Task 4): the six buttons above the text. A list made with a button is stored in
// the marker-line form and comes back after a reload; typing "- " makes no list; the row wraps on a
// narrow screen in both themes; the buttons are on scenes, sketchpads and story bible entries, not
// on screenplays; and Tab still takes a Continue suggestion with a list in the scene. Claude is
// faked at the network level (helpers/fakeClaude.ts); the key is made up. Task 7: one journey
// through import, Find and replace, History and the Markdown export of a page with a list.
import { expect, test as base, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { addScene, binder, itemLink, newBook, openScene, storedFiles, waitStored } from './helpers/writing';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';

const test = base.extend<{ claude: FakeClaude }>({
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
});

/** The shortcut word on this machine's keyboard, as the buttons name it. */
const mod = process.platform === 'darwin' ? 'Cmd' : 'Ctrl';
const NAMES = [
  `Bold (${mod}+B)`,
  `Italic (${mod}+I)`,
  `Underline (${mod}+U)`,
  `Strike through (${mod}+Shift+X)`,
  `Bullet list (${mod}+Shift+8)`,
  `Numbered list (${mod}+Shift+7)`,
];

const formatting = (page: Page) => page.getByRole('group', { name: 'Text formatting' });
const sceneText = (page: Page) => page.getByLabel('Scene text');

async function expectSixButtons(page: Page) {
  const group = formatting(page);
  await expect(group).toBeVisible();
  for (const name of NAMES) {
    await expect(group.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(group.getByRole('button', { name, exact: true })).toBeEnabled();
  }
}

test('a list made with the button is stored, survives a reload, and typing "- " makes none', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await addScene(page, 'Gods', 'Gods');
  await page.keyboard.press('Enter');
  await formatting(page).getByRole('button', { name: NAMES[4], exact: true }).click();
  await expect(formatting(page).getByRole('button', { name: NAMES[4], exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sceneText(page)).toBeFocused();
  await page.keyboard.type('Aldar');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('his hammer');
  await waitStored(page, '<!-- list -->\n\n- Aldar\n\n    - his hammer');
  await page.reload();
  await expect(sceneText(page).getByRole('listitem').filter({ hasText: /^his hammer$/ })).toBeVisible();
  // Out of the list: Enter on the empty sub-item, again on the empty item, and the next line is a paragraph.
  await sceneText(page).getByText('his hammer').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- said he');
  await expect(sceneText(page).locator('p', { hasText: '- said he' })).toBeVisible();
  await expect(sceneText(page).getByRole('listitem').filter({ hasText: 'said he' })).toHaveCount(0);
  await expect(formatting(page).getByRole('button', { name: NAMES[4], exact: true })).toHaveAttribute('aria-pressed', 'false');
  // The paragraph would read as the list's next item, so the end marker goes before it.
  await waitStored(page, '- Aldar\n\n    - his hammer\n\n<!-- end list -->\n\n- said he');
  await page.reload();
  await expect(sceneText(page).getByRole('listitem')).toHaveCount(2);
  await expect(sceneText(page).locator(':scope > p', { hasText: '- said he' })).toBeVisible();
});

test('three lines chosen with the keyboard become three items with one press, and stay so after a reload', async ({ page }) => {
  await newBook(page, 'Three Lines');
  await addScene(page, 'Roll', 'Aldar');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Brea');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Cai');
  await waitStored(page, 'Aldar\n\nBrea\n\nCai');
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+Shift+End');
  await formatting(page).getByRole('button', { name: NAMES[4], exact: true }).click();
  await expect(sceneText(page).getByRole('listitem')).toHaveText(['Aldar', 'Brea', 'Cai']);
  await waitStored(page, '<!-- list -->\n\n- Aldar\n\n- Brea\n\n- Cai');
  await page.reload();
  await expect(sceneText(page).getByRole('listitem')).toHaveText(['Aldar', 'Brea', 'Cai']);
  await expect(sceneText(page).locator('ul')).toHaveCount(1);
});

for (const [scheme, width] of [
  ['light', 320],
  ['dark', 320],
  ['light', 375],
  ['dark', 375],
] as const) {
  test(`the row does not overflow on a narrow screen (${scheme}, ${width} px)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await newBook(page, 'Narrow');
    await addScene(page, 'Small', 'A short scene.');
    await page.setViewportSize({ width, height: 640 });
    await expectSixButtons(page);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
      .toBe(true);
    // Every button lies inside the screen.
    for (const name of NAMES) {
      const box = await formatting(page).getByRole('button', { name, exact: true }).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    // The four pane toggles sit two by two, not three and one (Task 4 review, minor 3).
    const toggles = page.locator('.panel-toggles button');
    await expect(toggles).toHaveCount(4);
    const boxes = await toggles.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
    const rows = new Map<number, number>();
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      const top = Math.round(b.top);
      rows.set(top, (rows.get(top) ?? 0) + 1);
    }
    expect([...rows.values()]).toEqual([2, 2]);
  });
}

test('the buttons are on a sketchpad and a story bible entry, not on a screenplay', async ({ page }) => {
  await newBook(page, 'Places');
  await binder(page).getByRole('button', { name: 'Add sketchpad' }).click();
  await expect(page.getByRole('textbox', { name: 'Sketchpad text' })).toBeVisible();
  await expectSixButtons(page);
  await page.getByRole('textbox', { name: 'Sketchpad text' }).click();
  await page.keyboard.type('A tide table.');
  await page.keyboard.press('Shift+Home');
  await formatting(page).getByRole('button', { name: NAMES[3], exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Sketchpad text' }).locator('s')).toHaveText('A tide table.');

  await binder(page).getByRole('button', { name: 'Add to story bible' }).click();
  await binder(page).getByRole('button', { name: 'Character' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Mara');
  await expect(page.getByRole('textbox', { name: 'Entry text' })).toBeVisible();
  await expectSixButtons(page);
  // Move to trash stays the last button of the entry's row.
  const lastInRow = await formatting(page).evaluate((g) => {
    const row = g.closest('.entry-notes-bar')!;
    const buttons = [...row.querySelectorAll('button')];
    return buttons[buttons.length - 1]!.textContent;
  });
  expect(lastInRow).toBe('Move to trash');
  await page.getByRole('textbox', { name: 'Entry text' }).click();
  await page.keyboard.type('A sailor.');
  await page.keyboard.press('Shift+Home');
  await formatting(page).getByRole('button', { name: NAMES[2], exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Entry text' }).locator('u')).toHaveText('A sailor.');
  await waitStored(page, '<u>A sailor.</u>', '');

  await newBook(page, 'Harbour Lights', 'screenplay');
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByRole('button', { name: 'Focus' })).toBeVisible();
  await expect(formatting(page)).toHaveCount(0);
  await binder(page).getByRole('button', { name: 'Add sketchpad' }).click();
  await expect(page.getByRole('textbox', { name: 'Sketchpad text' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Focus' })).toBeVisible();
  await expect(formatting(page)).toHaveCount(0);
});

test('Tab accepts a Continue suggestion even with a list in the scene', async ({ page, claude }) => {
  await claude.install(page.context());
  await newBook(page, 'Continued');
  await addScene(page, 'Door', 'Before the door.');
  await page.keyboard.press('Enter');
  await formatting(page).getByRole('button', { name: NAMES[5], exact: true }).click();
  await page.keyboard.type('Knock');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  // A paragraph after the list, so the scene does not end in one (Continue is not offered there).
  await page.keyboard.type('The door');
  await waitStored(page, '1. Knock\n\nThe door');
  // A key, then Continue alone.
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByLabel('Repeat passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  for (const behaviour of ['Fix spelling and typos', 'Notes on my scene']) {
    const off = page.getByRole('radiogroup', { name: behaviour }).getByLabel('Off');
    await off.click();
    await expect(off).toBeChecked();
  }
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await openScene(page, 'Door');
  await sceneText(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' opened');
  const ghost = page.locator('.continue-ghost');
  await expect(ghost).toHaveText(' and nobody came.', { timeout: 10_000 });
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveCount(0);
  await expect(sceneText(page).locator(':scope > p').last()).toHaveText('The door opened and nobody came.');
  await expect(sceneText(page).getByRole('listitem')).toHaveText(['Knock']);
  await waitStored(page, '1. Knock\n\nThe door opened and nobody came.');
});

/** The body of the stored scene whose text holds `marker`, without its front matter. */
async function storedBody(page: Page, marker: string): Promise<string> {
  const file = (await storedFiles(page)).find((f) => f.path.startsWith('manuscript/') && f.text.includes(marker));
  return file ? file.text.slice(file.text.indexOf('\n---\n') + 5).trim() : '';
}

test('a world-building page: import, edit, find, history, export', async ({ page }) => {
  test.setTimeout(90_000);
  await newBook(page, 'The Salt Road');
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'world.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# The World\n\n## Gods\n\nThe gods of the road:\n\n- Aldar\n    - his hammer\n- Brea, once ~~old name~~\n\nNo more gods.\n'),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(/^Imported 1 chapter, 1 scene/);
  await itemLink(page, 'Gods').click();
  await expect(page.getByLabel('Scene title')).toHaveValue('Gods');
  const items = sceneText(page).getByRole('listitem');
  await expect(items).toHaveCount(3);
  await expect(items.filter({ hasText: /^his hammer$/ })).toBeVisible();
  await expect(sceneText(page).locator('li s')).toHaveText('old name');
  const imported = await storedBody(page, 'his hammer');
  expect(imported).toContain('<!-- list -->\n\n- Aldar\n\n    - his hammer\n\n- Brea, once ~~old name~~');

  // Find and replace, Replace all: only the word changes; every other stored byte stays.
  await binder(page).getByRole('link', { name: 'Find and replace' }).click();
  const find = page.getByRole('region', { name: 'Find and replace' });
  await expect(find.getByRole('textbox', { name: 'Find', exact: true })).toBeFocused();
  await find.getByRole('textbox', { name: 'Find', exact: true }).fill('hammer');
  await find.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(find).toContainText('1 match in 1 scene.');
  await find.getByRole('textbox', { name: 'Replace with', exact: true }).fill('anvil');
  await find.getByRole('button', { name: 'Replace all…' }).click();
  await page.getByRole('dialog', { name: 'Replace all?' }).getByRole('button', { name: 'Replace all', exact: true }).click();
  await expect(find.locator('.find-said')).toContainText('Replaced 1 match in 1 scene.');
  await waitStored(page, '    - his anvil');
  expect(await storedBody(page, 'his anvil')).toBe(imported.replace('his hammer', 'his anvil'));
  await openScene(page, 'Gods');
  await expect(items.filter({ hasText: /^his anvil$/ })).toBeVisible();
  await expect(items).toHaveCount(3);

  // History: the version kept before the replace shows the list with the old word.
  await page.getByRole('complementary', { name: 'Inspector' }).getByRole('tab', { name: 'History' }).click();
  const row = page.getByRole('tabpanel', { name: 'History' }).getByRole('listitem').first();
  await expect(row).toContainText('Before find and replace');
  await row.getByRole('button', { name: 'View' }).click();
  const view = page.getByRole('dialog');
  await expect(view.locator('.version-body').getByRole('listitem').filter({ hasText: /^his hammer$/ })).toBeVisible();
  await expect(view.locator('.version-body s')).toHaveText('old name');
  await view.getByRole('button', { name: 'Close' }).click();
  await expect(view).toBeHidden();

  // The Markdown export: a real nested list with the new word, and the strike kept as a mark.
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Markdown (.md)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export as Markdown' });
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const file = test.info().outputPath((await download).suggestedFilename());
  await (await download).saveAs(file);
  const md = await readFile(file, 'utf8');
  expect(md).toContain('- Aldar\n    - his anvil\n- Brea, once ~~old name~~\n');
  expect(md).not.toContain('hammer');
});
