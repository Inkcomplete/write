import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const MANUSCRIPT = [
  '# River',
  '## Dawn\n\nA b c.',
  '## Mist\n\nD e.',
  '## Ford\n\nF.',
  '# Town',
  '## Market\n\nG h.',
  '## Inn\n\nI.',
  '# Hills',
  '## Climb\n\nJ k l.',
  '## Ridge\n\nM.',
].join('\n\n');

async function bookWithChapters(page: Page) {
  await page.goto('./');
  await page.getByLabel('Book title').fill('The Salt Road');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'The Salt Road' })).toBeVisible();
  // Import is in the Write view's binder, a drawer on a phone (step 6b): open it to see the result.
  const drawer = page.getByRole('button', { name: 'Binder' });
  if (await drawer.isVisible()) await drawer.click();
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(MANUSCRIPT),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
  await page.getByRole('link', { name: /corkboard/i }).click();
  await expect(page.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 })).toBeVisible();
}

const titles = (page: Page, group: string) =>
  page.getByRole('region', { name: new RegExp(group) }).locator('.cork-title').allTextContents();

test('reorder by mouse, by keyboard menu and by keyboard drag', async ({ page }) => {
  await bookWithChapters(page);
  expect(await titles(page, 'River')).toEqual(['Dawn', 'Mist', 'Ford']);

  // Mouse: drag Dawn onto Ford (same group, so it lands after Ford).
  const handle = page.getByRole('button', { name: 'Drag “Dawn”' });
  const target = page.locator('.cork-card', { hasText: 'Ford' });
  const hb = (await handle.boundingBox())!;
  const tb = (await target.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 20, hb.y + 20, { steps: 4 });
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => titles(page, 'River')).toEqual(['Mist', 'Ford', 'Dawn']);

  // Menu: Dawn to another group.
  await page.getByRole('button', { name: 'Move… Dawn' }).click();
  await page.getByRole('button', { name: 'Move to Chapter 2 · Town' }).click();
  await expect.poll(() => titles(page, 'Town')).toEqual(['Market', 'Inn', 'Dawn']);
  await expect(page.getByRole('button', { name: 'Move… Dawn' })).toBeFocused();
  await expect(page.getByRole('status', { name: 'Corkboard changes' })).toHaveText(
    'Moved “Dawn” to position 3 in Chapter 2 · Town.',
  );

  // Keyboard drag: lift Dawn, one step back, drop.
  await page.getByRole('button', { name: 'Drag “Dawn”' }).focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300); // dnd-kit settles the pick-up before it takes the next key
  await page.keyboard.press('Space');
  await expect.poll(() => titles(page, 'Town')).toEqual(['Market', 'Dawn', 'Inn']);

  // Nothing lost: all seven scenes still show, and the order survives a reload.
  const all = async () => (await page.locator('.cork-title').allTextContents()).join('|');
  const before = await all();
  expect(before.split('|')).toHaveLength(7);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator('.cork-title')).toHaveCount(7);
  expect(await all()).toBe(before);
});

test('open a scene from its card and come back', async ({ page }) => {
  await bookWithChapters(page);
  await page.getByRole('button', { name: 'Mist', exact: true }).click();
  await page.getByRole('dialog', { name: 'Scene card' }).getByRole('link', { name: 'Open in Write' }).click();
  await expect(page.getByLabel('Scene text')).toContainText('D e.');
  await page.getByRole('link', { name: /corkboard/i }).click();
  await expect(page.getByRole('button', { name: 'Mist', exact: true })).toBeVisible();
});

