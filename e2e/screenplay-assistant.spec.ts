// The Claude assistant in a screenplay, end to end (step 5, Task 8). Anthropic is faked at the
// network level (helpers/fakeClaude.ts); the key is made up and nothing leaves the machine. A fix,
// a continuation and a note's suggestion are accepted in a scene, then the page is reloaded and the
// saved Fountain is compared, through the Fountain export.
import { expect, test as base, type Page } from '@playwright/test';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';

const test = base.extend<{ claude: FakeClaude }>({
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
});

const PASSPHRASE = 'correct horse battery staple';

const sceneText = (page: Page) => page.getByLabel('Scene text');
const shown = (page: Page) =>
  sceneText(page)
    .locator('p.line')
    .evaluateAll((ps) =>
      ps.map((p) => {
        const copy = p.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.continue-ghost').forEach((g) => g.remove());
        return [(p as HTMLElement).dataset.lineType, copy.textContent];
      }),
    );

async function exportFountain(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Fountain (.fountain)' }).click();
  const chunks: Buffer[] = [];
  for await (const c of await (await download).createReadStream()) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

test('in a screenplay: accept a fix, a continuation and a note’s suggestion; after a reload the Fountain holds all three', async ({ page, claude }) => {
  await claude.install(page.context());
  claude.fixes = [{ find: 'teh', replace: 'the', kind: 'typo' }];
  claude.streamText = '\n\nA ferry horn sounds.';
  claude.notes = [
    { quote: 'Mara waits', kind: 'unfilmable', note: 'Claude’s own words', suggestion: { find: 'waits', replace: 'paces' } },
  ];

  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(sceneText(page)).toBeVisible();

  // a key switches the assistant on, as in a novel
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByLabel('Repeat passphrase', { exact: true }).fill(PASSPHRASE);
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  await expect(page.getByRole('radiogroup', { name: 'Notes on my scene' }).getByLabel('On')).toBeChecked();
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await page.getByRole('navigation', { name: 'Binder' }).locator('a[data-row]').click();
  await expect(sceneText(page)).toBeVisible();

  await sceneText(page).click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Mara waits on teh dock, watching the black water for the lights of the late ferry.');

  // the fix goes into the action line
  await expect
    .poll(() => shown(page), { timeout: 10_000 })
    .toEqual([
      ['scene', 'INT. DOCK - NIGHT'],
      ['action', 'Mara waits on the dock, watching the black water for the lights of the late ferry.'],
    ]);
  const fix = claude.of('fix')[0]!;
  expect(JSON.stringify(fix.body)).toContain('This draft is a screenplay, written in Fountain.');

  // the continuation: one new element, shown grey; Tab accepts it
  await expect(page.locator('.continue-ghost')).toHaveText('A ferry horn sounds.', { timeout: 10_000 });
  await page.keyboard.press('Tab');
  await expect
    .poll(() => shown(page))
    .toEqual([
      ['scene', 'INT. DOCK - NIGHT'],
      ['action', 'Mara waits on the dock, watching the black water for the lights of the late ferry.'],
      ['action', 'A ferry horn sounds.'],
    ]);

  // the note: an unfilmable one, whose suggestion is applied from the panel
  await page.getByRole('tab', { name: 'Assistant' }).click();
  const notes = page.getByRole('region', { name: 'Claude’s notes' });
  await notes.getByRole('button', { name: 'Check this scene' }).click();
  await expect(notes.getByText('“Mara waits” tells us a thought. Show it with an action?')).toBeVisible({ timeout: 10_000 });
  await expect(notes.getByText('Unfilmable')).toBeVisible();
  await notes.getByRole('button', { name: 'Apply note 1: “waits” to “paces”' }).click();
  const final = [
    ['scene', 'INT. DOCK - NIGHT'],
    ['action', 'Mara paces on the dock, watching the black water for the lights of the late ferry.'],
    ['action', 'A ferry horn sounds.'],
  ];
  await expect.poll(() => shown(page)).toEqual(final);

  await page.waitForTimeout(800);
  await page.reload();
  await expect(sceneText(page)).toContainText('A ferry horn sounds.');
  await expect.poll(() => shown(page)).toEqual(final);
  expect(await exportFountain(page)).toBe(
    'Title: Harbour Lights\n\nINT. DOCK - NIGHT\n\nMara paces on the dock, watching the black water for the lights of the late ferry.\n\nA ferry horn sounds.\n',
  );
  expect(claude.calls.every((c) => c.key === TEST_KEY)).toBe(true);
});
