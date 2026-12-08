// Step 10, T5 group 1 (plan Tasks 6 and 7; preflight F1, F18, F19, F24, F25, sections F and I):
// Wordict's line at the foot of the Write left column, the page at #/p/<id>/progress, and the goals
// dialog opened from it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, progressHref } from './router';
import { countsSettled } from '../goals/counter';
import { addDays, localDay } from '../goals/days';
import { setWordictPrefs, usePrefs } from '../goals/prefs';
import { serializeStats, type StatsFile } from '../goals/stats';
import { useProgress } from '../goals/useProgress';
import { promiseSettled, usePromise } from '../goals/usePromise';
import { goalsOf } from '../goals/goals';
import type { ProjectStore } from '../store/projectStore';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

// Render counters: the book view draws its top bar once per render, the editor is its own component.
const renders = vi.hoisted(() => ({ book: 0, editor: 0 }));
vi.mock('./TopBar', async (importOriginal) => {
  const real = await importOriginal<typeof import('./TopBar')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => (renders.book++, createElement(real.default, props)) };
});
vi.mock('../editor/SceneEditor', async (importOriginal) => {
  const real = await importOriginal<typeof import('../editor/SceneEditor')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => (renders.editor++, createElement(real.default, props)) };
});

let store: ProjectStore;
let pid: string;
let sceneId: string;
const today = () => localDay(new Date());
const OTHER = 'devaaaaaaaaa';

beforeEach(async () => {
  localStorage.clear();
  usePrefs.getState().reread();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'High tide', 'The tide rose.');
  requestSync.mockReset();
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  await countsSettled();
  vi.restoreAllMocks();
  localStorage.clear();
  usePrefs.getState().reread();
});

/** Another device's record: `days` maps days back from today (0 = today) to [added, removed]. */
async function otherDevice(days: Record<number, [number, number]>) {
  const file: StatsFile = { formatVersion: 1, device: OTHER, days: {} };
  for (const [back, [added, removed]] of Object.entries(days)) file.days[addDays(today(), -Number(back))] = { added, removed };
  await store.writeRawFile(pid, `stats/${OTHER}.json`, serializeStats(file));
}

/** Everything the progress and promise stores have started has finished, and React has drawn it. */
async function settled() {
  await act(async () => {
    await useProgress.getState().refresh(pid);
    await countsSettled();
    await promiseSettled();
    await countsSettled();
  });
}

const binder = () => within(screen.getByRole('navigation', { name: /binder/i }));
const page = () => within(screen.getByRole('region', { name: 'Wordict progress' }));

async function openPage() {
  openApp(progressHref(pid));
  await screen.findByRole('heading', { level: 1, name: 'Wordict progress' });
  // The records are read once the book is held: wait for that read to land.
  await waitFor(() => expect(useProgress.getState().projectId).toBe(pid));
  await act(() => useProgress.getState().refresh(pid));
}

