// Step 5 end to end, the parts the other screenplay specs leave out: a keyboard-only scene with a
// reload mid-typing (read back from the saved file), the page status, the PDF, the book as a zip,
// a conflict with both texts on screen, a novel beside a screenplay, Escape then Tab, a phone-wide
// screen, and no request to any address but the app's own.
import { expect, test as base, type Page } from '@playwright/test';
import { APP_ORIGIN as ORIGIN } from './helpers/app';
import { openStorage } from './helpers/book';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { FakeGoogle } from './helpers/fakeGoogle';

const test = base.extend<{ google: FakeGoogle; requests: string[] }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
  // Every request of every page of the test's context; the run fails on any foreign address (10).
  requests: async ({ context }, use) => {
    const seen: string[] = [];
    context.on('request', (r) => seen.push(r.url()));
    await use(seen);
    const away = seen.filter((u) => !u.startsWith(`${ORIGIN}/`) && !u.startsWith('data:') && !u.startsWith('blob:'));
    expect(away, 'requests that left the origin').toEqual([]);
    expect(seen.length).toBeGreaterThan(0);
  },
});

const binder = (page: Page) => page.getByRole('navigation', { name: 'Binder' });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const lines = (page: Page) =>
  page.getByLabel('Scene text').locator('p.line').evaluateAll((ps) => ps.map((p) => [(p as HTMLElement).dataset.lineType, p.textContent]));

async function newBook(page: Page, title: string, kind: 'A screenplay' | 'A novel') {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('radio', { name: kind }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** A new scene in the book's first chapter (made if there is none) and the caret in its text. */
async function newScene(page: Page) {
  if ((await binder(page).locator('button.binder-folder').count()) === 0) await page.getByRole('button', { name: 'Add chapter' }).click();
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  await page.getByLabel('Scene text').click();
}

/** The files of the book as stored on this device (path → text). */
function stored(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('inkcomplete');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rows = await new Promise<{ path: string; text: string }[]>((res, rej) => {
      const r = db.transaction('files').objectStore('files').getAll();
      r.onsuccess = () => res(r.result as { path: string; text: string }[]);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return Object.fromEntries(rows.map((row) => [row.path, row.text]));
  });
}

/** The saved text of the one `.fountain` scene file, once it holds `expected`. */
const savedScene = (page: Page) => async () => {
  const files = await stored(page);
  return Object.entries(files)
    .filter(([p]) => p.endsWith('.fountain'))
    .map(([, t]) => t)
    .join('\n--\n');
};

async function download(page: Page, item: string): Promise<{ name: string; bytes: Buffer }> {
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: item }).click();
  const d = await pending;
  const chunks: Buffer[] = [];
  for await (const c of await d.createReadStream()) chunks.push(c as Buffer);
  return { name: d.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

test('(1) a scene typed with the keyboard only, with a reload in the middle of it, keeps every line and its type', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Harbour Lights', 'A screenplay');
  await newScene(page);
  const k = page.keyboard;
  await k.type('INT. DOCK - NIGHT');
  await k.press('Enter'); // heading → action
  await k.type('Rain on the boards.');
  await k.press('Enter');
  await k.press('Tab'); // action → character
  await k.type('MARA');
  await k.press('Enter'); // character → dialogue
  await k.press('Tab'); // dialogue → parenthetical
  await k.type('quietly');

  const first = [
    ['scene', 'INT. DOCK - NIGHT'],
    ['action', 'Rain on the boards.'],
    ['character', 'MARA'],
    ['parenthetical', '(quietly)'],
  ];
  await expect.poll(() => lines(page)).toEqual(first);
  // Reload once the work is saved: the saved Fountain holds what was typed so far.
  await expect.poll(savedScene(page)).toContain('MARA\n(quietly)');
  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('(quietly)');
  await expect.poll(() => lines(page)).toEqual(first);

  // Carry on from where the reload left off, with the keyboard.
  await page.getByLabel('Scene text').click();
  await k.press('Control+End');
  await k.press('Enter'); // parenthetical → dialogue
  await k.type('Late again.');
  await k.press('Enter'); // dialogue → action
  await k.press('Tab'); // action → character
  await k.press('Tab'); // → dialogue
  await k.press('Tab'); // → parenthetical
  await k.press('Tab'); // → transition
  await k.type('CUT TO:');
  const all = [
    ...first,
    ['dialogue', 'Late again.'],
    ['transition', 'CUT TO:'],
  ];
  await expect.poll(() => lines(page)).toEqual(all);
  await expect.poll(savedScene(page)).toContain('CUT TO:');
  await page.reload();
  await expect(page.getByLabel('Scene text')).toContainText('CUT TO:');
  await expect.poll(() => lines(page)).toEqual(all);
  const fountain = await savedScene(page)();
  expect(fountain).toContain('INT. DOCK - NIGHT\n\nRain on the boards.\n\nMARA\n(quietly)\nLate again.\n');
  expect(fountain).toContain('Late again.\n\nCUT TO:');
});

test('(2) the page status appears for a scene and grows when a long scene is pasted in', async ({ page, context, requests }) => {
  void requests;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await newBook(page, 'Long Night', 'A screenplay');
  await newScene(page);
  await page.keyboard.type('INT. DOCK - NIGHT');
  const status = page.locator('[data-page-status]');
  await expect(status).toHaveText('Page 1 of 1 · about 1 minute');

  const long = [
    'INT. DOCK - NIGHT',
    ...Array.from({ length: 120 }, (_, i) => `Rain keeps falling on the boards, and the boat ropes creak, number ${i + 1}.`),
  ].join('\n\n');
  await page.evaluate((t) => navigator.clipboard.writeText(t), long);
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByLabel('Scene text')).toContainText('number 120.');
  await expect(status).toHaveText(/^Page 1 of (\d+) · about \1 minutes$/);
  const pages = Number(/of (\d+)/.exec((await status.textContent()) ?? '')![1]);
  expect(pages).toBeGreaterThanOrEqual(3);
});

