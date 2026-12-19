// The book header (step 6b): the five tools are its main controls; on the right only the save status
// (a link to Storage) and Settings. Export and Import are in the Write view's left column.
import { expect, test, type Page } from '@playwright/test';

const shots = process.env.SHOTS_DIR;
test.use({ deviceScaleFactor: 2, colorScheme: 'dark' });

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** The page scrolls sideways when its content is wider than the window. */
const sideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

/** How far apart, top to bottom, the middles of the header's parts are: small when they share one row. */
async function spread(page: Page): Promise<number> {
  const middles = await page.locator('.topbar > *').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return r.top + r.height / 2;
    }),
  );
  return Math.max(...middles) - Math.min(...middles);
}

test('the header: five tools, then the save status and Settings; one row on a desktop, no sideways scroll on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newBook(page, 'The Salt Road');
  const header = page.getByRole('banner');
  const views = header.getByRole('navigation', { name: 'Views' });
  await expect(views.getByRole('link')).toHaveText(['Write', 'Make a Scene · corkboard', 'Plotris · storylines', 'Rule the World · world building', 'Procrastinote · notes']);
  await expect(views.getByRole('link', { name: 'Write' })).toHaveAttribute('aria-current', 'page');
  await expect(header.getByRole('button', { name: 'Export (save a copy)' })).toHaveCount(0);
  await expect(header.getByLabel('Import a manuscript')).toHaveCount(0);
  await expect(header.getByRole('link', { name: 'Storage', exact: true })).toHaveCount(0);
  // (The place the "Not signed in" warning is read out from is always there, and empty until then.)
  await expect(header.locator('.topbar-actions > :not(:empty)')).toHaveText(['Saved on this device', 'Settings']);
  await expect(header.locator('.topbar-actions > :empty')).toHaveAttribute('aria-live', 'polite');
  expect(await spread(page)).toBeLessThan(8); // one row

  // The tools are reached with the keyboard, in order, and keep their routes.
  await views.getByRole('link', { name: 'Write' }).focus();
  await page.keyboard.press('Tab');
  await expect(views.getByRole('link', { name: /Make a Scene/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/corkboard$/);
  await expect(views.getByRole('link', { name: /Make a Scene/ })).toHaveAttribute('aria-current', 'page');
  if (shots) await page.screenshot({ path: `${shots}/header-1280-corkboard.png`, clip: { x: 0, y: 0, width: 1280, height: 120 } });
  await views.getByRole('link', { name: 'Write' }).click();

  // Export and Import: in the left column, under Sideworld.
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await expect(binder.getByRole('button', { name: 'Export (save a copy)', exact: true })).toBeVisible();
  await expect(binder.getByText('Import a manuscript')).toBeVisible();
  if (shots) {
    await page.screenshot({ path: `${shots}/header-1280.png`, clip: { x: 0, y: 0, width: 1280, height: 120 } });
    await page.screenshot({ path: `${shots}/write-1280.png` });
  }

  for (const width of [768, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await sideScroll(page), `${width}`).toBe(false);
    // Every tab's words lie inside its tab (a name that cannot wrap must not run under its neighbour).
    const spilt = await views.evaluate((nav) =>
      [...nav.querySelectorAll('a')].flatMap((a) => {
        // The words shown: text not inside the visually hidden plain word (a 1 px box).
        const rects: DOMRect[] = [];
        const walk = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          let hidden = false;
          for (let e = n.parentElement; e && e !== a; e = e.parentElement) hidden ||= e.getBoundingClientRect().width <= 1;
          if (!n.textContent!.trim() || hidden) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          rects.push(...range.getClientRects());
        }
        const text = { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) };
        const tab = a.getBoundingClientRect();
        return text.left < tab.left - 0.5 || text.right > tab.right + 0.5 ? [`${a.textContent}: ${text.left}–${text.right} in ${tab.left}–${tab.right}`] : [];
      }),
    );
    expect(spilt, `${width}`).toEqual([]);
    for (const part of [views.getByRole('link', { name: 'Write' }), views.getByRole('link', { name: /Procrastinote/ }), header.locator('a.topbar-status'), header.getByRole('link', { name: 'Settings' })]) {
      await expect(part, `${width}`).toBeInViewport({ ratio: 1 });
    }
    // Every tab can be reached: in sight, or brought into sight when it takes focus.
    for (const link of await views.getByRole('link').all()) {
      await link.focus();
      await expect(link, `${width}`).toBeInViewport({ ratio: 1 });
    }
    await views.getByRole('link', { name: 'Write' }).focus();
    if (shots) await page.screenshot({ path: `${shots}/header-${width}.png`, clip: { x: 0, y: 0, width, height: 200 } });
  }
});

test('Storage is reached from the save status and from Settings; both lead back to the book', async ({ page }) => {
  await newBook(page, 'Weir');
  const header = page.getByRole('banner');
  await header.getByRole('link', { name: 'Saved on this device' }).click();
  await expect(page).toHaveURL(/\/storage$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await expect(page.getByRole('navigation', { name: 'Binder' })).toBeVisible();

  await header.getByRole('link', { name: 'Settings' }).click();
  const storage = page.getByRole('region', { name: 'Storage', exact: true });
  await storage.getByRole('link', { name: 'Where this book is kept' }).click();
  await expect(page).toHaveURL(/\/storage$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await expect(page.getByRole('navigation', { name: 'Binder' })).toBeVisible();
});

// The six foot links of the Write left column (Sharing added in step 11, preflight F2) and the Wordict link under them (owner, 8 Dec): each has an icon of one size, their
// texts start at the same place, and none of them wraps, on a desktop and on a phone, light and dark.
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`the foot links line up and stay on one line: ${width} px, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      await newBook(page, 'The Salt Road');
      if (width < 600) await page.getByRole('button', { name: 'Binder', exact: true }).click();
      const foot = page.locator('.binder-files');
      await expect(foot.getByRole('button', { name: 'Export (save a copy)' })).toBeVisible();
      // The Wordict link sits under the five, outside `.binder-files`: it lines up with them all the same.
      const all = await foot.evaluate((el) => {
        const wordict = el.parentElement!.querySelector<HTMLElement>('.binder-wordict > a.binder-trash-link');
        const controls = [...el.querySelectorAll<HTMLElement>('.binder-trash-link, .export-menu > button, label.file-button'), ...(wordict ? [wordict] : [])];
        return controls.map((control) => {
          const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          range.selectNodeContents(walker.nextNode()!);
          const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
          return {
            text: control.textContent,
            height: Math.round(control.getBoundingClientRect().height),
            textLeft: Math.round(range.getBoundingClientRect().left - control.getBoundingClientRect().left),
            lines: lines.size,
            colour: getComputedStyle(control).color,
            iconColour: control.querySelector('svg') ? getComputedStyle(control.querySelector('svg')!).color : null,
          };
        });
      });
      expect(all.map((r) => r.text)).toEqual(['Book details', 'Find and replace', 'Export (save a copy)', 'Import a manuscript', 'Sharing', 'Trash', 'Wordict · progress']);
      const rows = all;
      for (const row of rows) {
        expect(row.lines, row.text ?? '').toBe(1);
        expect(row.height, row.text ?? '').toBe(rows[0].height);
        expect(row.textLeft, row.text ?? '').toBe(rows[0].textLeft);
        if (row.iconColour) expect(row.iconColour).toBe(row.colour);
      }
      expect(await sideScroll(page)).toBe(false);
      if (shots) await foot.screenshot({ path: `${shots}/foot-links-${width}-${scheme}.png` });
    });
  }
}
