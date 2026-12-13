// Step 8, T6 (plan Task 6; preflight F6, F8, F10, F17–F19, F22, F32, F37, F40): the Trash screen
// and the Trash link in the left column.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, trashHref } from './router';
import { forgetThumbnails } from './pictureThumbs';
import { serializeSceneFile } from '../project/sceneFile';
import { boardFilePath, cardTextPath } from '../project/paths';
import { buildWorld } from '../world/model';
import type { ProjectStore } from '../store/projectStore';

const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

let store: ProjectStore;
let pid: string;
let chapter: string;
let low: string;
let high: string;

const JPEG = (seed = 1, size = 64) => {
  const b = new Uint8Array(size).fill(seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  chapter = await store.createFolder(pid, null, 'One', 'chapter');
  low = await addScene(store, pid, chapter, 'Low water', 'The river dropped.');
  high = await addScene(store, pid, chapter, 'High tide', 'The tide rose.');
  forgetThumbnails();
  requestSync.mockReset();
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
});

const page = () => within(screen.getByRole('region', { name: 'Trash' }));
const binder = () => within(screen.getByRole('navigation', { name: /binder/i }));
async function openTrash() {
  openApp(trashHref(pid));
  await screen.findByRole('region', { name: 'Trash' });
}
const trashLink = () => screen.getByRole('link', { name: /^Trash/ });

