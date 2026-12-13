// The card panel's dialogs (Task 5): Link to…, Move to board…, Move to an area, Send to Sideworld.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { useWorld } from './useWorld';
import { buildWorld } from '../world/model';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let magic: string;
let multiverse: string;
let dev: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  magic = await store.createBoard(pid, 'Magic');
  multiverse = await store.createBoard(pid, 'Multiverse');
  dev = await store.createCard(pid, { boardId: magic, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
  rememberWorldView(pid, { mode: 'outline', boardId: magic });
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  localStorage.clear();
});

const world = async () => buildWorld(await store.worldFiles(pid));

async function openPanel(title = 'Devourers') {
  openApp(worldHref(pid));
  const outline = await screen.findByRole('region', { name: 'Outline' });
  await userEvent.click(await within(outline).findByRole('button', { name: new RegExp(`^${title}`) }));
  const panel = await screen.findByRole('region', { name: 'Card' });
  await within(panel).findByRole('textbox', { name: 'Card text' });
  return panel;
}
const options = (dialog: HTMLElement) => within(dialog).queryAllByRole('radio').map((r) => r.closest('label')!.textContent);

describe('Link to…', () => {
  it('finds a card on another board by a word of its title, then of its text; it never offers the card itself or a card in the trash', async () => {
    const empt = await store.createCard(pid, { boardId: multiverse, title: 'The Emptiness', body: 'Where hunger ends.', x: 80, y: 80 });
    const gone = await store.createCard(pid, { boardId: multiverse, title: 'Empty jar', x: 400, y: 80 });
    await store.trashCards(pid, [gone]);
    await store.createCard(pid, { boardId: magic, title: 'Salt', body: 'Devourers want it.', x: 400, y: 80 });
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Link to…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link “Devourers” to…' });
    const search = within(dialog).getByRole('searchbox', { name: 'Search cards' });
    await userEvent.type(search, 'empt');
    await waitFor(() => expect(options(dialog)).toEqual(['The Emptiness · Multiverse']));
    await userEvent.clear(search);
    await userEvent.type(search, 'hunger');
    await waitFor(() => expect(options(dialog)).toEqual(['The Emptiness · Multiverse']));
    await userEvent.clear(search);
    await userEvent.type(search, 'devourers');
    // Its own title matches nothing: Salt is found by its text.
    await waitFor(() => expect(options(dialog)).toEqual(['Salt · Magic']));
    await userEvent.clear(search);
    await userEvent.type(search, 'zzz');
    expect(await within(dialog).findByText('No card matches.')).toBeVisible();
    await userEvent.clear(search);
    await userEvent.type(search, 'empt');
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'The Emptiness · Multiverse' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Label (optional)' }), 'feeds');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    expect(await screen.findByText('Linked “Devourers” to “The Emptiness”.')).toBeVisible();
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: dev, to: empt, label: 'feeds' }]));
    expect(await within(screen.getByRole('region', { name: 'Card' })).findByRole('button', { name: 'feeds → The Emptiness · Multiverse' })).toBeVisible();
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Card' })).getByRole('button', { name: 'Link to…' })).toHaveFocus());
  });

  it('says when there are more than 50 results', async () => {
    for (let i = 0; i < 52; i++) await store.createCard(pid, { boardId: multiverse, title: `Star ${i}`, x: 80 + i * 300, y: 80 });
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Link to…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link “Devourers” to…' });
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search cards' }), 'star');
    expect(await within(dialog).findByText('Showing the first 50. Type more to narrow it down.')).toBeVisible();
    expect(within(dialog).getAllByRole('radio')).toHaveLength(50);
  });

  it('a second link the same way changes the label and says nothing is added', async () => {
    const empt = await store.createCard(pid, { boardId: multiverse, title: 'The Emptiness', x: 80, y: 80 });
    await store.setLine(pid, dev, empt, { label: 'feeds' });
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Link to…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link “Devourers” to…' });
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search cards' }), 'empt');
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'The Emptiness · Multiverse' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Label (optional)' }), 'starves');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    expect(await screen.findByText('“Devourers” was already linked to “The Emptiness”, so nothing was added. The label is now “starves”.')).toBeVisible();
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: dev, to: empt, label: 'starves' }]));
  });

  it('Ctrl+Z after a new label leaves a newer label from another device, and says so', async () => {
    const empt = await store.createCard(pid, { boardId: multiverse, title: 'The Emptiness', x: 80, y: 80 });
    await store.setLine(pid, dev, empt, { label: 'feeds' });
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Link to…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link “Devourers” to…' });
    await userEvent.type(within(dialog).getByRole('searchbox', { name: 'Search cards' }), 'empt');
    await userEvent.click(await within(dialog).findByRole('radio', { name: 'The Emptiness · Multiverse' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Label (optional)' }), 'starves');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    await screen.findByText(/The label is now “starves”\./);
    // Another device writes a newer label.
    await useWorld.getState().act((s, p) => s.setLine(p, dev, empt, { label: 'devours' }));
    await userEvent.click(screen.getByRole('heading', { level: 2, name: /Rule the World/ }));
    screen.getByRole('heading', { level: 2, name: /Rule the World/ }).focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('That could not be undone.')).toBeVisible();
    expect((await world()).lines).toEqual([{ from: dev, to: empt, label: 'devours' }]);
  });

  it('Cancel links nothing', async () => {
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Link to…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link “Devourers” to…' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Link to…' })).toHaveFocus());
  });
});

