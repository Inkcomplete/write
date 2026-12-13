// Rule the World and Claude (Task 9), end to end. Anthropic is faked at the network level
// (helpers/fakeClaude.ts); the key is made up. With "Check against the world’s rules" off no card
// goes; switched on, only the Settled card goes with a notes request, never the idea; a world note
// names its rule and Show the rule opens the card; a typo fix never carries a card.
import { expect, test as base, type Page } from '@playwright/test';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';
import { addScene, openScene, typeAtEnd } from './helpers/writing';
import { openWorld, seedWorld, showOutline, worldFiles } from './helpers/world';

const test = base.extend<{ claude: FakeClaude }>({
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
});

const MAGIC = 'b00000000001';
const DEVOURERS = 'c00000000001';
const EMPTINESS = 'c00000000002';
const SCENE = 'Mara walked to the quay at dawn, where the old machine stood humming over the water and the gulls kept away from it.';

async function saveKey(page: Page) {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByLabel('Repeat passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  await expect(page.getByRole('radiogroup', { name: 'Notes on my scene' }).getByLabel('On')).toBeChecked();
}

async function checkScene(page: Page) {
  await page.getByRole('tab', { name: 'Assistant' }).click();
  await page.getByRole('region', { name: 'Claude’s notes' }).getByRole('button', { name: 'Check this scene' }).click();
}

test('the world’s rules go with a notes request only when switched on, and only the Settled card', async ({ page, claude }) => {
  await claude.install(page.context());
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [{ id: MAGIC, name: 'Magic' }],
      [
        { id: DEVOURERS, title: 'Devourers', board: MAGIC, x: 40, y: 40, body: 'They eat salt.' },
        { id: EMPTINESS, title: 'The Emptiness', board: MAGIC, x: 400, y: 40, body: 'Where hunger ends.' },
      ],
    ),
  );
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await addScene(page, 'Dawn', SCENE);
  await saveKey(page);
  await page.getByRole('link', { name: 'Back to the book' }).click();

  // The switch off (the default): a notes request carries no card.
  await openScene(page, 'Dawn');
  await checkScene(page);
  await expect.poll(() => claude.of('notes').length, { timeout: 10_000 }).toBe(1);
  const off = JSON.stringify(claude.of('notes')[0]!.body);
  expect(off).toContain('Mara walked to the quay');
  for (const never of ['Devourers', 'They eat salt', 'The Emptiness', 'Where hunger ends', 'world’s rules']) expect(off).not.toContain(never);

  // Switch it on, and mark Devourers Settled.
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  const rules = page.getByRole('radiogroup', { name: 'Check against the world’s rules' });
  await expect(rules.getByLabel('Off')).toBeChecked();
  await rules.getByLabel('On').click();
  await expect(rules.getByLabel('On')).toBeChecked();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await openWorld(page);
  await expect(page.getByText('Claude reads nothing yet: no card is marked Settled.')).toBeVisible();
  await showOutline(page);
  const outline = page.getByRole('region', { name: 'Outline' });
  await outline.getByRole('button', { name: /^Devourers/ }).click();
  const panel = page.getByRole('region', { name: 'Card' });
  await panel.getByRole('group', { name: 'State' }).getByRole('radio', { name: 'Settled' }).check();
  await expect(outline.getByRole('button', { name: 'Devourers, Settled' })).toBeVisible();
  await expect(page.getByText(/^Claude reads 1 settled card, about [\d,]+ tokens$/)).toBeVisible();

  // The next notes request holds the Settled card, never the idea; a typo fix holds no card.
  claude.notes = [{ quote: 'the old machine stood humming', kind: 'world', note: 'A machine works magic here, against the rule.', rule: 1 }];
  claude.fixes = [{ find: 'teh', replace: 'the', kind: 'typo' }];
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Write' }).click();
  await openScene(page, 'Dawn');
  await typeAtEnd(page, ' Then teh tide came.');
  await expect.poll(() => claude.of('fix').length, { timeout: 10_000 }).toBeGreaterThan(0);
  await checkScene(page);
  await expect.poll(() => claude.of('notes').length, { timeout: 10_000 }).toBe(2);
  const on = JSON.stringify(claude.of('notes')[1]!.body);
  expect(on).toContain('## [1] Devourers (board: Magic)');
  expect(on).toContain('They eat salt.');
  expect(on).not.toContain('The Emptiness');
  expect(on).not.toContain('Where hunger ends');
  for (const fix of claude.of('fix')) {
    const body = JSON.stringify(fix.body);
    for (const never of ['Devourers', 'They eat salt', 'The Emptiness', 'Where hunger ends', 'world']) expect(body).not.toContain(never);
  }

  // The world note: its rule, and Show the rule opens the card.
  const notes = page.getByRole('region', { name: 'Claude’s notes' });
  await expect(notes.getByText('A machine works magic here, against the rule.')).toBeVisible();
  await expect(notes.getByText('Rule: Devourers')).toBeVisible();
  await expect(page.locator('.note-marker')).toHaveCount(1); // the margin marks the passage
  await notes.getByRole('button', { name: 'Show the rule “Devourers”' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Rule the World world building' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Card' }).getByRole('textbox', { name: 'Title' })).toHaveValue('Devourers');
});

