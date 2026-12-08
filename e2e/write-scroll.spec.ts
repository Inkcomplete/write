// The Write page on a wide screen (owner's request): the page itself does not scroll; the header stays
// at the top and each of the three columns is its own scroll area. The text scrolls in the middle
// column, the binder and the scene card on their own. At phone width the page scrolls as one, as before.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { binder, newBook, sideways, waitStored } from './helpers/writing';

const text = (page: Page) => page.getByLabel('Scene text');
const middle = (page: Page) => page.locator('main.editor-pane');
const scrollTop = (el: Locator) => el.evaluate((e) => e.scrollTop);
const documentScrolls = (page: Page) =>
  page.evaluate(() => ({ y: window.scrollY, over: document.documentElement.scrollHeight - document.documentElement.clientHeight }));

/** A scene long enough to overflow any of the screens here: sixty paragraphs, typed at once. */
async function longScene(page: Page, title: string, small = false) {
  // At phone width the binder folds away behind its button, and the scene card (with the title) too.
  if (small) await page.getByRole('button', { name: 'Binder', exact: true }).click();
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  if (!small) await page.getByLabel('Scene title').fill(title);
  await text(page).click();
  for (let i = 1; i <= 60; i++) {
    await page.keyboard.insertText(`Paragraph ${i}: the river dropped in the night and the boats sat on the mud until morning.`);
    if (i < 60) await page.keyboard.press('Enter');
  }
  await waitStored(page, 'Paragraph 60:');
}

/** Whether the caret's line is inside the middle column's visible box (and inside the window). */
function caretInView(page: Page): Promise<boolean> {
  return text(page).evaluate((el) => {
    const range = window.getSelection()!.getRangeAt(0).cloneRange();
    range.collapse(false);
    let rect = range.getBoundingClientRect();
    if (rect.height === 0) rect = (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement!).getBoundingClientRect();
    const box = el.closest('.editor-pane')!.getBoundingClientRect();
    const top = Math.max(0, box.top);
    const bottom = Math.min(window.innerHeight, box.bottom);
    return rect.top >= top - 1 && rect.bottom <= bottom + 1;
  });
}

test.describe('at 1280 × 720', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('a long scene scrolls in the middle column only: the header, the binder and the scene card stay', async ({ page }) => {
    await newBook(page, 'The Long Night');
    await longScene(page, 'Dawn');
    const pane = middle(page);
    await expect.poll(() => pane.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);

    // The wheel over the text scrolls the middle column to its end, never the page.
    await page.keyboard.press('Control+Home');
    await pane.evaluate((e) => (e.scrollTop = 0));
    const box = (await pane.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 20000);
    await expect.poll(() => pane.evaluate((e) => Math.abs(e.scrollHeight - e.clientHeight - e.scrollTop) <= 1)).toBe(true);
    await expect.poll(() => documentScrolls(page)).toEqual({ y: 0, over: 0 });
    await expect(page.locator('.topbar')).toBeInViewport({ ratio: 1 });
    await expect(binder(page).getByRole('link', { name: 'Book details' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('tab', { name: 'Scene card' })).toBeInViewport({ ratio: 1 });

    // Typing at the end of the scene keeps the caret in view, from the top of the column.
    await pane.evaluate((e) => (e.scrollTop = 0));
    await text(page).click({ position: { x: 20, y: 10 } });
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('The tide came back.');
    await expect.poll(() => caretInView(page)).toBe(true);
    await expect.poll(() => scrollTop(pane)).toBeGreaterThan(0);
    // PageUp with the focus in the text scrolls the text, not the page. (Chromium's first PageUp from the
    // last line moves the caret up a page and brings it into view; the second scrolls a page back, as it
    // always did when the page scrolled.)
    const max = await pane.evaluate((e) => e.scrollHeight - e.clientHeight);
    await expect.poll(() => scrollTop(pane)).toBeGreaterThan(max - 200);
    await page.keyboard.press('PageUp');
    await page.keyboard.press('PageUp');
    await expect.poll(() => scrollTop(pane)).toBeLessThan(max - 300);
    expect((await documentScrolls(page)).y).toBe(0);
  });

  test('a long binder scrolls on its own and its foot links can be reached', async ({ page }) => {
    await newBook(page, 'Many Scenes');
    for (let i = 1; i <= 30; i++) {
      const before = page.url();
      await page.getByRole('button', { name: 'Add scene' }).click();
      await expect(page).not.toHaveURL(before);
    }
    const nav = binder(page);
    await expect.poll(() => nav.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
    const pane = middle(page);
    const paneBefore = await scrollTop(pane);

    const box = (await nav.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 20000);
    await expect.poll(() => nav.evaluate((e) => Math.abs(e.scrollHeight - e.clientHeight - e.scrollTop) <= 1)).toBe(true);
    await expect(nav.getByRole('link', { name: /^Trash/ })).toBeInViewport({ ratio: 1 });
    await expect(nav.getByRole('link', { name: 'Book details' })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.topbar')).toBeInViewport({ ratio: 1 });
    expect(await scrollTop(pane)).toBe(paneBefore);
    await expect.poll(() => documentScrolls(page)).toEqual({ y: 0, over: 0 });
  });

  test('in focus mode the text still scrolls in its column, the caret line in the middle', async ({ page }) => {
    await newBook(page, 'Focused');
    await longScene(page, 'Dawn');
    await text(page).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Control+Alt+f');
    await expect(page.locator('.book')).toHaveClass(/\bfocus-on\b/);
    await expect(binder(page)).toBeHidden();
    const pane = middle(page);
    for (let i = 1; i <= 5; i++) {
      await page.keyboard.press('Enter');
      await page.keyboard.type(`More ${i}.`);
    }
    await expect.poll(() => caretInView(page)).toBe(true);
    await expect.poll(() => scrollTop(pane)).toBeGreaterThan(0);
    expect((await documentScrolls(page)).y).toBe(0);
    // The caret line sits in the middle of the column (typewriter scrolling), within a line.
    const offset = await text(page).evaluate((el) => {
      const range = window.getSelection()!.getRangeAt(0).cloneRange();
      range.collapse(false);
      let rect = range.getBoundingClientRect();
      if (rect.height === 0) rect = (range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement!).getBoundingClientRect();
      const box = el.closest('.editor-pane')!.getBoundingClientRect();
      return Math.abs(rect.top + rect.height / 2 - (box.top + box.height / 2)) / parseFloat(getComputedStyle(el).lineHeight);
    });
    expect(offset).toBeLessThanOrEqual(1);
  });
});

test.describe('at 390 × 844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the page scrolls as one, as before, with no sideways scroll', async ({ page }) => {
    await newBook(page, 'Small Screen');
    await longScene(page, 'Dawn', true);
    const pane = middle(page);
    expect(await pane.evaluate((e) => getComputedStyle(e).overflowY)).toBe('visible');
    expect((await documentScrolls(page)).over).toBeGreaterThan(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    expect(await scrollTop(pane)).toBe(0);
    expect(await sideways(page)).toBe(false);
  });
});
