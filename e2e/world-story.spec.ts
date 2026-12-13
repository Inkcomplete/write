// Rule the World, the owner's story end to end (spec "Success, as the owner would see it"): the
// bible imported as a board per chapter; two boards merged; the rules marked Settled; Devourers
// linked to The Emptiness across boards; what Devourers touches; Claude asked what it contradicts;
// and a margin note in a scene naming Rule 3, with a link to the rule. Anthropic is faked at the
// network level (helpers/fakeClaude.ts); the key is made up.
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';
import { addScene, newBook, openScene } from './helpers/writing';
import { openWorld, showBoard, showOutline } from './helpers/world';

const test = base.extend<{ claude: FakeClaude }>({
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
});

const BIBLE = fileURLToPath(new URL('fixtures/world-bible.md', import.meta.url));
const SCENE = 'At dawn the old engine on the quay shuddered awake, hissed steam over the water and cast a spell of binding over the whole harbour.';

const boards = (page: Page) => page.getByRole('navigation', { name: 'Boards' });
// More than eight boards are listed in a select, with the open board's menu beside it.
const boardSelect = (page: Page) => boards(page).getByRole('combobox', { name: 'Board' });
async function openBoard(page: Page, name: string) {
  await boardSelect(page).selectOption({ label: name });
  await expect(boardSelect(page)).toHaveValue(/./);
  await expect(boardSelect(page).locator('option:checked')).toHaveText(name);
}
async function boardMenu(page: Page, name: string) {
  await openBoard(page, name);
  return boards(page).getByRole('button', { name: `Menu for the board “${name}”` });
}
const card = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^${title}\\.`) });
const cardItem = (page: Page, title: string) => page.locator('[data-world-card-item]').filter({ has: card(page, title) });

async function settings(page: Page) {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
}

async function switchOn(page: Page, name: string) {
  const group = page.getByRole('radiogroup', { name });
  await group.getByLabel('On').click();
  await expect(group.getByLabel('On')).toBeChecked();
}

test('the owner’s story: import the bible, merge, settle the rules, link across boards, ask Claude, and a note names Rule 3', async ({ page, claude }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // The story lists its eleven boards in the select (more than eight): the column of miniatures is hidden on this device.
  await page.addInitScript(() => localStorage.setItem('inkcomplete.world.miniatures', 'hidden'));
  await claude.install(page.context());
  await newBook(page, 'The Salt Road');

  // 1. Import the bible: the preview lists eleven boards; Import makes them.
  await openWorld(page);
  await page.getByRole('button', { name: 'Import a document…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a document' });
  await dialog.getByLabel('Document').setInputFiles(BIBLE);
  const table = dialog.getByRole('table', { name: 'What will be made' });
  await expect(table.getByRole('row')).toHaveCount(12); // the head and eleven boards
  await expect(table.getByRole('row', { name: /Magic/ })).toContainText('3 cards');
  await expect(dialog.getByText('This adds 11 boards with 17 cards. It never changes or replaces a board you already have.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText('Added 11 boards with 17 cards.')).toBeVisible();
  await expect(boardSelect(page).getByRole('option')).toHaveCount(11);

  // The list in Devourers is a real list in its text, and its struck words are struck.
  await showOutline(page);
  await openBoard(page, 'Creatures');
  const outline = page.getByRole('region', { name: 'Outline' });
  await outline.getByRole('button', { name: /^Devourers/ }).click();
  const panel = page.getByRole('region', { name: 'Card' });
  const text = panel.getByRole('textbox', { name: 'Card text' });
  await expect(text.getByRole('listitem')).toHaveCount(4);
  await expect(text.getByRole('listitem').filter({ hasText: /^Thirst for salt$/ })).toBeVisible();
  await expect(text.locator('s')).toHaveText('They never sleep.');
  await page.keyboard.press('Escape');

  // 2. Merge Weather into Places: ten boards, Weather's card in an area named Weather.
  await (await boardMenu(page, 'Weather')).click();
  await page.getByRole('button', { name: 'Merge into…' }).click();
  const merge = page.getByRole('dialog', { name: 'Merge “Weather” into…' });
  await merge.getByRole('radio', { name: 'Places' }).check();
  await merge.getByRole('button', { name: 'Merge' }).click();
  await expect(page.getByText('Merged “Weather” into “Places”.')).toBeVisible();
  await expect(boardSelect(page).getByRole('option')).toHaveCount(10);
  await openBoard(page, 'Places');
  await showBoard(page, 'Places');
  await expect(card(page, 'The Grey Season')).toHaveAccessibleName(/In the area Weather\./);

  // 3. Mark all cards on Magic as Settled.
  await (await boardMenu(page, 'Magic')).click();
  await page.getByRole('button', { name: 'Mark all cards as…' }).click();
  const mark = page.getByRole('dialog', { name: 'Mark all cards on “Magic” as…' });
  await mark.getByRole('radio', { name: 'Settled' }).check();
  await mark.getByRole('button', { name: 'Mark' }).click();
  await showOutline(page);
  await openBoard(page, 'Magic');
  await expect(outline.getByRole('button', { name: /^Rule 3: Only the living cast, Settled/ })).toBeVisible();

  // 4. Devourers linked to The Emptiness on another board, labelled feeds: a tag on the Board.
  await openBoard(page, 'Creatures');
  await outline.getByRole('button', { name: /^Devourers/ }).click();
  await panel.getByRole('button', { name: 'Link to…' }).click();
  const link = page.getByRole('dialog', { name: 'Link “Devourers” to…' });
  await page.keyboard.type('empt');
  await link.getByRole('radio', { name: 'The Emptiness · The Multiverse' }).check();
  await link.getByRole('textbox', { name: 'Label (optional)' }).fill('feeds');
  await link.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Linked “Devourers” to “The Emptiness”.' })).toBeVisible();
  await page.keyboard.press('Escape');
  const board = await showBoard(page, 'Creatures');
  await expect(board.getByRole('button', { name: 'feeds → The Emptiness · The Multiverse' })).toBeVisible();

  // 5. Devourers selected: the panel lists the line, and the card it does not touch is dimmed.
  await card(page, 'Devourers').click();
  await expect(panel.getByRole('button', { name: 'feeds → The Emptiness · The Multiverse' })).toBeVisible();
  await expect(cardItem(page, 'Salt hounds')).toHaveClass(/\bdim\b/);
  await expect(cardItem(page, 'Devourers')).not.toHaveClass(/\bdim\b/);

  // 6. With Questions about your world on, What does this contradict? sends Devourers and its
  // neighbour (an idea), and the answer shows.
  await settings(page);
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByLabel('Repeat passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  await expect(page.getByRole('radiogroup', { name: 'Notes on my scene' }).getByLabel('On')).toBeChecked();
  await switchOn(page, 'Questions about your world');
  await switchOn(page, 'Check against the world’s rules');
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await openWorld(page);
  await showOutline(page);
  await openBoard(page, 'Creatures');
  await outline.getByRole('button', { name: /^Devourers/ }).click();
  claude.streamText = 'Rule 3 says only the living cast; nothing here says Devourers live.';
  await panel.getByRole('region', { name: 'Ask Claude' }).getByRole('button', { name: 'What does this contradict?' }).click();
  await expect(panel.getByRole('region', { name: 'Claude’s answer' })).toContainText('Rule 3 says only the living cast');
  await expect.poll(() => claude.of('stream').length, { timeout: 10_000 }).toBe(1);
  const asked = JSON.stringify(claude.of('stream')[0]!.body);
  expect(asked).toContain('## Devourers (board: Creatures; an idea, not settled)');
  expect(asked).toContain('## The Emptiness (board: The Multiverse; an idea, not settled)');
  expect(asked).toContain('Rule 3: Only the living cast');
  expect(asked).not.toContain('Salt hounds');

  // 7. A scene in which a machine casts a spell: Check this scene gives a world note naming Rule 3,
  // and Show the rule opens that card.
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Write' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await addScene(page, 'Dawn', SCENE);
  claude.notes = [{ quote: 'cast a spell of binding', kind: 'world', note: 'A machine casts a spell here, and only the living cast.', rule: 3 }];
  await openScene(page, 'Dawn');
  await page.getByRole('tab', { name: 'Assistant' }).click();
  const notes = page.getByRole('region', { name: 'Claude’s notes' });
  await notes.getByRole('button', { name: 'Check this scene' }).click();
  await expect.poll(() => claude.of('notes').length, { timeout: 10_000 }).toBe(1);
  const checked = JSON.stringify(claude.of('notes')[0]!.body);
  expect(checked).toContain('## [3] Rule 3: Only the living cast (board: Magic)');
  expect(checked).not.toContain('Devourers');
  await expect(notes.getByText('A machine casts a spell here, and only the living cast.')).toBeVisible();
  await expect(notes.getByText('Rule: Rule 3: Only the living cast')).toBeVisible();
  await expect(page.locator('.note-marker')).toHaveCount(1);
  await notes.getByRole('button', { name: 'Show the rule “Rule 3: Only the living cast”' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Rule the World world building' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Card' }).getByRole('textbox', { name: 'Title' })).toHaveValue('Rule 3: Only the living cast');
});
