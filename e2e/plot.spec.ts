import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const MANUSCRIPT = [1, 2, 3]
  .flatMap((c) => [`# Chapter ${c}`, ...[1, 2, 3, 4].map((s) => `## Scene ${c}-${s}\n\nWords ${c} ${s}.`)])
  .join('\n\n');

async function book(page: Page, scenes = true) {
  await page.goto('./');
  await page.getByLabel('Book title').fill('The Salt Road');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
  if (scenes) {
    // Import is in the Write view's binder, a drawer on a phone (step 6b): open it to see the result.
    const drawer = page.getByRole('button', { name: 'Binder' });
    if (await drawer.isVisible()) await drawer.click();
    await page.getByLabel('Import a manuscript').setInputFiles({
      name: 'draft.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(MANUSCRIPT),
    });
    await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
  }
  await page.getByRole('link', { name: /plot grid/i }).click();
  await expect(page.getByRole('heading', { name: 'Plotris plot grid', level: 2 })).toBeVisible();
}

async function addLine(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add plot line' }).click();
  const input = page.getByRole('textbox', { name: 'Plot line name' });
  await expect(input).toBeFocused();
  await input.fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('thead .plot-line-title', { hasText: name })).toBeVisible();
}

const headers = (page: Page) => page.locator('thead .plot-line-title').allTextContents();
const noSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('lines, notes, beats and a reload, with a mouse', async ({ page }) => {
  await book(page);
  for (const n of ['Debt', 'Romance', 'Secret', 'Journey']) await addLine(page, n);
  await expect.poll(() => headers(page)).toEqual(['Debt', 'Romance', 'Secret', 'Journey']);
  await expect(page.locator('tbody tr')).toHaveCount(12);

  // Rename and reorder.
  await page.getByRole('button', { name: 'Options for plot line “Debt”' }).click();
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Plot line name' }).fill('Money');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Options for plot line “Money”' }).click();
  await page.getByRole('button', { name: 'Move right' }).click();
  await expect.poll(() => headers(page)).toEqual(['Romance', 'Money', 'Secret', 'Journey']);

  // A note: Enter saves, Shift+Enter adds a line, blur saves.
  await page.getByRole('button', { name: 'Money, Scene 1-1: empty' }).click();
  await page.keyboard.type('Owes Kell.');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Pays half.');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Money, Scene 1-1: Owes Kell. Pays half.' })).toBeFocused();
  await page.getByRole('button', { name: 'Secret, Scene 2-2: empty' }).click();
  await page.keyboard.type('Blur saves this.');
  await page.getByRole('heading', { name: 'Plotris plot grid', level: 2 }).click();
  await expect(page.getByRole('button', { name: 'Secret, Scene 2-2: Blur saves this.' })).toBeVisible();

  // Beats.
  await page.getByLabel('Beat template').selectOption({ label: 'Save the Cat' });
  await expect(page.getByRole('columnheader', { name: 'Beat' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Beat for Scene 1-2' }).selectOption({ label: 'Catalyst' });

  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Money, Scene 1-1: Owes Kell. Pays half.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Secret, Scene 2-2: Blur saves this.' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Beat for Scene 1-2' })).toHaveValue('catalyst');
  expect(await headers(page)).toEqual(['Romance', 'Money', 'Secret', 'Journey']);

  // Delete asks first, with the count.
  await page.getByRole('button', { name: 'Options for plot line “Money”' }).click();
  await page.getByRole('button', { name: 'Delete plot line' }).click();
  await expect(page.getByRole('dialog')).toContainText('Delete the plot line “Money” and its 1 note?');
  await page.getByRole('button', { name: 'Delete plot line' }).last().click();
  await expect(page.getByRole('button', { name: 'Add plot line' })).toBeFocused();
  await expect.poll(() => headers(page)).toEqual(['Romance', 'Secret', 'Journey']);
});

test('keyboard only', async ({ page }) => {
  await book(page);
  await addLine(page, 'Debt');
  await addLine(page, 'Romance');
  const first = page.getByRole('button', { name: 'Debt, Scene 1-1: empty' });
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Romance, Scene 1-1: empty' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Keyboard note.');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Romance, Scene 1-2: Keyboard note.' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type(' Dropped.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Romance, Scene 1-2: Keyboard note.' })).toBeFocused();
  // The note grid is one tab stop: Tab leaves it for the next control.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Romance, Scene 1-2: Keyboard note.' })).not.toBeFocused();
  // A column menu by keyboard.
  await page.getByRole('button', { name: 'Options for plot line “Romance”' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => headers(page)).toEqual(['Romance', 'Debt']);
  await expect(page.getByRole('button', { name: 'Options for plot line “Romance”' })).toBeFocused();
});

