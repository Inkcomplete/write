import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

// Plotris · storylines: the storyline board end to end (docs/superpowers/specs/2026-12-19-plotris-storylines-design.md).
// Columns are parts of the book, rows are storylines, cards are happenings. Every journey ends with
// a reload, so what is shown is what the book holds.
test.use({ viewport: { width: 1400, height: 900 } });

const MANUSCRIPT = ['# The Storm', '## Night ferry', 'The lamp was dark.', '## Landfall', 'They reached the shore.', '# The Calm', '## Morning', 'Gulls.'].join(
  '\n\n',
);

async function book(page: Page, title = 'The Salt Road', scenes = false) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  if (scenes) {
    await page.getByLabel('Import a manuscript').setInputFiles({ name: 'draft.md', mimeType: 'text/markdown', buffer: Buffer.from(MANUSCRIPT) });
    await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
  }
}

const heading = (page: Page) => page.getByRole('heading', { name: 'Plotris storylines', level: 2 });
const status = (page: Page) => page.getByRole('status', { name: 'Storyline board changes' });
const card = (page: Page, title: string) => page.getByRole('article', { name: title, exact: true });
const cell = (page: Page, storyline: string, column: string) =>
  page.locator('td.sl-cell').filter({ has: page.getByRole('button', { name: `Add a happening to “${storyline}” in “${column}”` }) });
const rows = (page: Page) => page.locator('tbody th[data-storyline] .sl-head-name').allTextContents();
const columns = (page: Page) => page.locator('thead th .sl-head-name').allTextContents();

async function openPlotris(page: Page) {
  await page.getByRole('link', { name: 'Plotris storylines' }).first().click();
  await expect(heading(page)).toBeVisible();
}

/** Presses Enter on a control reached by focus, as a keyboard user would after tabbing to it. */
async function press(target: Locator, key = 'Enter') {
  await target.focus();
  await target.press(key);
}

async function addColumn(page: Page, name: string) {
  await press(page.getByRole('button', { name: 'Add column' }));
  const field = page.getByRole('textbox', { name: 'Column name' });
  await expect(field).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: `Options for the column “${name}”` })).toBeFocused();
}

async function addStoryline(page: Page, name: string) {
  await press(page.getByRole('button', { name: 'Add storyline' }));
  const field = page.getByRole('textbox', { name: 'Storyline name' });
  await expect(field).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: `Options for the storyline “${name}”` })).toBeFocused();
}

async function addHappenings(page: Page, storyline: string, column: string, titles: string[]) {
  await press(page.getByRole('button', { name: `Add a happening to “${storyline}” in “${column}”` }));
  const field = page.getByRole('textbox', { name: 'New happening' });
  await expect(field).toBeFocused();
  for (const t of titles) {
    await page.keyboard.type(t);
    await page.keyboard.press('Enter');
    await expect(card(page, t)).toBeVisible();
    await expect(field).toHaveValue('');
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: `Add a happening to “${storyline}” in “${column}”` })).toBeFocused();
}

async function menuItem(page: Page, happening: string, item: string) {
  await press(page.getByRole('button', { name: `Options for the happening “${happening}”` }));
  const menu = page.getByRole('group', { name: `Happening “${happening}”` });
  await press(menu.getByRole('button', { name: item, exact: true }));
}

/** Puts an old plot grid (plot lines and their notes, from before the storyline board) into the stored book. */
async function seedOldGrid(page: Page, lines: { id: string; title: string; notes: string[] }[]) {
  await page.evaluate(async (lines) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('inkcomplete');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction('files', 'readwrite');
    const files = tx.objectStore('files');
    const rows = await new Promise<{ path: string; text: string }[]>((res, rej) => {
      const r = files.getAll();
      r.onsuccess = () => res(r.result as { path: string; text: string }[]);
      r.onerror = () => rej(r.error);
    });
    const row = rows.find((x) => x.path === 'project.json')!;
    const m = JSON.parse(row.text) as { binder: { type: string; id: string; children?: unknown[] }[]; plotLines: unknown[]; cells: Record<string, string> };
    const scenes: string[] = [];
    const walk = (nodes: { type: string; id: string; children?: unknown[] }[]) => {
      for (const n of nodes) {
        if (n.type === 'scene') scenes.push(n.id);
        if (n.children) walk(n.children as typeof nodes);
      }
    };
    walk(m.binder);
    m.plotLines = lines.map((l) => ({ id: l.id, title: l.title }));
    for (const l of lines) l.notes.forEach((note, i) => note && (m.cells[`${scenes[i]}:${l.id}`] = note));
    files.put({ ...row, text: JSON.stringify(m, null, 2) });
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, lines);
}

