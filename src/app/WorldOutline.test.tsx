// Rule the World's Outline (Task 5): boards as sections, areas inside them, cards in reading order,
// rows that say title, state and connections, adding, the selection bar, cards with no board yet.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { useWorld } from './useWorld';
import { cardTextPath } from '../project/paths';
import { serializeCardFile } from '../world/cardFile';
import { buildWorld } from '../world/model';
import { freeSpot } from '../world/layout';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let magic: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  magic = await store.createBoard(pid, 'Magic');
  rememberWorldView(pid, { mode: 'outline', boardId: magic });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  localStorage.clear();
});

const card = (title: string, x: number, y: number, extra: { boardId?: string; body?: string; state?: 'idea' | 'settled' | 'question' } = {}) =>
  store.createCard(pid, { boardId: extra.boardId ?? magic, title, body: extra.body ?? '', x, y, ...(extra.state ? { state: extra.state } : {}) });
const world = async () => buildWorld(await store.worldFiles(pid));

async function openOutline() {
  openApp(worldHref(pid));
  return screen.findByRole('region', { name: 'Outline' });
}
const rows = (region: HTMLElement) => within(region).getAllByRole('listitem').map((li) => li.querySelector('.world-row-title')!.textContent);

describe('the Outline', () => {
  it('cards are listed under their area in reading order, the rest under Not in an area', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Souls', rect: { x: 0, y: 0, w: 700, h: 400 } });
    await card('Second', 340, 70);
    await card('First', 60, 80);
    await card('Third', 60, 200);
    await card('Outside', 60, 900);
    const outline = await openOutline();
    const souls = await within(outline).findByRole('region', { name: 'Souls' });
    expect(rows(souls)).toEqual(['First', 'Second', 'Third']);
    expect(rows(within(outline).getByRole('region', { name: 'Not in an area' }))).toEqual(['Outside']);
    // The board is a section with its name on a button that folds it.
    const toggle = within(outline).getByRole('button', { name: 'Magic' });
    expect(toggle.closest('h3')).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(outline).queryByRole('region', { name: 'Souls' })).toBeNull();
  });

  it('a row says title, state and connections', async () => {
    const dev = await card('Devourers', 80, 80, { state: 'settled' });
    const others = await Promise.all(['The Emptiness', 'Salt', 'Iron'].map((t, i) => card(t, 400 + i * 300, 80)));
    await store.setLine(pid, dev, others[0]!, { label: 'feeds' });
    await store.setLine(pid, dev, others[1]!, {});
    await store.setLine(pid, others[2]!, dev, {});
    await store.setLine(pid, others[0]!, others[1]!, {});
    const q = await card('', 80, 600, { state: 'question' });
    void q;
    const outline = await openOutline();
    expect(await within(outline).findByRole('button', { name: 'Devourers, Settled, 3 connections' })).toBeVisible();
    expect(within(outline).getByRole('button', { name: 'Iron, Idea, 1 connection' })).toBeVisible();
    expect(within(outline).getByRole('button', { name: 'Untitled card, Open question' })).toBeVisible();
    expect(within(outline).getByRole('checkbox', { name: 'Select “Devourers”' })).not.toBeChecked();
    const row = within(outline).getByRole('button', { name: /^Devourers/ });
    expect(row.textContent).toContain('✓');
    expect(row.textContent).toContain('3 connections');
    expect(within(outline).getByRole('button', { name: /^Untitled card/ }).textContent).toContain('?');
    // An idea has its own mark too: a lightbulb, named by its title.
    expect(within(outline).getByRole('button', { name: /^Iron/ }).querySelector('.world-mark-idea[title="Idea"] svg[data-icon="idea"]')).not.toBeNull();
  });

  it('Add a card puts Untitled card at the board’s free spot and opens its panel with the title selected', async () => {
    await card('Devourers', 80, 80);
    const spot = freeSpot(await world(), magic);
    const outline = await openOutline();
    await userEvent.click(within(outline).getByRole('button', { name: 'Add a card' }));
    const panel = await screen.findByRole('region', { name: 'Card' });
    const title = await within(panel).findByRole('textbox', { name: 'Title' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(title).toHaveValue('Untitled card');
    expect((title as HTMLInputElement).selectionEnd).toBe('Untitled card'.length);
    const made = [...(await world()).cards.values()].find((c) => c.title === 'Untitled card')!;
    expect({ x: made.x, y: made.y, boardId: made.boardId }).toEqual({ ...spot, boardId: magic });
  });

  it('a second Add a card with the panel still open selects the new card’s title', async () => {
    const outline = await openOutline();
    await userEvent.click(await within(outline).findByRole('button', { name: 'Add a card' }));
    const panel = await screen.findByRole('region', { name: 'Card' });
    await waitFor(() => expect(within(panel).getByRole('textbox', { name: 'Title' })).toHaveFocus());
    await userEvent.keyboard('Devourers');
    await waitFor(async () => expect([...(await world()).cards.values()].map((c) => c.title)).toContain('Devourers'));
    await userEvent.click(within(outline).getByRole('button', { name: 'Add a card' }));
    await waitFor(() => expect(within(panel).getByRole('textbox', { name: 'Title' })).toHaveValue('Untitled card'));
    const title = within(panel).getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
    await waitFor(() => expect(title).toHaveFocus());
    expect([title.selectionStart, title.selectionEnd]).toEqual([0, 'Untitled card'.length]);
  });

  it('the panel closes when its card goes to the trash from the selection bar, or with its board', async () => {
    const dev = await card('Devourers', 80, 80);
    const outline = await openOutline();
    await userEvent.click(await within(outline).findByRole('button', { name: /^Devourers/ }));
    const panel = await screen.findByRole('region', { name: 'Card' });
    await within(panel).findByRole('textbox', { name: 'Card text' });
    await userEvent.click(within(outline).getByRole('checkbox', { name: 'Select “Devourers”' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected cards' })).getByRole('button', { name: 'Move to trash' }));
    await waitFor(async () => expect((await world()).cards.get(dev)!.bin).toBe('trash'));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Card' })).toBeNull());
    expect(document.activeElement).not.toBe(document.body);

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await userEvent.click(await within(outline).findByRole('button', { name: /^Devourers/ }));
    await within(await screen.findByRole('region', { name: 'Card' })).findByRole('textbox', { name: 'Card text' });
    const boards = screen.getByRole('navigation', { name: 'Boards' });
    await userEvent.click(within(boards).getByRole('button', { name: 'Menu for the board “Magic”' }));
    await userEvent.click(within(boards).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Card' })).toBeNull());
  });

  it('the same sentence twice in a row is said twice: the status line empties in between', async () => {
    await card('Devourers', 80, 80);
    const outline = await openOutline();
    const status = screen.getAllByRole('status').find((el) => el.closest('.world-said'))!;
    const seen: string[] = [];
    new MutationObserver(() => seen.push(status.textContent ?? '')).observe(status, { childList: true, characterData: true, subtree: true });
    const trash = async () => {
      await userEvent.click(await within(outline).findByRole('checkbox', { name: 'Select “Devourers”' }));
      await userEvent.click(within(screen.getByRole('region', { name: 'Selected cards' })).getByRole('button', { name: 'Move to trash' }));
      await waitFor(() => expect(status).toHaveTextContent('Moved “Devourers” to the trash.'));
    };
    await trash();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(status).toHaveTextContent('Undone.'));
    seen.length = 0;
    await trash();
    expect(seen.filter((t) => t === '').length).toBeGreaterThan(0);
  });

  it('an Undo that can no longer apply in full restores what it can and says so', async () => {
    const a = await card('Devourers', 80, 80);
    const b = await card('Salt', 400, 80);
    const outline = await openOutline();
    await userEvent.click(await within(outline).findByRole('checkbox', { name: 'Select “Devourers”' }));
    await userEvent.click(within(outline).getByRole('checkbox', { name: 'Select “Salt”' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected cards' })).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByText('Moved 2 cards to the trash.')).toBeVisible();
    // Restored from the Trash screen (another tab, say) before Undo is pressed.
    await store.restoreCard(pid, a);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    // The other card came back: partly undone, not failed.
    expect(await screen.findByText('Some of that could not be undone.')).toBeVisible();
    await waitFor(async () => expect((await world()).cards.get(b)!.bin).toBe('no'));
  });

  it('ticking two rows and Move to trash trashes both, with Undo', async () => {
    const a = await card('Devourers', 80, 80);
    const b = await card('Salt', 400, 80);
    await card('Iron', 700, 80);
    const outline = await openOutline();
    await userEvent.click(await within(outline).findByRole('checkbox', { name: 'Select “Devourers”' }));
    await userEvent.click(within(outline).getByRole('checkbox', { name: 'Select “Salt”' }));
    const bar = screen.getByRole('region', { name: 'Selected cards' });
    expect(within(bar).getByText('2 cards selected')).toBeVisible();
    await userEvent.click(within(bar).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByText('Moved 2 cards to the trash.')).toBeVisible();
    await waitFor(async () => expect([(await world()).cards.get(a)!.bin, (await world()).cards.get(b)!.bin]).toEqual(['trash', 'trash']));
    expect(within(outline).queryByRole('button', { name: /^Devourers/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect([(await world()).cards.get(a)!.bin, (await world()).cards.get(b)!.bin]).toEqual(['no', 'no']));
    expect(await within(outline).findByRole('button', { name: /^Devourers/ })).toBeVisible();
  });

  it('after the bar’s Move to trash or Move to board…, and after Delete area, focus is on the board’s fold button', async () => {
    const places = await store.createBoard(pid, 'Places');
    await store.setArea(pid, magic, 'area00000001', { name: 'Souls', rect: { x: 0, y: 0, w: 300, h: 300 } });
    await card('Devourers', 80, 80);
    await card('Salt', 400, 80);
    const outline = await openOutline();
    const fold = (name: string) => within(outline).getByRole('button', { name });
    await userEvent.click(await within(outline).findByRole('checkbox', { name: 'Select “Salt”' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected cards' })).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByText('Moved “Salt” to the trash.')).toBeVisible();
    await waitFor(() => expect(fold('Magic')).toHaveFocus());

    await userEvent.click(within(outline).getByRole('checkbox', { name: 'Select “Devourers”' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected cards' })).getByRole('button', { name: 'Move to board…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Devourers” to…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Places' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Moved “Devourers” to the board “Places”.')).toBeVisible();
    await waitFor(async () => expect((await world()).cards.size && [...(await world()).cards.values()].find((c) => c.title === 'Devourers')!.boardId).toBe(places));
    await waitFor(() => expect(fold('Places')).toHaveFocus());

    await userEvent.click(within(outline).getByRole('button', { name: 'Menu for the area “Souls”' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete area' }));
    expect(await screen.findByText('Deleted the area “Souls”. Its cards stay where they are.')).toBeVisible();
    await waitFor(() => expect(fold('Magic')).toHaveFocus());
  });

  it('after a board goes to the trash, focus is on the open board, or on Add a board when none is left', async () => {
    await store.createBoard(pid, 'Places');
    await openOutline();
    const boards = screen.getByRole('navigation', { name: 'Boards' });
    await userEvent.click(await within(boards).findByRole('button', { name: 'Menu for the board “Magic”' }));
    await userEvent.click(within(boards).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByText('Moved the board “Magic” to the trash.')).toBeVisible();
    await waitFor(() => expect(within(boards).getByRole('button', { name: 'Places' })).toHaveFocus());
    await userEvent.click(within(boards).getByRole('button', { name: 'Menu for the board “Places”' }));
    await userEvent.click(within(boards).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByText('Moved the board “Places” to the trash.')).toBeVisible();
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName('Add a board'));
  });

  it('a card with no placing is listed under Not on a board yet and Move to board… places it', async () => {
    const id = 'cccccccccc01';
    await (store as unknown as { putFile(p: string, path: string, text: string): Promise<void> }).putFile(
      pid,
      cardTextPath(id),
      serializeCardFile({ id, title: 'Drifter', updated: '2026-12-01T10:00:00.000Z' }, 'Arrived alone.'),
    );
    const outline = await openOutline();
    const unplaced = await within(outline).findByRole('region', { name: 'Not on a board yet' });
    expect(rows(unplaced)).toEqual(['Drifter']);
    await userEvent.click(within(unplaced).getByRole('checkbox', { name: 'Select “Drifter”' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected cards' })).getByRole('button', { name: 'Move to board…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Drifter” to…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Magic' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Moved “Drifter” to the board “Magic”.')).toBeVisible();
    await waitFor(async () => expect((await world()).cards.get(id)!.boardId).toBe(magic));
    await waitFor(() => expect(within(outline).queryByRole('region', { name: 'Not on a board yet' })).toBeNull());
    expect(useWorld.getState().world.unplaced).toEqual([]);
  });

  it('Move up is disabled on the first board', async () => {
    const places = await store.createBoard(pid, 'Places');
    await openOutline();
    const boards = screen.getByRole('navigation', { name: 'Boards' });
    await userEvent.click(within(boards).getByRole('button', { name: 'Menu for the board “Magic”' }));
    expect(within(boards).getByRole('button', { name: 'Move up' })).toBeDisabled();
    expect(within(boards).getByRole('button', { name: 'Move down' })).toBeEnabled();
    await userEvent.click(within(boards).getByRole('button', { name: 'Move down' }));
    await waitFor(() => expect(useWorld.getState().world.boards.map((b) => b.id)).toEqual([places, magic]));
    expect(within(boards).getAllByRole('button', { name: /^(Magic|Places)$/ }).map((b) => b.textContent)).toEqual(['Places', 'Magic']);
  });
});