test('asking Claude about a card sends the card and its neighbour, never a card two lines away, and Keep as a card links the answer', async ({ page, claude }) => {
  const FAR = 'c00000000003';
  await claude.install(page.context());
  await seedWorld(
    page,
    'Salt Road',
    worldFiles(
      [{ id: MAGIC, name: 'Magic' }],
      [
        { id: DEVOURERS, title: 'Devourers', board: MAGIC, x: 40, y: 40, body: 'They eat salt.', state: 'settled', to: [{ id: EMPTINESS, label: 'feeds' }] },
        { id: EMPTINESS, title: 'The Emptiness', board: MAGIC, x: 400, y: 400, body: 'Where hunger ends.', to: [FAR] },
        { id: FAR, title: 'Far Shore', board: MAGIC, x: 800, y: 800, body: 'TWO LINES AWAY' },
      ],
    ),
  );
  await saveKey(page);
  const ask = page.getByRole('radiogroup', { name: 'Questions about your world' });
  await expect(ask.getByLabel('Off')).toBeChecked();
  await ask.getByLabel('On').click();
  await expect(ask.getByLabel('On')).toBeChecked();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await openWorld(page);
  await showOutline(page);
  const outline = page.getByRole('region', { name: 'Outline' });
  await outline.getByRole('button', { name: /^Devourers/ }).click();
  const panel = page.getByRole('region', { name: 'Card' });
  claude.streamText = 'Nothing yet: salt and hunger agree.';
  await panel.getByRole('region', { name: 'Ask Claude' }).getByRole('button', { name: 'What does this contradict?' }).click();
  await expect(panel.getByRole('region', { name: 'Claude’s answer' })).toContainText('Nothing yet: salt and hunger agree.');
  expect(claude.of('stream')).toHaveLength(1);
  const sent = JSON.stringify(claude.of('stream')[0]!.body);
  expect(claude.of('stream')[0]!.key).toBe(TEST_KEY);
  expect(sent).toContain('## Devourers (board: Magic; settled)');
  expect(sent).toContain('They eat salt.');
  expect(sent).toContain('## The Emptiness (board: Magic; an idea, not settled)');
  expect(sent).toContain('Where hunger ends.');
  expect(sent).not.toContain('Far Shore');
  expect(sent).not.toContain('TWO LINES AWAY');

  await panel.getByRole('button', { name: 'Keep as a card' }).click();
  await expect(panel.getByText('Kept as a card, linked to “Devourers”.')).toBeVisible();
  const kept = outline.getByRole('button', { name: /^Claude on “Devourers”: What does this contradict\?/ });
  await expect(kept).toBeVisible();
  await kept.click();
  await expect(panel.getByRole('textbox', { name: 'Title' })).toHaveValue('Claude on “Devourers”: What does this contradict?');
  await expect(panel.getByRole('list', { name: 'Connections' })).toContainText('about → Devourers');
  // The Board draws the line too.
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Board' }).click();
  await expect(page.locator('[data-line-label]').filter({ hasText: /^about$/ })).toHaveCount(1);
});

test('Check the selection sends only the highlighted paragraph with the Settled card, and Show the rule opens it', async ({ page, claude }) => {
  const FIRST = 'Mara counted the lanterns along the ZEPHYRWORD harbour wall before the tide turned.';
  const SECOND = 'Then the drowned sailor walked out of the sea and asked for his supper.';
  await claude.install(page.context());
  await seedWorld(
    page,
    'Salt Road',
    worldFiles([{ id: MAGIC, name: 'Magic' }], [{ id: DEVOURERS, title: 'Devourers', board: MAGIC, x: 40, y: 40, body: 'The dead stay dead.', state: 'settled' }]),
  );
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await addScene(page, 'Dawn', FIRST);
  await page.keyboard.press('Enter');
  await page.keyboard.type(SECOND);
  await saveKey(page);
  const rules = page.getByRole('radiogroup', { name: 'Check against the world’s rules' });
  await rules.getByLabel('On').click();
  await expect(rules.getByLabel('On')).toBeChecked();
  await page.getByRole('link', { name: 'Back to the book' }).click();

  await openScene(page, 'Dawn');
  await page.getByRole('tab', { name: 'Assistant' }).click();
  const check = page.getByRole('button', { name: 'Check the selection' });
  await expect(check).toHaveAttribute('aria-disabled', 'true');
  await page.getByLabel('Scene text').locator('p', { hasText: 'drowned sailor' }).click({ clickCount: 3 });
  await expect(check).not.toHaveAttribute('aria-disabled');

  claude.selection = [{ rule: 1, quote: 'the drowned sailor walked out of the sea', note: 'A dead man walks, against the rule.' }];
  await check.click();
  const region = page.getByRole('region', { name: 'Selection check' });
  await expect(region.getByText('A dead man walks, against the rule.')).toBeVisible();
  expect(claude.of('selection')).toHaveLength(1);
  const sent = JSON.stringify(claude.of('selection')[0]!.body);
  expect(claude.of('selection')[0]!.key).toBe(TEST_KEY);
  expect(sent).toContain('drowned sailor walked out of the sea and asked for his supper');
  expect(sent).toContain('## [1] Devourers (board: Magic)');
  expect(sent).not.toContain('ZEPHYRWORD');
  expect(sent).not.toContain('Dawn');
  await expect(region.getByText('Rule: Devourers')).toBeVisible();
  await expect(page.locator('.note-marker')).toHaveCount(0); // no margin note
  await region.getByRole('button', { name: 'Show the rule “Devourers”' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Rule the World world building' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Card' }).getByRole('textbox', { name: 'Title' })).toHaveValue('Devourers');
});
