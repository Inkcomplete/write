// Wordict (step 10), end to end: goals and the left-column line; the day boundary, by the page's
// own clock; two devices over the fake Google Drive (preflight F7); the zip; counting switched off
// on this device; a phone's width; and nothing about goals, counts, promises or excuses in any
// request to Claude, nor any request off the app's origin (F34, N5). Focus mode and the promise
// clock are in focus-and-promise.spec.ts.
//
// Time: every test that needs a day fixes the browser's clock and time zone (Playwright's
// `page.clock` and `timezoneId`), so "today" is known. Nothing sleeps: a save is waited for by
// reading the browser's own database, a push is brought forward with `page.clock.fastForward`.
import { expect, test as base, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { APP_ORIGIN, APP_PORT } from './helpers/app';
import { openStorage } from './helpers/book';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';
import { FakeGoogle } from './helpers/fakeGoogle';
import { binder, itemLink, sideways, storedFiles, waitStored } from './helpers/writing';

const test = base.extend<{ google: FakeGoogle; claude: FakeClaude }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
});

// Winter in London is UTC, so a time written with Z is the local time too.
test.use({ timezoneId: 'Europe/London' });

const MORNING = new Date('2026-12-08T10:00:00Z');

/** `n` words, each `word`, separated by spaces. */
const wordsOf = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');

const todayLine = (page: Page) => binder(page).locator('.binder-today');
const wordictPage = (page: Page) => page.getByRole('region', { name: 'Wordict progress' });

