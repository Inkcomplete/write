// "Ask Claude" in the assistant panel: questions about the open scene, and "Check the whole book".
//
// Answers are text in the panel only: nothing here can change the manuscript. The conversation is
// kept in this component for the open book and this session only: never saved, never synced, and
// gone when the book is closed. Earlier finished turns are sent with each follow-up, after the
// cache breakpoint and labelled with the scene they were asked in, so the stable context stays the
// same bytes from one question to the next.
//
// Nothing of the book leaves the device before the writer presses "Send the whole book": the cost
// shown first is estimated here. Then Claude counts it exactly; if that is well above what the
// writer agreed to, they are asked again.
//
// The writer's notes (post-its) on the scene go with a question only while "Include the notes on
// this scene" is ticked (step 5b Task 10, constraint 5): remembered for the book on this device only
// (F2), disabled when the scene has no open notes, and never in history, fixes, continue, Claude's
// notes or the whole-book check. With it off the request is the same bytes as without notes.
//
// Requests go only when the status allows: always when it is `ok`; while Claude is busy or at its
// limit, only once the shared probe's wait has passed and nothing else of the scene is out (the
// question is then the probe). Typing in the manuscript cancels nothing here (these requests never
// change text); Stop does. Focus moves only after the writer used a control here.
import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { askContext, loadWorldRules, wholeBookInput } from './bookContext';
import { bookHref, worldHref } from './router';
import { useWorld } from './useWorld';
import { isLive } from '../world/model';
import type { ContextInput, WorldSent } from '../assistant/context';
import { getAssistant } from '../assistant/claudeProvider';
import { STATUS_TEXT, statusForReason, useAssistantStatus, type AssistantStatus } from '../assistant/status';
import { Probe, holdProbe } from '../assistant/probe';
import { announce } from '../assistant/assistantStore';
import { countWordsSent, estimateWholeBook, sceneNumbers } from '../assistant/context';
import { ASK_LIMITS, WHOLE_BOOK_LIMITS } from '../assistant/defaults';
import { instructionsFor } from '../assistant/prompts';
import { useProject } from './useProject';
import { AssistantUnavailable } from '../assistant/types';
import { estimateTokens } from '../assistant/estimateTokens';
import { pricesFor } from '../assistant/usage';
import { useSettings } from '../settings/settings';
import { useNotes } from '../notes/useNotes';
import { askNotesFor, askNotesOn, sceneNotesToSend, setAskNotesOn } from '../notes/askNotes';
import {
  ASK_ANSWERED_TEXT,
  ASK_BUSY_TEXT,
  ASK_EMPTY_TEXT,
  ASK_NO_SCENE_TEXT,
  ASK_STOPPED_TEXT,
  BOOK_CHECKING_TEXT,
  BOOK_EMPTY_TEXT,
  BOOK_STOPPED_TEXT,
  askFailureText,
  askParts,
  bookConfirmText,
  bookFailureText,
  bookFoundText,
  bookRecountText,
  bookTooLargeText,
  groupFindings,
  notesFittedText,
  pausedText,
  wholeBookSchema,
  wordsSentText,
  type FindingGroup,
  type Turn,
} from '../assistant/ask';

const DEGRADED: ReadonlySet<AssistantStatus> = new Set(['overloaded', 'rate-limit']);

/** The open book's kind, read when a request is made: a screenplay's instructions say so (F30). */
const bookKind = (): 'novel' | 'screenplay' => (useProject.getState().manifest?.kind === 'screenplay' ? 'screenplay' : 'novel');

const ASK_NOTES_LABEL = 'Include the notes on this scene';
const ASK_NOTES_HELP = 'Sends the open notes on this scene, with their replies, along with your question. Remembered for this book on this device.';
const ASK_NOTES_NONE = 'This scene has no open notes.';

/** The probe of the whole book when no scene is open. */
const BOOK_PROBE = '\u0000book';
const UNHELD = new Probe();

/**
 * The shared probe of the scene (or the book, or `sceneId` any other key that cannot be a scene's
 * id), and whether a request may go now; re-renders as that changes.
 */
