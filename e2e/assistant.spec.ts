// The Claude assistant, end to end. Anthropic is faked at the network level (helpers/fakeClaude.ts)
// and so is Google (helpers/fakeGoogle.ts); no real key or account is involved. The key used here
// is made up. Two devices are two browser contexts sharing one fake Google Drive.
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { openStorage } from './helpers/book';
import { FakeClaude, TEST_KEY } from './helpers/fakeClaude';
import { FakeGoogle } from './helpers/fakeGoogle';
import { fileURLToPath } from 'node:url';

const test = base.extend<{ claude: FakeClaude; google: FakeGoogle }>({
  claude: async ({}, use) => {
    await use(new FakeClaude());
  },
  google: async ({ browser }, use) => {
    const google = new FakeGoogle(browser);
    await use(google);
    await google.close();
  },
});

const PASSPHRASE = 'correct horse battery staple';
const SAVED = 'Saved to Google Drive';

async function newBook(page: Page, title: string) {
  await page.goto('./');
  await page.getByLabel('Book title').fill(title);
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

async function addScene(page: Page) {
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
}

const sceneText = (page: Page) => page.getByLabel('Scene text');

/** The scene's text without the grey suggestion, which is shown but not part of the book. */
const writtenText = (page: Page) =>
  sceneText(page).evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.continue-ghost').forEach((g) => g.remove());
    return copy.textContent;
  });

async function type(page: Page, text: string) {
  await sceneText(page).click();
  await page.keyboard.type(text);
}

/** From the book: Settings, then a key with a passphrase, then back to the book. */
async function saveKey(page: Page, passphrase = PASSPHRASE) {
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Claude API key', { exact: true }).fill(TEST_KEY);
  await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await page.getByLabel('Repeat passphrase', { exact: true }).fill(passphrase);
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved');
  // Saving the first key switches the behaviours on; wait for that before changing any.
  await expect(page.getByRole('radiogroup', { name: 'Notes on my scene' }).getByLabel('On')).toBeChecked();
}

async function backToBook(page: Page) {
  await page.getByRole('link', { name: 'Back to the book' }).click();
  await page.getByRole('navigation', { name: 'Binder' }).locator('a[data-row]').click();
  await expect(page.getByLabel('Scene text')).toBeVisible();
}

/** Switches one assistant behaviour off in Settings (the book stays open behind it). */
async function switchOff(page: Page, behaviour: 'Fix spelling and typos' | 'Continue my sentence' | 'Notes on my scene') {
  const group = page.getByRole('radiogroup', { name: behaviour });
  await group.getByLabel('Off').click(); // a controlled radio: it is checked once the setting is saved
  await expect(group.getByLabel('Off')).toBeChecked();
}

async function assistantTab(page: Page) {
  await page.getByRole('tab', { name: 'Assistant' }).click();
}

// ---- One device ----------------------------------------------------------------------------------

test('no request reaches api.anthropic.com before a key is saved, even with every switch on', async ({ page, claude }) => {
  await claude.install(page.context());
  const stray: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).hostname.endsWith('anthropic.com')) stray.push(r.url());
  });
  await newBook(page, 'No Key Yet');
  await addScene(page);
  // The switches are off until a key is saved; turn them on by hand, so only the missing key stops requests.
  await page.getByRole('link', { name: 'Settings' }).click();
  for (const behaviour of ['Fix spelling and typos', 'Continue my sentence', 'Notes on my scene']) {
    const on = page.getByRole('radiogroup', { name: behaviour }).getByLabel('On', { exact: true });
    await on.click();
    await expect(on).toBeChecked();
  }
  await backToBook(page);
  await type(page, 'teh cat sat. The door opened');
  await assistantTab(page);
  await expect(page.getByText('Add your Claude API key in Settings to switch the assistant on.', { exact: true })).toBeVisible();
  await page.waitForTimeout(4500); // longer than the fix (1.5 s) and continue (2 s) pauses
  expect(claude.calls).toHaveLength(0);
  expect(stray).toEqual([]);
  await expect(sceneText(page)).toHaveText('teh cat sat. The door opened');

  // Positive control: the same scene with a key does send, so the silence above was the missing key.
  claude.fixes = [{ find: 'teh', replace: 'the', kind: 'typo' }];
  await saveKey(page);
  await backToBook(page);
  await type(page, ' More.');
  await expect.poll(() => claude.calls.length, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(claude.calls.every((c) => c.key === TEST_KEY)).toBe(true);
});