async function newBook(page: Page, title: string, kind: 'novel' | 'screenplay' = 'novel') {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  if (kind === 'screenplay') await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Adds a scene with a title and puts the caret in its text. */
async function addScene(page: Page, title: string) {
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  await page.getByLabel('Scene title').fill(title);
  await page.getByLabel('Scene text').click();
}

async function openWordict(page: Page) {
  await binder(page).getByRole('link', { name: 'Wordict progress' }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/progress$/);
  await expect(wordictPage(page).getByRole('heading', { level: 1, name: 'Wordict progress' })).toBeVisible();
}

async function backToScene(page: Page, title: string) {
  await wordictPage(page).getByRole('link', { name: 'Back to the book' }).click();
  await itemLink(page, title).click();
  await expect(page.getByLabel('Scene title')).toHaveValue(title);
}

/** On the Wordict page: Set goals…, fill what is given, Save. */
async function setGoals(page: Page, goals: { target?: string; deadline?: string; daily?: string }) {
  await wordictPage(page)
    .getByRole('button', { name: /^(Set|Change) goals…$/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Goals for this book' });
  if (goals.target !== undefined) await dialog.getByLabel('Target for the book').fill(goals.target);
  if (goals.deadline !== undefined) await dialog.getByLabel('Deadline').fill(goals.deadline);
  if (goals.daily !== undefined) await dialog.getByLabel('Daily goal').fill(goals.daily);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** The rows of the page's table, newest first: `[day, words, reached]`. */
async function tableRows(page: Page): Promise<string[][]> {
  const table = wordictPage(page).locator('details.wordict-table');
  if (!(await table.evaluate((d) => (d as HTMLDetailsElement).open))) await table.locator('summary').click();
  return table
    .locator('tbody tr')
    .evaluateAll((rows) => rows.map((r) => [(r as HTMLElement).dataset.day ?? '', ...Array.from(r.querySelectorAll('td')).map((c) => c.textContent ?? '')]));
}

async function tableRow(page: Page, day: string): Promise<string[] | undefined> {
  return (await tableRows(page)).find((r) => r[0] === day);
}

/** This device's word records in this browser's database, path → text. */
async function storedRecords(page: Page): Promise<Map<string, string>> {
  return new Map((await storedFiles(page)).filter((f) => f.path.startsWith('stats/')).map((f) => [f.path, f.text]));
}

/** This browser's device id (the Wordict database's `local` table). */
function deviceId(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('inkcomplete-wordict');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('local').objectStore('local').get('deviceId');
          req.onsuccess = () => {
            resolve(String((req.result as { value: string }).value));
            open.result.close();
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );
}

// ---- Goals, the left column, the page -----------------------------------------------------------

test('goals: a target, a deadline and a daily goal; the left column follows the typing without a word of its own; the pace is the formula', async ({
  page,
}) => {
  await page.clock.install({ time: MORNING });
  await newBook(page, 'The Salt Road');
  await addScene(page, 'Dawn');
  // With no goal the line is plain words today, before any typing too.
  await expect(binder(page).getByRole('link', { name: 'Wordict progress' })).toBeVisible();
  await expect(todayLine(page)).toHaveText('0 words today');

  await openWordict(page);
  await expect(wordictPage(page).getByText('Nothing counted yet. Words you write from now on are counted here.')).toBeVisible();
  await setGoals(page, { target: '50,000', deadline: '2027-01-07', daily: '100' });
  const book = wordictPage(page).getByRole('region', { name: 'This book' });
  await expect(book.getByText('0 of 50,000 words · 0%')).toBeVisible();
  await expect(book.getByText('Deadline: 7 January 2027 · 30 days left.')).toBeVisible();
  await expect(wordictPage(page).getByRole('button', { name: 'Change goals…' })).toBeVisible();
  // The goals are in the book's own file.
  const manifest = (await storedFiles(page)).find((f) => f.path === 'project.json')!.text;
  expect(JSON.parse(manifest).goals).toEqual({ target: 50000, deadline: '2027-01-07', daily: 100, dailySince: '2026-12-08' });

  await backToScene(page, 'Dawn');
  const url = page.url();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(wordsOf(60));
  await expect(todayLine(page)).toHaveText('60 of 100 words today');
  await page.keyboard.type(' ' + wordsOf(50));
  await expect(todayLine(page)).toHaveText('Goal met today');
  // Nothing else happened: no dialog, no popover, focus still in the text, the same screen.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Scene text')).toBeFocused();
  expect(page.url()).toBe(url);
  await waitStored(page, wordsOf(50));
  await expect.poll(async () => [...(await storedRecords(page)).values()].join()).toContain('"added": 110');

  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('word word');
  await expect(todayLine(page)).toHaveText('Goal met today');

  await openWordict(page);
  const today = wordictPage(page).getByRole('region', { name: 'Today' });
  await expect(today.getByText('Goal met today.')).toBeVisible();
  await expect(today.getByText('Streak: 1 day.')).toBeVisible();
  await expect(book.getByText('110 of 50,000 words · 0%')).toBeVisible();
  // The pace (plan D7 with T1's floor): days left counts today; the morning's total is what was written before today.
  const daysLeft = 31;
  const perDay = Math.max(Math.ceil((50_000 - 0) / daysLeft), Math.ceil((50_000 - 110) / daysLeft));
  await expect(book.getByText(`To finish on time, write about ${perDay.toLocaleString('en-US')} words a day.`)).toBeVisible();
  expect(await tableRow(page, '2026-12-08')).toEqual(['2026-12-08', '110', 'Yes']);
  // Days before counting began are unknown, not zero.
  expect(await tableRow(page, '2026-12-07')).toEqual(['2026-12-07', '—', '—']);
});

// In New York (UTC−5) the local midnight is 05:00 in UTC: a day taken in UTC would put every word on the 9th.
test.describe('in New York', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('the day boundary: words typed before midnight go to that day, words typed after it to the next', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-08T23:50:00-05:00') });
    await newBook(page, 'Night Shift');
    await addScene(page, 'Late');
    await openWordict(page);
    await setGoals(page, { daily: '100' });
    await backToScene(page, 'Late');

    await page.clock.pauseAt(new Date('2026-12-08T23:58:00-05:00'));
    await page.clock.resume();
    await page.getByLabel('Scene text').click();
    await page.keyboard.type(wordsOf(30, 'late'));
    await expect(todayLine(page)).toHaveText('30 of 100 words today');
    await waitStored(page, wordsOf(30, 'late'));

    // Past midnight; the line moves to the new day by its minute check.
    await page.clock.fastForward('03:00');
    await expect(todayLine(page)).toHaveText('0 of 100 words today');
    await page.keyboard.type(' ' + wordsOf(20, 'early'));
    await expect(todayLine(page)).toHaveText('20 of 100 words today');
    await waitStored(page, wordsOf(20, 'early'));

    await openWordict(page);
    expect(await tableRow(page, '2026-12-09')).toEqual(['2026-12-09', '20', 'No']);
    expect(await tableRow(page, '2026-12-08')).toEqual(['2026-12-08', '30', 'No']);
    const record = [...(await storedRecords(page)).values()];
    expect(record).toHaveLength(1);
    expect(JSON.parse(record[0]!).days).toEqual({ '2026-12-08': { added: 30, removed: 0 }, '2026-12-09': { added: 20, removed: 0 } });
  });
});

// ---- Two devices ---------------------------------------------------------------------------------

const SAVED = 'Saved to Google Drive';
/**
 * For everything that waits on a sync pass between the two devices: a loaded machine takes far more
 * than the default 5 s for a push on one device and a pull on the other (as main's s3 test found).
 */
const SLOW = { timeout: 30_000 };
const status = (page: Page) => page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');

test('two devices over Google Drive: each counts in its own file, and both pages show the sum', async ({ google }) => {
  test.setTimeout(150_000); // room for the 30 s waits below on a loaded machine
  const a = await google.device('A');
  const b = await google.device('B');

  await newBook(a.page, 'Ferry');
  await addScene(a.page, 'One');
  await a.page.keyboard.type(wordsOf(100, 'alpha'));
  await waitStored(a.page, wordsOf(100, 'alpha'));
  await expect(todayLine(a.page)).toHaveText('100 words today');
  await expect.poll(async () => (await storedRecords(a.page)).size).toBe(1);

  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.', SLOW);
  await a.page.goBack();
  await expect(status(a.page)).toHaveText(SAVED, SLOW);

  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open Ferry' }).click();
  await expect(b.page.getByRole('heading', { name: 'Ferry' })).toBeVisible(SLOW);
  await expect(status(b.page)).toHaveText(SAVED, SLOW);
  // B opened the book with A's record: it shows A's words, and has counted none of its own.
  await expect(todayLine(b.page)).toHaveText('100 words today', SLOW);

  await addScene(b.page, 'Two');
  await b.page.keyboard.type(wordsOf(50, 'beta'));
  await waitStored(b.page, wordsOf(50, 'beta'));
  await expect(todayLine(b.page)).toHaveText('150 words today', SLOW);

  // Two passes each: B pushes its text and its record (the record may wait for the next pass), A pulls.
  const idA = await deviceId(a.page);
  const idB = await deviceId(b.page);
  expect(idA).not.toBe(idB);
  const driveRecord = (id: string) => google.book('Ferry').get(`stats/${id}.json`);
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText(SAVED, SLOW);
  await expect
    .poll(async () => {
      await b.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      return driveRecord(idB) ?? '';
    }, SLOW)
    .toContain('"added": 50');
  await expect
    .poll(async () => {
      await a.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      return todayLine(a.page).textContent();
    }, SLOW)
    .toBe('150 words today');
  await expect(todayLine(b.page)).toHaveText('150 words today', SLOW);

  for (const page of [a.page, b.page]) {
    await openWordict(page);
    await expect(wordictPage(page).getByRole('region', { name: 'Today' }).getByText('150 words today.')).toBeVisible();
  }

  // The Drive folder holds exactly two records, one per device, each with only its own words.
  const records = [...google.book('Ferry').keys()].filter((p) => p.startsWith('stats/')).sort();
  expect(records).toEqual([`stats/${idA}.json`, `stats/${idB}.json`].sort());
  const recA = JSON.parse(driveRecord(idA)!);
  const recB = JSON.parse(driveRecord(idB)!);
  expect(recA.device).toBe(idA);
  expect(recB.device).toBe(idB);
  expect(Object.values(recA.days)).toEqual([{ added: 100, removed: 0 }]);
  expect(Object.values(recB.days)).toEqual([{ added: 50, removed: 0 }]);
  expect(driveRecord(idB)).not.toContain('100');
  // Nothing went anywhere but the app and the fake Google (google.close() also fails on any stray request).
  for (const device of [a, b]) {
    const hosts = new Set(device.requested.map((u) => new URL(u).host));
    expect([...hosts].filter((h) => ![`localhost:${APP_PORT}`, 'accounts.google.com', 'www.googleapis.com'].includes(h))).toEqual([]);
  }
});

// ---- The zip ------------------------------------------------------------------------------------

test('a book saved as a zip and opened again keeps its goals and its word record', async ({ page }) => {
  await page.clock.install({ time: MORNING });
  await newBook(page, 'Twice Counted');
  await addScene(page, 'Dawn');
  await page.keyboard.type(wordsOf(42, 'tide'));
  await waitStored(page, wordsOf(42, 'tide'));
  await expect.poll(async () => [...(await storedRecords(page)).values()].join()).toContain('"added": 42');
  await openWordict(page);
  await setGoals(page, { target: '80000', daily: '500' });
  const before = await tableRows(page);
  expect(before[0]).toEqual(['2026-12-08', '42', 'No']);
  const bookBefore = await wordictPage(page).getByRole('region', { name: 'This book' }).textContent();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath('book.zip');
  await (await download).saveAs(file);
  expect((await readFile(file)).length).toBeGreaterThan(0);

  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByLabel('Open a book from a zip file').setInputFiles(file);
  const books = page.locator('.books li').filter({ hasText: 'Twice Counted' });
  await expect(books).toHaveCount(2);
  await books.nth(1).getByRole('link').click();
  await expect(binder(page)).toBeVisible();
  await expect(todayLine(page)).toHaveText('42 of 500 words today');
  await openWordict(page);
  expect(await tableRows(page)).toEqual(before);
  await expect(wordictPage(page).getByRole('region', { name: 'This book' })).toHaveText(bookBefore!);
});

// ---- Counting off -------------------------------------------------------------------------------

test('counting switched off on this device: nothing is counted, the line and the promise go, the page says so', async ({ page }) => {
  await page.clock.install({ time: MORNING });
  await newBook(page, 'Quiet Days');
  await addScene(page, 'Dawn');
  // Positive control: with counting on, typing reaches the record.
  await page.keyboard.type(wordsOf(5, 'on'));
  await waitStored(page, wordsOf(5, 'on'));
  await expect.poll(async () => [...(await storedRecords(page)).values()].join()).toContain('"added": 5');
  await expect(todayLine(page)).toHaveText('5 words today');
  await expect(page.locator('.scene-header').getByRole('button', { name: 'Make a promise' })).toBeVisible();

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const box = page.getByLabel('Count the words I write on this device');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(box).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('inkcomplete.wordict'))).toBe('{"count":false}');
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await itemLink(page, 'Dawn').click();
  const record = await storedRecords(page);

  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' ' + wordsOf(25, 'off'));
  await waitStored(page, wordsOf(25, 'off'));
  // The link stays; today's line and the promise button go.
  await expect(binder(page).getByRole('link', { name: 'Wordict progress' })).toBeVisible();
  await expect(todayLine(page)).toHaveCount(0);
  await expect(page.locator('.scene-header').getByRole('button', { name: 'Make a promise' })).toHaveCount(0);
  await page.clock.fastForward(2_000); // past the save and any count that would follow it
  expect(await storedRecords(page)).toEqual(record);

  await openWordict(page);
  await expect(wordictPage(page).getByText('This device is not counting words.')).toBeVisible();
  await expect(wordictPage(page).getByRole('link', { name: 'Turn counting on in Settings' })).toBeVisible();
  // What other days and devices counted is still shown.
  await expect(wordictPage(page).getByRole('region', { name: 'Today' }).getByText('5 words today.')).toBeVisible();
  // Settings says the same after a reload: the choice is this device's.
  await page.reload();
  await expect(todayLine(page)).toHaveCount(0);
});

