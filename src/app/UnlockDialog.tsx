// Unlocks the saved Claude API key with a passkey or the passphrase. Mounted by the settings
// screen and by the assistant panel.
import { useEffect, useId, useRef, useState } from 'react';
import { passkeySupported, unlock, useVault } from '../vault/vault';
import { VaultError, WrongPasskeyError, WrongPassphraseError } from '../vault/crypto';
import { PasskeyCancelledError } from '../vault/passkey';

export const WRONG_PASSPHRASE = 'That passphrase did not unlock your key.';
const PASSKEY_CANCELLED = 'The passkey was not used. You can unlock with your passphrase instead.';
const PASSKEY_WRONG = 'That passkey did not unlock your key. You can unlock with your passphrase instead.';
const PASSKEY_FAILED = 'That passkey could not be used. You can unlock with your passphrase instead.';
const FAILED = 'Your key could not be unlocked.';

function explain(e: unknown): string {
  if (e instanceof WrongPassphraseError) return WRONG_PASSPHRASE;
  if (e instanceof WrongPasskeyError) return PASSKEY_WRONG;
  if (e instanceof PasskeyCancelledError) return PASSKEY_CANCELLED;
  if (e instanceof Error && e.name.startsWith('Passkey')) return PASSKEY_FAILED;
  // Damaged or newer files: crypto.ts messages are plain and carry no secrets.
  if (e instanceof VaultError) return e.message;
  return FAILED;
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled)';

export default function UnlockDialog({ onClose, onUnlocked }: { onClose(): void; onUnlocked?(): void }) {
  const { hasPasskey } = useVault();
  const [supported, setSupported] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const fieldId = useId();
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

  const attempt = async (method: Parameters<typeof unlock>[0]) => {
    setBusy(true);
    setError(null);
    try {
      await unlock(method);
      onUnlocked?.();
      onClose();
    } catch (e) {
      setError(explain(e));
      setPassphrase('');
      setBusy(false);
      // After the re-render enables the field again.
      setTimeout(() => field.current?.focus());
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
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void attempt({ passkey: true })}>
              Use a passkey
            </button>
            <p className="dialog-or">or enter your passphrase</p>
          </>
        )}
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (passphrase) void attempt({ passphrase });
          }}
        >
          <div className="field">
            <label htmlFor={fieldId}>Passphrase</label>
            <input
              id={fieldId}
              ref={field}
              type="password"
              autoComplete="current-password"
              value={passphrase}
              disabled={busy}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <p>Forgotten your passphrase? You can enter your API key again in Settings.</p>
          <div className="dialog-actions">
            <button type="submit" className={showPasskey ? undefined : 'btn-primary'} disabled={busy || !passphrase}>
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
