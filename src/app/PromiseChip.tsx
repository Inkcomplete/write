// The promise on screen (step 10, preflight F6, F37, sections F and H): a chip in the scene's own
// line and in the focus bar. With no promise it is the button `Make a promise`, which opens
// `A promise`; while one runs it reads the clock (`You can pause in: 0:24:51`), which moves only
// while the writer types; a click opens a small popover with `Stop early…`, which asks for an
// excuse in `Stopping early`. Nothing here opens, moves focus, sounds or changes colour by itself
// (F37): only two sentences are ever said to a screen reader, each once, in a polite live region:
// the kept sentence, and overtime when it begins after a pause.
//
// Only this component subscribes to the one-second tick, and only while a promise is open or kept,
// the page is visible and the writer typed within the last minute; the editor and the book view
// never re-render on a tick (section H). The clock is arithmetic on the store's timestamps
// (`shown`), so the tick only redraws.
import { useCallback, useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import Modal from './Modal';
import { formatWords } from './format';
import { wordsTyped } from './GoalsDialog';
import { PROMISE_TEXT } from './PromiseLog';
import { useDismissOutside } from './useMenu';
import { countingOn as countingNow, usePrefs } from '../goals/prefs';
import { currentPromise, usePromise } from '../goals/usePromise';
import {
  EXCUSE_MAX,
  EXCUSES,
  IDLE_MS,
  KEPT_SENTENCE,
  MAX_MINUTES,
  MAX_WORDS,
  describePromise,
  formatClock,
  isRunning,
  owed,
  promiseProblem,
  settle,
  shown,
} from '../goals/promise';
import type { PromiseRow } from '../goals/wordictDb';

export const CHIP_TEXT = {
  make: 'Make a promise',
  prefix: 'Promise: ',
  title: 'A promise',
  intro: 'Say how long you will write, how many words, or both. The clock runs only while you type in the book.',
  time: 'Time',
  timeUnit: 'minutes',
  timeHelp: 'From 1 to 480.',
  words: 'Words',
  wordsUnit: 'words',
  wordsHelp: 'Leave either one empty.',
  every: 'Promise the same every day',
  promise: 'Promise',
  cancel: 'Cancel',
  minutesError: 'Enter a whole number from 1 to 480, or leave it empty.',
  wordsError: 'Enter a whole number of words, or leave it empty.',
  emptyError: 'Promise a time, a number of words, or both.',
  stopEarly: 'Stop early…',
  close: 'Close',
  stopping: 'Stopping early',
  forTheRecord: 'An excuse, for the record?',
  own: 'Or your own',
  logIt: 'Log it and stop',
  noExcuse: 'Stop without an excuse',
  keepWriting: 'Keep writing',
} as const;

const OVERTIME = 'Unpaid overtime: ';

type Phase = 'running' | 'paused' | 'kept' | 'overtime' | 'stopped';

/** What the chip shows, as a phase for its icon and for what is said. */
function phaseOf(row: PromiseRow, text: string, running: boolean): Phase {
  if (row.state === 'kept') return text.startsWith(OVERTIME) ? 'overtime' : 'kept';
  if (row.state !== 'open') return 'stopped';
  return running ? 'running' : 'paused';
}

/** Redraws once a second while `active`; nothing else. */
function useTick(active: boolean): void {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(redraw, 1000);
    return () => clearInterval(timer);
  }, [active]);
}

function useVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}

/**
 * The chip. `onDone` gives the focus back to the text after a promise is made, stopped or closed
 * (the book view passes its own); Escape and Cancel give it back to the chip.
 */
