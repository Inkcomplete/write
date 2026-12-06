// Unlocks the saved Claude API key with a passkey or the passphrase. Mounted by the settings
// screen and by the assistant panel.
//
// Secret fields are uncontrolled: what is typed is read from the field on submit and the field is
// then cleared, so a key or passphrase never sits in React state or in the `value` attribute.
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { passkeySupported, unlock, useVault, VaultChangedError, NoVaultError } from '../vault/vault';
import { UnusablePasskeyError, VaultError, WrongPasskeyError, WrongPassphraseError } from '../vault/crypto';
import { PasskeyCancelledError, PasskeyFailedError, PasskeyUnsupportedError } from '../vault/passkey';

export const WRONG_PASSPHRASE = 'That passphrase did not unlock your key.';
const PASSKEY_CANCELLED = 'The passkey was not used. You can unlock with your passphrase instead.';
const PASSKEY_WRONG = 'That passkey did not unlock your key. You can unlock with your passphrase instead.';
const PASSKEY_FAILED = 'That passkey could not be used. You can unlock with your passphrase instead.';
const FAILED = 'Your key could not be unlocked.';

/** The passkey could not be used at all (as opposed to being cancelled or not opening the key). */
export const isUnusablePasskey = (e: unknown) =>
  e instanceof PasskeyUnsupportedError || e instanceof PasskeyFailedError || e instanceof UnusablePasskeyError;

/** A plain message the vault gave for itself, if it has one: these carry no secrets. */
export function vaultMessage(e: unknown): string | null {
  if (e instanceof VaultError || e instanceof VaultChangedError || e instanceof NoVaultError) return e.message;
  return null;
}

function explain(e: unknown): string {
  if (e instanceof WrongPassphraseError) return WRONG_PASSPHRASE;
  if (e instanceof WrongPasskeyError) return PASSKEY_WRONG;
  if (e instanceof PasskeyCancelledError) return PASSKEY_CANCELLED;
  if (isUnusablePasskey(e)) return PASSKEY_FAILED;
  return vaultMessage(e) ?? FAILED;
}

/** A password field that keeps nothing in React: read `inputRef.current.value`, then clear it. */
export function SecretField({
  id,
  label,
  inputRef,
  autoComplete,
  readOnly = false,
  onFilled,
  errorId,
}: {
  id: string;
  label: string;
  inputRef: RefObject<HTMLInputElement | null>;
  autoComplete: 'current-password' | 'new-password' | 'off';
  readOnly?: boolean;
  /** Told whether the field has anything in it (never what). */
  onFilled?(filled: boolean): void;
  /** The id of the error it caused, while shown. */
  errorId?: string | null;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type="password"
        autoComplete={autoComplete}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        readOnly={readOnly}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId ?? undefined}
        onInput={(e) => onFilled?.(e.currentTarget.value !== '')}
      />
    </div>
  );
}

/** Reads and empties secret fields. */
export function takeSecrets(...refs: RefObject<HTMLInputElement | null>[]): string[] {
  return refs.map((r) => {
    const value = r.current?.value ?? '';
    if (r.current) r.current.value = '';
    return value;
  });
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled)';

export default function UnlockDialog({ onClose, onUnlocked }: { onClose(): void; onUnlocked?(): void }) {
  const { hasPasskey } = useVault();
  const [supported, setSupported] = useState(false);
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const fieldId = useId();
  const errorId = useId();
  const showPasskey = hasPasskey && supported;

  useEffect(() => {
    let live = true;
    void passkeySupported().then((ok) => live && setSupported(ok));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, [showPasskey]);

  // While busy nothing is disabled (focus would fall out of the dialog); clicks are ignored instead.
  const attempt = async (method: Parameters<typeof unlock>[0]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await unlock(method);
      onUnlocked?.();
      onClose();
    } catch (e) {
      setError(explain(e));
      setBusy(false);
      field.current?.focus();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      const all = ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE);
      const first = all[0];
      const last = all[all.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div className="dialog-backdrop">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className="dialog" onKeyDown={onKeyDown}>
        <h2 id={titleId}>Unlock your Claude API key</h2>
        {showPasskey && (
          <>
            <button
              type="button"
              className="btn-primary"
              aria-disabled={busy || undefined}
              onClick={() => void attempt({ passkey: true })}
            >
              Use a passkey
            </button>
            <p className="dialog-or">or enter your passphrase</p>
          </>
        )}
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            const [passphrase] = takeSecrets(field);
            setFilled(false);
            if (passphrase) void attempt({ passphrase });
          }}
        >
          <SecretField
            id={fieldId}
            label="Passphrase"
            inputRef={field}
            autoComplete="current-password"
            readOnly={busy}
            onFilled={setFilled}
            errorId={error ? errorId : null}
          />
          {error && (
            <p id={errorId} role="alert" className="error">
              {error}
            </p>
          )}
          <p>Forgotten your passphrase? You can enter your API key again in Settings.</p>
          <div className="dialog-actions">
            <button
              type="submit"
              className={showPasskey ? undefined : 'btn-primary'}
              disabled={!busy && !filled}
              aria-disabled={busy || undefined}
            >
              {busy ? 'Unlocking…' : 'Unlock'}
            </button>
            <button type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
