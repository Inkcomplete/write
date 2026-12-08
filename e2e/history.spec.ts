// Earlier versions (step 8): the History tab of a scene, History in Settings, the space notice,
// and a version kept before another device's change arrives. Nothing sleeps: every step waits
// for a text on screen or in the browser's database.
import { expect, test as base, type Page } from '@playwright/test';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';
import { addScene, awayRequests, binder, newBook, openScene, sideways, storedFiles, typeAtEnd, waitStored } from './helpers/writing';

const test = base.extend<{ google: FakeGoogle }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

function inspector(page: Page) {
  return page.getByRole('complementary', { name: 'Inspector' });
}
function historyPanel(page: Page) {
  return page.getByRole('tabpanel', { name: 'History' });
}
function versionRows(page: Page) {
  return historyPanel(page).getByRole('listitem');
}

/** A book with one scene whose first text is stored and then changed, so one version is kept. */
async function sceneWithAVersion(page: Page) {
  await newBook(page, 'The Salt Road');
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await addScene(page, 'High tide', 'The tide rose over the causeway.');
  // The first change after the stored text keeps it (the writing rule: none kept in the last ten minutes).
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('The tide fell away from the causeway.');
  await waitStored(page, 'The tide fell away from the causeway.');
  await inspector(page).getByRole('tab', { name: 'History' }).click();
  await expect(historyPanel(page).getByText('Earlier versions of this scene, kept on this device only.')).toBeVisible();
  await expect(versionRows(page)).toHaveCount(1);
}

