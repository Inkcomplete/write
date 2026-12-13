// Step 10, T5 group 2 (preflight F5, F20, F21, F22, F37, sections F, H and I): the Wordict page's
// `Un-progress` (the six numbers) and `The promise` (the standing promise, the excuses, the days that
// got away, the log's removal and clearing).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { progressHref } from './router';
import { hoursMinutes, unProgressItems } from './UnProgress';
import { gotAwaySentence } from './PromiseLog';
import { countsSettled } from '../goals/counter';
import { addDays, localDay } from '../goals/days';
import { goalsOf } from '../goals/goals';
import { usePrefs } from '../goals/prefs';
import { makePromise } from '../goals/promise';
import { serializeStats, type StatsFile } from '../goals/stats';
import { promiseSettled, usePromise } from '../goals/usePromise';
import { useProgress } from '../goals/useProgress';
import { standingKey, type PromiseRow } from '../goals/wordictDb';
import type { ProjectStore } from '../store/projectStore';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

let store: ProjectStore;
let pid: string;
const today = () => localDay(new Date());
const OTHER = 'devaaaaaaaaa';

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await addScene(store, pid, null, 'High tide', 'The tide rose.');
  requestSync.mockReset();
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  await countsSettled();
  await promiseSettled();
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

async function otherDevice(days: Record<number, [number, number]>) {
  const file: StatsFile = { formatVersion: 1, device: OTHER, days: {} };
  for (const [back, [added, removed]] of Object.entries(days)) file.days[addDays(today(), -Number(back))] = { added, removed };
  await store.writeRawFile(pid, `stats/${OTHER}.json`, serializeStats(file));
}

const page = () => within(screen.getByRole('region', { name: 'Wordict progress' }));
const section = (name: string) => within(page().getByRole('region', { name }));

async function openPage() {
  openApp(progressHref(pid));
  await screen.findByRole('heading', { level: 1, name: 'Wordict progress' });
  // The records are read once the book is held: wait for that read to land.
  await waitFor(() => expect(useProgress.getState().projectId).toBe(pid));
  await act(() => useProgress.getState().refresh(pid));
}

/** The six items as the page shows them: [name, figure, line]. */
const items = () =>
  section('Un-progress')
    .getAllByRole('listitem')
    .map((li) => [...li.querySelectorAll('h3, p')].map((e) => e.textContent));

describe('Un-progress, on the page', () => {
  it('with nothing counted, no goals and nothing in Sideworld or timed', async () => {
    await openPage();
    await waitFor(() => expect(items()[4]![1]).not.toBe('…'));
    expect(items()).toEqual([
      ['Days since last sentence', '—', 'Nothing counted yet.'],
      ['Lore-to-story ratio', '—', 'No words in Sideworld. Suspiciously disciplined.'],
      ['Projected finish date', '—', 'Set a target to get a date.'],
      [
        'Darlings killed',
        '0 words',
        'Words taken out, edit by edit, since counting began. Cutting a paragraph and pasting it elsewhere counts as a killing.',
      ],
      ['Procrastinote time', '—', 'Nothing timed yet.'],
      ['Word debt', '—', 'No daily goal, no debt.'],
    ]);
  });

  it('Sideworld larger than the book: the map is winning', async () => {
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, entry, 'A sailor named Mara who has seen eleven harbours and one.');
    await openPage();
    await waitFor(() => expect(items()[1]![1]).toBe('3.7 : 1'));
    expect(items()[1]![2]).toBe('11 words in Sideworld, 3 in the book. The map is winning.');
  });

  it('word debt, and Declare bankruptcy: the debt counts again from today, said once, focus kept on the item', async () => {
    const user = userEvent.setup();
    await otherDevice({ 3: [100, 0], 2: [100, 0], 1: [50, 0] });
    await store.setGoals(pid, { daily: 200 }, addDays(today(), -3));
    await openPage();
    expect(items()[5]).toEqual([
      'Word debt',
      '350 words',
      expect.stringMatching(/^What the daily goal has asked for since \d+ \w+ \d{4}, less what you wrote\. The interest is purely emotional\.$/),
    ]);
    await user.click(section('Un-progress').getByRole('button', { name: 'Declare bankruptcy' }));
    await waitFor(() => expect(items()[5]).toEqual(['Word debt', '0 words', 'Solvent.']));
    expect(goalsOf(await store.loadManifest(pid))).toEqual({ daily: 200, dailySince: today() });
    expect(requestSync).toHaveBeenCalledWith('edit');
    expect(screen.getAllByRole('status').some((s) => s.textContent === 'Debt cleared. It counts again from today.')).toBe(true);
    expect(section('Un-progress').queryByRole('button', { name: 'Declare bankruptcy' })).toBeNull();
    await waitFor(() => expect(section('Un-progress').getByRole('heading', { name: 'Word debt' })).toHaveFocus());
  });
});