test('builds a board from empty with the keyboard only, and a reload keeps it', async ({ page }) => {
  await book(page);
  await press(page.getByRole('link', { name: 'Plotris storylines' }).first());
  await expect(heading(page)).toBeVisible();
  await expect(page.getByText('The plot thickens. Any minute now.')).toBeVisible();

  await addColumn(page, 'Opening');
  await addColumn(page, 'The crossing');
  await addStoryline(page, 'Mira');
  await addStoryline(page, 'Tov');
  await expect.poll(() => columns(page)).toEqual(['Opening', 'The crossing']);
  await expect.poll(() => rows(page)).toEqual(['Mira', 'Tov']);

  await addHappenings(page, 'Mira', 'Opening', ['Leaves home', 'Finds the map']);
  await addHappenings(page, 'Tov', 'The crossing', ['Deserts']);

  // Edit: the title button opens the card; text is saved when leaving the field.
  await press(page.getByRole('button', { name: 'Leaves home', exact: true }));
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Text' })).toBeFocused();
  await page.keyboard.type('At dawn, in the rain.');
  await press(page.getByRole('button', { name: 'Done' }));
  await expect(card(page, 'Leaves home')).toContainText('At dawn, in the rain.');

  // Move… by keyboard: to Tov in The crossing, first.
  await menuItem(page, 'Finds the map', 'Move…');
  const move = page.getByRole('dialog', { name: 'Move “Finds the map”' });
  await move.getByRole('combobox', { name: 'Column' }).selectOption({ label: 'The crossing' });
  await move.getByRole('combobox', { name: 'Storyline' }).selectOption({ label: 'Tov' });
  await move.getByRole('combobox', { name: 'Place' }).selectOption({ label: 'First, before “Deserts”' });
  await press(move.getByRole('button', { name: 'Move' }));
  await expect(status(page)).toHaveText(/Moved “Finds the map” to Tov in “The crossing”, 1 of 2\./);
  await expect(page.getByRole('button', { name: 'Options for the happening “Finds the map”' })).toBeFocused();

  // Reorder storylines from the menu.
  await press(page.getByRole('button', { name: 'Options for the storyline “Tov”' }));
  await press(page.getByRole('group', { name: 'Storyline “Tov”' }).getByRole('button', { name: 'Move up' }));
  await expect.poll(() => rows(page)).toEqual(['Tov', 'Mira']);

  // The lines are drawn between a storyline's happenings, and are hidden from screen readers;
  // they are drawn again when Plotris is opened from another view.
  const lines = page.locator('svg.sl-lines');
  await expect(lines).toHaveAttribute('aria-hidden', 'true');
  await expect(lines.locator('path')).not.toHaveCount(0);
  await page.getByRole('link', { name: 'Write' }).first().click();
  await openPlotris(page);
  await expect(page.locator('svg.sl-lines path')).not.toHaveCount(0);

  await page.waitForTimeout(400);
  await page.reload();
  await expect(heading(page)).toBeVisible();
  await expect.poll(() => columns(page)).toEqual(['Opening', 'The crossing']);
  await expect.poll(() => rows(page)).toEqual(['Tov', 'Mira']);
  await expect(card(page, 'Leaves home')).toContainText('At dawn, in the rain.');
  await expect(cell(page, 'Tov', 'The crossing').getByRole('article')).toHaveText([/Finds the map/, /Deserts/]);
  await expect(cell(page, 'Mira', 'Opening').getByRole('article')).toHaveText([/Leaves home/]);
});