describe('Move to board… and Move to area…', () => {
  it('moves the card to another board in free space, its lines kept', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    await store.setLine(pid, dev, salt, {});
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Move to board…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Devourers” to…' });
    expect(options(dialog)).toEqual(['Magic', 'Multiverse']);
    expect(within(dialog).getByRole('radio', { name: 'Magic' })).toBeChecked();
    // Its own board would move it nowhere.
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Multiverse' }));
    expect(within(dialog).getByRole('button', { name: 'Move' })).toBeEnabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Moved “Devourers” to the board “Multiverse”.')).toBeVisible();
    await waitFor(async () => expect((await world()).cards.get(dev)!.boardId).toBe(multiverse));
    expect((await world()).lines).toEqual([{ from: dev, to: salt, label: '' }]);
  });

  it('moves the card into an area of its board, and out of it', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Souls', rect: { x: 1000, y: 1000, w: 600, h: 400 } });
    const panel = await openPanel();
    expect(within(panel).getByText('Not in an area')).toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: 'Move to area…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Devourers” to an area' });
    expect(options(dialog)).toEqual(['Souls', 'Not in an area']);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Souls' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await within(screen.getByRole('region', { name: 'Card' })).findByText('Area: Souls')).toBeVisible();
    await userEvent.click(within(screen.getByRole('region', { name: 'Card' })).getByRole('button', { name: 'Move to area…' }));
    const again = await screen.findByRole('dialog', { name: 'Move “Devourers” to an area' });
    await userEvent.click(within(again).getByRole('radio', { name: 'Not in an area' }));
    await userEvent.click(within(again).getByRole('button', { name: 'Move' }));
    expect(await within(screen.getByRole('region', { name: 'Card' })).findByText('Not in an area')).toBeVisible();
  });
});

