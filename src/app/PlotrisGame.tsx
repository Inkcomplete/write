// Plotris, the game: the hidden easter egg opened from the storyline board's heading (decisions/plotris-game.md).
// An original falling-cards game: the board comes loose, scene cards fall, a full row is a plot
// line tied up. Loaded only when opened (React.lazy in usePlotrisGame). Nothing here touches the book,
// its files, storage or sync; the only thing kept is the best score on this device. Time spent
// playing is handed to addOwedTime, which adds it to today's open promise, if there is one.
//
// One timer drives the fall (setTimeout, so fake timers and Playwright's clock move it). Time is
// counted from Date.now while the game runs: not paused, not over, the page visible.
import { useCallback, useEffect, useId, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import Modal from './Modal';
import { formatWords } from './format';
import { COLS, ROWS, SOFT_DROP_MS, cellsOf, fallInterval, hardDrop, lineScore, move, rotate, softDrop, start, tick, type Game, type Rng, type Square } from '../plotris/game';
import { PIECES } from '../plotris/pieces';
import { OwedClock } from '../plotris/owed';
import { readBest, saveBest } from '../plotris/best';
import { addOwedTime, plotrisHandicap } from '../goals/plotris';
import { holdPlaceTime } from '../goals/placeTime';

export const GAME_TEXT = {
  title: 'Plotris, the game',
  intro: 'Scene cards are falling. Fill a row to tie up a plot line.',
  start: 'Start',
  close: 'Close',
  paused: 'Paused',
  resume: 'Resume',
  next: 'Next',
  board: 'Game board',
  controls: 'Game controls',
  playAgain: 'Play again',
  back: 'Back to the storylines',
  loose: 'Loose ends from this week are already on the board.',
  owed: 'Time in here is added to today’s promise.',
} as const;

/** The keys, as listed on the start and pause screens. */
export const KEYS: readonly (readonly [string, string])[] = [
  ['Left and Right arrows', 'move'],
  ['Up arrow', 'turn'],
  ['Down arrow', 'drop faster while held'],
  ['Space', 'drop'],
  ['P', 'pause or go on'],
  ['Escape', 'close'],
];

const number = (n: number) => n.toLocaleString('en-US');
export const overText = (score: number) => `The plot got away from you. ${formatWords(score)}.`;
export const tiedText = (n: number) => `Tied up ${n} plot ${n === 1 ? 'line' : 'lines'}. ${formatWords(lineScore(n))}.`;
const bestText = (best: number) => `Best on this device: ${formatWords(best)}`;

type Status = 'start' | 'running' | 'paused';

function Keys() {
  return (
    <dl className="plotris-keys">
      {KEYS.map(([k, what]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The board as squares: the landed cards and the falling piece. */
function squares(g: Game): Square[][] {
  const rows = g.board.map((r) => [...r]);
  if (g.piece) for (const [r, c] of cellsOf(g.piece)) if (r >= 0) rows[r]![c] = g.piece.colour;
  return rows;
}

const squareClass = (s: Square) => (s === null ? 'plotris-sq' : `plotris-sq plotris-card plotris-${s}`);

export default function PlotrisGame({ projectId, onClose, rng = Math.random }: { projectId: string; onClose(): void; rng?: Rng }) {
  const titleId = useId();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const game = useRef<Game | null>(null);
  const [status, setStatus] = useState<Status>('start');
  const [handicap, setHandicap] = useState<0 | 1 | 2 | 3>(0);
  const handicapLoaded = useRef<Promise<0 | 1 | 2 | 3>>(null!);
  const [best, setBest] = useState<number | null>(() => readBest());
  const [owedShown, setOwedShown] = useState(false);
  const [said, setSaid] = useState('');
  /** Says `text` in the live region; the same sentence twice in a row is said again (a no-break space tells them apart). */
  const say = useCallback((text: string) => setSaid((before) => (text && before === text ? `${text}\u00a0` : text)), []);
  const [soft, setSoft] = useState(false);
  /** Moves the fall timer on: each row fallen or piece dropped starts a fresh wait. */
  const [steps, step] = useReducer((n: number) => n + 1, 0);
  const clock = useRef(new OwedClock());
  const mounted = useRef(true);
  const board = useRef<HTMLDivElement>(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  /** What the clock has counted goes to today's promise; each ms once. */
  const handOver = useCallback(() => {
    clock.current.stop(Date.now());
    const ms = clock.current.take(Date.now());
    if (ms <= 0) return;
    void addOwedTime(projectId, ms).then((owed) => {
      if (owed !== null && owed > 0 && mounted.current) setOwedShown(true); // time was added (not to a words-only promise)
    });
  }, [projectId]);

  // While the dialog is open the storyline board's time-by-place recorder credits nothing (the game's
  // time goes to `game` through addOwedTime). Closing, by any way, hands the time over.
  useEffect(() => {
    mounted.current = true;
    const release = holdPlaceTime();
    handicapLoaded.current = plotrisHandicap(projectId);
    void handicapLoaded.current.then((n) => mounted.current && setHandicap(n));
    return () => {
      mounted.current = false;
      release();
      handOver();
    };
  }, [projectId, handOver]);

  const pause = useCallback(() => {
    if (statusRef.current !== 'running' || game.current?.over) return;
    handOver();
    setSoft(false);
    setStatus('paused');
    say(GAME_TEXT.paused + '.');
  }, [handOver, say]);

  const resume = () => {
    if (status !== 'paused') return;
    clock.current.run(Date.now());
    setStatus('running');
    setSaid('');
    board.current?.focus();
  };

  /** Applies a rule to the game: says what is said, ends the game when it ends. */
  const apply = useCallback(
    (rule: (g: Game) => Game) => {
      const before = game.current;
      if (!before || before.over || statusRef.current !== 'running') return;
      // Every input is a beat of the played-time clock, so quick play never starves it.
      clock.current.beat(Date.now());
      const after = rule(before);
      if (after === before) return;
      game.current = after;
      if (after.over) {
        handOver();
        setSoft(false);
        setBest(saveBest(after.score));
        say(overText(after.score));
      } else if (after.cleared > 0) say(tiedText(after.cleared));
      redraw();
    },
    [handOver, say],
  );

  const begin = () => {
    void handicapLoaded.current.then((n) => {
      if (!mounted.current) return;
      game.current = start(n, rng);
      clock.current.run(Date.now());
      setSaid('');
      setSoft(false);
      setStatus('running');
      step();
      redraw();
    });
  };

  const over = game.current?.over ?? false;
  const delay = soft ? SOFT_DROP_MS : fallInterval(game.current?.lines ?? 0);

  // The fall: one timer, a row each `delay`.
  useEffect(() => {
    if (status !== 'running' || over) return;
    // Each (re)start of the timer and each row is a beat of the played-time clock (at most 2 s each).
    clock.current.beat(Date.now());
    const t = setTimeout(() => {
      apply((g) => tick(g, rng));
      step();
    }, delay);
    return () => clearTimeout(t);
  }, [status, over, delay, steps, apply, rng]);

  // Focus on the board once a game starts; on Play again once it ends.
  useEffect(() => {
    if (status === 'running' && !over) board.current?.focus();
    // At the end, the sentence takes focus (it is read), not Play again: the next Space of a run of
    // drops must not start a new game before the end can be read.
    if (over) document.querySelector<HTMLElement>('[data-game-over]')?.focus();
  }, [status, over]);

  // The game pauses itself when the page is hidden, is left, or the window loses focus.
  useEffect(() => {
    const onHidden = () => document.visibilityState === 'hidden' && pause();
    window.addEventListener('blur', pause);
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('blur', pause);
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [pause]);

  const left = () => apply((g) => move(g, -1));
  const right = () => apply((g) => move(g, 1));
  const turn = () => apply(rotate);
  const down = () => apply((g) => softDrop(g, rng));
  const drop = () => {
    apply((g) => hardDrop(g, rng));
    step();
  };
  const togglePause = () => (status === 'running' ? pause() : resume());

  /** Space on the Close button closes, as a button does: the game does not take it. */
  const isCloseSpace = (e: KeyboardEvent) => e.key === ' ' && (e.target as Element).matches?.('[data-close]');
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || status === 'start' || isCloseSpace(e)) return;
    if (over) {
      // Space on the end sentence would scroll the dialog; on a button it still presses it.
      if (e.key === ' ' && !(e.target as Element).closest?.('button')) e.preventDefault();
      return;
    }
    const k = e.key;
    if (k === 'p' || k === 'P') {
      e.preventDefault();
      if (!e.repeat) togglePause();
      return;
    }
    if (status !== 'running') return;
    const act: Record<string, () => void> = {
      ArrowLeft: left,
      ArrowRight: right,
      ArrowUp: turn,
      ' ': () => !e.repeat && drop(),
      ArrowDown: () => {
        if (e.repeat) return;
        down();
        setSoft(true);
      },
    };
    const run = act[k];
    if (!run) return;
    e.preventDefault();
    run();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') setSoft(false);
    // A Space that dropped a piece never also presses the button it is on.
    if (e.key === ' ' && status === 'running' && !over && !isCloseSpace(e)) e.preventDefault();
  };

  const g = game.current;
  const shown = g ? squares(g) : [];
  const next = g ? PIECES[g.next.kind] : null;

  return (
    <Modal
      labelledBy={titleId}
      onClose={onClose}
      className="dialog plotris-dialog scroll-dialog"
      initialFocus="[data-start]"
      onKeys={{ down: onKeyDown, up: onKeyUp }}
      keepFocusOnBackdrop
    >
      <div className="dialog-head">
        <h2 id={titleId}>{GAME_TEXT.title}</h2>
        <button type="button" className="dialog-close" data-close onClick={onClose}>
          {GAME_TEXT.close}
        </button>
      </div>
      <div className="dialog-body plotris">
        {status === 'start' || !g ? (
          <div className="plotris-start">
            <p>{GAME_TEXT.intro}</p>
            <Keys />
            <div className="dialog-actions">
              <button type="button" className="btn-primary" data-start onClick={begin}>
                {GAME_TEXT.start}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="plotris-play">
              <div className="plotris-well">
                <div ref={board} className="plotris-board" role="img" aria-label={GAME_TEXT.board} tabIndex={0} style={{ gridTemplateColumns: `repeat(${COLS}, var(--plotris-cell))`, gridTemplateRows: `repeat(${ROWS}, var(--plotris-cell))` }}>
                  {shown.flatMap((row, r) => row.map((s, c) => <span key={`${r}-${c}`} className={squareClass(s)} />))}
                </div>
                {status === 'paused' && !over && (
                  <div className="plotris-over-board">
                    <p className="plotris-big">{GAME_TEXT.paused}</p>
                    <Keys />
                    <button type="button" className="btn-primary" onClick={resume}>
                      {GAME_TEXT.resume}
                    </button>
                  </div>
                )}
                {over && (
                  <div className="plotris-over-board">
                    <p className="plotris-big" data-game-over tabIndex={-1}>
                      {overText(g.score)}
                    </p>
                    <button type="button" className="btn-primary" onClick={begin}>
                      {GAME_TEXT.playAgain}
                    </button>
                    <button type="button" onClick={onClose}>
                      {GAME_TEXT.back}
                    </button>
                  </div>
                )}
              </div>
              <div className="plotris-side">
                {!over && <p className="plotris-label">{GAME_TEXT.next}</p>}
                {next && !over && (
                  <div className="plotris-next" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${next.w}, var(--plotris-mini))`, gridTemplateRows: `repeat(${next.h}, var(--plotris-mini))` }}>
                    {Array.from({ length: next.h * next.w }, (_, i) => {
                      const filled = next.cells.some(([r, c]) => r * next.w + c === i);
                      return <span key={i} className={filled ? squareClass(g.next.colour) : 'plotris-gap'} />;
                    })}
                  </div>
                )}
                <p className="plotris-score">Words: {number(g.score)}</p>
                <p className="plotris-score">Lines tied up: {number(g.lines)}</p>
              </div>
            </div>
            <div className="plotris-pad" role="group" aria-label={GAME_TEXT.controls}>
              <button type="button" onClick={left}>Left</button>
              <button type="button" onClick={turn}>Rotate</button>
              <button type="button" onClick={right}>Right</button>
              <button type="button" onClick={down}>Down</button>
              <button type="button" onClick={drop}>Drop</button>
              <button type="button" onClick={togglePause} disabled={over}>
                {status === 'paused' ? GAME_TEXT.resume : 'Pause'}
              </button>
            </div>
          </>
        )}
        {best !== null && <p className="plotris-note">{bestText(best)}</p>}
        {handicap > 0 && <p className="plotris-note">{GAME_TEXT.loose}</p>}
        {owedShown && <p className="plotris-note">{GAME_TEXT.owed}</p>}
        <p role="status" className="sr-only">
          {said}
        </p>
      </div>
    </Modal>
  );
}
