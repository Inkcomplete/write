// The assistant's tab in the inspector: why the assistant is idle, if it is, and the sections
// where fixes, notes and answers appear. AssistantGate (mounted once per open book, outside the
// inspector) keeps the shared status (src/assistant/status.ts) in step with this device and book,
// and announces changes to screen readers.
//
// Nothing here moves focus on its own: the writer may be typing. Focus moves only after the
// writer used a control in the panel (the unlock dialog).
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import UnlockDialog from './UnlockDialog';
import { settingsHref } from './router';
import {
  STATUS_TEXT,
  getAssistantStatus,
  setAssistantStatus,
  useAssistantStatus,
  type AssistantStatus,
} from '../assistant/status';
import { useSettings, useSettingsReady } from '../settings/settings';
import { PENDING_TEXT, getVault, subscribeVault, useVault } from '../vault/vault';
import { TIMINGS } from '../assistant/defaults';

/** Announced when the assistant can work again after being idle. */
const BACK_ON = 'The assistant is back on.';

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/**
 * The status this device and book decide without asking Claude, most important first; null when
 * nothing here stops the assistant (requests then report bad-key, rate-limit, overloaded or ok).
 */
function localStatus(off: boolean, vault: 'none' | 'locked' | 'unlocked', online: boolean): AssistantStatus | null {
  if (off) return 'off';
  if (vault === 'none') return 'no-key';
  if (vault === 'locked') return 'locked';
  if (!online) return 'offline';
  return null;
}

/** Request reports that stay true while a local state covers them, until the key changes or a request says otherwise. */
type Lasting = 'bad-key' | 'rate-limit';
const lasting = (s: AssistantStatus): s is Lasting => s === 'bad-key' || s === 'rate-limit';

/** Whether the saved key has been read (or could not be: then it counts as none). Reads again on every vault change. */
function useVaultRead(): boolean {
  const [read, setRead] = useState(false);
  useEffect(() => {
    let live = true;
    const done = () => live && setRead(true);
    const attempt = () => void getVault().then(done, done);
    attempt();
    const stop = subscribeVault(attempt);
    return () => {
      live = false;
      stop();
    };
  }, []);
  return read;
}

/**
 * Sets the shared status from the book's switch, the key and the connection. It clears only a
 * status it set itself, putting back a rejected key or a usage limit it had covered. A rejected
 * key clears when a different key is saved, adopted or removed. A connection failure reported
 * while the browser says it is online clears on the next `online` event or after
 * TIMINGS.offlineRetryMs, so the next request may try again. Returns false until settings and key
 * have been read.
 */
function useAssistantGate(projectId: string): boolean {
  const settings = useSettings();
  const settingsReady = useSettingsReady();
  const { state: vault, keyId } = useVault();
  const online = useOnline();
  const vaultRead = useVaultRead();
  const ready = settingsReady && vaultRead;
  const status = useAssistantStatus();
  const local = localStatus(settings.perBook[projectId]?.assistantOff === true, vault, online);

  const setByUs = useRef<AssistantStatus | null>(null);
  const beneath = useRef<Lasting | null>(null);
  const lastKey = useRef(keyId);

  // First: a different key makes a rejection by Claude moot.
  useEffect(() => {
    if (lastKey.current === keyId) return;
    lastKey.current = keyId;
    if (beneath.current === 'bad-key') beneath.current = null;
    if (getAssistantStatus() === 'bad-key') setAssistantStatus('ok');
  }, [keyId]);

  useEffect(() => {
    if (!ready) return;
    const before = setByUs.current;
    setByUs.current = local;
    const now = getAssistantStatus();
    if (local) {
      if (lasting(now)) beneath.current = now;
      setAssistantStatus(local);
    } else if (before && now === before) {
      setAssistantStatus(beneath.current ?? 'ok');
      beneath.current = null;
    }
  }, [ready, local]);

  // A connection failure the browser does not know about: try again later.
  useEffect(() => {
    if (status !== 'offline' || setByUs.current === 'offline') return;
    const retry = () => {
      if (getAssistantStatus() === 'offline' && setByUs.current !== 'offline') setAssistantStatus('ok');
    };
    const timer = setTimeout(retry, TIMINGS.offlineRetryMs);
    window.addEventListener('online', retry);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', retry);
    };
  }, [status]);

  useEffect(
    () => () => {
      // Leaving the book: what this book decided no longer holds.
      if (setByUs.current && getAssistantStatus() === setByUs.current) setAssistantStatus(beneath.current ?? 'ok');
    },
    [],
  );
  return ready;
}

