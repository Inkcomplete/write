// Ask Claude on a card (Rule the World, Task 10), in the card's side panel after Connections.
//
// Nothing is sent unless a key is saved, the book's assistant is on and "Questions about your
// world" is on; then only when the writer asks. One question at a time, and no conversation is kept
// between questions. What goes is the card, the cards one line away and the settled rules
// (src/assistant/worldAsk.ts); "What is sent" lists them before asking (the same pure builder, on
// the cards as stored) and, once a question went, from the very request that went. The
// answer is plain text in a region of its own and never changes a card: Keep as a card makes a new
// Idea card with it, linked to this card, as one undo step.
//
// Requests go only when the status allows, as AskSection's do: always when it is `ok`; while Claude
// is busy or at its limit, only once the shared probe's wait has passed.
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { loadCardAsk, type CardAskBlock } from './bookContext';
import { useMayAsk } from './AskSection';
import { WorldUiContext, keepAsCard } from './worldUi';
import { useWorld } from './useWorld';
import { getAssistant } from '../assistant/claudeProvider';
import { STATUS_TEXT, statusForReason } from '../assistant/status';
import { announce } from '../assistant/assistantStore';
import { ASK_ANSWERED_TEXT, ASK_BUSY_TEXT, ASK_STOPPED_TEXT, askFailureText, pausedText } from '../assistant/ask';
import { ASK_LIMITS } from '../assistant/defaults';
import { estimateTokens } from '../assistant/estimateTokens';
import { AssistantUnavailable } from '../assistant/types';
import { READY_QUESTIONS, buildCardAsk, keptCard, sentSummary, type CardAskRequest } from '../assistant/worldAsk';
import { useSettings } from '../settings/settings';
import { useVault } from '../vault/vault';

const BLOCKED: Record<CardAskBlock, string> = {
  'no-key': 'Add a Claude API key in Settings to ask about a card.',
  'switch-off': 'Asking about a card is off. Switch on “Questions about your world” in Settings.',
  'book-off': 'The assistant is off for this book.',
};
const TOO_LONG = 'This card and the cards linked to it are too long to ask about in one go.';
/** The probe a card question shares: one for the whole world of the book. */
const WORLD_PROBE = '\u0000world';

interface Turn {
  question: string;
  /** The request as it went: "What is sent" is read from it. */
  request: CardAskRequest;
  answer: string;
  state: 'streaming' | 'done' | 'stopped' | 'failed';
}

