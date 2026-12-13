// Pictures in the text, in the built app (step 7, Task 5): a camera photo through `Insert picture`,
// stored without its location; the keys around a picture; a pasted web picture never fetched; and
// (Task 9b) the whole journey below.
import { expect, test as base, type Page } from '@playwright/test';
import { APP_ORIGIN } from './helpers/app';
import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';

const test = base.extend<{ google: FakeGoogle }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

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
  // Focus goes back to the text a moment after the dialog closes: a key pressed before that is not the text's.
  await expect(page.getByLabel('Scene text')).toBeFocused();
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

test('words copied with a picture of them (a word processor, a spreadsheet) are pasted as words', async ({ page }) => {
  await newBookWithScene(page, 'Paste words');
  await page.getByLabel('Scene text').click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<p>Copied from a word processor.</p>');
    data.setData('text/plain', 'Copied from a word processor.');
    data.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' }));
    document.querySelector('.ProseMirror')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByLabel('Scene text')).toContainText('Copied from a word processor.');
  await expect(page.getByRole('dialog', { name: 'Insert a picture' })).toHaveCount(0);
});

test('a picture pasted from a web page is never fetched and never becomes a picture', async ({ page }) => {
  await newBookWithScene(page, 'Paste');
  const elsewhere: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(`${APP_ORIGIN}/`) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) elsewhere.push(r.url());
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

test('the Pictures page and the cover: from the left column, never the header; the cover reaches the home screen', async ({ page }) => {
  await newBookWithScene(page, 'Covers');
  // The header holds only the five tools, the save status and Settings.
  await expect(page.getByRole('banner').getByRole('link', { name: /Pictures/ })).toHaveCount(0);
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await binder.getByRole('link', { name: 'Pictures' }).click();
  await expect(page).toHaveURL(/#\/p\/[^/]+\/pictures$/);
  const main = page.locator('main.editor-pane');
  await expect(main.getByRole('heading', { name: 'Pictures', level: 1 })).toBeVisible();
  await expect(main.getByText('No pictures yet. Add cover art or pictures for your scenes.')).toBeVisible();

  await main.getByLabel('Add pictures').setInputFiles(FIXTURE);
  await expect(main.getByText('Needs a description')).toBeVisible();
  await expect(main.getByText(/^1 picture · \d+ kB$/)).toBeVisible();
  await expect(binder.getByRole('link', { name: 'Pictures (1)' })).toBeVisible();
  // A small copy, made in the browser from the stored bytes.
  const thumb = main.locator('.picture-tile img');
  await expect(thumb).toHaveAttribute('src', /^blob:/);

  await main.getByRole('button', { name: 'Actions for Picture with no description yet' }).click();
  await main.getByRole('button', { name: 'Edit description' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit description' });
  await dialog.getByLabel('Describe the picture').fill('A heron on the weir');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(main.getByRole('img', { name: 'A heron on the weir' })).toBeVisible();
  await expect(main.getByText('Needs a description')).toHaveCount(0);

  await main.getByRole('button', { name: 'Actions for A heron on the weir' }).click();
  await main.getByRole('button', { name: 'Use as cover' }).click();
  await expect(main.getByText('Cover', { exact: true })).toBeVisible();
  await expect(binder.getByRole('button', { name: 'Cover of Covers. Change the cover' }).locator('img')).toHaveAttribute('src', /^blob:/);

  await page.getByRole('link', { name: 'All books' }).click();
  await expect(page.getByRole('img', { name: 'Covers' })).toHaveAttribute('src', /^blob:/);
});

// ---- The whole journey (step 7, Task 9b) -------------------------------------------------------
// Paste and drop of a picture file, a refused file, the trash with its warning, the book zip there
// and back byte for byte, the Word and Markdown exports, a second device through Drive, the quota,
// and the Pictures page at phone width. The real-path intake checks (orientation, scaling, no
// location or camera details, transparency) are in pictureIntake.spec.ts.

const fixtureBytes = (name: string) => readFileSync(fileURLToPath(new URL(`fixtures/pictures/${name}`, import.meta.url)));

/** Every picture file in this browser's picture database (of every book), with its bytes. */
async function pictureFiles(page: Page): Promise<Array<[string, Buffer]>> {
  const rows = await page.evaluate(
    () =>
      new Promise<{ path: string; b64: string }[]>((resolve, reject) => {
        const open = indexedDB.open('inkcomplete-pictures');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('pictureBytes').objectStore('pictureBytes').getAll();
          req.onsuccess = () =>
            resolve(
              (req.result as { path: string; bytes: Uint8Array }[]).map(({ path, bytes }) => {
                let s = '';
                for (const b of bytes) s += String.fromCharCode(b);
                return { path, b64: btoa(s) };
              }),
            );
        };
      }),
  );
  return rows.map((r) => [r.path, Buffer.from(r.b64, 'base64')]);
}

/** A file of these bytes, given to the scene text as a paste or a drop. */
async function giveFile(page: Page, how: 'paste' | 'drop', bytes: Buffer, name: string, type: string) {
  await page.evaluate(
    ({ how: h, b64, name: n, type: t }) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], n, { type: t }));
      const target = document.querySelector('.ProseMirror')!;
      const box = target.getBoundingClientRect();
      const event =
        h === 'paste'
          ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: box.left + 10, clientY: box.bottom - 5 });
      target.dispatchEvent(event);
    },
    { how, b64: bytes.toString('base64'), name, type },
  );
}

