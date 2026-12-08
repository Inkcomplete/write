// Sharing a chapter or the book, and deleting a note for good (step 11), end to end. Google and
// Microsoft are the in-repo fakes (helpers/fakeGoogle.ts, helpers/fakeMicrosoft.ts): every request
// that leaves the app for any other host is recorded as stray and fails the test when the fake
// closes. The parts that must ask nothing of anyone (a Word export, sharing by email, deleting a
// note in a book kept on this device) run in a plain page whose every request off the app's origin
// is recorded, and that list must stay empty.
//
// Timing: nothing here sleeps. A sync push is brought forward with Playwright's clock and then
// waited for in the fake's own files (a share record changed here is not "text waiting", so the
// save status cannot tell); a pull is caused by the window regaining focus. Everything else waits
// on what the screen says.
import { expect, test as base, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { APP_ORIGIN } from './helpers/app';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';
import { FakeMicrosoft } from './helpers/fakeMicrosoft';
import { DOC_MIME } from '../src/storage/testing/fakeDrive';

const test = base.extend<{ google: FakeGoogle; microsoft: FakeMicrosoft }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
  microsoft: async ({ browser }, use) => {
    const microsoft = new FakeMicrosoft(browser);
    await use(microsoft);
    await microsoft.close();
  },
});

// The plain page: no service worker (its requests would not be seen), and no share menu, as on
// most computers (D17): sharing by email downloads the file and offers a mail link.
test.use({ serviceWorkers: 'block' });

const BOOK = 'The Salt Road';
const CHAPTER = 'The Crossing';
const COPY = `${BOOK} - ${CHAPTER}`;
const MANUSCRIPT = '# The Crossing\n\n## Dawn\n\nThe river dropped overnight.\n\n## Ford\n\nNobody spoke.\n';
const NOTE = 'A post-it: check the tide.';
const SAVED = 'Saved to Google Drive';

const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });
const status = (page: Page) => page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
const entries = (page: Page) => page.locator('li.sharing-entry');

/** Every request a page makes to a host other than the app's own, http(s) only (a download's blob: is the page's own). */
function offOrigin(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const url = r.url();
    if (/^https?:/.test(url) && new URL(url).origin !== APP_ORIGIN) seen.push(`${r.method()} ${url}`);
  });
  return seen;
}

/** No share menu, as in Chrome and Edge on a computer. */
async function withoutShareMenu(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'canShare', { value: undefined, configurable: true });
    Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true });
  });
}

async function newBook(page: Page, title = BOOK) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** A chapter, The Crossing, with two scenes, from a manuscript (nothing leaves the device). */
async function importChapter(page: Page) {
  await page.getByLabel('Import a manuscript').setInputFiles({ name: 'draft.md', mimeType: 'text/markdown', buffer: Buffer.from(MANUSCRIPT) });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(/^Imported 1 chapter, 2 scenes/);
}

/** A post-it on the whole of the scene Dawn. */
async function noteOnDawn(page: Page) {
  await binder(page).getByRole('link', { name: 'Dawn' }).click();
  await page.getByLabel('Scene text').click();
  await page.getByRole('button', { name: /^Add a note \((Ctrl\+Alt|Cmd\+Option)\+M\)$/ }).click();
  await page.getByLabel('Note on the whole scene').fill(NOTE);
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Note added.');
}

/** The chapter's menu → Share this chapter…: the dialog, with what the plan and F24 say it starts with. */
async function shareChapter(page: Page) {
  await binder(page).getByRole('button', { name: `Actions for ${CHAPTER}` }).click();
  await binder(page).getByRole('button', { name: 'Share this chapter…' }).click();
  const dialog = page.getByRole('dialog', { name: `Share “${COPY}”` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'By email' })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Include open notes' })).not.toBeChecked();
  await expect(dialog.getByText('Anyone who has the link can open this copy without signing in, and can pass the link on.')).toHaveCount(0);
  return dialog;
}

