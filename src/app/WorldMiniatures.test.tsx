// The column of board miniatures (like slides) on Rule the World's Board: shown on a window 900 px
// wide or more instead of the tabs, hidden and shown again (remembered on this device), the open
// board marked, a press opening a board, each board's ⋯ menu with Move up and Move down (written,
// said, undone, focus kept), a failed write, and Add a board at the bottom.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { readWorldView, rememberWorldView } from './worldViewMemory';
import { buildWorld } from '../world/model';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let ids: Record<string, string>;

/** A window `width` px wide: the media queries the app asks are answered for that width. */
const windowOf = (width: number) => {
  window.matchMedia = ((query: string) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    return { matches: max ? width <= Number(max[1]) : false, media: query, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
};

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  ids = {};
  for (const name of ['Magic', 'Places', 'People']) ids[name] = await store.createBoard(pid, name);
  await store.createCard(pid, { boardId: ids.Magic!, title: 'Devourers', body: '', state: 'settled', x: 0, y: 0 });
  await store.createCard(pid, { boardId: ids.Magic!, title: 'Salt', body: '', state: 'question', x: 400, y: 0 });
  rememberWorldView(pid, { mode: 'board', boardId: ids.Magic! });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  delete (window as { matchMedia?: unknown }).matchMedia;
  localStorage.clear();
});

async function openWorld() {
  openApp(worldHref(pid));
  await screen.findByRole('heading', { level: 2, name: 'Rule the World world building' });
  return screen.findByRole('navigation', { name: 'Boards' });
}
const names = async () => buildWorld(await store.worldFiles(pid)).boards.map((b) => b.name);
const column = () => document.querySelector('.world-minis');

