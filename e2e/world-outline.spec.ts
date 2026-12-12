// Rule the World through the Outline, with the keyboard alone (Task 5): the tab, a board, two cards
// with titles and text, a state, a labelled line, a move to a second board, the trash and Undo;
// after a reload everything is there, the three kinds of world file are stored and project.json
// is unchanged. In a novel and in a screenplay. And the panel reads well in the dark theme.
import { expect, test, type Page } from '@playwright/test';
import { newBook, storedFiles, waitStored } from './helpers/writing';
import { addBoard, lowContrastIn, openWorld, seedWorld, showOutline } from './helpers/world';

/** Focuses a control and presses a key on it, as the keyboard would reach it. */
async function press(page: Page, target: ReturnType<Page['getByRole']>, key = 'Enter') {
  await target.focus();
  await expect(target).toBeFocused();
  await page.keyboard.press(key);
}

const projectJson = async (page: Page) => (await storedFiles(page)).filter((f) => f.path === 'project.json').map((f) => f.text);

for (const kind of ['novel', 'screenplay'] as const) {
  test(`the Outline from the keyboard alone, in a ${kind}`, async ({ page }) => {
    await newBook(page, 'The Salt Road', kind);
    const manifest = await projectJson(page);

    // The tab, from the keyboard.
    await press(page, page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Rule the World world building' }));
    await expect(page.getByRole('heading', { level: 2, name: 'Rule the World world building' })).toBeVisible();
    await expect(page.getByText('No world yet. The book has been waiting anyway.')).toBeVisible();
    expect(await page.title()).toBe('Rule the World · world building – The Salt Road – Inkcomplete');

    // A board.
    await press(page, page.getByRole('button', { name: 'Add a board' }));
    const name = page.getByRole('textbox', { name: 'Name of the board' });
    await expect(name).toBeFocused();
    await page.keyboard.type('Magic');
    await page.keyboard.press('Enter');
    const boards = page.getByRole('navigation', { name: 'Boards' });
    await expect(boards.getByRole('button', { name: 'Magic', exact: true })).toBeFocused();
    await press(page, page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Outline' }));
    const outline = page.getByRole('region', { name: 'Outline' });
    const panel = page.getByRole('region', { name: 'Card' });

    // Two cards, each with a title and text.
    for (const [title, text] of [
      ['Devourers', 'They eat salt.'],
      ['The Emptiness', 'Where hunger ends.'],
    ] as const) {
      await press(page, outline.getByRole('button', { name: 'Add a card' }));
      await expect(panel.getByRole('textbox', { name: 'Title' })).toBeFocused();
      await page.keyboard.type(title);
      await panel.getByRole('textbox', { name: 'Card text' }).focus();
      await page.keyboard.type(text);
      await waitStored(page, text, 'world/');
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(outline.getByRole('button', { name: new RegExp(`^${title}, Idea`) })).toBeFocused();
    }

    // Devourers: Settled, and a line to The Emptiness labelled `feeds`.
    await press(page, outline.getByRole('button', { name: /^Devourers/ }));
    await press(page, panel.getByRole('group', { name: 'State' }).getByRole('radio', { name: 'Settled' }), 'Space');
    await expect(outline.getByRole('button', { name: 'Devourers, Settled' })).toBeVisible();
    await press(page, panel.getByRole('button', { name: 'Link to…' }));
    const link = page.getByRole('dialog', { name: 'Link “Devourers” to…' });
    await expect(link.getByRole('searchbox', { name: 'Search cards' })).toBeFocused();
    await page.keyboard.type('empt');
    await press(page, link.getByRole('radio', { name: 'The Emptiness · Magic' }), 'Space');
    await link.getByRole('textbox', { name: 'Label (optional)' }).focus();
    await page.keyboard.type('feeds');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Linked “Devourers” to “The Emptiness”.' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'feeds → The Emptiness' })).toBeVisible();

    // A second board; The Emptiness moves there, its line kept and named across boards.
    await page.keyboard.press('Escape');
    await press(page, boards.getByRole('button', { name: 'Add a board' }));
    await expect(name).toBeFocused();
    await page.keyboard.type('Multiverse');
    await page.keyboard.press('Enter');
    await press(page, outline.getByRole('button', { name: /^The Emptiness/ }));
    await press(page, panel.getByRole('button', { name: 'Move to board…' }));
    const move = page.getByRole('dialog', { name: 'Move “The Emptiness” to…' });
    await press(page, move.getByRole('radio', { name: 'Multiverse' }), 'Space');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Moved “The Emptiness” to the board “Multiverse”.' })).toBeVisible();
    await expect(panel.getByRole('button', { name: '← feeds, from Devourers · Magic' })).toBeVisible();

    // The trash, and Undo.
    await press(page, panel.getByRole('button', { name: 'Move to trash' }));
    await expect(page.getByRole('status').filter({ hasText: 'Moved “The Emptiness” to the trash.' })).toBeVisible();
    await expect(outline.getByRole('button', { name: /^The Emptiness/ })).toHaveCount(0);
    await press(page, page.getByRole('button', { name: 'Undo' }));
    await expect(outline.getByRole('button', { name: /^The Emptiness/ })).toBeVisible();

    // After a reload, everything is there.
    await page.reload();
    await expect(page.getByRole('region', { name: 'Outline' })).toBeVisible();
    await press(page, boards.getByRole('button', { name: 'Magic', exact: true }));
    await expect(outline.getByRole('button', { name: 'Devourers, Settled, 1 connection' })).toBeVisible();
    await press(page, outline.getByRole('button', { name: /^Devourers/ }));
    await expect(panel.getByRole('textbox', { name: 'Card text' })).toHaveText('They eat salt.');
    await expect(panel.getByRole('button', { name: 'feeds → The Emptiness · Multiverse' })).toBeVisible();

    const files = (await storedFiles(page)).map((f) => f.path);
    expect(files.filter((p) => /^world\/[a-z0-9]{12}\.md$/.test(p))).toHaveLength(2);
    expect(files.filter((p) => /^world\/[a-z0-9]{12}\.place\.json$/.test(p))).toHaveLength(2);
    expect(files.filter((p) => /^world\/[a-z0-9]{12}\.board\.json$/.test(p))).toHaveLength(2);
    expect(await projectJson(page)).toEqual(manifest);
  });
}

test('the card panel reads well in the dark theme, and a seeded world opens', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const at = '2026-12-01T10:00:00.000Z';
  const reg = <T,>(v: T) => ({ v, at });
  await seedWorld(page, 'Dark Water', {
    'world/aaaaaaaaaaa1.board.json': JSON.stringify({ formatVersion: 1, board: 'aaaaaaaaaaa1', name: reg('Magic'), order: reg(1), bin: reg('no'), areas: {} }),
    'world/bbbbbbbbbbb1.md': `---\nid: bbbbbbbbbbb1\ntitle: Devourers\nupdated: ${at}\n---\nThey eat salt.`,
    'world/bbbbbbbbbbb1.place.json': JSON.stringify({
      formatVersion: 1,
      card: 'bbbbbbbbbbb1',
      board: reg('aaaaaaaaaaa1'),
      place: reg({ x: 80, y: 80 }),
      width: reg('m'),
      state: reg('question'),
      bin: reg('no'),
      sideworld: reg(null),
      lines: {},
    }),
  });
  await openWorld(page);
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Outline' }).click();
  await page.getByRole('region', { name: 'Outline' }).getByRole('button', { name: 'Devourers, Open question' }).click();
  await expect(page.getByRole('region', { name: 'Card' }).getByRole('textbox', { name: 'Card text' })).toHaveText('They eat salt.');
  for (const width of [1280, 700]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await lowContrastIn(page, '.world')).toEqual([]);
  }
});

test('a second Add a card with the panel still open selects the new card’s title', async ({ page }) => {
  await newBook(page, 'Two Cards');
  await openWorld(page);
  await addBoard(page, 'Magic');
  await showOutline(page);
  const outline = page.getByRole('region', { name: 'Outline' });
  const title = page.getByRole('region', { name: 'Card' }).getByRole('textbox', { name: 'Title' });
  await outline.getByRole('button', { name: 'Add a card' }).click();
  await expect(title).toBeFocused();
  await page.keyboard.type('Devourers');
  await waitStored(page, 'title: Devourers', 'world/');
  await outline.getByRole('button', { name: 'Add a card' }).click();
  await expect(title).toHaveValue('Untitled card');
  await expect(title).toBeFocused();
  await page.keyboard.type('Salt');
  await expect(title).toHaveValue('Salt');
  await waitStored(page, 'title: Salt', 'world/');
});