describe('Un-progress counts the cards of Rule the World as lore', () => {
  const words = (n: number, w = 'salt') => Array.from({ length: n }, () => w).join(' ');

  it('with 300 words in Sideworld and 200 on live cards: “500 words in Sideworld and Rule the World, 1,000 in the book.”; a trashed card’s words are not counted', async () => {
    const scene = (await store.sceneIndex(pid))[0]!;
    await store.writeScene(pid, (await store.readScene(pid, scene.id)).meta, words(1000, 'tide'));
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, entry, words(300));
    const board = await store.createBoard(pid, 'Places');
    await store.createCard(pid, { boardId: board, title: 'A', body: words(120), x: 0, y: 0 });
    await store.createCard(pid, { boardId: board, title: 'B', body: words(80), x: 300, y: 0 });
    const gone = await store.createCard(pid, { boardId: board, title: 'C', body: words(999), x: 600, y: 0 });
    await store.trashCards(pid, [gone]);
    await openPage();
    await waitFor(() => expect(items()[1]![1]).toBe('1 : 2'));
    expect(items()[1]![2]).toBe('500 words in Sideworld and Rule the World, 1,000 in the book.');
  });

  it('with no card words it reads as today', async () => {
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, entry, 'A sailor named Mara who has seen eleven harbours and one.');
    const board = await store.createBoard(pid, 'Places');
    await store.createCard(pid, { boardId: board, title: 'Empty', body: '', x: 0, y: 0 });
    await openPage();
    await waitFor(() => expect(items()[1]![1]).toBe('3.7 : 1'));
    expect(items()[1]![2]).toBe('11 words in Sideworld, 3 in the book. The map is winning.');
  });

  it('from the arithmetic: card words join the lore and both are named; none and only Sideworld is named', () => {
    const base = { files: [] as StatsFile[], totals: new Map<string, number>(), today: '2026-12-08', goals: {}, bookWords: 1000, time: null };
    expect(unProgressItems({ ...base, lore: 300, world: 200 })[1]).toEqual({ name: 'Lore-to-story ratio', figure: '1 : 2', line: '500 words in Sideworld and Rule the World, 1,000 in the book.' });
    expect(unProgressItems({ ...base, lore: 0, world: 2000 })[1]).toEqual({ name: 'Lore-to-story ratio', figure: '2 : 1', line: '2,000 words in Sideworld and Rule the World, 1,000 in the book. The map is winning.' });
    expect(unProgressItems({ ...base, lore: 250, world: 0 })[1]).toEqual({ name: 'Lore-to-story ratio', figure: '1 : 4', line: '250 words in Sideworld, 1,000 in the book.' });
    expect(unProgressItems({ ...base, lore: 250, world: null })[1]).toEqual({ name: 'Lore-to-story ratio', figure: '…', line: null });
  });
});