describe('Move to area… after a sync pass', () => {
  it('a card a sync pass moved off the board meanwhile is not moved, and it says it could not be done', async () => {
    await store.setArea(pid, magic, 'area00000001', { name: 'Souls', rect: { x: 1000, y: 1000, w: 600, h: 400 } });
    const panel = await openPanel();
    await userEvent.click(within(panel).getByRole('button', { name: 'Move to area…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Devourers” to an area' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Souls' }));
    await store.placeCards(pid, [{ id: dev, boardId: multiverse, x: 80, y: 600 }]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await screen.findByText('That could not be done: the board has changed.')).toBeVisible();
    expect((await world()).cards.get(dev)).toMatchObject({ boardId: multiverse, x: 80, y: 600 });
  });
});

describe('Send to Sideworld', () => {
  it('Send to Sideworld makes an entry of the chosen kind with the card’s title and text, and later edits to either leave the other', async () => {
    const panel = await openPanel();
    const { editor } = await findEditor('Card text');
    typeAtEnd(editor, ' And iron.'); // typed, not saved yet: the entry has it all the same
    await userEvent.click(within(panel).getByRole('button', { name: 'Send to Sideworld…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send “Devourers” to Sideworld' });
    expect(within(dialog).getByText('This makes a story bible entry with the card’s title and text. It is a copy: later changes to one do not change the other.')).toBeVisible();
    await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Kind of entry' }), 'Place');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('“Devourers” is now a story bible entry.')).toBeVisible();
    const entries = await store.bibleIndex(pid);
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry).toMatchObject({ title: 'Devourers', type: 'place', extra: { fromCard: dev } });
    expect((await store.readBibleEntry(pid, entry.id)).body).toBe('They eat salt. And iron.');
    expect((await world()).cards.get(dev)!.sideworld).toBe(entry.id);
    expect(await within(screen.getByRole('region', { name: 'Card' })).findByRole('link', { name: 'Open in Sideworld' })).toBeVisible();
    // Later edits to one leave the other.
    typeAtEnd(editor, ' Later.');
    await flushPendingSave();
    await waitFor(async () => expect((await store.readCard(pid, dev)).body).toBe('They eat salt. And iron. Later.'));
    expect((await store.readBibleEntry(pid, entry.id)).body).toBe('They eat salt. And iron.');
    const e = await store.readBibleEntry(pid, entry.id);
    await store.writeBibleEntry(pid, e.meta, 'Changed in Sideworld.');
    expect((await store.readCard(pid, dev)).body).toBe('They eat salt. And iron. Later.');
  });
});

describe('a state change undone', () => {
  it('Ctrl+Z after a state change leaves a newer state from another device, and says so', async () => {
    const panel = await openPanel();
    const state = within(panel).getByRole('group', { name: 'State' });
    await userEvent.click(within(state).getByRole('radio', { name: 'Settled' }));
    await waitFor(async () => expect((await world()).cards.get(dev)!.state).toBe('settled'));
    await useWorld.getState().act((s, p) => s.placeCards(p, [{ id: dev, state: 'question' }]));
    screen.getByRole('heading', { level: 2, name: /Rule the World/ }).focus();
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('That could not be undone.')).toBeVisible();
    expect((await world()).cards.get(dev)!.state).toBe('question');
  });
});

describe('part of a step undone', () => {
  it('when one of two cards changed since, Undo puts the other back and says some of it could not be undone', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    openApp(worldHref(pid));
    await userEvent.click(await screen.findByRole('button', { name: 'Menu for the board “Magic”' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all cards as…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark all cards on “Magic” as…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Settled' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark' }));
    await screen.findByText('Marked 2 cards as Settled.');
    await useWorld.getState().act((s, p) => s.placeCards(p, [{ id: salt, state: 'question' }]));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Some of that could not be undone.')).toBeVisible();
    const w = await world();
    expect([dev, salt].map((id) => w.cards.get(id)!.state)).toEqual(['idea', 'question']);
  });
});

describe('Merge into… and Mark all cards as…', () => {
  const boardMenu = async (name: string) => {
    await userEvent.click(await screen.findByRole('button', { name: `Menu for the board “${name}”` }));
  };

  it('Merge into… moves the cards into an area named after the board, removes it, and Undo puts everything back', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    await store.setLine(pid, dev, salt, { label: 'craves' });
    await store.createCard(pid, { boardId: multiverse, title: 'Stars', x: 80, y: 80 });
    await store.createBoard(pid, 'Places');
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Magic” into…' });
    expect(options(dialog)).toEqual(['Multiverse', 'Places']);
    expect(
      within(dialog).getByText('Every card of “Magic” moves to the board you choose, into a new area named “Magic”. Lines are kept. The board “Magic” is then removed. Its own areas are not kept.'),
    ).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Merge' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Multiverse' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    expect(await screen.findByText('Merged “Magic” into “Multiverse”.')).toBeVisible();
    await waitFor(async () => expect((await world()).boards.map((b) => b.name)).toEqual(['Multiverse', 'Places']));
    const w = await world();
    const area = w.boards[0]!.areas.find((a) => a.name === 'Magic')!;
    expect(area).toBeTruthy();
    for (const id of [dev, salt]) expect(w.cards.get(id)!.boardId).toBe(multiverse);
    expect(w.lines).toEqual([{ from: dev, to: salt, label: 'craves' }]);
    expect(await screen.findByRole('button', { name: 'Multiverse', current: true })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Undone.')).toBeVisible();
    const back = await world();
    expect(back.boards.map((b) => b.name)).toEqual(['Magic', 'Multiverse', 'Places']);
    expect(back.cards.get(dev)).toMatchObject({ boardId: magic, x: 80, y: 80 });
    expect(back.cards.get(salt)).toMatchObject({ boardId: magic, x: 400, y: 80 });
    expect(back.boards[1]!.areas).toEqual([]);
    expect(back.lines).toEqual([{ from: dev, to: salt, label: 'craves' }]);
  });

  it('undoing a merge after one merged card was moved says only some of it was undone', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Magic” into…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Multiverse' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await screen.findByText('Merged “Magic” into “Multiverse”.');
    // Another device (or the writer, elsewhere) moves one merged card.
    await store.placeCards(pid, [{ id: salt, x: 1200, y: 900 }]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Some of that could not be undone.')).toBeVisible();
    const w = await world();
    expect(w.cards.get(dev)!.boardId).toBe(magic);
    expect(w.cards.get(salt)).toMatchObject({ boardId: multiverse, x: 1200, y: 900 });
  });

  it('Merge into… is one undo step: Ctrl+Z undoes it and Shift+Ctrl+Z merges again', async () => {
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Magic” into…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Multiverse' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await screen.findByText('Merged “Magic” into “Multiverse”.');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(await screen.findByText('Undone.')).toBeVisible();
    expect((await world()).cards.get(dev)!.boardId).toBe(magic);
    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(await screen.findByText('Redone.')).toBeVisible();
    expect((await world()).cards.get(dev)!.boardId).toBe(multiverse);
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect((await world()).cards.get(dev)!.boardId).toBe(magic));
    expect((await world()).boards.find((b) => b.id === multiverse)!.areas).toEqual([]);
  });

  it('Mark all cards as Settled changes every live card of the board and no other', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80, state: 'question' });
    const gone = await store.createCard(pid, { boardId: magic, title: 'Gone', x: 700, y: 80 });
    await store.trashCards(pid, [gone]);
    const stars = await store.createCard(pid, { boardId: multiverse, title: 'Stars', x: 80, y: 80 });
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all cards as…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark all cards on “Magic” as…' });
    expect(options(dialog)).toEqual(['Idea', 'Settled', 'Open question']);
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Settled' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark' }));
    expect(await screen.findByText('Marked 2 cards as Settled.')).toBeVisible();
    const w = await world();
    expect([dev, salt, gone, stars].map((id) => w.cards.get(id)!.state)).toEqual(['settled', 'settled', 'idea', 'idea']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Undone.')).toBeVisible();
    const back = await world();
    expect([dev, salt].map((id) => back.cards.get(id)!.state)).toEqual(['idea', 'question']);
  });

  it('a merge into a board a sync pass took away meanwhile says it could not be done', async () => {
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Magic” into…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Multiverse' }));
    // Another device's change arrives while the dialog is open: the board is in the trash there.
    await store.trashBoard(pid, multiverse);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    expect(await screen.findByText('That could not be done: the board has changed.')).toBeVisible();
    expect((await world()).cards.get(dev)!.boardId).toBe(magic);
  });

  it('Mark all says how many cards it marked: not one a sync pass moved off the board meanwhile', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all cards as…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark all cards on “Magic” as…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Settled' }));
    await store.placeCards(pid, [{ id: salt, boardId: multiverse, x: 80, y: 600 }]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark' }));
    expect(await screen.findByText('Marked 1 card as Settled.')).toBeVisible();
    const w = await world();
    expect([dev, salt].map((id) => w.cards.get(id)!.state)).toEqual(['settled', 'idea']);
    // Its Undo is about the card it marked alone: all of it is undone.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Undone.')).toBeVisible();
    expect((await world()).cards.get(dev)!.state).toBe('idea');
  });

  it('Mark all whose every card a sync pass moved off the board says it could not be done', async () => {
    openApp(worldHref(pid));
    await boardMenu('Magic');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark all cards as…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Mark all cards on “Magic” as…' });
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Settled' }));
    await store.placeCards(pid, [{ id: dev, boardId: multiverse, x: 80, y: 600 }]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark' }));
    expect(await screen.findByText('That could not be done: the board has changed.')).toBeVisible();
    expect((await world()).cards.get(dev)!.state).toBe('idea');
  });
});