export default function WorldAsk({ projectId, cardId }: { projectId: string; cardId: string }) {
  const ids = { title: useId(), field: useId(), reason: useId(), busy: useId() };
  const ui = useContext(WorldUiContext);
  const settings = useSettings();
  const { state: vault } = useVault();
  const { probe, mayAsk, status } = useMayAsk(projectId, WORLD_PROBE);
  const [draft, setDraft] = useState('');
  const [turn, setTurn] = useState<Turn | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const [running, setRunning] = useState<AbortController | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const keptLine = useRef<HTMLParagraphElement>(null);
  const focusKept = useRef(false);
  const asking = useRef(false);
  /** The answer being kept, or kept: Keep acts once per answer. */
  const keeping = useRef<Turn | null>(null);
  const live = useRef(true);
  const aborts = useRef(new Set<AbortController>());

  useEffect(() => {
    live.current = true;
    const all = aborts.current;
    return () => {
      // The panel closed: nothing goes on in the background.
      live.current = false;
      for (const a of all) a.abort();
    };
  }, []);

  const blocked: CardAskBlock | null =
    vault === 'none' ? 'no-key' : settings.assistant.worldAsk !== 'on' ? 'switch-off' : settings.perBook[projectId]?.assistantOff ? 'book-off' : null;
  // What is sent: once a question went, read from that request; before, what a question would send
  // now (the same pure builder, the question left empty). Reading it sends nothing.
  const world = useWorld((st) => st.world);
  const preview = useMemo(() => (blocked === null ? (buildCardAsk(world, cardId, '')?.sent ?? null) : null), [blocked, world, cardId]);
  const sent = turn ? turn.request.sent : preview;
  const statusReason = mayAsk || status === 'ok' ? null : pausedText(STATUS_TEXT[status]);
  const canSend = blocked === null && mayAsk && running === null;

  async function ask(text: string): Promise<void> {
    const question = text.trim();
    // One question at a time: marked before anything waits, so a second Enter or press sends nothing.
    if (!question || !canSend || asking.current) return;
    asking.current = true;
    try {
      await askNow(question);
    } finally {
      asking.current = false;
    }
  }

  async function askNow(question: string): Promise<void> {
    setNotice(null);
    setKept(null);
    const request = await loadCardAsk(projectId, cardId, question);
    if (!live.current || request === null) return;
    if (typeof request === 'string') return setNotice(BLOCKED[request]);
    // Checked here, before anything is sent.
    if (estimateTokens([request.instructions, ...request.stable, request.volatile]) > ASK_LIMITS.maxInputTokens) {
      setTurn(null);
      return setNotice(TOO_LONG);
    }
    const abort = new AbortController();
    aborts.current.add(abort);
    setTurn({ question, request, answer: '', state: 'streaming' });
    setRunning(abort);
    const token = probe.started();
    const end = (change: Partial<Turn>) => setTurn((t) => (t && t.request === request ? { ...t, ...change } : t));
    try {
      const result = await getAssistant().stream(
        {
          model: 'deep',
          instructions: request.instructions,
          stable: request.stable,
          volatile: request.volatile,
          maxTokens: ASK_LIMITS.maxTokens,
          // Asked again only by the writer, once the shared wait allows.
          maxRetries: 0,
          signal: abort.signal,
        },
        (delta) => live.current && setTurn((t) => (t && t.request === request ? { ...t, answer: t.answer + delta } : t)),
        // A fallback model starts the answer again.
        () => live.current && end({ answer: '' }),
      );
      if (!live.current) return;
      probe.reset();
      end({ answer: result.value, state: 'done' });
      announce(ASK_ANSWERED_TEXT);
    } catch (e) {
      if (!live.current) return;
      if (abort.signal.aborted) {
        end({ state: 'stopped' });
        setNotice(ASK_STOPPED_TEXT);
      } else if (e instanceof AssistantUnavailable) {
        if (e.reason === 'overloaded' || e.reason === 'rate-limit') probe.busy(token, e.retryAfterMs);
        end({ state: 'failed' });
        // The reason line already says what the status is.
        setNotice(statusForReason(e.reason) ? null : e.reason === 'too-long' ? TOO_LONG : askFailureText(e.reason));
      } else {
        end({ state: 'failed' });
        setNotice(askFailureText('other'));
      }
    } finally {
      probe.settled();
      aborts.current.delete(abort);
      if (live.current) setRunning((r) => (r === abort ? null : r));
    }
  }

  async function keep(t: Turn): Promise<void> {
    // Set before anything waits: a second press while the first is being written makes nothing.
    if (keeping.current === t) return;
    keeping.current = t;
    const card = keptCard(t.question, t.request.sent.card, t.answer);
    const made = await keepAsCard(ui, useWorld.getState().world, cardId, card);
    if (!made && keeping.current === t) keeping.current = null; // nothing was made: it may be pressed again
    if (!live.current || !made) return;
    focusKept.current = true;
    setKept(made.linked ? `Kept as a card, linked to “${t.request.sent.card}”.` : 'Kept as a card.');
  }

  // The button went: focus goes to the sentence that took its place, once it is on screen.
  useEffect(() => {
    if (!kept || !focusKept.current) return;
    focusKept.current = false;
    keptLine.current?.focus();
  }, [kept]);

  return (
    <section className="world-ask" aria-labelledby={ids.title}>
      <h4 id={ids.title}>Ask Claude</h4>
      {blocked ? (
        <p className="muted">{BLOCKED[blocked]}</p>
      ) : (
        <>
          <div className="ask-actions">
            {READY_QUESTIONS.map((q) => (
              <button key={q} type="button" disabled={!canSend} aria-describedby={statusReason ? ids.reason : running ? ids.busy : undefined} onClick={() => void ask(q)}>
                {q}
              </button>
            ))}
          </div>
          <div className="ask-form">
            <label htmlFor={ids.field} className="ask-label">
              Your own question
            </label>
            <textarea
              id={ids.field}
              ref={field}
              className="ask-field"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                void ask(draft);
              }}
            />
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
            <div className="ask-actions">
              <button type="button" className="btn-primary" disabled={!canSend} onClick={() => void ask(draft)}>
                Ask
              </button>
              {running && (
                <button
                  type="button"
                  onClick={() => {
                    field.current?.focus();
                    running.abort();
                  }}
                >
                  Stop
                </button>
              )}
            </div>
          </div>
        </>
      )}
      {turn && (
        <>
          <div role="region" aria-label="Claude’s answer" className="world-ask-answer">
            <p className="ask-question">
              <span className="sr-only">You asked: </span>
              {turn.question}
            </p>
            {turn.answer !== '' ? <p className="ask-answer">{turn.answer}</p> : turn.state === 'streaming' && <p className="muted">Claude is thinking…</p>}
          </div>
          {turn.state === 'done' && turn.answer.trim() !== '' && !kept && (
            <div className="ask-actions">
              <button type="button" onClick={() => void keep(turn)}>
                Keep as a card
              </button>
            </div>
          )}
        </>
      )}
      {sent && (
        <details className="world-ask-sent">
          <summary>What is sent</summary>
          <p>{sentSummary(sent)}</p>
          <SentList name="This card" titles={[sent.card]} />
          <SentList name="Cards one line away" titles={sent.neighbours} />
          <SentList name="Settled cards" titles={sent.settled} />
        </details>
      )}
      {notice && <p className="ask-notice">{notice}</p>}
      {kept && (
        <p ref={keptLine} className="ask-notice" role="status" tabIndex={-1}>
          {kept}
        </p>
      )}
    </section>
  );
}

function SentList({ name, titles }: { name: string; titles: string[] }) {
  const id = useId();
  if (titles.length === 0) return null;
  return (
    <>
      <h5 id={id}>{name}</h5>
      <ul aria-labelledby={id}>
        {titles.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </>
  );
}
