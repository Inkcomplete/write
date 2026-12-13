// Rule the World's Board with a mouse, a wheel and a finger (Task 6): a card dragged and its new
// place stored; two dragged together; a box round three; pan, Ctrl+wheel zoom and Fit; a card made
// by double-clicking; an area drawn round two cards, listed so in the Outline; the view kept over a
// reload; a phone opening in Outline whose Board still drags by touch; and a board of 300 cards and
// 500 lines where a card dragged across ends where it was dropped.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrastIn, openWorld, seedWorld, showBoard, showOutline, storedPlace, worldFiles } from './helpers/world';
import { storedFiles } from './helpers/writing';

const MAGIC = 'aaaaaaaaaaa1';
const id = (n: number) => `c${String(n).padStart(11, '0')}`;

/** The middle of an element on the screen. */
async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drags with the mouse from `from` by (dx, dy), in steps, holding Shift when asked. */
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number, shift = false) {
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
}

const card = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^${title}\\.`) });
const readout = (page: Page) => page.locator('.world-zoom-readout');
/** The board's eased move is over: the surface is drawn where its style puts it. */
const settled = (page: Page) =>
  page.locator('.world-surface').evaluate((el: HTMLElement) => {
    const [want, shown] = [new DOMMatrix(el.style.transform), new DOMMatrix(getComputedStyle(el).transform)];
    return [want.a - shown.a, want.e - shown.e, want.f - shown.f].every((d) => Math.abs(d) < 0.01);
  });

async function seedFive(page: Page) {
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [{ id: MAGIC, name: 'Magic' }],
      [
        { id: id(1), title: 'Devourers', board: MAGIC, x: 80, y: 80, body: 'They eat *salt*.' },
        { id: id(2), title: 'Salt', board: MAGIC, x: 400, y: 80 },
        { id: id(3), title: 'Iron', board: MAGIC, x: 80, y: 400 },
        { id: id(4), title: 'Tide', board: MAGIC, x: 400, y: 400 },
        { id: id(5), title: 'Far', board: MAGIC, x: 1400, y: 900 },
        { id: id(6), title: 'Ember', board: MAGIC, x: 720, y: 80 },
      ],
    ),
  );
  await openWorld(page);
  return showBoard(page, 'Magic');
}

test('cards are dragged alone and together, and a box selects', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedFive(page);

  // One card, dragged.
  await drag(page, await middle(card(page, 'Devourers')), 60, 40);
  await expect.poll(() => storedPlace(page, id(1))).toEqual({ x: 140, y: 120 });
  await expect(page.getByRole('status').filter({ hasText: '“Devourers” moved.' })).toBeVisible();

  // Shift+click a second; both move together.
  await page.keyboard.down('Shift');
  await card(page, 'Salt').click();
  await page.keyboard.up('Shift');
  await expect(card(page, 'Devourers')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Salt')).toHaveAttribute('aria-pressed', 'true');
  await drag(page, await middle(card(page, 'Salt')), 20, 100);
  await expect.poll(() => storedPlace(page, id(1))).toEqual({ x: 160, y: 220 });
  await expect.poll(() => storedPlace(page, id(2))).toEqual({ x: 420, y: 180 });
  await expect(page.getByRole('status').filter({ hasText: '2 cards moved.' })).toBeVisible();

  // Shift+drag a box on empty board round the top three: Devourers, Salt and Ember.
  const view = page.getByRole('region', { name: 'Board Magic' });
  const box = (await view.boundingBox())!;
  await drag(page, { x: box.x + 40, y: box.y + 40 }, 1020, 290, true);
  for (const [title, on] of [['Devourers', 'true'], ['Salt', 'true'], ['Ember', 'true'], ['Iron', 'false'], ['Tide', 'false']] as const) {
    await expect(card(page, title)).toHaveAttribute('aria-pressed', on);
  }
  await expect(page.getByText('3 cards selected')).toBeVisible();

  // Undo puts the last move back.
  await view.focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
  await expect.poll(() => storedPlace(page, id(1))).toEqual({ x: 140, y: 120 });

  // Its words read well in both themes.
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await lowContrastIn(page, '.world-board'), scheme).toEqual([]);
  }
});

test('pan, Ctrl+wheel zoom, Fit, a double-click card and a drawn area; the view is kept over a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const view = await seedFive(page);
  const box = (await view.boundingBox())!;

  // Pan by dragging empty board: every card moves with it.
  const before = await middle(card(page, 'Devourers'));
  await drag(page, { x: box.x + box.width - 60, y: box.y + box.height - 40 }, -100, -50);
  await expect.poll(async () => (await middle(card(page, 'Devourers'))).x).toBeCloseTo(before.x - 100, 0);

  // Ctrl+wheel zooms about the pointer.
  await page.mouse.move(box.x + 300, box.y + 300);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Control');
  await expect.poll(async () => readout(page).textContent()).not.toBe('100%');

  // Fit: every card is inside the viewport.
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  for (const title of ['Devourers', 'Salt', 'Iron', 'Tide', 'Far', 'Ember']) {
    await expect
      .poll(async () => {
        const c = (await card(page, title).boundingBox())!;
        return c.x >= box.x && c.y >= box.y && c.x + c.width <= box.x + box.width && c.y + c.height <= box.y + box.height;
      }, { message: `${title} is inside the viewport` })
      .toBe(true);
  }
  let zoom = await readout(page).textContent();

  // A double-click on empty board makes a card there, its title selected in the panel.
  const far = (await card(page, 'Far').boundingBox())!;
  await page.mouse.dblclick(far.x - 160, far.y + far.height / 2);
  const panel = page.getByRole('region', { name: 'Card' });
  await expect(panel.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.type('Harbour');
  await expect.poll(async () => (await storedFiles(page)).some((f) => f.path.endsWith('.md') && f.text.includes('title: Harbour'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(card(page, 'Harbour')).toBeFocused();

  // Opening Harbour brought it into sight beside the panel; Fit shows everything again (once it has settled).
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect.poll(() => settled(page)).toBe(true);
  zoom = await readout(page).textContent();

  // Area, then a drag round Iron and Tide draws an area; the Outline lists them under it.
  await page.getByRole('button', { name: 'Area', exact: true }).click();
  const iron = (await card(page, 'Iron').boundingBox())!;
  const tide = (await card(page, 'Tide').boundingBox())!;
  await drag(page, { x: iron.x - 20, y: iron.y - 40 }, tide.x + tide.width + 20 - (iron.x - 20), tide.y + tide.height + 20 - (iron.y - 40));
  const name = page.getByRole('textbox', { name: 'Name of the area' });
  await expect(name).toBeFocused();
  await page.keyboard.type('Places');
  await page.keyboard.press('Enter');
  await expect(card(page, 'Iron')).toHaveAccessibleName('Iron. Idea. In the area Places. No connections.');

  // Reload: the same zoom, the same place on the screen (once the view on screen is the one kept).
  // Measured from the viewport's corner: the status line above it is empty after a reload.
  const inView = async () => {
    const [c, v] = [await middle(card(page, 'Far')), (await page.getByRole('region', { name: 'Board Magic' }).boundingBox())!];
    return { x: c.x - v.x, y: c.y - v.y };
  };
  await expect.poll(() => settled(page)).toBe(true);
  const at = await inView();
  await expect
    .poll(() =>
      page.evaluate((board) => {
        const kept = Object.entries(localStorage).find(([k]) => k.startsWith('inkcomplete.world.view.'))?.[1];
        const v = kept ? (JSON.parse(kept) as { boards: Record<string, { x: number; y: number; zoom: number }> }).boards[board] : null;
        const shown = (document.querySelector<HTMLElement>('.world-surface')!.style.transform.match(/-?\d[\d.e+-]*/g) ?? []).map(Number);
        return !!v && [v.x, v.y, v.zoom].every((n, i) => Math.abs(n - shown[i]!) < 0.01);
      }, MAGIC),
    )
    .toBe(true);
  await page.reload();
  await showBoard(page, 'Magic');
  await expect(readout(page)).toHaveText(zoom!);
  await expect.poll(async () => (await inView()).x).toBeCloseTo(at.x, 0);
  await expect.poll(async () => (await inView()).y).toBeCloseTo(at.y, 0);

  await showOutline(page);
  const places = page.getByRole('region', { name: 'Outline' }).getByRole('region', { name: 'Places' });
  await expect(places.getByRole('button', { name: /^Iron/ })).toBeVisible();
  await expect(places.getByRole('button', { name: /^Tide/ })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test('the tab opens in Outline, and the Board drags a card by touch', async ({ page }) => {
    await seedWorld(page, 'Salt Road', worldFiles([{ id: MAGIC, name: 'Magic' }], [{ id: id(1), title: 'Devourers', board: MAGIC, x: 40, y: 40 }]));
    await openWorld(page);
    await expect(page.getByRole('region', { name: 'Outline' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Outline' })).toHaveAttribute('aria-pressed', 'true');
    await showBoard(page, 'Magic');
    const from = await middle(card(page, 'Devourers'));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + 10 * i, y: from.y + 15 * i }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => storedPlace(page, id(1))).toEqual({ x: 100, y: 130 });
  });
});

test('a board of 300 cards and 500 lines: a card dragged across ends where it was dropped', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const cards = Array.from({ length: 300 }, (_, i) => ({
    id: id(i),
    title: `Card ${i}`,
    board: MAGIC,
    x: 80 + (i % 20) * 300,
    y: 80 + Math.floor(i / 20) * 280,
    body: `Card ${i} holds a few words of its own, so the board has something to draw.`,
    // 500 lines: each card to the next, and the first 200 to the card 20 on.
    to: [...(i < 299 ? [id(i + 1)] : []), ...(i < 201 && i + 20 < 300 ? [id(i + 20)] : [])],
  }));
  expect(cards.reduce((n, c) => n + c.to.length, 0)).toBe(500);
  await seedWorld(page, 'Big World', worldFiles([{ id: MAGIC, name: 'Magic' }], cards));
  await openWorld(page);
  const view = await showBoard(page, 'Magic');
  await expect(page.getByRole('list', { name: 'Cards on the board Magic' }).getByRole('button')).toHaveCount(300);

  // Card 0 dragged across the board, through many frames.
  const from = await middle(card(page, 'Card 0'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 700, from.y + 450, { steps: 60 });
  await page.mouse.up();
  await expect.poll(() => storedPlace(page, id(0))).toEqual({ x: 780, y: 530 });
  const dropped = await middle(card(page, 'Card 0'));
  expect(Math.abs(dropped.x - (from.x + 700))).toBeLessThan(1);
  expect(Math.abs(dropped.y - (from.y + 450))).toBeLessThan(1);

  // And a pan: the card goes with the board.
  const box = (await view.boundingBox())!;
  await drag(page, { x: box.x + 40, y: box.y + box.height - 30 }, 200, -100);
  await expect.poll(async () => (await middle(card(page, 'Card 0'))).x).toBeCloseTo(dropped.x + 200, 0);
  expect(await storedPlace(page, id(0))).toEqual({ x: 780, y: 530 });
});