async function describeAndInsert(page: Page, description: string) {
  const dialog = page.getByRole('dialog', { name: 'Insert a picture' });
  await expect(dialog.locator('img.picture-preview')).toBeVisible();
  await dialog.getByLabel('Describe the picture').fill(description);
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(dialog).toBeHidden();
}

test('a picture file pasted or dropped on the text opens the dialog with it; a file that is not a picture is refused with its sentence', async ({ page }) => {
  await newBookWithScene(page, 'Paste and drop');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('First.');
  await giveFile(page, 'paste', fixtureBytes('camera-gps.jpg'), 'heron.jpg', 'image/jpeg');
  await describeAndInsert(page, 'A pasted heron');
  await expect(page.locator('.manuscript figure.picture img[alt="A pasted heron"]')).toHaveAttribute('src', /^blob:/);

  await giveFile(page, 'drop', fixtureBytes('transparent-gps.png'), 'map.png', 'image/png');
  await describeAndInsert(page, 'A dropped map');
  await expect(page.locator('.manuscript figure.picture img[alt="A dropped map"]')).toHaveAttribute('src', /^blob:/);
  const files = await pictureFiles(page);
  expect(files.map(([p]) => p.replace(/[a-z0-9]{12}/, 'ID')).sort()).toEqual(['images/ID.jpg', 'images/ID.png']);

  // An SVG named like a PNG: refused, and nothing is stored.
  await page.getByRole('button', { name: 'Insert picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert a picture' });
  await dialog.getByLabel('Choose a file').setInputFiles(fileURLToPath(new URL('fixtures/pictures/drawing.png', import.meta.url)));
  await expect(dialog.getByText('This file is not a picture Inkcomplete can use. Try a JPEG or PNG.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(await pictureFiles(page)).toHaveLength(2);
  await expect(page.locator('.manuscript figure.picture')).toHaveCount(2);
});

test('with no room left in the browser the picture is refused with its sentence, and no reference is left behind', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, 'estimate', { value: () => Promise.resolve({ quota: 50_000_000, usage: 49_999_000 }) });
  });
  await newBookWithScene(page, 'Full');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('No room.');
  await page.getByRole('button', { name: 'Insert picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert a picture' });
  await dialog.getByLabel('Choose a file').setInputFiles(FIXTURE);
  await expect(dialog.getByText('There is not enough room in this browser’s storage for this picture.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.manuscript figure.picture')).toHaveCount(0);
  expect(await pictureFiles(page)).toEqual([]);
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel('Scene text')).toHaveText('No room.');
});