test('save a key with a passphrase, type "teh cat", it becomes "the cat", Ctrl+Z restores "teh cat"', async ({ page, claude }) => {
  await claude.install(page.context());
  claude.fixes = [{ find: 'teh', replace: 'the', kind: 'typo' }];
  await newBook(page, 'Quiet Fixes');
  await addScene(page);
  await saveKey(page);
  await switchOff(page, 'Continue my sentence');
  await switchOff(page, 'Notes on my scene');
  await backToBook(page);
  await type(page, 'teh cat');
  await expect(sceneText(page)).toHaveText('the cat', { timeout: 10_000 });
  expect(claude.of('fix')[0]?.key).toBe(TEST_KEY);
  await page.keyboard.press('Control+z');
  await expect(sceneText(page)).toHaveText('teh cat');
});

test('a grey continuation appears, Tab accepts it, and it is saved after reload', async ({ page, claude }) => {
  await claude.install(page.context());
  await newBook(page, 'Continued');
  await addScene(page);
  await saveKey(page);
  await switchOff(page, 'Notes on my scene');
  await backToBook(page);
  await type(page, 'The door opened');
  const ghost: Locator = page.locator('.continue-ghost');
  await expect(ghost).toHaveText(' and nobody came.', { timeout: 10_000 });
  expect(await writtenText(page)).toBe('The door opened'); // grey text is not part of the book yet
  await page.keyboard.press('Tab');
  await expect(sceneText(page)).toHaveText('The door opened and nobody came.');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(sceneText(page)).toHaveText('The door opened and nobody came.');
});

test('API returns 529: typing is unaffected and the panel shows the could-not-be-reached text', async ({ page, claude }) => {
  await claude.install(page.context());
  claude.failStatus = 529;
  await newBook(page, 'Busy Day');
  await addScene(page);
  await saveKey(page);
  await switchOff(page, 'Continue my sentence');
  await switchOff(page, 'Notes on my scene');
  await backToBook(page);
  await assistantTab(page);
  await type(page, 'teh cat');
  await expect(page.getByText('Claude could not be reached. Trying again shortly.').first()).toBeVisible({ timeout: 10_000 });
  await page.keyboard.type(' sat down.');
  await expect(sceneText(page)).toHaveText('teh cat sat down.');
  await expect(page.getByText(/overloaded|Scripted failure|529/i)).toHaveCount(0); // never a raw error
});

test('ask a question: the streamed answer appears and the manuscript is unchanged', async ({ page, claude }) => {
  await claude.install(page.context());
  claude.streamText = 'Mara is the ferryman’s daughter.';
  await newBook(page, 'Questions');
  await addScene(page);
  await saveKey(page);
  await switchOff(page, 'Continue my sentence');
  await switchOff(page, 'Notes on my scene');
  await switchOff(page, 'Fix spelling and typos');
  await backToBook(page);
  await type(page, 'Mara waited at the ford.');
  await assistantTab(page);
  await page.getByLabel('Your question').fill('Who is Mara?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.locator('.ask-answer')).toContainText('Mara is the ferryman’s daughter.', { timeout: 10_000 });
  expect(claude.of('stream').length).toBeGreaterThan(0);
  await expect(sceneText(page)).toHaveText('Mara waited at the ford.');
  await page.waitForTimeout(800);
  await page.reload();
  await expect(sceneText(page)).toHaveText('Mara waited at the ford.');
});

test('a passkey (virtual authenticator with PRF): add it, forget the key, reload, unlock with the passkey', async ({ page, claude }) => {
  // Chromium's DevTools virtual authenticator, with the PRF extension the vault needs.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
  await claude.install(page.context());
  claude.fixes = [{ find: 'teh', replace: 'the', kind: 'typo' }];
  await newBook(page, 'Passkey');
  await addScene(page);
  await saveKey(page);
  await page.getByRole('button', { name: 'Also use a passkey on this device' }).click();
  await expect(page.getByText('Passkey added. It can unlock your key on this device.')).toBeVisible();
  await page.getByRole('button', { name: 'Forget on this device' }).click();
  await expect(page.locator('.key-status')).toHaveText('Key saved · locked on this device');
  await page.reload();
  await expect(page.locator('.key-status')).toHaveText('Key saved · locked on this device');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await page.getByRole('button', { name: 'Use a passkey' }).click();
  await expect(page.locator('.key-status')).toContainText('Key saved · ends in');
  await backToBook(page);
  await type(page, 'teh cat sat.');
  await expect(sceneText(page)).toHaveText('the cat sat.', { timeout: 10_000 });
  expect(claude.of('fix').at(-1)?.key).toBe(TEST_KEY);
});

// ---- Two devices ---------------------------------------------------------------------------------

async function linkToDrive(page: Page) {
  await openStorage(page);
  await page.getByRole('button', { name: 'Use Google Drive' }).click();
  await expect(page.getByTestId('storage-status')).toHaveText('This book is now saved to Google Drive.');
  await page.goBack();
  await expect(page.getByRole('navigation', { name: 'Binder' })).toBeVisible();
}

async function openFromDrive(page: Page, title: string) {
  await page.goto('./#/storage');
  await page.getByRole('button', { name: 'Look in Google Drive' }).click();
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.locator('.topbar-actions > .topbar-status:not(.error), .topbar-actions > .topbar-status-action')).toHaveText(SAVED);
}

