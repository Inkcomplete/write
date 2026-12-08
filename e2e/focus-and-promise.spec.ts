// Focus mode and the promise clock (step 10), end to end: focus by Ctrl+Alt+F with the full screen
// (granted by the installed Chromium, preflight F29), typewriter scrolling, fading, Escape; the same
// in a screenplay (F36); the look kept; reduced motion; a 390 px screen; a promise kept, paused,
// in overtime and stopped early with an excuse that the Wordict page then lists (F34, section H).
// Wordict's goals and counts are in goals-and-focus.spec.ts.
//
// Time: the promise tests run on the page's own clock (`page.clock`), and once the book is set up
// that clock is paused (`pauseAt`): it moves only when the test moves it (`runFor`), a second and
// then a key, and so on. Real time, however slow the machine, never reaches the readings, so they
// are asserted to the second. Nothing sleeps.
import { expect, test, type Page } from '@playwright/test';
import { binder, itemLink, sideways, waitStored } from './helpers/writing';

test.use({ timezoneId: 'Europe/London' });

const MORNING = new Date('2026-12-08T10:00:00Z');
/** Where the page's clock is stopped once a test's book is set up: later than any setup can take. */
const SETUP_DONE = new Date('2026-12-08T10:30:00Z');

const text = (page: Page) => page.getByLabel('Scene text');
const book = (page: Page) => page.locator('.book');
const bar = (page: Page) => page.getByRole('group', { name: 'Focus mode' });