test('(3, 5) a script exports as PDF, Final Draft and Fountain, and as a zip that opens as a new book with identical scenes', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Harbour Lights', 'A screenplay');
  const scenes: [string, string][] = [
    ['INT. DOCK - NIGHT', 'Rain on the boards.'],
    ['EXT. PIER - DAY', 'Gulls – café.'],
  ];
  for (const [i, [heading, action]] of scenes.entries()) {
    await newScene(page);
    await page.keyboard.type(heading);
    await page.keyboard.press('Enter');
    await page.keyboard.type(action);
    await expect(binder(page).getByRole('link', { name: heading })).toBeVisible();
    await expect.poll(async () => Object.values(await stored(page)).filter((t) => t.includes(action)).length).toBe(1);
    expect(i).toBeLessThan(2);
  }

  const pdf = await download(page, 'PDF');
  expect(pdf.name).toBe('Harbour Lights.pdf');
  expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(pdf.bytes.subarray(-32).toString('latin1')).toContain('%%EOF');
  expect(pdf.bytes.length).toBeGreaterThan(1000);

  const fdx = await download(page, 'Final Draft (.fdx)');
  const fdxText = fdx.bytes.toString('utf8');
  expect(fdxText.startsWith('<?xml')).toBe(true);
  expect(fdxText).toMatch(/<FinalDraft [^>]*>[\s\S]*<\/FinalDraft>\s*$/);
  for (const [heading, action] of scenes) {
    expect(fdxText).toContain(`<Text>${heading}</Text>`);
    expect(fdxText).toContain(action);
  }

  const fountain = (await download(page, 'Fountain (.fountain)')).bytes.toString('utf8');
  for (const [heading, action] of scenes) expect(fountain).toContain(`${heading}\n\n${action}`);

  // The whole book as a zip: scenes are .fountain files, and a copy opened from it exports the same script.
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).click();
  const file = test.info().outputPath('book.zip');
  await (await pending).saveAs(file);
  const files = unzipSync(new Uint8Array(await readFile(file)));
  const sceneFiles = Object.keys(files).filter((p) => p.startsWith('manuscript/'));
  expect(sceneFiles).toHaveLength(2);
  expect(sceneFiles.every((p) => p.endsWith('.fountain'))).toBe(true);
  const zipped = sceneFiles.map((p) => strFromU8(files[p]!)).sort();

  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByLabel('Open a book from a zip file').setInputFiles(file);
  const books = page.locator('.books li').filter({ hasText: 'Harbour Lights' });
  await expect(books).toHaveCount(2);
  await books.nth(1).getByRole('link').click();
  await expect(binder(page).getByRole('link', { name: 'EXT. PIER - DAY' })).toBeVisible();
  expect((await download(page, 'Fountain (.fountain)')).bytes.toString('utf8')).toBe(fountain);
  // The copy stores its scenes as .fountain too: the same texts the zip held.
  const copy = Object.entries(await stored(page)).filter(([p]) => p.endsWith('.fountain')).map(([, t]) => t);
  for (const text of zipped) expect(copy).toContain(text);
});