/** Device A writes a book, links it to Drive and saves the key; the encrypted vault reaches Drive. */
async function deviceAWithKey(google: FakeGoogle, claude: FakeClaude, title: string) {
  const a = await google.device('A');
  await claude.install(a.context);
  await newBook(a.page, title);
  await addScene(a.page);
  await type(a.page, 'Mara waited at the ford.');
  await linkToDrive(a.page);
  await saveKey(a.page);
  // Settings follow only while the book is open, so go back to it; the pass that finds the storage sends the vault.
  await backToBook(a.page);
  await expect
    .poll(
      async () => {
        await a.page.clock.fastForward(5_000);
        return google.appFile('vault.json');
      },
      { timeout: 20_000 },
    )
    .not.toBeNull();
  return a;
}

test('device B: sign in to storage, enter the passphrase, the assistant works without re-entering the key', async ({ google, claude }) => {
  await deviceAWithKey(google, claude, 'Two Devices');
  const b = await google.device('B');
  // B's own fake, so the calls checked below are B's.
  const claudeB = new FakeClaude();
  claudeB.fixes = [{ find: 'teh', replace: 'the', kind: 'typo' }];
  await claudeB.install(b.context);
  await openFromDrive(b.page, 'Two Devices');
  await b.page.getByRole('link', { name: 'Settings' }).click();
  await expect(b.page.getByText('A Claude key from another device is waiting. Enter its passphrase to use it here.')).toBeVisible();
  await b.page.getByLabel('Passphrase used on the other device').fill(PASSPHRASE);
  await b.page.getByRole('button', { name: 'Use that key' }).click();
  await expect(b.page.locator('.key-status')).toContainText('Key saved');
  await backToBook(b.page);
  await b.page.getByRole('navigation', { name: 'Binder' }).locator('a[data-row]').click();
  await b.page.getByLabel('Scene text').click();
  await b.page.keyboard.press('Control+End');
  await b.page.keyboard.type(' teh cat sat.');
  await expect(sceneText(b.page)).toContainText('the cat sat.', { timeout: 10_000 });
  expect(claudeB.of('fix').length).toBeGreaterThan(0);
  expect(claudeB.calls.every((c) => c.key === TEST_KEY)).toBe(true);
});

test('wrong passphrase on device B: clear message, writing still works', async ({ google, claude }) => {
  await deviceAWithKey(google, claude, 'Wrong Passphrase');
  const b = await google.device('B');
  // B's own fake, so every call it records is B's; B's switches are on (synced from A), but it has no key.
  const claudeB = new FakeClaude();
  await claudeB.install(b.context);
  await openFromDrive(b.page, 'Wrong Passphrase');
  await b.page.getByRole('link', { name: 'Settings' }).click();
  await b.page.getByLabel('Passphrase used on the other device').fill('not the right passphrase');
  await b.page.getByRole('button', { name: 'Use that key' }).click();
  await expect(b.page.getByText('That passphrase did not unlock your key.')).toBeVisible();
  await backToBook(b.page);
  await b.page.getByRole('navigation', { name: 'Binder' }).locator('a[data-row]').click();
  await b.page.getByLabel('Scene text').click();
  await b.page.keyboard.press('Control+End');
  await b.page.keyboard.type(' Still writing.');
  await expect(sceneText(b.page)).toContainText('Still writing.');
  await b.page.waitForTimeout(4500);
  expect(claudeB.calls).toHaveLength(0); // no key on this device, so no request at all
});