export function useMayAsk(projectId: string, sceneId: string | null): { probe: Probe; mayAsk: boolean; status: AssistantStatus } {
  const status = useAssistantStatus();
  const key = sceneId ?? BOOK_PROBE;
  const [held, setHeld] = useState<Probe | null>(null);
  const [ticks, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const h = holdProbe(projectId, key);
    setHeld(h.probe);
    const stop = h.probe.subscribe(tick);
    return () => {
      stop();
      h.release();
    };
  }, [projectId, key]);
  // Before the effect has run nothing can be sent anyway.
  const probe = held ?? UNHELD;
  useEffect(() => {
    if (status === 'ok') probe.reset();
  }, [status, probe]);
  useEffect(() => {
    if (!DEGRADED.has(status)) return;
    const wait = probe.probeAt - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(tick, wait + 10);
    return () => clearTimeout(timer);
  }, [status, probe, ticks]);
  const mayAsk = status === 'ok' || (DEGRADED.has(status) && probe.out === 0 && Date.now() >= probe.probeAt);
  return { probe, mayAsk, status };
}

interface Confirm {
  step: 'confirm';
  text: string;
  payload: { stable: string[]; volatile: string };
  /** The world's rules sent with the book, when they go. */
  world?: WorldSent;
  /** The book as gathered, without the world's rules: those are read again when it is sent. */
  input: ContextInput;
  numbers: { position: number; id: string; title: string }[];
  /** The size the writer is agreeing to. */
  tokens: number;
  /** Counted by Claude (asked again after the count): not counted a second time. */
  exact: boolean;
}

type Book =
  | { step: 'idle' }
  | { step: 'gathering' }
  | Confirm
  | { step: 'notice'; text: string }
  | { step: 'running'; abort: AbortController }
  | { step: 'done'; groups: FindingGroup[] };

let nextTurn = 1;