test('(6) the same screenplay scene edited on two devices reaches the conflict screen with both texts, and Keep both loses none', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B');
  const status = (page: Page) => page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
  await newBook(a.page, 'Harbour Lights', 'A screenplay');
  await newScene(a.page);
  await a.page.keyboard.type('INT. DOCK - NIGHT');
  await a.page.keyboard.press('Enter');
  await a.page.keyboard.type('The boats came in.');
  await expect.poll(savedScene(a.page)).toContain('The boats came in.');
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(a.page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await a.page.goBack();
  await expect(status(a.page)).toHaveText('Saved to Google Drive');
  await b.page.goto('./#/storage');
  await b.page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await b.page.getByRole('button', { name: 'Open Harbour Lights' }).click();
  await expect(status(b.page)).toHaveText('Saved to Google Drive');
  for (const d of [a, b]) {
    await binder(d.page).getByRole('link', { name: 'INT. DOCK - NIGHT' }).click();
    await expect(d.page.getByLabel('Scene text')).toContainText('The boats came in.');
  }

  await a.setOffline(true);
  await b.setOffline(true);
  for (const [d, t] of [[a, ' From the north.'], [b, ' From the south.']] as const) {
    await d.page.getByLabel('Scene text').click();
    await d.page.keyboard.press('Control+End');
    await d.page.keyboard.type(t);
    await d.page.clock.fastForward(5_000);
    await expect(status(d.page)).toHaveText('Offline · 1 change waiting');
  }
  await a.setOffline(false);
  await expect(status(a.page)).toHaveText('Saved to Google Drive');
  await b.setOffline(false);
  await expect(status(b.page)).toHaveText('Needs your attention');
  await status(b.page).click();

  // The conflict screen shows the two whole texts, one on each side.
  const here = b.page.getByRole('region', { name: 'This device' });
  const there = b.page.getByRole('region', { name: 'Other device' });
  await expect(here).toContainText('The boats came in. From the south.');
  await expect(there).toContainText('The boats came in. From the north.');
  await b.page.setViewportSize({ width: 390, height: 844 });
  expect(await noSideScroll(b.page)).toBe(true);

  await b.page.getByRole('button', { name: 'Keep both' }).click();
  await expect(b.page.getByText('Nothing needs your attention.')).toBeVisible();
  await expect(status(b.page)).toHaveText('Saved to Google Drive');
  const texts = [...google.book('Harbour Lights')].filter(([p]) => p.startsWith('manuscript/')).map(([, t]) => t);
  expect(texts).toHaveLength(2);
  expect(texts.some((t) => t.includes('The boats came in. From the north.'))).toBe(true);
  expect(texts.some((t) => t.includes('The boats came in. From the south.'))).toBe(true);
  for (const d of [a, b]) {
    const away = d.requested.filter((u) => !u.startsWith(`${ORIGIN}/`) && !u.startsWith('https://www.googleapis.com/') && !u.startsWith('https://accounts.google.com/gsi/client') && !u.startsWith('data:') && !u.startsWith('blob:'));
    expect(away, `${d.name}: requests to other addresses`).toEqual([]);
  }
});

