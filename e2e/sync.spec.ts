// Two devices syncing one book through Google Drive or OneDrive. Each device is its own browser
// context; Google and Microsoft are faked at the network level (helpers/fakeGoogle.ts,
// helpers/fakeMicrosoft.ts), one fake Drive and one fake OneDrive shared by both devices.
//
// Timing: the app pushes 5 s after typing stops and pulls on focus, on coming back online and
// every 2 minutes. Nothing here sleeps. A push is brought forward with Playwright's clock
// (`page.clock.fastForward`, the product timers unchanged); a pull is caused by the window
// regaining focus (a `focus` event on the window, which is what the app listens for).
import { expect, test as base, type Page } from '@playwright/test';
import { APP_ORIGIN } from './helpers/app';
import { openStorage } from './helpers/book';
import { FakeGoogle } from './helpers/fakeGoogle';
import { FakeMicrosoft } from './helpers/fakeMicrosoft';

const test = base.extend<{ google: FakeGoogle; microsoft: FakeMicrosoft }>({
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
  microsoft: async ({ browser }, use) => {
    const microsoft = new FakeMicrosoft(browser);
    await use(microsoft);
    await microsoft.close();
  },
});

const SAVED = 'Saved to Google Drive';

/** Screenshots for the design pass go to docs/design-pass/ only when DESIGN_PASS=1 is set. */
async function designShot(page: Page, name: string) {
  if (process.env.DESIGN_PASS !== '1') return;
  await page.screenshot({ path: `docs/design-pass/${name}.png`, fullPage: true });
}

function status(page: Page) {
  return page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action');
}

function binder(page: Page) {
  return page.getByRole('navigation', { name: 'Binder' });
}

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

/** Adds a scene, names it and types its text. */
async function addScene(page: Page, title: string, text: string) {
  const before = page.url();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page).not.toHaveURL(before);
  await expect(page.getByLabel('Scene text')).toBeVisible();
  await page.getByLabel('Scene title').fill(title);
  await page.getByLabel('Scene text').click();
  await page.keyboard.type(text);
  await expect(sceneLink(page, title)).toBeVisible();
}

/** A scene's link in the left column; a one-letter title must not match the Book details, Pictures, Sharing, Trash or Wordict link there. */
function sceneLink(page: Page, title: string) {
  return binder(page)
    .getByRole('link', { name: title })
    .filter({ hasNotText: /^(Book details|Pictures|Sharing|Trash( · \d+)?|Wordict · progress)$/ });
}

async function openScene(page: Page, title: string) {
  await sceneLink(page, title).click();
  await expect(page.getByLabel('Scene title')).toHaveValue(title);
}

/** From the book: Storage → Use Google Drive, then back to the book. */
async function linkToDrive(page: Page) {
  await openStorage(page);
  await page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await page.goBack();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

/** On the home screen's "Open a book from storage": opens a book kept in Google Drive. */
async function openFromDrive(page: Page, title: string) {
  await page.goto('./#/storage');
  await page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED);
}

/** Brings the 5 s push forward and waits until the device says it is saved. */
async function pushNow(page: Page, saved = SAVED) {
  await page.clock.fastForward(5_000);
  await expect(status(page)).toHaveText(saved);
}

/** The window regains focus: the app pulls. */
async function regainFocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

/** Texts of every scene file in the book's Drive folder. */
function driveScenes(google: FakeGoogle, title: string): string[] {
  return [...google.book(title)].filter(([path]) => path.startsWith('manuscript/')).map(([, text]) => text);
}

async function twoDevicesWithBook(google: FakeGoogle, title: string, scenes: Array<[string, string]>) {
  const a = await google.device('A');
  const b = await google.device('B');
  await newBook(a.page, title);
  for (const [name, text] of scenes) await addScene(a.page, name, text);
  await linkToDrive(a.page);
  await openFromDrive(b.page, title);
  return { a, b };
}

test('a book written on device A opens on device B with the same text', async ({ google }) => {
  const { b } = await twoDevicesWithBook(google, 'The Salt Road', [
    ['Dawn', 'The crossing took longer.'],
    ['Dusk', 'Nobody spoke at the ford.'],
  ]);
  expect(driveScenes(google, 'The Salt Road').join('\n')).toContain('The crossing took longer.');
  await openScene(b.page, 'Dawn');
  await expect(b.page.getByLabel('Scene text')).toHaveText('The crossing took longer.');
  await openScene(b.page, 'Dusk');
  await expect(b.page.getByLabel('Scene text')).toHaveText('Nobody spoke at the ford.');
});

test('settings chosen on device A reach device B through the Drive app-data folder', async ({ google }) => {
  const a = await google.device('A');
  const b = await google.device('B');
  await newBook(a.page, 'The Salt Road');
  await a.page.getByRole('link', { name: 'Settings' }).click();
  await a.page.getByRole('radio', { name: 'Ask me first' }).click(); // saved, then shown as checked
  await expect(a.page.getByRole('radio', { name: 'Ask me first' })).toBeChecked();
  await a.page.getByRole('link', { name: 'Back to the book' }).click();
  await linkToDrive(a.page);
  await expect.poll(() => google.appFile('settings.json')).toContain('"fix":"ask"');
  expect(google.bookFolders().map((f) => f.name)).toEqual(['The Salt Road']);

  await openFromDrive(b.page, 'The Salt Road');
  await b.page.getByRole('link', { name: 'Settings' }).click();
  await expect(b.page.getByRole('radio', { name: 'Ask me first' })).toBeChecked();
});

