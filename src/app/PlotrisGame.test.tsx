// Plotris, the game, as a dialog: start screen, play by keys and buttons, what is said, the best
// score, the loose ends and the owed time. The game's hooks into the promise are mocked here (they
// have their own tests in src/goals/plotris.test.ts); the fall runs on fake timers and a fake clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import PlotrisGame, { GAME_TEXT } from './PlotrisGame';
import { BEST_KEY } from '../plotris/best';
import { seededRng } from '../plotris/game';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const hooks = vi.hoisted(() => ({
  addOwedTime: vi.fn<(projectId: string, ms: number) => Promise<number | null>>(),
  plotrisHandicap: vi.fn<(projectId: string) => Promise<0 | 1 | 2 | 3>>(),
}));
vi.mock('../goals/plotris', () => hooks);

const zero = () => 0;
const PID = 'book-1';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10, 0, 0));
  hooks.addOwedTime.mockReset().mockResolvedValue(null);
  hooks.plotrisHandicap.mockReset().mockResolvedValue(0);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});

/** The dialog in a page that unmounts it on close, as the storyline board does. */
function Host({ rng = zero }: { rng?: () => number }) {
  const [open, setOpen] = useState(true);
  return open ? <PlotrisGame projectId={PID} onClose={() => setOpen(false)} rng={rng} /> : <p>closed</p>;
}

const settle = () => act(async () => {});
const isOver = () => !!dialog().querySelector('.plotris-big')?.textContent?.includes('got away');
const later = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** Time passing while a game runs, a step at a time, so each row's timer (and its beat of the owed clock) fires. */
async function play(ms: number) {
  for (let t = 0; t < ms; t += 100) await later(Math.min(100, ms - t));
}
const dialog = () => screen.getByRole('dialog', { name: 'Plotris, the game' });
const board = () => screen.getByRole('img', { name: 'Game board' });
const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });
const said = () => dialog().querySelector('[role="status"]')!.textContent;