test('(7) a novel made in the same run still opens in the prose editor, with Markdown and Word import', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Script First', 'A screenplay');
  await newScene(page);
  await page.keyboard.type('INT. DOCK - NIGHT');
  await expect(page.getByRole('group', { name: 'Line type' })).toBeVisible();

  await page.getByRole('link', { name: 'All books' }).click();
  await newBook(page, 'The Salt Road', 'A novel');
  await expect(page.getByLabel('Import a Fountain file')).toHaveCount(0);
  await page.getByLabel('Import a manuscript').setInputFiles({
    name: 'draft.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# One\n\n## Dawn\n\nA b c.'),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText('Imported 1 chapter, 1 scene, 3 words.');
  await page.getByRole('link', { name: 'Dawn' }).click();
  await expect(page.getByLabel('Scene text')).toContainText('A b c.');
  await expect(page.getByLabel('Scene text').locator('p.line')).toHaveCount(0); // prose, not script lines
  await expect(page.getByRole('group', { name: 'Line type' })).toHaveCount(0);

  await page.getByLabel('Import a manuscript').setInputFiles('src/io/fixtures/sample.docx');
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toContainText('Imported');
  await page.getByRole('link', { name: 'Dawn' }).last().click();
  await expect(page.getByLabel('Scene text')).toContainText('Second scene text.');
  await expect(page.getByRole('group', { name: 'Line type' })).toHaveCount(0);
});

test('(8) Escape then Tab leaves the script editor and changes no line type', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Harbour Lights', 'A screenplay');
  await newScene(page);
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain.');
  const before = await lines(page);
  const inEditor = () => page.evaluate(() => !!document.activeElement?.closest('[aria-label="Scene text"]'));
  expect(await inEditor()).toBe(true);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect.poll(inEditor).toBe(false);
  expect(await lines(page)).toEqual(before);

  // Back in the editor, Tab changes the line type again (Escape armed only that one key press).
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Tab');
  await expect.poll(() => lines(page)).toEqual([before[0], ['character', 'RAIN.']]);
});