test('no request leaves the app before Drive is chosen', async ({ google }) => {
  const a = await google.device('A');
  const page = a.page;
  await newBook(page, 'Quiet Book');
  await addScene(page, 'Alone', 'Nothing goes out.');
  await openStorage(page);
  await expect(page.getByRole('heading', { name: 'Where this book is kept' })).toBeVisible();
  await page.getByRole('link', { name: 'All books' }).click();
  await page.getByRole('link', { name: 'Open a book from storage' }).click();
  await expect(page.getByRole('heading', { name: 'Open a book from storage' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Open a book from storage' })).toBeVisible();
  const away = (urls: string[]) => urls.filter((u) => new URL(u).origin !== APP_ORIGIN);
  expect(away(a.requested)).toEqual([]);

  // Choosing Google Drive talks to Google's two hosts and nothing else.
  await page.goto('./');
  await page.getByRole('link', { name: /Quiet Book/ }).click();
  await linkToDrive(page);
  expect(google.clientIds, 'the test build signs in with the test client id').toEqual(['test']);
  const hosts = new Set(away(a.requested).map((u) => new URL(u).host));
  expect([...hosts].sort()).toEqual(['accounts.google.com', 'www.googleapis.com']);
});

/** Every scene's title and text on this device, read by opening each scene from the binder. */
async function sceneTexts(page: Page): Promise<Array<{ title: string; text: string }>> {
  // Reading the rows does not wait: on a page still changing screen it would read none.
  await expect(binder(page)).toBeVisible();
  const titles = await binder(page).locator('a[data-row]').allTextContents();
  const out: Array<{ title: string; text: string }> = [];
  for (const title of titles) {
    await binder(page).locator('a[data-row]').filter({ hasText: title }).first().click();
    await expect(page.getByLabel('Scene title')).toHaveValue(title);
    out.push({ title, text: (await page.getByLabel('Scene text').textContent()) ?? '' });
  }
  return out;
}

/** Types at the end of the open scene. */
async function typeAtEnd(page: Page, text: string) {
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}

test('typing on A shows up on B after B regains focus', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Ferry', [['Crossing', 'First line.']]);
  await openScene(b.page, 'Crossing');
  await openScene(a.page, 'Crossing');
  await typeAtEnd(a.page, ' Second line.');
  await expect(status(a.page)).toHaveText('Saving…');
  await pushNow(a.page);
  expect(driveScenes(google, 'Ferry').join('\n')).toContain('First line. Second line.');

  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('First line. Second line.');
  await expect(status(b.page)).toHaveText(SAVED);

  // The pulled text is where undo starts: Ctrl+Z on B, in the text or in the scene title, never
  // takes it back to what B had before.
  await b.page.getByLabel('Scene text').click();
  for (let i = 0; i < 3; i++) await b.page.keyboard.press('Control+z');
  await expect(b.page.getByLabel('Scene text')).toHaveText('First line. Second line.');
  await b.page.getByLabel('Scene title').click();
  for (let i = 0; i < 3; i++) await b.page.keyboard.press('Control+z');
  await expect(b.page.getByLabel('Scene text')).toHaveText('First line. Second line.');
});

test('both offline, same scene edited, both back online: B shows "Needs your attention", Keep both leaves two scenes on both devices', async ({
  google,
}) => {
  const a = await google.device('A');
  const b = await google.device('B', { deviceScaleFactor: 2 });
  await newBook(a.page, 'Storm');
  await addScene(a.page, 'Harbour', 'The boats came in.');
  await linkToDrive(a.page);
  await openFromDrive(b.page, 'Storm');
  await openScene(a.page, 'Harbour');
  await openScene(b.page, 'Harbour');

  await a.setOffline(true);
  await b.setOffline(true);
  await typeAtEnd(a.page, ' From the north.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText('Offline · 1 change waiting');
  await typeAtEnd(b.page, ' From the south.');
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText('Offline · 1 change waiting');

  await a.setOffline(false);
  await expect(status(a.page)).toHaveText(SAVED);
  await b.setOffline(false);
  await expect(status(b.page)).toHaveText('Needs your attention');
  // Neither text was lost: A's is in Drive, B's is still on B.
  expect(driveScenes(google, 'Storm').join('\n')).toContain('The boats came in. From the north.');
  await expect(b.page.getByLabel('Scene text')).toHaveText('The boats came in. From the south.');

  await status(b.page).click();
  await expect(b.page.getByRole('heading', { name: 'Needs your attention' })).toBeVisible();
  await expect(b.page.getByRole('region', { name: 'Other device' })).toContainText('From the north.');
  await designShot(b.page, 'storage-conflict');
  await b.page.getByRole('button', { name: 'Keep both' }).click();
  await expect(b.page.getByText('Nothing needs your attention.')).toBeVisible();
  await expect(status(b.page)).toHaveText(SAVED);

  await regainFocus(a.page);
  for (const device of [a, b]) {
    if (device === b) await b.page.getByRole('link', { name: 'Back to the book' }).click();
    // A pulls the new scene; B's book is drawn a moment after the link changes the address.
    await expect(binder(device.page).locator('a[data-row]')).toHaveCount(2);
    const texts = (await sceneTexts(device.page)).map((s) => s.text).sort();
    expect(texts, device.name).toEqual(['The boats came in. From the north.', 'The boats came in. From the south.']);
  }
  expect(driveScenes(google, 'Storm').sort()).toHaveLength(2);
});

test('token expiry on A shows "Sign in to keep saving"; signing in resumes and nothing is duplicated in Drive', async ({
  google,
}) => {
  const { a, b } = await twoDevicesWithBook(google, 'Tide', [['Low water', 'Mud flats.']]);
  await openScene(a.page, 'Low water');
  await openScene(b.page, 'Low water');
  const filesBefore = google.drive.files.size;

  // The hour is up; the browser blocks the sign-in window Google would open without a click.
  google.drive.expireTokens();
  a.signIn = 'block';
  await typeAtEnd(a.page, ' Gulls.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  await expect(a.page.getByLabel('Scene text')).toHaveText('Mud flats. Gulls.');

  a.signIn = 'grant';
  await status(a.page).click();
  await expect(status(a.page)).toHaveText(SAVED);
  expect(google.drive.files.size).toBe(filesBefore);
  expect(google.duplicates()).toEqual([]);
  expect(google.bookFolders()).toHaveLength(1);
  expect(driveScenes(google, 'Tide')).toHaveLength(1);
  expect(driveScenes(google, 'Tide')[0]).toContain('Mud flats. Gulls.');

  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Mud flats. Gulls.');
});

test('A closes the tab right after typing; after reopening, the text reaches B', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Last Light', [['Ending', 'The lamp went out.']]);
  await openScene(b.page, 'Ending');
  await openScene(a.page, 'Ending');
  const url = a.page.url();
  await typeAtEnd(a.page, ' Then dark.');
  await a.page.close({ runBeforeUnload: true });

  const again = await a.newPage();
  await again.goto(url);
  await expect(again.getByLabel('Scene text')).toHaveText('The lamp went out. Then dark.');
  await expect.poll(() => driveScenes(google, 'Last Light').join('\n')).toContain('The lamp went out. Then dark.');
  await expect(status(again)).toHaveText(SAVED);

  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('The lamp went out. Then dark.');
});

/** Text whose contrast with what is behind it is below 4.5:1 (WCAG AA), visible and enabled. */
async function lowContrast(page: Page) {
  return page.evaluate(() => {
    type C = { r: number; g: number; b: number; a: number };
    const parse = (value: string): C => {
      const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/.exec(value);
      if (srgb) return { r: +srgb[1]! * 255, g: +srgb[2]! * 255, b: +srgb[3]! * 255, a: srgb[4] ? +srgb[4] : 1 };
      const rgb = /rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:[,/] ?([\d.]+))?\)/.exec(value);
      if (!rgb) throw new Error(`Unknown colour ${value}`);
      return { r: +rgb[1]!, g: +rgb[2]!, b: +rgb[3]!, a: rgb[4] ? +rgb[4] : 1 };
    };
    const over = (top: C, under: C): C => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    });
    const lum = (c: C) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const background = (el: Element): C => {
      const layers: C[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c.a > 0) layers.push(c);
        if (c.a >= 1) break;
      }
      return layers.reduceRight<C>((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
    };
    const found: string[] = [];
    for (const el of document.querySelectorAll('body *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '');
      if (!own || (el as HTMLButtonElement).disabled) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      const bg = background(el);
      const fg = over(parse(getComputedStyle(el).color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x) as [number, number];
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < 4.5) found.push(`${ratio.toFixed(2)} “${el.textContent!.trim().slice(0, 40)}”`);
    }
    return found;
  });
}

async function noSidewaysScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, 'the page does not scroll sideways').toBeLessThanOrEqual(client);
}

