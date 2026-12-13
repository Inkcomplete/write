// Check the selection (Rule the World), in the assistant panel under Claude's notes: the writer
// highlights text in the scene and asks whether it breaks a settled rule of their world.
//
// Only the highlighted text goes, with the world's rules (src/assistant/worldSelection.ts): never
// the rest of the scene, its title, the other scenes or the story bible. Offered only with a key
// saved, the book's assistant on and "Check against the world’s rules" on, and those are asked
// again, once the world is read, before anything is sent (loadSelectionCheck). The passage is read
// from the editor at the moment of pressing, so it is what is on screen, saved or not.
//
// One check at a time (marked before anything waits); Stop ends it; a new check replaces the last
// result. The result is shown here only: never stored, never a margin note, never a change to the
// scene. It goes when the scene changes or the panel closes (the component is keyed by the scene).
//
// Requests go only when the status allows, as the panel's other requests do: always when it is
// `ok`; while Claude is busy or at its limit, only once the scene's shared probe's wait has passed.
import { useEffect, useId, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { loadSelectionCheck, previewSelectionCheck, readBookWorld } from './bookContext';
import { RuleLine, useMayAsk } from './AskSection';
import { useWorld } from './useWorld';
import { getAssistant } from '../assistant/claudeProvider';
import { STATUS_TEXT, statusForReason } from '../assistant/status';
import { ASK_STOPPED_TEXT, askFailureText, pausedText } from '../assistant/ask';
import { NOTES_LIMITS, SELECTION_LIMITS } from '../assistant/defaults';
import { estimateTokens } from '../assistant/estimateTokens';
import { AssistantUnavailable, type UnavailableReason } from '../assistant/types';
import {
  passageWords,
  readSelectionFindings,
  selectionSentText,
  type SelectionCheck as Request,
  type SelectionFinding,
} from '../assistant/worldSelection';
import { selectedPassage } from '../editor/selectionText';
import { useSettings } from '../settings/settings';
import { useVault } from '../vault/vault';

export const SELECTION_HINT = 'Highlight some text in the scene first.';
export const SELECTION_SWITCH_OFF = 'To check highlighted text against your world, switch on “Check against the world’s rules” in Settings.';
export const SELECTION_NO_SETTLED = 'No card is marked Settled yet, so there is nothing to check against.';
export const SELECTION_TOO_MANY = 'That is a long passage. Highlight up to 3,000 words, or use Check this scene.';
export const SELECTION_NOTHING = 'Nothing in the highlighted text breaks a settled rule.';
export const SELECTION_EARLIER = 'This is for the text you highlighted earlier.';
export const SELECTION_NOT_VERBATIM = 'Claude’s quote is not word for word in your text.';
export const SELECTION_NOTHING_HIGHLIGHTED = 'Nothing is highlighted, so nothing would be sent.';
const UNREADABLE = 'Claude cannot read your boards just now.';
const TOO_LONG = 'This passage is too long for Claude to check.';
const REFUSED = 'Claude declined to check this passage.';

function failureText(reason: UnavailableReason): string {
  if (reason === 'too-long') return TOO_LONG;
  if (reason === 'refused') return REFUSED;
  return askFailureText(reason);
}

/**
 * Whether words are highlighted in the editor (a picture or spaces alone are not words), and, only
 * while `watch` is set, the highlighted passage itself. State changes only when one of them does,
 * so typing does not re-render the panel.
 */
function useSelection(editor: Editor | null, watch: boolean): { has: boolean; passage: string } {
  const [state, setState] = useState({ has: false, passage: '' });
  useEffect(() => {
    const read = () => {
      const passage = editor && !editor.isDestroyed ? selectedPassage(editor.state) : '';
      const has = passage !== '' && passageWords(passage) > 0;
      const next = { has, passage: watch ? passage : '' };
      setState((s) => (s.has === next.has && s.passage === next.passage ? s : next));
    };
    read();
    if (!editor || editor.isDestroyed) return;
    editor.on('transaction', read);
    return () => {
      editor.off('transaction', read);
    };
  }, [editor, watch]);
  return state;
}

interface Result {
  /** The request as it went: "What is sent" is read from it while it runs. */
  request: Request;
  /** The highlighted passage as read when pressed: a later selection that differs is said to be newer. */
  passage: string;
  /** Null while Claude is checking. */
  findings: SelectionFinding[] | null;
}

export default function SelectionCheck({ projectId, sceneId, editor }: { projectId: string; sceneId: string; editor: Editor | null }) {
  const ids = { hint: useId(), reason: useId() };
  const settings = useSettings();
  const { state: vault } = useVault();
  const { probe, mayAsk, status } = useMayAsk(projectId, sceneId);
  const [result, setResult] = useState<Result | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  // The passage is followed only while "What is sent" is open or a result is shown.
  const { has, passage: current } = useSelection(editor, open || result !== null);
  /** Requests aborted because a gate closed: they end without a word. */
  const gateClosed = useRef(new WeakSet<AbortController>());
  const button = useRef<HTMLButtonElement>(null);
  const checking = useRef(false);
  const live = useRef(true);
  const aborts = useRef(new Set<AbortController>());

  useEffect(() => {
    live.current = true;
    const all = aborts.current;
    return () => {
      // The scene changed or the panel closed: nothing goes on in the background.
      live.current = false;
      for (const a of all) a.abort();
    };
  }, []);

  const offered = vault !== 'none' && !settings.perBook[projectId]?.assistantOff;
  const switchedOn = offered && settings.assistant.worldRules === 'on';
  // "What is sent" is read from the world as read; the world is read here if its tab never was.
  useEffect(() => {
    if (switchedOn) readBookWorld(projectId);
  }, [switchedOn, projectId]);
  // A gate closed (the switch, the key or the book's assistant): what is out is stopped and its result goes.
  useEffect(() => {
    if (switchedOn) return;
    for (const a of aborts.current) {
      gateClosed.current.add(a);
      a.abort();
    }
    setResult(null);
    setNotice(null);
  }, [switchedOn]);
  // Re-renders when the world changes, for "What is sent".
  useWorld((s) => (s.projectId === projectId ? s.world : null));

  if (!offered) return null;
  if (!switchedOn) return <p className="muted selection-check-off">{SELECTION_SWITCH_OFF}</p>;

  const statusReason = mayAsk || status === 'ok' ? null : pausedText(STATUS_TEXT[status]);
  const canSend = has && mayAsk && running === null && editor !== null;
  // What is sent: what pressing now would send (the same builder, with the current selection),
  // built only while the disclosure is open; while a check runs, that request's.
  const sent = running ? (result?.request.sent ?? null) : open && has ? previewSelectionCheck(projectId, current) : null;
  // The result is for a passage that is no longer the one highlighted (moved, gone or edited).
  const earlier = result !== null && result.findings !== null && current !== result.passage;

  async function check(): Promise<void> {
    // One check at a time: marked before anything waits, so a second press sends nothing.
    if (!canSend || checking.current || !editor) return;
    checking.current = true;
    try {
      await checkNow(selectedPassage(editor.state));
    } finally {
      checking.current = false;
    }
  }

  async function checkNow(passage: string): Promise<void> {
    setNotice(null);
    setResult(null);
    if (passage === '') return setNotice(SELECTION_HINT);
    if (passageWords(passage) > SELECTION_LIMITS.maxWords) return setNotice(SELECTION_TOO_MANY);
    const abort = new AbortController();
    aborts.current.add(abort);
    setRunning(abort);
    let token: number | null = null;
    let started = false;
    try {
      const request = await loadSelectionCheck(projectId, passage);
      if (!live.current || gateClosed.current.has(abort)) return;
      if (abort.signal.aborted) return setNotice(ASK_STOPPED_TEXT);
      // A gate closed meanwhile: the panel already says why.
      if (request === 'blocked') return;
      if (request === 'unreadable') return setNotice(UNREADABLE);
      if (request === 'no-settled') return setNotice(SELECTION_NO_SETTLED);
      // Checked here, before anything is sent.
      if (estimateTokens([request.instructions, ...request.stable, request.volatile]) > NOTES_LIMITS.maxInputTokens) return setNotice(TOO_LONG);
      setResult({ request, passage, findings: null });
      token = probe.started();
      started = true;
      const answer = await getAssistant().complete<unknown>({
        model: 'deep',
        instructions: request.instructions,
        stable: request.stable,
        volatile: request.volatile,
        schema: request.schema,
        maxTokens: NOTES_LIMITS.maxTokens,
        // Asked again only by the writer, once the shared wait allows.
        maxRetries: 0,
        signal: abort.signal,
      });
      if (!live.current) return;
      probe.reset();
      const findings = readSelectionFindings(answer.value, request.rules, request.passage);
      if (!findings) {
        setResult(null);
        return setNotice(askFailureText('other'));
      }
      setResult({ request, passage, findings });
    } catch (e) {
      if (!live.current || gateClosed.current.has(abort)) return;
      setResult((r) => (r && r.findings === null ? null : r));
      if (abort.signal.aborted) {
        setNotice(ASK_STOPPED_TEXT);
      } else if (e instanceof AssistantUnavailable) {
        if (started && (e.reason === 'overloaded' || e.reason === 'rate-limit')) probe.busy(token, e.retryAfterMs);
        // The panel's status line already says what the status is.
        setNotice(statusForReason(e.reason) ? null : failureText(e.reason));
      } else {
        setNotice(askFailureText('other'));
      }
    } finally {
      if (started) probe.settled();
      aborts.current.delete(abort);
      if (live.current) setRunning((r) => (r === abort ? null : r));
    }
  }

  const reasons = [!has ? ids.hint : null, statusReason ? ids.reason : null].filter((x): x is string => x !== null);
  const findings = result?.findings ?? null;
  return (
    <section className="selection-check" aria-label="Selection check">
      <div className="ask-actions">
        <button
          ref={button}
          type="button"
          aria-disabled={!canSend || undefined}
          aria-describedby={reasons.join(' ') || undefined}
          onClick={() => void check()}
        >
          Check the selection
        </button>
        {running && (
          <button
            type="button"
            onClick={() => {
              button.current?.focus();
              running.abort();
            }}
          >
            Stop
          </button>
        )}
      </div>
      {!has && (
        <p id={ids.hint} className="ask-hint muted">
          {SELECTION_HINT}
        </p>
      )}
      {statusReason && (
        <p id={ids.reason} className="ask-reason">
          {statusReason}
        </p>
      )}
      <details className="selection-check-sent" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>What is sent</summary>
        {!running && !has ? (
          <p>{SELECTION_NOTHING_HIGHLIGHTED}</p>
        ) : sent === 'no-settled' ? (
          <p>{SELECTION_NO_SETTLED}</p>
        ) : (
          sent && <p>{selectionSentText(sent)}</p>
        )}
      </details>
      <div className="selection-check-result" aria-live="polite" aria-busy={running !== null || undefined}>
        {running && <p className="muted">Claude is thinking…</p>}
        {notice && <p className="ask-notice">{notice}</p>}
        {findings && earlier && <p className="muted">{SELECTION_EARLIER}</p>}
        {findings &&
          (findings.length === 0 ? (
            <p>{SELECTION_NOTHING}</p>
          ) : (
            <ul className="note-list">
              {findings.map((f, i) => (
                <li key={i} className="note-row">
                  <blockquote className="note-quote">“{f.quote}”</blockquote>
                  {!f.inPassage && <p className="muted">{SELECTION_NOT_VERBATIM}</p>}
                  <p className="note-text">{f.note}</p>
                  <p className="note-rule-row">
                    <RuleLine projectId={projectId} rule={f.rule} />
                  </p>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </section>
  );
}
