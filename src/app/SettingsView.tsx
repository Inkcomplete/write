// The writer's settings: how much the assistant does, which models it uses, and a switch per book.
import { useEffect, useRef, useState } from 'react';
import BrandMark from './BrandMark';
import { getStore } from './store';
import { bookHref, storageHref } from './router';
import { DEFAULT_DEEP_MODEL, DEFAULT_FAST_MODEL } from '../assistant/defaults';
import { useUsage, useUsageCost } from '../assistant/usage';
import { saveSettings, useSettings, type DeepPartial, type Settings } from '../settings/settings';
import ApiKeySection from './ApiKeySection';
import StorageKeysSection from './StorageKeysSection';
import WordictSettings from './WordictSettings';
import LookSettings from './LookSettings';
import HistorySettings from './HistorySettings';
import {
  FOLDER_SETTINGS_TEXT,
  REFUSED_TEXT,
  SETTINGS_SYNC_TEXT,
  followSettingsHere,
  useSettingsSync,
} from '../settings/settingsSync';
import { getProvider, isKnownProvider } from '../storage/providers';
import { requestSync } from '../sync/syncScheduler';
import type { ProviderId } from '../store/projectStore';
import { authorOf } from '../project/manifest';
import { getNoteName, setNoteName } from '../notes/noteName';
import { APP_VERSION } from './appVersion';
import { checkForNewVersion, type CheckResult } from './appUpdate';
import { formatDay } from './format';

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
  // Text the writer has typed and not yet committed. The saved model can arrive (or change from
  // another tab) while they type; it must not replace what they are typing.
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setDraft(value);
  }, [value]);
  const commit = () => {
    typing.current = false;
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
          onChange={(e) => {
            typing.current = true;
            setDraft(e.target.value);
          }}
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

/**
 * Where the open book's storage keeps settings: that they follow the writer (Google Drive,
 * OneDrive or S3), or why they stay on this device; nothing without a book or for a book on this device.
 */
function SettingsSyncNote({ projectId }: { projectId: string | null }) {
  const refused = useSettingsSync((s) => s.refused);
  const [provider, setProvider] = useState<ProviderId | null>(null);
  useEffect(() => {
    setProvider(null);
    if (!projectId) return;
    let live = true;
    getStore()
      .getBinding(projectId)
      .then((b) => live && setProvider(b?.provider ?? null))
      .catch((e: unknown) => console.error(e));
    return () => {
      live = false;
    };
  }, [projectId]);
  const text =
    provider === 'local'
      ? FOLDER_SETTINGS_TEXT
      : provider && provider === refused
        ? REFUSED_TEXT[provider]
        : provider && isKnownProvider(provider) && getProvider(provider).appData
          ? SETTINGS_SYNC_TEXT
          : null;
  return text ? <p className="storage-note">{text}</p> : null;
}

/**
 * While the screen is open, settings and the encrypted key sync with the Google Drive, OneDrive or
 * S3 storage the book is kept in (from the home screen: those the writer's books are kept in), so a key saved
 * or removed here reaches storage without going back to a book.
 */
function useSettingsFollow(projectId: string | null): void {
  useEffect(() => {
    let live = true;
    const stops: Array<() => void> = [];
    void (async () => {
      const store = getStore();
      const ids = projectId ? [projectId] : (await store.listProjects()).map((p) => p.id);
      const clouds = new Set<ProviderId>();
      for (const id of ids) {
        const provider = (await store.getBinding(id))?.provider;
        // Storage with app files (Google Drive, OneDrive, S3); a folder has none.
        if (provider && provider !== 'local' && isKnownProvider(provider) && getProvider(provider).appData) clouds.add(provider);
      }
      if (!live) return;
      for (const cloud of clouds) stops.push(followSettingsHere(getProvider(cloud)));
    })().catch((e: unknown) => console.error(e));
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [projectId]);
}

/**
 * A screenplay's author, printed on the title page of the PDF. Saved into the book when the field is
 * left, and also when the screen goes away or the page is hidden without that (Alt+Left, closing
 * the tab: no blur comes then; Task 6 review M5).
 */
function AuthorField({ projectId, onError }: { projectId: string; onError: (message: string) => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** What is typed and what the book holds, for the save when the screen goes away. */
  const latest = useRef<{ draft: string; saved: string | null }>({ draft: '', saved: null });
  latest.current = { draft, saved };
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  useEffect(() => {
    setSaved(null);
    let live = true;
    getStore()
      .loadManifest(projectId)
      .then((m) => {
        if (!live || m.kind !== 'screenplay') return;
        setSaved(authorOf(m) ?? '');
        setDraft(authorOf(m) ?? '');
      })
      .catch((e: unknown) => console.error(e));
    /** Saves what is typed if it differs from what the book holds (the screen may be gone by then). */
    const flush = () => {
      const { draft: typed, saved: held } = latest.current;
      const next = typed.trim();
      if (held === null || next === held) return;
      latest.current = { draft: next, saved: next };
      getStore()
        .setAuthor(projectId, next)
        .then(() => requestSync('edit'))
        .catch((e: unknown) => {
          console.error(e);
          if (live) onErrorRef.current(SAVE_FAILED);
        });
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      live = false;
    };
  }, [projectId]);
  if (saved === null) return null;
  const commit = () => {
    const next = draft.trim();
    setDraft(next);
    if (next === saved) return;
    latest.current = { draft: next, saved: next };
    getStore()
      .setAuthor(projectId, next)
      .then(() => {
        setSaved(next);
        requestSync('edit');
      })
      .catch((e: unknown) => {
        console.error(e);
        onError(SAVE_FAILED);
      });
  };
  return (
    <section className="storage-card" aria-labelledby="author-title">
      <h2 id="author-title">This screenplay</h2>
      <div className="setting">
        <div className="field">
          <label htmlFor="set-author">Author</label>
          <input
            id="set-author"
            value={draft}
            autoComplete="name"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
        </div>
        <p className="storage-note">Printed under “Written by” on the title page of the PDF.</p>
      </div>
    </section>
  );
}

/**
 * The name shown on the notes written on this device (D19). Kept only on this device, as it is
 * typed (trimmed), never in the settings database or a zip; empty shows no name.
 */
function NoteNameSection() {
  const [draft, setDraft] = useState(getNoteName);
  return (
    <section className="storage-card" aria-labelledby="note-name-title">
      <h2 id="note-name-title">Your notes</h2>
      <div className="setting">
        <div className="field">
          <label htmlFor="set-note-name">Your name on notes</label>
          <input
            id="set-note-name"
            value={draft}
            autoComplete="name"
            aria-describedby="set-note-name-help"
            onChange={(e) => {
              setDraft(e.target.value);
              setNoteName(e.target.value);
            }}
            onBlur={() => setDraft(getNoteName())}
          />
        </div>
        <p id="set-note-name-help" className="storage-note">
          Shown on the notes you write on this device. Leave it empty to show no name.
        </p>
      </div>
    </section>
  );
}

const tokens = (n: number): string => `${n.toLocaleString('en-GB')} tokens`;

/** This session's tokens, as the API reported them, and what they cost at list prices. Memory only. */
function UsageSection() {
  const usage = useUsage();
  const { dollars, unpriced } = useUsageCost();
  const cost = dollars > 0 && dollars < 0.01 ? 'Less than $0.01' : `About $${dollars.toFixed(2)}`;
  return (
    <section className="storage-card" aria-labelledby="usage-title">
      <h2 id="usage-title">Usage this session</h2>
      <dl className="usage-list">
        <dt>Sent</dt>
        <dd>{tokens(usage.input)}</dd>
        <dt>Read from cache</dt>
        <dd>{tokens(usage.cachedRead)}</dd>
        <dt>Written to cache</dt>
        <dd>{tokens(usage.cacheWrite)}</dd>
        <dt>Received</dt>
        <dd>{tokens(usage.output)}</dd>
      </dl>
      <p>{cost}</p>
      <p className="storage-note">Estimate only.</p>
      {unpriced && <p className="storage-note">Requests to models without a price here are not included.</p>}
    </section>
  );
}

const CHECK_TEXT: Record<CheckResult, string> = {
  newest: 'This is the newest version.',
  // The plugin (registerType 'autoUpdate') installs it and reloads the page.
  newer: 'A newer version is ready. The page reloads in a moment.',
  failed: 'Could not check right now. Reload the page to get the newest version.',
};

/** The foot of Settings: which copy of the app is running, and a check for a newer one. */
function AppVersionLine() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const check = async () => {
    setChecking(true);
    setResult(null);
    setResult(await checkForNewVersion());
    setChecking(false);
  };
  return (
    <div className="settings-version">
      <p className="storage-note">
        Inkcomplete, version of {formatDay(APP_VERSION.day) || APP_VERSION.day} ({APP_VERSION.commit})
      </p>
      <button type="button" disabled={checking} onClick={() => void check()}>
        Check for a newer version
      </button>
      <p role="status" className="storage-note">
        {result && CHECK_TEXT[result]}
      </p>
    </div>
  );
}

export default function SettingsView({ projectId }: { projectId: string | null }) {
  const settings = useSettings();
  const [error, setError] = useState<string | null>(null);
  const [bookTitle, setBookTitle] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useSettingsFollow(projectId);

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
      <SettingsSyncNote projectId={projectId} />
      {projectId && <AuthorField projectId={projectId} onError={setError} />}
      {projectId && (
        <section className="storage-card" aria-labelledby="book-storage-title">
          <h2 id="book-storage-title">Storage</h2>
          <p className="storage-note">Choose whether this book is saved only on this device or synced to your own storage.</p>
          <a href={storageHref(projectId)} className="button-link">
            Where this book is kept
          </a>
        </section>
      )}
      <HistorySettings projectId={projectId} />
      <ApiKeySection />
      <StorageKeysSection />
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
        <Switch
          id="set-world-rules"
          label="Check against the world’s rules"
          note="Sends your Settled cards from Rule the World with notes on a scene, questions about a scene, Continue from here, the whole-book check and Check the selection. Ideas and open questions are not sent. A card a Settled card has a line to is named by its title and state, never its text. Never with typo fixes."
          options={ON_OFF}
          value={settings.assistant.worldRules}
          onChange={(v) => assistant({ worldRules: v as 'on' | 'off' })}
        />
        <Switch
          id="set-world-ask"
          label="Questions about your world"
          note="Lets you ask Claude about a card. The card, the cards one line away and your Settled cards are sent when you ask."
          options={ON_OFF}
          value={settings.assistant.worldAsk}
          onChange={(v) => assistant({ worldAsk: v as 'on' | 'off' })}
        />
        {/* Both world switches fail safe: an older device's sync keeps off (src/settings/settings.ts, OFF_WINS). */}
        <p className="storage-note">If another of your devices still runs an older version of Inkcomplete, it may switch this back off until it updates.</p>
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
      <WordictSettings />
      <LookSettings />
      <NoteNameSection />
      <UsageSection />
      <AppVersionLine />
    </main>
  );
}
