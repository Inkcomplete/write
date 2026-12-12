// The card panel's dialogs (Task 5): Link to…, Move to board…, Move to an area, Send to Sideworld.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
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