export default function PromiseChip({ projectId, onDone }: { projectId: string; onDone?(): void }) {
  const id = useId();
  const root = `promise-${id}`;
  const counting = usePrefs((s) => s.wordict.count);
  const p = usePromise(
    useShallow((s) => {
      const mine = s.projectId === projectId;
      return { mine, row: mine ? currentPromise(s) : null, clock: s.clock, failed: mine && s.failed };
    }),
  );
  const [open, setOpen] = useState<'pop' | 'make' | 'stop' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const visible = useVisible();

  const now = Date.now();
  const row = p.row;
  const running = isRunning(p.clock.lastInputAt, now);
  const text = row ? shown(row, p.clock, now) : '';
  const phase = row && text ? phaseOf(row, text, running) : null;
  useTick(!!row && (row.state === 'open' || row.state === 'kept') && visible && running);

  const live = useSaid(row, phase, text);

  const close = useCallback(() => setOpen(null), []);
  useDismissOutside(open === 'pop' ? root : null, close);
  useEffect(() => {
    if (open !== 'pop') return;
    pop.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      // Its own Escape: the popover closes and focus mode, if on, stays (as Focus settings does).
      e.stopPropagation();
      e.preventDefault();
      setOpen(null);
      button.current?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);

  /** After a dialog or the popover: the text (done) or the chip (Cancel, Escape). */
  const back = (toText: boolean) => {
    setOpen(null);
    if (toText && onDone) onDone();
    else button.current?.focus();
  };

  if (!p.mine || (!row && !counting)) return null;
  const promised = row ? `You promised ${describePromise(row.minutes, row.words)} today.` : '';
  const offerNew = counting && row?.state !== 'open';

  return (
    <span
      className="promise-chip"
      data-menu-root={root}
      onBlur={(e) => {
        // Tab out of the chip and its popover closes the popover.
        const to = e.relatedTarget as Node | null;
        if (open === 'pop' && to && !e.currentTarget.contains(to)) setOpen(null);
      }}
    >
      <button
        ref={button}
        type="button"
        className={phase ? 'promise-chip-button has-promise' : 'promise-chip-button'}
        title={phase ? text : undefined}
        aria-expanded={phase ? open === 'pop' : undefined}
        aria-controls={phase && open === 'pop' ? `${root}-pop` : undefined}
        onClick={() => (phase ? setOpen((o) => (o === 'pop' ? null : 'pop')) : setOpen('make'))}
      >
        {phase ? (
          <>
            <PhaseIcon phase={phase} />
            <span className="promise-chip-text">
              {/* The space outside the hidden word, so every browser keeps it in the name. */}
              <span className="sr-only">{CHIP_TEXT.prefix.trim()}</span> {text}
            </span>
          </>
        ) : (
          CHIP_TEXT.make
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {live}
      </span>
      {open === 'pop' && row && (
        <div id={`${root}-pop`} ref={pop} className="promise-pop" role="dialog" aria-labelledby={`${root}-what`}>
          <p id={`${root}-what`}>{promised}</p>
          {/* The chip's whole sentence: on a narrow screen the chip may cut it short. */}
          <p className="promise-pop-now">{text}</p>
          {p.failed && (
            <p role="alert" className="error">
              {PROMISE_TEXT.failed}
            </p>
          )}
          <div className="promise-pop-actions">
            {row.state === 'open' && (
              <button type="button" onClick={() => setOpen('stop')}>
                {CHIP_TEXT.stopEarly}
              </button>
            )}
            {offerNew && (
              <button type="button" onClick={() => setOpen('make')}>
                {CHIP_TEXT.make}
              </button>
            )}
            <button type="button" onClick={() => back(true)}>
              {CHIP_TEXT.close}
            </button>
          </div>
        </div>
      )}
      {open === 'make' && <MakeDialog onDone={back} />}
      {open === 'stop' && row && <StopDialog row={row} onDone={back} />}
    </span>
  );
}

/**
 * The live region's words: the kept sentence when a promise is kept, and the overtime line when
 * overtime begins after a pause (typing on in the same stretch as the kept sentence is not said
 * again); each once per promise, and nothing for what was already so when the chip appeared.
 */
function useSaid(row: PromiseRow | null, phase: Phase | null, text: string): string {
  const [said, setSaid] = useState('');
  const seen = useRef<{ id: string | null; phase: Phase | null; keptAt: number | null; overtime: boolean } | null>(null);
  useEffect(() => {
    const id = row?.id ?? null;
    const was = seen.current;
    if (!was || was.id !== id) {
      // A chip that appears (or a promise it has not seen) says nothing about what already was.
      seen.current = { id, phase, keptAt: null, overtime: phase === 'overtime' };
      return;
    }
    const at = Date.now();
    if ((phase === 'kept' || phase === 'overtime') && was.phase !== 'kept' && was.phase !== 'overtime') {
      setSaid(KEPT_SENTENCE);
      was.keptAt = at;
    } else if (phase === 'overtime' && was.phase !== 'overtime' && !was.overtime && (was.keptAt === null || at - was.keptAt >= IDLE_MS)) {
      setSaid(text);
      was.overtime = true;
    }
    was.phase = phase;
    // Said at a change of phase only, with the text of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id, phase]);
  return said;
}

const ICONS: Record<Phase, ReactNode> = {
  // A clock face with its hands.
  running: <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 1.75a4.75 4.75 0 1 1 0 9.5 4.75 4.75 0 0 1 0-9.5zM7.25 4.5h1.5v3.2l2.1 1.2-.75 1.3-2.85-1.65z" />,
  // Two bars: standing still.
  paused: <path d="M4 3h3v10H4zM9 3h3v10H9z" />,
  // A tick.
  kept: <path d="M2 8.5l1.4-1.4L6.5 10.2 12.6 4.1 14 5.5 6.5 13z" />,
  overtime: <path d="M2 8.5l1.4-1.4L6.5 10.2 12.6 4.1 14 5.5 6.5 13z" />,
  // A square: stopped.
  stopped: <path d="M4 4h8v8H4z" />,
};

/** The state as a shape beside the words (never colour alone); hidden from screen readers. */
function PhaseIcon({ phase }: { phase: Phase }) {
  return (
    <svg className="promise-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" data-icon={phase === 'overtime' ? 'kept' : phase}>
      <g fill="currentColor" fillRule="evenodd">
        {ICONS[phase]}
      </g>
    </svg>
  );
}

/** `A promise`: a time, a number of words, or both, and the box for every day. */
function MakeDialog({ onDone }: { onDone(toText: boolean): void }) {
  const id = useId();
  const [minutes, setMinutes] = useState('');
  const [words, setWords] = useState('');
  const [every, setEvery] = useState(false);
  const [errors, setErrors] = useState<{ minutes?: string; words?: string; empty?: string }>({});
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const m = wordsTyped(minutes, MAX_MINUTES);
    const w = wordsTyped(words, MAX_WORDS);
    const found: typeof errors = {};
    if (m === undefined) found.minutes = CHIP_TEXT.minutesError;
    if (w === undefined) found.words = CHIP_TEXT.wordsError;
    if (m === null && w === null) found.empty = CHIP_TEXT.emptyError;
    setErrors(found);
    setFailed(false);
    if (found.minutes || found.words) {
      document.getElementById(`${id}-${found.minutes ? 'minutes' : 'words'}`)?.focus();
      return;
    }
    if (found.empty || promiseProblem(m ?? null, w ?? null)) {
      document.getElementById(`${id}-minutes`)?.focus();
      return;
    }
    if (!countingNow()) return onDone(false);
    setBusy(true);
    const made = await usePromise.getState().make(m ?? null, w ?? null, every);
    setBusy(false);
    if (made && !usePromise.getState().failed) return onDone(true);
    setFailed(true);
  };

  const field = (name: 'minutes' | 'words', label: string, unit: string, help: string, value: string, set: (v: string) => void) => (
    <div className="field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <div className="goal-input">
        <input
          id={`${id}-${name}`}
          inputMode="numeric"
          autoComplete="off"
          value={value}
          aria-invalid={errors[name] ? true : undefined}
          aria-describedby={errors[name] ? `${id}-${name}-help ${id}-${name}-error` : `${id}-${name}-help`}
          onChange={(e) => set(e.target.value)}
        />
        <span className="goal-unit">{unit}</span>
      </div>
      <p id={`${id}-${name}-help`} className="field-help">
        {help}
      </p>
      {errors[name] && (
        <p id={`${id}-${name}-error`} className="field-error error">
          {errors[name]}
        </p>
      )}
    </div>
  );

  return (
    <Modal labelledBy={`${id}-title`} onClose={() => onDone(false)} className="dialog promise-dialog">
      <h2 id={`${id}-title`}>{CHIP_TEXT.title}</h2>
      <p>{CHIP_TEXT.intro}</p>
      <form
        noValidate
        className="goals-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        {field('minutes', CHIP_TEXT.time, CHIP_TEXT.timeUnit, CHIP_TEXT.timeHelp, minutes, setMinutes)}
        {field('words', CHIP_TEXT.words, CHIP_TEXT.wordsUnit, CHIP_TEXT.wordsHelp, words, setWords)}
        <div className="field-check">
          <label>
            <input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} />
            {CHIP_TEXT.every}
          </label>
        </div>
        {errors.empty && <p className="field-error error">{errors.empty}</p>}
        {failed && (
          <p role="alert" className="error">
            {PROMISE_TEXT.failed}
          </p>
        )}
        <div className="dialog-actions">
          <button type="submit" className="btn-primary" disabled={busy}>
            {CHIP_TEXT.promise}
          </button>
          <button type="button" onClick={() => onDone(false)}>
            {CHIP_TEXT.cancel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** What is still owed, as `Stopping early` says it: `0:24:51`, `30 words`, or both joined with ` and `. */
export function stillOwed(row: PromiseRow, clock: { lastInputAt: number | null; creditedTo: number | null }, now: number): string {
  const left = owed(settle(row, clock, now).row);
  const parts: string[] = [];
  if (row.minutes !== null && left.ms > 0) parts.push(formatClock(left.ms));
  if (row.words !== null && left.words > 0) parts.push(formatWords(left.words));
  return parts.length ? `${parts.join(' and ')} still owed. ${CHIP_TEXT.forTheRecord}` : CHIP_TEXT.forTheRecord;
}

/** `Stopping early`: one of three excuses, their own, or none; or back to writing. */
function StopDialog({ row, onDone }: { row: PromiseRow; onDone(toText: boolean): void }) {
  const id = useId();
  const [sentence] = useState(() => stillOwed(row, usePromise.getState().clock, Date.now()));
  const [choice, setChoice] = useState<string | null>(null);
  const [own, setOwn] = useState('');
  const [busy, setBusy] = useState(false);

  const stop = async (excuse: string | null) => {
    setBusy(true);
    await usePromise.getState().stopEarly(excuse);
    onDone(true);
  };

  return (
    <Modal labelledBy={`${id}-title`} onClose={() => onDone(false)} className="dialog promise-dialog">
      <h2 id={`${id}-title`}>{CHIP_TEXT.stopping}</h2>
      <p id={`${id}-owed`}>{sentence}</p>
      <div className="promise-choices" role="group" aria-labelledby={`${id}-owed`}>
        {EXCUSES.map((e) => (
          <button
            key={e}
            type="button"
            aria-pressed={choice === e}
            onClick={() => {
              setChoice(choice === e ? null : e);
              setOwn('');
            }}
          >
            {e}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor={`${id}-own`}>{CHIP_TEXT.own}</label>
        <input
          id={`${id}-own`}
          maxLength={EXCUSE_MAX}
          value={own}
          onChange={(e) => {
            setOwn(e.target.value);
            if (e.target.value.trim()) setChoice(null);
          }}
        />
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void stop(own.trim() ? own : choice)}>
          {CHIP_TEXT.logIt}
        </button>
        <button type="button" disabled={busy} onClick={() => void stop(null)}>
          {CHIP_TEXT.noExcuse}
        </button>
        <button type="button" onClick={() => onDone(true)}>
          {CHIP_TEXT.keepWriting}
        </button>
      </div>
    </Modal>
  );
}