describe('the six items, from the arithmetic', () => {
  const base = { files: [] as StatsFile[], totals: new Map<string, number>(), today: '2026-12-08', goals: {}, bookWords: 1000, lore: 0, time: null };
  const file = (days: StatsFile['days']): StatsFile => ({ formatVersion: 1, device: OTHER, days });
  const totalsOf = (days: Record<string, number>) => new Map(Object.entries(days));

  it('days since the last counted word', () => {
    expect(unProgressItems({ ...base, files: [file({ '2026-12-08': { added: 4, removed: 0 } })] })[0]).toEqual({
      name: 'Days since last sentence',
      figure: '0',
      line: 'Today. Carry on.',
    });
    expect(unProgressItems({ ...base, files: [file({ '2026-12-01': { added: 4, removed: 0 } })] })[0]).toEqual({
      name: 'Days since last sentence',
      figure: '7',
      line: 'Last counted word: 1 December 2026.',
    });
  });

  it('the book larger than Sideworld', () => {
    expect(unProgressItems({ ...base, lore: 250 })[1]).toEqual({ name: 'Lore-to-story ratio', figure: '1 : 4', line: '250 words in Sideworld, 1,000 in the book.' });
    expect(unProgressItems({ ...base, bookWords: 0, lore: 5 })[1]).toEqual({ name: 'Lore-to-story ratio', figure: '—', line: '5 words in Sideworld, 0 in the book.' });
  });

  it('the projected finish in each case', () => {
    const week: Record<string, number> = {};
    for (let i = 1; i <= 10; i++) week[addDays('2026-12-08', -i)] = 100;
    const at = (goals: object, totals: Map<string, number>) => unProgressItems({ ...base, goals, totals })[2];
    expect(at({ target: 4000 }, totalsOf(week))).toEqual({ name: 'Projected finish date', figure: 'At this pace: January 2027.', line: 'Going by the last 10 days.' });
    expect(at({ target: 4000 }, totalsOf({ '2026-12-05': 100 }))).toEqual({
      name: 'Projected finish date',
      figure: 'Too early to say.',
      line: 'Ask again after a week of counting.',
    });
    const losing = Object.fromEntries(Object.keys(week).map((d) => [d, -10]));
    expect(at({ target: 4000 }, totalsOf(losing))).toEqual({
      name: 'Projected finish date',
      figure: 'At this pace: never.',
      line: 'The last 10 days took out more words than they put in.',
    });
    const idle = Object.fromEntries(Object.keys(week).map((d) => [d, 0]));
    expect(at({ target: 4000 }, totalsOf(idle))).toEqual({ name: 'Projected finish date', figure: 'At this pace: never.', line: 'Nothing has been written for 10 days.' });
    // Written and cut back to nothing: words were written, so it does not say none were (ruling of 8 Dec).
    const cutBack = unProgressItems({
      ...base,
      goals: { target: 4000 },
      totals: totalsOf(idle),
      files: [file({ [addDays('2026-12-08', -3)]: { added: 40, removed: 40 } })],
    })[2];
    expect(cutBack).toEqual({ name: 'Projected finish date', figure: 'At this pace: never.', line: 'The last 10 days add up to nothing.' });
    // Words put in before the window, or today, do not count as written in it.
    const outside = unProgressItems({
      ...base,
      goals: { target: 4000 },
      totals: totalsOf(idle),
      files: [file({ [addDays('2026-12-08', -11)]: { added: 40, removed: 40 }, '2026-12-08': { added: 5, removed: 5 } })],
    })[2];
    expect(outside?.line).toBe('Nothing has been written for 10 days.');
    expect(at({ target: 500 }, totalsOf(week))).toEqual({ name: 'Projected finish date', figure: 'Done. Apparently.', line: null });
  });

  it('darlings and time by place', () => {
    const items = unProgressItems({
      ...base,
      files: [file({ '2026-12-01': { added: 4, removed: 30 } }), { ...file({ '2026-12-02': { added: 0, removed: 1 } }), device: 'devbbbbbbbbb' }],
      time: { notesMs: 3 * 3_600_000 + 5 * 60_000 + 59_000, bookMs: 40 * 60_000, since: '2026-11-30' },
    });
    expect(items[3]!.figure).toBe('31 words');
    expect(items[4]).toEqual({
      name: 'Procrastinote time',
      figure: '3 h 5 min in notes · 0 h 40 min in the book',
      line: 'Time in use on this device since 30 November 2026. Pauses longer than a minute are left out.',
    });
    expect(hoursMinutes(59_999)).toBe('0 h 0 min');
  });
});