async function openSharing(page: Page) {
  await page.getByRole('link', { name: 'Sharing', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Shared copies' })).toBeVisible();
}

/** The file a click downloads, as bytes. */
async function downloaded(page: Page, click: () => Promise<void>) {
  const download = page.waitForEvent('download');
  await click();
  const d = await download;
  const file = test.info().outputPath(`${Date.now()}-${d.suggestedFilename()}`);
  await d.saveAs(file);
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(file)) };
}

const parts = (bytes: Uint8Array) => unzipSync(bytes);
const documentXml = (bytes: Uint8Array) => strFromU8(parts(bytes)['word/document.xml']!);

async function noSidewaysScroll(page: Page, what: string) {
  const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll, `${what}: the page does not scroll sideways`).toBeLessThanOrEqual(client);
}

// ---- Google Drive, as in sync.spec.ts ----

async function linkToDrive(page: Page) {
  await openStorage(page);
  await page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await page.goBack();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

async function openFromDrive(page: Page, title = BOOK) {
  await page.goto('./#/storage');
  await page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

/** Brings the 5 s push forward; the caller waits on the fake's files. */
const pushSoon = (page: Page) => page.clock.fastForward(5_000);
const regainFocus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

/** The book's share records in the fake Drive, by path. */
const driveShares = (google: FakeGoogle, title = BOOK) => [...google.book(title)].filter(([path]) => path.startsWith('shares/'));
const googleDocs = (google: FakeGoogle) => [...google.drive.files.values()].filter((f) => f.mimeType === DOC_MIME);

// ---- Word copies that ask nothing of anyone ----

test('Word copies with and without open notes, by export and by email with no share menu; nothing leaves the app', async ({ page }) => {
  test.setTimeout(90_000);
  await withoutShareMenu(page);
  const requests = offOrigin(page);
  await newBook(page);
  await importChapter(page);
  await noteOnDawn(page);

  // Export (step 6, with step 11's box): the note is a Word comment only when ticked.
  const exportWord = async (notes: boolean) =>
    downloaded(page, async () => {
      await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Word document (.docx)' }).click();
      const dialog = page.getByRole('dialog', { name: 'Export as a Word document' });
      await expect(dialog.getByRole('checkbox', { name: 'Include open notes' })).not.toBeChecked();
      if (notes) await dialog.getByRole('checkbox', { name: 'Include open notes' }).check();
      await dialog.getByRole('button', { name: 'Export' }).click();
    });
  const plainExport = await exportWord(false);
  expect(Object.keys(parts(plainExport.bytes))).not.toContain('word/comments.xml');
  expect(documentXml(plainExport.bytes)).not.toContain(NOTE);
  const notedExport = await exportWord(true);
  expect(strFromU8(parts(notedExport.bytes)['word/comments.xml']!)).toContain(NOTE);

  // By email, no share menu: Share downloads the file and offers a mail link with the title only.
  for (const notes of [false, true]) {
    const dialog = await shareChapter(page);
    await expect(dialog.getByText('A copy sent by email cannot be taken back.')).toBeVisible();
    if (notes) await dialog.getByRole('checkbox', { name: 'Include open notes' }).check();
    const file = await downloaded(page, () => dialog.getByRole('button', { name: 'Share', exact: true }).click());
    expect(file.name).toBe(`${COPY}.docx`);
    const fallback = page.getByRole('dialog', { name: 'Send it by email' });
    await expect(fallback).toContainText(`The file “${COPY}.docx” has been downloaded.`);
    const mail = fallback.getByRole('link', { name: 'Write the email' });
    const href = (await mail.getAttribute('href'))!;
    expect(href.startsWith(`mailto:?subject=${encodeURIComponent(COPY)}&body=`)).toBe(true);
    expect(decodeURIComponent(href)).not.toContain('The river dropped overnight.');
    expect(documentXml(file.bytes)).toContain('The river dropped overnight.');
    if (notes) expect(strFromU8(parts(file.bytes)['word/comments.xml']!)).toContain(NOTE);
    else expect(Object.keys(parts(file.bytes))).not.toContain('word/comments.xml');
    await fallback.getByRole('button', { name: 'Done' }).click();
    await expect(fallback).toBeHidden();
    await expect(binder(page).getByRole('button', { name: `Actions for ${CHAPTER}` })).toBeFocused();
  }

  // Both are on the Sharing page, as copies handed over by email.
  await openSharing(page);
  await expect(entries(page)).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect(entries(page).nth(i)).toContainText(`Chapter: ${CHAPTER}`);
    await expect(entries(page).nth(i)).toContainText('Where: Email');
    await expect(entries(page).nth(i)).toContainText('A copy sent by email cannot be taken back.');
  }
  await expect(entries(page).filter({ hasText: 'Includes your open notes' })).toHaveCount(1);

  expect(requests, 'no request leaves the app').toEqual([]);
});

// ---- Google Docs ----

test('Google Docs: a chapter shared with Comment, the link copied, the copy updated, then stopped with the copy deleted; a second device lists the same', async ({ google }) => {
  test.setTimeout(150_000);
  const a = await google.device('A');
  await a.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP_ORIGIN });
  const b = await google.device('B');
  await newBook(a.page);
  await importChapter(a.page);
  await linkToDrive(a.page);

  // Share: the link choice shows the warning before Share can be pressed (F24); Comment says where comments stay.
  const dialog = await shareChapter(a.page);
  await dialog.getByRole('radio', { name: 'As a Google Docs link' }).check();
  await expect(dialog.getByText('Anyone who has the link can open this copy without signing in, and can pass the link on.')).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'View' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Comment' }).check();
  await expect(dialog.getByText('Comments stay in the Google Doc. Inkcomplete does not bring them back.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();

  const done = a.page.getByRole('dialog', { name: 'Shared as a Google Doc' });
  await expect(done).toBeVisible();
  await expect(done).toContainText('Anyone who has this link can view and comment on this copy.');
  await expect(done).toContainText('It is kept in your Google Drive, in Inkcomplete › Shared copies.');
  const link = await done.getByRole('textbox', { name: 'Link' }).inputValue();
  expect(link).toMatch(/^https:\/\/docs\.google\.com\//);
  await expect(done.getByRole('button', { name: 'Copy link' })).toBeFocused();
  await done.getByRole('button', { name: 'Copy link' }).click();
  await expect(done.getByRole('status')).toHaveText('Copied.');
  expect(await a.page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  // In the fake Drive: one Google Doc, in Shared copies, open to anyone with the link as a commenter, nothing wider.
  const docs = googleDocs(google);
  expect(docs).toHaveLength(1);
  const doc = docs[0]!;
  expect(doc.name).toBe(COPY);
  expect(google.drive.permissionsOf(doc.id).map((p) => [p.type, p.role])).toEqual([['anyone', 'commenter']]);
  expect(documentXml(google.drive.importedBytesOf(doc.id))).toContain('The river dropped overnight.');

  await done.getByRole('button', { name: 'Done' }).click();
  await expect(done).toBeHidden();

  // The record reaches the storage with the next push, link and all.
  await pushSoon(a.page);
  await expect.poll(() => driveShares(google).map(([, text]) => text.includes(link)), { timeout: 20_000 }).toEqual([true]);

  // Device B lists the same copy; opening the page asks Google nothing about it (F15).
  await openFromDrive(b.page);
  await openSharing(b.page);
  const onB = entries(b.page);
  await expect(onB).toHaveCount(1);
  await expect(onB).toContainText(`Chapter: ${CHAPTER}`);
  await expect(onB).toContainText('Where: Google Docs');
  await expect(onB).toContainText('Anyone with the link can: View and comment');
  await expect(onB).toContainText('Link active');
  await expect(onB.getByRole('textbox', { name: 'Link' })).toHaveValue(link);

  // A writes more, then updates the shared copy: the same Doc, the same link, the new words.
  await binder(a.page).getByRole('link', { name: 'Dawn' }).click();
  await a.page.getByLabel('Scene text').click();
  await a.page.keyboard.press('Control+End');
  await a.page.keyboard.type(' The ferry was late.');
  await openSharing(a.page);
  const onA = entries(a.page);
  await expect(onA).toHaveCount(1);
  await onA.getByRole('button', { name: 'Update the shared copy' }).click();
  await expect(onA.getByRole('status')).toHaveText(`Updated the shared copy of “${COPY}”. The link is the same.`);
  expect(googleDocs(google).map((d) => d.id)).toEqual([doc.id]);
  expect(documentXml(google.drive.importedBytesOf(doc.id))).toContain('The ferry was late.');
  await expect(onA.getByRole('textbox', { name: 'Link' })).toHaveValue(link);

  // Stop sharing, with the copy deleted: asked first, Cancel first, the box off.
  await onA.getByRole('button', { name: 'Stop sharing' }).click();
  const stop = a.page.getByRole('dialog', { name: `Stop sharing “${COPY}”?` });
  await expect(stop.getByRole('button', { name: 'Cancel' })).toBeFocused();
  const box = stop.getByRole('checkbox', { name: 'Also delete the shared copy from your Google Drive' });
  await expect(box).not.toBeChecked();
  await box.check();
  await stop.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(onA.getByRole('status')).toHaveText(`Stopped sharing “${COPY}”. The link no longer works. The copy was moved to your Google Drive trash.`);
  await expect(onA).toContainText('Link removed · copy deleted');
  await expect(onA.getByRole('textbox', { name: 'Link' })).toHaveCount(0);
  expect(google.drive.permissionsOf(doc.id).filter((p) => p.type === 'anyone')).toEqual([]);
  expect(google.drive.isTrashed(google.drive.files.get(doc.id)!)).toBe(true);
  await expect(onA.getByRole('button')).toHaveText(['Remove from this list']);

  // B, after the next push and a pull, lists it stopped and deleted too.
  await pushSoon(a.page);
  await expect.poll(() => driveShares(google).map(([, text]) => /copyDeletedAt: \S+Z/.test(text)), { timeout: 20_000 }).toEqual([true]);
  await regainFocus(b.page);
  await expect(onB).toContainText('Link removed · copy deleted');
  await expect(onB.getByRole('textbox', { name: 'Link' })).toHaveCount(0);

  // Only A's clicks touched the copy: B never asked Google about it.
  const sharingCalls = (u: string) => /\/permissions|\/about\?|uploadType=media|google-apps\.document/.test(decodeURIComponent(u));
  expect(b.requested.filter(sharingCalls)).toEqual([]);
  expect(google.duplicates()).toEqual([]);
});

// ---- OneDrive ----

/** The copies in the fake OneDrive: Shared copies/<record id>/<name>.docx. */
function oneDriveCopies(microsoft: FakeMicrosoft) {
  const graph = microsoft.graph;
  const copies = graph.children(graph.approotId()).filter((i) => i.name === 'Shared copies' && i.content === null);
  return copies.flatMap((folder) =>
    graph.children(folder.id).flatMap((record) => graph.children(record.id).map((item) => ({ record: record.name, name: item.name, id: item.id }))),
  );
}

test('OneDrive, when Microsoft will not make the link with the app’s access: the copy is handed over, never called shared, and can be deleted', async ({ microsoft }) => {
  test.setTimeout(120_000);
  expect(microsoft.graph.appFolderMayCreateLinks).toBe(false);
  const a = await microsoft.device('A');
  await newBook(a.page);
  await importChapter(a.page);
  expect(a.requested.filter((u) => new URL(u).origin !== APP_ORIGIN), 'nothing leaves before Share').toEqual([]);

  const dialog = await shareChapter(a.page);
  await dialog.getByRole('radio', { name: 'As a OneDrive link' }).check();
  await expect(dialog.getByText('Anyone with the link can view.')).toBeVisible();
  await expect(dialog.getByText('Anyone who has the link can open this copy without signing in, and can pass the link on.')).toBeVisible();
  expect(a.requested.filter((u) => new URL(u).origin !== APP_ORIGIN), 'choosing OneDrive asks Microsoft nothing yet').toEqual([]);
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();

  const handover = a.page.getByRole('dialog', { name: 'The copy is in your OneDrive' });
  await expect(handover).toBeVisible();
  await expect(handover).toContainText(
    'Microsoft does not let Inkcomplete make a sharing link with the access it has, and Inkcomplete will not ask for access to all your files. Open the copy in OneDrive and choose Share there.',
  );
  await expect(handover).toContainText('It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies.');
  await expect(handover).not.toContainText('Shared as');
  await expect(handover.getByRole('textbox', { name: 'Link' })).toHaveCount(0);
  await expect(handover.getByRole('link', { name: 'Open in OneDrive' })).toBeVisible();
  expect(a.windowsOpened).toBe(1);

  const copies = oneDriveCopies(microsoft);
  expect(copies.map((c) => c.name)).toEqual([`${COPY}.docx`]);
  expect(copies[0]!.record).toMatch(/^[a-z0-9]{12}$/);
  expect(microsoft.graph.linksOf(copies[0]!.id)).toEqual([]);
  await handover.getByRole('button', { name: 'Done' }).click();

  // The list: a copy in OneDrive to share there; no Stop, no Remove while it exists.
  await openSharing(a.page);
  const entry = entries(a.page);
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('Copy in OneDrive · share it there');
  await expect(entry).toContainText('If you made a link in OneDrive, remove it there.');
  await expect(entry).not.toContainText('Link active');
  await expect(entry.getByRole('button')).toHaveText(['Update the shared copy', 'Delete the copy']);
  await expect(entry.getByRole('link', { name: 'Open in OneDrive' })).toBeVisible();

  // Delete the copy: asked first, then to the recycle bin.
  await entry.getByRole('button', { name: 'Delete the copy' }).click();
  const ask = a.page.getByRole('dialog', { name: `Delete the shared copy of “${COPY}”?` });
  await expect(ask).toContainText('If you made a link in OneDrive, it stops working when the copy is deleted.');
  await ask.getByRole('button', { name: 'Delete the copy' }).click();
  await expect(entry.getByRole('status')).toHaveText('The copy was moved to your OneDrive recycle bin.');
  await expect(entry).toContainText('Copy deleted');
  expect(oneDriveCopies(microsoft)).toEqual([]);
  await expect(entry.getByRole('button')).toHaveText(['Remove from this list']);
});

test('OneDrive, when Microsoft makes the link at once: the link; deleting the book warns while it works; stopped, the warning goes', async ({ microsoft }) => {
  test.setTimeout(120_000);
  microsoft.graph.appFolderMayCreateLinks = true;
  const a = await microsoft.device('A');
  await newBook(a.page);
  await importChapter(a.page);

  const dialog = await shareChapter(a.page);
  await dialog.getByRole('radio', { name: 'As a OneDrive link' }).check();
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  const done = a.page.getByRole('dialog', { name: 'Shared as a OneDrive link' });
  await expect(done).toBeVisible();
  await expect(done).toContainText('Anyone who has this link can view this copy.');
  const link = await done.getByRole('textbox', { name: 'Link' }).inputValue();
  expect(link).toMatch(/^https:\/\/1drv\.ms\//);
  const [copy] = oneDriveCopies(microsoft);
  expect(microsoft.graph.linksOf(copy!.id)).toEqual([link]);
  await done.getByRole('button', { name: 'Done' }).click();

  // Deleting the book while the link works: the question says the link stays (F23). Cancel.
  const deleteQuestion = async () => {
    await a.page.goto('./');
    await a.page.getByRole('button', { name: `Delete ${BOOK}` }).click();
    return a.page.getByRole('dialog');
  };
  const F23 = 'This book has 1 shared link that still works. Deleting the book does not remove it. To remove it first, choose Cancel, open the book and choose Sharing.';
  let ask = await deleteQuestion();
  await expect(ask).toContainText(F23);
  await ask.getByRole('button', { name: 'Cancel' }).click();

  // Open the book, Sharing, Stop sharing: Microsoft lists no link any more.
  await a.page.getByRole('link', { name: new RegExp(`^${BOOK}`) }).click();
  await openSharing(a.page);
  const entry = entries(a.page);
  await expect(entry).toContainText('Link active');
  // Final review M1: the entry's status line is in the accessibility tree before it says anything, so what it then says is read out.
  await expect(entry.getByRole('status')).toHaveCount(1);
  await expect(entry.getByRole('status')).toBeEmpty();
  await expect(entry.getByRole('button')).toHaveText(['Copy link', 'Update the shared copy', 'Stop sharing']);
  await entry.getByRole('button', { name: 'Stop sharing' }).click();
  await a.page.getByRole('dialog', { name: `Stop sharing “${COPY}”?` }).getByRole('button', { name: 'Stop sharing' }).click();
  await expect(entry.getByRole('status')).toHaveText(`Stopped sharing “${COPY}”. The link no longer works.`);
  await expect(entry).toContainText('Link removed');
  expect(microsoft.graph.linksOf(copy!.id)).toEqual([]);
  expect(oneDriveCopies(microsoft).map((c) => c.name)).toEqual([`${COPY}.docx`]);

  // Now the question says nothing of links, and the book goes.
  ask = await deleteQuestion();
  await expect(ask).toContainText(`Delete “${BOOK}”? This removes it from this device and cannot be undone.`);
  await expect(ask).not.toContainText('shared link');
  await ask.getByRole('button', { name: 'Delete book' }).click();
  await expect(a.page.getByRole('button', { name: `Delete ${BOOK}` })).toHaveCount(0);
});

// ---- Notes deleted for good ----

/** Procrastinote: a loose note, then into the trash. */
async function looseNoteInTrash(page: Page, text: string) {
  await page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await page.getByRole('button', { name: 'Add a loose note' }).click();
  await page.getByRole('textbox', { name: 'Loose note', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Loose note' })).toContainText(text);
}

async function trashAndDeleteForGood(page: Page) {
  const note = page.getByRole('article', { name: 'Loose note' });
  await note.click();
  await note.getByRole('button', { name: /^Move to trash: / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(page.getByRole('article', { name: 'Loose note' })).toHaveCount(0);
  await page.getByLabel('Show').selectOption('In the trash');
  const trashed = page.getByRole('article', { name: 'Loose note' });
  await trashed.click();
  await trashed.getByRole('button', { name: /^Delete for good: / }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText(
    'Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.',
  );
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Deleted the note for good.');
  await expect(page.getByRole('article', { name: 'Loose note' })).toHaveCount(0);
}

test('a note deleted for good in a book kept on this device: gone, and nothing leaves the app', async ({ page }) => {
  const requests = offOrigin(page);
  await newBook(page, 'Harbour');
  await looseNoteInTrash(page, 'Ring the harbour master.');
  await trashAndDeleteForGood(page);
  await page.reload();
  await page.getByLabel('Show').selectOption('In the trash');
  await expect(page.getByRole('article')).toHaveCount(0);
  expect(requests, 'no request leaves the app').toEqual([]);
});

test('a note deleted for good on device A is gone from device B and from the storage', async ({ google }) => {
  test.setTimeout(120_000);
  const WORDS = 'Ring the harbour master about the lamp.';
  const a = await google.device('A');
  const b = await google.device('B');
  await newBook(a.page, 'Harbour');
  await linkToDrive(a.page);
  await looseNoteInTrash(a.page, WORDS);
  const notesInDrive = () => [...google.book('Harbour')].filter(([path]) => path.startsWith('notes/'));
  await pushSoon(a.page);
  await expect.poll(() => notesInDrive().some(([, text]) => text.includes(WORDS)), { timeout: 20_000 }).toBe(true);

  await openFromDrive(b.page, 'Harbour');
  await b.page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await expect(b.page.getByRole('article', { name: 'Loose note' })).toContainText(WORDS);

  await trashAndDeleteForGood(a.page);
  await pushSoon(a.page);
  // In the storage: no file holds the words; the one marker left names what went.
  await expect.poll(() => notesInDrive().some(([, text]) => text.includes(WORDS)), { timeout: 20_000 }).toBe(false);
  await expect.poll(() => notesInDrive().filter(([, text]) => /forGood: true/.test(text)).length, { timeout: 20_000 }).toBe(1);

  // On B, after a pull: in no list, the trash included.
  await regainFocus(b.page);
  await expect(b.page.getByRole('article', { name: 'Loose note' })).toHaveCount(0);
  await b.page.getByLabel('Show').selectOption('In the trash');
  await expect(b.page.getByRole('article')).toHaveCount(0);
  await expect(b.page.getByText(WORDS)).toHaveCount(0);
  // Deleting a note asks nothing of Google but the storage's own files: no sharing request on either device.
  const sharingCalls = (u: string) => /\/permissions|\/about\?|google-apps\.document/.test(decodeURIComponent(u));
  expect([...a.requested, ...b.requested].filter(sharingCalls)).toEqual([]);
});

// ---- 390 px and dark ----

test('the Share dialog, its done screen, the Sharing page and the stop question fit 390 px, light and dark', async ({ google }) => {
  test.setTimeout(120_000);
  const a = await google.device('A', { deviceScaleFactor: 2 });
  const page = a.page;
  await newBook(page, 'A Long Book Title For A Narrow Phone Screen');
  await importChapter(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const both = async (what: string) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await noSidewaysScroll(page, `${what}, ${scheme}`);
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  // At 390 px the left column is folded away: the Sharing page is reached by its address.
  const id = /#\/p\/([^/?]+)/.exec(page.url())![1]!;
  await page.goto(`./#/p/${id}/sharing`);
  await expect(page.getByRole('heading', { level: 1, name: 'Shared copies' })).toBeVisible();
  await both('the empty Sharing page');

  await page.getByRole('button', { name: 'Share…' }).click();
  const dialog = page.getByRole('dialog', { name: /^Share “/ });
  await dialog.getByRole('radio', { name: 'As a Google Docs link' }).check();
  await dialog.getByRole('radio', { name: 'Comment' }).check();
  await both('the Share dialog');
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  const done = page.getByRole('dialog', { name: 'Shared as a Google Doc' });
  await expect(done).toBeVisible();
  await both('the done screen');
  await done.getByRole('button', { name: 'Done' }).click();

  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page)).toContainText('Link active');
  await both('the Sharing page with a link');
  await entries(page).getByRole('button', { name: 'Stop sharing' }).click();
  await expect(page.getByRole('dialog', { name: /^Stop sharing “/ })).toBeVisible();
  await both('the stop question');

  // Dark is the dark theme, not the light one under another name.
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).not.toBe(light);
});

// ---- Colours ----

test('the CSS added for sharing and for deleting notes for good uses only the design’s colour variables', async () => {
  const css = (await readFile('src/app/app.css', 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  const ours = /\.share-|\.sharing-|\.share-dialog|\.procrastinote-delete-all|\.procrastinote-kept|\.procrastinote h2:focus-visible/;
  const colourProperty = /^(color|background|background-color|border|border-color|border-(top|right|bottom|left)(-color)?|outline|outline-color|box-shadow|text-decoration-color|accent-color|caret-color|fill|stroke)$/;
  const literal = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(white|black|red|green|blue|gray|grey|silver|orange|yellow|purple|pink|brown|navy|teal)\b/i;
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => ours.test(selector!));
  expect(rules.length, 'the rules looked at').toBeGreaterThan(25);
  const colours: string[] = [];
  const wrong: string[] = [];
  for (const [, selector, body] of rules) {
    for (const declaration of body!.split(';')) {
      const at = declaration.indexOf(':');
      if (at < 0) continue;
      const property = declaration.slice(0, at).trim();
      const value = declaration.slice(at + 1).trim();
      if (!colourProperty.test(property)) continue;
      colours.push(value);
      if (literal.test(value)) wrong.push(`${selector!.trim()} { ${property}: ${value} }`);
    }
  }
  expect(wrong, 'colours written out instead of var(--…)').toEqual([]);
  expect(colours.filter((v) => v.includes('var(--')).length, 'colours that come from the design’s variables').toBeGreaterThan(5);
});
