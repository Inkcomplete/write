// Shared steps for the history, trash and find specs (step 8): a book, its scenes, and what this
// browser has stored. Nothing here sleeps: a save is waited for by reading the browser's own
// database until the text is there.
import { expect, type Page } from '@playwright/test';
import { APP_ORIGIN } from './app';

export function binder(page: Page) {
  return page.getByRole('navigation', { name: 'Binder' });
}

/**
 * A scene's (or entry's) link in the left column. A short title must not match the book's own
 * links there: `Book details`, `Find and replace`, `Pictures`, `Sharing`, `Trash`, `Wordict · progress`.
 */
export function itemLink(page: Page, title: string) {
  return binder(page)
    .getByRole('link', { name: title, exact: true })
    .filter({ hasNotText: /^(Book details|Find and replace|Pictures( \(\d+\))?|Sharing|Trash( · \d+)?|Wordict · progress)$/ });
}

export async function newBook(page: Page, title: string, kind: 'novel' | 'screenplay' = 'novel') {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  if (kind === 'screenplay') await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Adds a scene (in the chapter that is selected, if any), names it, types its text and waits until it is stored. */
export async function addScene(page: Page, title: string, text: string) {
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  await expect(page.getByLabel('Scene text')).toBeVisible();
  await page.getByLabel('Scene title').fill(title);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(text);
  await expect(itemLink(page, title)).toBeVisible();
  await waitStored(page, text);
}

export async function openScene(page: Page, title: string) {
  await itemLink(page, title).click();
  await expect(page.getByLabel('Scene title')).toHaveValue(title);
}

/** Types at the end of the open scene. */
export async function typeAtEnd(page: Page, text: string) {
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

/** Every text file of every book in this browser's main database, path → text. */
export async function storedFiles(page: Page): Promise<Array<{ path: string; text: string }>> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('inkcomplete');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('files').objectStore('files').getAll();
          req.onsuccess = () => {
            resolve((req.result as Array<{ path: string; text: string }>).map(({ path, text }) => ({ path, text })));
            open.result.close();
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );
}

/** Waits until a stored text file holds `text` (the save of what was typed has reached the database). */
export async function waitStored(page: Page, text: string, folder = 'manuscript/') {
  await expect
    .poll(async () => (await storedFiles(page)).some((f) => f.path.startsWith(folder) && f.text.includes(text)), {
      message: `a stored file in ${folder} holds “${text}”`,
    })
    .toBe(true);
}

/** Whether the page can be scrolled sideways. */
export function sideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

/** Every request this page makes to a host other than the app's own. */
export function awayRequests(page: Page): string[] {
  const away: string[] = [];
  page.on('request', (r) => {
    const url = r.url();
    if (url.startsWith('blob:') || url.startsWith('data:')) return;
    if (new URL(url).origin !== APP_ORIGIN) away.push(url);
  });
  return away;
}
