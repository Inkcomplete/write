// Takes the pictures of docs/screenshots and the four of root-site: `npm run screenshots`.
//
// One run makes the same pictures every time: a fresh browser, the clock set to 12 December 2026
// (London), seeded random numbers (so the books' ids and the Plotris pieces are the same), the
// dark look, and the demo books of demo.ts written through the app's own store. Each picture is a
// 1280 × 800 window at twice the pixels (2560 × 1600 PNG); the root page's are 1440 × 900 JPEGs.
//
// Run a few with `npm run screenshots -- -g "write|corkboard"` (the test titles are the file
// names). Pictures that need a real Google, Microsoft or S3 account are not taken here; they are
// listed in SKIPPED below.
//
// It is not part of the unit or end-to-end tests: Vitest looks only at *.test.ts and the e2e
// config only at e2e/.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeClaude, TEST_KEY } from '../../e2e/helpers/fakeClaude';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = `${ROOT}/docs/screenshots`;
const SITE = `${ROOT}/root-site`;

/** Pictures in docs/screenshots this script does not take, and why. */
export const SKIPPED = {
  'google-drive-folder.png': 'Google Drive itself, in a signed-in browser',
  'onedrive-folder.png': 'OneDrive itself, in a signed-in browser',
  'open-from-storage.png': 'lists books in a real OneDrive',
  'not-signed-in.png': 'a book kept in a real Google Drive',
  's3-storage.png': 'the S3 form, kept as it is',
  'share-dialog.png': 'sharing needs a Google or Microsoft account',
  'share-google-docs.png': 'sharing needs a Google account',
  'share-onedrive.png': 'sharing needs a Microsoft account',
  'sharing.png': 'shared copies in real Google and Microsoft accounts',
  'stop-sharing.png': 'sharing needs a Google account',
};

/** The moment the demo books are written; later steps set their own minutes. */
const START = '2026-12-12T09:12:00Z';
const at = (hhmm: string) => new Date(`2026-12-12T${hhmm}:00Z`);

interface Demo {
  novel: string;
  script: string;
  other: string;
  scenes: Record<string, string>;
  entries: Record<string, string>;
  boards: Record<string, string>;
  cards: Record<string, string>;
}

test.use({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
  locale: 'en-GB',
  timezoneId: 'Europe/London',
  reducedMotion: 'reduce',
});
test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let demo: Demo;

/** Same random numbers every run, for the app's ids and the game; the dark look chosen in Settings. */
async function steady(ctx: BrowserContext) {
  await ctx.clock.install({ time: new Date(START) });
  await ctx.addInitScript(() => {
    let s = 20261212;
    const next = () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
    Math.random = next;
    crypto.getRandomValues = (<T extends ArrayBufferView | null>(a: T): T => {
      if (a) {
        const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(next() * 256);
      }
      return a;
    }) as typeof crypto.getRandomValues;
    if (!localStorage.getItem('inkcomplete.theme')) localStorage.setItem('inkcomplete.theme', 'dark');
  });
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    reducedMotion: 'reduce',
    baseURL: test.info().project.use.baseURL,
  });
  await steady(context);
  page = await context.newPage();
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Inkcomplete', level: 1 })).toBeVisible();
  demo = (await page.evaluate(`import('/write/scripts/screenshots/demo.ts').then((m) => m.seed())`)) as Demo;
});

test.afterAll(async () => {
  await context?.close();
});

// ---- Helpers ------------------------------------------------------------------------------------------

const binder = () => page.getByRole('navigation', { name: 'Binder' });
const NOVEL = "The Lighthouse Keeper's Daughter";

/** Waits for the page to be still: fonts loaded, pictures decoded, no pointer over anything. */
async function still() {
  await page.mouse.move(1279, 400);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => (i.complete ? null : i.decode().catch(() => null))));
  });
  await page.waitForTimeout(400);
}

async function snap(name: string, options: { blur?: boolean; full?: boolean } = {}) {
  if (options.blur !== false) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await still();
  await page.screenshot({ path: `${SHOTS}/${name}`, animations: 'disabled', caret: 'hide', fullPage: options.full ?? false });
}