test('the storage screen fits 390 px and reads well in dark mode', async ({ google }) => {
  const a = await google.device('A', { deviceScaleFactor: 2 });
  const page = a.page;
  await newBook(page, 'A Long Book Title For A Narrow Phone Screen');
  await addScene(page, 'One', 'Some words.');
  await openStorage(page);
  await expect(page.getByRole('heading', { name: 'Where this book is kept' })).toBeVisible();

  const check = async (shot: string | null) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await noSidewaysScroll(page);
        expect(await lowContrast(page), `${scheme} ${width}`).toEqual([]);
        if (shot) {
          const suffix = scheme === 'dark' ? '-dark' : '';
          await designShot(page, `${shot}-${width}${suffix}`);
        }
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1280, height: 900 });
  };
  await check(null);

  await page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await check('storage');
});

test('"Stop syncing" then linking again to the same Drive loses no text', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Rivers', [
    ['Source', 'Spring water.'],
    ['Mouth', 'Salt meets fresh.'],
  ]);
  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Stop syncing' }).click();
  await a.page.getByRole('dialog').getByRole('button', { name: 'Stop syncing' }).click();
  await expect(a.page.getByTestId('storage-status')).toContainText('This book is kept on this device only now.');
  await a.page.goBack();

  // While A is unlinked, both devices change the book.
  await openScene(a.page, 'Source');
  await typeAtEnd(a.page, ' Rain.');
  await expect(status(a.page)).toHaveText('Saved on this device');
  await openScene(b.page, 'Mouth');
  await typeAtEnd(b.page, ' Tide.');
  await pushNow(b.page);

  await openStorage(a.page);
  await a.page.getByRole('button', { name: 'Use Google Drive' }).click();
  // A's files are new to the folder again; both scenes differ from Drive, so both become choices.
  await expect(a.page.getByTestId('storage-status')).toHaveText('Linked. Some things need your attention.');
  expect(google.bookFolders(), 'linked to the same folder again').toHaveLength(1);
  await expect(status(a.page)).toHaveText('Needs your attention');
  await status(a.page).click();
  const keepBoth = a.page.getByRole('button', { name: 'Keep both' });
  await expect(keepBoth).toHaveCount(2);
  await keepBoth.first().click();
  await expect(keepBoth).toHaveCount(1);
  await keepBoth.first().click();
  await expect(a.page.getByText('Nothing needs your attention.')).toBeVisible();
  await a.page.goto(a.page.url().replace(/\/(storage|conflicts)$/, ''));
  await expect(status(a.page)).toHaveText(SAVED);
  await regainFocus(b.page);
  await expect(status(b.page)).toHaveText(SAVED);

  const wanted = ['Spring water. Rain.', 'Salt meets fresh. Tide.'];
  const drive = driveScenes(google, 'Rivers').join('\n');
  for (const text of wanted) expect(drive, 'in Drive').toContain(text);
  for (const device of [a, b]) {
    await expect(binder(device.page).locator('a[data-row]')).toHaveCount(await binder(a.page).locator('a[data-row]').count());
    const texts = (await sceneTexts(device.page)).map((s) => s.text);
    for (const text of wanted) expect(texts, device.name).toContain(text);
  }
});

