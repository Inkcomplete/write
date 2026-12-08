import { expect, test } from '@playwright/test';
import { APP_ORIGIN as ORIGIN } from './helpers/app';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';

// Step 4 end to end: the corkboard, the story bible and the plot grid together, and nothing in
// them talks to any address but the app's own.

let requests: string[] = [];

test.beforeEach(({ context }) => {
  requests = [];
  context.on('request', (r) => requests.push(r.url()));
});

test.afterEach(() => {
  const away = requests.filter((u) => !u.startsWith(`${ORIGIN}/`) && !u.startsWith('data:') && !u.startsWith('blob:'));
  expect(away, 'requests that left the origin').toEqual([]);
  expect(requests.length).toBeGreaterThan(0); // the recorder did see the run
});

const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });

/** The book details (project.json) as stored on this device, parsed; one per book. */
function storedManifests(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('inkcomplete');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rows = await new Promise<{ path: string; text: string }[]>((res, rej) => {
      const r = db.transaction('files').objectStore('files').getAll();
      r.onsuccess = () => res(r.result as { path: string; text: string }[]);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return rows.filter((row) => row.path === 'project.json').map((row) => JSON.parse(row.text) as Record<string, unknown>);
  });
}

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await expect(page.getByText('Every book starts unfinished.')).toBeVisible();
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Adds a chapter at the end of the book and renames it from its menu. */
async function addChapter(page: Page, title: string) {
  const before = await binder(page).locator('button.binder-folder').count();
  await binder(page).getByRole('button', { name: 'Add chapter' }).click();
  await expect(binder(page).locator('button.binder-folder')).toHaveCount(before + 1);
  await binder(page).locator('button.row-actions').nth(await lastFolderActions(page)).click();
  await binder(page).getByRole('button', { name: 'Rename' }).click();
  const field = binder(page).getByRole('textbox', { name: 'Chapter title' });
  await field.fill(title);
  await field.press('Enter');
  await expect(binder(page).getByRole('button', { name: new RegExp(`^${title}`) })).toBeVisible();
}

/** Index, among all row-action buttons, of the last chapter's. */
async function lastFolderActions(page: Page) {
  const kinds = await binder(page)
    .locator('.binder-row')
    .evaluateAll((rows) => rows.map((r) => (r.querySelector('button.binder-folder') ? 'folder' : 'scene')));
  return kinds.lastIndexOf('folder');
}

/** Adds a scene to the chosen chapter and gives it a title on the scene card. */
async function addScene(page: Page, chapter: string, title: string) {
  const row = binder(page).getByRole('button', { name: new RegExp(`^${chapter}`) });
  if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
  await binder(page).getByRole('button', { name: 'Add scene' }).click();
  await expect(binder(page).getByRole('link', { name: 'Untitled scene' })).toBeVisible();
  await page.getByLabel('Scene title').fill(title);
  await expect(binder(page).getByRole('link', { name: title })).toBeVisible();
}

const binderOrder = (page: Page) => binder(page).locator('.binder-tree .row-title').allTextContents();

test('(1) a card moved to another chapter on the corkboard, with the keyboard only, moves in the binder', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await addChapter(page, 'River');
  await addChapter(page, 'Town');
  await addScene(page, 'River', 'Dawn');
  await addScene(page, 'River', 'Mist');
  await addScene(page, 'Town', 'Market');
  await addScene(page, 'Town', 'Inn');
  await expect.poll(() => binderOrder(page)).toEqual(['River', 'Dawn', 'Mist', 'Town', 'Market', 'Inn']);

  await page.getByRole('link', { name: 'Make a Scene corkboard' }).click();
  await expect(page.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 })).toBeVisible();

  // Keyboard only from here: open Dawn's Move… menu, Tab to the other chapter, Enter.
  await page.getByRole('button', { name: 'Move… Dawn' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Move down' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Move to Chapter 2 · Town' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status', { name: 'Corkboard changes' })).toHaveText(
    'Moved “Dawn” to position 3 in Chapter 2 · Town.',
  );
  await expect(page.getByRole('button', { name: 'Move… Dawn' })).toBeFocused();

  await page.getByRole('link', { name: 'Write', exact: true }).click();
  await expect.poll(() => binderOrder(page)).toEqual(['River', 'Mist', 'Town', 'Market', 'Inn', 'Dawn']);
  const town = binder(page).locator('li', { has: page.getByRole('button', { name: /^Town/ }) });
  await expect(town.getByRole('link', { name: 'Dawn' })).toBeVisible();
});

