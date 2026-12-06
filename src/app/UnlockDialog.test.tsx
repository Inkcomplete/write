import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UnlockDialog from './UnlockDialog';
import { addPasskey, forgetOnThisDevice, getVault, resetVaultForTests, setApiKey } from '../vault/vault';
import { PasskeyCancelledError } from '../vault/passkey';
import { fakePasskeys, TEST_API_KEY as KEY, TEST_PASSPHRASE as PASS } from '../vault/testing';
import { resetSettingsForTests } from '../settings/settings';

// Fast PBKDF2 for tests; crypto.iterations.test.ts checks the real count.
vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let passkeys: ReturnType<typeof fakePasskeys>;

async function lockedVault(withPasskey: boolean, supported = true) {
  passkeys = fakePasskeys(supported);
  await resetVaultForTests({ passkeys });
  await setApiKey(KEY, PASS);
  if (withPasskey) await addPasskey();
  await forgetOnThisDevice();
}

function open() {
  const onClose = vi.fn();
  const onUnlocked = vi.fn();
  render(<UnlockDialog onClose={onClose} onUnlocked={onUnlocked} />);
  return { onClose, onUnlocked };
}

beforeEach(resetSettingsForTests);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('unlock dialog', () => {
  it('unlocks with the passphrase', async () => {
    const user = userEvent.setup();
    await lockedVault(false);
    const { onUnlocked } = open();
    expect(screen.getByRole('dialog', { name: 'Unlock your Claude API key' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Passphrase'), PASS);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalled());
    expect((await getVault()).state).toBe('unlocked');
  });

  it('wrong passphrase shows "That passphrase did not unlock your key." and stays locked', async () => {
    const user = userEvent.setup();
    await lockedVault(false);
    const { onUnlocked } = open();
    const field = screen.getByLabelText('Passphrase');
    await user.type(field, 'not my passphrase at all');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That passphrase did not unlock your key.');
    expect((await getVault()).state).toBe('locked');
    expect(onUnlocked).not.toHaveBeenCalled();
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('That passphrase did not unlock your key.');
  });

  it('the passphrase never sits in the page’s HTML', async () => {
    const user = userEvent.setup();
    await lockedVault(false);
    open();
    await user.type(screen.getByLabelText('Passphrase'), PASS);
    expect(document.body.innerHTML).not.toContain(PASS);
  });

  it('keeps focus inside, and Escape working, while a passkey prompt is open', async () => {
    const user = userEvent.setup();
    await lockedVault(true);
    let answer: () => void = () => {};
    passkeys.evaluate.mockImplementationOnce(
      () => new Promise((_, reject) => (answer = () => reject(new PasskeyCancelledError()))),
    );
    const { onClose } = open();
    try {
      const button = await screen.findByRole('button', { name: 'Use a passkey' });
      await user.click(button);
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute('aria-disabled', 'true');
      await user.keyboard('{Escape}');
      expect(onClose).toHaveBeenCalled();
    } finally {
      answer(); // the vault waits for the prompt before the next test can start
    }
  });

  it('unlocks with a passkey', async () => {
    const user = userEvent.setup();
    await lockedVault(true);
    const { onUnlocked } = open();
    await user.click(await screen.findByRole('button', { name: 'Use a passkey' }));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalled());
    expect(passkeys.evaluate).toHaveBeenCalledWith(['cred-1']);
  });

  it('when PRF is unsupported the passkey option is hidden and passphrase still works', async () => {
    const user = userEvent.setup();
    await lockedVault(true, false);
    const { onUnlocked } = open();
    await waitFor(() => expect(passkeys.supported).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Use a passkey' })).toBeNull();
    await user.type(screen.getByLabelText('Passphrase'), PASS);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalled());
  });

  it('a cancelled passkey prompt leaves the state unchanged and offers the passphrase', async () => {
    const user = userEvent.setup();
    await lockedVault(true);
    const { onUnlocked } = open();
    passkeys.cancelNext();
    await user.click(await screen.findByRole('button', { name: 'Use a passkey' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The passkey was not used. You can unlock with your passphrase instead.',
    );
    expect((await getVault()).state).toBe('locked');
    expect(onUnlocked).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Passphrase')).toHaveFocus();
  });

  it('Cancel and Escape close it without unlocking', async () => {
    const user = userEvent.setup();
    await lockedVault(false);
    const { onClose } = open();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect((await getVault()).state).toBe('locked');
  });
});
