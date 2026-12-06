import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { loadSettings, resetSettingsForTests, settingsDb } from '../settings/settings';
import { parseHash } from './router';
import { addPasskey, forgetOnThisDevice, getApiKey, getVault, resetVaultForTests, setApiKey } from '../vault/vault';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { NOTICE_CHANGED, useSettingsSync } from '../settings/settingsSync';
import { getStore } from './store';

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
  useSettingsSync.setState({ notice: null, refused: null });
  vi.restoreAllMocks();
});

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

  it('model fields show the defaults and "Reset to default" restores them', async () => {
    const user = userEvent.setup();
    openApp('#/settings');
    const fast = await screen.findByLabelText('Model for fixes and continuations');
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
    await waitFor(async () => expect((await loadSettings()).perBook[pid]).toEqual({ assistantOff: true }));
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
    expect((await loadSettings()).assistant).toEqual({ fix: 'on', continue: 'on', notes: 'on' });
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
    expect(await settingsDb.vault.count()).toBe(0);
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

  it('a key changed on another device is told until dismissed', async () => {
    const user = userEvent.setup();
    useSettingsSync.setState({ notice: NOTICE_CHANGED });
    openApp('#/settings');
    const card = within(await screen.findByRole('region', { name: 'Your Claude API key' }));
    expect(card.getByText(NOTICE_CHANGED)).toBeVisible();
    await user.click(card.getByRole('button', { name: 'Dismiss' }));
    expect(card.queryByText(NOTICE_CHANGED)).toBeNull();
    expect(useSettingsSync.getState().notice).toBeNull();
  });
});