test('(2) a story bible entry survives a reload mid-typing, and once trashed is in the zip’s trash folder', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await binder(page).getByRole('button', { name: 'Add to story bible' }).click();
  await binder(page).getByRole('button', { name: 'Character', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
  await page.keyboard.type('Mara Venn');
  await page.getByLabel('Also called').fill('The Ferrywoman');
  await page.getByLabel('Entry text').click();
  await page.keyboard.type('Keeps the lighthouse on Salt Point.');
  // No wait for the autosave: the reload lands while the last words are only in the journal.
  await page.reload();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Mara Venn');
  await expect(page.getByLabel('Also called')).toHaveValue('The Ferrywoman');
  await expect(page.getByLabel('Entry text')).toContainText('Keeps the lighthouse on Salt Point.');
  await expect(binder(page).getByRole('link', { name: 'Mara Venn' })).toBeVisible();

  await page.getByRole('button', { name: 'Move to trash' }).click();
  await page.getByRole('dialog', { name: 'Move “Mara Venn” to the trash?' }).getByRole('button', { name: 'Move to trash' }).click();
  await expect(binder(page).getByRole('link', { name: 'Mara Venn' })).toHaveCount(0);
  await expect(binder(page).getByText('No sidequests yet. The main quest thanks you.')).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath('book.zip');
  await (await download).saveAs(file);
  const files = unzipSync(new Uint8Array(await readFile(file)));
  const holding = Object.keys(files).filter((p) => strFromU8(files[p]!).includes('Keeps the lighthouse on Salt Point.'));
  expect(holding).toHaveLength(1);
  expect(holding[0]).toMatch(/^trash\/[^/]+\.md$/);
  const text = strFromU8(files[holding[0]!]!);
  expect(text).toContain('Mara Venn');
  expect(text).toContain('The Ferrywoman');
  expect(Object.keys(files).some((p) => p.startsWith('bible/'))).toBe(false);
});

const FIVE = ['# River', ...['Dawn', 'Mist', 'Ford', 'Mill', 'Weir'].map((s) => `## ${s}\n\nWords for ${s}.`)].join('\n\n');

test('(3) plot grid by keyboard: lines, notes, Three acts, a beat, a reload, and the Noticed sentence', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await page.getByLabel('Import a manuscript').setInputFiles({ name: 'draft.md', mimeType: 'text/markdown', buffer: Buffer.from(FIVE) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
  await page.getByRole('link', { name: 'Plotris plot grid' }).click();
  await expect(page.getByRole('heading', { name: 'Plotris plot grid', level: 2 })).toBeVisible();

  for (const name of ['Debt', 'Romance']) {
    await page.getByRole('button', { name: 'Add plot line' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Plot line name' })).toBeFocused();
    await page.keyboard.press('Control+A');
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
    await expect(page.locator('thead .plot-line-title', { hasText: name })).toBeVisible();
  }

  // Debt: a note in the first and last scene only, so it is quiet for the three between.
  // Romance: a note in the second scene.
  const note = async (text: string) => {
    await page.keyboard.press('Enter');
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await page.getByRole('button', { name: 'Debt, Dawn: empty' }).focus();
  await note('Owes Kell.');
  await expect(page.getByRole('button', { name: 'Debt, Dawn: Owes Kell.' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Romance, Mist: empty' })).toBeFocused();
  await note('Meets Ana.');
  await expect(page.getByRole('button', { name: 'Romance, Mist: Meets Ana.' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Debt, Mist: empty' })).toBeFocused();
  for (const scene of ['Ford', 'Mill', 'Weir']) {
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: `Debt, ${scene}: empty` })).toBeFocused();
  }
  await expect(page.getByRole('button', { name: 'Debt, Weir: empty' })).toBeFocused();
  await note('Pays it back.');

  await page.getByLabel('Beat template').focus();
  await page.getByLabel('Beat template').selectOption({ label: 'Three acts' });
  await expect(page.getByRole('columnheader', { name: 'Beat' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Beat for Dawn' }).selectOption({ label: 'Setup' });

  const noticed = page.getByRole('region', { name: 'Noticed' });
  await expect(noticed).toContainText('“Debt” is not in 3 scenes in a row, from 1.2 Mist to 1.4 Mill.');
  await expect(noticed).toContainText('“Romance” has no scene after 1.2 Mist. Does it return, or does it end there?');
  await expect(page.locator('td.plot-gap')).toHaveCount(6);

  // Saved on this device before the reload: the template and the beat.
  await expect
    .poll(async () => (await storedManifests(page)).map((m) => [m.beatTemplate, Object.values((m.beats ?? {}) as object)]))
    .toEqual([['three-acts', ['setup']]]);
  await page.reload();
  await expect.poll(() => page.locator('thead .plot-line-title').allTextContents()).toEqual(['Debt', 'Romance']);
  await expect(page.getByRole('button', { name: 'Debt, Dawn: Owes Kell.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Romance, Mist: Meets Ana.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Debt, Weir: Pays it back.' })).toBeVisible();
  await expect(page.getByLabel('Beat template')).toHaveValue('three-acts');
  await expect(page.getByRole('combobox', { name: 'Beat for Dawn' })).toHaveValue('setup');
  await expect(page.getByRole('region', { name: 'Noticed' })).toContainText('“Debt” is not in 3 scenes in a row');
});

test('(4) a second tab cannot open the same book’s corkboard or plot grid', async ({ context, page }) => {
  await newBook(page, 'One Tab');
  await binder(page).getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
  await page.getByRole('link', { name: 'Make a Scene corkboard' }).click();
  await expect(page.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 })).toBeVisible();
  const corkboard = page.url();
  expect(corkboard).toMatch(/#\/p\/[^/]+\/corkboard$/);

  const second = await context.newPage();
  await second.goto(corkboard);
  await expect(second.getByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();
  await expect(second.getByRole('heading', { name: 'Make a Scene corkboard' })).toHaveCount(0);
  await expect(second.locator('.cork-card')).toHaveCount(0);

  await second.goto(corkboard.replace(/corkboard$/, 'plot'));
  await second.reload();
  await expect(second.getByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();
  await expect(second.getByRole('heading', { name: 'Plotris plot grid' })).toHaveCount(0);

  // The first tab still has the book.
  await expect(page.locator('.cork-card')).toHaveCount(1);
});