describe('the column of boards', () => {
  it('at 900 px or wider on the Board: a miniature per board in order, the open one marked, and no tabs', async () => {
    windowOf(1280);
    const nav = await openWorld();
    const list = await within(nav).findByRole('list');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => within(li).getAllByRole('button')[0]!.textContent)).toEqual(['Magic', 'Places', 'People']);
    expect(within(nav).getByRole('button', { name: 'Magic' })).toHaveAttribute('aria-current', 'true');
    expect(within(nav).getByRole('button', { name: 'Places' })).not.toHaveAttribute('aria-current');
    expect(within(nav).getByRole('button', { name: 'Magic' })).toHaveAttribute('title', 'Magic');
    // The miniature is decorative: two cards drawn, hidden from screen readers.
    const svg = within(nav).getByRole('button', { name: 'Magic' }).querySelector('svg')!;
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg.querySelectorAll('[data-mini-card]')).toHaveLength(2);
    expect(svg.querySelector('[data-mini-card].settled')).not.toBeNull();
    expect(svg.querySelector('[data-mini-card].question')).not.toBeNull();
    expect(document.querySelector('.world-board-list')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Board' })).toBeNull();
    // Import a document… stays above the board; Add a board is the column's last control.
    expect(within(nav).queryByRole('button', { name: 'Import a document…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Import a document…' })).toBeVisible();
    const buttons = within(nav).getAllByRole('button');
    expect(buttons[buttons.length - 1]).toHaveTextContent('Add a board');
    expect(buttons[0]).toHaveTextContent('Hide boards');
  });

  it('pressing a miniature opens that board and remembers it; the arrow keys move between miniatures', async () => {
    windowOf(1280);
    const nav = await openWorld();
    await userEvent.click(await within(nav).findByRole('button', { name: 'Places' }));
    expect(await screen.findByRole('region', { name: 'Board Places' })).toBeVisible();
    expect(within(nav).getByRole('button', { name: 'Places' })).toHaveAttribute('aria-current', 'true');
    expect(readWorldView(pid).boardId).toBe(ids.Places);
    within(nav).getByRole('button', { name: 'Places' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(within(nav).getByRole('button', { name: 'People' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(within(nav).getByRole('button', { name: 'Magic' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('region', { name: 'Board Magic' })).toBeVisible();
  });

  it('narrower than 900 px, and in the Outline, the tabs show as before and there is no column', async () => {
    windowOf(880);
    const nav = await openWorld();
    expect(await within(nav).findByRole('button', { name: 'Magic' })).toHaveAttribute('aria-current', 'true');
    expect(column()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show boards' })).toBeNull();
    expect(document.querySelector('.world-board-list')).not.toBeNull();
    cleanup();
    windowOf(1280);
    rememberWorldView(pid, { mode: 'outline' });
    await openWorld();
    await screen.findByRole('region', { name: 'Outline' });
    expect(column()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show boards' })).toBeNull();
  });

  it('Hide boards puts the tabs back with Show boards first; the choice is remembered on this device', async () => {
    windowOf(1280);
    const nav = await openWorld();
    await userEvent.click(await within(nav).findByRole('button', { name: 'Hide boards' }));
    expect(column()).toBeNull();
    const tabs = screen.getByRole('navigation', { name: 'Boards' });
    expect(within(tabs).getAllByRole('button')[0]).toHaveTextContent('Show boards');
    expect(within(tabs).getByRole('button', { name: 'Show boards' })).toHaveFocus();
    expect(document.querySelector('.world-board-list')).not.toBeNull();
    cleanup();
    await openWorld();
    expect(await screen.findByRole('button', { name: 'Show boards' })).toBeVisible();
    expect(column()).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show boards' }));
    expect(column()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Hide boards' })).toHaveFocus();
  });

  it('each miniature has its tab’s ⋯ menu, Move up unavailable on the first and Move down on the last', async () => {
    windowOf(1280);
    const nav = await openWorld();
    await userEvent.click(await within(nav).findByRole('button', { name: 'Menu for the board “Magic”' }));
    const menu = within(nav).getByRole('button', { name: 'Rename' }).parentElement!;
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Rename', 'Move up', 'Move down', 'Merge into…', 'Mark all cards as…', 'Move to trash']);
    expect(within(menu).getByRole('button', { name: 'Move up' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(within(nav).getByRole('button', { name: 'Menu for the board “Magic”' })).toHaveFocus());
    await userEvent.click(within(nav).getByRole('button', { name: 'Menu for the board “People”' }));
    expect(within(nav).getByRole('button', { name: 'Move down' })).toBeDisabled();
    expect(within(nav).getByRole('button', { name: 'Move up' })).toBeEnabled();
  });

  it('Move down writes only that board’s order, says so, keeps focus on its ⋯ button, and Undo puts it back', async () => {
    windowOf(1280);
    const nav = await openWorld();
    const spy = vi.spyOn(store, 'changeBoard');
    await userEvent.click(await within(nav).findByRole('button', { name: 'Menu for the board “Magic”' }));
    await userEvent.click(within(nav).getByRole('button', { name: 'Move down' }));
    expect(await screen.findByText('Moved the board “Magic” to place 2 of 3.')).toBeVisible();
    await waitFor(async () => expect(await names()).toEqual(['Places', 'Magic', 'People']));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(pid, ids.Magic, { order: 2.5 });
    await waitFor(() => expect(within(nav).getByRole('button', { name: 'Menu for the board “Magic”' })).toHaveFocus());
    await waitFor(() => expect(within(within(nav).getByRole('list')).getAllByRole('listitem')[1]).toHaveTextContent('Magic'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await names()).toEqual(['Magic', 'Places', 'People']));
    expect(await screen.findByText('Undone.')).toBeVisible();
    spy.mockRestore();
  });

  it('a move that cannot be written says so and leaves the order as it was', async () => {
    windowOf(1280);
    const nav = await openWorld();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const spy = vi.spyOn(store, 'changeBoard').mockRejectedValueOnce(new Error('disk full'));
    await userEvent.click(await within(nav).findByRole('button', { name: 'Menu for the board “People”' }));
    await userEvent.click(within(nav).getByRole('button', { name: 'Move up' }));
    expect(await screen.findByText('The board “People” could not be moved.')).toBeVisible();
    expect(await names()).toEqual(['Magic', 'Places', 'People']);
    expect(within(within(nav).getByRole('list')).getAllByRole('listitem')[2]).toHaveTextContent('People');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    spy.mockRestore();
    quiet.mockRestore();
  });

  it('Add a board at the bottom of the column makes a board, its name in the column to type', async () => {
    windowOf(1280);
    const nav = await openWorld();
    await userEvent.click(await within(nav).findByRole('button', { name: 'Add a board' }));
    const field = await within(nav).findByRole('textbox', { name: 'Name of the board' });
    expect(field).toHaveFocus();
    await userEvent.keyboard('Ships{Enter}');
    expect(await within(nav).findByRole('button', { name: 'Ships' })).toHaveAttribute('aria-current', 'true');
    await waitFor(async () => expect(await names()).toEqual(['Magic', 'Places', 'People', 'Ships']));
  });
});

describe('room for the board', () => {
  it('when a card’s panel would leave the board narrower than 360 px, the column gives way to the tabs', async () => {
    windowOf(1280);
    // The frame round the board and the panel measures 700 px: 700 − 184 (the column) − 356 (the panel at its narrowest) < 360.
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('world-frame') ? 700 : 0;
    });
    const was = (window as { ResizeObserver?: unknown }).ResizeObserver;
    (window as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(private cb: (entries: unknown[]) => void) {}
      observe() {
        this.cb([]);
      }
      unobserve() {}
      disconnect() {}
    };
    try {
      await openWorld();
      expect(await screen.findByRole('button', { name: 'Hide boards' })).toBeVisible();
      screen.getByRole('button', { name: /^Devourers\./ }).focus();
      await userEvent.keyboard('{Enter}');
      expect(await screen.findByRole('region', { name: 'Card' })).toBeVisible();
      expect(column()).toBeNull();
      expect(document.querySelector('.world-board-list')).not.toBeNull();
      // No Show boards either: there is no room for the column.
      expect(screen.queryByRole('button', { name: 'Show boards' })).toBeNull();
      await userEvent.click(within(screen.getByRole('region', { name: 'Card' })).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(column()).not.toBeNull());
    } finally {
      width.mockRestore();
      (window as { ResizeObserver?: unknown }).ResizeObserver = was;
    }
  });
});

describe('the tabs, with the column hidden', () => {
  it('Move down there is the same action: written, said, and undoable', async () => {
    windowOf(880);
    const nav = await openWorld();
    await userEvent.click(await within(nav).findByRole('button', { name: 'Menu for the board “Places”' }));
    await userEvent.click(within(nav).getByRole('button', { name: 'Move down' }));
    expect(await screen.findByText('Moved the board “Places” to place 3 of 3.')).toBeVisible();
    await waitFor(async () => expect(await names()).toEqual(['Magic', 'People', 'Places']));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await names()).toEqual(['Magic', 'Places', 'People']));
  });
});