/** The root page's pictures, at one pixel per CSS pixel: 1440 × 900 JPEGs, and og.png at 1200 × 630. */
async function site(name: string, go: () => Promise<void>, size = { width: 1440, height: 900 }) {
  await page.setViewportSize(size);
  try {
    await go();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await still();
    const jpeg = name.endsWith('.jpg');
    await page.screenshot({ path: `${SITE}/${name}`, type: jpeg ? 'jpeg' : 'png', ...(jpeg ? { quality: 80 } : {}), scale: 'css', animations: 'disabled', caret: 'hide' });
  } finally {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
}

async function home() {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Inkcomplete', level: 1 })).toBeVisible();
}

async function book(id = demo.novel, title = NOVEL) {
  await page.goto(`./#/p/${id}`);
  await expect(page.getByRole('banner').getByText(title, { exact: true })).toBeVisible();
}

/** Opens a scene, sketchpad or entry by its row in the binder (so its chapter is chosen too). */
async function open(title: string) {
  await binder()
    .getByRole('link', { name: new RegExp(`^(Sketchpad |Complete )?${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( ,.*| Needs review| Rework)?$`) })
    .first()
    .click();
}

async function scene(title: string) {
  await open(title);
  await expect(page.getByLabel('Scene title')).toHaveValue(title);
  await expect(page.getByLabel('Scene text')).toBeVisible();
}

async function binderLink(name: string | RegExp) {
  await binder().getByRole('link', { name }).click();
}

async function exportMenu(item: string) {
  await binder().getByRole('button', { name: 'Export (save a copy)' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

async function entryMenu(entry: string, item?: string) {
  await binder().getByRole('button', { name: `Actions for ${entry}` }).click();
  const menu = binder().getByRole('group', { name: `Actions for ${entry}` });
  await expect(menu).toBeVisible();
  if (item) await menu.getByRole('button', { name: item, exact: true }).click();
  return menu;
}

async function dragBy(handle: Locator, dx: number, dy: number) {
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 20 + dx, box.y + box.height / 2 + dy, { steps: 10 });
  await page.mouse.up();
}

// ---- The pictures ---------------------------------------------------------------------------------------

test('overview.png books.png', async () => {
  await home();
  await expect(page.getByText(NOVEL)).toBeVisible();
  await snap('overview.png');
  await snap('books.png');
});

test('write.png', async () => {
  await book();
  await scene('Wreckage');
  await expect(page.getByText('Paused at 0:44:50. It runs when you type.')).toBeVisible();
  await snap('write.png');
  await site('write.jpg', async () => {
    await book();
    await scene('Wreckage');
  });
  await site(
    'og.png',
    async () => {
      await book();
      await scene('Wreckage');
    },
    { width: 1200, height: 630 },
  );
});

test('picture.png', async () => {
  await book();
  await scene('The Lamp Room');
  await expect(page.getByText('Skerry Light, from the Harrowby boat')).toBeVisible();
  await snap('picture.png');
});

test('look.png', async () => {
  await book();
  await scene('The Lamp Room');
  await page.getByRole('button', { name: 'Aa, how the page looks' }).click();
  await expect(page.getByRole('dialog', { name: 'How the page looks' })).toBeVisible();
  await snap('look.png');
  await page.keyboard.press('Escape');
});

test('sketchpad.png', async () => {
  await book();
  await open('Ending ideas');
  await expect(page.getByText('What if the letter is from Anders')).toBeVisible();
  await snap('sketchpad.png');
});

test('notes.png', async () => {
  // Notes sit beside the text only in a wide window: this one is 1440 × 900 (2880 × 1800).
  await page.setViewportSize({ width: 1440, height: 900 });
  await book();
  await scene('Supplies by Boat');
  await page.locator('.postit', { hasText: 'Say why he is afraid of the rock.' }).first().click();
  await expect(page.getByRole('button', { name: /^Go to text/ })).toBeVisible();
  await snap('notes.png');
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('promise.png', async () => {
  await book();
  await scene('Wreckage');
  // The clock stands still while typing, so the promise shows the same seconds every run.
  await page.clock.pauseAt(at('10:05'));
  await page.getByLabel('Scene text').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Six words for the promise here.');
  await expect(page.getByText(/You can pause in/)).toBeVisible();
  await snap('promise.png');
  await page.keyboard.press('Control+Alt+F');
  await expect(page.getByRole('button', { name: 'Leave focus mode' })).toBeVisible();
  await snap('focus.png');
  await page.keyboard.press('Escape');
  await page.clock.resume();
});

test('find.png', async () => {
  await book();
  await binderLink('Find and replace');
  const find = page.getByRole('region', { name: 'Find and replace' });
  await find.getByRole('textbox', { name: 'Find', exact: true }).fill('lamp');
  await find.getByRole('textbox', { name: 'Replace with', exact: true }).fill('lantern');
  await find.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(find.getByText('3 matches in 3 scenes.')).toBeVisible();
  await snap('find.png');
});

test('history.png', async () => {
  await book();
  await scene('The Lamp Room');
  await page.clock.setSystemTime(at('09:30'));
  await page.getByLabel('Scene text').getByText('She took the scraper').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('. At the top she stopped to listen for the clockwork.');
  await page.waitForTimeout(1500);
  await page.clock.setSystemTime(at('09:41'));
  await binderLink('Find and replace');
  const find = page.getByRole('region', { name: 'Find and replace' });
  await find.getByRole('textbox', { name: 'Find', exact: true }).fill('the scraper');
  await find.getByRole('textbox', { name: 'Replace with', exact: true }).fill('the ice scraper');
  await find.getByRole('button', { name: 'Find', exact: true }).click();
  await find.getByRole('button', { name: 'Replace all…' }).click();
  await page.getByRole('dialog', { name: 'Replace all?' }).getByRole('button', { name: 'Replace all', exact: true }).click();
  await expect(page.getByText('Replaced 1 match in 1 scene.')).toBeVisible();
  await page.clock.setSystemTime(at('09:52'));
  await book();
  await scene('The Lamp Room');
  await page.getByRole('tab', { name: 'History' }).click();
  const panel = page.getByRole('tabpanel', { name: 'History' });
  await panel.getByRole('button', { name: 'View' }).last().click();
  await expect(page.getByRole('button', { name: 'Restore this version' })).toBeVisible();
  await page.getByLabel('Show what changed since then').check();
  await snap('history.png');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
});

test('trash.png', async () => {
  await book();
  await binderLink(/^Trash/);
  await expect(page.getByRole('heading', { name: 'Trash', level: 1 })).toBeVisible();
  await snap('trash.png');
});

test('pictures.png', async () => {
  await book();
  await binderLink(/^Pictures/);
  await expect(page.getByRole('heading', { name: 'Pictures', level: 1 })).toBeVisible();
  // Thumbnails are made one by one after the page opens.
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll<HTMLImageElement>('.picture-thumb img')];
    return imgs.length >= 3 && imgs.every((i) => i.complete && i.naturalWidth > 0);
  });
  await snap('pictures.png');
});

test('corkboard.png', async () => {
  await book();
  await page.getByRole('link', { name: 'Make a Scene corkboard' }).first().click();
  await expect(page.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 })).toBeVisible();
  await snap('corkboard.png');
  await site('corkboard.jpg', async () => {
    await page.goto(`./#/p/${demo.novel}/corkboard`);
    await expect(page.getByRole('heading', { name: 'Make a Scene corkboard', level: 2 })).toBeVisible();
  });
});

