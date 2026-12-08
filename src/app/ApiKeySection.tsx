// The settings card for the writer's Claude API key: save or replace it under a passphrase,
// change the passphrase, add a passkey, unlock, forget on this device, remove; and a key from
// another device that waits until it is opened here (or this device's key is kept instead).
//
// Secret fields are uncontrolled (UnlockDialog.SecretField): nothing typed is kept in React
// state or in the page's HTML, and fields are cleared after every attempt.
import { useEffect, useRef, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import ExternalLink from './ExternalLink';
import UnlockDialog, { SecretField, WRONG_PASSPHRASE, isUnusablePasskey, takeSecrets, vaultMessage } from './UnlockDialog';
import {
  NeedsPassphraseError,
  NoVaultError,
  PENDING_TEXT,
  VaultChangedError,
  addPasskey,
  adoptPendingKey,
  changePassphrase,
  forgetOnThisDevice,
  getApiKey,
  keepThisDevicesKey,
  passkeySupported,
  removeApiKey,
  setApiKey,
  unlock,
  useVault,
} from '../vault/vault';
import {
  MIN_PASSPHRASE_LENGTH,
  WrongPasskeyError,
  WrongPassphraseError,
  passphraseLongEnough,
  samePassphrase,
} from '../vault/crypto';
import { PasskeyCancelledError } from '../vault/passkey';
import { DAMAGED_TEXT, NEWER_TEXT, dismissSettingsNotice, useSettingsSync } from '../settings/settingsSync';

const SAVE_FAILED = 'Could not save on this device.';
const PASSKEY_ADDED = 'Passkey added. It can unlock your key on this device.';
const PASSKEY_NOT_ADDED = 'The passkey was not added.';
const PASSKEY_UNUSABLE = 'That passkey cannot unlock your key. Your passphrase still works.';
const PASSKEYS_REMOVED = 'Your passkeys were removed with the old passphrase. Add them again below.';
const PASSPHRASE_CHANGED = 'Passphrase changed.';
const KEEP_CONFIRM =
  "This replaces the key stored for your other devices with the one on this device. They will ask for this device's passphrase.";
const KEEP_PASSKEYS = 'Passkeys added on this device will need adding again.';
const PASSKEY_CANCELLED = 'The passkey was not used. You can use the passphrase instead.';
const PASSKEY_FAILED = 'That passkey could not open the key. You can use the passphrase instead.';
const OLD_COPIES =
  "Older copies of your key file may remain in your storage's version history and still open with the old passphrase. If someone else may know the old passphrase, make a new API key at Anthropic and replace it here.";

/** The new-passphrase checks shared by saving a key and changing the passphrase; null when fine. */
export function passphraseProblem(first: string, second: string): string | null {
  if (!passphraseLongEnough(first)) return `The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`;
  if (!samePassphrase(first, second)) return 'The two passphrases do not match.';
  return null;
}

/** Anthropic's page for API keys; it asks for a sign-in or a new account first. */
export const GET_KEY_URL = 'https://platform.claude.com/settings/keys';

/** Enter a key and the passphrase that encrypts it. */
function KeyForm({ onSaved, onCancel }: { onSaved(): void; onCancel?(): void }) {
  const keyField = useRef<HTMLInputElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const secondField = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const [rawKey, first, second] = takeSecrets(keyField, firstField, secondField);
    const key = rawKey!.trim();
    const problem = key ? passphraseProblem(first!, second!) : 'Enter your Claude API key.';
    if (problem) {
      setError(problem);
      keyField.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setApiKey(key, first!);
      onSaved();
    } catch (err) {
      console.error('Could not save the API key.', (err as Error)?.name);
      setError(vaultMessage(err) ?? SAVE_FAILED);
      setBusy(false);
    }
  };

  return (
    <form className="setting key-form" onSubmit={(e) => void submit(e)}>
      <p className="storage-note">
        No key yet? <ExternalLink href={GET_KEY_URL}>Get your key at Anthropic</ExternalLink>. Sign in or create an
        account there, make an API key, and set how much you are willing to spend.
      </p>
      <SecretField id="set-api-key" label="Claude API key" inputRef={keyField} autoComplete="off" readOnly={busy} />
      <p className="storage-note">Your key is encrypted on this device before it is stored, and is sent only to Anthropic.</p>
      <SecretField id="set-passphrase" label="Passphrase" inputRef={firstField} autoComplete="new-password" readOnly={busy} />
      <SecretField
        id="set-passphrase-again"
        label="Repeat passphrase"
        inputRef={secondField}
        autoComplete="new-password"
        readOnly={busy}
      />
      <p className="storage-note">
        Your key is encrypted with this passphrase. It is your backup: it unlocks your key on any device, including where
        a passkey is not available. Use at least {MIN_PASSPHRASE_LENGTH} characters. If you forget it, enter your API key
        again.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="setting-actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save key'}
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** Change the passphrase; the vault rotates its data key and drops passkey wraps. */
function ChangePassphrase({ onChanged, onRefused }: { onChanged(): void; onRefused(text: string): void }) {
  const [open, setOpen] = useState(false);
  const currentField = useRef<HTMLInputElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const secondField = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    takeSecrets(currentField, firstField, secondField);
    setOpen(false);
    setError(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const [current, first, second] = takeSecrets(currentField, firstField, secondField);
    const problem = current ? passphraseProblem(first!, second!) : 'Enter your current passphrase.';
    if (problem) {
      setError(problem);
      currentField.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassphrase(current!, first!);
      close();
      onChanged();
    } catch (err) {
      if (err instanceof WrongPassphraseError) {
        setError(WRONG_PASSPHRASE);
      } else if (err instanceof VaultChangedError || err instanceof NoVaultError) {
        onRefused(err.message); // this form may be gone once the state catches up
      } else {
        console.error('Could not change the passphrase.', (err as Error)?.name);
        setError(vaultMessage(err) ?? SAVE_FAILED);
      }
      currentField.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="setting">
      {open ? (
        <form className="setting key-form" onSubmit={(e) => void submit(e)}>
          <SecretField
            id="set-current-passphrase"
            label="Current passphrase"
            inputRef={currentField}
            autoComplete="current-password"
            readOnly={busy}
          />
          <SecretField
            id="set-new-passphrase"
            label="New passphrase"
            inputRef={firstField}
            autoComplete="new-password"
            readOnly={busy}
          />
          <SecretField
            id="set-new-passphrase-again"
            label="Repeat new passphrase"
            inputRef={secondField}
            autoComplete="new-password"
            readOnly={busy}
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="setting-actions">
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save passphrase'}
            </button>
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          Change passphrase
        </button>
      )}
      <p className="storage-note">{OLD_COPIES}</p>
    </div>
  );
}

/** "Also use a passkey on this device"; asks for the passphrase first when the session key cannot be wrapped again. */
function PasskeyOffer({ onRefused }: { onRefused(text: string): void }) {
  const { rewrapNeedsPassphrase } = useVault();
  const [asking, setAsking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const add = async (withPassphrase?: string) => {
    setBusy(true);
    setMessage(null);
    try {
      if (withPassphrase !== undefined) await unlock({ passphrase: withPassphrase });
      await addPasskey();
      setAsking(false);
      setMessage({ text: PASSKEY_ADDED, error: false });
    } catch (e) {
      if (e instanceof NeedsPassphraseError) {
        setAsking(true); // the key in use here cannot be wrapped again
        return;
      }
      if (e instanceof VaultChangedError || e instanceof NoVaultError) {
        onRefused(e.message); // this offer may be gone once the state catches up
        return;
      }
      const expected = e instanceof WrongPassphraseError || e instanceof PasskeyCancelledError || isUnusablePasskey(e);
      if (!expected) console.error('Could not add the passkey.', (e as Error)?.name);
      const text =
        e instanceof WrongPassphraseError
          ? WRONG_PASSPHRASE
          : e instanceof PasskeyCancelledError
            ? PASSKEY_NOT_ADDED
            : isUnusablePasskey(e)
              ? PASSKEY_UNUSABLE
              : (vaultMessage(e) ?? SAVE_FAILED);
      setMessage({ text, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="setting">
      {asking ? (
        <form
          className="setting key-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            const [passphrase] = takeSecrets(field);
            setFilled(false);
            if (passphrase) void add(passphrase);
          }}
        >
          <SecretField
            id="set-passkey-passphrase"
            label="Enter your passphrase to add a passkey"
            inputRef={field}
            autoComplete="current-password"
            readOnly={busy}
            onFilled={setFilled}
          />
          <div className="setting-actions">
            <button type="submit" className="btn-primary" disabled={busy || !filled}>
              Add passkey
            </button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button type="button" disabled={busy} onClick={() => (rewrapNeedsPassphrase ? setAsking(true) : void add())}>
          Also use a passkey on this device
        </button>
      )}
      {message && (
        <p role={message.error ? 'alert' : 'status'} className={message.error ? 'error' : 'storage-note'}>
          {message.text}
        </p>
      )}
    </div>
  );
}

/** "Keep this device's key instead": confirmed with this device's passphrase. */
function KeepThisDevicesKey() {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    takeSecrets(field);
    setOpen(false);
    setError(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const [passphrase] = takeSecrets(field);
    if (!passphrase) {
      setError("Enter this device's passphrase.");
      field.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await keepThisDevicesKey(passphrase, useSettingsSync.getState().damagedRotation ?? -1);
      useSettingsSync.setState({ damaged: false, damagedRotation: null });
      close();
    } catch (err) {
      if (!(err instanceof WrongPassphraseError)) console.error("Could not keep this device's key.", (err as Error)?.name);
      setError(err instanceof WrongPassphraseError ? WRONG_PASSPHRASE : (vaultMessage(err) ?? SAVE_FAILED));
      field.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div className="setting-actions">
        <button type="button" onClick={() => setOpen(true)}>
          Keep this device's key instead
        </button>
      </div>
    );
  }
  return (
    <form className="setting key-form" onSubmit={(e) => void submit(e)}>
      <p>{KEEP_CONFIRM}</p>
      <p>{KEEP_PASSKEYS}</p>
      <SecretField
        id="keep-passphrase"
        label="This device's passphrase"
        inputRef={field}
        autoComplete="current-password"
        readOnly={busy}
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="setting-actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Replace it for my other devices'}
        </button>
        <button type="button" disabled={busy} onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A key from another device, waiting until its passphrase or a passkey opens it here. */
function PendingKey({ hasKeyHere }: { hasKeyHere: boolean }) {
  const { pending, pendingHasPasskey } = useVault();
  const field = useRef<HTMLInputElement>(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void passkeySupported().then((ok) => live && setSupported(ok));
    return () => {
      live = false;
    };
  }, []);
  if (pending === 'none') return null;

  const attempt = async (method: Parameters<typeof adoptPendingKey>[0]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await adoptPendingKey(method);
    } catch (e) {
      const passkeyFailed = isUnusablePasskey(e) || e instanceof WrongPasskeyError;
      const expected = e instanceof WrongPassphraseError || e instanceof PasskeyCancelledError || passkeyFailed;
      if (!expected) console.error('Could not open the key from another device.', (e as Error)?.name);
      setError(
        e instanceof WrongPassphraseError
          ? WRONG_PASSPHRASE
          : e instanceof PasskeyCancelledError
            ? PASSKEY_CANCELLED
            : passkeyFailed
              ? PASSKEY_FAILED
              : (vaultMessage(e) ?? SAVE_FAILED),
      );
      field.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="setting pending-key" role="group" aria-labelledby="pending-key-text">
      <p id="pending-key-text">{PENDING_TEXT[pending]}</p>
      <form
        className="key-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const [passphrase] = takeSecrets(field);
          if (passphrase) void attempt({ passphrase });
          else field.current?.focus();
        }}
      >
        <SecretField
          id="pending-passphrase"
          label="Passphrase used on the other device"
          inputRef={field}
          autoComplete="current-password"
          readOnly={busy}
        />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="setting-actions">
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Opening…' : 'Use that key'}
          </button>
          {pendingHasPasskey && supported && (
            <button type="button" disabled={busy} onClick={() => void attempt({ passkey: true })}>
              Use a passkey
            </button>
          )}
        </div>
      </form>
      {hasKeyHere && <KeepThisDevicesKey />}
    </div>
  );
}

/** The key in storage cannot be used: this device keeps its own, unless the writer replaces it there. */
function DamagedRemote() {
  const damaged = useSettingsSync((s) => s.damaged && !s.newer);
  if (!damaged) return null;
  return (
    <div className="setting" role="group" aria-labelledby="damaged-key-text">
      <p id="damaged-key-text">{DAMAGED_TEXT}</p>
      <KeepThisDevicesKey />
    </div>
  );
}

/** The key in storage was saved by a newer version of the app: nothing here may overwrite it. */
function NewerRemote() {
  const newer = useSettingsSync((s) => s.newer);
  const { state } = useVault();
  return newer ? <p className="storage-note">{state === 'none' ? NEWER_TEXT.noKey : NEWER_TEXT.withKey}</p> : null;
}

/** What happened to the key on another device (settings sync), until dismissed. */
function KeySyncNotice() {
  const notice = useSettingsSync((s) => s.notice);
  if (!notice) return null;
  return (
    <div role="status" className="storage-note">
      <p>{notice}</p>
      <button type="button" onClick={dismissSettingsNotice}>
        Dismiss
      </button>
    </div>
  );
}

export default function ApiKeySection() {
  const { state, hasPasskey, pending } = useVault();
  const [replacing, setReplacing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [lastFour, setLastFour] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** After the unlock dialog closes on success its opener is gone, so focus goes to the status line. */
  const [focusStatus, setFocusStatus] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let live = true;
    void passkeySupported().then((ok) => live && setSupported(ok));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    setLastFour(null);
    if (state === 'unlocked') void getApiKey().then((k) => live && setLastFour(k ? k.slice(-4) : null));
    return () => {
      live = false;
    };
  }, [state, replacing]);
  useEffect(() => {
    if (focusStatus && state === 'unlocked') {
      status.current?.focus();
      setFocusStatus(false);
    }
  }, [focusStatus, state]);

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
      setError(null);
    } catch (e) {
      console.error('Could not change the saved API key.', (e as Error)?.name);
      setError(vaultMessage(e) ?? SAVE_FAILED);
    }
  };

  return (
    <section className="storage-card" aria-labelledby="key-title">
      <h2 id="key-title">Your Claude API key</h2>
      <KeySyncNotice />
      <PendingKey hasKeyHere={state !== 'none'} />
      {state !== 'none' && pending === 'none' && <DamagedRemote />}
      <NewerRemote />
      {state === 'none' || replacing ? (
        <KeyForm
          onSaved={() => {
            setError(null);
            setReplacing(false);
            setNotice(hasPasskey ? PASSKEYS_REMOVED : null);
          }}
          onCancel={replacing ? () => setReplacing(false) : undefined}
        />
      ) : (
        <>
          <p className="key-status" ref={status} tabIndex={-1}>
            {state === 'locked'
              ? 'Key saved · locked on this device'
              : lastFour
                ? `Key saved · ends in ••••${lastFour}`
                : 'Key saved'}
          </p>
          {state === 'unlocked' && (
            <ChangePassphrase
              onChanged={() => setNotice(hasPasskey ? PASSKEYS_REMOVED : PASSPHRASE_CHANGED)}
              onRefused={setError}
            />
          )}
          {notice && (
            <p role="status" className="storage-note">
              {notice}
            </p>
          )}
          {state === 'unlocked' && supported && <PasskeyOffer onRefused={setError} />}
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="setting-actions">
            {state === 'locked' && (
              <button type="button" className="btn-primary" onClick={() => setUnlocking(true)}>
                Unlock
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setNotice(null);
                setReplacing(true);
              }}
            >
              Replace key
            </button>
            {state === 'unlocked' && (
              <button type="button" onClick={() => void run(forgetOnThisDevice)}>
                Forget on this device
              </button>
            )}
            <button type="button" onClick={() => setRemoving(true)}>
              Remove key
            </button>
          </div>
          {state === 'unlocked' && (
            <p className="storage-note">
              Forget on this device locks your key here. Your passphrase or passkey unlocks it again.
            </p>
          )}
        </>
      )}
      {unlocking && <UnlockDialog onClose={() => setUnlocking(false)} onUnlocked={() => setFocusStatus(true)} />}
      {removing && (
        <ConfirmDialog
          title="Remove your API key?"
          text="The assistant stops until you add a key again."
          confirmLabel="Remove key"
          onConfirm={() => {
            setRemoving(false);
            setReplacing(false);
            void run(removeApiKey);
          }}
          onCancel={() => setRemoving(false)}
        />
      )}
    </section>
  );
}
