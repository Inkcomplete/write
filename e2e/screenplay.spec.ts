// A screenplay end to end: the home-screen choice, the script editor's Tab and Enter, a reload.
import { expect, test } from '@playwright/test';

test('write a screenplay scene with Tab and Enter; after a reload the text and line types are there', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Script' })).toBeVisible();
  await expect(page.getByLabel('Import a manuscript')).toHaveCount(0);

  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await text.click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter'); // a heading is followed by action
  await page.keyboard.type('Rain on the boards.');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab'); // action → character
  await page.keyboard.type('MARA');
  await page.keyboard.press('Enter'); // character → dialogue
  await page.keyboard.type('Late again.');

  const lines = text.locator('p.line');
  const expected = [
    ['scene', 'INT. DOCK - NIGHT'],
    ['action', 'Rain on the boards.'],
    ['character', 'MARA'],
    ['dialogue', 'Late again.'],
  ];
  const shown = () => lines.evaluateAll((ps) => ps.map((p) => [(p as HTMLElement).dataset.lineType, p.textContent]));
  await expect.poll(shown).toEqual(expected);

  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('Late again.');
  await expect.poll(shown).toEqual(expected);
});