test('the stored vault file and all browser storage contain no plain API key', async ({ google, claude }) => {
  const a = await deviceAWithKey(google, claude, 'No Plain Key');
  const vault = google.appFile('vault.json');
  expect(vault).not.toBeNull();
  expect(vault).not.toContain(TEST_KEY);
  expect(vault).not.toContain('FAKE-e2e');
  for (const text of google.book('No Plain Key').values()) expect(text).not.toContain('FAKE-e2e');

  const stored = await a.page.evaluate(async () => {
    // Everything the page can read, text and bytes alike (bytes as Latin-1 and as UTF-8 text).
    const out: string[] = [];
    const walk = (v: unknown, depth = 0): void => {
      if (depth > 12 || v === null || v === undefined) return;
      if (typeof v === 'string') out.push(v);
      else if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
        const bytes = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        out.push(Array.from(bytes, (b) => String.fromCharCode(b)).join(''), new TextDecoder().decode(bytes));
      } else if (typeof v === 'object') for (const x of Object.values(v as object)) walk(x, depth + 1);
    };
    for (const [k, v] of Object.entries(localStorage)) out.push(k, v);
    for (const [k, v] of Object.entries(sessionStorage)) out.push(k, v);
    out.push(document.cookie);
    for (const name of await caches.keys()) out.push(name);
    for (const info of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(info.name!);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((res, rej) => {
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        walk(rows);
      }
      db.close();
    }
    return out;
  });
  expect(stored.length).toBeGreaterThan(5);
  for (const s of stored) {
    expect(s).not.toContain('FAKE-e2e');
    expect(s).not.toContain('sk-ant');
  }
  // And no address the page asked for carries the key.
  for (const url of a.requested) expect(url).not.toContain('FAKE-e2e');
});

// ---- Pictures (step 7, Task 8; preflight F22) -------------------------------------------------

test('a scene with a picture: every request carries `[picture: <description>]` and nothing else of it', async ({ page, claude }) => {
  await claude.install(page.context());
  claude.streamText = ' The heron lifted.';
  await newBook(page, 'Herons');
  await addScene(page);
  await saveKey(page);
  await backToBook(page);
  await type(page, 'Mara waited at teh weir while the water ran high and brown over the stones, and the light went.');
  // A picture with a caption, then text after it.
  await page.getByRole('button', { name: 'Insert picture' }).click();
  const dialog = page.getByRole('dialog', { name: 'Insert a picture' });
  await dialog.getByLabel('Choose a file').setInputFiles(fileURLToPath(new URL('fixtures/pictures/camera-gps.jpg', import.meta.url)));
  await expect(dialog.locator('img.picture-preview')).toBeVisible();
  await dialog.getByLabel('Describe the picture').fill('A heron on the weir');
  await dialog.getByLabel('Caption (optional)').fill('At dawn, by J. Fenn');
  await dialog.getByRole('button', { name: 'Insert' }).click();
  await expect(dialog).toBeHidden();
  // Focus goes back to the text a moment after the dialog closes: a key pressed before that is lost (final review M1).
  await expect(page.getByLabel('Scene text')).toBeFocused();
  await page.keyboard.type('Joss watched it go over the far bank and out of sight');
  await expect.poll(() => claude.of('stream').length, { timeout: 10_000 }).toBeGreaterThan(0); // the continuation
  await expect.poll(() => claude.of('fix').length, { timeout: 10_000 }).toBeGreaterThan(0);

  await assistantTab(page);
  const notes = page.getByRole('region', { name: 'Claude’s notes' });
  await notes.getByRole('button', { name: 'Check this scene' }).click();
  await expect.poll(() => claude.of('notes').length, { timeout: 10_000 }).toBeGreaterThan(0);
  const asked = claude.of('stream').length;
  await page.getByLabel('Your question').fill('What does the heron mean?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect.poll(() => claude.of('stream').length, { timeout: 10_000 }).toBeGreaterThan(asked);
  await page.getByRole('button', { name: 'Check the whole book' }).click();
  await page.getByRole('button', { name: 'Send the whole book' }).click();
  await expect.poll(() => claude.of('book').length, { timeout: 10_000 }).toBeGreaterThan(0);

  const id = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('inkcomplete-pictures');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('pictures').objectStore('pictures').getAll();
          req.onsuccess = () => resolve((req.result as { path: string }[])[0]!.path.slice('images/'.length, -'.jpg'.length));
        };
      }),
  );
  expect(id).toMatch(/^[a-z0-9]{12}$/);
  const bodies = claude.calls.map((c) => JSON.stringify(c.body));
  for (const body of bodies) {
    expect(body).not.toContain('](images/');
    expect(body).not.toContain('images/');
    expect(body).not.toContain(id);
    expect(body).not.toContain('At dawn');
    expect(body).not.toContain('blob:');
  }
  // The scene went with the picture's description where the picture is.
  // (A fix sends one paragraph and its neighbours' text only: a picture has none.)
  const withScene = claude.calls.filter((c) => c.kind !== 'fix').map((c) => JSON.stringify(c.body)).filter((b) => b.includes('Mara waited at'));
  expect(withScene.length).toBeGreaterThanOrEqual(3); // continue, notes, the question, the whole book
  for (const body of withScene) expect(body).toContain('[picture: A heron on the weir]');
});
