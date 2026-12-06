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
import { PENDING_TEXT, getVault, useVault } from '../vault/vault';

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

/**
 * Sets the shared status from the book's switch, the key and the connection. It clears only a
 * status it set itself, so a request's report (for example a key Claude refused) stays until a
 * later request says otherwise. Returns false until settings and key have been read.
 */
function useAssistantGate(projectId: string): boolean {
  const settings = useSettings();
  const settingsReady = useSettingsReady();
  const { state: vault } = useVault();
  const online = useOnline();
  const [vaultReady, setVaultReady] = useState(false);
  useEffect(() => {
    let live = true;
    void getVault().then(() => live && setVaultReady(true));
    return () => {
      live = false;
    };
  }, []);
  const ready = settingsReady && vaultReady;
  const local = localStatus(settings.perBook[projectId]?.assistantOff === true, vault, online);

  const setByUs = useRef<AssistantStatus | null>(null);
  useEffect(() => {
    if (!ready) return;
    const before = setByUs.current;
    setByUs.current = local;
    if (local) setAssistantStatus(local);
    else if (before && getAssistantStatus() === before) setAssistantStatus('ok');
  }, [ready, local]);
  useEffect(
    () => () => {
      // Leaving the book: what this book decided no longer holds.
      if (setByUs.current && getAssistantStatus() === setByUs.current) setAssistantStatus('ok');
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