test('plot-grid.png plotris-game.png', async () => {
  await book();
  await page.getByRole('link', { name: 'Plotris storylines' }).first().click();
  const heading = page.getByRole('heading', { name: 'Plotris storylines', level: 2 });
  await expect(heading).toBeVisible();
  await expect(page.locator('svg.sl-lines path').first()).toBeAttached();
  await snap('plot-grid.png');
  await site('plot-grid.jpg', async () => {
    await page.goto(`./#/p/${demo.novel}/plot`);
    await expect(page.getByRole('heading', { name: 'Plotris storylines', level: 2 })).toBeVisible();
  });

  // The game: a few pieces dropped by hand, with the clock still, so nothing falls on its own.
  await heading.getByText('Plotris', { exact: true }).dblclick();
  const game = page.getByRole('dialog', { name: 'Plotris, the game' });
  await expect(game).toBeVisible();
  await page.clock.pauseAt(at('10:20'));
  await game.getByRole('button', { name: 'Start' }).click();
  for (const moves of [['ArrowLeft', 'ArrowLeft', 'ArrowLeft'], ['ArrowRight', 'ArrowRight', 'ArrowRight'], ['ArrowUp'], ['ArrowLeft'], ['ArrowRight', 'ArrowUp']]) {
    for (const key of moves) await page.keyboard.press(key);
    await page.keyboard.press('Space');
    await page.clock.runFor(50);
  }
  await page.clock.runFor(1200);
  await snap('plotris-game.png', { blur: false });
  await page.keyboard.press('Escape');
  await page.clock.resume();
});

