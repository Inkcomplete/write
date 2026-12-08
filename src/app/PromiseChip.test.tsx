// Step 10, T7 (preflight F6, F37, sections F and H): the promise on screen. The chip on its own,
// over the real store and a fake clock: making a promise, the countdown that runs only while the
// writer types, kept and overtime (each said once in a polite live region), stopping early with an
// excuse. Nothing opens by itself; everything follows a click or a key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import PromiseChip from './PromiseChip';
import { countedEdit } from '../goals/counter';
import { setWordictPrefs, usePrefs } from '../goals/prefs';
import { currentPromise, promiseSettled, usePromise } from '../goals/usePromise';
import { freshStore } from './testing';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;
let seq = 0;
const S = 1000;
const state = () => usePromise.getState();
const current = () => currentPromise(state());

/** An edit in the book now, as the editor sends it: `words` net words. */
const edit = (words = 0) => act(() => countedEdit(pid, 'scene1', 100, 100 + words, ++seq));
/** Moves the fake clock, running the timers due (the chip's tick among them). */
const pass = async (ms: number) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await act(() => promiseSettled());
};
/** A key every second for `seconds`. */
const typeFor = async (seconds: number, words = 0) => {
  for (let i = 0; i < seconds; i++) {
    await pass(S);
    edit(words);
  }
};

const chip = () => document.querySelector<HTMLButtonElement>('.promise-chip-button')!;
const chipText = () => chip().textContent;
const said = () => document.querySelector('.promise-chip [role="status"]')!.textContent;
const dialog = (name: string) => within(screen.getByRole('dialog', { name }));
const click = (el: HTMLElement) => act(() => fireEvent.click(el));
const typeInto = (el: HTMLElement, value: string) => act(() => fireEvent.change(el, { target: { value } }));

const onDone = vi.fn();

async function mount() {
  await act(() => state().load(pid));
  render(<PromiseChip projectId={pid} onDone={onDone} />);
}

async function promise(minutes: string, words = '', every = false) {
  click(screen.getByRole('button', { name: 'Make a promise' }));
  const d = dialog('A promise');
  typeInto(d.getByLabelText('Time'), minutes);
  typeInto(d.getByLabelText('Words'), words);
  if (every) click(d.getByLabelText('Promise the same every day'));
  click(d.getByRole('button', { name: 'Promise' }));
  await act(() => promiseSettled());
}

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(2026, 11, 8, 10, 0, 0));
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  onDone.mockReset();
});

