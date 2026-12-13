// A card's side panel (Task 5): title and text through the card draft, state and width in the
// placing, connections as sentences, Flip and Remove, Escape, Sideworld, History.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { useProject } from './useProject';
import { cardPlacingPath, cardTextPath } from '../project/paths';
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
const fileText = async (path: string) => (await store.db.files.get([pid, path]))?.text;

async function openPanel(title = 'Devourers') {
  openApp(worldHref(pid));
  const outline = await screen.findByRole('region', { name: 'Outline' });
  const row = await within(outline).findByRole('button', { name: new RegExp(`^${title}`) });
  await userEvent.click(row);
  const panel = await screen.findByRole('region', { name: 'Card' });
  await within(panel).findByRole('textbox', { name: 'Card text' });
  return { panel, row };
}

describe('the card panel', () => {
  it('typing a title and text is saved through the card draft', async () => {
    const { panel } = await openPanel();
    const title = within(panel).getByRole('textbox', { name: 'Title' });
    expect(title).toHaveValue('Devourers');
    await userEvent.clear(title);
    await userEvent.type(title, 'The Devourers');
    const { editor } = await findEditor('Card text');
    typeAtEnd(editor, ' And iron.');
    await flushPendingSave();
    await waitFor(async () => expect(await store.readCard(pid, dev)).toMatchObject({ meta: { title: 'The Devourers' }, body: 'They eat salt. And iron.' }));
  });

  it('changing the state writes the placing file only', async () => {
    const { panel } = await openPanel();
    const text = await fileText(cardTextPath(dev));
    const state = within(panel).getByRole('group', { name: 'State' });
    expect(within(state).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['Idea', 'Settled', 'Open question']);
    expect(within(state).getByRole('radio', { name: 'Idea' })).toBeChecked();
    await userEvent.click(within(state).getByRole('radio', { name: 'Settled' }));
    await waitFor(async () => expect((await world()).cards.get(dev)!.state).toBe('settled'));
    expect(within(state).getByRole('radio', { name: 'Settled' })).toBeChecked();
    expect(await fileText(cardTextPath(dev))).toBe(text);
    const width = within(panel).getByRole('group', { name: 'Width' });
    await userEvent.click(within(width).getByRole('radio', { name: 'Wide' }));
    await waitFor(async () => expect((await world()).cards.get(dev)!.width).toBe('l'));
    expect(await fileText(cardTextPath(dev))).toBe(text);
  });

  it('a state or width that could not be written goes back to the stored one, and says so', async () => {
    const { panel } = await openPanel();
    const spy = vi.spyOn(store, 'placeCards').mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce(new Error('disk full'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const state = within(panel).getByRole('group', { name: 'State' });
    await userEvent.click(within(state).getByRole('radio', { name: 'Settled' }));
    expect(await screen.findByText('The card’s state could not be changed.')).toBeVisible();
    await waitFor(() => expect(within(state).getByRole('radio', { name: 'Idea' })).toBeChecked());
    const width = within(panel).getByRole('group', { name: 'Width' });
    await userEvent.click(within(width).getByRole('radio', { name: 'Wide' }));
    expect(await screen.findByText('The card’s width could not be changed.')).toBeVisible();
    await waitFor(() => expect(within(width).getByRole('radio', { name: 'Medium' })).toBeChecked());
    expect((await world()).cards.get(dev)!.state).toBe('idea');
    spy.mockRestore();
    quiet.mockRestore();
  });

  it('connections are listed as sentences, out then in, with the board named when it is another', async () => {
    const empt = await store.createCard(pid, { boardId: multiverse, title: 'The Emptiness', x: 80, y: 80 });
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    const iron = await store.createCard(pid, { boardId: magic, title: 'Iron', x: 700, y: 80 });
    const rust = await store.createCard(pid, { boardId: multiverse, title: 'Rust', x: 400, y: 80 });
    await store.setLine(pid, dev, empt, { label: 'feeds' });
    await store.setLine(pid, dev, salt, {});
    await store.setLine(pid, iron, dev, { label: 'becomes' });
    await store.setLine(pid, rust, dev, {});
    const { panel } = await openPanel();
    const list = within(panel).getByRole('list', { name: 'Connections' });
    const items = within(list).getAllByRole('listitem');
    // Out, then in; each by the other card's title.
    expect(items.map((li) => within(li).getAllByRole('button')[0]!.textContent)).toEqual([
      '→ Salt',
      'feeds → The Emptiness · Multiverse',
      '← becomes, from Iron',
      '← from Rust · Multiverse',
    ]);
    expect(within(items[1]!).getByRole('textbox', { name: 'Label of the line to The Emptiness' })).toHaveValue('feeds');
    expect(within(items[2]!).getByRole('textbox', { name: 'Label of the line from Iron' })).toHaveValue('becomes');
    expect(within(items[1]!).getByRole('button', { name: 'Flip' })).toBeVisible();
    expect(within(items[1]!).getByRole('button', { name: 'Remove' })).toBeVisible();
    // A connection goes to the card at the other end.
    await userEvent.click(within(items[0]!).getByRole('button', { name: '→ Salt' }));
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Card' })).getByRole('textbox', { name: 'Title' })).toHaveValue('Salt'));
  });

  it('no connections says so', async () => {
    const { panel } = await openPanel();
    expect(within(panel).getByText('No connections yet.')).toBeVisible();
  });

  it('Remove, Flip and a new label are undo steps', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    await store.setLine(pid, dev, salt, { label: 'feeds' });
    const { panel } = await openPanel();
    const undo = async () => {
      screen.getByRole('heading', { level: 4, name: 'Connections' }).focus();
      await userEvent.keyboard('{Control>}z{/Control}');
    };
    await userEvent.click(within(panel).getByRole('button', { name: 'Flip' }));
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: salt, to: dev, label: 'feeds' }]));
    // After each undo the panel's own row is waited for, not only the database: the panel shows the
    // world as it reads it again, a moment later, and a click before that lands on a stale row.
    const row = async (sentence: string) => (await within(panel).findByRole('button', { name: sentence })).closest('li')!;
    await undo();
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: dev, to: salt, label: 'feeds' }]));
    await userEvent.click(within(await row('feeds → Salt')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Removed the line from “Devourers” to “Salt”.')).toBeVisible();
    await waitFor(async () => expect((await world()).lines).toEqual([]));
    await undo();
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: dev, to: salt, label: 'feeds' }]));
    await row('feeds → Salt');
    const label = await within(panel).findByRole('textbox', { name: 'Label of the line to Salt' });
    await userEvent.clear(label);
    await userEvent.type(label, 'starves{Enter}');
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: dev, to: salt, label: 'starves' }]));
    await undo();
    await waitFor(async () => expect((await world()).lines).toEqual([{ from: dev, to: salt, label: 'feeds' }]));
    expect(await row('feeds → Salt')).toBeTruthy();
  });

  it('Remove takes the line away and Flip turns it', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    const iron = await store.createCard(pid, { boardId: magic, title: 'Iron', x: 700, y: 80 });
    await store.setLine(pid, dev, salt, { label: 'feeds' });
    await store.setLine(pid, dev, iron, {});
    await store.setLine(pid, iron, dev, {});
    const { panel } = await openPanel();
    const list = within(panel).getByRole('list', { name: 'Connections' });
    const row = (sentence: string) => within(list).getAllByRole('listitem').find((li) => within(li).queryByRole('button', { name: sentence }))!;
    const toSalt = row('feeds → Salt');
    await userEvent.click(within(toSalt).getByRole('button', { name: 'Flip' }));
    await waitFor(async () => expect((await world()).lines).toContainEqual({ from: salt, to: dev, label: 'feeds' }));
    expect((await world()).lines).not.toContainEqual(expect.objectContaining({ from: dev, to: salt }));
    expect(await within(list).findByRole('button', { name: '← feeds, from Salt' })).toBeVisible();
    // A flip onto a line already there says so and changes nothing.
    const toIron = row('→ Iron');
    await userEvent.click(within(toIron).getByRole('button', { name: 'Flip' }));
    expect(await screen.findByText('There is already a line from “Iron” to “Devourers”.')).toBeVisible();
    await userEvent.click(within(toIron).getByRole('button', { name: 'Remove' }));
    await waitFor(async () => expect((await world()).lines.filter((l) => l.from === dev)).toEqual([]));
    expect(within(list).queryByRole('button', { name: '→ Iron' })).toBeNull();
  });

  it('after Flip, Remove or a label, focus stays in the panel on a connection or the Connections heading', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    const iron = await store.createCard(pid, { boardId: magic, title: 'Iron', x: 700, y: 80 });
    await store.setLine(pid, dev, iron, {});
    await store.setLine(pid, dev, salt, { label: 'feeds' });
    const { panel } = await openPanel();
    const list = within(panel).getByRole('list', { name: 'Connections' });
    // A label: the field keeps focus, and shows what was saved.
    const label = within(list).getByRole('textbox', { name: 'Label of the line to Iron' });
    await userEvent.type(label, 'needs{Enter}');
    await waitFor(async () => expect((await world()).lines).toContainEqual({ from: dev, to: iron, label: 'needs' }));
    expect(await within(list).findByRole('button', { name: 'needs → Iron' })).toBeVisible();
    expect(within(list).getByRole('textbox', { name: 'Label of the line to Iron' })).toHaveFocus();
    expect(within(list).getByRole('textbox', { name: 'Label of the line to Iron' })).toHaveValue('needs');
    // Flip: focus goes to the line, now the other way.
    await userEvent.click(within(within(list).getAllByRole('listitem')[1]!).getByRole('button', { name: 'Flip' }));
    await waitFor(() => expect(within(list).getByRole('button', { name: '← feeds, from Salt' })).toHaveFocus());
    // Remove: focus goes to the next connection, then to the heading when none is left.
    const first = within(list).getAllByRole('listitem')[0]!;
    await userEvent.click(within(first).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(within(panel).getByRole('button', { name: '← feeds, from Salt' })).toHaveFocus());
    await userEvent.click(within(panel).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(within(panel).getByRole('heading', { name: 'Connections' })).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Card' })).toBeNull());
  });

  it('a label typed beside a line is kept', async () => {
    const salt = await store.createCard(pid, { boardId: magic, title: 'Salt', x: 400, y: 80 });
    await store.setLine(pid, dev, salt, {});
    const { panel } = await openPanel();
    const label = within(panel).getByRole('textbox', { name: 'Label of the line to Salt' });
    await userEvent.type(label, 'feeds{Enter}');
    await waitFor(async () => expect((await world()).lines).toContainEqual({ from: dev, to: salt, label: 'feeds' }));
  });

  it('Escape closes the panel and focus returns to the row it was opened from', async () => {
    const { panel } = await openPanel();
    within(panel).getByRole('textbox', { name: 'Title' }).focus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Card' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Devourers/ })).toHaveFocus());
    // Close does the same.
    await userEvent.click(screen.getByRole('button', { name: /^Devourers/ }));
    const again = await screen.findByRole('region', { name: 'Card' });
    await userEvent.click(within(again).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Card' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Devourers/ })).toHaveFocus());
  });

  it('Open in Sideworld shows once sent, and Send to Sideworld… again once the entry is in the trash', async () => {
    const { panel } = await openPanel();
    expect(within(panel).queryByRole('link', { name: 'Open in Sideworld' })).toBeNull();
    // Sent (here through the store, as another tab or device would), then the book is read again.
    const entry = await store.sendCardToSideworld(pid, dev, 'note');
    await act(() => useProject.getState().refreshBook(pid));
    const link = await within(panel).findByRole('link', { name: 'Open in Sideworld' });
    expect(link).toHaveAttribute('href', `#/p/${pid}/b/${entry}`);
    expect(within(panel).queryByRole('button', { name: 'Send to Sideworld…' })).toBeNull();
    await store.trashBibleEntry(pid, entry);
    await act(() => useProject.getState().refreshBook(pid));
    expect(await within(panel).findByRole('button', { name: 'Send to Sideworld…' })).toBeVisible();
    expect(within(panel).queryByRole('link', { name: 'Open in Sideworld' })).toBeNull();
  });

  it('History lists the card’s versions and Restore brings one back', async () => {
    const { meta } = await store.readCard(pid, dev);
    await store.writeCard(pid, meta, 'They eat iron.', { keep: 'replace' });
    const { panel } = await openPanel();
    expect(within(panel).queryByText('Earlier versions of this card, kept on this device only.')).toBeNull();
    await userEvent.click(within(panel).getByText('History', { selector: 'summary' }));
    expect(await within(panel).findByText('Earlier versions of this card, kept on this device only.')).toBeVisible();
    await userEvent.click(await within(panel).findByRole('button', { name: 'View' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore this version' }));
    await waitFor(async () => expect((await store.readCard(pid, dev)).body).toBe('They eat salt.'));
    // The editor shows the restored text (it is made again with it).
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Card' })).getByRole('textbox', { name: 'Card text' })).toHaveTextContent('They eat salt.'));
  });

  it('the placing file is never written by opening a card', async () => {
    const before = await fileText(cardPlacingPath(dev));
    await openPanel();
    expect(await fileText(cardPlacingPath(dev))).toBe(before);
  });
});
