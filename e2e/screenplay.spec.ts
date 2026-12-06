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

test('set a line to Centred from the Line type picker; after a reload it is still centred', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await text.click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain on the boards.');

  const picker = page.getByRole('group', { name: 'Line type' });
  await picker.getByRole('radio', { name: 'Centred' }).check();
  await expect(text.locator('p.line').nth(1)).toHaveAttribute('data-line-type', 'centred');
  await expect(text).toBeFocused();
  await page.keyboard.type(' More.'); // the caret stayed where it was: the end of the line
  await expect(text.locator('p.line').nth(1)).toHaveText('Rain on the boards. More.');

  await page.waitForTimeout(800);
  await page.reload();
  const line = page.getByLabel('Scene text').locator('p.line').nth(1);
  await expect(line).toHaveAttribute('data-line-type', 'centred');
  await expect(line).toHaveText('Rain on the boards. More.');
  // the scene's title in the binder is its heading
  await expect(page.getByRole('navigation', { name: /binder/i }).or(page.locator('.binder')).getByText('INT. DOCK - NIGHT').first()).toBeVisible();
});

test('copy a whole character line and paste it onto the end of an action line: it joins as the name, no "@" (ruling P5)', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  const text = page.getByLabel('Scene text');
  await text.click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain.');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab'); // action → character
  await page.keyboard.type('mara'); // a lowercase name the writer chose: saved as "@mara"
  await page.keyboard.press('Enter');
  await page.keyboard.type('Late again.');

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('ControlOrMeta+c');
  // other apps get the line's saved bytes, so it keeps its type there
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('@mara');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('ControlOrMeta+v');

  const shown = () => text.locator('p.line').evaluateAll((ps) => ps.map((p) => [(p as HTMLElement).dataset.lineType, p.textContent]));
  await expect.poll(shown).toEqual([
    ['scene', 'INT. DOCK - NIGHT'],
    ['action', 'Rain.mara'],
    ['character', 'mara'],
    ['dialogue', 'Late again.'],
  ]);
});

test('the Export menu downloads a Final Draft file and a Fountain file with the scene', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain & *wind* on the boards.');

  const exportAs = async (item: string) => {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: item }).click();
    const d = await download;
    const stream = await d.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    return { name: d.suggestedFilename(), text: Buffer.concat(chunks).toString('utf8') };
  };

  const fdx = await exportAs('Final Draft (.fdx)');
  expect(fdx.name).toBe('Harbour Lights.fdx');
  expect(fdx.text).toContain('<FinalDraft DocumentType="Script" Template="No" Version="5">');
  expect(fdx.text).toContain('<Paragraph Type="Scene Heading"><Text>INT. DOCK - NIGHT</Text></Paragraph>');
  expect(fdx.text).toContain('<Text>Rain &amp; </Text><Text Style="Italic">wind</Text><Text> on the boards.</Text>');

  const fountain = await exportAs('Fountain (.fountain)');
  expect(fountain.name).toBe('Harbour Lights.fountain');
  expect(fountain.text).toBe('Title: Harbour Lights\n\nINT. DOCK - NIGHT\n\nRain & *wind* on the boards.\n');
});