test('a scene trashed on A leaves B’s binder, and Drive keeps its trash copy', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Pruning', [
    ['Keep', 'Stays here.'],
    ['Cut', 'Goes to the trash.'],
  ]);
  await openScene(b.page, 'Cut');
  await binder(a.page).getByRole('button', { name: 'Actions for Cut' }).click();
  await binder(a.page).getByRole('button', { name: 'Move to trash' }).click();
  await a.page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await expect(binder(a.page).getByRole('link', { name: 'Cut' })).toHaveCount(0);
  await pushNow(a.page);

  const files = google.book('Pruning');
  const trash = [...files].filter(([path]) => path.startsWith('trash/'));
  expect(trash).toHaveLength(1);
  expect(trash[0]![1]).toContain('Goes to the trash.');
  expect(driveScenes(google, 'Pruning').join('\n')).not.toContain('Goes to the trash.');

  await regainFocus(b.page);
  await expect(binder(b.page).getByRole('link', { name: 'Cut' })).toHaveCount(0);
  await expect(binder(b.page).getByRole('link', { name: 'Keep' })).toBeVisible();
  await expect(b.page.getByLabel('Scene text')).toHaveCount(0);
  await expect(status(b.page)).toHaveText(SAVED);
});

test('a linked book opened in a second tab shows the one-tab message, and only one tab syncs', async ({ google }) => {
  const a = await google.device('A');
  await newBook(a.page, 'One Tab Only');
  await addScene(a.page, 'Here', 'Only here.');
  await linkToDrive(a.page);
  const url = a.page.url();

  const second = await a.newPage();
  await second.goto(url);
  await expect(second.getByRole('heading', { name: 'This book is open in another tab' })).toBeVisible();

  await typeAtEnd(a.page, ' And more.');
  await pushNow(a.page);
  await regainFocus(second);
  await regainFocus(a.page);
  await expect(status(a.page)).toHaveText(SAVED);
  expect(a.driveRequests.get(a.page) ?? 0).toBeGreaterThan(0);
  expect(a.driveRequests.get(second) ?? 0, 'the second tab sends nothing to Drive').toBe(0);
  await expect(second.getByLabel('Scene text')).toHaveCount(0);
});

