// The assistant's tab in the inspector: why the assistant is idle, if it is, and the sections
// where fixes, notes and answers appear. AssistantGate (mounted once per open book, outside the
// inspector) keeps the shared status (src/assistant/status.ts) in step with this device and book,
// and announces changes to screen readers.
//
// Nothing here moves focus on its own: the writer may be typing. Focus moves only after the
// writer used a control in the panel (the unlock dialog).
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import UnlockDialog from './UnlockDialog';
import type { Editor } from '@tiptap/core';
import AskSection, { RuleLine } from './AskSection';
import SelectionCheck from './SelectionCheck';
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
import { useHardwareKeyboard } from '../editor/keyboard';
import {
  CHANGED_TEXT,
  announce,
  getContinueActions,
  getFixActions,
  getNotesActions,
  useAnnouncement,
  useSceneAssist,
  useSceneNotes,
  useWorldNotice,
  type FixItem,
  type NoteItem,
} from '../assistant/assistantStore';
import { NOTE_CHANGED_TEXT, NOTE_KIND_LABEL } from '../assistant/notes';
import { useNotes } from '../notes/useNotes';
import { clipQuote, onText } from '../notes/place';
import type { NoteTarget } from '../notes/types';
import { bookShapeNow } from './bookShape';
import { announceNote, NOTE_SAVE_FAILED } from './NoteLive';

/** Said on one of Claude's notes once it is kept as one of the writer's notes (and announced). */
export const KEPT_TEXT = 'Kept as a note in Procrastinote.';

/** The text of the writer's note made from one of Claude's notes (plan D20). */
export function keptNoteText(n: Pick<NoteItem, 'note' | 'suggestion'>): string {
  return n.suggestion ? `${n.note}\nSuggested change: replace “${n.suggestion.find}” with “${n.suggestion.replace}”.` : n.note;
}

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
  // Each thing said is a new node, so a repeat of the same words is spoken again.
  const [said, setSaidNow] = useState<{ text: string; n: number }>({ text: '', n: 0 });
  const setSaid = (text: string) => setSaidNow((prev) => ({ text, n: prev.n + 1 }));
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
  // What the editor's assistant did (a fix made or suggested): said once, politely.
  const announcement = useAnnouncement();
  const lastSaid = useRef(announcement?.n ?? 0);
  useEffect(() => {
    if (!announcement || announcement.n === lastSaid.current) return;
    lastSaid.current = announcement.n;
    setSaid(announcement.text);
  }, [announcement]);
  return (
    <p className="sr-only" role="status" aria-live="polite" data-testid="assistant-live">
      {said.text && <span key={said.n}>{said.text}</span>}
    </p>
  );
}

function Section({ title, empty, children }: { title: string; empty: string; children?: ReactNode }) {
  const id = useId();
  return (
    <section className="assistant-section" aria-labelledby={id}>
      <h2 id={id} className="lbl">
        {title}
      </h2>
      {children ?? <p className="muted">{empty}</p>}
    </section>
  );
}

const fixLabel = (f: FixItem) => `“${f.before}” to “${f.after}”`;

/**
 * Fixes made or suggested in the open scene, newest first. Undo takes a fix out of the text (or
 * dismisses a suggestion); Accept puts a suggestion in. After a button, focus goes to the next
 * fix's first button, or to the list's heading when none is left: the writer acted here.
 */