afterEach(async () => {
  cleanup();
  if (state().projectId) state().close(state().projectId!);
  await promiseSettled();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

describe('making a promise', () => {
  it('the chip reads `Make a promise`; it opens `A promise` with its sentence, fields and buttons, and nothing else opens', async () => {
    await mount();
    expect(screen.queryByRole('dialog')).toBeNull();
    click(screen.getByRole('button', { name: 'Make a promise' }));
    const d = dialog('A promise');
    expect(d.getByRole('heading', { name: 'A promise' })).toBeVisible();
    expect(d.getByText('Say how long you will write, how many words, or both. The clock runs only while you type in the book.')).toBeVisible();
    const time = d.getByLabelText('Time');
    expect(time).toHaveFocus();
    expect(time).toHaveAccessibleDescription('From 1 to 480.');
    expect(d.getByText('minutes')).toBeVisible();
    expect(d.getByLabelText('Words')).toHaveAccessibleDescription('Leave either one empty.');
    expect(d.getByText('words')).toBeVisible();
    expect(d.getByLabelText('Promise the same every day')).not.toBeChecked();
    expect(d.getByRole('button', { name: 'Promise' })).toBeVisible();
    // Cancel: nothing made, focus back on the chip.
    click(d.getByRole('button', { name: 'Cancel' }));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chip()).toHaveFocus();
    expect(state().rows).toEqual([]);
  });

  it('says what is wrong, at the field, and makes nothing', async () => {
    await mount();
    click(screen.getByRole('button', { name: 'Make a promise' }));
    let d = dialog('A promise');
    click(d.getByRole('button', { name: 'Promise' }));
    expect(d.getByText('Promise a time, a number of words, or both.')).toBeVisible();
    typeInto(d.getByLabelText('Time'), '481');
    click(d.getByRole('button', { name: 'Promise' }));
    expect(d.getByLabelText('Time')).toHaveAttribute('aria-invalid', 'true');
    expect(d.getByLabelText('Time')).toHaveAccessibleDescription('From 1 to 480. Enter a whole number from 1 to 480, or leave it empty.');
    expect(d.getByLabelText('Time')).toHaveFocus();
    typeInto(d.getByLabelText('Time'), '');
    typeInto(d.getByLabelText('Words'), 'ten');
    click(d.getByRole('button', { name: 'Promise' }));
    expect(d.getByLabelText('Words')).toHaveAccessibleDescription('Leave either one empty. Enter a whole number of words, or leave it empty.');
    expect(d.getByLabelText('Words')).toHaveFocus();
    typeInto(d.getByLabelText('Time'), '1.5');
    typeInto(d.getByLabelText('Words'), '');
    click(d.getByRole('button', { name: 'Promise' }));
    d = dialog('A promise');
    expect(d.getByText('Enter a whole number from 1 to 480, or leave it empty.')).toBeVisible();
    expect(state().rows).toEqual([]);
  });

  it('Promise makes today’s promise (and, with the box, the standing one); focus goes back to the text', async () => {
    await mount();
    await promise('25', '1,500', true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current()).toMatchObject({ minutes: 25, words: 1500, state: 'open' });
    expect(state().standing).toMatchObject({ minutes: 25, words: 1500 });
    expect(onDone).toHaveBeenCalled();
    // Not typing yet: the clock stands.
    expect(chipText()).toBe('Promise: Paused at 0:25:00. It runs when you type.');
    expect(chip()).toHaveAccessibleName('Promise: Paused at 0:25:00. It runs when you type.');
  });

  it('is not offered while this device does not count; a promise already made still shows', async () => {
    setWordictPrefs({ count: false });
    await mount();
    expect(screen.queryByRole('button', { name: 'Make a promise' })).toBeNull();
    expect(document.querySelector('.promise-chip')).toBeNull();
    cleanup();
    setWordictPrefs({ count: true });
    await mount();
    await promise('10');
    act(() => setWordictPrefs({ count: false }));
    expect(chipText()).toBe('Promise: Paused at 0:10:00. It runs when you type.');
    click(chip());
    expect(screen.queryByRole('button', { name: 'Make a promise' })).toBeNull();
  });
});

describe('the clock on the chip', () => {
  it('counts down while the writer types, moves between keys, and stands still a minute after the last', async () => {
    await mount();
    await promise('25');
    // Ten keys a second apart: nine seconds typed (the first key starts the clock).
    await typeFor(10);
    expect(chipText()).toBe('Promise: You can pause in: 0:24:51');
    // No key for three seconds: the countdown still moves.
    await pass(3 * S);
    expect(chipText()).toBe('Promise: You can pause in: 0:24:48');
    // A minute after the last key it stands still (that minute counted).
    await pass(60 * S);
    expect(chipText()).toBe('Promise: Paused at 0:23:51. It runs when you type.');
    await pass(60 * S);
    expect(chipText()).toBe('Promise: Paused at 0:23:51. It runs when you type.');
    edit();
    expect(chipText()).toBe('Promise: You can pause in: 0:23:51');
    expect(said()).toBe('');
  });

  it('runs no tick while the page is hidden', async () => {
    await mount();
    await promise('25');
    await typeFor(5);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    const shown = chipText();
    await pass(3 * S);
    expect(chipText()).toBe(shown);
    visibility.mockReturnValue('visible');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await pass(S);
    expect(chipText()).toBe('Promise: You can pause in: 0:24:52');
  });

  it('words: `<n> words to go`, both together, and `Time served. <n> words to go.`', async () => {
    await mount();
    await promise('', '50');
    expect(chipText()).toBe('Promise: 50 words to go');
    edit(3);
    expect(chipText()).toBe('Promise: 47 words to go');
    cleanup();
    await act(() => state().stopEarly(null));
    await mount();
    click(chip());
    click(screen.getByRole('button', { name: 'Make a promise' }));
    const d = dialog('A promise');
    typeInto(d.getByLabelText('Time'), '1');
    typeInto(d.getByLabelText('Words'), '20');
    click(d.getByRole('button', { name: 'Promise' }));
    await act(() => promiseSettled());
    await typeFor(10, 1);
    expect(chipText()).toBe('Promise: You can pause in: 0:00:51 · 10 words to go');
    await typeFor(51);
    expect(chipText()).toBe('Promise: Time served. 10 words to go.');
  });

  it('kept: the sentence on the chip and once in the polite live region; typing on is unpaid overtime, said once', async () => {
    await mount();
    await promise('1');
    const region = document.querySelector('.promise-chip [role="status"]')!;
    expect(region).toHaveAttribute('aria-live', 'polite');
    await typeFor(30);
    expect(said()).toBe('');
    await typeFor(31);
    expect(current()!.state).toBe('kept');
    expect(chipText()).toBe('Promise: Promise kept. You may now procrastinate with a clear conscience.');
    expect(said()).toBe('Promise kept. You may now procrastinate with a clear conscience.');
    // Typing on in the same stretch: the kept sentence stays for ten seconds, so it can be read…
    await typeFor(9);
    expect(chipText()).toBe('Promise: Promise kept. You may now procrastinate with a clear conscience.');
    expect(chip().querySelector('svg')).toHaveAttribute('data-icon', 'kept');
    // …then overtime shows, counted from the line, and is not said on top of the kept sentence.
    await typeFor(1);
    expect(chipText()).toBe('Promise: Unpaid overtime: 00:00:10');
    expect(said()).toBe('Promise kept. You may now procrastinate with a clear conscience.');
    // A pause: back to the kept sentence, not said again.
    await pass(70 * S);
    expect(chipText()).toBe('Promise: Promise kept. You may now procrastinate with a clear conscience.');
    // Back to typing after the pause: overtime begins, said once.
    await typeFor(2);
    expect(chipText()).toBe('Promise: Unpaid overtime: 00:01:11');
    expect(said()).toBe('Unpaid overtime: 00:01:10');
    await pass(70 * S);
    await typeFor(2);
    expect(said()).toBe('Unpaid overtime: 00:01:10');
  });

  it('kept by the pause itself, with nothing else happening: the sentence, said once; no dialog, no focus change', async () => {
    await mount();
    await promise('1');
    await typeFor(30);
    const before = document.activeElement;
    await pass(31 * S);
    expect(chipText()).toBe('Promise: Promise kept. You may now procrastinate with a clear conscience.');
    expect(said()).toBe('Promise kept. You may now procrastinate with a clear conscience.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  it('a chip that opens on a promise already kept says nothing', async () => {
    await mount();
    await promise('1');
    await typeFor(72);
    cleanup();
    render(<PromiseChip projectId={pid} onDone={onDone} />);
    expect(chipText()).toBe('Promise: Unpaid overtime: 00:00:11');
    expect(said()).toBe('');
  });

  it('shows the state with an icon as well as words, never by colour alone', async () => {
    await mount();
    await promise('1');
    expect(chip().querySelector('svg')).toHaveAttribute('data-icon', 'paused');
    await typeFor(5);
    expect(chip().querySelector('svg')).toHaveAttribute('data-icon', 'running');
    await typeFor(60);
    expect(chip().querySelector('svg')).toHaveAttribute('data-icon', 'kept');
    expect(chip().querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('the popover while a promise runs', () => {
  it('says what was promised, with `Stop early…` and `Close`; Close gives the text back, Escape the chip', async () => {
    await mount();
    await promise('150', '500');
    expect(chip()).toHaveAttribute('aria-expanded', 'false');
    click(chip());
    expect(chip()).toHaveAttribute('aria-expanded', 'true');
    const pop = within(screen.getByRole('dialog', { name: 'You promised 2 h 30 min and 500 words today.' }));
    expect(pop.getByText('You promised 2 h 30 min and 500 words today.')).toBeVisible();
    // The chip's whole sentence, for a chip cut short on a narrow screen.
    expect(pop.getByText('Paused at 2:30:00. It runs when you type.')).toBeVisible();
    expect(pop.getByRole('button', { name: 'Stop early…' })).toHaveFocus();
    expect(pop.queryByRole('button', { name: 'Make a promise' })).toBeNull();
    onDone.mockReset();
    click(pop.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onDone).toHaveBeenCalled();
    click(chip());
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chip()).toHaveFocus();
  });

  it('a failed write is said there: `Could not save the promise on this device.`', async () => {
    await mount();
    await promise('10');
    act(() => usePromise.setState({ failed: true }));
    click(chip());
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save the promise on this device.');
  });

  it('after a kept promise it offers a new one', async () => {
    await mount();
    await promise('1');
    await typeFor(62);
    click(chip());
    const pop = within(screen.getByRole('dialog', { name: 'You promised 1 minute today.' }));
    expect(pop.queryByRole('button', { name: 'Stop early…' })).toBeNull();
    click(pop.getByRole('button', { name: 'Make a promise' }));
    expect(screen.getByRole('dialog', { name: 'A promise' })).toBeVisible();
  });
});

describe('Stopping early', () => {
  async function stopping(minutes = '25', words = '') {
    await mount();
    await promise(minutes, words);
    await typeFor(10, words ? 1 : 0);
    click(chip());
    click(screen.getByRole('button', { name: 'Stop early…' }));
    return dialog('Stopping early');
  }

  it('says what is still owed and offers three excuses, their own, and three ways out', async () => {
    const d = await stopping();
    expect(d.getByRole('heading', { name: 'Stopping early' })).toBeVisible();
    expect(d.getByText('0:24:51 still owed. An excuse, for the record?')).toBeVisible();
    expect(d.getAllByRole('button', { pressed: false }).map((b) => b.textContent)).toEqual(['Research', 'The cat', 'Needed a snack']);
    expect(d.getByLabelText('Or your own')).toHaveAttribute('maxlength', '120');
    expect(d.getByRole('button', { name: 'Log it and stop' })).toBeVisible();
    expect(d.getByRole('button', { name: 'Stop without an excuse' })).toBeVisible();
    expect(d.getByRole('button', { name: 'Keep writing' })).toBeVisible();
  });

  it('words and both: `<n> words still owed.` and `<h:mm:ss> and <n> words still owed.`', async () => {
    let d = await stopping('', '40');
    expect(d.getByText('30 words still owed. An excuse, for the record?')).toBeVisible();
    click(d.getByRole('button', { name: 'Keep writing' }));
    cleanup();
    await act(() => state().stopEarly(null));
    await act(() => state().make(10, 40, false));
    await mount();
    await typeFor(10, 1);
    click(chip());
    click(screen.getByRole('button', { name: 'Stop early…' }));
    d = dialog('Stopping early');
    expect(d.getByText('0:09:51 and 30 words still owed. An excuse, for the record?')).toBeVisible();
  });

  it('Log it and stop with `The cat`: the chip says it is on file, the log has it, the text gets the focus', async () => {
    const d = await stopping();
    const cat = d.getByRole('button', { name: 'The cat' });
    click(cat);
    expect(cat).toHaveAttribute('aria-pressed', 'true');
    onDone.mockReset();
    click(d.getByRole('button', { name: 'Log it and stop' }));
    await act(() => promiseSettled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(chipText()).toBe('Promise: Stopped early. On file: “The cat”.');
    expect(current()).toMatchObject({ state: 'broken', excuse: 'The cat' });
    expect(await store.wordict.promises.get(current()!.id)).toMatchObject({ state: 'broken', excuse: 'The cat' });
    expect(onDone).toHaveBeenCalled();
    expect(said()).toBe('');
  });

  it('their own excuse wins over a choice; choosing again clears their own', async () => {
    const d = await stopping();
    click(d.getByRole('button', { name: 'Research' }));
    typeInto(d.getByLabelText('Or your own'), '  The plot fell over  ');
    expect(d.getByRole('button', { name: 'Research' })).toHaveAttribute('aria-pressed', 'false');
    click(d.getByRole('button', { name: 'Log it and stop' }));
    await act(() => promiseSettled());
    expect(chipText()).toBe('Promise: Stopped early. On file: “The plot fell over”.');
  });

  it('Stop without an excuse; Keep writing and Escape change nothing', async () => {
    let d = await stopping();
    click(d.getByRole('button', { name: 'Keep writing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current()!.state).toBe('open');
    click(chip());
    click(screen.getByRole('button', { name: 'Stop early…' }));
    d = dialog('Stopping early');
    act(() => void fireEvent.keyDown(d.getByRole('button', { name: 'Keep writing' }), { key: 'Escape' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current()!.state).toBe('open');
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(chip()).toHaveFocus();
    click(chip());
    click(screen.getByRole('button', { name: 'Stop early…' }));
    click(dialog('Stopping early').getByRole('button', { name: 'Stop without an excuse' }));
    await act(() => promiseSettled());
    expect(chipText()).toBe('Promise: Stopped early. No excuse given.');
    expect(current()).toMatchObject({ state: 'broken', excuse: null });
  });
});