test('keyboard only: link a book to Google Drive from the storage screen', async ({ google }) => {
  const a = await google.device('A');
  const page = a.page;
  await newBook(page, 'Keys');
  await addScene(page, 'Typed', 'No mouse needed.');
  await openStorage(page);
  await expect(page.getByRole('heading', { name: 'Where this book is kept' })).toBeFocused();

  const target = page.getByRole('button', { name: 'Use Google Drive' });
  for (let i = 0; i < 30 && !(await target.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await expect(page.getByRole('button', { name: 'Stop syncing' })).toBeVisible();
  expect(driveScenes(google, 'Keys').join('\n')).toContain('No mouse needed.');
});

test('B typing in the scene when A’s change arrives keeps both texts as a choice', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Probe', [['S', 'Base.']]);
  await openScene(a.page, 'S');
  await openScene(b.page, 'S');
  await typeAtEnd(a.page, ' From A.');
  await pushNow(a.page);
  await typeAtEnd(b.page, ' From B.');
  await regainFocus(b.page);
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText('Needs your attention');
  await expect(b.page.getByLabel('Scene text')).toHaveText('Base. From B.');
  await b.page.keyboard.type(' More B.');
  await b.page.clock.fastForward(5_000);
  await regainFocus(a.page);
  await expect(status(a.page)).toHaveText(SAVED);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Base. From B. More B.');
  await b.page.reload();
  await expect(b.page.getByLabel('Scene text')).toHaveText('Base. From B. More B.');
  // After a reload the status reads "Saving…" (not a button) until the first pass has run.
  await expect(status(b.page)).toHaveText('Needs your attention');
  await status(b.page).click();
  await expect(b.page.getByRole('region', { name: 'This device' })).toContainText('More B.');
  await expect(b.page.getByRole('region', { name: 'Other device' })).toContainText('From A.');
});

test('text typed after the sign-in lapsed survives a reload and reaches B after signing in', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Probe2', [['S', 'Base.']]);
  await openScene(a.page, 'S');
  await openScene(b.page, 'S');
  google.drive.expireTokens();
  a.signIn = 'block';
  await typeAtEnd(a.page, ' Lapsed.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  await a.page.reload();
  await expect(a.page.getByLabel('Scene text')).toHaveText('Base. Lapsed.');
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  a.signIn = 'grant';
  await status(a.page).click();
  await expect(status(a.page)).toHaveText(SAVED);
  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Base. Lapsed.');
  expect(google.duplicates()).toEqual([]);
});

/** The names of what the page's sessionStorage holds for the Google Drive sign-in (never its value). */
const storedGoogleSignInFields = (page: Page) =>
  page.evaluate(() => {
    const raw = sessionStorage.getItem('inkcomplete.gdrive.signin');
    return raw === null ? null : Object.keys(JSON.parse(raw) as object).sort();
  });

// Decided by the owner on 8 December 2026: the Google Drive sign-in is kept for the tab.
test('a reload within the hour keeps the Google Drive sign-in (Google is not asked); a new tab signs in for itself', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Hour Glass', [['S', 'Base.']]);
  await openScene(a.page, 'S');
  await openScene(b.page, 'S');
  const fields = ['accessToken', 'asked', 'clientId', 'expiry', 'granted', 'v'];
  expect(await storedGoogleSignInFields(a.page)).toEqual(fields);
  expect(await a.page.evaluate(() => Object.keys(localStorage).filter((k) => /gdrive|signin/i.test(k)))).toEqual([]);
  const asked = a.tokenRequests;
  const url = a.page.url();

  await a.page.reload();
  await expect(a.page.getByLabel('Scene text')).toHaveText('Base.');
  await expect(status(a.page)).toHaveText(SAVED);
  await typeAtEnd(a.page, ' After the reload.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText(SAVED);
  await expect.poll(() => driveScenes(google, 'Hour Glass').join('\n')).toContain('Base. After the reload.');
  expect(a.tokenRequests).toBe(asked);
  expect(a.popupsBlocked).toBe(0);
  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Base. After the reload.');

  // The hour is up: Drive refuses the kept token, it is removed, and a reload does not bring it back.
  google.drive.expireTokens();
  a.signIn = 'block'; // Google's window cannot open outside a click on the button
  await typeAtEnd(a.page, ' Late.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  await expect(a.page.getByText('Not signed in to Google Drive. Your work is saved on this device.')).toBeVisible();
  expect(await storedGoogleSignInFields(a.page)).toBeNull();
  await a.page.reload();
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  a.signIn = 'grant';
  await status(a.page).click();
  await expect(status(a.page)).toHaveText(SAVED);
  expect(await storedGoogleSignInFields(a.page)).toEqual(fields);

  // The tab is closed and the book opened in a new one: nothing was kept for it, so it asks.
  await a.page.close({ runBeforeUnload: true });
  a.signIn = 'block';
  const askedBefore = a.tokenRequests;
  const tab = await a.newPage();
  await tab.goto(url);
  await expect(tab.getByLabel('Scene text')).toHaveText('Base. After the reload. Late.');
  await expect(status(tab)).toHaveText('Sign in to keep saving');
  expect(await storedGoogleSignInFields(tab)).toBeNull();
  expect(a.tokenRequests).toBeGreaterThan(askedBefore); // the new tab had to ask Google
  a.signIn = 'grant';
  await status(tab).click();
  await expect(status(tab)).toHaveText(SAVED);
  expect(google.duplicates()).toEqual([]);
});

test('text typed offline just before the tab closed reaches B once the device is back online', async ({ google }) => {
  const { a, b } = await twoDevicesWithBook(google, 'Probe3', [['S', 'Base.']]);
  await openScene(a.page, 'S');
  await openScene(b.page, 'S');
  const url = a.page.url();
  await a.setOffline(true);
  await typeAtEnd(a.page, ' Offline words.');
  const closed = a.page.waitForEvent('close');
  await a.page.close({ runBeforeUnload: true });
  await closed;
  await a.setOffline(false);
  const again = await a.newPage();
  await again.goto(url);
  await expect(again.getByLabel('Scene text')).toHaveText('Base. Offline words.');
  await expect(status(again)).toHaveText(SAVED);
  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Base. Offline words.');
});

// Found by this suite (Task 11, fixed in ruling T11-a): while Drive's search lagged behind its
// writes, every pass found no files in the book folder and uploaded every file again as new.
test('a search lag right after linking does not duplicate files in Drive', async ({ google }) => {
  const a = await google.device('A');
  await newBook(a.page, 'Lag');
  await addScene(a.page, 'One', 'First scene text.');
  await addScene(a.page, 'Two', 'Second scene text.');
  google.drive.hideNewFilesFromSearch = true;
  await linkToDrive(a.page);
  await openScene(a.page, 'One');
  await typeAtEnd(a.page, ' More.');
  await pushNow(a.page);
  await regainFocus(a.page);
  await expect(status(a.page)).toHaveText(SAVED);
  google.drive.catchUpSearch();
  google.drive.hideNewFilesFromSearch = false;
  expect(google.duplicates()).toEqual([]);
  const b = await google.device('B');
  await openFromDrive(b.page, 'Lag');
  expect((await sceneTexts(b.page)).map((s) => s.text)).toEqual(['First scene text. More.', 'Second scene text.']);
});

// ---- OneDrive ----

const SAVED_OD = 'Saved to OneDrive';

/** From the book: Storage → Use OneDrive (the sign-in window opens inside the click), then back. */
async function linkToOneDrive(page: Page) {
  await openStorage(page);
  await page.getByRole('button', { name: 'Use OneDrive' }).click();
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to OneDrive.');
  await page.goBack();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED_OD);
}

async function openFromOneDrive(page: Page, title: string) {
  await page.goto('./#/storage');
  await page.getByRole('button', { name: 'Look in OneDrive' }).click();
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(binder(page)).toBeVisible();
  await expect(status(page)).toHaveText(SAVED_OD);
}

function oneDriveScenes(microsoft: FakeMicrosoft, title: string): string[] {
  return [...microsoft.book(title)].filter(([path]) => path.startsWith('manuscript/')).map(([, text]) => text);
}

async function twoDevicesOnOneDrive(microsoft: FakeMicrosoft, title: string, scenes: Array<[string, string]>) {
  const a = await microsoft.device('A');
  const b = await microsoft.device('B');
  await newBook(a.page, title);
  for (const [name, text] of scenes) await addScene(a.page, name, text);
  await linkToOneDrive(a.page);
  await openFromOneDrive(b.page, title);
  return { a, b };
}

test('a book linked to OneDrive on device A opens on device B', async ({ microsoft }) => {
  const a = await microsoft.device('A');
  const b = await microsoft.device('B');
  await newBook(a.page, 'Northern Lights');
  await addScene(a.page, 'Aurora', 'Green over the fjord.');
  await addScene(a.page, 'Thaw', 'The ice let go.');
  expect(a.requested.filter((u) => new URL(u).origin !== APP_ORIGIN), 'nothing leaves before OneDrive is chosen').toEqual([]);
  await linkToOneDrive(a.page);
  expect(a.windowsOpened, 'one sign-in window, opened by the click').toBe(1);
  expect(a.popupsBlocked).toBe(0);
  const hosts = new Set(a.requested.map((u) => new URL(u)).filter((u) => u.origin !== APP_ORIGIN).map((u) => u.host));
  expect([...hosts].sort()).toEqual(['graph.microsoft.com', 'login.microsoftonline.com']);
  expect(oneDriveScenes(microsoft, 'Northern Lights').join('\n')).toContain('Green over the fjord.');
  expect(microsoft.book('Northern Lights').has('project.json')).toBe(true);

  await openFromOneDrive(b.page, 'Northern Lights');
  await openScene(b.page, 'Aurora');
  await expect(b.page.getByLabel('Scene text')).toHaveText('Green over the fjord.');
  await openScene(b.page, 'Thaw');
  await expect(b.page.getByLabel('Scene text')).toHaveText('The ice let go.');
});

test('the sign-in box on the storage screen is one short line until Read more, light and dark, and fits a phone', async ({ microsoft }) => {
  const a = await microsoft.device('A');
  await newBook(a.page, 'Harbour Lights');
  await linkToOneDrive(a.page);
  await openStorage(a.page);
  const card = a.page.getByRole('region', { name: 'OneDrive' });
  const note = card.getByRole('note');
  const full = card.getByText('A sign-in to OneDrive from a web app does not last.', { exact: false });
  for (const scheme of ['light', 'dark'] as const) {
    await a.page.emulateMedia({ colorScheme: scheme });
    for (const width of [1280, 390]) {
      await a.page.setViewportSize({ width, height: 900 });
      await expect(note).toContainText('OneDrive ends a browser sign-in after a while, and you will need to sign in again.');
      const more = note.getByRole('button', { name: 'Read more' });
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(full).toBeHidden();
      await more.focus();
      await a.page.keyboard.press('Enter');
      const less = note.getByRole('button', { name: 'Show less' });
      await expect(less).toHaveAttribute('aria-expanded', 'true');
      await expect(less).toBeFocused();
      await expect(full).toBeVisible();
      await expect(a.page.getByRole('region', { name: 'Google Drive' }).getByRole('button', { name: 'Read more' })).toHaveAttribute('aria-expanded', 'false');
      expect(await a.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width} px, ${scheme}`).toBe(true);
      // By the keyboard: a click would leave the mouse where the Google Drive card can slide under
      // it once the box closes, and pointing at that card loads Google's sign-in script.
      await a.page.keyboard.press('Enter');
      await expect(full).toBeHidden();
    }
  }
});

test('an edit on device A reaches device B through OneDrive', async ({ microsoft }) => {
  const { a, b } = await twoDevicesOnOneDrive(microsoft, 'Pier', [['Morning', 'Nets drying.']]);
  await openScene(a.page, 'Morning');
  await openScene(b.page, 'Morning');
  await typeAtEnd(a.page, ' Gulls overhead.');
  await expect(status(a.page)).toHaveText('Saving…');
  await pushNow(a.page, SAVED_OD);
  expect(oneDriveScenes(microsoft, 'Pier').join('\n')).toContain('Nets drying. Gulls overhead.');

  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Nets drying. Gulls overhead.');
  await expect(status(b.page)).toHaveText(SAVED_OD);
});

test('both devices edit the same scene on OneDrive: the conflict screen keeps both texts', async ({ microsoft }) => {
  const { a, b } = await twoDevicesOnOneDrive(microsoft, 'Crossroads', [['Fork', 'Two roads.']]);
  await openScene(a.page, 'Fork');
  await openScene(b.page, 'Fork');
  await a.setOffline(true);
  await b.setOffline(true);
  await typeAtEnd(a.page, ' Left, said A.');
  await a.page.clock.fastForward(5_000);
  await typeAtEnd(b.page, ' Right, said B.');
  await b.page.clock.fastForward(5_000);
  await expect(status(b.page)).toHaveText('Offline · 1 change waiting');

  await a.setOffline(false);
  await expect(status(a.page)).toHaveText(SAVED_OD);
  await b.setOffline(false);
  await expect(status(b.page)).toHaveText('Needs your attention');
  expect(oneDriveScenes(microsoft, 'Crossroads').join('\n')).toContain('Two roads. Left, said A.');
  await expect(b.page.getByLabel('Scene text')).toHaveText('Two roads. Right, said B.');

  await status(b.page).click();
  await expect(b.page.getByRole('region', { name: 'This device' })).toContainText('Right, said B.');
  await expect(b.page.getByRole('region', { name: 'Other device' })).toContainText('Left, said A.');
  await b.page.getByRole('button', { name: 'Keep both' }).click();
  await expect(b.page.getByText('Nothing needs your attention.')).toBeVisible();
  await expect(status(b.page)).toHaveText(SAVED_OD);

  await regainFocus(a.page);
  for (const device of [a, b]) {
    if (device === b) await b.page.getByRole('link', { name: 'Back to the book' }).click();
    // A pulls the new scene; B's book is drawn a moment after the link changes the address.
    await expect(binder(device.page).locator('a[data-row]')).toHaveCount(2);
    const texts = (await sceneTexts(device.page)).map((s) => s.text).sort();
    expect(texts, device.name).toEqual(['Two roads. Left, said A.', 'Two roads. Right, said B.']);
  }
  const stored = oneDriveScenes(microsoft, 'Crossroads');
  expect(stored).toHaveLength(2);
  expect(stored.join('\n')).toContain('Two roads. Left, said A.');
  expect(stored.join('\n')).toContain('Two roads. Right, said B.');
});

/** The names of what the page's sessionStorage holds for the OneDrive sign-in (never its value). */
const storedSignInFields = (page: Page) =>
  page.evaluate(() => {
    const raw = sessionStorage.getItem('inkcomplete.onedrive.signin');
    return raw === null ? null : Object.keys(JSON.parse(raw) as object).sort();
  });

// Decided by the owner on 8 December 2026: the OneDrive sign-in is kept for the tab.
test('a reload keeps the OneDrive sign-in (no window, no hidden attempt); a new tab signs in for itself', async ({ microsoft }) => {
  const { a, b } = await twoDevicesOnOneDrive(microsoft, 'Night Shift', [['Clock', 'Midnight.']]);
  await openScene(b.page, 'Clock');
  await openScene(a.page, 'Clock');
  expect(await storedSignInFields(a.page)).toEqual(['clientId', 'refreshToken', 'v']);
  expect(await a.page.evaluate(() => Object.keys(localStorage).filter((k) => /onedrive|signin/i.test(k)))).toEqual([]);
  const opened = a.windowsOpened;
  const url = a.page.url();

  await a.page.reload();
  await expect(a.page.getByLabel('Scene text')).toHaveText('Midnight.');
  await expect(status(a.page)).toHaveText(SAVED_OD);
  await typeAtEnd(a.page, ' One o’clock.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText(SAVED_OD);
  await expect.poll(() => oneDriveScenes(microsoft, 'Night Shift').join('\n')).toContain('Midnight. One o’clock.');
  expect(a.silentAttempts).toBe(0);
  expect(a.windowsOpened).toBe(opened);
  expect(a.popupsBlocked).toBe(0);
  expect(await storedSignInFields(a.page)).toEqual(['clientId', 'refreshToken', 'v']);

  await regainFocus(b.page);
  await expect(b.page.getByLabel('Scene text')).toHaveText('Midnight. One o’clock.');

  // The tab is closed and the book opened in a new one: nothing was kept for it, so it asks.
  await a.page.close({ runBeforeUnload: true });
  const tab = await a.newPage();
  await tab.goto(url);
  await expect(tab.getByLabel('Scene text')).toHaveText('Midnight. One o’clock.');
  await expect(status(tab)).toHaveText('Sign in to keep saving');
  expect(await storedSignInFields(tab)).toBeNull();
  // One hidden attempt (Microsoft has no session it can use quietly), and no window without a click.
  expect(a.silentAttempts).toBe(1);
  expect(a.popupsBlocked).toBe(0);
  expect(a.windowsOpened).toBe(opened);
  await typeAtEnd(tab, ' Two o’clock.');
  await tab.clock.fastForward(5_000);
  await expect(status(tab)).toHaveText('Sign in to keep saving');

  await status(tab).click();
  await expect(status(tab)).toHaveText(SAVED_OD);
  expect(a.windowsOpened).toBe(opened + 1);
  expect(a.popupsBlocked).toBe(0);
  expect(oneDriveScenes(microsoft, 'Night Shift')).toHaveLength(1);
  expect(oneDriveScenes(microsoft, 'Night Shift')[0]).toContain('Midnight. One o’clock. Two o’clock.');
  expect(await storedSignInFields(tab)).toEqual(['clientId', 'refreshToken', 'v']);
});

test('a kept OneDrive sign-in that Microsoft refuses after a reload is removed, and the click signs in again', async ({ microsoft }) => {
  const { a } = await twoDevicesOnOneDrive(microsoft, 'Day Shift', [['Clock', 'Noon.']]);
  await openScene(a.page, 'Clock');
  microsoft.graph.expireTokens();
  microsoft.graph.revokeRefreshTokens();
  await a.page.reload();
  await expect(a.page.getByLabel('Scene text')).toHaveText('Noon.');
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  await expect(a.page.getByText('Not signed in to OneDrive. Your work is saved on this device.')).toBeVisible();
  expect(await storedSignInFields(a.page)).toBeNull();
  expect(a.silentAttempts).toBe(1);
  expect(a.popupsBlocked).toBe(0);
  await typeAtEnd(a.page, ' One o’clock.');
  await a.page.clock.fastForward(5_000);

  const opened = a.windowsOpened;
  await status(a.page).click();
  await expect(status(a.page)).toHaveText(SAVED_OD);
  expect(a.windowsOpened).toBe(opened + 1);
  expect(oneDriveScenes(microsoft, 'Day Shift')[0]).toContain('Noon. One o’clock.');
  expect(await storedSignInFields(a.page)).toEqual(['clientId', 'refreshToken', 'v']);
});

// Owner, 9 December 2026: "Sign out in this tab" on the OneDrive card. It forgets the sign-in kept
// for this tab (nothing is revoked at Microsoft), a reload does not bring it back, and nothing more
// is asked of Microsoft until the writer signs in again.
test('"Sign out in this tab" forgets the OneDrive sign-in for the tab; a reload stays signed out and Microsoft is asked nothing', async ({ microsoft }) => {
  const a = await microsoft.device('A');
  await newBook(a.page, 'Last Train');
  await addScene(a.page, 'Platform', 'The doors closed.');
  await linkToOneDrive(a.page);
  await openStorage(a.page);
  const card = a.page.getByRole('region', { name: 'OneDrive' });
  await expect(card.getByText(SAVED_OD)).toBeVisible();
  const signOut = card.getByRole('button', { name: 'Sign out in this tab' });
  await expect(signOut).toBeVisible();
  expect(await storedSignInFields(a.page)).toEqual(['clientId', 'refreshToken', 'v']);
  // Let what the link started (the settings, the vault) finish: from here on, nothing may leave.
  const microsoftRequests = () => a.requested.filter((u) => new URL(u).origin !== APP_ORIGIN).length;
  let seen = -1;
  await expect
    .poll(() => {
      const now = microsoftRequests();
      const still = now === seen;
      seen = now;
      return still;
    }, { intervals: [400] })
    .toBe(true);
  const windows = a.windowsOpened;

  await signOut.focus();
  await a.page.keyboard.press('Enter');
  await expect(card.getByRole('status')).toHaveText('Signed out in this tab. Your work is saved on this device.');
  await expect(signOut).toHaveCount(0);
  await expect(card.getByRole('heading', { name: 'OneDrive' })).toBeFocused();
  expect(await storedSignInFields(a.page)).toBeNull();
  await expect(card.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();

  await a.page.reload();
  await expect(a.page.getByRole('heading', { level: 1, name: 'Where this book is kept' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(signOut).toHaveCount(0);
  expect(await storedSignInFields(a.page)).toBeNull();

  await a.page.getByRole('link', { name: 'Back to the book' }).click();
  await openScene(a.page, 'Platform');
  await expect(a.page.getByLabel('Scene text')).toHaveText('The doors closed.');
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  await expect(a.page.getByText('Not signed in to OneDrive. Your work is saved on this device.')).toBeVisible();
  await typeAtEnd(a.page, ' Too late.');
  await a.page.clock.fastForward(5_000);
  await expect(status(a.page)).toHaveText('Sign in to keep saving');
  await expect(a.page.getByLabel('Scene text')).toHaveText('The doors closed. Too late.');

  expect(microsoftRequests(), 'no request to Microsoft after signing out').toBe(seen);
  expect(a.silentAttempts).toBe(0);
  expect(a.windowsOpened).toBe(windows);
  expect(a.popupsBlocked).toBe(0);
  expect(oneDriveScenes(microsoft, 'Last Train').join('\n')).not.toContain('Too late.');
});

// Step 7, Task 2b (F31): the fakes carry a picture's bytes through the browser exactly as sent,
// both ways, so a later picture test over Drive or OneDrive cannot be fooled by a text decode.
// Every byte value, and sequences that are not valid UTF-8 (a lone continuation byte, an overlong
// form, a cut-off sequence, a byte order mark).
const PICTURE_BYTES = [...Array.from({ length: 256 }, (_, i) => i), 0x80, 0xc0, 0xaf, 0xe2, 0x82, 0xff, 0xfe, 0xef, 0xbb, 0xbf];

test('the fake Drive carries a picture’s bytes from the browser and back exactly as sent', async ({ google }) => {
  const a = await google.device('A');
  await a.page.goto('./');
  const token = google.drive.issueToken();
  const back = await a.page.evaluate(
    async ({ token, bytes }) => {
      const auth = { Authorization: `Bearer ${token}` };
      const folder = await (
        await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify({ name: 'images', mimeType: 'application/vnd.google-apps.folder' }),
        })
      ).json();
      const enc = new TextEncoder();
      const head = enc.encode(
        `--b0\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: 'k3v9q2m8x1ab.png', parents: [folder.id], mimeType: 'image/png' })}\r\n--b0\r\nContent-Type: image/png\r\n\r\n`,
      );
      const tail = enc.encode('\r\n--b0--');
      const body = new Uint8Array([...head, ...bytes, ...tail]);
      const file = await (
        await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'multipart/related; boundary=b0' },
          body,
        })
      ).json();
      const got = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`, { headers: auth });
      return { id: file.id as string, bytes: [...new Uint8Array(await got.arrayBuffer())] };
    },
    { token, bytes: PICTURE_BYTES },
  );
  expect([...google.drive.bytesOf(back.id)]).toEqual(PICTURE_BYTES);
  expect(back.bytes).toEqual(PICTURE_BYTES);
});

test('the fake OneDrive carries a picture’s bytes from the browser and back exactly as sent', async ({ microsoft }) => {
  const a = await microsoft.device('A');
  await a.page.goto('./');
  const token = microsoft.graph.issueToken();
  const root = microsoft.graph.approotId();
  const back = await a.page.evaluate(
    async ({ token, root, bytes }) => {
      const auth = { Authorization: `Bearer ${token}` };
      const item = await (
        await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${root}:/k3v9q2m8x1ab.png:/content?%40microsoft.graph.conflictBehavior=fail`, {
          method: 'PUT',
          headers: { ...auth, 'Content-Type': 'image/png' },
          body: new Uint8Array(bytes),
        })
      ).json();
      // The download link is pre-authenticated: no token goes there.
      const got = await fetch(item['@microsoft.graph.downloadUrl']);
      return { id: item.id as string, bytes: [...new Uint8Array(await got.arrayBuffer())] };
    },
    { token, root, bytes: PICTURE_BYTES },
  );
  expect([...microsoft.graph.bytesOf(back.id)]).toEqual(PICTURE_BYTES);
  expect(back.bytes).toEqual(PICTURE_BYTES);
});