test('(8b) the Line type radios: arrow keys move through the group and keep focus there; Enter goes back to the text', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Harbour Lights', 'A screenplay');
  await newScene(page);
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain.');
  const group = page.getByRole('group', { name: 'Line type' });
  await group.getByRole('radio', { name: 'Action' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => lines(page)).toEqual([['scene', 'INT. DOCK - NIGHT'], ['character', 'RAIN.']]);
  await expect(group.getByRole('radio', { name: 'Character' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  // back at the type the run began from, the line is as it was (final re-review R-I1)
  await expect.poll(() => lines(page)).toEqual([['scene', 'INT. DOCK - NIGHT'], ['action', 'Rain.']]);
  await expect(group.getByRole('radio', { name: 'Action' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Scene text')).toBeFocused();
});

test('(8c) stepping with the arrow keys to Centred keeps the line as typed, as a click on Centred does (R-I1)', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Harbour Lights', 'A screenplay');
  await newScene(page);
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain on the boards.');
  const group = page.getByRole('group', { name: 'Line type' });
  await group.getByRole('radio', { name: 'Action' }).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(group.getByRole('radio', { name: 'Centred' })).toBeFocused();
  await expect(group.getByRole('radio', { name: 'Centred' })).toBeChecked();
  await expect.poll(() => lines(page)).toEqual([['scene', 'INT. DOCK - NIGHT'], ['centred', 'Rain on the boards.']]);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Scene text')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(() => lines(page)).toEqual([['scene', 'INT. DOCK - NIGHT'], ['action', 'Rain on the boards.']]);
});

test('(8d) the Line type picker after a refused type: redo brings back nothing passed, arrowing back makes it chosen, Space returns to the text, the narrow select steps past it (step-5 R2-M1..M4)', async ({ page, requests }) => {
  void requests;
  await newBook(page, 'Harbour Lights', 'A screenplay');
  await newScene(page);
  await page.keyboard.type('INT. DOCK - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rain on the boards.');
  const start = [['scene', 'INT. DOCK - NIGHT'], ['action', 'Rain on the boards.']];
  const group = page.getByRole('group', { name: 'Line type' });

  // R2-M1: Action, ArrowDown twice (Parenthetical is refused), then redo in the text: nothing comes back.
  await group.getByRole('radio', { name: 'Action' }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => lines(page)).toEqual(start);
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Shift+Z');
  await expect.poll(() => lines(page)).toEqual(start);

  // R2-M2: an arrow key onto the radio already checked fires no change event; Chromium reports it as
  // a click, which the picker takes as a step to that type (the unit test checks it becomes chosen).
  const chosen = () =>
    page.evaluate(() => (document.querySelector('[aria-label="Scene text"]') as unknown as { editor: { state: { doc: { child(i: number): { attrs: { chosen: string | null } } } } } }).editor.state.doc.child(1).attrs.chosen);
  await page.evaluate(() => {
    const action = document.querySelector<HTMLInputElement>('input[name="line-type"][value="action"]')!;
    action.addEventListener('click', () => ((window as unknown as { clicks: number }).clicks = ((window as unknown as { clicks?: number }).clicks ?? 0) + 1));
  });
  await group.getByRole('radio', { name: 'Scene heading' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(group.getByRole('radio', { name: 'Action' })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { clicks?: number }).clicks)).toBe(1);
  await expect.poll(chosen).toBe('action');
  await expect.poll(() => lines(page)).toEqual(start);

  // R2-M4: Space on the radio that is already checked puts the cursor back in the text.
  await page.keyboard.press('Space');
  await expect(page.getByLabel('Scene text')).toBeFocused();

  // R2-M3: at 390 px the select steps past the refused type with ArrowDown alone.
  await page.setViewportSize({ width: 390, height: 844 });
  const select = page.getByRole('combobox', { name: 'Line type' });
  await select.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => lines(page)).toEqual([start[0], ['centred', 'Rain on the boards.']]);
  await expect(select).toHaveValue('centred');
  await expect(select).toBeFocused();
});

test('(9) at 390 px wide no screenplay screen scrolls sideways', async ({ page, requests }) => {
  void requests;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  expect(await noSideScroll(page)).toBe(true);
  await page.getByLabel('Book title').fill('Harbour Lights');
  await page.getByRole('radio', { name: 'A screenplay' }).check();
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: 'Harbour Lights' })).toBeVisible();
  await page.getByRole('button', { name: 'Binder' }).click(); // at this width the binder is a drawer
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('INT. A VERY LONG HARBOURSIDE WAREHOUSE WITH NO END OF CRATES - NIGHT');
  await page.keyboard.press('Enter');
  await page.keyboard.type(`Rain on the boards, ${'and the ropes creak, '.repeat(12)}and nobody comes.`);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('MARA');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Late again, and later still, and the tide will not wait for either of us.');
  await expect(page.locator('[data-page-status]')).toBeVisible();

  const here = page.url();
  expect(await noSideScroll(page)).toBe(true); // the script
  // Export is in the Write view's left column, a drawer at this width (step 6b).
  await page.getByRole('button', { name: 'Binder' }).click();
  await page.getByRole('navigation', { name: 'Binder' }).getByRole('button', { name: 'Export (save a copy)', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'PDF' })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true); // the open Export menu
  await page.keyboard.press('Escape');
  for (const view of [/Make a Scene/, /Plotris/]) {
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: view }).click();
    await expect(page).not.toHaveURL(here);
    expect(await noSideScroll(page), `${view}`).toBe(true);
    await page.goto(here);
  }
  // Storage through the header's save status, Settings through its own link (step 6b).
  const header = page.getByRole('banner');
  for (const [name, link] of [
    ['storage', header.locator('a.topbar-status')],
    ['settings', header.getByRole('link', { name: 'Settings' })],
  ] as const) {
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/${name}$`));
    await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
    expect(await noSideScroll(page), name).toBe(true);
    await page.goto(here);
  }
  await page.getByRole('link', { name: 'All books' }).click();
  await expect(page.getByLabel('Open a book from a zip file')).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});
