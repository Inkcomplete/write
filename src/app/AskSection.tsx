// "Ask Claude" in the assistant panel: questions about the open scene, and "Check the whole book".
//
// Answers are text in the panel only: nothing here can change the manuscript. The conversation is
// kept in this component for the open book and this session only: never saved, never synced, and
// gone when the book is closed. Earlier finished turns are sent with each follow-up, after the
// cache breakpoint, so the stable context stays the same bytes from one question to the next.
//
// Requests go only when the status allows: always when it is `ok`; while Claude is busy or at its
// limit, only once the shared probe's wait has passed and nothing else of the scene is out (the
// question is then the probe). Focus moves only after the writer used a control here.
import { useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { askContext, wholeBookInput } from './bookContext';
import { bookHref } from './router';
import { getAssistant } from '../assistant/claudeProvider';
import { STATUS_TEXT, statusForReason, useAssistantStatus, type AssistantStatus } from '../assistant/status';
import { Probe, holdProbe } from '../assistant/probe';
import { announce } from '../assistant/assistantStore';
import { estimateWholeBook, sceneNumbers } from '../assistant/context';
import { ASK_LIMITS, PRICES, WHOLE_BOOK_LIMITS } from '../assistant/defaults';
import { ASK_TEXT, WHOLE_BOOK_TEXT } from '../assistant/prompts';
import { AssistantUnavailable } from '../assistant/types';
import { estimateTokens } from '../editor/continuePlugin';
import { countWords } from '../project/wordCount';
import { useSettings } from '../settings/settings';
import {
  ASK_EMPTY_TEXT,
  ASK_NO_SCENE_TEXT,
  ASK_STOPPED_TEXT,
  BOOK_EMPTY_TEXT,
  BOOK_STOPPED_TEXT,
  WHOLE_BOOK_SCHEMA,
  askFailureText,
  askParts,
  bookConfirmText,
  bookFailureText,
  bookFoundText,
  bookTooLargeText,
  groupFindings,
  pausedText,
  wordsSentText,
  type FindingGroup,
  type Turn,
} from '../assistant/ask';

const DEGRADED: ReadonlySet<AssistantStatus> = new Set(['overloaded', 'rate-limit']);

/** The probe of the whole book when no scene is open. */
const BOOK_PROBE = '\u0000book';
const UNHELD = new Probe();

/** The shared probe of the scene (or the book), and whether a request may go now; re-renders as that changes. */
function useMayAsk(projectId: string, sceneId: string | null): { probe: Probe; mayAsk: boolean; status: AssistantStatus } {
  const status = useAssistantStatus();
  const key = sceneId ?? BOOK_PROBE;
  const [held, setHeld] = useState<Probe | null>(null);
  const [, tick] = useReducer((x: number) => x + 1, 0);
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
    if (!DEGRADED.has(status)) return;
    const wait = probe.probeAt - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(tick, wait + 10);
    return () => clearTimeout(timer);
  });
  const mayAsk = status === 'ok' || (DEGRADED.has(status) && probe.out === 0 && Date.now() >= probe.probeAt);
  return { probe, mayAsk, status };
}

type Book =
  | { step: 'idle' }
  | { step: 'counting' }
  | {
      step: 'confirm';
      text: string;
      payload: { stable: string[]; volatile: string };
      numbers: { position: number; id: string; title: string }[];
    }
  | { step: 'notice'; text: string }
  | { step: 'running'; abort: AbortController }
  | { step: 'done'; groups: FindingGroup[] };

let nextTurn = 1;

