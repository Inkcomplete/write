// Book details, end to end (step 9, T6; preflight F1, F2, F14–F16, F35, F36): the page in a
// novel's left column, saved in the book as the writer types and still there after a reload; the
// two checks that refuse or warn (language code, ISBN); renaming the book; nothing for a screenplay.
import { expect, test, type Page } from '@playwright/test';
import { binder, newBook } from './helpers/writing';

/** Every row of the book database, as text. */
function bookRows(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('inkcomplete');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const out: Record<string, unknown> = {};
    for (const name of Array.from(db.objectStoreNames)) {
      out[name] = await new Promise<unknown[]>((resolve, reject) => {
        const r = db.transaction(name).objectStore(name).getAll();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    db.close();
    return JSON.stringify(out);
  });
}

const details = (page: Page) => page.getByRole('region', { name: 'Book details' });

async function openDetails(page: Page) {
  await binder(page).getByRole('link', { name: 'Book details' }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/details$/);
  await expect(details(page).getByRole('heading', { level: 1, name: 'Book details' })).toBeVisible();
  await expect(details(page).getByText('What goes on the title page and into the e-book’s details. Saved in the book as you type.')).toBeVisible();
}

test('Book details are kept in the book: filled in, still there after a reload', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  const untouched = await bookRows(page);
  await openDetails(page);
  // Opening the page writes nothing.
  expect(await bookRows(page)).toBe(untouched);

  const d = details(page);
  await d.getByLabel('Subtitle').fill('A novel of the marshes');
  await d.getByLabel('Author', { exact: true }).fill('Ann Writer');
  await d.getByLabel('Language', { exact: true }).selectOption('en-GB');
  await d.getByRole('button', { name: 'Use the usual wording' }).click();
  await expect(d.getByLabel('Copyright notice')).toHaveValue(/^© \d{4} Ann Writer\. All rights reserved\.$/);
  await d.getByLabel('Dedication').fill('For Tom,\nwho knew the tides.');
  await d.getByLabel('About the author', { exact: true }).fill('Ann Writer lives by the sea.');
  await d.getByLabel('Heading').fill('About Ann');
  await d.getByLabel('Publisher').fill('Harbour Press');
  await d.getByLabel('ISBN').fill('978-0-306-40615-7');
  await d.getByLabel('ISBN').blur();
  await expect(d.getByText('This does not look like an ISBN. Check the digits.')).toHaveCount(0);
  // Saved in the book's own file, not on the device (G1).
  await expect.poll(async () => (await bookRows(page)).includes('978-0-306-40615-7')).toBe(true);
  const rows = await bookRows(page);
  for (const text of ['A novel of the marshes', 'Ann Writer', 'en-GB', 'who knew the tides.', 'Ann Writer lives by the sea.', 'About Ann', 'Harbour Press']) expect(rows).toContain(text);

  await page.reload();
  await expect(d.getByRole('heading', { level: 1, name: 'Book details' })).toBeVisible();
  await expect(d.getByLabel('Title', { exact: true })).toHaveValue('The Salt Road');
  await expect(d.getByLabel('Subtitle')).toHaveValue('A novel of the marshes');
  await expect(d.getByLabel('Author', { exact: true })).toHaveValue('Ann Writer');
  await expect(d.getByLabel('Language', { exact: true })).toHaveValue('en-GB');
  await expect(d.getByLabel('Copyright notice')).toHaveValue(/^© \d{4} Ann Writer\. All rights reserved\.$/);
  await expect(d.getByLabel('Dedication')).toHaveValue('For Tom,\nwho knew the tides.');
  await expect(d.getByLabel('About the author', { exact: true })).toHaveValue('Ann Writer lives by the sea.');
  await expect(d.getByLabel('Heading')).toHaveValue('About Ann');
  await expect(d.getByLabel('Publisher')).toHaveValue('Harbour Press');
  await expect(d.getByLabel('ISBN')).toHaveValue('978-0-306-40615-7');
  // The link says where the writer is.
  await expect(binder(page).getByRole('link', { name: 'Book details' })).toHaveAttribute('aria-current', 'page');
});

test('an ISBN that does not check out is said and kept as typed; a language code is saved only when it is one; an empty title is refused; a new title renames the book', async ({ page }) => {
  await newBook(page, 'The Salt Road');
  await openDetails(page);
  const d = details(page);

  // ISBN: the last digit is wrong. The sentence shows, and the writer's text is still saved.
  await d.getByLabel('ISBN').fill('978-0-306-40615-8');
  await expect(d.getByText('This does not look like an ISBN. Check the digits.')).toBeVisible();
  await expect(d.getByLabel('ISBN')).toHaveAttribute('aria-invalid', 'true');
  await expect(d.getByLabel('ISBN')).toHaveAccessibleDescription(/This does not look like an ISBN\. Check the digits\./);
  await d.getByLabel('ISBN').blur();
  await expect.poll(async () => (await bookRows(page)).includes('978-0-306-40615-8')).toBe(true);

  // Language: a code that is not one is refused, and the last good one stays.
  await d.getByLabel('Language', { exact: true }).selectOption('other');
  const code = d.getByLabel('Language code');
  await expect(d.getByText('A code such as pt-BR or is.')).toBeVisible();
  await code.fill('pt-BR');
  await code.blur();
  await expect.poll(async () => (await bookRows(page)).includes('pt-BR')).toBe(true);
  await code.fill('not a code');
  await expect(d.getByText('This does not look like a language code. Use one such as en-GB or sv.')).toBeVisible();
  await code.blur();
  await page.reload();
  await expect(d.getByLabel('Language', { exact: true })).toHaveValue('other');
  await expect(d.getByLabel('Language code')).toHaveValue('pt-BR');
  await expect(d.getByLabel('ISBN')).toHaveValue('978-0-306-40615-8');
  await expect(d.getByText('This does not look like an ISBN. Check the digits.')).toBeVisible();

  // Title: empty is refused; a new one renames the book everywhere it is shown.
  await d.getByLabel('Title', { exact: true }).fill('');
  await expect(d.getByText('Give the book a title first.')).toBeVisible();
  await d.getByLabel('Title', { exact: true }).fill('The Salt Road Home');
  await expect(d.getByText('Give the book a title first.')).toHaveCount(0);
  await d.getByLabel('Title', { exact: true }).blur();
  await expect(page.getByRole('heading', { name: 'The Salt Road Home' })).toBeVisible();
  await expect.poll(async () => (await bookRows(page)).includes('The Salt Road Home')).toBe(true);
  await page.goto('./');
  await expect(page.getByRole('link', { name: 'The Salt Road Home' }).first()).toBeVisible();
});

test('a screenplay has no Book details: no link, and the address shows nothing new', async ({ page }) => {
  await newBook(page, 'Harbour Lights', 'screenplay');
  await expect(binder(page)).toBeVisible();
  await expect(binder(page).getByRole('link', { name: 'Book details' })).toHaveCount(0);
  const before = await bookRows(page);
  await page.goto(page.url().replace(/#\/p\/([^/]+).*$/, '#/p/$1/details'));
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
  await expect(details(page)).toHaveCount(0);
  await expect(page.getByLabel('ISBN')).toHaveCount(0);
  expect(await bookRows(page)).toBe(before);
});