test('a card is edited in place, by keyboard too, and kept', async ({ page }) => {
  await bookWithChapters(page);
  await page.getByRole('button', { name: 'Mist', exact: true }).focus();
  await page.keyboard.press('Enter');
  const card = page.getByRole('dialog', { name: 'Scene card' });
  await expect(card.getByLabel('Scene title')).toHaveValue('Mist');
  await card.getByLabel('Synopsis').fill('The ford is lost in fog.');
  await card.getByLabel('Scene title').fill('Mist on the river');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(page.getByRole('button', { name: 'Mist on the river', exact: true })).toBeFocused();
  await expect(page.getByText('The ford is lost in fog.')).toBeVisible();
  // The Write page's Scene card shows the same card, still editable.
  await page.reload();
  await page.getByRole('button', { name: 'Mist on the river', exact: true }).click();
  // "Open in Write" is reached by keyboard: Shift+Tab from Close (final review I2).
  await card.getByRole('button', { name: 'Close' }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(card.getByRole('link', { name: 'Open in Write' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Synopsis')).toHaveValue('The ford is lost in fog.');
});

test('at 390 px the card is a full-screen sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await bookWithChapters(page);
  await page.getByRole('button', { name: 'Mist', exact: true }).click();
  const box = await page.getByRole('dialog', { name: 'Scene card' }).boundingBox();
  expect(box!.width).toBe(390);
  expect(box!.height).toBe(800);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a card taller than the window scrolls inside itself; its heading and Close stay in sight at the top right', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await bookWithChapters(page);
  await page.getByRole('button', { name: 'Mist', exact: true }).click();
  const card = page.getByRole('dialog', { name: 'Scene card' });
  const heading = card.getByRole('heading', { name: 'Scene card' });
  const close = card.getByRole('button', { name: 'Close' });
  await expect(close).toHaveCount(1);
  await expect(close).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(420);
  // Top right: level with the heading, at the dialog's right edge.
  const c = (await close.boundingBox())!;
  const h = (await heading.boundingBox())!;
  expect(c.y).toBeLessThan(h.y + h.height);
  expect(box.x + box.width - (c.x + c.width)).toBeLessThan(40);
  // The fields scroll; the heading and Close do not move.
  await card.getByLabel('Synopsis').hover();
  await page.mouse.wheel(0, 3000);
  await expect.poll(() => card.locator('.dialog-body').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(card).toBeHidden();
  await expect(page.getByRole('button', { name: 'Mist', exact: true })).toBeFocused();
});

test('empty book, add scene, and no sideways scroll at 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('./');
  await page.getByLabel('Book title').fill('Empty');
  await page.getByRole('button', { name: 'Create book' }).click();
  // At phone width the tab shows “Make a Scene”; the plain word is still in its name.
  await expect(page.getByRole('link', { name: 'Make a Scene corkboard' })).toHaveText('Make a Scene · corkboard');
  const plain = await page.getByRole('link', { name: 'Make a Scene corkboard' }).locator('.module-plain').boundingBox();
  expect(plain!.width).toBeLessThanOrEqual(1);
  await page.getByRole('link', { name: /corkboard/i }).click();
  await expect(page.getByText('No drama yet. Give it time.')).toBeVisible();
  await expect(page.getByText('No scenes yet. Add a scene to start your corkboard.')).toBeVisible();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByRole('button', { name: /^Untitled scene/ })).toBeFocused();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(wide).toBe(false);
});

test('reorder by touch at 390 px, with no sideways scroll', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await bookWithChapters(page);
  expect(await titles(page, 'River')).toEqual(['Dawn', 'Mist', 'Ford']);
  await page.getByRole('button', { name: 'Drag “Dawn”' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x!, y: y! }] });
  const h = (await page.getByRole('button', { name: 'Drag “Dawn”' }).boundingBox())!;
  const t = (await page.locator('.cork-card', { hasText: 'Mist' }).boundingBox())!;
  const [x0, y0] = [h.x + h.width / 2, h.y + h.height / 2];
  await touch('touchStart', x0, y0);
  await page.waitForTimeout(50);
  for (let i = 1; i <= 20; i++) {
    await touch('touchMove', x0, y0 + ((t.y + t.height / 2 - y0) * i) / 20);
    await page.waitForTimeout(20);
  }
  await touch('touchEnd');
  await expect.poll(() => titles(page, 'River')).toEqual(['Mist', 'Dawn', 'Ford']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  await context.close();
});

test('a drop outside every group moves nothing', async ({ page }) => {
  await bookWithChapters(page);
  const h = (await page.getByRole('button', { name: 'Drag “Dawn”' }).boundingBox())!;
  const top = (await page.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 }).boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + 20, h.y + 20, { steps: 4 });
  await page.mouse.move(top.x + 10, top.y + top.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await titles(page, 'River')).toEqual(['Dawn', 'Mist', 'Ford']);
  await expect(page.getByRole('status', { name: 'Corkboard changes' })).toHaveText('');
});

test('a touch drag held at the screen edge scrolls gently', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await bookWithChapters(page);
  await page.getByRole('button', { name: 'Drag “Dawn”' }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const cdp = await context.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x!, y: y! }] });
  const h = (await page.getByRole('button', { name: 'Drag “Dawn”' }).boundingBox())!;
  const x = h.x + h.width / 2;
  await touch('touchStart', x, h.y + h.height / 2);
  await page.waitForTimeout(50);
  for (let y = h.y + 30; y < 790; y += 40) {
    await touch('touchMove', x, y);
    await page.waitForTimeout(15);
  }
  const before = await page.evaluate(() => window.scrollY);
  await touch('touchMove', x, 795);
  await page.waitForTimeout(500);
  const moved = (await page.evaluate(() => window.scrollY)) - before;
  await touch('touchEnd');
  expect(moved).toBeLessThan(400);
  await context.close();
});

for (const [name, width] of [['1280', 1280], ['390', 390]] as const) {
  test(`the Move… menu works with the keyboard alone at ${name} px`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await context.newPage();
    await bookWithChapters(page);
    await page.getByRole('button', { name: 'Move… Dawn' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Move down' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Move… Dawn' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Move to Chapter 2 · Town' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Move to Chapter 3 · Hills' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect.poll(() => titles(page, 'Town')).toEqual(['Market', 'Inn', 'Dawn']);
    await expect(page.getByRole('button', { name: 'Move… Dawn' })).toBeFocused();
    // Tab past the last item closes the menu.
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Move up' })).toHaveCount(0);
    await context.close();
  });
}