async function newBook(page: Page, title: string, kind: 'novel' | 'screenplay' = 'novel') {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  if (kind === 'screenplay') await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function addScene(page: Page, title: string) {
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  await page.getByLabel('Scene title').fill(title);
  await text(page).click();
}

/** The middle of the caret, in the viewport, and the text's line height. */
function caret(page: Page): Promise<{ middle: number; viewport: number; line: number }> {
  return text(page).evaluate((el) => {
    const sel = window.getSelection()!;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    let rect = range.getBoundingClientRect();
    if (rect.height === 0)
      rect = (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement!).getBoundingClientRect();
    const viewport = window.visualViewport?.height ?? window.innerHeight;
    return { middle: rect.top + rect.height / 2, viewport, line: parseFloat(getComputedStyle(el).lineHeight) };
  });
}

const fullScreen = (page: Page) => page.evaluate(() => document.fullscreenElement?.tagName ?? null);

/** The things focus mode hides, and the bar it shows. */
async function expectFocusMode(page: Page) {
  await expect(book(page)).toHaveClass(/\bfocus-on\b/);
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(binder(page)).toBeHidden();
  await expect(page.getByRole('link', { name: 'All books' })).toBeHidden();
  await expect(page.locator('.scene-header')).toBeHidden();
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Leave focus mode' })).toBeVisible();
}

async function expectNoFocusMode(page: Page) {
  await expect(book(page)).not.toHaveClass(/\bfocus-on\b/);
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(binder(page)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
}

async function turnOnFading(page: Page) {
  await bar(page).getByRole('button', { name: 'Focus settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Focus settings' });
  await settings.getByLabel('Fade all paragraphs but the one you are in').check();
  await page.keyboard.press('Escape'); // closes the popover only
  await expect(settings).toHaveCount(0);
  await expect(book(page)).toHaveClass(/\bfocus-on\b/);
}

// ---- Focus mode in a novel ----------------------------------------------------------------------

test('focus mode: Ctrl+Alt+F hides the rest and goes full screen, the line stays in the middle, one paragraph in full colour, Escape brings everything back', async ({
  page,
}) => {
  await newBook(page, 'The Salt Road');
  await addScene(page, 'Dawn');
  await page.keyboard.type('The river dropped in the night.');
  await waitStored(page, 'The river dropped in the night.');

  // Ctrl+Shift+F is still Find and replace, not focus mode.
  await page.keyboard.press('Control+Shift+f');
  await expect(page).toHaveURL(/\/find/);
  await expect(book(page)).not.toHaveClass(/\bfocus-on\b/);
  await itemLink(page, 'Dawn').click();
  await text(page).click();
  await page.keyboard.press('Control+End');

  await page.keyboard.press('Control+Alt+f');
  await expectFocusMode(page);
  await expect(text(page)).toBeFocused();
  await expect.poll(() => fullScreen(page)).toBe('HTML');
  await expect(page.getByRole('status').filter({ hasText: 'Focus mode. Press Escape to leave.' })).toHaveCount(1);
  await expect(book(page)).toHaveClass(/\btypewriter\b/);

  // Sixty lines: from the moment the page is taller than the window, the caret's line stays in the middle.
  const offsets: number[] = [];
  for (let i = 1; i <= 60; i++) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(`Line ${i} of the long night.`);
    if (i > 30) {
      const c = await caret(page);
      offsets.push(Math.abs(c.middle - c.viewport / 2) / c.line);
    }
  }
  expect(Math.max(...offsets), 'the caret within one line of the middle').toBeLessThanOrEqual(1);
  // On a wide screen the text scrolls in its own column, not the page.
  expect(await page.locator('main.editor-pane').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // Fading: exactly one paragraph keeps its colour, the others take --focus-faded.
  await turnOnFading(page);
  await expect(text(page)).toHaveClass(/\bfocus-fade\b/);
  await expect(text(page).locator(':scope > .is-current')).toHaveCount(1);
  await expect(text(page).locator(':scope > .is-current')).toHaveText('Line 60 of the long night.');
  // The colour fades in over 120 ms: read it once it has settled.
  const colours = () =>
    text(page).evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--focus-faded)';
      el.parentElement!.appendChild(probe);
      const faded = getComputedStyle(probe).color;
      probe.remove();
      const kids = Array.from(el.children);
      return {
        faded,
        current: getComputedStyle(el.querySelector(':scope > .is-current')!).color,
        others: [...new Set(kids.filter((k) => !k.classList.contains('is-current')).map((k) => getComputedStyle(k).color))],
      };
    });
  await expect
    .poll(async () => {
      const c = await colours();
      return c.others.length === 1 && c.others[0] === c.faded;
    })
    .toBe(true);
  const settled = await colours();
  expect(settled.current).not.toBe(settled.faded);
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('inkcomplete.focus') ?? '{}'))).toMatchObject({ fade: true });

  // Escape leaves, the full screen ends, and the caret is where it was.
  await page.keyboard.press('Escape');
  await expectNoFocusMode(page);
  await expect.poll(() => fullScreen(page)).toBeNull(); // leaving the full screen takes a moment
  await expect(text(page)).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Left focus mode.' })).toHaveCount(1);
  await expect(text(page)).not.toHaveClass(/\bfocus-fade\b/);
  await page.keyboard.type(' End.');
  await expect(text(page).locator(':scope > p').last()).toHaveText('Line 60 of the long night. End.');
  await waitStored(page, 'Line 60 of the long night. End.');

  // The button and the bar's own button work the same way.
  await page.locator('.scene-header').getByRole('button', { name: 'Focus' }).click();
  await expectFocusMode(page);
  await bar(page).getByRole('button', { name: 'Leave focus mode' }).click();
  await expectNoFocusMode(page);
});

