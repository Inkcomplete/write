// The trash (step 8): the Trash screen from the left column, restore to the old place, delete for
// good behind its confirmation, empty the trash; across two devices over Google Drive (the fake
// one both share): a trash emptied on one device is listed on the other under "Removed from the
// trash on another device", with its text, and can come back as new. Nothing sleeps.
import { expect, test as base, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';
import { addScene, awayRequests, binder, itemLink, newBook, openScene, sideways, waitStored } from './helpers/writing';

const test = base.extend<{ google: FakeGoogle }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

function trashPage(page: Page) {
  return page.getByRole('region', { name: 'Trash', exact: true });
}
function trashLink(page: Page) {
  return binder(page).getByRole('link', { name: /^Trash( · \d+)?$/ });
}

/** Moves a scene to the trash from its actions in the left column. */
async function trashScene(page: Page, title: string) {
  await binder(page).getByRole('button', { name: `Actions for ${title}` }).click();
  await binder(page).getByRole('button', { name: 'Move to trash' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(itemLink(page, title)).toHaveCount(0);
}

/** Adds a Sideworld (story bible) entry with a title and a text, stored. */
async function addEntry(page: Page, title: string, text: string) {
  await page.getByRole('button', { name: 'Add to story bible' }).click();
  await page.getByRole('button', { name: 'Character', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
  await page.keyboard.type(title);
  await page.getByLabel('Entry text').click();
  await page.keyboard.type(text);
  await waitStored(page, text, 'bible/');
}

async function openTrash(page: Page) {
  await trashLink(page).click();
  await expect(trashPage(page).getByRole('heading', { name: 'Trash', level: 1 })).toBeVisible();
  await expect(trashPage(page)).toContainText('Things you moved to the trash stay here until you delete them for good.');
}

test('trash a scene and an entry; restore the scene to its place; delete the entry for good; empty the trash; the zip holds none of it', async ({ page }) => {
  const away = awayRequests(page);
  await newBook(page, 'The Salt Road');
  await addScene(page, 'Dawn', 'The crossing took longer.');
  await addScene(page, 'Cut', 'A scene that goes to the trash.');
  await addScene(page, 'Dusk', 'Nobody spoke at the ford.');
  await addEntry(page, 'Mara Venn', 'Keeps the lighthouse.');

  await trashScene(page, 'Cut');
  await itemLink(page, 'Mara Venn').click();
  await page.getByRole('button', { name: 'Move to trash' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(itemLink(page, 'Mara Venn')).toHaveCount(0);
  await expect(trashLink(page)).toHaveText('Trash · 2');

  await openTrash(page);
  await expect(trashLink(page)).toHaveAttribute('aria-current', 'page');
  await expect(trashPage(page)).toContainText(/2 items · \d+ (bytes|kB)/);
  const cut = trashPage(page).getByRole('row', { name: /^Cut/ });
  const mara = trashPage(page).getByRole('row', { name: /^Mara Venn/ });
  await expect(cut.getByRole('cell').first()).toHaveText('Scene');
  await expect(mara.getByRole('cell').first()).toHaveText('Story bible entry');
  await expect(cut).toContainText(/Today \d\d:\d\d/);
  await expect(trashPage(page)).toContainText('Notes you moved to the trash are on the Procrastinote page, under “In the trash”.');

  // View: the text, read-only.
  await trashPage(page).getByRole('button', { name: 'View Cut' }).click();
  await expect(page.getByRole('dialog')).toContainText('A scene that goes to the trash.');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // Restore: back to its place, between Dawn and Dusk.
  await trashPage(page).getByRole('button', { name: 'Restore Cut' }).click();
  await expect(trashPage(page).getByRole('status')).toHaveText('Restored “Cut” to its place in the book. Open it');
  await expect(trashLink(page)).toHaveText('Trash · 1');
  await expect(binder(page).locator('a[data-row]')).toHaveText(['Dawn', 'Cut', 'Dusk']);
  await trashPage(page).getByRole('link', { name: 'Open it' }).click();
  await expect(page.getByLabel('Scene title')).toHaveValue('Cut');
  await expect(page.getByLabel('Scene text')).toHaveText('A scene that goes to the trash.');

  // Delete for good: asks first, Cancel is the safe choice, then it is gone with its history.
  await openTrash(page);
  await trashPage(page).getByRole('button', { name: 'Delete Mara Venn for good' }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('Delete “Mara Venn” for good? This cannot be undone. Its earlier versions are deleted too.');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(mara).toBeVisible();
  await trashPage(page).getByRole('button', { name: 'Delete Mara Venn for good' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(trashPage(page).getByRole('status')).toHaveText('Deleted “Mara Venn” for good.');
  await expect(trashPage(page)).toContainText('The trash is empty.');
  await expect(trashLink(page)).toHaveText('Trash');

  // Empty the trash: two more, one confirmation naming how many.
  await openScene(page, 'Cut');
  await trashScene(page, 'Cut');
  await trashScene(page, 'Dusk');
  await openTrash(page);
  await trashPage(page).getByRole('button', { name: 'Empty the trash' }).click();
  const empty = page.getByRole('dialog');
  await expect(empty).toContainText('Delete all 2 items in the trash for good? This cannot be undone.');
  await empty.getByRole('button', { name: 'Delete for good' }).click();
  await expect(trashPage(page).getByRole('status')).toHaveText('Deleted 2 items for good.');
  await expect(trashPage(page)).toContainText('Nothing regretted. Yet.');
  await expect(trashPage(page)).toContainText('The trash is empty.');

  // The book's zip holds only what is left.
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const done = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath('book.zip');
  await (await done).saveAs(file);
  const zip = unzipSync(new Uint8Array(readFileSync(file)));
  const texts = Object.entries(zip).map(([name, bytes]) => [name, strFromU8(bytes)] as const);
  const all = texts.map(([, t]) => t).join('\n');
  expect(all).toContain('The crossing took longer.');
  for (const gone of ['A scene that goes to the trash.', 'Nobody spoke at the ford.', 'Keeps the lighthouse.']) expect(all).not.toContain(gone);
  expect(texts.filter(([name]) => name.includes('trash/'))).toEqual([]);
  expect(away, 'no request leaves the app').toEqual([]);
});

test('at 390 px the Trash screen has no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newBook(page, 'Narrow');
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Words that go to the trash on a phone.');
  await waitStored(page, 'Words that go to the trash on a phone.');
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  await trashScene(page, 'Untitled scene');
  // The left column folds away once the scene has gone; open it again.
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  await expect(trashLink(page)).toHaveText('Trash · 1');
  await trashLink(page).click();
  await expect(trashPage(page).getByRole('button', { name: 'Restore Untitled scene' })).toBeVisible();
  expect(await sideways(page)).toBe(false);
  await trashPage(page).getByRole('button', { name: 'View Untitled scene' }).click();
  await expect(page.getByRole('dialog')).toContainText('Words that go to the trash on a phone.');
  expect(await sideways(page)).toBe(false);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await trashPage(page).getByRole('button', { name: 'Empty the trash' }).click();
  await expect(page.getByRole('dialog')).toContainText('Delete the 1 item in the trash for good? This cannot be undone.');
  expect(await sideways(page)).toBe(false);
});

// ---- Two devices over Google Drive (the fake one shared by both) ----

const SAVED = 'Saved to Google Drive';
function status(page: Page) {
  return page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
}
/** The window regains focus: the app pulls. */
async function regainFocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}
/** Brings the 5 s push forward until Drive's folder for the book passes `check`. */
async function pushUntil(page: Page, google: FakeGoogle, title: string, check: (paths: string[]) => boolean) {
  await expect
    .poll(async () => {
      await page.clock.fastForward(5_000);
      return check([...google.book(title).keys()]);
    })
    .toBe(true);
  await expect(status(page)).toHaveText(SAVED);
}

async function twoDevices(google: FakeGoogle, title: string, scenes: Array<[string, string]>, widthB?: number) {
  const a = await google.device('A');
  const b = await google.device('B', widthB ? { width: widthB, height: 844 } : {});
  await newBook(a.page, title);
  for (const [name, text] of scenes) await addScene(a.page, name, text);
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await a.page.goBack();
  await expect(status(a.page)).toHaveText(SAVED);
  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: `Open ${title}` }).click();
  await expect(b.page.getByRole('heading', { name: title })).toBeVisible();
  await expect(status(b.page)).toHaveText(SAVED);
  return { a, b };
}

const trashed = (paths: string[]) => paths.filter((p) => p.startsWith('trash/'));

test('A empties the trash; B lists the scene as removed on another device, keeps its text, and can restore it as new (B at 390 px)', async ({ google }) => {
  const { a, b } = await twoDevices(
    google,
    'Two Shores',
    [
      ['Keep', 'Stays in the book.'],
      ['Cut', 'Goes for good on the other device.'],
    ],
    390,
  );
  await trashScene(a.page, 'Cut');
  await pushUntil(a.page, google, 'Two Shores', (paths) => trashed(paths).length === 1);
  await regainFocus(b.page);
  await b.page.getByRole('button', { name: 'Binder', exact: true }).click();
  await expect(trashLink(b.page)).toHaveText('Trash · 1');

  await openTrash(a.page);
  await expect(trashPage(a.page)).toContainText('Google Drive keeps deleted files in its own bin for a while.');
  await trashPage(a.page).getByRole('button', { name: 'Empty the trash' }).click();
  await expect(a.page.getByRole('dialog')).toContainText('Delete the 1 item in the trash for good? This cannot be undone.');
  await a.page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(trashPage(a.page).getByRole('status')).toHaveText('Deleted 1 item for good.');
  await pushUntil(a.page, google, 'Two Shores', (paths) => trashed(paths).length === 0);

  // B: its trash copy goes, its text stays in History, listed in the second table.
  await regainFocus(b.page);
  await expect(trashLink(b.page)).toHaveText('Trash');
  await trashLink(b.page).click();
  await expect(trashPage(b.page)).toContainText('The trash is empty.');
  await expect(trashPage(b.page).getByRole('heading', { name: 'Removed from the trash on another device' })).toBeVisible();
  await expect(trashPage(b.page)).toContainText('Another device restored these or deleted them for good. This device kept their text.');
  const row = trashPage(b.page).getByRole('row', { name: /^Cut/ });
  await expect(row.getByRole('cell').first()).toHaveText('Scene');
  expect(await sideways(b.page)).toBe(false);
  await trashPage(b.page).getByRole('button', { name: 'View Cut' }).click();
  await expect(b.page.getByRole('dialog')).toContainText('Goes for good on the other device.');
  await b.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await trashPage(b.page).getByRole('button', { name: 'Restore Cut as new' }).click();
  await expect(trashPage(b.page).getByRole('status')).toHaveText('Restored “Cut” to the end of the book. Open it');
  await expect(row).toHaveCount(0);
  await trashPage(b.page).getByRole('link', { name: 'Open it' }).click();
  await expect(b.page.getByLabel('Scene text')).toHaveText('Goes for good on the other device.');

  // It reaches A as a scene again.
  await pushUntil(b.page, google, 'Two Shores', (paths) => paths.filter((p) => p.startsWith('manuscript/')).length === 2);
  await regainFocus(a.page);
  await expect(itemLink(a.page, 'Cut')).toBeVisible();
});

test('A restores from the trash while B is away; when B comes back the scene is live, its trash empty, and nothing is listed as removed', async ({ google }) => {
  const { a, b } = await twoDevices(google, 'Low Water', [
    ['Keep', 'Stays in the book.'],
    ['Back', 'Comes back from the trash.'],
  ]);
  await trashScene(a.page, 'Back');
  await pushUntil(a.page, google, 'Low Water', (paths) => trashed(paths).length === 1);
  await regainFocus(b.page);
  await expect(itemLink(b.page, 'Back')).toHaveCount(0);
  await expect(trashLink(b.page)).toHaveText('Trash · 1');

  await openTrash(a.page);
  await trashPage(a.page).getByRole('button', { name: 'Restore Back' }).click();
  await expect(trashPage(a.page).getByRole('status')).toHaveText(/^Restored “Back” to its place in the book\. Open it$/);
  await pushUntil(a.page, google, 'Low Water', (paths) => trashed(paths).length === 0);

  await regainFocus(b.page);
  await expect(itemLink(b.page, 'Back')).toBeVisible();
  await expect(trashLink(b.page)).toHaveText('Trash');
  await trashLink(b.page).click();
  await expect(trashPage(b.page)).toContainText('The trash is empty.');
  await expect(trashPage(b.page).getByRole('heading', { name: 'Removed from the trash on another device' })).toHaveCount(0);
  await openScene(b.page, 'Back');
  await expect(b.page.getByLabel('Scene text')).toHaveText('Comes back from the trash.');
});
