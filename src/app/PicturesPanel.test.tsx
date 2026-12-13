// The Pictures page and the cover (step 7, plan Task 6; preflight F10, F18, F19, F34): the left
// column's cover and link, the page at #/p/<id>/pictures, its menu per picture, and the cover picker.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, picturesHref, worldHref } from './router';
import { forgetThumbnails } from './pictureThumbs';
import { picturesChanged } from './pictureSource';
import { BookPicturesFullError, type ProjectStore } from '../store/projectStore';
import { useSyncStatus } from '../sync/syncScheduler';
import { useProject } from './useProject';

const intake = vi.hoisted(() => vi.fn());
vi.mock('../project/imageIntake', async (importOriginal) => ({ ...(await importOriginal<typeof import('../project/imageIntake')>()), intake }));
const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));
const download = vi.hoisted(() => vi.fn());
vi.mock('./download', () => ({ download }));

let store: ProjectStore;
let pid: string;
const JPEG = (seed = 1, size = 64) => {
  const b = new Uint8Array(size).fill(seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const add = (description: string, seed = 1, size = 64) => store.addPicture(pid, { bytes: JPEG(seed, size), ext: 'jpg', width: 40, height: 60 }, description);

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  forgetThumbnails();
  intake.mockReset();
  intake.mockImplementation(async () => ({ bytes: JPEG(9), ext: 'jpg', width: 1200, height: 800 }));
  requestSync.mockReset();
  download.mockReset();
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
async function openBook() {
  openApp(bookHref(pid));
  await screen.findByRole('navigation', { name: 'Binder' });
}
const page = () => within(screen.getByRole('main'));
async function openPictures() {
  openApp(picturesHref(pid));
  await screen.findByRole('heading', { name: 'Pictures', level: 1 });
}
async function menuOf(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await page().findByRole('button', { name: `Actions for ${name}` }));
  return within(page().getByRole('group', { name: `Actions for ${name}` }));
}

describe('the left column', () => {
  it('has the cover frame and the Pictures link between Sideworld and Export; the header gets no button', async () => {
    await openBook();
    const link = await binder().findByRole('link', { name: 'Pictures' });
    expect(link).toHaveAttribute('href', picturesHref(pid));
    expect(binder().getByRole('button', { name: 'Add a cover' })).toBeVisible();
    // Order: Sideworld, then the cover and the link, then Export.
    const nav = screen.getByRole('navigation', { name: 'Binder' });
    const order = [...nav.querySelectorAll('section.bible, .binder-pictures, .binder-files')].map((e) => e.className.split(' ')[0]);
    expect(order).toEqual(['bible', 'binder-pictures', 'binder-files']);
    expect(within(screen.getByRole('banner')).queryByRole('link', { name: /Pictures/ })).toBeNull();
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: /Pictures/ })).toBeNull();
  });

  it('counts the pictures and shows the cover, the book title as its name', async () => {
    const p = await add('A heron');
    await add('A boat', 2);
    await store.setCover(pid, p.id);
    await openBook();
    expect(await binder().findByRole('link', { name: 'Pictures (2)' })).toBeVisible();
    const cover = await binder().findByRole('button', { name: 'Cover of The Salt Road. Change the cover' });
    await waitFor(() => expect(cover.querySelector('img')).not.toBeNull());
  });

  it('a cover naming a picture not in the list is no cover: the frame says Add a cover', async () => {
    const p = await add('A heron');
    await store.setCover(pid, p.id);
    await store.trashPicture(pid, p.id);
    await openBook();
    expect(await binder().findByRole('button', { name: 'Add a cover' })).toBeVisible();
  });
});

