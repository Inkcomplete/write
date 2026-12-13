// Lines on Rule the World's Board (Task 7): one drawn from a card's handle to another and given a
// label; a selected card dims what it does not touch; a line across boards made with Link to… shows
// as a tag that takes the writer to the other card; a line to a card in the trash goes, and comes
// back with the card from the Trash screen.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { lowContrastIn, openWorld, seedWorld, showBoard, worldFiles } from './helpers/world';
import { storedFiles } from './helpers/writing';

const MAGIC = 'aaaaaaaaaaa1';
const MULTI = 'aaaaaaaaaaa2';
const DEV = 'c00000000001';
const SALT = 'c00000000002';
const TIDE = 'c00000000003';
const EMPTY = 'c00000000004';

const card = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^${title}\\.`) });
const item = (page: Page, id: string) => page.locator(`[data-world-card-item="${id}"]`);

async function middle(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The stored lines leaving a card: target id → label (removed lines left out). */
async function storedLines(page: Page, id: string): Promise<Record<string, string>> {
  const f = (await storedFiles(page)).find((x) => x.path === `world/${id}.place.json`);
  const lines = f ? (JSON.parse(f.text) as { lines: Record<string, { label: string; gone: boolean }> }).lines : {};
  return Object.fromEntries(Object.entries(lines).filter(([, l]) => !l.gone).map(([to, l]) => [to, l.label]));
}

test('a line drawn from the handle, labelled; what a card touches; a tag across boards; a line to a trashed card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [
        { id: MAGIC, name: 'Magic' },
        { id: MULTI, name: 'Multiverse' },
      ],
      [
        { id: DEV, title: 'Devourers', board: MAGIC, x: 80, y: 80 },
        { id: SALT, title: 'Salt', board: MAGIC, x: 520, y: 80 },
        { id: TIDE, title: 'Tide', board: MAGIC, x: 80, y: 420 },
        { id: EMPTY, title: 'The Emptiness', board: MULTI, x: 300, y: 200 },
      ],
    ),
  );
  await openWorld(page);
  await showBoard(page, 'Magic');

  // Drag from Devourers' handle to Salt.
  await card(page, 'Devourers').hover();
  const handle = page.locator(`[data-world-handle="${DEV}"]`);
  await expect(handle).toBeVisible();
  const from = await middle(handle);
  const to = await middle(card(page, 'Salt'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole('status').filter({ hasText: 'Linked “Devourers” to “Salt”.' })).toBeVisible();
  const label = page.getByRole('textbox', { name: 'Label of the line' });
  await expect(label).toBeFocused();
  await page.keyboard.type('feeds');
  await page.keyboard.press('Enter');
  await expect(page.locator('.world-line-chip').filter({ hasText: 'feeds' })).toBeVisible();
  await expect.poll(() => storedLines(page, DEV)).toEqual({ [SALT]: 'feeds' });
  // The label (and later the tags) read well in both themes.
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await lowContrastIn(page, '.world-board'), scheme).toEqual([]);
  }

  // Devourers selected: its panel says the line; Tide, untouched, is dimmed; Salt is not.
  await card(page, 'Devourers').click();
  const panel = page.getByRole('region', { name: 'Card' });
  await expect(panel.getByRole('button', { name: 'feeds → Salt' })).toBeVisible();
  await expect(item(page, TIDE)).toHaveClass(/\bdim\b/);
  await expect(item(page, SALT)).not.toHaveClass(/\bdim\b/);

  // Across boards with Link to…: a tag at Devourers' edge takes the writer there.
  await panel.getByRole('button', { name: 'Link to…' }).click();
  const link = page.getByRole('dialog', { name: 'Link “Devourers” to…' });
  await page.keyboard.type('empt');
  await link.getByRole('radio', { name: 'The Emptiness · Multiverse' }).check();
  await link.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Linked “Devourers” to “The Emptiness”.' })).toBeVisible();
  const tag = page.getByRole('region', { name: 'Board Magic' }).getByRole('button', { name: '→ The Emptiness · Multiverse' });
  await expect(tag).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await lowContrastIn(page, '.world-line-layer'), scheme).toEqual([]);
  }
  await tag.click();
  await expect(page.getByRole('region', { name: 'Board Multiverse' })).toBeVisible();
  await expect(card(page, 'The Emptiness')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'The Emptiness')).toBeFocused();
  await expect(card(page, 'The Emptiness')).toBeInViewport();
  await expect(page.getByRole('region', { name: 'Board Multiverse' }).getByRole('button', { name: '← Devourers · Magic' })).toBeVisible();

  // Salt to the trash: its line goes. Restored from the Trash screen, it is back.
  await page.getByRole('navigation', { name: 'Boards' }).getByRole('button', { name: 'Magic', exact: true }).click();
  await showBoard(page, 'Magic');
  // With the column of boards and the panel beside it, Salt may be out of sight: Fit shows every card.
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await card(page, 'Salt').click();
  await panel.getByRole('button', { name: 'Move to trash' }).click();
  await expect(page.locator(`[data-line="${DEV}>${SALT}"]`)).toHaveCount(0);
  await expect(page.locator('.world-line-chip').filter({ hasText: 'feeds' })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Write' }).click();
  await page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: /^Trash( · \d+)?$/ }).click();
  const trash = page.getByRole('region', { name: 'Trash', exact: true });
  await trash.getByRole('button', { name: 'Restore Salt' }).click();
  await trash.getByRole('link', { name: 'Open it' }).click();
  await showBoard(page, 'Magic');
  await expect(page.locator(`[data-line="${DEV}>${SALT}"]`)).toHaveCount(1);
  await expect(page.locator('.world-line-chip').filter({ hasText: 'feeds' })).toBeVisible();
});

test('a focused tag is drawn above the card beside it, and cards come before tags in Tab order', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [
        { id: MAGIC, name: 'Magic' },
        { id: MULTI, name: 'Multiverse' },
      ],
      [
        // The 300 px pitch of a grid: the tag at Devourers' right edge reaches over Salt.
        { id: DEV, title: 'Devourers', board: MAGIC, x: 80, y: 80, to: [{ id: EMPTY, label: 'feeds' }] },
        { id: SALT, title: 'Salt', board: MAGIC, x: 380, y: 80 },
        { id: TIDE, title: 'Tide', board: MAGIC, x: 680, y: 80 },
        { id: EMPTY, title: 'The Emptiness', board: MULTI, x: 300, y: 200 },
      ],
    ),
  );
  await openWorld(page);
  await showBoard(page, 'Magic');
  const tag = page.locator(`[data-tag="${DEV}>${EMPTY}"]`);
  await expect(tag).toBeVisible();
  const onTop = () =>
    tag.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width * 0.75, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    });
  await tag.focus();
  await expect.poll(onTop).toBe(true);
  // Cards first, then the tags, in the order of the page (and so of Tab).
  const after = await tag.evaluate((el) => [...document.querySelectorAll('[data-world-card]')].every((c) => !!(c.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)));
  expect(after).toBe(true);

});

test('a dimmed card or tag shows in full while it has focus', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [
        { id: MAGIC, name: 'Magic' },
        { id: MULTI, name: 'Multiverse' },
      ],
      [
        { id: DEV, title: 'Devourers', board: MAGIC, x: 80, y: 80, to: [{ id: EMPTY, label: 'feeds' }] },
        { id: TIDE, title: 'Tide', board: MAGIC, x: 680, y: 80 },
        { id: EMPTY, title: 'The Emptiness', board: MULTI, x: 300, y: 200 },
      ],
    ),
  );
  await openWorld(page);
  await showBoard(page, 'Magic');
  const tag = page.locator(`[data-tag="${DEV}>${EMPTY}"]`);
  await expect(tag).toBeVisible();
  // Tide selected: Devourers and its tag are dimmed, but not while focused.
  await card(page, 'Tide').click();
  await expect(item(page, DEV)).toHaveClass(/\bdim\b/);
  const opacity = (l: Locator) => l.evaluate((el) => getComputedStyle(el).opacity);
  await card(page, 'Devourers').focus();
  await expect.poll(() => opacity(item(page, DEV))).toBe('1');
  const tagSpan = page.locator(`[data-tag-at="${DEV}>${EMPTY}"]`);
  await expect(tagSpan).toHaveClass(/\bdim\b/);
  await tag.focus();
  await expect.poll(() => opacity(tagSpan)).toBe('1');
  await expect.poll(() => opacity(item(page, DEV))).toBe('0.35');
});

test('Fit pressed while the board is still easing to a new zoom fits as it does at rest, tags and all', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [
        { id: MAGIC, name: 'Magic' },
        { id: MULTI, name: 'Multiverse' },
      ],
      [
        { id: DEV, title: 'Devourers', board: MAGIC, x: 80, y: 80, to: [{ id: EMPTY, label: 'feeds a long hunger across the sea' }] },
        { id: SALT, title: 'Salt', board: MAGIC, x: 400, y: 600 },
        { id: EMPTY, title: 'The Emptiness', board: MULTI, x: 300, y: 200 },
      ],
    ),
  );
  await openWorld(page);
  const viewport = await showBoard(page, 'Magic');
  await expect(page.locator(`[data-tag="${DEV}>${EMPTY}"]`)).toBeVisible();
  const surface = page.locator('.world-surface');
  const style = () => surface.evaluate((el: HTMLElement) => el.style.transform);
  const settled = () =>
    surface.evaluate((el: HTMLElement) => {
      const [want, shown] = [new DOMMatrix(el.style.transform), new DOMMatrix(getComputedStyle(el).transform)];
      return [want.a - shown.a, want.e - shown.e, want.f - shown.f].every((d) => Math.abs(d) < 0.01);
    });
  const fit = viewport.page().getByRole('button', { name: 'Fit' });
  await fit.click();
  await expect.poll(settled).toBe(true);
  const atRest = await style();
  // Zoom out twice and press Fit while the surface is still on its way.
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await fit.click();
  await expect.poll(settled).toBe(true);
  expect(await style()).toBe(atRest);
});

/** A line's route on the screen: its corners (the control points of its curves) between its two ends. */
const routeOf = (page: Page, key: string) =>
  page.locator(`[data-line="${key}"] .world-line-hit`).evaluate((el: SVGPathElement) => {
    const cmds = (el.getAttribute('d') ?? '').match(/[MLQ][^MLQ]*/g)!.map((c) => ({ c: c[0], n: c.slice(1).trim().split(/[ ,]+/).map(Number) }));
    const pts = cmds.flatMap((cmd, i) => (cmd.c === 'M' || cmd.c === 'Q' || (cmd.c === 'L' && cmds[i + 1]?.c !== 'Q') ? [cmd.n.slice(0, 2) as [number, number]] : []));
    const m = el.getScreenCTM()!;
    return pts.map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
  });

test('a line between cards placed diagonally bends at rounded corners, and runs straight once they are level', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [{ id: MAGIC, name: 'Magic' }],
      [
        { id: DEV, title: 'Devourers', board: MAGIC, x: 80, y: 80 },
        { id: SALT, title: 'Salt', board: MAGIC, x: 620, y: 420 },
      ],
    ),
  );
  await openWorld(page);
  await showBoard(page, 'Magic');
  await card(page, 'Devourers').hover();
  const from = await middle(page.locator(`[data-world-handle="${DEV}"]`));
  const to = await middle(card(page, 'Salt'));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole('textbox', { name: 'Label of the line' })).toBeFocused();
  await page.keyboard.press('Escape');
  const key = `${DEV}>${SALT}`;
  // Diagonal: more than one segment, each across or down.
  await expect.poll(async () => (await routeOf(page, key)).length - 1).toBeGreaterThan(1);
  const bent = await routeOf(page, key);
  for (let i = 1; i < bent.length; i++) expect(Math.min(Math.abs(bent[i]!.x - bent[i - 1]!.x), Math.abs(bent[i]!.y - bent[i - 1]!.y))).toBeLessThan(0.5);

  // Salt moved up beside Devourers, its top 10 above Devourers' bottom: two short cards nearly level make a Z.
  const dev = (await card(page, 'Devourers').boundingBox())!;
  const salt = (await card(page, 'Salt').boundingBox())!;
  const grab = { x: salt.x + salt.width / 2, y: salt.y + 12 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x, grab.y + (dev.y + dev.height - 10 - salt.y), { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await routeOf(page, key)).length - 1).toBe(3);
  // Clicking the middle of its middle segment selects the line.
  const z = await routeOf(page, key);
  await page.mouse.click((z[1]!.x + z[2]!.x) / 2, (z[1]!.y + z[2]!.y) / 2);
  await expect(page.getByRole('group', { name: 'The line from “Devourers” to “Salt”' })).toBeVisible();

  // Dragged level with Devourers: straight, already while it is being dragged.
  const now = (await card(page, 'Salt').boundingBox())!;
  const hold = { x: now.x + now.width / 2, y: now.y + 12 };
  await page.mouse.move(hold.x, hold.y);
  await page.mouse.down();
  await page.mouse.move(hold.x, hold.y + (dev.y - now.y), { steps: 8 });
  await expect.poll(async () => (await routeOf(page, key)).length - 1).toBe(1);
  await page.mouse.up();
  const straight = await routeOf(page, key);
  expect(straight).toHaveLength(2);
  expect(Math.abs(straight[0]!.y - straight[1]!.y)).toBeLessThan(0.5);
});

test('dragging a card whose neighbour has another line on the same side keeps the two lines at their own points on it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [{ id: MAGIC, name: 'Magic' }],
      [
        { id: DEV, title: 'Devourers', board: MAGIC, x: 80, y: 300, to: [SALT, TIDE] },
        { id: SALT, title: 'Salt', board: MAGIC, x: 620, y: 60 },
        { id: TIDE, title: 'The Tide', board: MAGIC, x: 620, y: 600 },
      ],
    ),
  );
  await openWorld(page);
  await showBoard(page, 'Magic');
  const up = `${DEV}>${SALT}`;
  const down = `${DEV}>${TIDE}`;
  // Both leave Devourers' right side: at the same x, at their own heights, the upper line above.
  const apart = async () => {
    const [a, b] = [(await routeOf(page, up))[0]!, (await routeOf(page, down))[0]!];
    return Math.abs(a.x - b.x) < 0.5 && b.y - a.y >= 6;
  };
  await expect.poll(apart).toBe(true);
  const tide = (await card(page, 'The Tide').boundingBox())!;
  const grab = { x: tide.x + tide.width / 2, y: tide.y + 12 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 60, grab.y + 80, { steps: 8 });
  // Already while it is being dragged...
  expect(await apart()).toBe(true);
  await page.mouse.up();
  // ...and once it is dropped.
  await expect.poll(apart).toBe(true);
  const box = (await card(page, 'Devourers').boundingBox())!;
  expect(Math.abs((await routeOf(page, up))[0]!.x - (box.x + box.width))).toBeLessThan(2);
});
