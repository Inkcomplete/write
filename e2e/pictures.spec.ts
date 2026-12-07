// Pictures in the text, in the built app (step 7, Task 5): a camera photo through `Insert picture`,
// stored without its location; the keys around a picture; a pasted web picture never fetched.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const FIXTURE = fileURLToPath(new URL('fixtures/pictures/camera-gps.jpg', import.meta.url));

async function newBookWithScene(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
}

/** Every picture's bytes in this browser's picture database, as latin1 text. */
async function storedPictures(page: Page): Promise<{ path: string; text: string; head: number[] }[]> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('inkcomplete-pictures');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('pictureBytes').objectStore('pictureBytes').getAll();
          req.onsuccess = () =>
            resolve(
              (req.result as { path: string; bytes: Uint8Array }[]).map(({ path, bytes }) => {
                let text = '';
                for (const b of bytes) text += String.fromCharCode(b);
                return { path, text, head: [...bytes.slice(0, 3)] };
              }),
            );
        };
      }),
  );
}

async function insertFixture(page: Page, description: string, caption = '') {
  await page.getByRole('button', { name: 'Insert picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert a picture' });
  await expect(dialog.getByText('Location and camera details are removed from pictures you add.')).toBeVisible();
  await dialog.getByLabel('Choose a file').setInputFiles(FIXTURE);
  await expect(dialog.locator('img.picture-preview')).toBeVisible();
  await dialog.getByLabel('Describe the picture').fill(description);
  if (caption) await dialog.getByLabel('Caption (optional)').fill(caption);
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(dialog).toBeHidden();
}

test('a camera photo goes in turned the right way up, without its location, and stays after a reload', async ({ page }) => {
  await newBookWithScene(page, 'Pictures');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('The weir at dawn.');
  await insertFixture(page, 'A heron on the weir', 'At dawn');
  const img = page.locator('.manuscript figure.picture img');
  await expect(img).toHaveAttribute('alt', 'A heron on the weir');
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('.manuscript figure.picture figcaption')).toHaveText('At dawn');
  // Words: the picture adds none.
  await expect(page.getByText('4 words').first()).toBeVisible();

  const [stored] = await storedPictures(page);
  expect(stored!.path).toMatch(/^images\/[a-z0-9]{12}\.jpg$/);
  expect(stored!.head).toEqual([0xff, 0xd8, 0xff]);
  for (const marker of ['Exif', 'InkLeak', 'xmpmeta', 'MM\0*']) expect(stored!.text).not.toContain(marker);
  // Orientation applied: 20 wide, 40 high.
  expect(await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([20, 40]);

  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator('.manuscript figure.picture img')).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('.manuscript figure.picture figcaption')).toHaveText('At dawn');
});

test('Backspace after a picture selects it, the next press removes it, undo brings it back; the bar acts on it', async ({ page }) => {
  await newBookWithScene(page, 'Keys');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Before.');
  await insertFixture(page, 'A heron');
  await page.keyboard.type('After.');
  const figure = page.locator('.manuscript figure.picture');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await expect(figure).toHaveClass(/selected/);
  await expect(page.getByRole('group', { name: 'Picture' })).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(figure).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(figure).toHaveCount(1);
  // Arrow keys move across the picture: up from the text after it selects it.
  await page.getByText('After.').click({ timeout: 4000 });
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await expect(figure).toHaveClass(/selected/);
  await page.keyboard.press('ArrowRight');
  await expect(figure).not.toHaveClass(/selected/);
  await page.keyboard.press('ArrowUp');
  await expect(figure).toHaveClass(/selected/);
  await page.getByRole('group', { name: 'Picture' }).getByRole('button', { name: 'Remove from this scene' }).click({ timeout: 4000 });
  await expect(figure).toHaveCount(0);
  await expect(page.getByLabel('Scene text')).toContainText('Before.After.');
});

test('a picture pasted from a web page is never fetched and never becomes a picture', async ({ page }) => {
  await newBookWithScene(page, 'Paste');
  const elsewhere: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost:4173/') && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) elsewhere.push(r.url());
  });
  await page.getByLabel('Scene text').click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<p>Look <img src="https://example.com/heron.jpg"> here</p><img src="https://example.com/y.png">');
    data.setData('text/plain', 'Look here');
    document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByLabel('Scene text')).toContainText('Look');
  await page.waitForTimeout(500);
  await expect(page.locator('.manuscript figure.picture')).toHaveCount(0);
  await expect(page.locator('.manuscript img')).toHaveCount(0);
  expect(elsewhere).toEqual([]);
});