test('Move to trash on the Pictures page says where the picture is used; the scene keeps its line and shows an empty frame', async ({ page }) => {
  await newBookWithScene(page, 'Trash');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Before.');
  await insertFixture(page, 'A heron');
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await binder.getByRole('link', { name: 'Pictures (1)' }).click();
  const main = page.locator('main.editor-pane');
  await main.getByRole('button', { name: /^Actions for / }).click();
  await main.getByRole('button', { name: 'Move to trash' }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('This picture is used in 1 place. They will show an empty frame.');
  await confirm.getByRole('button', { name: 'Move to trash' }).click();
  await expect(main.getByText('No pictures yet. Add cover art or pictures for your scenes.')).toBeVisible();
  await expect(binder.getByRole('link', { name: 'Pictures', exact: true })).toBeVisible();
  // The bytes are in the trash, not gone.
  expect((await pictureFiles(page)).map(([p]) => p)).toEqual([expect.stringMatching(/^trash\/[a-z0-9]{12}\.jpg$/)]);
  await binder.getByRole('link', { name: 'Untitled scene' }).click();
  await expect(page.locator('.manuscript figure.picture')).toContainText('This picture is in the trash. Restore it from the Trash screen.');
  await expect(page.locator('.manuscript figure.picture img')).toHaveCount(0);
});

test('Replace picture… on the Pictures page: a picture used in two scenes changes in both, each keeps its description, and a reload shows the same', async ({ page }) => {
  await newBookWithScene(page, 'Replace');
  await page.getByLabel('Scene title').fill('Weir');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('The water ran high.');
  await insertFixture(page, 'Heron at the weir', 'At dawn');
  // A second scene uses the same picture, from the book, with a description of its own.
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene title').fill('Marsh');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('Reeds.');
  await page.getByRole('button', { name: 'Insert picture' }).click();
  const insert = page.getByRole('dialog', { name: 'Insert a picture' });
  await insert.getByRole('button', { name: 'Heron at the weir' }).click();
  await insert.getByLabel('Describe the picture').fill('Heron in the marsh');
  await insert.getByRole('button', { name: 'Insert' }).click();
  await expect(insert).toBeHidden();
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');
  const shown = page.locator('.manuscript figure.picture img');
  const size = () => shown.evaluate((el: HTMLImageElement) => (el.complete && el.naturalWidth ? [el.naturalWidth, el.naturalHeight] : null));
  await expect.poll(size).toEqual([20, 40]);
  const before = await pictureFiles(page);
  expect(before).toHaveLength(1);

  await binder.getByRole('link', { name: 'Pictures (1)' }).click();
  const main = page.locator('main.editor-pane');
  await main.getByRole('button', { name: 'Actions for Heron at the weir' }).click();
  const chooser = page.waitForEvent('filechooser');
  await main.getByRole('button', { name: 'Replace picture…' }).click();
  await (await chooser).setFiles(fileURLToPath(new URL('fixtures/pictures/transparent-gps.png', import.meta.url)));
  const question = page.getByRole('dialog', { name: 'This picture is used in 2 places. Replacing it changes all of them.' });
  await question.getByRole('button', { name: 'Replace' }).click();
  await expect(main.getByText('Picture replaced. It changed in 2 places.')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Actions for Heron at the weir' })).toBeFocused();
  // The new file is stored as a PNG under a new id; the old one is in the trash.
  const after = (await pictureFiles(page)).map(([path]) => path).sort();
  expect(after).toEqual([expect.stringMatching(/^images\/[a-z0-9]{12}\.png$/), before[0]![0].replace('images/', 'trash/')]);

  const check = async () => {
    for (const [title, description, caption] of [
      ['Weir', 'Heron at the weir', 'At dawn'],
      ['Marsh', 'Heron in the marsh', ''],
    ] as const) {
      await binder.getByRole('link', { name: title }).click();
      await expect(page.getByLabel('Scene title')).toHaveValue(title);
      await expect(shown).toHaveAttribute('alt', description);
      await expect.poll(size).toEqual([40, 20]);
      if (caption) await expect(page.locator('.manuscript figure.picture figcaption')).toHaveText(caption);
    }
  };
  await check();
  await page.reload();
  await expect(binder).toBeVisible();
  await check();
});

/** A book with a picture in a scene (with a caption) and the same picture as its cover. */
async function bookWithPictureAndCover(page: Page, title: string) {
  await newBookWithScene(page, title);
  await page.getByLabel('Scene title').fill('Weir');
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('The water ran high.');
  await insertFixture(page, 'A heron on the weir', 'At dawn');
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await binder.getByRole('link', { name: 'Pictures (1)' }).click();
  const main = page.locator('main.editor-pane');
  await main.getByRole('button', { name: 'Actions for A heron on the weir' }).click();
  await main.getByRole('button', { name: 'Use as cover' }).click();
  await expect(binder.getByRole('button', { name: `Cover of ${title}. Change the cover` }).locator('img')).toHaveAttribute('src', /^blob:/);
  await binder.getByRole('link', { name: 'Weir' }).click();
  await expect(page.locator('.topbar-status')).toHaveText('Saved on this device');
  const files = await pictureFiles(page);
  expect(files).toHaveLength(1);
  const [[path, bytes]] = files;
  return { path: path!, bytes: bytes! };
}

async function download(page: Page, item: string, dialogName?: string) {
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  const done = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: item }).click();
  if (dialogName) await page.getByRole('dialog', { name: dialogName }).getByRole('button', { name: 'Export' }).click();
  const d = await done;
  const file = test.info().outputPath(d.suggestedFilename());
  await d.saveAs(file);
  return { name: d.suggestedFilename(), file, bytes: new Uint8Array(readFileSync(file)) };
}