test('procrastinote.png notes-trash.png notes-delete-for-good.png', async () => {
  await book();
  await page.getByRole('link', { name: 'Procrastinote notes' }).first().click();
  await expect(page.getByRole('heading', { name: 'Procrastinote notes', level: 2 })).toBeVisible();
  await snap('procrastinote.png');
  await page.getByLabel('Show').selectOption({ label: 'In the trash' });
  await page.locator('.postit', { hasText: 'Cut the dream' }).first().click();
  await expect(page.getByRole('button', { name: 'Delete for good' }).first()).toBeVisible();
  await snap('notes-trash.png');
  await page.getByRole('button', { name: 'Delete for good' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await snap('notes-delete-for-good.png');
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('export-menu.png export.png ebook.png', async () => {
  await book();
  await scene('Supplies by Boat');
  // Bring the button near the top of the binder, so the whole menu fits under it.
  const button = binder().getByRole('button', { name: 'Export (save a copy)' });
  await button.evaluate((b) => b.scrollIntoView({ block: 'start' }));
  await button.click();
  await expect(page.getByRole('menuitem', { name: 'E-book (.epub)' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Book as a zip file' }).evaluate((i) => i.scrollIntoView({ block: 'end' }));
  await snap('export-menu.png', { blur: false });
  await page.getByRole('menuitem', { name: 'Word document (.docx)' }).click();
  await expect(page.getByRole('dialog', { name: 'Export as a Word document' })).toBeVisible();
  await snap('export.png');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await exportMenu('E-book (.epub)');
  await expect(page.getByRole('dialog', { name: 'Export as an e-book' })).toBeVisible();
  await snap('ebook.png');
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('print.png', async () => {
  await book();
  await exportMenu('Printed book (PDF)');
  await expect(page.getByRole('region', { name: 'Printed book' })).toBeVisible();
  await page.waitForTimeout(1500);
  await snap('print.png');
});

test('book-details.png', async () => {
  await book();
  await binderLink('Book details');
  await expect(page.getByRole('region', { name: 'Book details' })).toBeVisible();
  await snap('book-details.png');
});

test('wordict.png goals.png', async () => {
  await book();
  await binderLink(/^Wordict/);
  await expect(page.getByRole('heading', { name: /Wordict/, level: 1 })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 1300 });
  await snap('wordict.png');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: /goals…/ }).click();
  await expect(page.getByRole('dialog', { name: 'Goals for this book' })).toBeVisible();
  await snap('goals.png');
  await page.getByRole('button', { name: 'Cancel' }).click();
});

test('sideworld-menu.png', async () => {
  await book();
  await open('Marit');
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Marit');
  await entryMenu('Marit');
  await snap('sideworld-menu.png', { blur: false });
  await page.keyboard.press('Escape');
});

test('sideworld-pinned.png', async () => {
  await book();
  await scene('Supplies by Boat');
  await entryMenu('Marit', 'Pin open');
  const marit = page.getByRole('dialog', { name: 'Pinned: Marit' });
  await expect(marit).toBeVisible();
  await entryMenu('Skerry Light', 'Pin open');
  const light = page.getByRole('dialog', { name: 'Pinned: Skerry Light' });
  await expect(light).toBeVisible();
  await dragBy(marit.locator('.pin-head'), -60, 140);
  await dragBy(light.locator('.pin-head'), -380, 300);
  await snap('sideworld-pinned.png');
  // Leave no pins behind for the other pictures.
  await marit.getByRole('button', { name: 'Unpin' }).click();
  await light.getByRole('button', { name: 'Unpin' }).click();
});

test('screenplay.png', async () => {
  await book(demo.script, 'Harbour Lights');
  await open('INT. FERRY TERMINAL - NIGHT');
  await expect(page.getByText('The last ferry left an hour ago.')).toBeVisible();
  await snap('screenplay.png');
  await site('screenplay.jpg', async () => {
    await book(demo.script, 'Harbour Lights');
    await open('INT. FERRY TERMINAL - NIGHT');
    await expect(page.getByText('The last ferry left an hour ago.')).toBeVisible();
  });
});

// ---- Rule the World: the novel's world (demo.ts) ------------------------------------------------------

/** Opens Rule the World on a board of the novel, in the given view. */
async function world(board: string, view: 'Board' | 'Outline' = 'Board') {
  await page.goto(`./#/p/${demo.novel}/world`);
  await expect(page.getByRole('heading', { name: 'Rule the World world building', level: 2 })).toBeVisible();
  await page.getByRole('navigation', { name: 'Boards' }).getByRole('button', { name: board, exact: true }).click();
  const mode = page.getByRole('group', { name: 'View' }).getByRole('button', { name: view });
  if ((await mode.getAttribute('aria-pressed')) !== 'true') await mode.click();
  if (view === 'Board') await expect(page.getByRole('region', { name: `Board ${board}` })).toBeVisible();
  else await expect(page.getByRole('region', { name: 'Outline' })).toBeVisible();
}

const worldCard = (title: string) => page.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`) });

test('world-board.png world-outline.png', async () => {
  await world('Skerry Light');
  await worldCard('The lamp oil').click();
  await expect(page.getByRole('region', { name: 'Card' }).getByRole('textbox', { name: 'Title' })).toHaveValue('The lamp oil');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await snap('world-board.png');
  await site('world-board.jpg', async () => {
    await world('Skerry Light');
    await worldCard('The lamp oil').click();
    await expect(page.getByRole('region', { name: 'Card' })).toBeVisible();
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
  });
  await world('Skerry Light', 'Outline');
  await snap('world-outline.png');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Board' }).click();
});

test('world-import.png', async () => {
  await world('Skerry Light');
  await page.getByRole('button', { name: 'Import a document…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a document' });
  const bible = [
    '# Skerry Light: notes',
    '## The sea',
    '### Tides',
    'Twice a day; the landing is under water at high tide.',
    '### Storms',
    'The worst come in March.',
    '## The village',
    '### The chapel',
    'Its bell is rung for a boat lost.',
    '### The school',
    'Eleven children, one teacher.',
    '### The pub',
    'The Anchor. The ferryman drinks alone.',
    '## People',
    '### Old Tobias',
    'Kept the light before Marit’s father.',
  ].join('\n\n');
  await dialog.getByLabel('Document').setInputFiles({ name: 'Skerry Light notes.md', mimeType: 'text/markdown', buffer: Buffer.from(bible) });
  await expect(dialog.getByRole('table', { name: 'What will be made' }).getByRole('row')).toHaveCount(4);
  await dialog.getByRole('row', { name: /People/ }).getByRole('combobox', { name: 'Cards start as' }).selectOption('Settled');
  await snap('world-import.png');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('world-ask.png', async () => {
  // Claude is faked at the network level, with a made-up key: nothing leaves the machine.
  const claude = new FakeClaude();
  claude.streamText =
    'Rule 1 says the light is never out, but the lamp oil comes only by the ferry, once a week in winter. If the boat is late in a storm, the light runs dry. Either the tower keeps a reserve, or Rule 1 can be broken.';
  await claude.install(context);
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByLabel('Repeat passphrase', { exact: true }).fill('correct horse battery staple');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  const ask = page.getByRole('radiogroup', { name: 'Questions about your world' });
  await ask.getByLabel('On').click();
  await expect(ask.getByLabel('On')).toBeChecked();
  await world('Skerry Light');
  await worldCard('The lamp oil').click();
  const panel = page.getByRole('region', { name: 'Card' });
  await panel.getByRole('region', { name: 'Ask Claude' }).getByRole('button', { name: 'What does this contradict?' }).click();
  const answer = panel.getByRole('region', { name: 'Claude’s answer' });
  await expect(answer).toContainText('Either the tower keeps a reserve');
  const keep = panel.getByRole('button', { name: 'Keep as a card' });
  await expect(keep).toBeVisible();
  await keep.evaluate((b) => b.scrollIntoView({ block: 'end' }));
  await snap('world-ask.png');
  await context.unroute('https://api.anthropic.com/**');
});