export default function AskSection({ projectId, sceneId }: { projectId: string; sceneId: string | null }) {
  const ids = { title: useId(), field: useId(), hint: useId(), reason: useId(), scene: useId(), confirm: useId() };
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
  const [notice, setNotice] = useState<string | null>(null);
  const [running, setRunning] = useState<AbortController | null>(null);
  const [book, setBook] = useState<Book>({ step: 'idle' });
  const field = useRef<HTMLTextAreaElement>(null);
  const bookArea = useRef<HTMLDivElement>(null);
  const confirmGroup = useRef<HTMLDivElement>(null);
  const focusConfirm = useRef(false);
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
    if (book.step !== 'confirm' || !focusConfirm.current) return;
    focusConfirm.current = false;
    confirmGroup.current?.focus();
  }, [book.step]);

  const statusReason = mayAsk || status === 'ok' ? null : pausedText(STATUS_TEXT[status]);
  const sceneReason = sceneId ? null : ASK_NO_SCENE_TEXT;
  const canSend = mayAsk && sceneId !== null && running === null;
  const bookBusy = book.step === 'counting' || book.step === 'running';

  const updateTurn = (id: number, change: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...(typeof change === 'function' ? change(t) : change) } : t)));

  async function send(): Promise<void> {
    const question = draftRef.current.trim();
    if (!question || !canSend || !sceneId) return;
    const abort = new AbortController();
    aborts.current.add(abort);
    const id = nextTurn++;
    const earlier = turnsRef.current;
    setDraft('');
    setNotice(null);
    setTurns((prev) => [...prev, { id, question, answer: '', state: 'streaming', words: 0 }]);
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
      const parts = askParts(context, earlier, question);
      updateTurn(id, { words: parts.words });
      const texts = [ASK_TEXT.instructions, ...context.stable, ...(parts.history ?? []).map((h) => h.text), parts.volatile];
      if (estimateTokens(texts) > ASK_LIMITS.maxInputTokens) throw new AssistantUnavailable('too-long');
      const result = await getAssistant().stream(
        {
          model: 'deep',
          instructions: ASK_TEXT.instructions,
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
      announce(`Claude answered: ${result.value}`);
    } catch (e) {
      if (!live.current) return;
      if (abort.signal.aborted) {
        updateTurn(id, { state: 'stopped', notice: ASK_STOPPED_TEXT });
      } else if (e instanceof AssistantUnavailable) {
        if (e.reason === 'overloaded' || e.reason === 'rate-limit') probe.busy(token, e.retryAfterMs);
        // The reason line already says what the status is.
        failed(statusForReason(e.reason) ? null : askFailureText(e.reason));
      } else {
        failed(askFailureText('other'));
      }
    } finally {
      probe.settled();
      aborts.current.delete(abort);
      if (live.current) setRunning((r) => (r === abort ? null : r));
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  };

  async function checkBook(): Promise<void> {
    if (!mayAsk || bookBusy) return;
    setBook({ step: 'counting' });
    const token = probe.started();
    try {
      const input = await wholeBookInput(projectId);
      const numbers = sceneNumbers(input);
      if (input.scenes.every((s) => (s.body ?? '').trim() === '')) {
        setBook({ step: 'notice', text: BOOK_EMPTY_TEXT });
        return;
      }
      const payload = estimateWholeBook(input);
      const words = countWords([...payload.stable, payload.volatile].join('\n'));
      const shape = { model: 'deep' as const, instructions: WHOLE_BOOK_TEXT.instructions, ...payload, schema: WHOLE_BOOK_SCHEMA };
      let tokens: number;
      let rough = false;
      try {
        tokens = await getAssistant().countTokens(shape);
      } catch (e) {
        if (e instanceof AssistantUnavailable && statusForReason(e.reason)) throw e;
        // The count could not be had (a model that does not count, say): a rough estimate instead.
        tokens = Math.round(estimateTokens([shape.instructions, ...payload.stable, payload.volatile]));
        rough = true;
      }
      if (!live.current) return;
      if (tokens > WHOLE_BOOK_LIMITS.maxInputTokens) {
        setBook({ step: 'notice', text: bookTooLargeText(tokens) });
        return;
      }
      const model = settings.models.deep;
      const price = PRICES[model];
      const text = bookConfirmText({ words, tokens, model, rough, dollars: price ? (tokens * price.input) / 1_000_000 : null });
      // The writer asked: take them to the question (once it is on screen).
      focusConfirm.current = true;
      setBook({ step: 'confirm', text, payload, numbers });
    } catch (e) {
      if (!live.current) return;
      if (e instanceof AssistantUnavailable && statusForReason(e.reason)) {
        if (e.reason === 'overloaded' || e.reason === 'rate-limit') probe.busy(token, e.retryAfterMs);
        setBook({ step: 'idle' }); // The reason line says why.
      } else {
        setBook({ step: 'notice', text: bookFailureText('other') });
      }
    } finally {
      probe.settled();
    }
  }

  async function sendBook(confirmed: Extract<Book, { step: 'confirm' }>): Promise<void> {
    if (!mayAsk) return;
    const abort = new AbortController();
    aborts.current.add(abort);
    // The confirmation (holding focus) goes away: focus stays in this area.
    bookArea.current?.focus();
    setBook({ step: 'running', abort });
    const token = probe.started();
    try {
      const result = await getAssistant().complete<unknown>({
        model: 'deep',
        instructions: WHOLE_BOOK_TEXT.instructions,
        // Exactly what was counted and confirmed.
        ...confirmed.payload,
        schema: WHOLE_BOOK_SCHEMA,
        maxTokens: WHOLE_BOOK_LIMITS.maxTokens,
        maxRetries: 0,
        signal: abort.signal,
      });
      if (!live.current) return;
      probe.reset();
      const groups = groupFindings(result.value, confirmed.numbers);
      if (!groups) {
        setBook({ step: 'notice', text: bookFailureText('other') });
        return;
      }
      setBook({ step: 'done', groups });
      announce(bookFoundText(groups.reduce((n, g) => n + g.notes.length, 0)));
    } catch (e) {
      if (!live.current) return;
      if (abort.signal.aborted) {
        setBook({ step: 'notice', text: BOOK_STOPPED_TEXT });
      } else if (e instanceof AssistantUnavailable) {
        if (e.reason === 'overloaded' || e.reason === 'rate-limit') probe.busy(token, e.retryAfterMs);
        setBook(statusForReason(e.reason) ? { step: 'idle' } : { step: 'notice', text: bookFailureText(e.reason) });
      } else {
        setBook({ step: 'notice', text: bookFailureText('other') });
      }
    } finally {
      probe.settled();
      aborts.current.delete(abort);
    }
  }

  const describedBy = [statusReason && ids.reason, sceneReason && ids.scene].filter(Boolean).join(' ') || undefined;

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
              {t.answer !== '' && (
                <div className="ask-answer">
                  <span className="sr-only">Claude: </span>
                  {t.answer}
                </div>
              )}
              {t.state === 'streaming' && t.answer === '' && <p className="muted">Claude is thinking…</p>}
              {t.notice && <p className="ask-notice muted">{t.notice}</p>}
              {t.state === 'done' && t.words > 0 && <p className="ask-meta muted">{wordsSentText(t.words)}</p>}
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
          aria-describedby={ids.hint}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <p id={ids.hint} className="ask-hint muted">
          Enter sends; Shift+Enter starts a new line.
        </p>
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
            disabled={!canSend && running === null}
            aria-describedby={describedBy}
            onClick={() => {
              void send();
              field.current?.focus();
            }}
          >
            Ask
          </button>
          {running && (
            <button
              type="button"
              onClick={() => {
                running.abort();
                field.current?.focus();
              }}
            >
              Stop
            </button>
          )}
          {turns.length > 0 && !running && (
            <button
              type="button"
              onClick={() => {
                setTurns(() => []);
                setNotice(null);
                field.current?.focus();
              }}
            >
              Clear
            </button>
          )}
        </div>
      </div>
      <div className="ask-book" ref={bookArea} tabIndex={-1}>
        <h3 className="lbl">The whole book</h3>
        {book.step !== 'confirm' && (
          <div className="ask-actions">
            <button
              type="button"
              disabled={!mayAsk || bookBusy}
              aria-describedby={statusReason ? ids.reason : undefined}
              onClick={() => void checkBook()}
            >
              Check the whole book
            </button>
            {book.step === 'running' && (
              <button
                type="button"
                onClick={() => {
                  book.abort.abort();
                  bookArea.current?.focus();
                }}
              >
                Stop checking
              </button>
            )}
          </div>
        )}
        {book.step === 'counting' && <p className="muted">Working out what this would send…</p>}
        {book.step === 'running' && <p className="muted">Checking the whole book…</p>}
        {book.step === 'notice' && <p className="ask-notice">{book.text}</p>}
        {book.step === 'confirm' && (
          <div role="group" aria-labelledby={ids.confirm} className="ask-confirm" ref={confirmGroup} tabIndex={-1}>
            <p id={ids.confirm}>{book.text}</p>
            <div className="ask-actions">
              <button type="button" className="btn-primary" disabled={!mayAsk} onClick={() => void sendBook(book)}>
                Send the whole book
              </button>
              <button
                type="button"
                onClick={() => {
                  setBook({ step: 'idle' });
                  bookArea.current?.focus();
                }}
              >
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
                      <li key={i}>{note}</li>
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
