// The writer's notes end to end, the parts notes.spec.ts and notes-everywhere.spec.ts leave out
// (step 5b, Task 12): a zip carries the notes; two devices add notes to one scene through the fake
// Google Drive and both see all of them; a note file changed in two places comes to the conflict
// screen, which keeps both versions; the Ask box is remembered for the book and a question carries
// the notes only while it is ticked (the fake Claude; the key is made up); and one short screenplay
// check. Nothing here sleeps: the sync push is brought forward with Playwright's clock and a pull is
// caused by a focus event, as in sync.spec.ts.
import { readFile } from 'node:fs/promises';
import { expect, test as base, type Page } from '@playwright/test';
import { openStorage } from './helpers/book';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';
import { FakeGoogle } from './helpers/fakeGoogle';

const test = base.extend<{ claude: FakeClaude; google: FakeGoogle }>({
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

// Wide, so the notes sit beside the text.
test.use({ viewport: { width: 1600, height: 900 } });

const SAVED = 'Saved to Google Drive';
const QUOTE = 'The lamp was dark.';
const status = (page: Page) => page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });
const margin = (page: Page) => page.locator('aside[aria-label="Notes on this scene"]');
const postIt = (page: Page, quote = QUOTE) => page.getByRole('article', { name: `Note on “${quote}”` });
const wholeScene = (page: Page) => page.getByRole('article', { name: 'Note on the whole scene' });
const addButton = (page: Page) => page.getByRole('button', { name: /^Add a note \((Ctrl\+Alt|Cmd\+Option)\+M\)$/ });
/** Where a post-it is clicked to open it: its corner, never one of its buttons. */
const CORNER = { x: 6, y: 6 };
const changes = (page: Page) => page.getByRole('status', { name: 'Note changes' });

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** A chapter with one scene, named, with this text typed in. */
async function sceneWith(page: Page, title: string, text: string) {
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill(title);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(text);
  await expect(binder(page).getByRole('link', { name: title })).toBeVisible();
}

/** Selects the first paragraph and adds a note on it. */
async function noteOnFirstLine(page: Page, text: string) {
  // selectText, not Home then Shift+End: after a trip to Storage and back the first Home is lost
  // in this browser (see the Task 12 report).
  await page.getByLabel('Scene text').locator('p').first().selectText();
  await page.keyboard.press('Control+Alt+M');
  await page.getByLabel('Note on the selected words').fill(text);
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(changes(page)).toHaveText('Note added.');
}

/** With nothing selected: a note on the whole scene. */
async function noteOnScene(page: Page, text: string) {
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await addButton(page).click();
  await page.getByLabel('Note on the whole scene').fill(text);
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(changes(page)).toHaveText('Note added.');
}