test('drags a happening to another storyline and column, with a mouse and with the keyboard', async ({ page }) => {
  await book(page);
  await openPlotris(page);
  await addColumn(page, 'Opening');
  await addColumn(page, 'The crossing');
  await addStoryline(page, 'Mira');
  await addStoryline(page, 'Tov');
  await addHappenings(page, 'Mira', 'Opening', ['Leaves home']);

  // A mouse: the handle to the empty cell of Tov in The crossing.
  const handle = page.getByRole('button', { name: 'Drag “Leaves home”' });
  const from = (await handle.boundingBox())!;
  const to = (await cell(page, 'Tov', 'The crossing').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 + 10, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(status(page)).toHaveText(/Moved “Leaves home” to Tov in “The crossing”, 1 of 1\./);
  await expect(cell(page, 'Tov', 'The crossing').getByRole('article', { name: 'Leaves home' })).toBeVisible();

  // The keyboard: Space picks the card up, an arrow moves it, Space puts it down.
  // Each key waits for what a screen reader hears, as dnd-kit measures the board between them.
  const heard = page.locator('[id^="DndLiveRegion"]');
  await handle.focus();
  await page.keyboard.press('Space');
  await expect(heard).toHaveText('Picked up “Leaves home”.');
  // dnd-kit starts listening for arrows a moment after the pick-up: an arrow pressed before that is
  // not taken. Opening is the first column, so a second press cannot overshoot.
  await expect(async () => {
    await page.keyboard.press('ArrowLeft');
    await expect(heard).toHaveText('Over Tov in “Opening”.', { timeout: 1000 });
  }).toPass();
  await page.keyboard.press('Space');
  await expect(status(page)).toHaveText(/Moved “Leaves home” to Tov in “Opening”, 1 of 1\./);
  await expect(cell(page, 'Tov', 'Opening').getByRole('article', { name: 'Leaves home' })).toBeVisible();

  await page.waitForTimeout(400);
  await page.reload();
  await expect(cell(page, 'Tov', 'Opening').getByRole('article', { name: 'Leaves home' })).toBeVisible();
});

test('two storylines join at a happening and part again, and a third starts there', async ({ page }) => {
  await book(page);
  await openPlotris(page);
  await addColumn(page, 'Opening');
  await addColumn(page, 'The crossing');
  await addStoryline(page, 'Mira');
  await addStoryline(page, 'Tov');
  await addHappenings(page, 'Mira', 'The crossing', ['Boards the ferry']);
  await addHappenings(page, 'Tov', 'The crossing', ['Stows away']);

  // Join: merge the two cards into one on both storylines.
  await menuItem(page, 'Boards the ferry', 'Merge with…');
  const merge = page.getByRole('dialog', { name: 'Merge “Boards the ferry” with…' });
  await press(merge.getByRole('button', { name: 'Merge' }));
  await expect(status(page)).toHaveText('Merged “Stows away” into “Boards the ferry”.');
  const joined = card(page, 'Boards the ferry / Stows away');
  await expect(joined).toBeVisible();
  await expect(joined.locator('.sl-on')).toHaveText('On the storylines Mira and Tov');
  await expect(page.locator('article[aria-labelledby]')).toHaveCount(1);

  // A third storyline starts at the joined happening.
  await menuItem(page, 'Boards the ferry / Stows away', 'Start a new storyline here…');
  const start = page.getByRole('dialog', { name: 'Start a new storyline at “Boards the ferry / Stows away”' });
  await start.getByRole('textbox', { name: 'Storyline name' }).fill('The debt');
  await start.getByRole('textbox', { name: 'Storyline name' }).press('Enter');
  await expect(status(page)).toHaveText('Started the storyline “The debt” at “Boards the ferry / Stows away”.');
  await expect.poll(() => rows(page)).toEqual(['Mira', 'Tov', 'The debt']);
  await expect(joined.locator('.sl-on')).toHaveText('On the storylines Mira, Tov and The debt');

  await page.waitForTimeout(400);
  await page.reload();
  await expect(joined.locator('.sl-on')).toHaveText('On the storylines Mira, Tov and The debt');

  // Part: one card again on each storyline.
  await menuItem(page, 'Boards the ferry / Stows away', 'Split apart');
  await expect(status(page)).toHaveText('Split “Boards the ferry / Stows away” into 3 happenings, one on each storyline.');
  await expect(page.locator('article[aria-labelledby]')).toHaveCount(3);
  for (const s of ['Mira', 'Tov', 'The debt']) await expect(cell(page, s, 'The crossing').getByRole('article')).toHaveCount(1);

  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.locator('article[aria-labelledby]')).toHaveCount(3);
});