test('a note longer than 2,000 characters shows whole in a field that can be shortened', async ({ page }) => {
  await book(page);
  await addLine(page, 'Debt');
  await page.getByRole('button', { name: 'Debt, Scene 1-1: empty' }).click();
  await page.keyboard.type('seed');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Debt, Scene 1-1: seed' })).toBeVisible();
  await page.waitForTimeout(300);
  // Two versions joined by a merge: write it straight into project.json, as the sync would.
  const joined = `${'A'.repeat(1300)}\n\n${'B'.repeat(1200)}`;
  await page.evaluate(async (note) => {
    const dbs = await indexedDB.databases();
    for (const info of dbs) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      if (!db.objectStoreNames.contains('files')) continue;
      const tx = db.transaction('files', 'readwrite');
      const st = tx.objectStore('files');
      const all: { projectId: string; path: string; text: string }[] = await new Promise((res) => {
        const q = st.getAll();
        q.onsuccess = () => res(q.result);
      });
      const row = all.find((f) => f.path === 'project.json')!;
      const m = JSON.parse(row.text);
      m.cells = Object.fromEntries(Object.keys(m.cells).map((k) => [k, note]));
      st.put({ ...row, text: JSON.stringify(m, null, 2) + '\n' });
      await new Promise((res) => (tx.oncomplete = res));
    }
  }, joined);
  await page.reload();
  await page.getByRole('button', { name: /^Debt, Scene 1-1: A+ B+$/ }).click();
  const box = page.getByRole('textbox', { name: 'Debt, Scene 1-1' });
  expect(await box.inputValue()).toBe(joined);
  await expect(page.getByText(/^This note is longer than 2,000 characters/)).toBeVisible();
  // The field grows with the note (up to most of the screen) and scrolls beyond that.
  expect((await box.boundingBox())!.height).toBeGreaterThan(300);
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Z');
  expect(await box.inputValue()).toBe(joined); // typing stops: it cannot grow
  await page.keyboard.press('Backspace');
  for (let i = 0; i < 1200; i++) await page.keyboard.press('Backspace', { delay: 0 });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Debt, Scene 1-1: A+$/ })).toBeVisible();
});

test('About the beats: a dialog taller than the window scrolls inside itself; its heading and Close stay in sight at the top right', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await book(page, false);
  await page.getByRole('button', { name: 'About the beats' }).click();
  const dialog = page.getByRole('dialog', { name: 'About the beats' });
  const heading = dialog.getByRole('heading', { name: 'About the beats' });
  const close = dialog.getByRole('button', { name: 'Close' });
  await expect(close).toHaveCount(1);
  const box = (await dialog.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(480);
  const c = (await close.boundingBox())!;
  const h = (await heading.boundingBox())!;
  expect(c.y).toBeLessThan(h.y + h.height);
  expect(box.x + box.width - (c.x + c.width)).toBeLessThan(40);
  await dialog.locator('dl').hover();
  await page.mouse.wheel(0, 5000);
  await expect(dialog.locator('dt').last()).toBeInViewport();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'About the beats' })).toBeFocused();
});

test('an empty book, and no sideways scroll at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await book(page, false);
  await expect(page.getByText('Nothing to fit together yet. No plot holes either.')).toBeVisible();
  await expect(page.getByText('No scenes yet.')).toBeVisible();
  await expect(page.getByText(/^No plot lines yet\./)).toBeVisible();
  expect(await noSideways(page)).toBe(true);
});

test('at 390 px the grid scrolls inside its own box and the Scene column stays put', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await book(page);
  for (const n of ['Debt', 'Romance', 'Secret', 'Journey']) await addLine(page, n);
  await page.getByLabel('Beat template').selectOption({ label: 'Three acts' });
  // A note leaves quiet stretches below it: their screen-reader text must not widen the page.
  await page.getByRole('button', { name: 'Journey, Scene 1-1: empty' }).click();
  await page.keyboard.type('Starts.');
  await page.keyboard.press('Enter');
  await expect(page.locator('td.plot-gap').first()).toBeAttached();
  expect(await noSideways(page)).toBe(true);
  const scroll = page.locator('.plot-scroll');
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const head = page.locator('tbody tr').first().locator('th').first();
  const before = (await head.boundingBox())!.x;
  await scroll.evaluate((el) => (el.scrollLeft = 400));
  const after = (await head.boundingBox())!.x;
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  expect((await head.boundingBox())!.width).toBeGreaterThanOrEqual(120);
  expect(await noSideways(page)).toBe(true);
});
