// Opening Plotris, the game, from the storyline board: a double-click on “Plotris” in the heading, or the
// letters p l o t r i s typed in the view; never while typing in a text field; the heading itself
// unchanged; focus back in the view on close; and the time-by-place recorder crediting nothing to
// `planning` while the game is open (its time goes to `game` through addOwedTime).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { placeTimeSettled, readPlaceTime } from '../goals/placeTime';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  const one = await store.createFolder(pid, null, 'The river', 'chapter');
  const scene = await addScene(store, pid, one, 'Low water');
  const debt = (await store.addPlotLine(pid, 'Debt')).id;
  await store.setCell(pid, scene, debt, 'Owes Kell.'); // carried over to the board as a happening
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await placeTimeSettled();
});

const heading = () => screen.findByRole('heading', { name: 'Plotris storylines', level: 2 });
const game = () => screen.findByRole('dialog', { name: 'Plotris, the game' });
const noGame = () => expect(screen.queryByRole('dialog', { name: 'Plotris, the game' })).toBeNull();
const open = async () => {
  openApp(`#/p/${pid}/plot`);
  await screen.findByRole('table');
};

describe('the heading', () => {
  it('keeps its accessible name, role and look: no title, no tab stop, nothing added', async () => {
    await open();
    const h = await heading();
    expect(h.tagName).toBe('H2');
    expect(h).not.toHaveAttribute('title');
    expect(h).not.toHaveAttribute('tabindex');
    expect(h).not.toHaveAttribute('role');
    expect(h.querySelector('[title], [role], [tabindex], button, a')).toBeNull();
    expect(h.textContent).toBe('Plotris · storylines');
    // A double-tap on the word must not zoom the page.
    expect(within(h).getByText('Plotris').style.touchAction).toBe('manipulation');
  });

  it('a double-click on “Plotris” opens the game; the second press selects nothing', async () => {
    await open();
    const word = within(await heading()).getByText('Plotris');
    expect(fireEvent.mouseDown(word, { detail: 1 })).toBe(true);
    expect(fireEvent.mouseDown(word, { detail: 2 })).toBe(false); // default prevented: no word selected
    fireEvent.doubleClick(word);
    expect(await game()).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start' })).toHaveFocus();
  });

  it('a double-tap opens it; two taps far apart do not', async () => {
    await open();
    const word = within(await heading()).getByText('Plotris');
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(10_000);
    fireEvent.pointerUp(word, { pointerType: 'touch' });
    now.mockReturnValue(11_000);
    fireEvent.pointerUp(word, { pointerType: 'touch' });
    noGame();
    now.mockReturnValue(11_300);
    fireEvent.pointerUp(word, { pointerType: 'touch' });
    expect(await game()).toBeVisible();
  });

  it('a double-click on the plain words does nothing', async () => {
    await open();
    fireEvent.doubleClick(within(await heading()).getByText('storylines'));
    await act(async () => {});
    noGame();
  });

  it('Escape closes it and focus goes back to the heading (it had none in the view before)', async () => {
    const user = userEvent.setup();
    await open();
    await user.dblClick(within(await heading()).getByText('Plotris'));
    await game();
    await user.keyboard('{Escape}');
    await waitFor(() => noGame());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Plotris storylines', level: 2 })).toHaveFocus());
    // The heading is a tab stop only while it holds focus.
    await user.tab();
    expect(screen.getByRole('heading', { name: 'Plotris storylines', level: 2 })).not.toHaveAttribute('tabindex');
  });
});

describe('typing p l o t r i s', () => {
  it('in the view (on a happening) opens it, and focus goes back to the happening on close', async () => {
    const user = userEvent.setup();
    await open();
    const cell = await screen.findByRole('button', { name: 'Owes Kell.' });
    cell.focus();
    await user.keyboard('plotris');
    expect(await game()).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(cell).toHaveFocus());
  });

  it('in capitals too: Shift is not a letter that breaks the run', async () => {
    const user = userEvent.setup();
    await open();
    (await screen.findByRole('button', { name: 'Owes Kell.' })).focus();
    await user.keyboard('{Shift>}PLOTRIS{/Shift}');
    expect(await game()).toBeVisible();
  });

  it('works in a screenplay too', async () => {
    cleanup();
    const sp = (await store.createProject('Night Shift', 'screenplay')).id;
    await store.addPlotLine(sp, 'Debt');
    const user = userEvent.setup();
    openApp(`#/p/${sp}/plot`);
    await screen.findByRole('heading', { name: 'Plotris storylines', level: 2 });
    (await screen.findByRole('button', { name: 'Add storyline' })).focus();
    await user.keyboard('plotris');
    expect(await game()).toBeVisible();
  });

  it('not while typing in a text field', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Add a happening to “Debt” in “The river”' }));
    const field = await screen.findByRole('textbox', { name: 'New happening' });
    await user.keyboard('plotris');
    expect(field).toHaveValue('plotris');
    await act(async () => {});
    noGame();
  });

  it('not when the letters take longer than 3 s', async () => {
    await open();
    const cell = await screen.findByRole('button', { name: 'Owes Kell.' });
    cell.focus();
    const now = vi.spyOn(Date, 'now');
    [...'plotris'].forEach((k, i) => {
      now.mockReturnValue(1000 + i * 600);
      fireEvent.keyDown(cell, { key: k });
    });
    await act(async () => {});
    noGame();
  });
});

describe('time by place while the game is open', () => {
  it('nothing in the game is credited to planning, and the first press after it credits nothing', async () => {
    await open();
    const cell = await screen.findByRole('button', { name: 'Owes Kell.' });
    const now = vi.spyOn(Date, 'now');
    const at = (ms: number) => now.mockReturnValue(Date.UTC(2026, 11, 8, 10) + ms);
    at(0);
    fireEvent.keyDown(cell, { key: 'Shift' });
    at(4000);
    fireEvent.keyDown(cell, { key: 'Shift' }); // 4 s of planning
    fireEvent.doubleClick(within(await heading()).getByText('Plotris'));
    const dialog = await game();
    at(20_000);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    at(40_000);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => noGame());
    at(45_000);
    fireEvent.keyDown(cell, { key: 'Shift' }); // the first press after: no credit
    at(47_000);
    fireEvent.keyDown(cell, { key: 'Shift' }); // 2 s of planning
    const rows = await readPlaceTime(pid, store);
    expect(rows.map((r) => [r.planning, r.game])).toEqual([[6000, 0]]);
  });
});