/**
 * Mount once per open book, outside any column that folds away, so changes are spoken on every
 * screen size. Says nothing about the state the book opens in, only about changes after that.
 */
export function AssistantGate({ projectId }: { projectId: string }) {
  const ready = useAssistantGate(projectId);
  const status = useAssistantStatus();
  const [said, setSaid] = useState('');
  const last = useRef<AssistantStatus | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (last.current === null) {
      // The gate may have set the status in this same commit; read it, not this render's value.
      last.current = getAssistantStatus();
      return;
    }
    if (status === last.current) return;
    last.current = status;
    setSaid(status === 'ok' ? BACK_ON : STATUS_TEXT[status]);
  }, [ready, status]);
  return (
    <p className="sr-only" role="status" aria-live="polite" data-testid="assistant-live">
      {said}
    </p>
  );
}

function Section({ title, empty }: { title: string; empty: string }) {
  const id = useId();
  return (
    <section className="assistant-section" aria-labelledby={id}>
      <h2 id={id} className="lbl">
        {title}
      </h2>
      <p className="muted">{empty}</p>
    </section>
  );
}

/** Fixes made or suggested in the open scene (Task 8). */
export function FixesSection() {
  return <Section title="Fixes" empty="No fixes in this scene yet." />;
}

/** Claude's notes on the open scene (Task 10). */
export function NotesSection() {
  return <Section title="Notes" empty="No notes on this scene yet." />;
}

/** Questions about the open scene and their answers (Task 11). */
export function AskSection() {
  return <Section title="Ask Claude" empty="Questions about this scene will appear here." />;
}

const SETTINGS_FIXES: ReadonlySet<AssistantStatus> = new Set(['no-key', 'bad-key', 'off']);

/** The Assistant tab's content. */
export default function AssistantPanel({ projectId }: { projectId: string }) {
  const status = useAssistantStatus();
  const { pending } = useVault();
  const settingsLinkShown = status !== 'ok' && SETTINGS_FIXES.has(status);
  const [unlocking, setUnlocking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const unlockButton = useRef<HTMLButtonElement>(null);
  const unlocked = useRef(false);
  return (
    <div className="assistant" ref={root} tabIndex={-1}>
      {status !== 'ok' && (
        <div className="assistant-idle">
          <p>{STATUS_TEXT[status]}</p>
          {SETTINGS_FIXES.has(status) && (
            <a href={settingsHref(projectId)} className="button-link">
              Go to Settings
            </a>
          )}
          {status === 'locked' && (
            <button ref={unlockButton} type="button" className="btn-primary" onClick={() => setUnlocking(true)}>
              Unlock
            </button>
          )}
        </div>
      )}
      {pending !== 'none' && (
        // A notice beside the idle states, not one of them: this device's own key may still work.
        <div className="assistant-notice">
          <p>{PENDING_TEXT[pending]}</p>
          {!settingsLinkShown && (
            <a href={settingsHref(projectId)} className="button-link">
              Go to Settings
            </a>
          )}
        </div>
      )}
      <FixesSection />
      <NotesSection />
      <AskSection />
      {unlocking && (
        <UnlockDialog
          onUnlocked={() => {
            unlocked.current = true;
          }}
          onClose={() => {
            // The writer opened the dialog here, so focus comes back here: to Unlock if it is
            // still shown, otherwise to the panel.
            setUnlocking(false);
            const back = unlocked.current ? null : unlockButton.current;
            unlocked.current = false;
            (back ?? root.current)?.focus();
          }}
        />
      )}
    </div>
  );
}