describe('the cover picker', () => {
  it('chooses a picture of the book as the cover, through setCover, and asks for a pass', async () => {
    const user = userEvent.setup();
    const p = await add('A heron');
    const setCover = vi.spyOn(store, 'setCover');
    await openBook();
    await user.click(await binder().findByRole('button', { name: 'Add a cover' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Cover' }));
    // The small picture opens it large first; nothing is changed yet.
    await user.click(await dialog.findByRole('button', { name: 'A heron' }));
    expect(await dialog.findByRole('img', { name: 'A heron' })).toBeVisible();
    expect(setCover).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Back' }));
    const small = await dialog.findByRole('button', { name: 'A heron' });
    await waitFor(() => expect(small).toHaveFocus());
    await user.click(small);
    await user.click(await dialog.findByRole('button', { name: 'Use as cover' }));
    await waitFor(() => expect(setCover).toHaveBeenCalledWith(pid, p.id));
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(useProject.getState().manifest?.cover).toBe(p.id));
    const changed = await binder().findByRole('button', { name: 'Cover of The Salt Road. Change the cover' });
    await waitFor(() => expect(changed).toHaveFocus());
    // The picture that is the cover opens large too, with nothing to choose.
    await user.click(changed);
    const again = within(screen.getByRole('dialog', { name: 'Cover' }));
    await user.click(await again.findByRole('button', { name: 'A heron' }));
    expect(await again.findByText('A heron. This is the cover now.')).toBeVisible();
    expect(again.queryByRole('button', { name: 'Use as cover' })).toBeNull();
  });

  it('a new file becomes the cover (scaled as a cover); No cover leaves the book without one', async () => {
    const user = userEvent.setup();
    await openBook();
    await user.click(await binder().findByRole('button', { name: 'Add a cover' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Cover' }));
    await user.upload(dialog.getByLabelText('Choose a file'), new File([JPEG()], 'cover.jpg', { type: 'image/jpeg' }));
    await waitFor(async () => expect((await store.loadManifest(pid)).cover).toBeTruthy());
    expect(intake).toHaveBeenCalledWith(expect.any(File), 'cover');
    const [{ picture }] = await store.listPictures(pid);
    expect(picture!.description).toBe('Cover of The Salt Road');
    expect((await store.loadManifest(pid)).cover).toBe(picture!.id);
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));

    await user.click(await binder().findByRole('button', { name: 'Cover of The Salt Road. Change the cover' }));
    await user.click(await within(screen.getByRole('dialog', { name: 'Cover' })).findByRole('button', { name: 'No cover' }));
    await waitFor(async () => expect((await store.loadManifest(pid)).cover).toBeUndefined());
    expect(await binder().findByRole('button', { name: 'Add a cover' })).toBeVisible();
  });
});

describe('the Pictures page', () => {
  it('is in the Write view’s main pane with the binder beside it; empty, it says so', async () => {
    await openPictures();
    expect(screen.getByRole('navigation', { name: 'Binder' })).toBeVisible();
    expect(await page().findByText('No pictures yet. Add cover art or pictures for your scenes.')).toBeVisible();
    expect(page().getByLabelText('Add pictures')).toBeInTheDocument();
    expect(page().getByText('Location and camera details are removed from pictures you add.')).toBeVisible();
  });

  it('adds pictures, says how many and how large, and names each by its description', async () => {
    const user = userEvent.setup();
    await add('A heron', 1, 340_000);
    await openPictures();
    expect(await page().findByText('1 picture · 340 kB')).toBeVisible();
    expect(await page().findByRole('img', { name: 'A heron' })).toBeVisible();
    await user.upload(page().getByLabelText('Add pictures'), [new File([JPEG()], 'a.jpg', { type: 'image/jpeg' }), new File([JPEG()], 'b.jpg', { type: 'image/jpeg' })]);
    await waitFor(async () => expect(await store.listPictures(pid)).toHaveLength(3));
    expect(intake).toHaveBeenCalledWith(expect.any(File), 'scene');
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));
    expect(await page().findByText(/^3 pictures · /)).toBeVisible();
    // Added here, they have no description yet: shown as needing one, and named so.
    await waitFor(() => expect(page().getAllByText('Needs a description')).toHaveLength(2));
  });

  it('at 150 MB says so, and does not promise that Move to trash makes room', async () => {
    const user = userEvent.setup();
    vi.spyOn(store, 'addPicture').mockRejectedValue(new BookPicturesFullError());
    await openPictures();
    await user.upload(page().getByLabelText('Add pictures'), new File([JPEG()], 'a.jpg', { type: 'image/jpeg' }));
    const alert = await page().findByRole('alert');
    expect(alert.textContent).toBe(new BookPicturesFullError().message);
    expect(alert.textContent).toMatch(/150 MB/);
    expect(alert.textContent).not.toMatch(/[Rr]emove some/);
  });

  it('Use as cover goes through setCover, then tells the views and asks for a pass', async () => {
    const user = userEvent.setup();
    const p = await add('A heron');
    const setCover = vi.spyOn(store, 'setCover');
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Use as cover' }));
    await waitFor(() => expect(setCover).toHaveBeenCalledWith(pid, p.id));
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));
    expect(await page().findByText('Cover')).toBeVisible();
    expect(await binder().findByRole('button', { name: 'Cover of The Salt Road. Change the cover' })).toBeVisible();
    // The loaded book follows, so the export dialogs see the cover without a reload (step 9 T6).
    await waitFor(() => expect(useProject.getState().manifest?.cover).toBe(p.id));
  });

  it('Edit description changes the list only, never a scene’s line (F18), and asks for a pass', async () => {
    const user = userEvent.setup();
    const p = await add('A heron');
    const line = `![A heron at dawn](images/${p.id}.jpg)`;
    const sceneId = await addScene(store, pid, null, 'Harbour', `The lamp.\n\n${line}`);
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Edit description' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit description' }));
    await user.clear(dialog.getByLabelText('Describe the picture'));
    await user.type(dialog.getByLabelText('Describe the picture'), 'A grey heron');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await store.listPictures(pid))[0]!.picture.description).toBe('A grey heron'));
    expect((await store.readScene(pid, sceneId)).body).toBe(`The lamp.\n\n${line}`);
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));
    expect(await page().findByRole('img', { name: 'A grey heron' })).toBeVisible();
  });

  it('Where it is used lists the scenes and entries as links', async () => {
    const user = userEvent.setup();
    const p = await add('A heron');
    const sceneId = await addScene(store, pid, null, 'Harbour', `![A heron](images/${p.id}.jpg)`);
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Where it is used' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Where it is used' }));
    expect(await dialog.findByRole('link', { name: 'Harbour' })).toHaveAttribute('href', bookHref(pid, sceneId));
  });

  it('Where it is used links a card to its place on the board, an untitled one as Untitled card', async () => {
    const user = userEvent.setup();
    const p = await add('A heron');
    const board = await store.createBoard(pid, 'Places');
    const named = await store.createCard(pid, { boardId: board, title: 'Harbour', body: `![A heron](images/${p.id}.jpg)`, x: 80, y: 80 });
    const untitled = await store.createCard(pid, { boardId: board, title: '', body: `![A heron](images/${p.id}.jpg)`, x: 400, y: 80 });
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Where it is used' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Where it is used' }));
    expect(await dialog.findByRole('link', { name: 'Harbour' })).toHaveAttribute('href', worldHref(pid, { card: named }));
    expect(dialog.getByRole('link', { name: 'Untitled card' })).toHaveAttribute('href', worldHref(pid, { card: untitled }));
    expect(dialog.queryByText('Untitled scene')).toBeNull();
  });

  it('Where it is used says so when the picture is used nowhere', async () => {
    const user = userEvent.setup();
    await add('A heron');
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Where it is used' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Where it is used' }));
    expect(await dialog.findByText('Not used in any scene, sketchpad, entry or card yet.')).toBeVisible();
  });

  it('Download hands the picture’s bytes to the browser', async () => {
    const user = userEvent.setup();
    await add('A heron');
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.anything(), 'A heron.jpg', 'image/jpeg'));
    expect([...(download.mock.calls[0]![0] as Uint8Array)]).toEqual([...JPEG()]);
  });

  it('Download names the file by a description cut to a safe length, without characters a file name refuses (final review M12)', async () => {
    const user = userEvent.setup();
    const long = `A heron/on the weir: ${'grey '.repeat(80).trim()}`;
    await add(long);
    await openPictures();
    await user.click((await menuOf(user, long)).getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(download).toHaveBeenCalled());
    const name = download.mock.calls[0]![1] as string;
    expect(name.startsWith('A heron-on the weir- grey grey')).toBe(true);
    expect(name.endsWith('.jpg')).toBe(true);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(204);
  });

  it('Move to trash follows D7: it says where the picture is used, then trashes it; the line stays', async () => {
    const user = userEvent.setup();
    const p = await add('A heron');
    const line = `![A heron](images/${p.id}.jpg)`;
    const sceneId = await addScene(store, pid, null, 'Harbour', line);
    await addScene(store, pid, null, 'Weir', line);
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Move to trash' }));
    const dialog = await screen.findByRole('dialog', { name: 'This picture is used in 2 places. They will show an empty frame.' });
    await user.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await waitFor(async () => expect(await store.listPictures(pid)).toEqual([]));
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));
    expect((await store.readScene(pid, sceneId)).body).toBe(line);
    expect(await page().findByText('No pictures yet. Add cover art or pictures for your scenes.')).toBeVisible();
  });

  it('a picture not used anywhere is confirmed plainly before it goes', async () => {
    const user = userEvent.setup();
    await add('A heron');
    await openPictures();
    await user.click((await menuOf(user, 'A heron')).getByRole('button', { name: 'Move to trash' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move this picture to the trash?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await store.listPictures(pid)).toHaveLength(1);
  });

  it('pictures here but not listed, and listed but not here, are shown; each can be trashed', async () => {
    const user = userEvent.setup();
    await store.writePictureFile(pid, 'images/abcdefghij12.jpg', JPEG(2));
    const away = await add('A boat', 3);
    // The boat's bytes are not on this device.
    await (store as unknown as { pictureDb: { pictureBytes: { delete(k: unknown): Promise<void> }; pictures: { delete(k: unknown): Promise<void> } } }).pictureDb.pictureBytes.delete([pid, `images/${away.id}.jpg`]);
    await (store as unknown as { pictureDb: { pictures: { delete(k: unknown): Promise<void> } } }).pictureDb.pictures.delete([pid, `images/${away.id}.jpg`]);
    await openPictures();
    expect(await page().findByText('Picture not on this device yet.')).toBeVisible();
    expect(page().getByText('Needs a description')).toBeVisible();
    expect(await page().findByRole('img', { name: 'Picture with no description yet' })).toBeVisible();
    // Not here: nothing to download.
    const boat = await menuOf(user, 'A boat');
    expect(boat.queryByRole('button', { name: 'Download' })).toBeNull();
    await user.click(boat.getByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(async () => expect((await store.listPictures(pid)).map((p) => p.picture.id)).toEqual(['abcdefghij12']));
  });

  it('follows the list as it changes under it (a picture mended in, another device’s); never on a mere status change', async () => {
    await add('A heron');
    await openPictures();
    await page().findByRole('img', { name: 'A heron' });
    const list = vi.spyOn(store, 'listPictures');
    act(() => useSyncStatus.setState({ pictureProblems: [], waiting: 2 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(list).not.toHaveBeenCalled();
    await add('A boat', 2);
    act(() => useSyncStatus.setState({ pictureChanges: useSyncStatus.getState().pictureChanges + 1 }));
    await waitFor(() => expect(page().getByRole('img', { name: 'A boat' })).toBeVisible());
    await store.trashPicture(pid, (await store.listPictures(pid))[0]!.picture.id);
    act(() => picturesChanged());
    await waitFor(() => expect(page().queryByRole('img', { name: 'A heron' })).toBeNull());
  });

  it('the insert dialog’s Pictures in this book use the same small copies: the bytes are read once', async () => {
    const user = userEvent.setup();
    await add('A heron');
    const sceneId = await addScene(store, pid, null, 'Harbour', 'The lamp.');
    await openPictures();
    await page().findByRole('img', { name: 'A heron' });
    const read = vi.spyOn(store, 'readPicture');
    location.hash = bookHref(pid, sceneId);
    for (let i = 0; i < 2; i++) {
      await user.click(await screen.findByRole('button', { name: 'Insert picture' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Insert a picture' }));
      expect(await dialog.findByRole('button', { name: 'A heron' })).toBeVisible();
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('every picture is reachable by keyboard, its menu too', async () => {
    const user = userEvent.setup();
    await add('A heron');
    await openPictures();
    const button = await page().findByRole('button', { name: 'Actions for A heron' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(within(page().getByRole('group', { name: 'Actions for A heron' })).getByRole('button', { name: 'Use as cover' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());
  });
});

describe('the home screen', () => {
  it('shows a book’s cover at the start of its row, named by the title; the list never waits for covers', async () => {
    const p = await add('A heron');
    await store.setCover(pid, p.id);
    const other = await store.createProject('No Cover Here', 'novel');
    // The covers are slow: the list is shown first.
    const real = store.pictureSyncSnapshot.bind(store);
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    vi.spyOn(store, 'pictureSyncSnapshot').mockImplementation(async (id) => {
      await gate;
      return real(id);
    });
    openApp('#/');
    expect(await screen.findByRole('link', { name: /The Salt Road/ })).toBeVisible();
    expect(screen.queryByRole('img', { name: 'The Salt Road' })).toBeNull();
    go();
    const cover = await screen.findByRole('img', { name: 'The Salt Road' });
    expect(cover).toHaveAttribute('src', expect.stringMatching(/^blob:/));
    // The book with no cover keeps its row as it was.
    const row = screen.getByRole('link', { name: /No Cover Here/ }).closest('li')!;
    expect(row.querySelector('img')).toBeNull();
    expect(row.classList.contains('has-cover')).toBe(false);
    void other;
  });

  it('a cover that cannot be read leaves the row unchanged', async () => {
    const p = await add('A heron');
    await store.setCover(pid, p.id);
    vi.spyOn(store, 'readPicture').mockRejectedValue(new Error('broken'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openApp('#/');
    const link = await screen.findByRole('link', { name: /The Salt Road/ });
    await new Promise((r) => setTimeout(r, 30));
    expect(link.closest('li')!.querySelector('img')).toBeNull();
  });
});