test('a book with an old plot grid is carried over to the board when Plotris first opens', async ({ page }) => {
  await book(page, 'The Grid', true);
  await seedOldGrid(page, [
    { id: 'line-debt', title: 'Debt', notes: ['Owes Kell.\nHalf by spring.', '', 'Pays it back.'] },
    { id: 'line-romance', title: 'Romance', notes: ['', 'Meets Ana.'] },
  ]);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The Grid' })).toBeVisible();
  await openPlotris(page);

  await expect.poll(() => rows(page)).toEqual(['Debt', 'Romance']);
  await expect.poll(() => columns(page)).toEqual(['The Storm', 'The Calm']);
  await expect(cell(page, 'Debt', 'The Storm').getByRole('article', { name: 'Owes Kell.' })).toContainText('Half by spring.');
  await expect(cell(page, 'Debt', 'The Calm').getByRole('article', { name: 'Pays it back.' })).toBeVisible();
  await expect(cell(page, 'Romance', 'The Storm').getByRole('article', { name: 'Meets Ana.' })).toBeVisible();
  // Each carried note keeps its scene, as a link.
  await expect(card(page, 'Meets Ana.').getByRole('link', { name: /Landfall/ })).toBeVisible();
  await card(page, 'Meets Ana.').getByRole('link', { name: /Landfall/ }).click();
  await expect(page.getByLabel('Scene text')).toContainText('They reached the shore.');

  await page.reload();
  await openPlotris(page);
  await expect.poll(() => rows(page)).toEqual(['Debt', 'Romance']);
  await expect(page.locator('article[aria-labelledby]')).toHaveCount(3);
});

test('a note on a happening: counted on the card, found in Procrastinote, Go to lands back, after a reload', async ({ page }) => {
  await book(page);
  await openPlotris(page);
  await addColumn(page, 'Opening');
  await addStoryline(page, 'Mira');
  await addHappenings(page, 'Mira', 'Opening', ['Leaves home']);

  await menuItem(page, 'Leaves home', 'Add a note…');
  const dialog = page.getByRole('dialog', { name: 'Add a note' });
  await expect(dialog).toContainText('On the happening “Leaves home”');
  await dialog.getByLabel('Note').fill('Too early?');
  await dialog.getByRole('button', { name: 'Add note' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card(page, 'Leaves home').locator('.postit-count > [aria-hidden="true"]')).toHaveText('1');
  // The storyline's own count is apart from its happenings'.
  await expect(page.locator('tbody th[data-storyline] .postit-count')).toHaveCount(0);

  await page.waitForTimeout(400);
  await page.reload();
  await expect(card(page, 'Leaves home').locator('.postit-count > [aria-hidden="true"]')).toHaveText('1');
  await menuItem(page, 'Leaves home', 'See its notes');
  const postIt = page.getByRole('article', { name: /^Note on the happening/ });
  await expect(postIt).toContainText('Too early?');
  await postIt.click();
  await postIt.getByRole('button', { name: /^Go to: / }).click();
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Leaves home', exact: true })).toBeFocused();
});

test.describe('in a narrow window', () => {
  test.use({ viewport: { width: 380, height: 800 } });

  test('a storyline’s name wraps between whole words, never letter by letter', async ({ page }) => {
    await book(page, 'Narrow');
    await openPlotris(page);
    await addColumn(page, 'Opening');
    await addStoryline(page, 'The stranger at the harbour');
    await addStoryline(page, 'Lighthouse');
    const names = page.locator('tbody th[data-storyline] .sl-head-name');
    await expect(names).toHaveCount(2);
    // Each word is on one line: a word split across lines has more than one box.
    const split = await names.evaluateAll((els) =>
      els.flatMap((el) => {
        const text = el.firstChild!;
        const out: string[] = [];
        let at = 0;
        for (const word of (text.textContent ?? '').split(' ')) {
          const range = document.createRange();
          range.setStart(text, at);
          range.setEnd(text, at + word.length);
          if (range.getClientRects().length > 1) out.push(word);
          at += word.length + 1;
        }
        return out;
      }),
    );
    expect(split).toEqual([]);
  });

  test('a long unbroken title said on the status line does not widen the page', async ({ page }) => {
    await book(page, 'Narrow');
    await openPlotris(page);
    await addColumn(page, 'Opening');
    await addStoryline(page, 'Mira');
    const long = 'Aaaa'.repeat(40);
    await page.getByRole('button', { name: 'Add a happening to “Mira” in “Opening”' }).click();
    await page.keyboard.type(long);
    await page.keyboard.press('Enter');
    await expect(status(page)).toContainText(long);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(380);
  });
});