test('the book zip carries the picture byte for byte, and opens again as a new book with the picture and the cover', async ({ page }) => {
  const { path, bytes } = await bookWithPictureAndCover(page, 'Herons');
  const zip = await download(page, 'Book as a zip file');
  const entries = unzipSync(zip.bytes);
  const inZip = Object.keys(entries).find((n) => n.endsWith(path));
  expect(inZip).toBeTruthy();
  expect(Buffer.from(entries[inZip!]!).equals(bytes)).toBe(true);
  const manifest = JSON.parse(strFromU8(entries[Object.keys(entries).find((n) => n.endsWith('project.json'))!]!));
  const id = path.slice('images/'.length, -'.jpg'.length);
  expect(manifest.cover).toBe(id);
  expect(manifest.pictures).toEqual([expect.objectContaining({ id, ext: 'jpg', description: 'A heron on the weir' })]);

  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByLabel('Open a book from a zip file').setInputFiles(zip.file);
  const rows = page.locator('.books li').filter({ hasText: 'Herons' });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByRole('img', { name: 'Herons' })).toHaveAttribute('src', /^blob:/);
  await rows.nth(1).getByRole('link').click();
  await page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'Weir' }).click();
  await expect(page.locator('.manuscript figure.picture img')).toHaveAttribute('alt', 'A heron on the weir');
  await expect(page.locator('.manuscript figure.picture figcaption')).toHaveText('At dawn');
  // Both books hold the picture, at the same path, with the same bytes (one copy each).
  const all = await pictureFiles(page);
  expect(all.map(([p]) => p)).toEqual([path, path]);
  for (const [, b] of all) expect(b.equals(bytes)).toBe(true);
});

test('the Word export holds the picture with its description, its caption and the cover; the Markdown export is a zip with book.md and the picture', async ({ page }) => {
  const { path, bytes } = await bookWithPictureAndCover(page, 'Herons');
  const word = await download(page, 'Word document (.docx)', 'Export as a Word document');
  expect(word.name).toBe('Herons.docx');
  const docx = unzipSync(word.bytes);
  const media = Object.keys(docx).filter((n) => n.startsWith('word/media/')).sort();
  // The cover and the scene's picture are the same picture: one part.
  expect(media).toEqual(['word/media/image1.jpg']);
  expect(Buffer.from(docx['word/media/image1.jpg']!).equals(bytes)).toBe(true);
  const xml = strFromU8(docx['word/document.xml']!);
  // The cover first, then the scene's picture, each with the description as alt text.
  expect([...xml.matchAll(/<wp:docPr [^>]*descr="([^"]*)"/g)].map((m) => m[1])).toEqual(['A heron on the weir', 'A heron on the weir']);
  expect(xml).toContain('>At dawn<');
  expect(xml.indexOf('<wp:docPr')).toBeLessThan(xml.indexOf('>Herons<'));
  const id = path.slice('images/'.length, -'.jpg'.length);
  for (const name of Object.keys(docx)) expect(strFromU8(docx[name]!, true)).not.toContain(id);
  await expect(page.getByText('Exported 4 words to Herons.docx.')).toBeVisible();

  const md = await download(page, 'Markdown (.md)', 'Export as Markdown');
  expect(md.name).toBe('Herons.zip');
  const mdZip = unzipSync(md.bytes);
  expect(Object.keys(mdZip)).toEqual(['book.md', path]);
  expect(strFromU8(mdZip['book.md']!)).toContain(`![A heron on the weir](${path} "At dawn")`);
  expect(Buffer.from(mdZip[path]!).equals(bytes)).toBe(true);
});

test('a second device opens the book from Google Drive: the text first, then the picture and the cover, byte for byte', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B');
  const { path, bytes } = await bookWithPictureAndCover(a.page, 'Herons');
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('Linked. It will be saved to Google Drive in a moment.');
  // The text and the picture reach Drive; the picture as bytes, unchanged.
  const folder = () => google.bookFolders().find((f) => f.name === 'Herons')!;
  await expect.poll(() => (google.bookFolders().length ? [...google.bookPictures(folder()).keys()] : [])).toEqual([path]);
  expect(Buffer.from(google.bookPictures(folder()).get(path)!).equals(bytes)).toBe(true);
  expect([...google.book('Herons').values()].join('\n')).toContain(`![A heron on the weir](${path} "At dawn")`);

  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open Herons' }).click();
  await expect(b.page.getByRole('heading', { name: 'Herons' })).toBeVisible();
  await b.page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'Weir' }).click();
  await expect(b.page.getByLabel('Scene text')).toContainText('The water ran high.');
  const img = b.page.locator('.manuscript figure.picture img');
  await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
  await expect(img).toHaveAttribute('alt', 'A heron on the weir');
  const onB = await pictureFiles(b.page);
  expect(onB.map(([p]) => p)).toEqual([path]);
  expect(onB[0]![1].equals(bytes)).toBe(true);
  await expect(b.page.getByRole('navigation', { name: 'Binder' }).getByRole('button', { name: 'Cover of Herons. Change the cover' }).locator('img')).toHaveAttribute('src', /^blob:/);
  await b.page.getByRole('link', { name: 'All books' }).click();
  await expect(b.page.getByRole('img', { name: 'Herons' })).toHaveAttribute('src', /^blob:/);
});