export default function AskSection({ projectId, sceneId }: { projectId: string; sceneId: string | null }) {
  const ids = {
    title: useId(),
    field: useId(),
    hint: useId(),
    reason: useId(),
    scene: useId(),
    busy: useId(),
    confirm: useId(),
    book: useId(),
    notes: useId(),
    notesHelp: useId(),
  };
  const settings = useSettings();
  const { probe, mayAsk, status } = useMayAsk(projectId, sceneId);
  const [turns, setTurnsNow] = useState<Turn[]>([]);
  const turnsRef = useRef(turns);
  const setTurns = (change: (prev: Turn[]) => Turn[]) => {
    turnsRef.current = change(turnsRef.current);
    setTurnsNow(turnsRef.current);
  };
  const [draft, setDraftNow] = useState('');
  const draftRef = useRef(draft);
  const setDraft = (text: string) => {
    draftRef.current = text;
    setDraftNow(text);
  };
  // The component is keyed by the book, so this is read once per book.
  const [includeNotes, setIncludeNotesNow] = useState(() => askNotesOn(projectId));
  const includeNotesRef = useRef(includeNotes);
  const setIncludeNotes = (on: boolean) => {
    includeNotesRef.current = on;
    setAskNotesOn(projectId, on);
    setIncludeNotesNow(on);
  };
  const openNotes = useNotes((s) => (sceneId && s.projectId === projectId ? sceneNotesToSend(s.notes, sceneId).length : 0));
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState<AbortController | null>(null);
  const [book, setBook] = useState<Book>({ step: 'idle' });
  const field = useRef<HTMLTextAreaElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const bookArea = useRef<HTMLDivElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const stopBookButton = useRef<HTMLButtonElement>(null);
  const confirmGroup = useRef<HTMLDivElement>(null);
  /** Where focus goes once the next whole-book state is on screen (the writer acted here). */
  const focusNext = useRef<'confirm' | 'check' | null>(null);
  const live = useRef(true);
  const aborts = useRef(new Set<AbortController>());

  useEffect(() => {
    live.current = true;
    const all = aborts.current;
    return () => {
      // Closing the book: nothing goes on in the background.
      live.current = false;
      for (const a of all) a.abort();
    };
  }, []);

  useEffect(() => {
    const target = focusNext.current;
    if (target === 'confirm' && book.step === 'confirm') confirmGroup.current?.focus();
    else if (target === 'check' && book.step !== 'confirm') (checkButton.current?.disabled ? bookArea.current : checkButton.current)?.focus();
    else return;
    focusNext.current = null;
  }, [book]);

  const statusReason = mayAsk || status === 'ok' ? null : pausedText(STATUS_TEXT[status]);
  const sceneReason = sceneId ? null : ASK_NO_SCENE_TEXT;
  const canSend = mayAsk && sceneId !== null && running === null;
  const bookBusy = book.step === 'gathering' || book.step === 'running';

  const updateTurn = (id: number, change: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...(typeof change === 'function' ? change(t) : change) } : t)));

  async function send(): Promise<void> {
    const question = draftRef.current.trim();
    if (!question || !canSend || !sceneId) return;
    const abort = new AbortController();
    aborts.current.add(abort);
    const id = nextTurn++;
    const earlier = turnsRef.current;
    const conversation = earlier.some((t) => t.state === 'done');
    setDraft('');
    setNotice(null);
    setTurns((prev) => [...prev, { id, question, answer: '', state: 'streaming', words: 0, sceneTitle: '' }]);
    setRunning(abort);
    const token = probe.started();
    const failed = (text: string | null) => {
      const turn = turnsRef.current.find((t) => t.id === id);
      if (!turn || turn.answer === '') {
        setTurns((prev) => prev.filter((t) => t.id !== id));
        setNotice(text);
      } else {
        updateTurn(id, { state: 'failed', notice: text ?? undefined });
      }
      // The question is not lost: back in the box, unless the writer has started another.
      if (draftRef.current.trim() === '') setDraft(question);
    };
    try {
      const context = await askContext(projectId, sceneId);
      // The notes as they are now, placed in the scene text as sent (F18); only while the box is ticked.
      const notesNow = useNotes.getState();
      const notes =
        includeNotesRef.current && notesNow.projectId === projectId ? askNotesFor(notesNow.notes, sceneId, context.body, bookKind()) : null;
      const sendsNotes = notes !== null && notes.total > 0;
      const parts = askParts(context, earlier, question, sendsNotes && notes.text ? notes.text : undefined);
      updateTurn(id, { words: parts.words, sceneTitle: context.title, ...(sendsNotes ? { notes: { sent: notes.sent, total: notes.total } } : {}) });
      const instructions = instructionsFor(bookKind(), 'ask', { world: context.world !== undefined });
      const texts = [instructions, ...context.stable, ...(parts.history ?? []).map((h) => h.text), parts.volatile];
      if (estimateTokens(texts) > ASK_LIMITS.maxInputTokens) throw new AssistantUnavailable('too-long');
      const result = await getAssistant().stream(
        {
          model: 'deep',
          instructions,
          stable: context.stable,
          history: parts.history,
          volatile: parts.volatile,
          maxTokens: ASK_LIMITS.maxTokens,
          // Asked again only by the writer, once the shared wait allows.
          maxRetries: 0,
          signal: abort.signal,
        },
        (delta) => live.current && updateTurn(id, (t) => ({ answer: t.answer + delta })),
        // A fallback model starts the answer again.
        () => live.current && updateTurn(id, { answer: '' }),
      );
      if (!live.current) return;
      probe.reset();
      updateTurn(id, { answer: result.value, state: 'done' });
      // Said once; the answer itself is read in the list, not spoken in full.
      announce(ASK_ANSWERED_TEXT);
    } catch (e) {
      if (!live.current) return;
      if (abort.signal.aborted) {
        updateTurn(id, { state: 'stopped', notice: ASK_STOPPED_TEXT });
      } else if (e instanceof AssistantUnavailable) {
        if (e.reason === 'overloaded' || e.reason === 'rate-limit') probe.busy(token, e.retryAfterMs);
        // The reason line already says what the status is.
        failed(statusForReason(e.reason) ? null : askFailureText(e.reason, conversation));
      } else {
        failed(askFailureText('other'));
      }
    } finally {
      probe.settled();
      aborts.current.delete(abort);
      if (live.current) {
        // Stop is about to go: if the writer was on it, focus goes back to the field.
        const onStop = document.activeElement === stopButton.current;
        setRunning((r) => (r === abort ? null : r));
        if (onStop) field.current?.focus();
      }
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  };

  /** What `tokens` of input costs, and with a full answer; null if the model has no price. */
  function costOf(tokens: number): { send: number; withAnswer: number } | null {
    const p = pricesFor(settings.models.deep, tokens);
    if (!p) return null;
    const send = (tokens * p.input) / 1_000_000;
    return { send, withAnswer: send + (WHOLE_BOOK_LIMITS.maxTokens * p.output) / 1_000_000 };
  }

  /** Gathers the book and estimates it here: nothing is sent, nothing is counted by Claude. */
  async function checkBook(): Promise<void> {
    if (!mayAsk || bookBusy) return;
    setBook({ step: 'gathering' });
    try {
      const input = await wholeBookInput(projectId);
      if (!live.current) return;
      if (input.scenes.every((s) => (s.body ?? '').trim() === '')) {
        setBook({ step: 'notice', text: BOOK_EMPTY_TEXT });
        return;
      }
      // The rules sent beside the request are kept apart: only `stable` and `volatile` go in it.
      const { world, ...payload } = estimateWholeBook(input);
      const words = countWordsSent([...payload.stable, payload.volatile].join('\n'));
      const local = estimateTokens([instructionsFor(bookKind(), 'wholeBook', { world: world !== undefined }), ...payload.stable, payload.volatile]);
      const tokens = Math.ceil(local * WHOLE_BOOK_LIMITS.estimateFactor);
      if (tokens > WHOLE_BOOK_LIMITS.maxInputTokens) {
        setBook({ step: 'notice', text: bookTooLargeText(tokens) });
        return;
      }
      const text = bookConfirmText({ words, tokens, model: settings.models.deep, cost: costOf(tokens), bible: input.bible.length > 0, world: world !== undefined });
      focusNext.current = 'confirm';
      const { world: _rules, ...gathered } = input;
      setBook({ step: 'confirm', text, payload, ...(world ? { world } : {}), input: gathered, numbers: sceneNumbers(input), tokens, exact: false });
    } catch {
      if (live.current) setBook({ step: 'notice', text: bookFailureText('other') });
    }
  }

  function cancelConfirm(): void {
    focusNext.current = 'check';
    setBook({ step: 'idle' });
  }

  /** The writer said yes: count exactly (free), ask again if well above the estimate, then send. */
  async function sendBook(confirmed: Confirm): Promise<void> {
    if (!mayAsk) return;
    const abort = new AbortController();
    aborts.current.add(abort);
    // The confirmation (holding focus) goes away: focus stays in this area, which says what goes on.
    bookArea.current?.focus();
    setBook({ step: 'running', abort });
    announce(BOOK_CHECKING_TEXT);
    const end = (next: Book) => {
      const onStop = document.activeElement === stopBookButton.current;
      setBook(next);
      if (onStop) bookArea.current?.focus();
    };
    let token: number | null = null;
    let started = false;
    try {
      // The world's rules are read again now (the key, the switch and the book's assistant checked
      // again, the cards as they are now). They go only if the writer agreed to send them: a
      // switch turned on since adds nothing to what was agreed.
      let sent: Confirm = confirmed;
      // Already counted, and the rules read now are not those the writer saw counted: count again and ask again.
      let changed = false;
      if (confirmed.world) {
        const rules = await loadWorldRules(projectId);
        if (!live.current) return;
        const { world: fresh, ...payload } = estimateWholeBook({ ...confirmed.input, ...(rules ? { world: rules } : {}) });
        const { world: _agreed, ...rest } = confirmed;
        sent = { ...rest, payload, ...(fresh ? { world: fresh } : {}) };
        changed = confirmed.exact && JSON.stringify(payload.stable) !== JSON.stringify(confirmed.payload.stable);
      }
      const world = sent.world !== undefined;
      const shape = {
        model: 'deep' as const,
        instructions: instructionsFor(bookKind(), 'wholeBook', { world }),
        ...sent.payload,
        schema: wholeBookSchema(world),
      };
      if (!confirmed.exact || changed) {
        let exact: number | null = null;
        try {
          exact = await getAssistant().countTokens(shape);
        } catch {
          // The count failed (it has its own limits): send on the estimate the writer agreed to.
        }
        if (!live.current) return;
        if (abort.signal.aborted) return end({ step: 'notice', text: BOOK_STOPPED_TEXT });
        if (exact !== null && exact > WHOLE_BOOK_LIMITS.maxInputTokens) return end({ step: 'notice', text: bookTooLargeText(exact) });
        if (changed) {
          // Asked again with the new size: higher than agreed is said so; otherwise the book is offered as at first.
          const tokens = exact ?? Math.ceil(estimateTokens([shape.instructions, ...shape.stable, shape.volatile]) * WHOLE_BOOK_LIMITS.estimateFactor);
          if (tokens > WHOLE_BOOK_LIMITS.maxInputTokens) return end({ step: 'notice', text: bookTooLargeText(tokens) });
          const text =
            tokens > confirmed.tokens
              ? bookRecountText({ tokens, cost: costOf(tokens) })
              : bookConfirmText({
                  words: countWordsSent([...sent.payload.stable, sent.payload.volatile].join('\n')),
                  tokens,
                  model: settings.models.deep,
                  cost: costOf(tokens),
                  bible: confirmed.input.bible.length > 0,
                  world,
                });
          focusNext.current = 'confirm';
          return end({ ...sent, text, tokens, exact: exact !== null });
        }
        if (exact !== null && exact > confirmed.tokens * WHOLE_BOOK_LIMITS.recountMargin) {
          focusNext.current = 'confirm';
          return end({ ...sent, text: bookRecountText({ tokens: exact, cost: costOf(exact) }), tokens: exact, exact: true });
        }
      }
      token = probe.started();
      started = true;
      // Streamed, so the usage reported so far is counted if the writer presses Stop.
      const result = await getAssistant().stream(
        { ...shape, maxTokens: WHOLE_BOOK_LIMITS.maxTokens, maxRetries: 0, signal: abort.signal },
        () => {},
        () => {},
      );
      if (!live.current) return;
      probe.reset();
      let value: unknown;
      try {
        value = JSON.parse(result.value);
      } catch {
        value = null;
      }
      const groups = groupFindings(value, sent.numbers, sent.world?.rules);
      if (!groups) return end({ step: 'notice', text: bookFailureText('other') });
      end({ step: 'done', groups });
      announce(bookFoundText(groups.reduce((n, g) => n + g.notes.length, 0)));
    } catch (e) {
      if (!live.current) return;
      if (abort.signal.aborted) {
        end({ step: 'notice', text: BOOK_STOPPED_TEXT });
      } else if (e instanceof AssistantUnavailable) {
        if (started && (e.reason === 'overloaded' || e.reason === 'rate-limit')) probe.busy(token, e.retryAfterMs);
        end(statusForReason(e.reason) ? { step: 'idle' } : { step: 'notice', text: bookFailureText(e.reason) });
      } else {
        end({ step: 'notice', text: bookFailureText('other') });
      }
    } finally {
      if (started) probe.settled();
      aborts.current.delete(abort);
    }
  }

  const askReasons = [running ? ids.busy : null, statusReason ? ids.reason : null, sceneReason ? ids.scene : null].filter(
    (x): x is string => x !== null,
  );

  return (
    <section className="assistant-section ask" aria-labelledby={ids.title}>
      <h2 id={ids.title} className="lbl">
        Ask Claude
      </h2>
      {turns.length === 0 ? (
        <p className="muted">{ASK_EMPTY_TEXT}</p>
      ) : (
        <ol className="ask-turns">
          {turns.map((t) => (
            <li key={t.id} className="ask-turn">
              <p className="ask-question">
                <span className="sr-only">You asked: </span>
                {t.question}
              </p>
              {t.sceneTitle && <p className="ask-meta muted">About “{t.sceneTitle}”</p>}
              {t.answer !== '' && (
                <div className="ask-answer">
                  <span className="sr-only">Claude: </span>
                  {t.answer}
                </div>
              )}
              {t.state === 'streaming' && t.answer === '' && <p className="muted">Claude is thinking…</p>}
              {t.notice && <p className="ask-notice muted">{t.notice}</p>}
              {t.state === 'done' && t.words > 0 && <p className="ask-meta muted">{wordsSentText(t.words, t.notes?.sent)}</p>}
              {t.state === 'done' && t.notes && t.notes.sent < t.notes.total && (
                <p className="ask-meta muted">{notesFittedText(t.notes.sent, t.notes.total)}</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {notice && <p className="ask-notice muted">{notice}</p>}
      <div className="ask-form">
        <label htmlFor={ids.field} className="ask-label">
          Your question
        </label>
        <textarea
          id={ids.field}
          ref={field}
          className="ask-field"
          rows={3}
          value={draft}
          aria-describedby={[ids.hint, ...askReasons].join(' ')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <p id={ids.hint} className="ask-hint muted">
          Enter sends; Shift+Enter starts a new line.
        </p>
        {sceneId && (
          <div className="ask-notes">
            <div className="ask-notes-row">
              <input
                id={ids.notes}
                type="checkbox"
                checked={includeNotes}
                disabled={openNotes === 0}
                aria-describedby={ids.notesHelp}
                onChange={(e) => setIncludeNotes(e.target.checked)}
              />
              <label htmlFor={ids.notes}>{ASK_NOTES_LABEL}</label>
            </div>
            <p id={ids.notesHelp} className="ask-hint muted">
              {openNotes === 0 ? ASK_NOTES_NONE : ASK_NOTES_HELP}
            </p>
          </div>
        )}
        {running && (
          <p id={ids.busy} className="ask-reason muted">
            {ASK_BUSY_TEXT}
          </p>
        )}
        {statusReason && (
          <p id={ids.reason} className="ask-reason">
            {statusReason}
          </p>
        )}
        {sceneReason && (
          <p id={ids.scene} className="ask-reason">
            {sceneReason}
          </p>
        )}
        <div className="ask-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={!canSend}
            aria-describedby={askReasons.join(' ') || undefined}
            onClick={() => {
              // The button is about to be disabled: keep the writer in the field.
              field.current?.focus();
              void send();
            }}
          >
            Ask
          </button>
          {running && (
            <button
              ref={stopButton}
              type="button"
              onClick={() => {
                field.current?.focus();
                running.abort();
              }}
            >
              Stop
            </button>
          )}
          {turns.length > 0 && !running && (
            <button
              type="button"
              onClick={() => {
                field.current?.focus();
                setTurns(() => []);
                setNotice(null);
              }}
            >
              Clear
            </button>
          )}
        </div>
      </div>
      <div className="ask-book" ref={bookArea} tabIndex={-1} role="group" aria-labelledby={ids.book}>
        <h3 id={ids.book} className="lbl">
          The whole book
        </h3>
        {book.step !== 'confirm' && (
          <div className="ask-actions">
            <button
              ref={checkButton}
              type="button"
              disabled={!mayAsk || bookBusy}
              aria-describedby={statusReason ? ids.reason : undefined}
              onClick={() => void checkBook()}
            >
              Check the whole book
            </button>
            {book.step === 'running' && (
              <button
                ref={stopBookButton}
                type="button"
                onClick={() => {
                  bookArea.current?.focus();
                  book.abort.abort();
                }}
              >
                Stop checking
              </button>
            )}
          </div>
        )}
        {book.step === 'running' && <p className="muted">{BOOK_CHECKING_TEXT}</p>}
        {book.step === 'notice' && <p className="ask-notice">{book.text}</p>}
        {book.step === 'confirm' && (
          <div
            role="group"
            aria-labelledby={ids.confirm}
            className="ask-confirm"
            ref={confirmGroup}
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              e.stopPropagation();
              cancelConfirm();
            }}
          >
            <p id={ids.confirm}>{book.text}</p>
            <div className="ask-actions">
              <button type="button" className="btn-primary" disabled={!mayAsk} onClick={() => void sendBook(book)}>
                Send the whole book
              </button>
              <button type="button" onClick={cancelConfirm}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {book.step === 'done' &&
          (book.groups.length === 0 ? (
            <p>{bookFoundText(0)}</p>
          ) : (
            <div className="book-findings">
              {book.groups.map((g) => (
                <div key={g.sceneId ?? 'book'} className="book-finding">
                  <h4>{g.sceneId ? <a href={bookHref(projectId, g.sceneId)}>{g.heading}</a> : g.heading}</h4>
                  <ul>
                    {g.notes.map((note, i) => (
                      <li key={i}>
                        <p className="book-finding-text">{note.text}</p>
                        {note.rule && (
                          <p className="note-rule-row">
                            <RuleLine projectId={projectId} rule={note.rule} />
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
      </div>
    </section>
  );
}

/**
 * The rule of the world a note or finding names (Rule the World): `Rule: <title>` and Show the
 * rule, which opens the card; once the card is no longer live, a sentence says so instead.
 */
export function RuleLine({ projectId, rule }: { projectId: string; rule: { cardId: string; title: string } }) {
  const live = useWorld((s) => {
    const card = s.projectId === projectId ? s.world.cards.get(rule.cardId) : undefined;
    return !!card && isLive(s.world, card);
  });
  return (
    <span className="note-rule">
      <span className="note-rule-name">Rule: {rule.title}</span>{' '}
      {live ? (
        <button type="button" aria-label={`Show the rule “${rule.title}”`} onClick={() => (location.hash = worldHref(projectId, { card: rule.cardId }))}>
          Show the rule
        </button>
      ) : (
        <span className="muted">This rule is no longer on a board.</span>
      )}
    </span>
  );
}
