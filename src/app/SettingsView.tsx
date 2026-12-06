// The writer's settings: how much the assistant does, which models it uses, and a switch per book.
import { useEffect, useRef, useState } from 'react';
import BrandMark from './BrandMark';
import { getStore } from './store';
import { bookHref } from './router';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { saveSettings, useSettings, type DeepPartial, type Settings } from '../settings/settings';
import ConfirmDialog from './ConfirmDialog';
import UnlockDialog, { WRONG_PASSPHRASE } from './UnlockDialog';
import {
  addPasskey,
  forgetOnThisDevice,
  getApiKey,
  passkeySupported,
  removeApiKey,
  setApiKey,
  unlock,
  useVault,
} from '../vault/vault';
import { MIN_PASSPHRASE_LENGTH, WrongPassphraseError } from '../vault/crypto';
import { PasskeyCancelledError } from '../vault/passkey';

const SAVE_FAILED = 'Could not save on this device.';

type Option = { value: string; label: string };
const ON_OFF: Option[] = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

function Switch({
  id,
  label,
  note,
  options,
  value,
  onChange,
}: {
  id: string;
  label: string;
  note: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="setting">
      <h3 id={`${id}-label`}>{label}</h3>
      <p className="storage-note">{note}</p>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="setting-options">
        {options.map((o) => (
          <label key={o.value} className="setting-option">
            <input type="radio" name={id} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}

function ModelField({
  id,
  label,
  value,
  fallback,
  onSave,
}: {
  id: string;
  label: string;
  value: string;
  fallback: string;
  onSave: (model: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next === '') setDraft(value);
    else if (next !== value) onSave(next);
  };
  return (
    <div className="setting">
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          value={draft}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      </div>
      <button type="button" disabled={value === fallback} onClick={() => onSave(fallback)}>
        Reset to default
      </button>
    </div>
  );
}

const PASSKEY_ADDED = 'Passkey added. It can unlock your key on this device.';
const PASSKEY_NOT_ADDED = 'The passkey was not added.';
const PASSKEY_UNUSABLE = 'That passkey cannot unlock your key. Your passphrase still works.';

/** Enter a key and the passphrase that encrypts it. Nothing typed here is kept after saving. */
function KeyForm({ onSaved, onCancel }: { onSaved(): void; onCancel?(): void }) {
  const [apiKey, setKey] = useState('');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = apiKey.trim();
    if (!key) return setError('Enter your Claude API key.');
    if (Array.from(first).length < MIN_PASSPHRASE_LENGTH) {
      return setError(`The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
    }
    if (first !== second) return setError('The two passphrases do not match.');
    setBusy(true);
    setError(null);
    try {
      await setApiKey(key, first);
      onSaved();
    } catch (err) {
      console.error('Could not save the API key.', (err as Error)?.name);
      setError(SAVE_FAILED);
      setBusy(false);
    }
  };

  return (
    <form className="setting key-form" onSubmit={(e) => void submit(e)}>
      <div className="field">
        <label htmlFor="set-api-key">Claude API key</label>
        <input
          id="set-api-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={apiKey}
          disabled={busy}
          onChange={(e) => setKey(e.target.value)}
        />
      </div>
      <p className="storage-note">Your key is encrypted on this device before it is stored, and is sent only to Anthropic.</p>
      <div className="field">
        <label htmlFor="set-passphrase">Passphrase</label>
        <input
          id="set-passphrase"
          type="password"
          autoComplete="new-password"
          value={first}
          disabled={busy}
          onChange={(e) => setFirst(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="set-passphrase-again">Repeat passphrase</label>
        <input
          id="set-passphrase-again"
          type="password"
          autoComplete="new-password"
          value={second}
          disabled={busy}
          onChange={(e) => setSecond(e.target.value)}
        />
      </div>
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

/** "Also use a passkey on this device"; asks for the passphrase first when the session key cannot be wrapped again. */
function PasskeyOffer() {
  const { rewrapNeedsPassphrase } = useVault();
  const [asking, setAsking] = useState(false);
  const [passphrase, setPassphrase] = useState('');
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
      const text =
        e instanceof WrongPassphraseError
          ? WRONG_PASSPHRASE
          : e instanceof PasskeyCancelledError
            ? PASSKEY_NOT_ADDED
            : e instanceof Error && e.name.startsWith('Passkey')
              ? PASSKEY_UNUSABLE
              : SAVE_FAILED;
      if (!(e instanceof Error && (e.name.startsWith('Passkey') || e instanceof WrongPassphraseError))) {
        console.error('Could not add the passkey.', (e as Error)?.name);
      }
      setMessage({ text, error: true });
    } finally {
      setPassphrase('');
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
            if (passphrase) void add(passphrase);
          }}
        >
          <div className="field">
            <label htmlFor="set-passkey-passphrase">Enter your passphrase to add a passkey</label>
            <input
              id="set-passkey-passphrase"
              type="password"
              autoComplete="current-password"
              value={passphrase}
              disabled={busy}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </div>
          <div className="setting-actions">
            <button type="submit" className="btn-primary" disabled={busy || !passphrase}>
              Add passkey
            </button>
            <button type="button" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => (rewrapNeedsPassphrase ? setAsking(true) : void add())}
        >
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

function ApiKeySection() {
  const { state } = useVault();
  const [replacing, setReplacing] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [lastFour, setLastFour] = useState<string | null>(null);
  const [supported, setSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
      setError(null);
    } catch (e) {
      console.error('Could not change the saved API key.', (e as Error)?.name);
      setError(SAVE_FAILED);
    }
  };

  return (
    <section className="storage-card" aria-labelledby="key-title">
      <h2 id="key-title">Your Claude API key</h2>
      {state === 'none' || replacing ? (
        <KeyForm onSaved={() => setReplacing(false)} onCancel={replacing ? () => setReplacing(false) : undefined} />
      ) : (
        <>
          <p className="key-status">
            {state === 'locked'
              ? 'Key saved · locked on this device'
              : lastFour
                ? `Key saved · ends in ••••${lastFour}`
                : 'Key saved'}
          </p>
          {state === 'unlocked' && supported && <PasskeyOffer />}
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
            <button type="button" onClick={() => setReplacing(true)}>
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
      {unlocking && <UnlockDialog onClose={() => setUnlocking(false)} />}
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

export default function SettingsView({ projectId }: { projectId: string | null }) {
  const settings = useSettings();
  const [error, setError] = useState<string | null>(null);
  const [bookTitle, setBookTitle] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    setBookTitle(null);
    if (!projectId) return;
    let live = true;
    getStore()
      .listProjects()
      .then((all) => live && setBookTitle(all.find((p) => p.id === projectId)?.title ?? null))
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId]);

  const save = async (patch: DeepPartial<Settings>) => {
    try {
      await saveSettings(patch);
      setError(null);
    } catch (e) {
      console.error(e);
      setError(SAVE_FAILED);
    }
  };
  const assistant = (patch: Partial<Settings['assistant']>) => void save({ assistant: patch });

  return (
    <main className="home storage-page settings-page" aria-labelledby="settings-title">
      <a href={projectId ? bookHref(projectId) : '#/'} className="topbar-home storage-back">
        <BrandMark />
        {projectId ? 'Back to the book' : 'All books'}
      </a>
      <h1 id="settings-title" ref={heading} tabIndex={-1}>
        Settings
      </h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <ApiKeySection />
      <section className="storage-card" aria-labelledby="assistant-title">
        <h2 id="assistant-title">Assistant</h2>
        <Switch
          id="set-fix"
          label="Fix spelling and typos"
          note="Corrects obvious slips in a paragraph once you pause. It never rewords."
          options={[
            { value: 'on', label: 'On' },
            { value: 'ask', label: 'Ask me first' },
            { value: 'off', label: 'Off' },
          ]}
          value={settings.assistant.fix}
          onChange={(v) => assistant({ fix: v as Settings['assistant']['fix'] })}
        />
        <Switch
          id="set-continue"
          label="Continue my sentence"
          note="Offers a few words to carry on from where you stopped."
          options={ON_OFF}
          value={settings.assistant.continue}
          onChange={(v) => assistant({ continue: v as 'on' | 'off' })}
        />
        <Switch
          id="set-notes"
          label="Notes on my scene"
          note="Leaves notes and questions about the scene once you pause."
          options={ON_OFF}
          value={settings.assistant.notes}
          onChange={(v) => assistant({ notes: v as 'on' | 'off' })}
        />
        {projectId && (
          <div className="setting">
            <label className="setting-option">
              <input
                type="checkbox"
                checked={settings.perBook[projectId]?.assistantOff === true}
                onChange={(e) => void save({ perBook: { [projectId]: { assistantOff: e.target.checked } } })}
              />
              Assistant off for this book
            </label>
            {bookTitle && <p className="storage-note">{bookTitle}</p>}
          </div>
        )}
      </section>
      <section className="storage-card" aria-labelledby="models-title">
        <h2 id="models-title">Models</h2>
        <ModelField
          id="set-model-fast"
          label="Model for fixes and continuations"
          value={settings.models.fast}
          fallback={DEFAULT_FAST_MODEL}
          onSave={(fast) => void save({ models: { fast } })}
        />
        <ModelField
          id="set-model-deep"
          label="Model for notes and questions"
          value={settings.models.deep}
          fallback={DEFAULT_DEEP_MODEL}
          onSave={(deep) => void save({ models: { deep } })}
        />
      </section>
    </main>
  );
}