/** A promise row of `back` days ago, stored on this device before the book opens. */
async function storedRow(back: number, change: Partial<PromiseRow>, minutes: number | null = 30, words: number | null = null): Promise<PromiseRow> {
  const day = addDays(today(), -back);
  const row = { ...makePromise(pid, day, minutes, words, Date.now()), ...change };
  await store.wordict.promises.put(row);
  return row;
}

describe('The promise, on the page', () => {
  it('with nothing promised', async () => {
    await openPage();
    const promise = section('The promise');
    expect(promise.getByText('No promise today.')).toBeVisible();
    expect(promise.getByRole('heading', { level: 3, name: 'Excuses, most used first' })).toBeVisible();
    expect(promise.getByText('No excuses on file. Suspicious.')).toBeVisible();
    expect(promise.getByText('When you stop a promise early, you can log why.')).toBeVisible();
    // No days got away: no empty list under a heading.
    expect(promise.queryByRole('heading', { level: 3, name: 'Days that got away' })).toBeNull();
    expect(promise.queryByRole('button', { name: 'Clear promises and excuses…' })).toBeNull();
    expect(
      promise.getByText('Promises and excuses are kept on this device only. They are not in the book’s files or in a zip, and are never sent anywhere.'),
    ).toBeVisible();
    // No tally of kept and broken (G14).
    expect(page().queryByText(/\bkept\b.*\bbroken\b/i)).toBeNull();
  });

  it('today’s promise, the excuses most used first, and the days that got away, newest first', async () => {
    await storedRow(0, { state: 'open' }, 25, null);
    await storedRow(1, { state: 'broken', typedMs: 12 * 60_000 + 30_000, excuse: 'The cat', endedAt: new Date().toISOString() });
    await storedRow(2, { state: 'broken', typedMs: 5 * 60_000, excuse: 'The cat', endedAt: new Date().toISOString() }, 30, 500);
    await storedRow(3, { state: 'broken', wordsDone: -20 }, null, 500);
    await storedRow(4, { state: 'skipped', standing: true }, 60, null);
    await storedRow(5, { state: 'kept', typedMs: 30 * 60_000 });
    await openPage();
    const promise = section('The promise');
    expect(await promise.findByText('You promised 25 minutes today.')).toBeVisible();
    expect(promise.getAllByRole('list')[0]!.textContent).toBe('The cat · 2');
    const days = within(promise.getByRole('list', { name: 'Days that got away' }))
      .getAllByRole('listitem')
      .map((li) => li.querySelector('p')!.textContent);
    expect(days).toEqual([
      expect.stringMatching(/^\d+ \w+ \d{4}: 12 minutes of 30 minutes\. Excuse: “The cat”\.$/),
      expect.stringMatching(/^\d+ \w+ \d{4}: 5 minutes of 30 minutes and 500 words\. Excuse: “The cat”\.$/),
      expect.stringMatching(/^\d+ \w+ \d{4}: 0 words of 500 words\. No excuse given\.$/),
      expect.stringMatching(/^\d+ \w+ \d{4}: promised 1 hour, wrote nothing on this device\.$/),
    ]);
    expect(promise.getAllByRole('button', { name: 'Change the excuse' })).toHaveLength(2);
    expect(promise.getAllByRole('button', { name: 'Add an excuse' })).toHaveLength(2);
    expect(promise.getAllByRole('button', { name: 'Remove from the log' })).toHaveLength(4);
  });

  it('Add an excuse: one of the three, or the writer’s own; Cancel changes nothing', async () => {
    const user = userEvent.setup();
    const row = await storedRow(1, { state: 'broken' });
    await openPage();
    const promise = section('The promise');
    await user.click(await promise.findByRole('button', { name: 'Add an excuse' }));
    let dialog = within(screen.getByRole('dialog', { name: 'Add an excuse' }));
    expect(dialog.getByRole('button', { name: 'Research' })).toHaveFocus();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect((await store.wordict.promises.get(row.id))!.excuse).toBeNull();
    await waitFor(() => expect(promise.getByRole('button', { name: 'Add an excuse' })).toHaveFocus());
    await user.click(promise.getByRole('button', { name: 'Add an excuse' }));
    dialog = within(screen.getByRole('dialog', { name: 'Add an excuse' }));
    await user.click(dialog.getByRole('button', { name: 'Needed a snack' }));
    await waitFor(async () => expect((await store.wordict.promises.get(row.id))!.excuse).toBe('Needed a snack'));
    expect(await promise.findByText(/Excuse: “Needed a snack”\.$/)).toBeVisible();
    await user.click(promise.getByRole('button', { name: 'Change the excuse' }));
    dialog = within(screen.getByRole('dialog', { name: 'Change the excuse' }));
    expect(dialog.getByRole('textbox', { name: 'Or your own' })).toHaveAttribute('maxlength', '120');
    await user.type(dialog.getByRole('textbox', { name: 'Or your own' }), 'Plot hole the size of a ferry');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await store.wordict.promises.get(row.id))!.excuse).toBe('Plot hole the size of a ferry'));
  });

  it('Remove from the log removes that day only; the focus moves on', async () => {
    const user = userEvent.setup();
    const a = await storedRow(1, { state: 'broken' });
    const b = await storedRow(2, { state: 'broken' });
    await openPage();
    const list = () => within(section('The promise').getByRole('list', { name: 'Days that got away' }));
    await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(2));
    await user.click(list().getAllByRole('button', { name: 'Remove from the log' })[0]!);
    await waitFor(() => expect(list().getAllByRole('listitem')).toHaveLength(1));
    await promiseSettled();
    expect(await store.wordict.promises.get(a.id)).toBeUndefined();
    expect(await store.wordict.promises.get(b.id)).toBeDefined();
    await waitFor(() => expect(list().getByRole('button', { name: 'Add an excuse' })).toHaveFocus());
  });

  it('the standing promise, and Stop promising', async () => {
    const user = userEvent.setup();
    await store.wordict.local.put({ key: standingKey(pid), value: { minutes: 150, words: null, since: today(), markedTo: addDays(today(), -1) } });
    await openPage();
    const promise = section('The promise');
    expect(await promise.findByText('You promise 2 h 30 min every day.')).toBeVisible();
    await user.click(promise.getByRole('button', { name: 'Stop promising' }));
    expect(await promise.findByText('You promised 2 h 30 min today.')).toBeVisible();
    await promiseSettled();
    expect(await store.wordict.local.get(standingKey(pid))).toBeUndefined();
  });

  it('Clear promises and excuses…: asks first; Cancel keeps everything, Clear removes this book’s rows and standing promise', async () => {
    const user = userEvent.setup();
    await storedRow(1, { state: 'broken', excuse: 'Research' });
    await store.wordict.local.put({ key: standingKey(pid), value: { minutes: 20, words: null, since: today(), markedTo: addDays(today(), -1) } });
    await openPage();
    const promise = section('The promise');
    await user.click(await promise.findByRole('button', { name: 'Clear promises and excuses…' }));
    let dialog = within(screen.getByRole('dialog', { name: 'Clear promises and excuses?' }));
    expect(
      dialog.getByText('This removes every promise and excuse kept on this device for this book. The book and its word counts are not touched.'),
    ).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(await store.wordict.promises.where('projectId').equals(pid).count()).toBe(2);
    await waitFor(() => expect(promise.getByRole('button', { name: 'Clear promises and excuses…' })).toHaveFocus());
    await user.click(promise.getByRole('button', { name: 'Clear promises and excuses…' }));
    dialog = within(screen.getByRole('dialog', { name: 'Clear promises and excuses?' }));
    await user.click(dialog.getByRole('button', { name: 'Clear' }));
    expect(await promise.findByText('No promise today.')).toBeVisible();
    await promiseSettled();
    expect(await store.wordict.promises.where('projectId').equals(pid).count()).toBe(0);
    expect(await store.wordict.local.get(standingKey(pid))).toBeUndefined();
    expect(promise.getByText('No excuses on file. Suspicious.')).toBeVisible();
    await waitFor(() => expect(promise.getByRole('heading', { level: 2, name: 'The promise' })).toHaveFocus());
  });

  it('says so when the promise could not be kept on this device', async () => {
    await openPage();
    usePromise.setState({ failed: true });
    expect(await section('The promise').findByRole('alert')).toHaveTextContent('Could not save the promise on this device.');
  });

  it('a skipped day with an excuse keeps both facts', () => {
    const row = { ...makePromise(pid, '2026-12-01', null, 300, 0, true), state: 'skipped' as const, excuse: 'Research' };
    expect(gotAwaySentence(row)).toBe('1 December 2026: promised 300 words, wrote nothing on this device. Excuse: “Research”.');
  });

  it('a promise made by hand and never typed for says only that: the writer may have written before promising', () => {
    const row = { ...makePromise(pid, '2026-12-01', 25, null, 0), state: 'skipped' as const };
    expect(gotAwaySentence(row)).toBe('1 December 2026: promised 25 minutes, wrote nothing after promising.');
    expect(gotAwaySentence({ ...row, excuse: 'The cat' })).toBe('1 December 2026: promised 25 minutes, wrote nothing after promising. Excuse: “The cat”.');
  });

  it('a part of which nothing was done is left out when the other part has something (T8)', () => {
    const both = { ...makePromise(pid, '2026-12-01', 25, 500, 0), state: 'broken' as const };
    // Under a minute of typing and one word: not “0 minutes and 1 word”.
    expect(gotAwaySentence({ ...both, typedMs: 20_000, wordsDone: 1 })).toBe('1 December 2026: 1 word of 25 minutes and 500 words. No excuse given.');
    expect(gotAwaySentence({ ...both, typedMs: 5 * 60_000, wordsDone: 0 })).toBe('1 December 2026: 5 minutes of 25 minutes and 500 words. No excuse given.');
    expect(gotAwaySentence({ ...both, typedMs: 5 * 60_000, wordsDone: -3 })).toBe('1 December 2026: 5 minutes of 25 minutes and 500 words. No excuse given.');
    expect(gotAwaySentence({ ...both, typedMs: 5 * 60_000, wordsDone: 40 })).toBe('1 December 2026: 5 minutes and 40 words of 25 minutes and 500 words. No excuse given.');
    // Nothing whole of either: both are said, as before.
    expect(gotAwaySentence({ ...both, typedMs: 20_000, wordsDone: 0 })).toBe('1 December 2026: 0 minutes and 0 words of 25 minutes and 500 words. No excuse given.');
    // One part promised: it is said even at nothing.
    expect(gotAwaySentence({ ...makePromise(pid, '2026-12-01', 25, null, 0), state: 'broken' as const, typedMs: 20_000 })).toBe(
      '1 December 2026: 0 minutes of 25 minutes. No excuse given.',
    );
  });
});