test('at 390 px the Pictures page has no sideways scroll', async ({ page }) => {
  await newBookWithScene(page, 'Narrow');
  await page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: 'Pictures' }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  const main = page.locator('main.editor-pane');
  await main.getByLabel('Add pictures').setInputFiles([FIXTURE, fileURLToPath(new URL('fixtures/pictures/transparent-gps.png', import.meta.url))]);
  await expect(main.locator('.picture-tile img')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

// ---- Pictures in the trash (step 8) ----

function trashPage(page: Page) {
  return page.getByRole('region', { name: 'Trash', exact: true });
}
function trashLink(page: Page) {
  return page.getByRole('navigation', { name: 'Binder' }).getByRole('link', { name: /^Trash( · \d+)?$/ });
}
/** From the Pictures page: the picture's actions, Move to trash, confirmed. */
async function trashPicture(page: Page, description: string) {
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await binder.getByRole('link', { name: /^Pictures \(\d+\)$/ }).click();
  const main = page.locator('main.editor-pane');
  await main.getByRole('button', { name: `Actions for ${description}` }).click();
  await main.getByRole('button', { name: 'Move to trash' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(main.getByText('No pictures yet. Add cover art or pictures for your scenes.')).toBeVisible();
}

test('a picture in the trash: listed with its description, restored with the same bytes so the scene shows it again (not the cover again), then deleted for good', async ({ page }) => {
  const { path, bytes } = await bookWithPictureAndCover(page, 'Herons');
  const binder = page.getByRole('navigation', { name: 'Binder' });
  await trashPicture(page, 'A heron on the weir');
  await expect(trashLink(page)).toHaveText('Trash · 1');

  await trashLink(page).click();
  const row = trashPage(page).getByRole('row', { name: /^A heron on the weir/ });
  await expect(row.getByRole('cell').first()).toHaveText('Picture');
  await expect(row.locator('img')).toHaveAttribute('src', /^blob:/);
  await trashPage(page).getByRole('button', { name: 'View A heron on the weir' }).click();
  await expect(page.getByRole('dialog').getByRole('img', { name: 'A heron on the weir' })).toHaveAttribute('src', /^blob:/);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // Restore: the same id, so the scene's line shows the picture again; the cover stays as it is now.
  await trashPage(page).getByRole('button', { name: 'Restore A heron on the weir' }).click();
  await expect(trashPage(page).getByRole('status')).toHaveText('Restored “A heron on the weir” to the pictures. Open it');
  await expect(trashLink(page)).toHaveText('Trash');
  await expect(binder.getByRole('link', { name: 'Pictures (1)' })).toBeVisible();
  const restored = await pictureFiles(page);
  expect(restored.map(([p]) => p)).toEqual([path]);
  expect(restored[0]![1].equals(bytes)).toBe(true);
  await expect(binder.getByText('Add a cover')).toBeVisible();
  await binder.getByRole('link', { name: 'Weir' }).click();
  await expect(page.locator('.manuscript figure.picture img')).toHaveAttribute('src', /^blob:/);
  await expect(page.locator('.manuscript figure.picture img')).toHaveAttribute('alt', 'A heron on the weir');

  // Delete for good: asks first; then the bytes are gone from this browser.
  await trashPicture(page, 'A heron on the weir');
  await trashLink(page).click();
  await trashPage(page).getByRole('button', { name: 'Delete A heron on the weir for good' }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('Delete this picture for good? This cannot be undone.');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Delete for good' }).click();
  await expect(trashPage(page).getByRole('status')).toHaveText('Deleted “A heron on the weir” for good.');
  await expect(trashPage(page)).toContainText('The trash is empty.');
  await expect.poll(async () => (await pictureFiles(page)).length).toBe(0);
  await binder.getByRole('link', { name: 'Weir' }).click();
  await expect(page.locator('.manuscript figure.picture')).toContainText('This picture is not in the book.');
});

test('two devices: a picture A restores from the trash comes back on B with its description; one A deletes for good leaves B too', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B');
  const { path, bytes } = await bookWithPictureAndCover(a.page, 'Herons');
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('Linked. It will be saved to Google Drive in a moment.');
  await a.page.goBack();
  const folder = () => google.bookFolders().find((f) => f.name === 'Herons')!;
  const inDrive = () => (google.bookFolders().length ? [...google.bookPictures(folder()).keys()] : []);
  await expect.poll(inDrive).toEqual([path]);

  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open Herons' }).click();
  const binderB = b.page.getByRole('navigation', { name: 'Binder' });
  await expect(binderB.getByRole('link', { name: 'Pictures (1)' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await pictureFiles(b.page)).map(([p]) => p)).toEqual([path]);

  /** A pushes (its 5 s wait brought forward) until Drive's pictures are `want`. */
  const pushA = async (want: string[]) =>
    expect
      .poll(async () => {
        await a.page.clock.fastForward(5_000);
        return inDrive();
      })
      .toEqual(want);
  const pullB = () => b.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const trashPath = path.replace(/^images\//, 'trash/');

  await trashPicture(a.page, 'A heron on the weir');
  await pushA([trashPath]);
  await pullB();
  await expect(trashLink(b.page)).toHaveText('Trash · 1');

  await trashLink(a.page).click();
  await trashPage(a.page).getByRole('button', { name: 'Restore A heron on the weir' }).click();
  await expect(trashPage(a.page).getByRole('status')).toHaveText('Restored “A heron on the weir” to the pictures. Open it');
  await pushA([path]);
  await pullB();
  await expect(trashLink(b.page)).toHaveText('Trash');
  await expect(binderB.getByRole('link', { name: 'Pictures (1)' })).toBeVisible();
  await binderB.getByRole('link', { name: 'Pictures (1)' }).click();
  await expect(b.page.locator('main.editor-pane').getByRole('button', { name: 'Actions for A heron on the weir' })).toBeVisible();
  const onB = await pictureFiles(b.page);
  expect(onB.map(([p]) => p)).toEqual([path]);
  expect(onB[0]![1].equals(bytes)).toBe(true);

  // B sees the trashing before A deletes for good. (Deleted for good before B saw it, the picture
  // B holds live is pushed back and returns everywhere: accepted, in the decisions file.)
  await trashPicture(a.page, 'A heron on the weir');
  await pushA([trashPath]);
  await pullB();
  await expect(trashLink(b.page)).toHaveText('Trash · 1');
  await trashLink(a.page).click();
  await trashPage(a.page).getByRole('button', { name: 'Delete A heron on the weir for good' }).click();
  await a.page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(trashPage(a.page).getByRole('status')).toHaveText('Deleted “A heron on the weir” for good.');
  await pushA([]);
  await pullB();
  await expect.poll(async () => (await pictureFiles(b.page)).length).toBe(0);
  await expect(trashLink(b.page)).toHaveText('Trash');
  await expect(binderB.getByRole('link', { name: 'Pictures', exact: true })).toBeVisible();
});