async function reply(page: Page, note: ReturnType<typeof postIt>, about: string, text: string) {
  await note.click({ position: CORNER });
  await page.getByRole('button', { name: `Reply: ${about}` }).click();
  await page.getByLabel('Reply', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(note).toContainText(text);
}

/** The book is saved in this browser (the 700 ms autosave), as the app reports it. */
async function savedHere(page: Page) {
  await expect(page.locator('.topbar-status')).toHaveText(/^(Saved|Saved on this device)$/);
}

test('a zip carries the notes: export, open the zip as a new book, the note, its reply and a loose note are back', async ({ page }) => {
  await newBook(page, 'The Lamp');
  await sceneWith(page, 'Gallery', `${QUOTE}\nShe climbed the stairs.`);
  await noteOnFirstLine(page, 'Check the moon.');
  await reply(page, postIt(page), `note on “${QUOTE}”`, 'New moon that week.');
  await page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await page.getByRole('button', { name: 'Add a loose note' }).click();
  await page.getByRole('textbox', { name: 'Loose note', exact: true }).fill('Who keeps the lamp?');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Loose note' })).toContainText('Who keeps the lamp?');
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Write' }).click();
  await savedHere(page);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath('book.zip');
  await (await download).saveAs(file);
  expect((await readFile(file)).length).toBeGreaterThan(0);

  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByLabel('Open a book from a zip file').setInputFiles(file);
  const books = page.locator('.books li').filter({ hasText: 'The Lamp' });
  await expect(books).toHaveCount(2);
  await books.nth(1).getByRole('link').click();
  await binder(page).getByRole('link', { name: 'Gallery' }).click();
  await expect(page.getByLabel('Scene text').locator('.postit-mark')).toHaveText(QUOTE);
  await postIt(page).click({ position: CORNER });
  await expect(postIt(page)).toContainText('Check the moon.');
  await expect(postIt(page)).toContainText('New moon that week.');
  await page.getByRole('link', { name: 'Procrastinote notes', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Loose note' })).toContainText('Who keeps the lamp?');
});

/** From the book: Storage → Use Google Drive, then back to the book. */
async function linkToDrive(page: Page) {
  await openStorage(page);
  await page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await page.goBack();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

async function openFromDrive(page: Page, title: string) {
  await page.goto('./#/storage');
  await page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

async function pushNow(page: Page) {
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText(SAVED);
}

async function regainFocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('two devices: each adds notes on the same scene and a reply to the other’s note; after syncing both see everything', async ({ google }) => {
  test.setTimeout(90_000);
  const a = await google.device('A', { width: 1600, height: 900 });
  const b = await google.device('B', { width: 1600, height: 900 });
  await newBook(a.page, 'Storm');
  await sceneWith(a.page, 'Harbour', `${QUOTE}\nThe boats came in.`);
  await linkToDrive(a.page);
  await openFromDrive(b.page, 'Storm');
  await binder(b.page).getByRole('link', { name: 'Harbour' }).click();
  await expect(b.page.getByLabel('Scene text')).toContainText('The boats came in.');

  await noteOnFirstLine(a.page, 'From A: check the moon.');
  await noteOnScene(b.page, 'From B: too slow.');
  await pushNow(a.page);
  await pushNow(b.page);
  await regainFocus(a.page);
  await regainFocus(b.page);
  await expect(b.page.getByRole('button', { name: 'Notes, 2 open' })).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'Notes, 2 open' })).toBeVisible();

  await reply(a.page, wholeScene(a.page), 'note on the whole scene', 'A answers B.');
  await reply(b.page, postIt(b.page), `note on “${QUOTE}”`, 'B answers A.');
  await pushNow(a.page);
  await pushNow(b.page);
  await regainFocus(a.page);
  await regainFocus(b.page);
  for (const device of [a, b]) {
    const page = device.page;
    await expect(page.getByLabel('Scene text').locator('.postit-mark')).toHaveText(QUOTE);
    await postIt(page).click({ position: CORNER });
    await expect(postIt(page)).toContainText('From A: check the moon.');
    await expect(postIt(page)).toContainText('B answers A.');
    await wholeScene(page).click({ position: CORNER });
    await expect(wholeScene(page)).toContainText('From B: too slow.');
    await expect(wholeScene(page)).toContainText('A answers B.');
    await expect(status(page)).toHaveText(SAVED);
  }
  // Four note files in Drive, one per action, and the scene's text untouched by any of them.
  const files = [...google.book('Storm')];
  expect(files.filter(([path]) => path.startsWith('notes/'))).toHaveLength(4);
  expect(files.filter(([path]) => path.startsWith('manuscript/')).map(([, text]) => text).join('\n')).toContain(`${QUOTE}\n\nThe boats came in.`);
});

test('a note file changed in two places: the conflict card keeps one and saves the other as a loose note', async ({ google }) => {
  test.setTimeout(90_000);
  const a = await google.device('A', { width: 1600, height: 900 });
  await newBook(a.page, 'Tide');
  await sceneWith(a.page, 'Harbour', `${QUOTE}\nThe boats came in.`);
  await noteOnScene(a.page, 'A first note.');
  await linkToDrive(a.page);
  // A writes a note while offline; meanwhile another app puts a file at the same path in Drive.
  await a.setOffline(true);
  await noteOnFirstLine(a.page, 'Written offline.');
  const id = await postIt(a.page).getAttribute('data-note-id');
  expect(id).toMatch(/^[a-z0-9]+$/);
  const folder = google.bookFolders().find((f) => f.name === 'Tide')!;
  const notes = [...google.drive.files.values()].find((f) => f.name === 'notes' && f.parents.includes(folder.id))!;
  const other = 'Typed in another app.';
  google.drive.addFile({ name: `${id}.md`, parents: [notes.id] }, other);
  await a.setOffline(false);
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText('Needs your attention');
  await status(a.page).click();
  const card = a.page.getByRole('article', { name: 'A note in Procrastinote: “Written offline.”' });
  await expect(card).toBeVisible();
  await expect(card.getByText('The version you do not keep is saved as a loose note, so nothing is lost.')).toBeVisible();
  await expect(card.getByRole('region', { name: 'Other device' })).toContainText(other);
  await expect(card.getByRole('region', { name: 'This device' })).toContainText('Written offline.');
  await expect(card.getByRole('button')).toHaveText(['Keep this device', 'Keep other device']);
  await card.getByRole('button', { name: 'Keep this device' }).click();
  await expect(a.page.getByText('Kept the version from this device. The other version is now a loose note in Procrastinote.')).toBeVisible();
  await expect(status(a.page)).toHaveText(SAVED);

  await a.page.getByRole('link', { name: 'Back to the book' }).click();
  await a.page.getByRole('link', { name: 'Procrastinote' }).click();
  await expect(a.page.getByRole('article', { name: 'Loose note' })).toContainText(other);
  await expect(a.page.getByRole('article', { name: `Note on “${QUOTE}” in 1 Harbour` })).toContainText('Written offline.');
  const files = google.book('Tide');
  expect(files.get(`notes/${id}.md`)).toContain('Written offline.');
  expect([...files.values()].filter((t) => t.includes(other))).toHaveLength(1);
});

test('the Ask box: off, the question carries no note; ticked, it does; remembered for the book after a reload, off in another book', async ({
  page,
  claude,
}) => {
  test.setTimeout(90_000);
  await claude.install(page.context());
  claude.streamText = 'An answer.';
  await newBook(page, 'Questions');
  await sceneWith(page, 'Ford', `${QUOTE}\nMara waited at the ford.`);
  await noteOnFirstLine(page, 'POSTIT check the moon');

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByLabel('Repeat passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  for (const behaviour of ['Fix spelling and typos', 'Continue my sentence', 'Notes on my scene']) {
    const group = page.getByRole('radiogroup', { name: behaviour });
    await group.getByLabel('Off').click();
    await expect(group.getByLabel('Off')).toBeChecked();
  }
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await binder(page).getByRole('link', { name: 'Ford' }).click();
  await page.getByRole('tab', { name: 'Assistant' }).click();
  const box = page.getByRole('checkbox', { name: 'Include the notes on this scene' });
  await expect(box).toBeEnabled();
  await expect(box).not.toBeChecked();

  const ask = async (q: string) => {
    const before = claude.of('stream').length;
    await page.getByLabel('Your question').fill(q);
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect.poll(() => claude.of('stream').length).toBe(before + 1);
    await expect(page.locator('.ask-answer').last()).toContainText('An answer.');
    return JSON.stringify(claude.of('stream')[before]!.body);
  };
  expect(await ask('Why the ford?')).not.toContain('POSTIT');
  await box.check();
  const ticked = await ask('And the lamp?');
  expect(ticked).toContain('POSTIT check the moon');
  expect(ticked).toContain('# Notes the writer left on this scene');

  await page.reload();
  await page.getByRole('tab', { name: 'Assistant' }).click();
  await expect(page.getByRole('checkbox', { name: 'Include the notes on this scene' })).toBeChecked();

  // Another book: off.
  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByLabel('Book title').fill('Elsewhere');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Elsewhere' })).toBeVisible();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Gulls.');
  await noteOnScene(page, 'Elsewhere note.');
  await page.getByRole('tab', { name: 'Assistant' }).click();
  await expect(page.getByRole('checkbox', { name: 'Include the notes on this scene' })).not.toBeChecked();
  // Every request went to the fake; the made-up key is the only one used.
  for (const call of claude.calls) expect(call.key).toBe(TEST_KEY);
});

test('a screenplay: a note on words in a dialogue line is there after a reload, and the saved Fountain is unchanged', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await text.click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain on the boards.');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('MARA');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Late again.');
  await savedHere(page);
  const fountain = async () => {
    await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Fountain (.fountain)' }).click();
    const chunks: Buffer[] = [];
    for await (const c of await (await download).createReadStream()) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  };
  const before = await fountain();

  await text.locator('p.line').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await addButton(page).click();
  await page.getByLabel('Note on the selected words').fill('Who is she late for?');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(changes(page)).toHaveText('Note added.');
  await expect(text.locator('.postit-mark')).toHaveText('Late again.');

  await page.reload();
  await expect(page.getByLabel('Scene text').locator('.postit-mark')).toHaveText('Late again.');
  await expect(postIt(page, 'Late again.')).toContainText('Who is she late for?');
  await expect(margin(page)).toBeVisible();
  // The script as Fountain is byte for byte what it was before the note.
  const after = await fountain();
  expect(after).toBe(before);
  expect(after).toContain('MARA\nLate again.');
});