test('a change keeps a version; View shows it and what changed; Keep this version; Restore brings the text back; all of it after a reload', async ({ page }) => {
  const away = awayRequests(page);
  await sceneWithAVersion(page);
  const row = versionRows(page).first();
  await expect(row).toContainText(/^Today \d\d:\d\d/);
  await expect(row).toContainText('While you were writing · 6 words');
  await expect(historyPanel(page).getByText(/^1 version · .+ on this device$/)).toBeVisible();

  // View: the old text, read-only, and what changed since then.
  await row.getByRole('button', { name: 'View' }).click();
  const view = page.getByRole('dialog');
  await expect(view.locator('.version-body')).toContainText('The tide rose over the causeway.');
  await view.getByRole('switch', { name: 'Show what changed since then' }).check();
  await expect(view.locator('.version-body del')).toContainText(['rose over']);
  await expect(view.locator('.version-body ins')).toContainText(['fell away from']);
  await view.getByRole('button', { name: 'Close' }).click();
  await expect(view).toBeHidden();

  // Keep this version: a pin with the text Kept.
  await row.getByRole('button', { name: 'Keep this version' }).click();
  await expect(row.getByText('Kept')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Stop keeping' })).toBeVisible();

  // Restore: asks first, then the text is the version's and the text it replaced is a version.
  await row.getByRole('button', { name: 'View' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore this version' }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText(/^Replace the current text with the version from today .+\? The current text is kept as a version first\./);
  await ask.getByRole('button', { name: 'Restore this version' }).click();
  await expect(historyPanel(page).getByText(/^Restored the version from today .+\.$/)).toBeVisible();
  await expect(page.getByLabel('Scene text')).toHaveText('The tide rose over the causeway.');
  await expect(versionRows(page)).toHaveCount(2);
  await expect(versionRows(page).first()).toContainText('Before you restored an older version · 7 words');
  await waitStored(page, 'The tide rose over the causeway.');

  // After a reload the versions are still here, the kept one still kept.
  await page.reload();
  await expect(page.getByLabel('Scene text')).toHaveText('The tide rose over the causeway.');
  const tab = inspector(page).getByRole('tab', { name: 'History' });
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(versionRows(page)).toHaveCount(2);
  await expect(versionRows(page).nth(1)).toContainText('Kept');
  await expect(versionRows(page).nth(1)).toContainText('While you were writing · 6 words');
  expect(away, 'no request leaves the app').toEqual([]);
});

test('History in Settings: each book’s versions and size, and Clear history after asking', async ({ page }) => {
  await sceneWithAVersion(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  const section = page.getByRole('region', { name: 'History on this device' });
  await expect(section).toContainText(
    'Inkcomplete keeps earlier versions of your scenes on this device so you can go back. They are not synced and are not sent anywhere.',
  );
  await expect(section.getByRole('listitem')).toHaveText([/^The Salt Road · 1 version · \d+ kB/]);
  await expect(section.getByRole('link', { name: /^Trash: / })).toBeVisible();

  await section.getByRole('button', { name: 'Clear history of The Salt Road' }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText(
    'Delete the 1 earlier version in “The Salt Road”? Versions you chose to keep are deleted too. Your current text, the trash and unsettled conflicts are not touched.',
  );
  await ask.getByRole('button', { name: 'Clear history' }).click();
  await expect(section.getByRole('listitem')).toHaveText(['The Salt Road · 0 versions · 0 kB']);
  await expect(section.getByRole('button', { name: 'Clear history of The Salt Road' })).toHaveCount(0);

  // The current text is untouched.
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await openScene(page, 'High tide');
  await expect(page.getByLabel('Scene text')).toHaveText('The tide fell away from the causeway.');
  await inspector(page).getByRole('tab', { name: 'History' }).click();
  await expect(
    historyPanel(page).getByText('No earlier versions yet. Inkcomplete keeps one when you start changing a scene, and every ten minutes while you write.'),
  ).toBeVisible();
});

test('with no room for history, typing still saves and the space notice shows once, calmly', async ({ page }) => {
  // The browser refuses every write of a version: History thins, tries once more, then gives up quietly.
  await page.addInitScript(() => {
    for (const method of ['add', 'put'] as const) {
      const real = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (this: IDBObjectStore, ...args: Parameters<typeof real>) {
        if ((window as { __historyFull?: boolean }).__historyFull && this.transaction.db.name.endsWith('-history')) {
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        return real.apply(this, args);
      } as typeof real;
    }
  });
  await newBook(page, 'Full Shelf');
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await addScene(page, 'Crowded', 'Every shelf was full.');
  await page.evaluate(() => ((window as { __historyFull?: boolean }).__historyFull = true));

  await typeAtEnd(page, ' Still she wrote.');
  const notice = page.getByRole('status').filter({ hasText: 'This browser is short of space' });
  await expect(notice).toHaveText(/This browser is short of space, and earlier versions can no longer be kept\. Your current text is safe\./);
  await waitStored(page, 'Every shelf was full. Still she wrote.');

  // Dismissed, it stays away for the session, and typing goes on saving.
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toHaveCount(0);
  await typeAtEnd(page, ' And on.');
  await waitStored(page, 'Still she wrote. And on.');
  await expect(notice).toHaveCount(0);
  expect((await storedFiles(page)).some((f) => f.text.includes('And on.'))).toBe(true);
});

test('at 390 px the History tab and a version have no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newBook(page, 'Narrow');
  await page.getByRole('button', { name: 'Binder', exact: true }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('A narrow road ran along the cliff.');
  await waitStored(page, 'A narrow road ran along the cliff.');
  await page.keyboard.type(' Then it turned inland.');
  await waitStored(page, 'Then it turned inland.');
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(versionRows(page)).toHaveCount(1);
  expect(await sideways(page)).toBe(false);
  await versionRows(page).first().getByRole('button', { name: 'View' }).click();
  await page.getByRole('dialog').getByRole('switch', { name: 'Show what changed since then' }).check();
  await expect(page.getByRole('dialog').locator('.version-body ins')).toContainText(['Then it turned inland.']);
  expect(await sideways(page)).toBe(false);
});

// ---- Two devices over Google Drive (the fake one shared by both) ----

const SAVED = 'Saved to Google Drive';
function status(page: Page) {
  return page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
}

test('a text another device writes over is kept first: B’s History has it and can restore it', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B');
  await newBook(a.page, 'Two Shores');
  await addScene(a.page, 'Ferry', 'The ferry left at dawn.');
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await a.page.goBack();
  await expect(status(a.page)).toHaveText(SAVED);

  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open Two Shores' }).click();
  await expect(status(b.page)).toHaveText(SAVED);
  await openScene(b.page, 'Ferry');
  await expect(b.page.getByLabel('Scene text')).toHaveText('The ferry left at dawn.');
  await inspector(b.page).getByRole('tab', { name: 'History' }).click();
  await expect(historyPanel(b.page).getByText(/^No earlier versions yet\./)).toBeVisible();

  // A writes over the scene; B pulls it.
  await openScene(a.page, 'Ferry');
  await a.page.getByLabel('Scene text').click();
  await a.page.keyboard.press('Control+a');
  await a.page.keyboard.type('The ferry never left.');
  await expect(status(a.page)).toHaveText('Saving…');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText(SAVED);
  await expect.poll(() => [...google.book('Two Shores').values()].join('\n')).toContain('The ferry never left.');
  await b.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(b.page.getByLabel('Scene text')).toHaveText('The ferry never left.');

  await expect(versionRows(b.page)).toHaveCount(1);
  await expect(versionRows(b.page).first()).toContainText('Before changes arrived from another device · 5 words');
  await versionRows(b.page).first().getByRole('button', { name: 'View' }).click();
  await b.page.getByRole('dialog').getByRole('button', { name: 'Restore this version' }).click();
  await b.page.getByRole('dialog').getByRole('button', { name: 'Restore this version' }).click();
  await expect(b.page.getByLabel('Scene text')).toHaveText('The ferry left at dawn.');
  await expect(binder(b.page)).toBeVisible();
});