export function FixesSection({
  fixes,
  notice = null,
  onUndo,
  onAccept,
}: {
  fixes: FixItem[];
  notice?: string | null;
  onUndo(id: string): void;
  onAccept(id: string): void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  const after = (index: number, act: () => void) => {
    act();
    // The list re-renders without the item (or with it applied); focus what is now in its place.
    setTimeout(() => {
      const rows = list.current?.querySelectorAll('li') ?? [];
      const row = rows[Math.min(index, rows.length - 1)];
      (row?.querySelector('button') ?? heading.current)?.focus();
    }, 0);
  };
  const shown = [...fixes].reverse();
  return (
    <Section title="Fixes" empty="No fixes in this scene yet.">
      {notice && <p className="muted">{notice}</p>}
      {shown.length === 0 ? (
        <p className="muted" ref={heading} tabIndex={-1}>
          No fixes in this scene yet.
        </p>
      ) : (
        <ul className="fix-list" ref={list}>
          {shown.map((f, i) => (
            <li key={f.id} className="fix-row">
              <span className="fix-change">
                <del>{f.before}</del>
                <span aria-hidden="true"> → </span>
                <span className="sr-only"> to </span>
                <ins>{f.after}</ins>
                {f.status === 'suggested' && <span className="muted"> (suggested)</span>}
              </span>
              {f.changed && <span className="fix-changed muted">{CHANGED_TEXT}</span>}
              <span className="fix-actions">
                {f.status === 'suggested' && !f.changed && (
                  <button type="button" aria-label={`Accept fix ${fixLabel(f)}`} onClick={() => after(i, () => onAccept(f.id))}>
                    Accept
                  </button>
                )}
                {(f.status === 'suggested' || !f.changed) && (
                  <button
                    type="button"
                    aria-label={`${f.status === 'suggested' ? 'Dismiss' : 'Undo'} fix ${fixLabel(f)}`}
                    onClick={() => after(i, () => onUndo(f.id))}
                  >
                    {f.status === 'suggested' ? 'Dismiss' : 'Undo'}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/**
 * Claude's notes on the open scene, in the order of their numbers in the margin. A note never
 * changes text by itself: "Apply" puts its suggestion in (only on the exact passage), "Show in
 * text" moves the caret to its passage, "Dismiss" takes it away. After Apply or Dismiss, focus goes
 * to the next note's first button, or to the empty text when none is left: the writer acted here.
 */
export function NotesSection({
  notes,
  notice = null,
  running = false,
  canCheck = false,
  onApply,
  onDismiss,
  onShow,
  onCheckNow,
  onKeep,
  keepFailed,
  projectId,
}: {
  /** The open book: a world note's Show the rule goes to its card there. */
  projectId?: string;
  notes: NoteItem[];
  notice?: string | null;
  running?: boolean;
  /** Whether "Check this scene" is offered (Notes on and the assistant able to ask). */
  canCheck?: boolean;
  onApply(id: string): void;
  onDismiss(id: string): void;
  onShow(id: string): void;
  onCheckNow(): void;
  /** "Keep as a note": makes the note one of the writer's own (post-its); absent = not offered. */
  onKeep?(id: string): void;
  /** The note whose keep failed, said beside it (final review I3). */
  keepFailed?: string | null;
}) {
  const list = useRef<HTMLUListElement>(null);
  const empty = useRef<HTMLParagraphElement>(null);
  /** The note whose Keep as a note was pressed here, so its kept line takes focus. */
  const keptFocus = useRef<string | null>(null);
  const after = (index: number, act: () => void) => {
    act();
    setTimeout(() => {
      const rows = list.current?.querySelectorAll('li') ?? [];
      const row = rows[Math.min(index, rows.length - 1)];
      (row?.querySelector('button') ?? empty.current)?.focus();
    }, 0);
  };
  return (
    <Section title="Claude’s notes" empty="No notes on this scene yet.">
      {canCheck && (
        <div className="notes-check">
          <button type="button" aria-disabled={running || undefined} onClick={() => !running && onCheckNow()}>
            Check this scene
          </button>
          {running && <span className="muted">Checking this scene…</span>}
        </div>
      )}
      {notice && <p className="muted">{notice}</p>}
      {notes.length === 0 ? (
        <p className="muted" ref={empty} tabIndex={-1}>
          No notes on this scene yet.
        </p>
      ) : (
        <ul className="note-list" ref={list}>
          {notes.map((n, i) => (
            <li key={n.id} className="note-row">
              <p className="note-head">
                <span className="note-number" aria-hidden="true">
                  {n.number}
                </span>
                <span className="sr-only">Note {n.number}: </span>
                <span className="note-kind">{NOTE_KIND_LABEL[n.kind]}</span>
              </p>
              <blockquote className="note-quote">“{n.quote}”</blockquote>
              <p className="note-text">{n.note}</p>
              {n.rule && projectId && (
                <p className="note-rule-row">
                  <RuleLine projectId={projectId} rule={n.rule} />
                </p>
              )}
              {n.suggestion && (
                <p className="note-suggestion fix-change">
                  <span className="muted">Suggestion: </span>
                  <del>{n.suggestion.find}</del>
                  <span aria-hidden="true"> → </span>
                  <span className="sr-only"> to </span>
                  <ins>{n.suggestion.replace || '(nothing)'}</ins>
                </p>
              )}
              {n.changed && <p className="note-changed muted">{NOTE_CHANGED_TEXT}</p>}
              <span className="fix-actions">
                {n.anchored && (
                  <button type="button" aria-label={`Show in text: note ${n.number}`} onClick={() => onShow(n.id)}>
                    Show in text
                  </button>
                )}
                {n.suggestion && n.anchored && !n.changed && (
                  <button
                    type="button"
                    aria-label={
                      n.suggestion.replace
                        ? `Apply note ${n.number}: “${n.suggestion.find}” to “${n.suggestion.replace}”`
                        : `Apply note ${n.number}: remove “${n.suggestion.find}”`
                    }
                    onClick={() => after(i, () => onApply(n.id))}
                  >
                    Apply
                  </button>
                )}
                <button type="button" aria-label={`Dismiss note ${n.number}`} onClick={() => after(i, () => onDismiss(n.id))}>
                  Dismiss
                </button>
                {onKeep && !n.kept && (
                  <button
                    type="button"
                    aria-label={`Keep as a note: ${clipQuote(n.note, 40)}`}
                    onClick={() => {
                      keptFocus.current = n.id;
                      onKeep(n.id);
                    }}
                  >
                    Keep as a note
                  </button>
                )}
              </span>
              {n.kept && (
                <p
                  className="note-kept muted"
                  tabIndex={-1}
                  ref={(el) => {
                    // The button is gone once kept: focus goes to the line that says so (Task 10 M3).
                    if (el && keptFocus.current === n.id) {
                      keptFocus.current = null;
                      el.focus();
                    }
                  }}
                >
                  {KEPT_TEXT}
                </p>
              )}
              {!n.kept && keepFailed === n.id && <p className="error">{NOTE_SAVE_FAILED}</p>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/**
 * "Keep as a note" (plan D20, F39): one new note event on the same words (the whole scene when
 * they are no longer marked in the text), from Claude, with author `Claude` whatever name the
 * writer gave their notes. Writes only under notes/.
 */
async function keepAsNote(projectId: string, sceneId: string, item: NoteItem | undefined): Promise<boolean | undefined> {
  const notes = useNotes.getState();
  if (!item || item.kept || keeping.has(item.id) || notes.projectId !== projectId) return undefined;
  // Taken before the write, so a second click while it is written keeps nothing more (Task 10 review I1).
  keeping.add(item.id);
  try {
    const actions = getNotesActions(sceneId);
    const anchor = actions?.anchorOf(item.id) ?? null;
    const target: NoteTarget = anchor ? { kind: 'scene', id: sceneId, anchor } : { kind: 'scene', id: sceneId };
    try {
      await notes.add({ target, on: onText(target, bookShapeNow()), text: keptNoteText(item), source: 'claude', author: 'Claude' });
    } catch (e) {
      // Nothing was written (the book closed, or storage failed): the button stays, to try again.
      console.error(e);
      announceNote(NOTE_SAVE_FAILED);
      return false;
    }
    actions?.markKept(item.id);
    announce(KEPT_TEXT);
    return true;
  } finally {
    keeping.delete(item.id);
  }
}

/** Claude's notes being kept right now. */
const keeping = new Set<string>();

const MAY_SUGGEST: ReadonlySet<AssistantStatus> = new Set(['ok', 'overloaded', 'rate-limit']);

const SETTINGS_FIXES: ReadonlySet<AssistantStatus> = new Set(['no-key', 'bad-key', 'off']);

/** The Assistant tab's content, for the scene open in the editor (if any). */
export default function AssistantPanel({
  projectId,
  sceneId,
  editor = null,
  onSuggest,
  onShowText,
}: {
  projectId: string;
  sceneId: string | null;
  /** The open scene's editor, whose highlighted text Check the selection reads. */
  editor?: Editor | null;
  /** After "Suggest the next sentence": show the text, where the suggestion appears. */
  onSuggest?: () => void;
  /** Before "Show in text": make the text visible (small screens), without moving focus. */
  onShowText?: () => void;
}) {
  const [keepFailed, setKeepFailed] = useState<string | null>(null);
  const status = useAssistantStatus();
  const settings = useSettings();
  const keyboard = useHardwareKeyboard();
  // Without a hardware keyboard Continue does not ask by itself (and Ctrl/Cmd+Enter is not there).
  const offerSuggest =
    sceneId !== null &&
    !keyboard &&
    settings.assistant.continue === 'on' &&
    !settings.perBook[projectId]?.assistantOff &&
    MAY_SUGGEST.has(status);
  const { fixes, notice, continueNotice } = useSceneAssist(sceneId);
  const notes = useSceneNotes(sceneId);
  const worldNotice = useWorldNotice(projectId);
  const canCheck =
    sceneId !== null && settings.assistant.notes === 'on' && !settings.perBook[projectId]?.assistantOff && MAY_SUGGEST.has(status);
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
      {offerSuggest && (
        <div className="assistant-continue">
          <button
            type="button"
            onClick={() => {
              getContinueActions(sceneId)?.suggest();
              onSuggest?.();
            }}
          >
            Suggest the next sentence
          </button>
        </div>
      )}
      {continueNotice && <p className="muted">{continueNotice}</p>}
      {worldNotice && <p className="muted assistant-world-notice">{worldNotice}</p>}
      <FixesSection
        fixes={fixes}
        notice={notice}
        onUndo={(id) => sceneId && getFixActions(sceneId)?.undo(id)}
        onAccept={(id) => sceneId && getFixActions(sceneId)?.accept(id)}
      />
      <NotesSection
        projectId={projectId}
        notes={notes.notes}
        notice={notes.notice}
        running={notes.running}
        canCheck={canCheck}
        onApply={(id) => sceneId && getNotesActions(sceneId)?.apply(id)}
        onDismiss={(id) => sceneId && getNotesActions(sceneId)?.dismiss(id)}
        onShow={(id) => {
          if (!sceneId) return;
          onShowText?.();
          // Once the text is shown again (small screens), so it can take the caret.
          setTimeout(() => getNotesActions(sceneId)?.show(id), 0);
        }}
        onCheckNow={() => sceneId && getNotesActions(sceneId)?.checkNow()}
        onKeep={(id) => {
          if (!sceneId) return;
          void keepAsNote(projectId, sceneId, notes.notes.find((n) => n.id === id)).then((ok) => {
            if (ok !== undefined) setKeepFailed(ok ? null : id);
          });
        }}
        keepFailed={keepFailed}
      />
      {/* Its result belongs to the scene: a different scene starts afresh. */}
      {sceneId !== null && <SelectionCheck key={sceneId} projectId={projectId} sceneId={sceneId} editor={editor} />}
      {/* One conversation per book: a different book starts afresh. */}
      <AskSection key={projectId} projectId={projectId} sceneId={sceneId} />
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
