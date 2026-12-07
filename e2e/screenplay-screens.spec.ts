// The shared screens in a screenplay (binder, Make a Scene, Plotris, scene card, conflict screen).
// Set SHOTS_DIR to save screenshots of them.
import { expect, test as base, type Page } from '@playwright/test';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';

const test = base.extend<{ google: FakeGoogle }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

test.use({ colorScheme: process.env.SHOTS_SCHEME === 'dark' ? 'dark' : 'light' });

const SAVED = 'Saved to Google Drive';
const status = (page: Page) => page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}.png`, fullPage: true });
};
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function newScreenplay(page: Page) {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
}

async function addScript(page: Page, heading: string, action: string) {
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(heading);
  await page.keyboard.press('Enter');
  await page.keyboard.type(action);
  await expect(page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: heading })).toBeVisible();
}

for (const [label, size] of [['1280', { width: 1280, height: 800 }], ['390', { width: 390, height: 844 }]] as const) {
  test(`a small screenplay on every shared screen at ${label} px`, async ({ page }) => {
    await newScreenplay(page);
    await addScript(page, 'INT. DOCK - NIGHT', 'Rain on the boards.');
    await page.getByLabel('Scene text').press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('MARA');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Late again.');
    await addScript(page, 'EXT. PIER - DAY', 'Gulls.');
    await page.waitForTimeout(900);
    await page.setViewportSize(size);

    // Binder rows show the heading only.
    if (size.width > 760) {
      const row = page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'INT. DOCK - NIGHT' });
      await expect(row).toHaveText('INT. DOCK - NIGHT');
      await expect(page.getByLabel('Word target')).toHaveCount(0);
    } else {
      await expect(page.getByRole('combobox', { name: 'Line type' })).toBeVisible();
      await page.getByRole('button', { name: 'Binder' }).click();
      await shot(page, `${label}-binder`);
      await page.getByRole('button', { name: 'Scene card' }).click();
      await shot(page, `${label}-card`);
      expect(await noSideScroll(page)).toBe(true);
      await page.getByRole('button', { name: 'Scene card' }).click();
    }
    await shot(page, `${label}-script`);
    expect(await noSideScroll(page)).toBe(true);

    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: /Make a Scene/ }).click();
    await expect(page.getByRole('button', { name: /^INT\. DOCK - NIGHT/ }).first()).toBeVisible();
    await expect(page.getByText(/scenes? · (under )?\d* ?pages?|under 1 page|1 page/).first()).toBeVisible();
    await shot(page, `${label}-corkboard`);
    expect(await noSideScroll(page)).toBe(true);

    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: /Plotris/ }).click();
    await expect(page.getByRole('link', { name: /EXT\. PIER - DAY/ })).toBeVisible();
    await shot(page, `${label}-plot`);
    expect(await noSideScroll(page)).toBe(true);
  });
}

test('a conflict on a screenplay scene: plain monospace text; Keep both leaves two .fountain scenes', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B', { deviceScaleFactor: 1 });
  await newScreenplay(a.page);
  await addScript(a.page, 'INT. DOCK - NIGHT', 'The boats came in.');
  await a.page.waitForTimeout(900);
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await a.page.goBack();
  await expect(status(a.page)).toHaveText(SAVED);
  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open Harbour Lights' }).click();
  await expect(status(b.page)).toHaveText(SAVED);
  for (const d of [a, b]) {
    await d.page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'INT. DOCK - NIGHT' }).click();
    await expect(d.page.getByLabel('Scene text')).toContainText('The boats came in.');
  }
  await a.setOffline(true);
  await b.setOffline(true);
  for (const [d, t] of [[a, ' From the north.'], [b, ' From the south.']] as const) {
    await d.page.getByLabel('Scene text').click();
    await d.page.keyboard.press('Control+End');
    await d.page.keyboard.type(t);
    await d.page.clock.fastForward(5_000);
    await expect(status(d.page)).toHaveText('Offline · 1 change waiting');
  }
  await a.setOffline(false);
  await expect(status(a.page)).toHaveText(SAVED);
  await b.setOffline(false);
  await expect(status(b.page)).toHaveText('Needs your attention');
  await status(b.page).click();
  const other = b.page.getByRole('region', { name: 'Other device' });
  await expect(other).toContainText('From the north.');
  expect(await other.locator('.conflict-text').evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/Courier/);
  expect(await other.textContent()).not.toMatch(/title:|updated:/);
  await shot(b.page, '1280-conflict');
  await b.page.getByRole('button', { name: 'Keep both' }).click();
  await expect(b.page.getByText('Nothing needs your attention.')).toBeVisible();
  await expect(status(b.page)).toHaveText(SAVED);
  const scenes = [...google.book('Harbour Lights')].map(([path]) => path).filter((p) => p.startsWith('manuscript/'));
  expect(scenes).toHaveLength(2);
  expect(scenes.every((p) => p.endsWith('.fountain'))).toBe(true);
});
