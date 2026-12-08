import { expect, type Page } from '@playwright/test';

/**
 * From a book: its storage screen, through the header's save status, which links there (step 6b).
 * Storage is no longer a header button; Settings has a Storage section that leads to the same screen.
 */
export async function openStorage(page: Page): Promise<void> {
  await page.getByRole('banner').locator('a.topbar-status').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeVisible();
}

/**
 * Every row of one of this browser's databases, as text: what only reads must leave it exactly as
 * it was. The book database by default; `inkcomplete-pictures` holds the pictures' bytes.
 */
export function bookRows(page: Page, database = 'inkcomplete'): Promise<string> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const out: Record<string, unknown> = {};
    for (const store of Array.from(db.objectStoreNames)) {
      out[store] = await new Promise<unknown[]>((resolve, reject) => {
        const r = db.transaction(store).objectStore(store).getAll();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    db.close();
    return JSON.stringify(out);
  }, database);
}
