import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { getSettings, loadSettings, resetSettingsForTests, settingsDb, settingsFile } from '../settings/settings';
import { parseHash } from './router';
import {
  PENDING_TEXT,
  addPasskey,
  forgetOnThisDevice,
  getApiKey,
  getVault,
  resetVaultForTests,
  savedVaultFile,
  setApiKey,
  setPendingVault,
} from '../vault/vault';
import { createVault } from '../vault/crypto';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { DAMAGED_TEXT, NEWER_TEXT, NOTICE_REMOVED, SETTINGS_SYNC_TEXT, useSettingsSync } from '../settings/settingsSync';
import { getStore } from './store';
import { addUsage, resetUsageForTests } from '../assistant/usage';
import { act } from '@testing-library/react';
import { setProviders } from '../storage/providers';
import { MemoryProvider } from '../storage/memoryProvider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { getNoteName } from '../notes/noteName';
import { exportZip } from '../io/zip';
import { strFromU8, unzipSync } from 'fflate';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let pid: string;
let passkeys: ReturnType<typeof fakePasskeys>;

beforeEach(async () => {
  const store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await resetSettingsForTests();
  passkeys = fakePasskeys();
  await resetVaultForTests({ passkeys });
});
afterEach(() => {
  cleanup();
  location.hash = '';
  useSettingsSync.setState({ notice: null, refused: null, damaged: false, newer: false });
  vi.restoreAllMocks();
});

// The view is on screen before React has run its effects (the heading takes focus in one). Typing or
// updating before that races them: the heading's focus lands in the middle of a field and blurs it.
async function openSettings(hash = '#/settings') {
  openApp(hash);
  const heading = await screen.findByRole('heading', { name: 'Settings', level: 1 });
  await waitFor(() => expect(heading).toHaveFocus());
}

describe('settings route', () => {
  it('parses the general and per-book settings hashes', () => {
    expect(parseHash('#/settings')).toEqual({ name: 'settings', projectId: null });
    expect(parseHash('#/p/abc/settings')).toEqual({ name: 'settings', projectId: 'abc' });
  });
});