describe('Wordict in the left column', () => {
  it('is a link to the page directly above the book’s total, with today’s words under it', async () => {
    openApp(bookHref(pid, sceneId));
    await findEditor();
    const link = binder().getByRole('link', { name: 'Wordict progress' });
    expect(link).toHaveAttribute('href', `#/p/${pid}/progress`);
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    const block = link.closest('.binder-wordict')!;
    expect(block.textContent).toContain('0 words today');
    expect(block.nextElementSibling).toHaveClass('binder-total');
    // Below the five foot links, which keep their order.
    expect(block.previousElementSibling).toHaveClass('binder-files');
  });

  it('moves with typing, and with a daily goal reads “<n> of <goal> words today”, then “Goal met today”', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it fell.');
    expect(await binder().findByText('3 words today')).toBeVisible();
    await act(() => store.setGoals(pid, { daily: 5 }).then(() => import('./useProject').then((m) => m.useProject.getState().refreshBook(pid))));
    expect(await binder().findByText('3 of 5 words today')).toBeVisible();
    typeAtEnd(editor, ' Two more');
    expect(await binder().findByText('Goal met today')).toBeVisible();
  });

  it('shows a day that took out more than it put in with a minus sign', async () => {
    await otherDevice({ 0: [5, 40] });
    openApp(bookHref(pid, sceneId));
    await findEditor();
    expect(await binder().findByText('−35 words today')).toBeVisible();
  });

  it('keeps the link and drops the line when this device does not count', async () => {
    setWordictPrefs({ count: false });
    openApp(bookHref(pid, sceneId));
    await findEditor();
    expect(binder().getByRole('link', { name: 'Wordict progress' })).toBeVisible();
    expect(binder().queryByText(/words today/)).toBeNull();
  });

  it('a change of the counts or the promise re-renders neither the book view nor the editor', async () => {
    openApp(bookHref(pid, sceneId));
    await findEditor();
    await waitFor(() => expect(useProgress.getState().projectId).toBe(pid));
    await waitFor(() => expect(usePromise.getState().projectId).toBe(pid));
    // What the two stores read when the book opened has landed and been drawn (no sleep: a slow
    // machine would let a late render through after it).
    await settled();
    const before = { ...renders };
    act(() => {
      useProgress.setState({ totals: new Map([[today(), 42]]), sessionWords: 42 });
      usePromise.setState({ clock: { lastInputAt: Date.now(), creditedTo: Date.now() } });
    });
    expect(binder().getByText('42 words today')).toBeVisible();
    act(() => useProgress.setState({ sessionWords: 43, totals: new Map([[today(), 42]]) }));
    expect(renders).toEqual(before);
  });

  it('a running promise re-renders neither the book view nor the editor: not on its one-second tick, not on a key (T7)', async () => {
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    await waitFor(() => expect(usePromise.getState().projectId).toBe(pid));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make a promise' })).toBeVisible());
    /** The renders one key costs, its save included. */
    const key = async (text: string) => {
      await act(() => flushPendingSave());
      const before = { ...renders };
      typeAtEnd(editor, text);
      await act(() => flushPendingSave());
      // The count the save wrote and the promise's own write have landed and been drawn.
      await settled();
      return { book: renders.book - before.book, editor: renders.editor - before.editor };
    };
    const withoutPromise = await key(' a');
    await act(async () => void (await usePromise.getState().make(25, null, false)));
    await key(' b'); // the clock starts
    expect(await key(' c')).toEqual(withoutPromise);
    const chip = document.querySelector('.scene-header .promise-chip-button')!;
    const shown = chip.textContent;
    expect(shown).toMatch(/^Promise: You can pause in: 0:2[45]:\d\d$/);
    const before = { ...renders };
    await act(() => new Promise((r) => setTimeout(r, 2100)));
    expect(chip.textContent).not.toBe(shown);
    expect(renders).toEqual(before);
  }, 15_000);

  it('follows the day when it changes, without a reload: the line and the page (fake clock)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 8, 23, 59, 30));
      await store.writeRawFile(pid, `stats/${OTHER}.json`, serializeStats({ formatVersion: 1, device: OTHER, days: { '2026-12-08': { added: 30, removed: 0 } } }));
      await openPage();
      expect(await binder().findByText('30 words today')).toBeVisible();
      expect(within(page().getByRole('region', { name: 'Today' })).getByText('30 words today.')).toBeVisible();
      // Midnight passes; the minute check runs.
      await act(async () => void vi.advanceTimersByTime(60_000));
      expect(useProgress.getState().today).toBe('2026-12-09');
      expect(binder().getByText('0 words today')).toBeVisible();
      expect(within(page().getByRole('region', { name: 'Today' })).getByText('0 words today.')).toBeVisible();
      // Yesterday's words are still in the table's first-shown range as yesterday's.
      expect(page().queryByText('30 words today.')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is marked as the current page on the Wordict page', async () => {
    await openPage();
    expect(binder().getByRole('link', { name: 'Wordict progress' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('the Wordict page', () => {
  it('has its heading, its line, a way back, and the left column beside it', async () => {
    await openPage();
    expect(page().getByText('The numbers on the writing that happened. And on the writing that didn’t.')).toBeVisible();
    expect(page().getByRole('link', { name: 'Back to the book' })).toHaveAttribute('href', `#/p/${pid}`);
    expect(binder().getByRole('link', { name: 'Wordict progress' })).toBeVisible();
  });

  it('with nothing counted and no goals', async () => {
    await openPage();
    const today = within(page().getByRole('region', { name: 'Today' }));
    expect(today.getByText('0 words today.')).toBeVisible();
    expect(today.getByText(/^This session: 0 words since \d\d:\d\d\.$/)).toBeVisible();
    expect(today.queryByText(/Streak/)).toBeNull();
    const book = within(page().getByRole('region', { name: 'This book' }));
    expect(book.getByText('3 words. No target set.')).toBeVisible();
    expect(book.queryByRole('progressbar')).toBeNull();
    expect(book.getByRole('button', { name: 'Set goals…' })).toBeVisible();
    const days = within(page().getByRole('region', { name: 'Words written each day' }));
    expect(days.getByText('Nothing counted yet. Words you write from now on are counted here.')).toBeVisible();
    expect(days.queryByRole('img')).toBeNull();
    expect(days.queryByRole('table')).toBeNull();
    const about = within(page().getByRole('region', { name: 'What these numbers are' }));
    expect(about.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Words are counted as you type in a scene on this device: words added, and words taken out.',
      'Each device keeps its own count in the book’s “stats” folder, and this page adds them together. A device that has not synced yet is missing from the sums.',
      'Pasted text counts as written. The app cannot tell where words came from.',
      'Not counted: note pages, Sideworld, imports, changes that arrive from another device, a version restored from History, find and replace, and anything Claude wrote.',
      'Days follow the clock of the device you typed on.',
      'The counts are in the book’s files, and in your own storage if the book is kept there. They are never sent to Claude or to anyone else.',
    ]);
  });

  it('with a daily goal: today, the streak and its help, and the days that reached it', async () => {
    await otherDevice({ 0: [600, 0], 1: [520, 10], 2: [700, 0], 3: [100, 0] });
    await store.setGoals(pid, { daily: 500 });
    await openPage();
    const todayBox = within(page().getByRole('region', { name: 'Today' }));
    expect(todayBox.getByText('Goal met today.')).toBeVisible();
    expect(todayBox.getByText('Streak: 3 days.')).toBeVisible();
    expect(todayBox.getByText('Days in a row that reached today’s daily goal. Today counts once you reach it.')).toBeVisible();
    const days = within(page().getByRole('region', { name: 'Words written each day' }));
    expect(days.getByText('1,910 words in the 4 days since counting began, about 478 a day. 3 of those days reached today’s daily goal.')).toBeVisible();
    expect(days.getByRole('img', { name: /1,910 words in the 4 days/ })).toBeVisible();
    const about = within(page().getByRole('region', { name: 'What these numbers are' }));
    expect(about.getByText(/^Counting began on \d+ \w+ \d{4}\. Earlier days are unknown, not zero\.$/)).toBeVisible();
  });

  it('the bars and the table agree day by day; days before counting began have no bar and read “—”; a negative day draws no height', async () => {
    await otherDevice({ 0: [10, 45], 2: [300, 0] });
    await openPage();
    const days = within(page().getByRole('region', { name: 'Words written each day' }));
    const bars = [...document.querySelectorAll<SVGRectElement>('.wordict-page rect.chart-bar')];
    expect(bars.map((b) => b.dataset.day)).toEqual([addDays(today(), -2), addDays(today(), -1), today()]);
    expect(Number(bars[2]!.getAttribute('height'))).toBe(0);
    expect(bars[0]!.querySelector('title')!.textContent).toMatch(/: 300 words$/);
    const rows = days.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(14);
    expect(within(rows[0]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['−35', '—']);
    expect(within(rows[1]!).getAllByRole('cell')[0]).toHaveTextContent('0');
    expect(within(rows[2]!).getAllByRole('cell')[0]).toHaveTextContent('300');
    expect(within(rows[3]!).getAllByRole('cell')[0]).toHaveTextContent('—');
    expect(days.getByRole('table', { name: 'Words written each day' })).toBeInTheDocument();
    expect(days.getByText('Show these days as a table').tagName).toBe('SUMMARY');
  });

  it('the range changes the number of days in the table and the sentence', async () => {
    const user = userEvent.setup();
    const back: Record<number, [number, number]> = {};
    for (let i = 0; i < 40; i++) back[i] = [10, 0];
    await otherDevice(back);
    await openPage();
    const days = within(page().getByRole('region', { name: 'Words written each day' }));
    const group = days.getByRole('group', { name: 'Show' });
    expect(within(group).getByRole('radio', { name: 'Last 14 days' })).toBeChecked();
    expect(days.getByText('140 words in the last 14 days, about 10 a day.')).toBeVisible();
    await user.click(within(group).getByRole('radio', { name: 'Last 30 days' }));
    expect(days.getAllByRole('row')).toHaveLength(31);
    expect(document.querySelectorAll('.wordict-page rect.chart-bar')).toHaveLength(30);
    await user.click(within(group).getByRole('radio', { name: 'Last 90 days' }));
    expect(days.getAllByRole('row')).toHaveLength(91);
    expect(document.querySelectorAll('.wordict-page rect.chart-bar')).toHaveLength(40);
    expect(days.getByText('400 words in the 40 days since counting began, about 10 a day.')).toBeVisible();
  });

  it('this book with a target and a deadline, and when the target is reached', async () => {
    const deadline = addDays(today(), 9);
    await store.setGoals(pid, { target: 1003, deadline });
    await openPage();
    const book = within(page().getByRole('region', { name: 'This book' }));
    expect(book.getByText('3 of 1,003 words · 0%')).toBeVisible();
    expect(book.getByRole('progressbar', { name: 'Progress towards your target' })).toHaveAttribute('max', '1003');
    expect(book.getByText(/^Deadline: \d+ \w+ \d{4} · 9 days left\.$/)).toBeVisible();
    expect(book.getByText('To finish on time, write about 100 words a day.')).toBeVisible();
    expect(book.getByRole('button', { name: 'Change goals…' })).toBeVisible();
  });

  it('this book when the target is reached', async () => {
    await store.setGoals(pid, { target: 2 });
    await openPage();
    expect(page().getByText('3 of 2 words · 150%')).toBeVisible();
    expect(page().getByText('You have reached your target.')).toBeVisible();
  });

  it('a deadline today', async () => {
    await store.setGoals(pid, { deadline: today() });
    await openPage();
    expect(page().getByText('The deadline is today.')).toBeVisible();
  });

  it('a deadline that has passed', async () => {
    await store.setGoals(pid, { deadline: addDays(today(), -1) });
    await openPage();
    expect(page().getByText('The deadline has passed.')).toBeVisible();
  });

  it('this device not counting: says so, links to Settings, and still shows the other devices’ words', async () => {
    setWordictPrefs({ count: false });
    await otherDevice({ 0: [12, 0] });
    await openPage();
    expect(page().getByText('This device is not counting words.')).toBeVisible();
    expect(page().getByRole('link', { name: 'Turn counting on in Settings' })).toHaveAttribute('href', `#/p/${pid}/settings`);
    expect(page().getByText('12 words today.')).toBeVisible();
    expect(page().queryByText(/This session/)).toBeNull();
  });

  it('this device’s own record unreadable: the notice names the file', async () => {
    const { deviceId } = await import('../goals/device');
    const own = await deviceId(store);
    await store.writeRawFile(pid, `stats/${own}.json`, '{ not json');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPage();
    expect(
      await page().findByText(
        `The word count from this device could not be read, so new words are not being counted. The file is stats/${own}.json in the book’s folder.`,
      ),
    ).toBeVisible();
  });
});

describe('the goals dialog', () => {
  async function openDialog() {
    const user = userEvent.setup();
    await openPage();
    await user.click(page().getByRole('button', { name: /goals…$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Goals for this book' });
    return { user, dialog: within(dialog), box: dialog };
  }

  it('opens with the book’s goals, the first field focused, every label, unit and help', async () => {
    await store.setGoals(pid, { target: 80000, daily: 500 });
    const { dialog } = await openDialog();
    const target = dialog.getByRole('textbox', { name: 'Target for the book' });
    expect(target).toHaveFocus();
    expect(target).toHaveValue('80000');
    expect(target).toHaveAccessibleDescription('Leave empty for no target.');
    expect(dialog.getByText('words')).toBeVisible();
    expect(dialog.getByLabelText('Deadline')).toHaveAccessibleDescription('Optional. Inkcomplete works out how many words a day would finish the book by then.');
    expect(dialog.getByLabelText('Deadline')).toHaveAttribute('min', today());
    const daily = dialog.getByRole('textbox', { name: 'Daily goal' });
    expect(daily).toHaveValue('500');
    expect(daily).toHaveAccessibleDescription('Words added in a day, less words taken out. Counted on each device and added together once they have synced.');
    expect(dialog.getByText('words a day')).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeVisible();
    expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
  });

  it.each(['0', '-5', '1.5', '10000001', 'ten'])('refuses “%s” as a target, says why under the field, and saves nothing', async (typed) => {
    const before = (await store.loadManifest(pid)).goals;
    const { user, dialog } = await openDialog();
    const target = dialog.getByRole('textbox', { name: 'Target for the book' });
    await user.type(target, typed);
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(target).toHaveAccessibleDescription('Leave empty for no target. Enter a whole number of words, or leave it empty.');
    expect(target).toHaveAttribute('aria-invalid', 'true');
    expect(target).toHaveFocus();
    expect((await store.loadManifest(pid)).goals).toEqual(before);
  });

  it('refuses a daily goal over 100,000 and a deadline before today', async () => {
    const { user, dialog } = await openDialog();
    await user.type(dialog.getByRole('textbox', { name: 'Daily goal' }), '100001');
    const deadline = dialog.getByLabelText('Deadline');
    await user.type(deadline, addDays(today(), -1));
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(deadline).toHaveAccessibleDescription(expect.stringContaining('Choose today or a later date.'));
    expect(dialog.getByRole('textbox', { name: 'Daily goal' })).toHaveAccessibleDescription(expect.stringContaining('Enter a whole number of words, or leave it empty.'));
    expect(goalsOf(await store.loadManifest(pid))).toEqual({});
  });

  it('saves only what changed, through setGoals; empty fields are no goal; focus goes back to the button', async () => {
    await store.setGoals(pid, { target: 80000, daily: 500 });
    const spy = vi.spyOn(store, 'setGoals');
    const { user, dialog } = await openDialog();
    await user.clear(dialog.getByRole('textbox', { name: 'Target for the book' }));
    await user.type(dialog.getByRole('textbox', { name: 'Target for the book' }), '90,000');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]).toEqual({ target: 90000 });
    expect(goalsOf(await store.loadManifest(pid))).toEqual({ target: 90000, daily: 500, dailySince: today() });
    expect(requestSync).toHaveBeenCalledWith('edit');
    expect(await page().findByText('3 of 90,000 words · 0%')).toBeVisible();
    await waitFor(() => expect(page().getByRole('button', { name: 'Change goals…' })).toHaveFocus());
    // Emptying the daily goal removes it.
    await user.click(page().getByRole('button', { name: 'Change goals…' }));
    const again = within(await screen.findByRole('dialog', { name: 'Goals for this book' }));
    await user.clear(again.getByRole('textbox', { name: 'Daily goal' }));
    await user.click(again.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(spy.mock.calls[1]![1]).toEqual({ daily: null });
    expect(goalsOf(await store.loadManifest(pid))).toEqual({ target: 90000 });
  });

  it('Save with nothing changed, Cancel and Escape write nothing and give the focus back', async () => {
    const spy = vi.spyOn(store, 'setGoals');
    const json = async () => (await store.listFiles(pid)).find((f) => f.path === 'project.json')!.text;
    const before = await json();
    let { user, dialog } = await openDialog();
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    ({ dialog } = await (async () => {
      await user.click(page().getByRole('button', { name: 'Set goals…' }));
      return { dialog: within(await screen.findByRole('dialog')) };
    })());
    await user.type(dialog.getByRole('textbox', { name: 'Target for the book' }), '500');
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(page().getByRole('button', { name: 'Set goals…' })).toHaveFocus());
    await user.click(page().getByRole('button', { name: 'Set goals…' }));
    await user.type(within(await screen.findByRole('dialog')).getByRole('textbox', { name: 'Target for the book' }), '500');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(page().getByRole('button', { name: 'Set goals…' })).toHaveFocus());
    expect(spy).not.toHaveBeenCalled();
    expect(await json()).toBe(before);
  });

  it('says so when the goals could not be saved, and stays open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'setGoals').mockRejectedValue(new Error('disk full'));
    const { user, dialog } = await openDialog();
    await user.type(dialog.getByRole('textbox', { name: 'Daily goal' }), '400');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Could not save the goals. Try again.');
    expect(screen.getByRole('dialog')).toBeVisible();
  });
});