// ---- A phone ------------------------------------------------------------------------------------

test('at 390 px the Wordict page, its table and the goals dialog never scroll sideways', async ({ page }) => {
  await page.clock.install({ time: MORNING });
  await newBook(page, 'Small Screen');
  await addScene(page, 'Dawn');
  await page.keyboard.type(wordsOf(12));
  await waitStored(page, wordsOf(12));
  await page.setViewportSize({ width: 390, height: 844 });
  const id = /#\/p\/([^/?]+)/.exec(page.url())![1]!;
  await page.goto(`./#/p/${id}/progress`);
  await expect(wordictPage(page).getByRole('heading', { level: 1, name: 'Wordict progress' })).toBeVisible();
  expect(await sideways(page)).toBe(false);
  await setGoals(page, { target: '1,000,000', deadline: '2027-12-31', daily: '2,500' });
  await expect(wordictPage(page).getByText('12 of 1,000,000 words · 0%')).toBeVisible();
  for (const range of ['Last 14 days', 'Last 30 days', 'Last 90 days']) {
    await wordictPage(page).getByLabel(range).check();
    await tableRows(page);
    expect(await sideways(page), range).toBe(false);
  }
  await wordictPage(page).getByRole('button', { name: 'Change goals…' }).click();
  await expect(page.getByRole('dialog', { name: 'Goals for this book' })).toBeVisible();
  expect(await sideways(page)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await wordictPage(page).getByRole('region', { name: 'What these numbers are' }).scrollIntoViewIfNeeded();
  expect(await sideways(page)).toBe(false);
});

// ---- Nothing to Claude, nothing off the origin ---------------------------------------------------

const PASSPHRASE = 'correct horse battery staple';

test('nothing about goals, counts, promises or excuses goes to Claude, and nothing leaves for anywhere else', async ({ page, claude }) => {
  await claude.install(page.context());
  claude.streamText = ' The heron lifted.';
  const away: string[] = [];
  page.context().on('request', (r) => {
    const url = new URL(r.url());
    if (['data:', 'blob:'].includes(url.protocol)) return;
    if (url.origin !== APP_ORIGIN) away.push(r.url());
  });
  await page.clock.install({ time: MORNING });
  await newBook(page, 'Herons');
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await addScene(page, 'Weir');
  await page.keyboard.type('Mara waited at the weir while the water ran high and brown over the stones, and the light went.');
  await waitStored(page, 'and the light went.');

  // Goals with numbers found nowhere else, a promise stopped early with the writer's own excuse.
  await openWordict(page);
  await setGoals(page, { target: '48617', deadline: '2027-03-19', daily: '7913' });
  await backToScene(page, 'Weir');
  await page.locator('.scene-header').getByRole('button', { name: 'Make a promise' }).click();
  const promise = page.getByRole('dialog', { name: 'A promise' });
  await promise.getByLabel('Time').fill('47');
  await promise.getByLabel('Words').fill('3881');
  await promise.getByRole('button', { name: 'Promise', exact: true }).click();
  await expect(promise).toBeHidden();
  await expect(page.getByLabel('Scene text')).toBeFocused();
  await page.keyboard.press('Control+End'); // the scene was opened from the binder: the caret starts at the top
  await page.keyboard.type(' Joss watched.');
  await page.locator('.scene-header .promise-chip-button').click();
  await page.getByRole('button', { name: 'Stop early…' }).click();
  const stopping = page.getByRole('dialog', { name: 'Stopping early' });
  await stopping.getByLabel('Or your own').fill('Owl uprising at dawn');
  await stopping.getByRole('button', { name: 'Log it and stop' }).click();
  await expect(page.locator('.scene-header .promise-chip-button')).toHaveAccessibleName('Promise: Stopped early. On file: “Owl uprising at dawn”.');
  await waitStored(page, 'Joss watched.');
  await expect.poll(async () => [...(await storedRecords(page)).values()].join()).toContain('"added": 21');
  const device = await deviceId(page);

  // A key, every assistant behaviour on, then every kind of request.
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByLabel('Repeat passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  await expect(page.getByRole('radiogroup', { name: 'Notes on my scene' }).getByLabel('On')).toBeChecked();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await itemLink(page, 'Weir').click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' It went over teh far bank and out of sight');
  await page.clock.fastForward(5_000); // past the fix and continue pauses
  await expect.poll(() => claude.of('stream').length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => claude.of('fix').length, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.getByRole('tab', { name: 'Assistant' }).click();
  await page.getByRole('region', { name: 'Claude’s notes' }).getByRole('button', { name: 'Check this scene' }).click();
  await expect.poll(() => claude.of('notes').length, { timeout: 10_000 }).toBeGreaterThan(0);
  const asked = claude.of('stream').length;
  await page.getByLabel('Your question').fill('How far along is this book?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect.poll(() => claude.of('stream').length, { timeout: 10_000 }).toBeGreaterThan(asked);
  await page.getByRole('button', { name: 'Check the whole book' }).click();
  await page.getByRole('button', { name: 'Send the whole book' }).click();
  await expect.poll(() => claude.of('book').length, { timeout: 10_000 }).toBeGreaterThan(0);

  const bodies = claude.calls.map((c) => JSON.stringify(c.body));
  // Positive control: the requests do carry the book's text, so a goal sent with it would be seen.
  expect(bodies.filter((b) => b.includes('Mara waited at the weir')).length).toBeGreaterThanOrEqual(3);
  for (const body of bodies) {
    for (const secret of [
      '48617',
      '48,617',
      '7913',
      '7,913',
      '2027-03-19',
      'dailySince',
      '"goals"',
      '3881',
      '3,881',
      'Owl uprising',
      'stats/',
      device,
      '"added"',
      '"removed"',
      'Wordict',
      'Promise',
      'promise',
      'excuse',
      'Stopped early',
    ]) {
      expect(body, `a request to Claude holds “${secret}”`).not.toContain(secret);
    }
  }
  // Only the app's own address and Anthropic's were asked for anything.
  expect(away.filter((u) => new URL(u).host !== 'api.anthropic.com')).toEqual([]);
});