test('focus mode in a screenplay: counting, Tab still changes the line, fading by line, Escape leaves focus mode and then the script', async ({ page }) => {
  await newBook(page, 'Harbour Lights', 'screenplay');
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await text(page).click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain on the boards.');
  // Counted in words like any book: every token with a letter.
  await expect(binder(page).locator('.binder-today')).toHaveText('7 words today');

  await page.locator('.scene-header').getByRole('button', { name: 'Focus' }).click();
  await expectFocusMode(page);
  await expect.poll(() => fullScreen(page)).toBe('HTML');
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab'); // action → character, as outside focus mode
  await page.keyboard.type('MARA');
  await page.keyboard.press('Enter'); // character → dialogue
  await page.keyboard.type('Late again.');
  const lines = text(page).locator('p.line');
  const shown = () => lines.evaluateAll((ps) => ps.map((p) => [(p as HTMLElement).dataset.lineType, p.textContent]));
  await expect.poll(shown).toEqual([
    ['scene', 'INT. DOCK - NIGHT'],
    ['action', 'Rain on the boards.'],
    ['character', 'MARA'],
    ['dialogue', 'Late again.'],
  ]);
  await expect(bar(page).getByText('10 words this session')).toBeVisible();

  await turnOnFading(page);
  await text(page).click();
  await page.keyboard.press('Control+End');
  await expect(text(page).locator(':scope > .is-current')).toHaveCount(1);
  await expect(text(page).locator(':scope > .is-current')).toHaveText('Late again.');

  // Escape leaves focus mode and stays in the script; Escape then Tab leave the script.
  await page.keyboard.press('Escape');
  await expectNoFocusMode(page);
  await expect.poll(() => fullScreen(page)).toBeNull(); // leaving the full screen takes a moment
  await expect(text(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(text(page)).not.toBeFocused();
  await expect.poll(shown).toEqual([
    ['scene', 'INT. DOCK - NIGHT'],
    ['action', 'Rain on the boards.'],
    ['character', 'MARA'],
    ['dialogue', 'Late again.'],
  ]);
  await expect(binder(page).locator('.binder-today')).toHaveText('10 words today');
});

test('the look is kept in focus mode, and the dark theme uses its dark surface', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inkcomplete.theme', 'dark'));
  await newBook(page, 'Dark Water');
  await addScene(page, 'Dawn');
  await page.keyboard.type('The river dropped in the night.');
  await page.getByRole('button', { name: 'Aa, how the page looks' }).click();
  const look = page.getByRole('dialog', { name: 'How the page looks' });
  await look.getByLabel('Typeface').selectOption({ label: 'Atkinson Hyperlegible' });
  await look.getByLabel('Text size').fill('22');
  await page.keyboard.press('Escape');
  await expect(look).toBeHidden();
  const manuscript = page.locator('.manuscript').first();
  await expect(manuscript).toHaveCSS('font-size', '22px');
  await expect(manuscript).toHaveCSS('font-family', /^"Atkinson Hyperlegible"/);
  // The page width is a measure (a largest width): outside focus mode the side columns may squeeze the text below it.
  const lookOf = () =>
    manuscript.evaluate((el) => {
      const s = getComputedStyle(el);
      return { family: s.fontFamily, size: s.fontSize, line: s.lineHeight, measure: s.maxWidth };
    });
  const outside = await lookOf();

  await text(page).click();
  await page.keyboard.press('Control+Alt+f');
  await expectFocusMode(page);
  expect(await lookOf()).toEqual(outside);
  // The usual page width, 34.5em of 22 px: in focus mode the text has room for all of it, and no more.
  expect(outside.measure).toMatch(/^min\(759px, 100%\)$/);
  expect(await manuscript.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(759);
  const surface = await book(page).evaluate((el) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--surface)';
    el.appendChild(probe);
    const want = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { want, got: getComputedStyle(el).backgroundColor };
  });
  expect(surface.got).toBe(surface.want);
  expect(surface.got).not.toBe('rgb(255, 255, 255)'); // the light surface
  await page.keyboard.press('Escape');
  await expectNoFocusMode(page);
});

test('with reduced motion the fading has no transition; without it, it does', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await newBook(page, 'Still Water');
  await addScene(page, 'Dawn');
  await page.keyboard.type('First paragraph.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second paragraph.');
  await page.keyboard.press('Control+Alt+f');
  await expectFocusMode(page);
  await turnOnFading(page);
  const faded = text(page).locator(':scope > :not(.is-current)').first();
  await expect(faded).toHaveText('First paragraph.');
  await expect(faded).toHaveCSS('transition-duration', '0s');
  // Positive control: the same paragraph with motion allowed.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(faded).toHaveCSS('transition-duration', '0.12s');
});

// ---- A phone ------------------------------------------------------------------------------------