async function started(rng?: () => number) {
  render(<Host rng={rng} />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Start' }));
  await settle();
}

/** The row and column of each square of the falling piece, from the board's classes. */
const cards = () =>
  [...board().children].flatMap((el, i) => (el.classList.contains('plotris-card') ? [[Math.floor(i / 8), i % 8]] : []));

describe('opening', () => {
  it('starts paused on a start screen: the title, one sentence, the keys and Start', async () => {
    render(<Host />);
    await settle();
    expect(dialog()).toBeVisible();
    expect(within(dialog()).getByRole('heading', { name: 'Plotris, the game' })).toBeVisible();
    expect(screen.getByText('Scene cards are falling. Fill a row to tie up a plot line.')).toBeVisible();
    for (const k of ['Left and Right arrows', 'Up arrow', 'Down arrow', 'Space', 'P', 'Escape']) expect(screen.getByText(k)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start' })).toHaveFocus();
    expect(screen.queryByRole('img', { name: 'Game board' })).toBeNull();
    expect(hooks.plotrisHandicap).toHaveBeenCalledWith(PID);
    // Nothing falls while it waits, and no time is counted.
    await later(10_000);
    expect(hooks.addOwedTime).not.toHaveBeenCalled();
    expect(screen.queryByText(GAME_TEXT.loose)).toBeNull();
  });

  it('Escape closes it', async () => {
    render(<Host />);
    await settle();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Start' }), { key: 'Escape' });
    expect(screen.getByText('closed')).toBeInTheDocument();
  });
});

describe('playing', () => {
  it('Start shows the board (one image, not 112 cells), Words and Lines tied up, the next piece, and the on-screen buttons', async () => {
    await started();
    expect(board()).toHaveFocus();
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(screen.getByText('Words: 0')).toBeVisible();
    expect(screen.getByText('Lines tied up: 0')).toBeVisible();
    expect(screen.getByText('Next')).toBeVisible();
    const pad = screen.getByRole('group', { name: 'Game controls' });
    expect(within(pad).getAllByRole('button').map((b) => b.textContent)).toEqual(['Left', 'Rotate', 'Right', 'Down', 'Drop', 'Pause']);
  });

  it('falls a row every 800 ms; the keys move, turn and drop', async () => {
    // With these numbers the first piece is the two, flat, in columns 3 and 4.
    await started();
    expect(cards()).toEqual([
      [0, 3],
      [0, 4],
    ]);
    await later(799);
    expect(cards()[0]).toEqual([0, 3]);
    await later(1);
    expect(cards()[0]).toEqual([1, 3]);
    key('ArrowLeft');
    expect(cards()[0]).toEqual([1, 2]);
    key('ArrowRight');
    key('ArrowRight');
    expect(cards()[0]).toEqual([1, 4]);
    key('ArrowUp');
    expect(cards()).toEqual([
      [1, 4],
      [2, 4],
    ]);
    key('ArrowDown');
    expect(cards()[0]).toEqual([2, 4]);
    fireEvent.keyUp(board(), { key: 'ArrowDown' });
    key(' ');
    // Landed at the bottom (10 rows down: 10 words), the next piece at the top.
    expect(screen.getByText('Words: 10')).toBeVisible();
    expect(cards()).toContainEqual([13, 4]);
    expect(cards()).toContainEqual([12, 4]);
  });

  it('holding Down drops a row every 50 ms until it is let go', async () => {
    await started();
    key('ArrowDown');
    expect(cards()[0]).toEqual([1, 3]);
    await later(50);
    expect(cards()[0]).toEqual([2, 3]);
    await later(50); // (one row per step: each row's wait starts once the row has been drawn)
    await later(50);
    expect(cards()[0]).toEqual([4, 3]);
    fireEvent.keyUp(board(), { key: 'ArrowDown' });
    await later(799);
    expect(cards()[0]).toEqual([4, 3]);
    await later(1);
    expect(cards()[0]).toEqual([5, 3]);
  });

  it('the on-screen buttons do what the keys do', async () => {
    await started();
    const pad = screen.getByRole('group', { name: 'Game controls' });
    fireEvent.click(within(pad).getByRole('button', { name: 'Left' }));
    expect(cards()[0]).toEqual([0, 2]);
    fireEvent.click(within(pad).getByRole('button', { name: 'Right' }));
    fireEvent.click(within(pad).getByRole('button', { name: 'Down' }));
    expect(cards()[0]).toEqual([1, 3]);
    fireEvent.click(within(pad).getByRole('button', { name: 'Rotate' }));
    expect(cards()).toEqual([
      [1, 3],
      [2, 3],
    ]);
    fireEvent.click(within(pad).getByRole('button', { name: 'Drop' }));
    expect(screen.getByText('Words: 11')).toBeVisible();
    fireEvent.click(within(pad).getByRole('button', { name: 'Pause' }));
    expect(screen.getByText('Paused')).toBeVisible();
    // While paused the same button says what it does.
    expect(within(pad).queryByRole('button', { name: 'Pause' })).toBeNull();
    fireEvent.click(within(pad).getByRole('button', { name: 'Resume' }));
    expect(within(pad).getByRole('button', { name: 'Pause' })).toBeVisible();
    expect(screen.queryByText('Paused')).toBeNull();
  });

  it('P pauses: nothing falls, the keys are listed, P (or Resume) goes on; the pause is said', async () => {
    await started();
    key('p');
    expect(screen.getByText('Paused')).toBeVisible();
    expect(screen.getByText('Up arrow')).toBeVisible();
    expect(said()).toBe('Paused.');
    await later(5000);
    expect(cards()[0]).toEqual([0, 3]);
    key('ArrowLeft');
    expect(cards()[0]).toEqual([0, 3]);
    key('P');
    expect(screen.queryByText('Paused')).toBeNull();
    expect(said()).toBe('');
    await later(800);
    expect(cards()[0]).toEqual([1, 3]);
    key('p');
    fireEvent.click(within(dialog().querySelector<HTMLElement>('.plotris-over-board')!).getByRole('button', { name: 'Resume' }));
    expect(board()).toHaveFocus();
  });

  it('a line tied up is said, with its words; moves are not', async () => {
    // One row of loose ends, its gaps in columns 0 and 1: the flat two fills them.
    hooks.plotrisHandicap.mockResolvedValue(1);
    await started();
    expect(dialog().querySelectorAll('.plotris-loose')).toHaveLength(6);
    key('ArrowLeft');
    key('ArrowLeft');
    key('ArrowLeft');
    expect(said()).toBe('');
    key(' ');
    expect(said()).toBe('Tied up 1 plot line. 100 words.');
    expect(screen.getByText('Words: 113')).toBeVisible();
    expect(screen.getByText('Lines tied up: 1')).toBeVisible();
    expect(dialog().querySelectorAll('.plotris-loose')).toHaveLength(0);
  });

  it('game over: the sentence, Play again and Back to the storylines; the best is kept on this device', async () => {
    await started();
    for (let i = 0; i < 40 && !isOver(); i++) key(' ');
    const over = screen.getByText(/^The plot got away from you\. [\d,]+ words\.$/, { selector: '.plotris-big' });
    const words = Number(/([\d,]+) words/.exec(over.textContent!)![1]!.replace(/,/g, ''));
    expect(said()).toBe(over.textContent);
    // Focus is on the sentence, not on Play again: a Space pressed right after the last drop presses nothing.
    expect(over).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Play again' })).not.toHaveFocus();
    expect(localStorage.getItem(BEST_KEY)).toBe(String(words));
    expect(screen.getByText(`Best on this device: ${words.toLocaleString('en-US')} words`)).toBeVisible();
    // Nothing moves any more.
    await later(5000);
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    await settle();
    expect(screen.getByText('Words: 0')).toBeVisible();
    expect(board()).toHaveFocus();
    for (let i = 0; i < 40 && !isOver(); i++) key(' ');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the storylines' }));
    expect(screen.getByText('closed')).toBeInTheDocument();
  });

  it('a best from before shows on the start screen; none shows nothing', async () => {
    localStorage.setItem(BEST_KEY, '1200');
    render(<Host />);
    await settle();
    expect(screen.getByText('Best on this device: 1,200 words')).toBeVisible();
    cleanup();
    localStorage.clear();
    render(<Host />);
    await settle();
    expect(screen.queryByText(/Best on this device/)).toBeNull();
  });

  it('a best that cannot be stored (private mode) does not stop the game', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    await started();
    for (let i = 0; i < 40 && !isOver(); i++) key(' ');
    expect(screen.getByRole('button', { name: 'Play again' })).toBeVisible();
    setItem.mockRestore();
  });
});

describe('keys wherever focus is in the dialog', () => {
  it('Space and Enter on Close close the dialog, as a button does; they do not drop', async () => {
    await started();
    const close = screen.getByRole('button', { name: 'Close' });
    close.focus();
    expect(fireEvent.keyDown(close, { key: ' ' })).toBe(true); // not taken by the game
    expect(fireEvent.keyUp(close, { key: ' ' })).toBe(true);
    expect(screen.getByText('Words: 0')).toBeVisible();
    expect(fireEvent.keyDown(close, { key: 'Enter' })).toBe(true);
  });

  it('at game over, Space on the sentence does not scroll the dialog and presses nothing', async () => {
    await started();
    for (let i = 0; i < 40 && !isOver(); i++) key(' ');
    const sentence = dialog().querySelector<HTMLElement>('[data-game-over]')!;
    expect(sentence).toHaveFocus();
    expect(fireEvent.keyDown(sentence, { key: ' ' })).toBe(false);
    expect(isOver()).toBe(true);
    // Enter, Tab and Escape keep their usual work.
    expect(fireEvent.keyDown(sentence, { key: 'Enter' })).toBe(true);
  });

  it('a click on text in the dialog leaves focus on the dialog: the keys still play', async () => {
    await started();
    dialog().focus();
    fireEvent.keyDown(dialog(), { key: 'ArrowLeft' });
    expect(cards()[0]).toEqual([0, 2]);
    fireEvent.keyDown(dialog(), { key: 'p' });
    expect(screen.getByText('Paused')).toBeVisible();
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(screen.getByText('closed')).toBeInTheDocument();
  });

  it('a press on the backdrop does not take focus out of the dialog', async () => {
    await started();
    const backdrop = dialog().parentElement!;
    expect(fireEvent.mouseDown(backdrop)).toBe(false);
    // A press inside the dialog is left alone.
    expect(fireEvent.mouseDown(screen.getByText('Words: 0'))).toBe(true);
  });
});

describe('loose ends', () => {
  it.each([1, 2, 3] as const)('level %i: that many rows of loose ends and one line saying so, with no number and no promise', async (n) => {
    hooks.plotrisHandicap.mockResolvedValue(n);
    render(<Host rng={Math.random} />);
    await settle(); // (fake timers: the mocked handicap resolves in this flush)
    expect(screen.getByText('Loose ends from this week are already on the board.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await settle();
    expect(dialog().querySelectorAll('.plotris-loose')).toHaveLength(6 * n);
    expect(dialog().textContent).not.toMatch(/promise/i);
  });

  it('level 0: no loose ends and no line', async () => {
    await started();
    expect(dialog().querySelectorAll('.plotris-loose')).toHaveLength(0);
    expect(screen.queryByText(GAME_TEXT.loose)).toBeNull();
  });
});

describe('time in the game', () => {
  it('counts only while running and hands each ms over once: on pause, on game over, on close', async () => {
    await started();
    await play(5000);
    key('p');
    expect(hooks.addOwedTime).toHaveBeenLastCalledWith(PID, 5000);
    await play(60_000); // paused: not counted
    key('p');
    await play(2000);
    fireEvent.keyDown(board(), { key: 'Escape' });
    expect(hooks.addOwedTime).toHaveBeenLastCalledWith(PID, 2000);
    expect(hooks.addOwedTime).toHaveBeenCalledTimes(2);
  });

  it('game over hands over the time; nothing counts after it', async () => {
    await started();
    await play(1600);
    for (let i = 0; i < 40 && !isOver(); i++) key(' ');
    expect(hooks.addOwedTime).toHaveBeenCalledTimes(1);
    expect(hooks.addOwedTime).toHaveBeenLastCalledWith(PID, 1600);
    await play(30_000);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the storylines' }));
    expect(hooks.addOwedTime).toHaveBeenCalledTimes(1);
  });

  it('a hidden page pauses the game and stops the count; pagehide and a lost window focus pause it too', async () => {
    await started();
    await play(3000);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(hooks.addOwedTime).toHaveBeenLastCalledWith(PID, 3000);
    expect(screen.getByText('Paused')).toBeVisible();
    await play(20_000);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    key('p');
    await play(1000);
    act(() => void window.dispatchEvent(new Event('pagehide')));
    expect(hooks.addOwedTime).toHaveBeenLastCalledWith(PID, 1000);
    key('p');
    await play(500);
    act(() => void window.dispatchEvent(new Event('blur')));
    expect(hooks.addOwedTime).toHaveBeenLastCalledWith(PID, 500);
    expect(screen.getByText('Paused')).toBeVisible();
    expect(hooks.addOwedTime).toHaveBeenCalledTimes(3);
  });

  it('a jump of the clock (a machine asleep without a hidden event) adds at most 2 s a beat', async () => {
    await started();
    await play(1000);
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000); // two hours, no event
    await play(800);
    key('p');
    const handed = hooks.addOwedTime.mock.calls.reduce((n, [, ms]) => n + ms, 0);
    expect(handed).toBeGreaterThanOrEqual(1800);
    expect(handed).toBeLessThanOrEqual(1800 + 2000);
  });

  it('quick play is counted in full: a Space every 700 ms for 6 s hands over about 6 s', async () => {
    // The pieces are spread left, middle and right so nine drops do not end the game.
    await started(seededRng(11));
    for (let t = 0, n = 0; t < 6000; t += 700, n++) {
      await play(700);
      for (let i = 0; i < 4; i++) key(n % 3 === 0 ? 'ArrowLeft' : n % 3 === 1 ? 'ArrowRight' : 'Shift');
      key(' ');
      expect(isOver()).toBe(false);
    }
    key('p');
    const handed = hooks.addOwedTime.mock.calls.reduce((n, [, ms]) => n + ms, 0);
    expect(handed).toBeGreaterThanOrEqual(6000);
    expect(handed).toBeLessThanOrEqual(6400);
  });

  it('a promise of words only gains no time: nothing is said about time', async () => {
    hooks.addOwedTime.mockResolvedValue(0);
    await started();
    await play(1000);
    key('p');
    await settle();
    expect(hooks.addOwedTime).toHaveBeenCalled();
    expect(screen.queryByText(/today’s promise/)).toBeNull();
  });

  it('with an open promise the time is said to be added to it; without one nothing is said about it', async () => {
    await started();
    await play(1000);
    key('p');
    await settle();
    expect(screen.queryByText(/today’s promise/)).toBeNull();
    hooks.addOwedTime.mockResolvedValue(61_000);
    key('p');
    await play(1000);
    key('p');
    await settle();
    expect(screen.getByText('Time in here is added to today’s promise.')).toBeVisible();
  });
});

describe('the board size in CSS', () => {
  it('the vh form is the plain declaration; the dvh form only under @supports (a custom property never falls back)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
    const lines = css.split('\n').filter((l) => l.includes('--plotris-cell:'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('100vh');
    const dvh = css.indexOf('100dvh - 330px');
    const supports = css.lastIndexOf('@supports (height: 1dvh) {', dvh);
    expect(supports).toBeGreaterThan(-1);
    expect(css.slice(supports, dvh)).not.toContain('}');
  });
});