describe('the Trash screen', () => {
  it('when empty: says so, and where trashed notes are', async () => {
    await openTrash();
    expect(await screen.findByRole('heading', { level: 1, name: 'Trash' })).toBeVisible();
    expect(page().getByText('Things you moved to the trash stay here until you delete them for good.')).toBeVisible();
    expect(await page().findByText('The trash is empty.')).toBeVisible();
    expect(page().getByText('Nothing regretted. Yet.')).toBeVisible();
    expect(page().queryByRole('table')).toBeNull();
    expect(page().getByRole('link', { name: 'Procrastinote page' })).toHaveAttribute('href', `#/p/${pid}/notes?show=trash`);
    expect(page().getByText(/^Notes you moved to the trash are on the/)).toHaveTextContent(
      'Notes you moved to the trash are on the Procrastinote page, under “In the trash”.',
    );
    expect(trashLink()).toHaveTextContent(/^Trash$/);
  });

  it('lists scenes, entries, extra copies and pictures in a real table, newest first, with the count in the left column', async () => {
    await store.trash(pid, low);
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.trashBibleEntry(pid, entry.id);
    await store.keepTrashCopy(pid, serializeSceneFile((await store.readScene(pid, high)).meta, 'Another tide.'));
    const pic = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 40, height: 60 }, '');
    await store.trashPicture(pid, pic.id);
    await openTrash();
    const table = await page().findByRole('table', { name: 'Trash' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Kind', 'Moved to trash', 'Size', 'Actions']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual([
      'Picture',
      'High tide (this device)A second copy that syncing kept so no text was lost.',
      'Mara',
      'Low water',
    ]);
    expect(rows.map((r) => within(r).getAllByRole('cell')[0]!.textContent)).toEqual(['Picture', 'Extra copy', 'Story bible entry', 'Scene']);
    expect(page().getByText(/^4 items · \d+ kB$/)).toBeVisible();
    expect(trashLink()).toHaveTextContent('Trash · 4');
    expect(trashLink()).toHaveAttribute('aria-current', 'page');
  });

  it('restores a scene to its place, says where, offers to open it; the row and the count follow', async () => {
    await store.trash(pid, low);
    await store.trash(pid, high);
    const user = userEvent.setup();
    await openTrash();
    await waitFor(() => expect(trashLink()).toHaveTextContent('Trash · 2'));
    await user.click(await page().findByRole('button', { name: 'Restore Low water' }));
    expect(await page().findByText('Restored “Low water” to its place in “One”.')).toBeVisible();
    expect(page().getByRole('link', { name: 'Open it' })).toHaveAttribute('href', bookHref(pid, low));
    await waitFor(() => expect(trashLink()).toHaveTextContent('Trash · 1'));
    expect(page().queryByRole('rowheader', { name: 'Low water' })).toBeNull();
    await waitFor(() => expect(page().getByRole('button', { name: 'View High tide' })).toHaveFocus());
    expect(await binder().findByRole('link', { name: 'Low water' })).toBeVisible();
    expect((await store.readScene(pid, low)).body).toBe('The river dropped.');
    expect(requestSync).toHaveBeenCalledWith('edit');
  });

  it('deletes for good only after asking (Cancel first), then moves focus to the empty message', async () => {
    await store.trash(pid, low);
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'Delete Low water for good' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText('Delete “Low water” for good? This cannot be undone. Its earlier versions are deleted too.')).toBeVisible();
    expect(ask.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(ask.getByRole('button', { name: 'Delete for good' }));
    expect(await page().findByText('Deleted “Low water” for good.')).toBeVisible();
    expect(await page().findByText('The trash is empty.')).toBeVisible();
    await waitFor(() => expect(page().getByText('The trash is empty.').parentElement).toHaveFocus());
    expect(await store.trashIndex(pid)).toEqual([]);
    expect((await store.readScene(pid, high)).body).toBe('The tide rose.');
  });

  it('a picture: its own question when deleted for good', async () => {
    const pic = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 40, height: 60 }, 'A heron');
    await store.trashPicture(pid, pic.id);
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'Delete A heron for good' }));
    expect(within(await screen.findByRole('dialog')).getByText('Delete this picture for good? This cannot be undone.')).toBeVisible();
  });

  it('empties the trash after asking, and counts what went', async () => {
    await store.trash(pid, low);
    await store.trash(pid, high);
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'Empty the trash' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText('Delete all 2 items in the trash for good? This cannot be undone.')).toBeVisible();
    expect(ask.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(ask.getByRole('button', { name: 'Delete for good' }));
    expect(await page().findByText('Deleted 2 items for good.')).toBeVisible();
    await waitFor(() => expect(trashLink()).toHaveTextContent(/^Trash$/));
  });

  it('Empty the trash asks with the count as it is now, when a file arrives while it asks (M2)', async () => {
    await store.trash(pid, low);
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'Empty the trash' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText('Delete the 1 item in the trash for good? This cannot be undone.')).toBeVisible();
    await act(async () => {
      await store.trash(pid, high);
    });
    expect(await ask.findByText('Delete all 2 items in the trash for good? This cannot be undone.')).toBeVisible();
  });

  it('View says so when the text cannot be read, or has gone; and when an earlier version cannot be read (M3)', async () => {
    await store.writeScene(pid, (await store.readScene(pid, low)).meta, 'The river dropped fast.');
    await store.trash(pid, low);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    await openTrash();
    const read = vi.spyOn(store, 'readTrashText').mockRejectedValueOnce(new Error('out of reach')).mockResolvedValueOnce(null);
    await user.click(await page().findByRole('button', { name: 'View Low water' }));
    let dialog = within(await screen.findByRole('dialog', { name: 'Low water' }));
    expect(await dialog.findByText('Could not read this text. Try again.')).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'Close' }));
    await user.click(page().getByRole('button', { name: 'View Low water' }));
    dialog = within(await screen.findByRole('dialog', { name: 'Low water' }));
    expect(await dialog.findByText('This is no longer in the trash.')).toBeVisible();
    read.mockRestore();
    vi.spyOn(store.history, 'readVersion').mockRejectedValueOnce(new Error('out of reach'));
    await user.click(dialog.getByRole('button', { name: 'View' }));
    expect(await dialog.findByText('Could not read this version. Try again.')).toBeVisible();
    // The text is a named region, reachable from the keyboard (M11).
    expect(dialog.getByRole('region', { name: 'Low water' })).toHaveAttribute('tabindex', '0');
  });

  it('the tables keep their roles on a small screen (M11)', async () => {
    await store.trash(pid, low);
    await openTrash();
    const table = await page().findByRole('table');
    expect(table).toHaveAttribute('role', 'table');
    expect(table.querySelectorAll('[role="row"]')).toHaveLength(2);
    expect(table.querySelectorAll('[role="columnheader"]')).toHaveLength(5);
    expect(table.querySelectorAll('[role="rowheader"]')).toHaveLength(1);
    expect(table.querySelectorAll('[role="cell"]')).toHaveLength(4);
    expect(table.querySelectorAll('[role="rowgroup"]')).toHaveLength(2);
  });

  it('says the storage keeps its own bin for a book kept in Google Drive', async () => {
    await store.trash(pid, low);
    vi.spyOn(store, 'getBinding').mockResolvedValue({ provider: 'gdrive', ref: {} });
    await openTrash();
    expect(await page().findByText('Google Drive keeps deleted files in its own bin for a while.')).toBeVisible();
  });

  it('views a trashed scene read-only, with its earlier versions', async () => {
    await store.writeScene(pid, (await store.readScene(pid, low)).meta, 'The river dropped fast.');
    await store.trash(pid, low);
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'View Low water' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Low water' }));
    expect(await dialog.findByText('The river dropped fast.')).toBeVisible();
    expect(dialog.queryByRole('textbox')).toBeNull();
    expect(dialog.getByRole('heading', { name: 'Earlier versions' })).toBeVisible();
    await user.click(dialog.getByRole('button', { name: 'View' }));
    expect(await dialog.findByText('The river dropped.')).toBeVisible();
    expect(dialog.queryByRole('button', { name: /Restore/ })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists text removed from the trash on another device, and restores it as new', async () => {
    const meta = (await store.readScene(pid, low)).meta;
    await act(async () => {
      await store.history.keep(pid, 'trash/gone00000001.md', serializeSceneFile({ ...meta, id: 'gone00000001', title: 'The ferry' }, 'The ferry sank.'), 'remote-delete', 'The ferry');
    });
    const user = userEvent.setup();
    await openTrash();
    const section = within(await screen.findByRole('region', { name: 'Removed from the trash on another device' }));
    expect(section.getByText('Another device deleted these for good. This device kept their text.')).toBeVisible();
    const table = section.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Kind', 'Removed', 'Actions']);
    expect(trashLink()).toHaveTextContent(/^Trash$/); // not counted (F32)
    await user.click(section.getByRole('button', { name: 'Restore The ferry as new' }));
    expect(await page().findByText('Restored “The ferry” to the end of the book.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Removed from the trash on another device' })).toBeNull());
    expect(await binder().findByRole('link', { name: 'The ferry' })).toBeVisible();
  });

  it('a failed Restore as new says so and gives focus back to its row (M11)', async () => {
    const meta = (await store.readScene(pid, low)).meta;
    await store.history.keep(pid, 'trash/gone00000001.md', serializeSceneFile({ ...meta, id: 'gone00000001', title: 'The ferry' }, 'The ferry sank.'), 'remote-delete', 'The ferry');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'restoreRemoved').mockRejectedValue(new Error('disk full'));
    const user = userEvent.setup();
    await openTrash();
    const section = within(await screen.findByRole('region', { name: 'Removed from the trash on another device' }));
    await user.click(section.getByRole('button', { name: 'Restore The ferry as new' }));
    expect(await page().findByRole('alert')).toHaveTextContent('Something went wrong. What is still listed here is still in the trash.');
    await waitFor(() => expect(section.getByRole('button', { name: 'View The ferry' })).toHaveFocus());
  });

  it('deletes removed text for good after asking', async () => {
    const meta = (await store.readScene(pid, low)).meta;
    await store.history.keep(pid, 'trash/gone00000001.md', serializeSceneFile({ ...meta, id: 'gone00000001', title: 'The ferry' }, 'The ferry sank.'), 'remote-delete', 'The ferry');
    const user = userEvent.setup();
    await openTrash();
    const section = within(await screen.findByRole('region', { name: 'Removed from the trash on another device' }));
    await user.click(section.getByRole('button', { name: 'Delete The ferry for good' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText('Delete “The ferry” for good? This cannot be undone.')).toBeVisible();
    await user.click(ask.getByRole('button', { name: 'Delete for good' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Removed from the trash on another device' })).toBeNull());
    expect(await store.history.historySize(pid, 'gone00000001')).toEqual({ versions: 0, bytes: 0 });
  });

  it('while a row’s restore runs, that row’s actions and Empty the trash wait for it', async () => {
    await store.trash(pid, low);
    await store.trash(pid, high);
    const real = store.restoreFromTrash.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'restoreFromTrash').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'Restore Low water' }));
    for (const name of ['View Low water', 'Restore Low water', 'Delete Low water for good', 'Empty the trash']) expect(page().getByRole('button', { name })).toBeDisabled();
    expect(page().getByRole('button', { name: 'Restore High tide' })).toBeEnabled();
    expect(store.restoreFromTrash).toHaveBeenCalledTimes(1);
    await act(async () => release());
    expect(await page().findByText('Restored “Low water” to its place in “One”.')).toBeVisible();
    await waitFor(() => expect(page().getByRole('button', { name: 'Empty the trash' })).toBeEnabled());
  });

  it('while a delete for good runs, that row waits too', async () => {
    await store.trash(pid, low);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = store.deleteForGood.bind(store);
    vi.spyOn(store, 'deleteForGood').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    const user = userEvent.setup();
    await openTrash();
    await user.click(await page().findByRole('button', { name: 'Delete Low water for good' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
    for (const name of ['View Low water', 'Restore Low water', 'Delete Low water for good', 'Empty the trash']) expect(page().getByRole('button', { name })).toBeDisabled();
    await act(async () => release());
    expect(await page().findByText('The trash is empty.')).toBeVisible();
  });

  it('the Trash link is the last of the left column’s book links', async () => {
    openApp(bookHref(pid));
    await screen.findByRole('link', { name: /^Trash/ });
    const files = document.querySelector('.binder-files')!;
    expect(files.lastElementChild).toBe(trashLink());
  });
});

describe('cards and boards of Rule the World in the trash', () => {
  const world = async () => buildWorld(await store.worldFiles(pid));

  it('a trashed board is one row, Board: Magic, 12 cards, and its cards are not listed', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    for (let i = 0; i < 12; i++) await store.createCard(pid, { boardId: magic, title: `Soul ${i}`, x: 80 + i * 300, y: 80 });
    await store.trashBoard(pid, magic);
    const single = await store.createBoard(pid, 'Places');
    await store.createCard(pid, { boardId: single, title: 'Harbour', x: 80, y: 80 });
    await store.trashBoard(pid, single);
    await openTrash();
    const row = await page().findByRole('row', { name: /Board: Magic, 12 cards/ });
    expect(within(row).getByRole('rowheader')).toHaveTextContent('Board: Magic, 12 cards');
    expect(within(row).getByRole('cell', { name: 'Board' })).toBeVisible();
    expect(within(page().getByRole('row', { name: /Places/ })).getByRole('rowheader')).toHaveTextContent('Board: Places, 1 card');
    expect(page().queryByText(/Soul \d/)).toBeNull();
    expect(page().queryByText('Harbour')).toBeNull();
    // A board has no View.
    expect(within(row).queryByRole('button', { name: /^View/ })).toBeNull();
  });

  it('a card trashed on its own is a row of its own; View shows its text', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const dev = await store.createCard(pid, { boardId: magic, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    const blank = await store.createCard(pid, { boardId: magic, title: '', x: 400, y: 80 });
    await store.trashCards(pid, [dev, blank]);
    await openTrash();
    const row = await page().findByRole('row', { name: /Devourers/ });
    expect(within(row).getByRole('cell', { name: 'Card' })).toBeVisible();
    expect(await page().findByRole('rowheader', { name: 'Untitled card' })).toBeVisible();
    await userEvent.click(within(row).getByRole('button', { name: 'View Devourers' }));
    const dialog = await screen.findByRole('dialog', { name: 'Devourers' });
    expect(await within(dialog).findByText('They eat salt.')).toBeVisible();
  });

  it('a card restored to its own board says so, with a link to it', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Restore Devourers' }));
    expect(await page().findByText(/^Restored “Devourers” to the board “Magic”\.$/)).toBeVisible();
    expect(page().getByRole('link', { name: 'Open it' })).toHaveAttribute('href', `#/p/${pid}/world?board=${magic}&card=${card}`);
  });

  it('a card whose board is gone goes to the first board, and says its own board is gone', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const multiverse = await store.createBoard(pid, 'Multiverse');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await store.trashBoard(pid, magic);
    await store.deleteForGood(pid, boardFilePath(magic));
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Restore Devourers' }));
    expect(await page().findByText(/^Restored “Devourers” to the board “Multiverse”\. Its own board is gone\.$/)).toBeVisible();
    expect(page().getByRole('link', { name: 'Open it' })).toHaveAttribute('href', `#/p/${pid}/world?board=${multiverse}&card=${card}`);
  });

  it('a card whose board is in the trash (not gone) says its own board is in the trash', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    await store.createBoard(pid, 'Multiverse');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await store.trashBoard(pid, magic);
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Restore Devourers' }));
    expect(await page().findByText(/^Restored “Devourers” to the board “Multiverse”\. Its own board is in the trash\.$/)).toBeVisible();
  });

  it('a card whose board is in the trash, with no other board, says a new board and that its own is in the trash', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await store.trashBoard(pid, magic);
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Restore Devourers' }));
    expect(await page().findByText(/^Restored “Devourers” to a new board, “Restored cards”\. Its own board is in the trash\.$/)).toBeVisible();
  });

  it('a card with no board to go to makes Restored cards, and says so', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await store.trashBoard(pid, magic);
    await store.deleteForGood(pid, boardFilePath(magic));
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Restore Devourers' }));
    expect(await page().findByText(/^Restored “Devourers” to a new board, “Restored cards”\. Its own board is gone\.$/)).toBeVisible();
    expect((await world()).boards.map((b) => b.name)).toEqual(['Restored cards']);
  });

  it('a board restored says how many cards came back with it, with a link to it', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    for (let i = 0; i < 12; i++) await store.createCard(pid, { boardId: magic, title: `Soul ${i}`, x: 80 + i * 300, y: 80 });
    await store.trashBoard(pid, magic);
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Restore Board: Magic, 12 cards' }));
    expect(await page().findByText(/^Restored the board “Magic” with its 12 cards\.$/)).toBeVisible();
    expect(page().getByRole('link', { name: 'Open it' })).toHaveAttribute('href', `#/p/${pid}/world?board=${magic}`);
    expect((await world()).boards.map((b) => b.name)).toEqual(['Magic']);
  });

  it('Delete for good asks first and then the card’s text file is gone', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    const other = await store.createBoard(pid, 'Places');
    await store.createCard(pid, { boardId: other, title: 'Harbour', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await store.trashBoard(pid, other);
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Delete Board: Places, 1 card for good' }));
    const ask = await screen.findByRole('dialog');
    expect(within(ask).getByText('Delete the board “Places” and its 1 card for good? This cannot be undone.')).toBeVisible();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(await page().findByRole('button', { name: 'Delete Devourers for good' }));
    const sure = await screen.findByRole('dialog');
    expect(within(sure).getByText('Delete “Devourers” for good? This cannot be undone. Its earlier versions are deleted too.')).toBeVisible();
    expect(await store.db.files.get([pid, cardTextPath(card)])).toBeTruthy();
    await userEvent.click(within(sure).getByRole('button', { name: 'Delete for good' }));
    expect(await page().findByText('Deleted “Devourers” for good.')).toBeVisible();
    await waitFor(async () => expect(await store.db.files.get([pid, cardTextPath(card)])).toBeUndefined());
  });

  it('Delete for good on a board takes its cards’ text files too, and leaves other cards', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const kept = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    const places = await store.createBoard(pid, 'Places');
    const harbour = await store.createCard(pid, { boardId: places, title: 'Harbour', x: 80, y: 80 });
    const road = await store.createCard(pid, { boardId: places, title: 'Road', x: 400, y: 80 });
    await store.trashBoard(pid, places);
    await openTrash();
    await userEvent.click(await page().findByRole('button', { name: 'Delete Board: Places, 2 cards for good' }));
    const ask = await screen.findByRole('dialog');
    expect(within(ask).getByText('Delete the board “Places” and its 2 cards for good? This cannot be undone.')).toBeVisible();
    await userEvent.click(within(ask).getByRole('button', { name: 'Delete for good' }));
    expect(await page().findByText('The trash is empty.')).toBeVisible();
    for (const id of [harbour, road]) expect(await store.db.files.get([pid, cardTextPath(id)])).toBeUndefined();
    expect(await store.db.files.get([pid, cardTextPath(kept)])).toBeTruthy();
    const w = await world();
    expect(w.boards.map((b) => b.name)).toEqual(['Magic']);
    expect(w.trashedBoards).toEqual([]);
  });

  it('Empty trash takes cards and boards', async () => {
    const magic = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: magic, title: 'Devourers', x: 80, y: 80 });
    const other = await store.createBoard(pid, 'Places');
    const harbour = await store.createCard(pid, { boardId: other, title: 'Harbour', x: 80, y: 80 });
    await store.trashCards(pid, [card]);
    await store.trashBoard(pid, other);
    await openTrash();
    await page().findByRole('row', { name: /Board: Places, 1 card/ });
    await userEvent.click(page().getByRole('button', { name: 'Empty the trash' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
    expect(await page().findByText('The trash is empty.')).toBeVisible();
    for (const id of [card, harbour]) expect(await store.db.files.get([pid, cardTextPath(id)])).toBeUndefined();
    expect((await world()).boards.map((b) => b.name)).toEqual(['Magic']);
  });
});