test('at 390 px focus mode, its settings and a running promise never scroll sideways', async ({ page }) => {
  await page.clock.install({ time: MORNING });
  await page.addInitScript(() => localStorage.setItem('inkcomplete.focus', JSON.stringify({ fullScreen: false, typewriter: true, fade: true })));
  await newBook(page, 'Small Screen');
  await addScene(page, 'Dawn');
  await page.keyboard.type('A line long enough to wrap on a small screen, and then some more words after it.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.scene-header').getByRole('button', { name: 'Make a promise' }).click();
  await page.getByLabel('Time').fill('25');
  await page.getByLabel('Words').fill('500');
  await page.getByRole('button', { name: 'Promise', exact: true }).click();
  await expect(text(page)).toBeFocused();
  expect(await sideways(page)).toBe(false);
  await page.keyboard.press('Control+Alt+f');
  await expectFocusMode(page);
  // From here the clock moves only when told to: the keys below take no time at all.
  await page.clock.pauseAt(SETUP_DONE);
  await page.keyboard.type(' More.');
  await page.clock.runFor(1000);
  await expect(bar(page).locator('.promise-chip-button')).toHaveAccessibleName('Promise: You can pause in: 0:24:59 · 499 words to go');
  expect(await sideways(page)).toBe(false);
  await bar(page).getByRole('button', { name: 'Focus settings' }).click();
  await expect(page.getByRole('dialog', { name: 'Focus settings' })).toBeVisible();
  expect(await sideways(page)).toBe(false);
  await page.keyboard.press('Escape');
  await bar(page).locator('.promise-chip-button').click();
  await expect(page.locator('.promise-pop')).toBeVisible();
  expect(await sideways(page)).toBe(false);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // On a phone the left column stays folded away after focus mode: the class, the header and the bar tell.
  await expect(book(page)).not.toHaveClass(/\bfocus-on\b/);
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  expect(await sideways(page)).toBe(false);
});

// ---- The promise --------------------------------------------------------------------------------

const chip = (page: Page) => page.locator('.scene-header .promise-chip-button');
const said = (page: Page) => page.locator('.scene-header .promise-chip [role="status"]');

/** A key a second, for `seconds` seconds of the page's clock. */
async function typeFor(page: Page, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    await page.clock.runFor(1000);
    await page.keyboard.type(i % 6 === 5 ? ' ' : 'a');
  }
}

