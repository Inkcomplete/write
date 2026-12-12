// Word and Markdown export of a novel, end to end (step 6, Task 9a). The downloads are opened and
// read here: the .docx unzipped and its word/document.xml read, the .md read as text, both checked
// against the book's text. The book has a chapter with two scenes, a note page, a trashed scene, a
// post-it note and an untouched "Untitled chapter". Nothing in the run changes the book's stored
// rows. A screenplay still offers its own exports and not the new ones. Step 11: with `Include open
// notes` ticked the post-it note is a Word comment, the text is the same, and the box is off again.
import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { bookRows } from './helpers/book';

const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });

async function newBook(page: Page, title: string, kind: 'novel' | 'screenplay' = 'novel') {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  if (kind === 'screenplay') await page.getByLabel('A screenplay').check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function exportAs(page: Page, item: 'Word document (.docx)' | 'Markdown (.md)', chooseChapter?: string, notes = false) {
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
  const dialog = page.getByRole('dialog', { name: item === 'Markdown (.md)' ? 'Export as Markdown' : 'Export as a Word document' });
  await expect(dialog).toBeVisible();
  if (chooseChapter) await dialog.getByLabel('What to export').selectOption({ label: chooseChapter });
  if (notes) await dialog.getByRole('checkbox', { name: 'Include open notes' }).check();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export' }).click();
  const d = await download;
  const file = test.info().outputPath(d.suggestedFilename());
  await d.saveAs(file);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Export (save a copy)', exact: true })).toBeFocused();
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(file)) };
}

/** The text of each paragraph of word/document.xml, in order. */
function wordParagraphs(bytes: Uint8Array): string[] {
  const xml = strFromU8(unzipSync(bytes)['word/document.xml']!);
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => [...p[0].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join('')).filter(Boolean);
}

test('a novel exports as Word and as Markdown: the book’s text in binder order; no trash, note page or post-it note; nothing stored changes', async ({ page }) => {
  test.setTimeout(60_000);
  await newBook(page, 'The Salt Road');
  // A chapter with three scenes, from a manuscript.
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# The Crossing\n\n## Dawn\n\nThe river *dropped* overnight.\n\n## Ford\n\nNobody spoke.\n\n## Cut\n\nThis scene goes in the trash.\n'),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText('Imported 1 chapter, 3 scenes, 12 words.');
  // The third goes in the trash.
  await binder(page).getByRole('button', { name: 'Actions for Cut' }).click();
  await binder(page).getByRole('button', { name: 'Move to trash' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(binder(page).getByRole('link', { name: 'Cut' })).toHaveCount(0);
  // A post-it note on Dawn.
  await binder(page).getByRole('link', { name: 'Dawn' }).click();
  await page.getByLabel('Scene text').click();
  await page.getByRole('button', { name: /^Add a note \((Ctrl\+Alt|Cmd\+Option)\+M\)$/ }).click();
  await page.getByLabel('Note on the whole scene').fill('A post-it: check the tide.');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Note changes' })).toHaveText('Note added.');
  // A note page in the chapter.
  await binder(page).getByRole('button', { name: 'Add sketchpad' }).click();
  await expect(binder(page).getByRole('link', { name: 'Sketchpad Untitled sketchpad' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Sketchpad text' }).click();
  await page.keyboard.type('A sketchpad about tides.');
  // A second chapter, left as "Untitled chapter", with one scene.
  await page.getByRole('button', { name: 'Add chapter' }).click();
  const untitled = binder(page).getByRole('button', { name: /^Untitled chapter/ });
  await expect(untitled).toBeVisible();
  await untitled.click(); // chosen: the new scene goes inside it
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill('Bank');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Mara climbed out.');
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');
  // Wait until the scene's title and text are in the stored rows, not only on screen.
  await expect.poll(async () => { const rows = await bookRows(page); return rows.includes('title: Bank') && rows.includes('Mara climbed out.'); }).toBe(true);

  const before = await bookRows(page);

  // Word.
  const word = await exportAs(page, 'Word document (.docx)');
  expect(word.name).toBe('The Salt Road.docx');
  expect([...word.bytes.slice(0, 2)]).toEqual([0x50, 0x4b]); // a zip
  expect(wordParagraphs(word.bytes)).toEqual(['The Salt Road', 'The Crossing', 'The river dropped overnight.', '* * *', 'Nobody spoke.', 'Chapter 2', 'Mara climbed out.']);
  await expect(page.getByText('Exported 9 words to The Salt Road.docx.')).toBeVisible();

  // Markdown: exactly the stored text, headings and a break.
  const md = await exportAs(page, 'Markdown (.md)');
  expect(md.name).toBe('The Salt Road.md');
  expect(strFromU8(md.bytes)).toBe('# The Crossing\n\nThe river *dropped* overnight.\n\n***\n\nNobody spoke.\n\n# Chapter 2\n\nMara climbed out.\n');
  await expect(page.getByText('Exported 9 words to The Salt Road.md.')).toBeVisible();

  // One chapter.
  const one = await exportAs(page, 'Markdown (.md)', 'Chapter 2');
  expect(one.name).toBe('The Salt Road - Chapter 2.md');
  expect(strFromU8(one.bytes)).toBe('# Chapter 2\n\nMara climbed out.\n');

  for (const text of [strFromU8(unzipSync(word.bytes)['word/document.xml']!), strFromU8(md.bytes)]) {
    for (const absent of ['This scene goes in the trash.', 'A post-it: check the tide.', 'A sketchpad about tides.', 'Untitled sketchpad', 'Cut']) expect(text).not.toContain(absent);
  }
  expect(Object.keys(unzipSync(word.bytes))).not.toContain('word/comments.xml');

  // Word with `Include open notes` ticked (step 11): the post-it is a comment in the margin, the
  // text is the same; the box is off again the next time.
  const withNotes = await exportAs(page, 'Word document (.docx)', 'The whole book', true);
  const parts = unzipSync(withNotes.bytes);
  expect(strFromU8(parts['word/comments.xml']!)).toContain('A post-it: check the tide.');
  expect(wordParagraphs(withNotes.bytes)).toEqual(wordParagraphs(word.bytes));
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Word document (.docx)' }).click();
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Include open notes' })).not.toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  expect(await bookRows(page)).toBe(before);
});

test('a screenplay still offers exactly its own exports, not the Word and Markdown ones', async ({ page }) => {
  await newBook(page, 'Harbour Lights', 'screenplay');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['PDF', 'Final Draft (.fdx)', 'Fountain (.fountain)', 'Book as a zip file']);
});

for (const timezoneId of ['America/New_York', 'Pacific/Kiritimati']) {
  test.describe(`with the clock in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test('a novel still exports as a Word document', async ({ page }) => {
      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(timezoneId);
      await newBook(page, 'West of Greenwich');
      await page.getByLabel('Import a manuscript').setInputFiles({
        name: 'draft.md',
        mimeType: 'text/markdown',
        buffer: Buffer.from('# The Crossing\n\n## Dawn\n\nThe river dropped overnight.\n'),
      });
      await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText(/^Imported 1 chapter, 1 scene/);
      const { name, bytes } = await exportAs(page, 'Word document (.docx)');
      expect(name).toBe('West of Greenwich.docx');
      expect(wordParagraphs(bytes)).toContain('The river dropped overnight.');
      await expect(page.getByText('Could not export the Word document.')).toHaveCount(0);
    });
  });
}