describe('settings screen', () => {
  it('shows the three switches with their options and saves on change', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const fix = await screen.findByRole('radiogroup', { name: 'Fix spelling and typos' });
    expect(fix.querySelectorAll('input')).toHaveLength(3);
    expect(screen.getByRole('radiogroup', { name: 'Continue my sentence' }).querySelectorAll('input')).toHaveLength(2);
    expect(screen.getByRole('radiogroup', { name: 'Notes on my scene' }).querySelectorAll('input')).toHaveLength(2);
    await user.click(screen.getByRole('radio', { name: 'Ask me first' }));
    await waitFor(async () => expect((await loadSettings()).assistant.fix).toBe('ask'));
    expect(screen.getByRole('radio', { name: 'Ask me first' })).toBeChecked();
    await user.click(radioIn('Notes on my scene', 'On'));
    await waitFor(async () => expect((await loadSettings()).assistant.notes).toBe('on'));
  });

  it('under the two world switches, one quiet sentence says an older device may switch them back off', async () => {
    openApp('#/settings');
    const ask = await screen.findByRole('radiogroup', { name: 'Questions about your world' });
    const note = screen.getByText('If another of your devices still runs an older version of Inkcomplete, it may switch this back off until it updates.');
    expect(note).toBeVisible();
    expect(screen.getAllByText(/older version of Inkcomplete, it may switch this back off/)).toHaveLength(1);
    // After both switches.
    expect(ask.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the two world switches after Notes on my scene, with their notes, off at first, and saves them', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const rules = await screen.findByRole('radiogroup', { name: 'Check against the world’s rules' });
    const ask = screen.getByRole('radiogroup', { name: 'Questions about your world' });
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings.indexOf('Check against the world’s rules')).toBe(headings.indexOf('Notes on my scene') + 1);
    expect(headings.indexOf('Questions about your world')).toBe(headings.indexOf('Notes on my scene') + 2);
    expect(
      screen.getByText(
        'Sends your Settled cards from Rule the World with notes on a scene, questions about a scene, Continue from here, the whole-book check and Check the selection. Ideas and open questions are not sent. A card a Settled card has a line to is named by its title and state, never its text. Never with typo fixes.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Lets you ask Claude about a card. The card, the cards one line away and your Settled cards are sent when you ask.'),
    ).toBeInTheDocument();
    for (const g of [rules, ask]) {
      expect(Array.from(g.querySelectorAll('input')).map((i) => [i.parentElement?.textContent, i.checked])).toEqual([
        ['On', false],
        ['Off', true],
      ]);
    }
    await user.click(radioIn('Check against the world’s rules', 'On'));
    await waitFor(async () => expect((await loadSettings()).assistant.worldRules).toBe('on'));
    await user.click(radioIn('Questions about your world', 'On'));
    await waitFor(async () => expect((await loadSettings()).assistant.worldAsk).toBe('on'));
  });

  it('model fields show the defaults and "Reset to default" restores them', async () => {
    const user = userEvent.setup();
    await openSettings();
    const fast = screen.getByLabelText('Model for fixes and continuations');
    expect(fast).toHaveValue(DEFAULT_FAST_MODEL);
    expect(screen.getByLabelText('Model for notes and questions')).toHaveValue(DEFAULT_DEEP_MODEL);
    await user.clear(fast);
    await user.type(fast, 'my-model');
    await user.tab();
    await waitFor(async () => expect((await loadSettings()).models.fast).toBe('my-model'));
    await user.click(screen.getAllByRole('button', { name: 'Reset to default' })[0]!);
    await waitFor(async () => expect((await loadSettings()).models.fast).toBe(DEFAULT_FAST_MODEL));
    expect(fast).toHaveValue(DEFAULT_FAST_MODEL);
  });

  it('a model typed before the saved settings have been read is not replaced by them', async () => {
    await settingsDb.rows.put({ id: 'settings', value: { version: 1, models: { fast: 'stored-model', deep: DEFAULT_DEEP_MODEL } } });
    // Hold the read of the stored settings, so the field is typed in before they arrive.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read = settingsDb.rows.get.bind(settingsDb.rows);
    vi.spyOn(settingsDb.rows, 'get').mockImplementation(((...args: Parameters<typeof read>) => gate.then(() => read(...args))) as typeof read);
    openApp('#/settings');
    const fast = await screen.findByLabelText('Model for fixes and continuations');
    expect(fast).toHaveValue(DEFAULT_FAST_MODEL);
    fireEvent.change(fast, { target: { value: 'typed-model' } });
    release();
    await waitFor(() => expect(getSettings().models.fast).toBe('stored-model'));
    expect(fast).toHaveValue('typed-model');
  });

  it('a model field with nothing typed shows the stored model once it has been read', async () => {
    await settingsDb.rows.put({ id: 'settings', value: { version: 1, models: { fast: 'stored-model', deep: DEFAULT_DEEP_MODEL } } });
    openApp('#/settings');
    expect(await screen.findByDisplayValue('stored-model')).toBe(screen.getByLabelText('Model for fixes and continuations'));
  });

  it('per-book switch "Assistant off for this book" is offered when opened from a book', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.queryByRole('checkbox', { name: 'Assistant off for this book' })).toBeNull();
    cleanup();
    openApp(`#/p/${pid}/settings`);
    const box = await screen.findByRole('checkbox', { name: 'Assistant off for this book' });
    expect(await screen.findByText('The Salt Road')).toBeInTheDocument();
    await user.click(box);
    await waitFor(async () => expect((await loadSettings()).perBook[pid]).toMatchObject({ assistantOff: true }));
    expect(box).toBeChecked();
  });

  it('a storage failure shows "Could not save on this device." and keeps the previous value', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    vi.spyOn(settingsDb.rows, 'put').mockRejectedValue(new Error('full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await user.click(screen.getByRole('radio', { name: 'Ask me first' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save on this device.');
    expect(screen.getByRole('radio', { name: 'Ask me first' })).not.toBeChecked();
    expect(radioIn('Fix spelling and typos', 'Off')).toBeChecked();
  });
});

describe('usage this session', () => {
  beforeEach(() => resetUsageForTests());

  it('settings show this session’s tokens: sent, read from cache, written, and "about $<n>" using the price table in defaults.ts with the note "Estimate only."', async () => {
    addUsage({ input: 200_000, cachedRead: 1_000_000, cacheWrite: 100_000, output: 50_000 }, DEFAULT_DEEP_MODEL);
    addUsage({ input: 90_000, cachedRead: 0, cacheWrite: 0, output: 0 }, DEFAULT_FAST_MODEL);
    await openSettings();
    const card = within(screen.getByRole('region', { name: 'Usage this session' }));
    expect(card.getByText('Sent').nextSibling).toHaveTextContent('290,000 tokens');
    expect(card.getByText('Read from cache').nextSibling).toHaveTextContent('1,000,000 tokens');
    expect(card.getByText('Written to cache').nextSibling).toHaveTextContent('100,000 tokens');
    expect(card.getByText('Received').nextSibling).toHaveTextContent('50,000 tokens');
    // 0.2 M × $4 + 1 M × $0.20 + 0.1 M × $5 + 0.05 M × $20 + 0.09 M × $0.10 (under Haiku's 100,000-token tier)
    expect(card.getByText('About $2.51')).toBeVisible();
    expect(card.getByText('Estimate only.')).toBeVisible();
    act(() => addUsage({ input: 10, cachedRead: 0, cacheWrite: 0, output: 0 }, 'a-model-without-a-price'));
    expect(card.getByText('Requests to models without a price here are not included.')).toBeVisible();
  });
});