async function promise(page: Page, minutes: string, words = '') {
  await page.getByRole('dialog', { name: 'A promise' }).waitFor();
  const dialog = page.getByRole('dialog', { name: 'A promise' });
  await dialog.getByLabel('Time').fill(minutes);
  await dialog.getByLabel('Words').fill(words);
  await dialog.getByRole('button', { name: 'Promise', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(text(page)).toBeFocused();
}

const KEPT = 'Promise kept. You may now procrastinate with a clear conscience.';

test('a promise: kept, paused with the clock standing still, the kept sentence held, overtime, then stopped early with an excuse the Wordict page lists', async ({
  page,
}) => {
  await page.clock.install({ time: MORNING });
  await newBook(page, 'Kept Word');
  await addScene(page, 'Dawn');
  await page.keyboard.type('Start.');
  // The book is set up. From here the clock stands still unless the test moves it.
  await page.clock.pauseAt(SETUP_DONE);

  // A 1-minute promise, kept by ten seconds of typing and the minute after the last key; nothing opens, the text is untouched.
  await chip(page).click();
  await promise(page, '1');
  await typeFor(page, 10);
  const typed = await text(page).textContent();
  // The clock starts at the first key: nine seconds served by the tenth.
  await expect(chip(page)).toHaveAccessibleName('Promise: You can pause in: 0:00:51');
  await page.clock.runFor(61_000);
  await expect(chip(page)).toHaveAccessibleName(`Promise: ${KEPT}`);
  await expect(said(page)).toHaveText(KEPT);
  await expect(text(page)).toBeFocused();
  await expect(text(page)).toHaveText(typed!);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A 2-minute promise: twenty seconds of typing, then a pause. The clock stops a minute after the last key and stands still.
  await chip(page).click();
  await page
    .getByRole('dialog', { name: /^You promised 1 minute today\.$/ })
    .getByRole('button', { name: 'Make a promise' })
    .click();
  await promise(page, '2');
  await typeFor(page, 20);
  await expect(chip(page)).toHaveAccessibleName('Promise: You can pause in: 0:01:41');
  await page.clock.runFor(65_000);
  await expect(chip(page)).toHaveAccessibleName('Promise: Paused at 0:00:41. It runs when you type.');
  const stoodAt = (await chip(page).evaluate((el) => el.textContent ?? '')).trim();
  await page.clock.runFor(60_000);
  expect((await chip(page).evaluate((el) => el.textContent ?? '')).trim()).toBe(stoodAt);

  // Typing again runs it: the 41 seconds left are served by the 42nd key (the clock starts again at the first).
  await typeFor(page, 41);
  await expect(chip(page)).toHaveAccessibleName('Promise: You can pause in: 0:00:01');
  await typeFor(page, 1);
  await expect(said(page)).toHaveText(KEPT);
  // Typing on: the kept sentence stays where it can be read for ten seconds…
  await typeFor(page, 9);
  await expect(chip(page)).toHaveAccessibleName(`Promise: ${KEPT}`);
  // …and then the overtime shows, counted from the line.
  await typeFor(page, 3);
  await expect(chip(page)).toHaveAccessibleName('Promise: Unpaid overtime: 00:00:12');
  await expect(text(page)).toBeFocused();
  await page.clock.runFor(61_000);
  await expect(chip(page)).toHaveAccessibleName(`Promise: ${KEPT}`);

  // A promise of time and words, stopped early with “The cat”.
  await chip(page).click();
  await page
    .getByRole('dialog', { name: /^You promised 2 minutes today\.$/ })
    .getByRole('button', { name: 'Make a promise' })
    .click();
  await promise(page, '150', '500');
  await typeFor(page, 10);
  await chip(page).click();
  const pop = page.getByRole('dialog', { name: 'You promised 2 h 30 min and 500 words today.' });
  await pop.getByRole('button', { name: 'Stop early…' }).click();
  const stopping = page.getByRole('dialog', { name: 'Stopping early' });
  await expect(stopping).toContainText(/still owed\. An excuse, for the record\?/);
  await stopping.getByRole('button', { name: 'The cat' }).click();
  await stopping.getByRole('button', { name: 'Log it and stop' }).click();
  await expect(stopping).toBeHidden();
  await expect(chip(page)).toHaveAccessibleName('Promise: Stopped early. On file: “The cat”.');
  await page.clock.runFor(2_000); // the save of the last key
  await waitStored(page, 'Start.');

  // The Wordict page lists the excuse and the day; no tally of kept and broken anywhere.
  await binder(page).getByRole('link', { name: 'Wordict progress' }).click();
  const log = page.getByRole('region', { name: 'The promise' });
  await expect(log.getByText('The cat · 1')).toBeVisible();
  await expect(log.locator('li[data-promise]')).toHaveCount(1);
  // Nine seconds of typing is no whole minute: the part with nothing done is left out, never “0 minutes and …”.
  await expect(log.locator('li[data-promise]')).toContainText(/^8 December 2026: \d+ words? of 2 h 30 min and 500 words\. Excuse: “The cat”\./);
  await expect(page.getByRole('region', { name: 'Wordict progress' })).not.toContainText(/\d+ kept|kept: ?\d|broken/i);
});

test('a promise made in a scene opened from the left column and never clicked: the caret is at the end of the text and the first key lands', async ({ page }) => {
  await page.clock.install({ time: MORNING });
  await newBook(page, 'First Key');
  await addScene(page, 'Dawn');
  await page.keyboard.type('The tide was out.');
  await waitStored(page, 'The tide was out.');
  await addScene(page, 'Dusk');
  await page.keyboard.type('Later.');
  await waitStored(page, 'Later.');
  // Back to the first scene by its link: its text has not been clicked into.
  await itemLink(page, 'Dawn').click();
  await expect(page.getByLabel('Scene title')).toHaveValue('Dawn');
  await expect(text(page)).toHaveText('The tide was out.');
  await chip(page).click();
  await promise(page, '', '5');
  // Typed at once, a space first: nothing is dropped and it lands where the text ends, not at its top.
  await page.keyboard.type(' Then it turned.');
  await expect(text(page)).toHaveText('The tide was out. Then it turned.');
  await expect(chip(page)).toHaveAccessibleName('Promise: 2 words to go');
  await waitStored(page, 'The tide was out. Then it turned.');
});
