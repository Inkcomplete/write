// Plotris, the game (the easter egg), end to end: opened by a double-click on “Plotris” in the storyline
// board's heading, played by keys, paused, closed with Escape; its time added to today's promise
// and shown on the promise chip; a screenplay; a 360 px phone. Nothing leaves the app and nothing
// is written to the book.
//
// The promise test runs on the page's own clock (`page.clock`), paused once the book is set up, so
// the game's seconds are exactly the ones the test moves it by.
import { expect, test, type Page } from '@playwright/test';
import { awayRequests, newBook, sideways, storedFiles, waitStored } from './helpers/writing';

test.use({ timezoneId: 'Europe/London' });

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Plotris, the game' });
const board = (page: Page) => dialog(page).getByRole('img', { name: 'Game board' });
const heading = (page: Page) => page.getByRole('heading', { name: 'Plotris storylines', level: 2 });

async function toStorylines(page: Page) {
  await page.getByRole('link', { name: 'Plotris storylines' }).first().click();
  await expect(heading(page)).toBeVisible();
}

/** The double-click on the word “Plotris”; the pointer is then moved to a corner where it touches nothing. */
async function openGame(page: Page) {
  await heading(page).getByText('Plotris', { exact: true }).dblclick();
  await expect(dialog(page)).toBeVisible();
  await page.mouse.move(0, 0);
}

/** Where the falling piece's cards are, as the board's square numbers. */
const cardPlaces = (page: Page) =>
  board(page).evaluate((el) => [...el.children].flatMap((c, i) => (c.classList.contains('plotris-card') ? [i] : [])));

test('a novel: double-click opens it, keys move and drop, P pauses, Escape closes and focus is back in the page; nothing leaves the app or the device', async ({ page }) => {
  const away = awayRequests(page);
  await newBook(page, 'The Salt Road');
  await toStorylines(page);
  const before = await storedFiles(page);

  await openGame(page);
  // No words of the heading were selected by the double-click.
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  await expect(dialog(page)).toContainText('Scene cards are falling. Fill a row to tie up a plot line.');
  await expect(dialog(page).getByText('Up arrow')).toBeVisible();
  const start = dialog(page).getByRole('button', { name: 'Start' });
  await expect(start).toBeFocused();
  await start.click();
  await expect(board(page)).toBeFocused();
  await expect(dialog(page).getByText('Words: 0')).toBeVisible();
  await expect(dialog(page).getByText('Lines tied up: 0')).toBeVisible();

  // Left moves the piece one column (every piece starts clear of the left wall); falling never changes its columns.
  const leftmost = async () => Math.min(...(await cardPlaces(page)).map((i) => i % 8));
  const first = await leftmost();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(leftmost).toBe(first - 1);
  // A click on the dialog's text (not a button) leaves the keys working.
  await dialog(page).getByText('Lines tied up: 0').click();
  await page.keyboard.press('ArrowRight');
  await expect.poll(leftmost).toBe(first);
  await page.keyboard.press('Space');
  await expect(dialog(page).getByText(/^Words: [1-9]/)).toBeVisible();

  await page.keyboard.press('p');
  await expect(dialog(page).getByText('Paused', { exact: true })).toBeVisible();
  await expect(dialog(page).getByRole('status')).toHaveText('Paused.');
  await page.keyboard.press('p');
  await expect(dialog(page).getByText('Paused', { exact: true })).toBeHidden();

  // A run of Space presses past the end does not start a new game: the end stays to be read.
  const end = dialog(page).getByText(/^The plot got away from you\. [\d,]+ words\.$/).first();
  for (let i = 0; i < 60 && !(await end.isVisible()); i++) await page.keyboard.press('Space');
  await expect(end).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await expect(end).toBeVisible();
  await expect(end).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  // Focus is back in the storyline board view (its heading), not lost on the page.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.storyline-board'))).toBe(true);
  await expect(heading(page)).toBeFocused();

  // Nothing of the game was written to the book.
  expect((await storedFiles(page)).map((f) => f.path).sort()).toEqual(before.map((f) => f.path).sort());
  expect(away).toEqual([]);
});

test('with an open promise the game’s time shows on the chip as (Plotris: +0:05)', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await newBook(page, 'Kept Word');
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill('Dawn');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Start.');
  await waitStored(page, 'Start.');
  await page.locator('.scene-header').getByRole('button', { name: 'Make a promise' }).click();
  const promise = page.getByRole('dialog', { name: 'A promise' });
  await promise.getByLabel('Time').fill('25');
  await promise.getByRole('button', { name: 'Promise', exact: true }).click();
  await expect(promise).toBeHidden();
  await page.clock.pauseAt(new Date('2026-12-08T10:30:00Z'));

  await toStorylines(page);
  await heading(page).getByText('Plotris', { exact: true }).dblclick();
  await page.mouse.move(0, 0);
  // The game is loaded when opened, and React shows it on a timer of its own: the stopped clock is
  // moved a little at a time until it shows (nothing is counted before Start).
  await expect
    .poll(async () => {
      await page.clock.runFor(100);
      return dialog(page).isVisible();
    })
    .toBe(true);
  await dialog(page).getByRole('button', { name: 'Start' }).click();
  await expect(board(page)).toBeFocused();
  // Played time is counted in beats of at most 2 s from the fall timer, so the clock is moved in
  // small steps, as real time passes, not in one jump (which counts as a machine asleep).
  const play = async (ms: number) => {
    for (let t = 0; t < ms; t += 100) await page.clock.runFor(100);
  };
  await play(4000);
  // A pause hands the time over; with a promise open, the game says where it goes.
  await page.keyboard.press('p');
  await expect(dialog(page).getByText('Time in here is added to today’s promise.')).toBeVisible();
  await page.keyboard.press('p');
  await play(1000);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();

  await page.getByRole('link', { name: 'Write', exact: true }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(' More.');
  await page.clock.runFor(1000);
  await expect(page.locator('.scene-header .promise-chip-button')).toHaveAccessibleName(/^Promise: You can pause in: \d:\d\d:\d\d \(Plotris: \+0:05\)$/);
});

test('a screenplay: the same double-click opens it, and typing p l o t r i s in the view does too', async ({ page }) => {
  await newBook(page, 'Night Shift', 'screenplay');
  await toStorylines(page);
  await openGame(page);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await page.getByRole('button', { name: 'Add storyline' }).focus();
  await page.keyboard.type('plotris');
  await expect(dialog(page)).toBeVisible();
});

test('a 360 px phone shows the whole board and the buttons, with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await newBook(page, 'Small Screen');
  await toStorylines(page);
  await openGame(page);
  await dialog(page).getByRole('button', { name: 'Start' }).click();
  await expect(board(page)).toBeVisible();
  const inView = async (box: { x: number; y: number; width: number; height: number } | null) => {
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
  };
  await inView(await board(page).boundingBox());
  const pad = dialog(page).getByRole('group', { name: 'Game controls' });
  for (const name of ['Left', 'Rotate', 'Right', 'Down', 'Drop', 'Pause']) {
    const button = pad.getByRole('button', { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    const box = await button.boundingBox();
    await inView(box);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
  // The board fits the window's height too: all 14 rows at once.
  const b = (await board(page).boundingBox())!;
  expect(b.height).toBeLessThanOrEqual(740);
  expect(await sideways(page)).toBe(false);
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // The buttons work with a mouse too.
  await pad.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(dialog(page).getByText('Paused', { exact: true })).toBeVisible();
});