describe('API key', () => {
  async function enterKey(user: ReturnType<typeof userEvent.setup>, key = KEY, a = PASS, b = PASS) {
    await user.type(await screen.findByLabelText('Claude API key'), key);
    await user.type(screen.getByLabelText('Passphrase'), a);
    await user.type(screen.getByLabelText('Repeat passphrase'), b);
    await user.click(screen.getByRole('button', { name: 'Save key' }));
  }

  it('entering a key asks for a passphrase twice, explains that the passphrase is the backup, then offers "Also use a passkey on this device"', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const card = await screen.findByRole('region', { name: 'Your Claude API key' });
    expect(card).toHaveTextContent(
      'Your key is encrypted with this passphrase. It is your backup: it unlocks your key on any device, including where a passkey is not available.',
    );
    await enterKey(user, KEY, PASS, 'a different passphrase');
    expect(await screen.findByRole('alert')).toHaveTextContent('The two passphrases do not match.');
    expect((await getVault()).state).toBe('none');
    await user.clear(screen.getByLabelText('Passphrase'));
    await user.clear(screen.getByLabelText('Repeat passphrase'));
    await user.clear(screen.getByLabelText('Claude API key'));
    await enterKey(user, KEY, 'too short', 'too short');
    expect(await screen.findByRole('alert')).toHaveTextContent('The passphrase must be at least 12 characters.');
    await user.clear(screen.getByLabelText('Passphrase'));
    await user.clear(screen.getByLabelText('Repeat passphrase'));
    await user.clear(screen.getByLabelText('Claude API key'));
    await enterKey(user);
    await user.click(await screen.findByRole('button', { name: 'Also use a passkey on this device' }));
    expect(await screen.findByText('Passkey added. It can unlock your key on this device.')).toBeInTheDocument();
    expect(passkeys.create).toHaveBeenCalledTimes(1);
    expect((await getVault()).hasPasskey).toBe(true);
    expect(await getApiKey()).toBe(KEY);
    expect((await loadSettings()).assistant).toEqual({ fix: 'on', continue: 'on', notes: 'on', worldRules: 'off', worldAsk: 'off' });
    expect(radioIn('Fix spelling and typos', 'On')).toBeChecked();
  });

  it('the key field is a password input, never pre-filled, and shows only "Key saved · ends in ••••<last 4>"', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const field = await screen.findByLabelText('Claude API key');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveValue('');
    await enterKey(user);
    expect(await screen.findByText(`Key saved · ends in ••••${KEY.slice(-4)}`)).toBeInTheDocument();
    expect(screen.queryByLabelText('Claude API key')).toBeNull();
    expect(document.body.innerHTML).not.toContain(KEY.slice(0, -4));
    await user.click(screen.getByRole('button', { name: 'Replace key' }));
    expect(screen.getByLabelText('Claude API key')).toHaveValue('');
    expect(screen.getByLabelText('Passphrase')).toHaveValue('');
    cleanup();
    openApp('#/settings');
    expect(await screen.findByText(`Key saved · ends in ••••${KEY.slice(-4)}`)).toBeInTheDocument();
    expect(screen.queryByLabelText('Claude API key')).toBeNull();
  });

  it('the key and passphrases never sit in the page’s HTML, and the fields are cleared after a failed save', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const field = await screen.findByLabelText('Claude API key');
    await user.type(field, KEY);
    await user.type(screen.getByLabelText('Passphrase'), PASS);
    await user.type(screen.getByLabelText('Repeat passphrase'), 'a different passphrase');
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(document.body.innerHTML).not.toContain(PASS);
    expect(field).not.toHaveAttribute('value');
    await user.click(screen.getByRole('button', { name: 'Save key' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The two passphrases do not match.');
    expect(field).toHaveValue('');
    expect(screen.getByLabelText('Passphrase')).toHaveValue('');
    expect(screen.getByLabelText('Repeat passphrase')).toHaveValue('');
  });

  it('the change-passphrase and passkey passphrase fields keep nothing in the HTML either', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await resetVaultForTests({ keepStorage: true, passkeys });
    openApp('#/settings');
    await user.click(await screen.findByRole('button', { name: 'Change passphrase' }));
    await user.type(screen.getByLabelText('Current passphrase'), PASS);
    await user.type(screen.getByLabelText('New passphrase'), 'a brand new passphrase');
    await user.click(screen.getByRole('button', { name: 'Also use a passkey on this device' }));
    await user.type(screen.getByLabelText('Enter your passphrase to add a passkey'), PASS);
    expect(document.body.innerHTML).not.toContain(PASS);
    expect(document.body.innerHTML).not.toContain('a brand new passphrase');
  });

  it('a change refused because another tab changed the key says so plainly', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    openApp('#/settings');
    await screen.findByText(/Key saved · ends in/);
    // Another tab put a file of another data key in place, and no message reached this one.
    const stored = (await settingsDb.vault.get('file'))!;
    await settingsDb.vault.put({ ...stored, value: { ...(stored.value as object), keyId: 'AAAAAAAAAAAAAAAAAAAAAA' } });
    await user.click(screen.getByRole('button', { name: 'Also use a passkey on this device' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your API key was changed in another tab or window, so this change was not made. Please try again.',
    );
  });

  it('when PRF is unsupported no passkey is offered', async () => {
    const user = userEvent.setup();
    passkeys = fakePasskeys(false);
    await resetVaultForTests({ passkeys });
    openApp('#/settings');
    await enterKey(user);
    await screen.findByText(/Key saved/);
    await waitFor(() => expect(passkeys.supported).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Also use a passkey on this device' })).toBeNull();
  });

  it('after a reload, adding a passkey asks for the passphrase first', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await resetVaultForTests({ keepStorage: true, passkeys });
    openApp('#/settings');
    await user.click(await screen.findByRole('button', { name: 'Also use a passkey on this device' }));
    expect(passkeys.create).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Enter your passphrase to add a passkey'), 'wrong passphrase!!');
    await user.click(screen.getByRole('button', { name: 'Add passkey' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That passphrase did not unlock your key.');
    await user.type(screen.getByLabelText('Enter your passphrase to add a passkey'), PASS);
    await user.click(screen.getByRole('button', { name: 'Add passkey' }));
    expect(await screen.findByText('Passkey added. It can unlock your key on this device.')).toBeInTheDocument();
    expect((await getVault()).hasPasskey).toBe(true);
  });

  it('a locked key shows "Unlock", which opens the unlock dialog; "Forget on this device" locks it', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await addPasskey();
    openApp('#/settings');
    await user.click(await screen.findByRole('button', { name: 'Forget on this device' }));
    expect(await screen.findByText('Key saved · locked on this device')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unlock your Claude API key' });
    await user.click(await screen.findByRole('button', { name: 'Use a passkey' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const status = await screen.findByText(`Key saved · ends in ••••${KEY.slice(-4)}`);
    await waitFor(() => expect(status).toHaveFocus()); // the Unlock button has gone; focus is not lost
  });

  it('a locked key can be replaced without the old passphrase', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await forgetOnThisDevice();
    openApp('#/settings');
    await user.click(await screen.findByRole('button', { name: 'Replace key' }));
    await enterKey(user, 'sk-ant-new-key-9876', 'a brand new passphrase', 'a brand new passphrase');
    expect(await screen.findByText('Key saved · ends in ••••9876')).toBeInTheDocument();
    expect(await getApiKey()).toBe('sk-ant-new-key-9876');
  });

  it('changing the passphrase needs the current one, warns about old copies and says passkeys were removed', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await addPasskey();
    openApp('#/settings');
    const card = await screen.findByRole('region', { name: 'Your Claude API key' });
    expect(card).toHaveTextContent(
      "Older copies of your key file may remain in your storage's version history and still open with the old passphrase. If someone else may know the old passphrase, make a new API key at Anthropic and replace it here.",
    );
    await user.click(screen.getByRole('button', { name: 'Change passphrase' }));
    await user.type(screen.getByLabelText('Current passphrase'), 'not the passphrase');
    await user.type(screen.getByLabelText('New passphrase'), 'a brand new passphrase');
    await user.type(screen.getByLabelText('Repeat new passphrase'), 'a brand new passphrase');
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That passphrase did not unlock your key.');
    expect((await getVault()).hasPasskey).toBe(true);
    // Every field is emptied after a failed attempt.
    expect(screen.getByLabelText('New passphrase')).toHaveValue('');
    await user.type(screen.getByLabelText('Current passphrase'), PASS);
    await user.type(screen.getByLabelText('New passphrase'), 'a brand new passphrase');
    await user.type(screen.getByLabelText('Repeat new passphrase'), 'a brand new passphrase');
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }));
    expect(
      await screen.findByText('Your passkeys were removed with the old passphrase. Add them again below.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Current passphrase')).toBeNull();
    expect((await getVault()).hasPasskey).toBe(false);
    expect(screen.getByRole('button', { name: 'Also use a passkey on this device' })).toBeInTheDocument();
  });

  it('replacing a key that had passkeys says they were removed', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await addPasskey();
    openApp('#/settings');
    await user.click(await screen.findByRole('button', { name: 'Replace key' }));
    await enterKey(user, 'sk-ant-new-key-9876', 'a brand new passphrase', 'a brand new passphrase');
    expect(
      await screen.findByText('Your passkeys were removed with the old passphrase. Add them again below.'),
    ).toBeInTheDocument();
  });

  it('removeApiKey after confirmation deletes the vault; the assistant goes idle', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    openApp('#/settings');
    await user.click(await screen.findByRole('button', { name: 'Remove key' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove your API key?' });
    expect(dialog).toHaveTextContent('The assistant stops until you add a key again.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((await getVault()).state).toBe('unlocked');
    await user.click(screen.getByRole('button', { name: 'Remove key' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove key' }));
    await waitFor(async () => expect((await getVault()).state).toBe('none'));
    expect(await getApiKey()).toBeNull();
    // Only the removal's rotation is kept, so a key saved later continues the count.
    expect((await settingsDb.vault.toArray()).map((r) => r.id)).toEqual(['removed']);
    expect(await screen.findByLabelText('Claude API key')).toHaveValue('');
  });

  it('nothing containing the API key is written to localStorage, the journal or console', async () => {
    const logged: unknown[] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(...args));
    }
    const user = userEvent.setup();
    openApp('#/settings');
    await enterKey(user);
    await user.click(await screen.findByRole('button', { name: 'Also use a passkey on this device' }));
    await screen.findByText('Passkey added. It can unlock your key on this device.');
    await user.click(screen.getByRole('button', { name: 'Forget on this device' }));
    await user.click(await screen.findByRole('button', { name: 'Unlock' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Passphrase'), 'wrong passphrase!!');
    await user.click(within(dialog).getByRole('button', { name: 'Unlock' }));
    await within(dialog).findByRole('alert');

    const dumps = [JSON.stringify(logged.map(String))];
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i)!;
      dumps.push(name, localStorage.getItem(name) ?? '');
    }
    for (const table of settingsDb.tables) dumps.push(JSON.stringify(await table.toArray()));
    const all = dumps.join('\n');
    for (const form of [KEY, KEY.slice(8, 40), btoa(KEY), PASS]) expect(all).not.toContain(form);
  });
});

function radioIn(group: string, option: string): HTMLElement {
  const g = screen.getByRole('radiogroup', { name: group });
  return Array.from(g.querySelectorAll('input')).find((i) => i.parentElement?.textContent === option)!;
}

describe('settings and other devices', () => {
  it('a book kept in a folder says "Settings stay on this device with folder storage."', async () => {
    await getStore().setBinding(pid, 'local', { id: 'The Salt Road', title: 'The Salt Road' });
    openApp(`#/p/${pid}/settings`);
    expect(await screen.findByText('Settings stay on this device with folder storage.')).toBeVisible();
    cleanup();
    openApp('#/settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByText('Settings stay on this device with folder storage.')).toBeNull();
  });

  it('a Google Drive that refused its app folder says settings stay on this device', async () => {
    await getStore().setBinding(pid, 'gdrive', { id: 'folder-1', title: 'The Salt Road' });
    useSettingsSync.setState({ refused: 'gdrive' });
    openApp(`#/p/${pid}/settings`);
    expect(
      await screen.findByText('Google Drive did not let Inkcomplete keep settings there, so they stay on this device.'),
    ).toBeVisible();
  });

  it('S3 storage that refused its settings folder says settings stay on this device, in its own words', async () => {
    await getStore().setBinding(pid, 's3', { id: 'the-salt-road-abc123', title: 'The Salt Road' });
    useSettingsSync.setState({ refused: 's3' });
    openApp(`#/p/${pid}/settings`);
    expect(
      await screen.findByText('Your S3 storage did not let Inkcomplete keep settings there, so they stay on this device.'),
    ).toBeVisible();
    expect(screen.queryByText(/Google|OneDrive/)).toBeNull();
    useSettingsSync.setState({ refused: null });
  });

  it('says that settings follow the writer only when the open book is kept in Google Drive, OneDrive or S3 storage', async () => {
    openApp('#/settings');
    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.queryByText(SETTINGS_SYNC_TEXT)).toBeNull();
    cleanup();
    await getStore().setBinding(pid, 'local', { id: 'folder-1', title: 'The Salt Road' });
    openApp(`#/p/${pid}/settings`);
    await screen.findByText('Settings stay on this device with folder storage.');
    expect(screen.queryByText(SETTINGS_SYNC_TEXT)).toBeNull();
    cleanup();
    for (const provider of ['gdrive', 'onedrive', 's3'] as const) {
      await getStore().setBinding(pid, provider, { id: 'folder-1', title: 'The Salt Road' });
      openApp(`#/p/${pid}/settings`);
      expect(await screen.findByText(SETTINGS_SYNC_TEXT)).toBeVisible();
      cleanup();
    }
  });

  it('with no key yet, says where to get one: a link to Anthropic that opens in a new tab', async () => {
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    const link = await card.findByRole('link', { name: /Get your key at Anthropic/ });
    expect(link).toHaveAttribute('href', 'https://platform.claude.com/settings/keys');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('a key removed on another device is told until dismissed', async () => {
    const user = userEvent.setup();
    useSettingsSync.setState({ notice: NOTICE_REMOVED });
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    expect(card.getByText(NOTICE_REMOVED)).toBeVisible();
    await user.click(card.getByRole('button', { name: 'Dismiss' }));
    expect(card.queryByText(NOTICE_REMOVED)).toBeNull();
    expect(useSettingsSync.getState().notice).toBeNull();
  });

  const OTHER_KEY = 'sk-ant-api03-AnotherKeyFromTheSecondDevice-9876543210zyxw';
  const OTHER_PASS = 'a different long passphrase';

  it('a key changed on another device waits: its passphrase opens it here, and the fields keep nothing', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    const { file: theirs } = await createVault(OTHER_KEY, OTHER_PASS, 1);
    await setPendingVault(theirs);
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    expect(await card.findByText(PENDING_TEXT.changed)).toBeVisible();
    expect(await card.findByText(/Key saved · ends in/)).toBeVisible(); // this device's key still works
    const field = card.getByLabelText('Passphrase used on the other device');
    await user.type(field, PASS);
    await user.click(card.getByRole('button', { name: 'Use that key' }));
    expect(await card.findByRole('alert')).toHaveTextContent('That passphrase did not unlock your key.');
    expect(field).toHaveValue('');
    await user.type(field, OTHER_PASS);
    expect(document.body.innerHTML).not.toContain(OTHER_PASS);
    await user.click(card.getByRole('button', { name: 'Use that key' }));
    await waitFor(() => expect(card.queryByText(PENDING_TEXT.changed)).toBeNull());
    expect(await getApiKey()).toBe(OTHER_KEY);
    expect(await savedVaultFile()).toEqual(theirs);
  });

  it('“Keep this device’s key instead” asks for confirmation and this device’s passphrase', async () => {
    const user = userEvent.setup();
    await setApiKey(KEY, PASS);
    await setPendingVault((await createVault(OTHER_KEY, OTHER_PASS, 4)).file);
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    await user.click(await card.findByRole('button', { name: "Keep this device's key instead" }));
    expect(
      card.getByText(
        "This replaces the key stored for your other devices with the one on this device. They will ask for this device's passphrase.",
      ),
    ).toBeVisible();
    expect(card.getByText('Passkeys added on this device will need adding again.')).toBeVisible();
    await user.click(card.getByRole('button', { name: 'Replace it for my other devices' }));
    expect(card.getByRole('alert')).toHaveTextContent("Enter this device's passphrase.");
    await user.type(card.getByLabelText("This device's passphrase"), PASS);
    await user.click(card.getByRole('button', { name: 'Replace it for my other devices' }));
    await waitFor(() => expect(card.queryByText(PENDING_TEXT.changed)).toBeNull());
    expect((await savedVaultFile())!.rotation).toBe(5);
    expect(await getApiKey()).toBe(KEY);
  });

  it('a key waiting on a device without one says so, beside the form to add a key', async () => {
    await setPendingVault((await createVault(OTHER_KEY, OTHER_PASS)).file);
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    expect(await card.findByText(PENDING_TEXT.waiting)).toBeVisible();
    expect(card.getByLabelText('Claude API key')).toBeVisible();
    expect(card.queryByRole('button', { name: "Keep this device's key instead" })).toBeNull();
  });

  it('the vault and settings sentences use straight apostrophes', () => {
    const texts = [...Object.values(PENDING_TEXT), NOTICE_REMOVED, DAMAGED_TEXT, ...Object.values(NEWER_TEXT), SETTINGS_SYNC_TEXT];
    for (const text of texts) expect(text).not.toMatch(/[‘’]/);
  });

  it('a key in storage that cannot be read is told, with the choice to keep this device’s', async () => {
    await setApiKey(KEY, PASS);
    useSettingsSync.setState({ damaged: true });
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    expect(await card.findByText(DAMAGED_TEXT)).toBeVisible();
    expect(card.getByRole('button', { name: "Keep this device's key instead" })).toBeVisible();
    expect((await getVault()).pending).toBe('none');
  });

  it('a key in storage from a newer version of the app asks the writer to update, with nothing to overwrite it', async () => {
    useSettingsSync.setState({ newer: true });
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    // No key here: nothing claims this device keeps one.
    expect(await card.findByText(NEWER_TEXT.noKey)).toBeVisible();
    expect(card.queryByText(NEWER_TEXT.withKey)).toBeNull();
    expect(card.queryByRole('button', { name: "Keep this device's key instead" })).toBeNull();
    cleanup();
    await setApiKey(KEY, PASS);
    useSettingsSync.setState({ newer: true, damaged: true });
    openApp('#/settings');
    const again = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    expect(await again.findByText(NEWER_TEXT.withKey)).toBeVisible();
    expect(again.queryByText(NEWER_TEXT.noKey)).toBeNull();
    expect(again.queryByText(DAMAGED_TEXT)).toBeNull();
    expect(again.queryByRole('button', { name: "Keep this device's key instead" })).toBeNull();
  });
});

describe('settings reach storage while the Settings screen is open', () => {
  afterEach(() => setProviders(null));

  async function cloud(provider: 'gdrive' | 'onedrive' | 's3' = 'gdrive') {
    const storage = new MemoryProvider(new Map(), provider);
    setProviders({ [provider]: storage });
    await getStore().setBinding(pid, provider, { id: 'folder-1', title: 'The Salt Road' });
    const remote = async (name: string) => {
      const text = (await storage.appData!.readAppFile(name))?.text;
      return text === undefined ? null : (JSON.parse(text) as Record<string, unknown>);
    };
    return remote;
  }

  async function enterKey(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByLabelText('Claude API key'), KEY);
    await user.type(screen.getByLabelText('Passphrase'), PASS);
    await user.type(screen.getByLabelText('Repeat passphrase'), PASS);
    await user.click(screen.getByRole('button', { name: 'Save key' }));
  }

  it('a book’s Settings: syncs on open, and a saved key, a switch and a removed key reach storage without going back to the book', async () => {
    const user = userEvent.setup();
    const remote = await cloud('onedrive');
    openApp(`#/p/${pid}/settings`);
    await waitFor(async () => expect(await remote('settings.json')).not.toBeNull());
    expect(await remote('vault.json')).toBeNull();

    await enterKey(user);
    await waitFor(async () => expect((await remote('vault.json'))?.wraps).toBeDefined());
    expect(JSON.stringify(await remote('vault.json'))).not.toContain(KEY);

    await user.click(screen.getByRole('checkbox', { name: 'Assistant off for this book' }));
    await waitFor(async () =>
      expect((await remote('settings.json'))?.perBook).toMatchObject({ [pid]: { assistantOff: true } }),
    );

    await user.click(await screen.findByRole('button', { name: 'Remove key' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove key' }));
    await waitFor(async () => expect((await remote('vault.json'))?.removed).toBeDefined());
    expect((await remote('vault.json'))?.wraps).toBeUndefined();
  });

  it('the home screen’s Settings syncs with the storage the writer’s books are kept in', async () => {
    const user = userEvent.setup();
    const remote = await cloud('gdrive');
    openApp('#/settings');
    await waitFor(async () => expect(await remote('settings.json')).not.toBeNull());
    await enterKey(user);
    await waitFor(async () => expect((await remote('vault.json'))?.wraps).toBeDefined());
  });

  it('a book kept in S3 storage: its Settings sync there too', async () => {
    const user = userEvent.setup();
    const remote = await cloud('s3');
    openApp(`#/p/${pid}/settings`);
    await waitFor(async () => expect(await remote('settings.json')).not.toBeNull());
    await enterKey(user);
    await waitFor(async () => expect((await remote('vault.json'))?.wraps).toBeDefined());
    expect(JSON.stringify(await remote('vault.json'))).not.toContain(KEY);
  });

  it('never asks for a sign-in: with no token held (after a reload), opening Settings, saving and removing a key ask Google for nothing', async () => {
    const user = userEvent.setup();
    const drive = fakeDrive();
    const inner = drive.auth();
    let signedIn = false;
    const getToken = vi.fn((interactive: boolean) => inner.getToken(interactive));
    const auth = { getToken, invalidate: inner.invalidate, hasToken: () => signedIn };
    const storage = new GDriveProvider(auth, drive.fetch, { sleep: async () => {} });
    setProviders({ gdrive: storage });
    await getStore().setBinding(pid, 'gdrive', { id: 'folder-1', title: 'The Salt Road' });

    for (const route of [`#/p/${pid}/settings`, '#/settings']) {
      openApp(route);
      await enterKey(user);
      await user.click(await screen.findByRole('button', { name: 'Remove key' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove key' }));
      await waitFor(async () => expect((await getVault()).state).toBe('none'));
      await new Promise((r) => setTimeout(r, 50));
      cleanup();
    }
    expect(getToken).not.toHaveBeenCalled();

    // Signed in (a book signed in this session): the same screen sends the key.
    signedIn = true;
    openApp(`#/p/${pid}/settings`);
    await enterKey(user);
    await waitFor(async () => expect(JSON.parse((await storage.appData!.readAppFile('vault.json'))!.text).wraps).toBeDefined());
    expect(getToken).toHaveBeenCalled();
    expect(getToken.mock.calls.every(([interactive]) => interactive === false)).toBe(true);
  });

  it('a book kept on this device or in a folder syncs nothing', async () => {
    const storage = new MemoryProvider(new Map(), 'gdrive');
    const read = vi.spyOn(storage.appData!, 'readAppFile');
    setProviders({ gdrive: storage });
    openApp(`#/p/${pid}/settings`);
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await new Promise((r) => setTimeout(r, 50));
    expect(read).not.toHaveBeenCalled();
  });
});

describe('Your notes (step 5b, D19)', () => {
  it('shows “Your name on notes” with its help, with or without a book, after Models', async () => {
    await openSettings();
    const section = screen.getByRole('region', { name: 'Your notes' });
    const field = within(section).getByRole('textbox', { name: 'Your name on notes' });
    expect(field).toHaveValue('');
    expect(field).toHaveAccessibleDescription('Shown on the notes you write on this device. Leave it empty to show no name.');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    // Step 7 put How the page looks straight after Models (F10); step 10 put its two sections
    // between them (F32); Your notes follows How the page looks.
    expect(headings.indexOf('How the page looks')).toBe(headings.indexOf('Models') + 3);
    expect(headings.indexOf('Your notes')).toBe(headings.indexOf('How the page looks') + 1);
    cleanup();
    await openSettings(`#/p/${pid}/settings`);
    expect(screen.getByRole('textbox', { name: 'Your name on notes' })).toBeInTheDocument();
  });

  it('keeps the name on this device, trimmed, and an emptied field clears it', async () => {
    const user = userEvent.setup();
    localStorage.setItem('inkcomplete:note-name', 'Ann');
    await openSettings();
    const field = screen.getByRole('textbox', { name: 'Your name on notes' });
    expect(field).toHaveValue('Ann');
    await user.clear(field);
    await user.type(field, '  Bo Quill ');
    expect(getNoteName()).toBe('Bo Quill');
    await user.tab();
    expect(field).toHaveValue('Bo Quill');
    await user.clear(field);
    expect(getNoteName()).toBe('');
    expect(localStorage.getItem('inkcomplete:note-name')).toBeNull();
  });

  it('the name is never written to the settings database or a zip', async () => {
    const user = userEvent.setup();
    await openSettings(`#/p/${pid}/settings`);
    await user.type(screen.getByRole('textbox', { name: 'Your name on notes' }), 'Zed Quill');
    await user.click(screen.getByRole('radio', { name: 'Ask me first' })); // a settings save
    await waitFor(async () => expect((await loadSettings()).assistant.fix).toBe('ask'));
    expect(getNoteName()).toBe('Zed Quill');
    for (const table of settingsDb.tables) expect(JSON.stringify(await table.toArray())).not.toContain('Zed Quill');
    const zip = unzipSync(await exportZip(getStore(), pid, JSON.stringify(settingsFile(await loadSettings()))));
    expect(Object.keys(zip)).toContain('settings.json');
    for (const bytes of Object.values(zip)) expect(strFromU8(bytes)).not.toContain('Zed Quill');
  });
});
