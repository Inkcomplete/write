// Replace picture… on the Pictures page (2026-12-13): the menu item after Edit description, the
// same file chooser as Add pictures, the question with its count, the sentence after it, and the
// focus back on the picture's menu button.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { picturesHref } from './router';
import { forgetThumbnails } from './pictureThumbs';
import { PictureError } from '../project/imageIntake';
import { picturesOf } from '../project/manifest';
import type { ProjectStore } from '../store/projectStore';

const intake = vi.hoisted(() => vi.fn());
vi.mock('../project/imageIntake', async (importOriginal) => ({ ...(await importOriginal<typeof import('../project/imageIntake')>()), intake }));
const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

let store: ProjectStore;
let pid: string;
const JPEG = (seed = 1, size = 64) => {
  const b = new Uint8Array(size).fill(seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const PNG = (seed = 3, size = 64) => {
  const b = new Uint8Array(size).fill(seed);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  forgetThumbnails();
  intake.mockReset();
  intake.mockImplementation(async () => ({ bytes: PNG(9), ext: 'png', width: 1200, height: 800 }));
  requestSync.mockReset();
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const page = () => within(screen.getByRole('main'));
const file = () => new File([JPEG()], 'new.jpg', { type: 'image/jpeg' });
const chooser = () => document.querySelector<HTMLInputElement>('input[data-replace-picture]')!;

/** A picture `A heron` used in `uses` scenes, and the Pictures page open. */
async function setUp(uses: number, cover = false) {
  const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 40, height: 60 }, 'A heron');
  if (cover) await store.setCover(pid, p.id);
  const scenes: string[] = [];
  for (let i = 0; i < uses; i++) scenes.push(await addScene(store, pid, null, `Scene ${i + 1}`, `Words ${i + 1}.\n\n![Scene ${i + 1}’s own](images/${p.id}.jpg "Cap [${i}]")`));
  openApp(picturesHref(pid));
  await screen.findByRole('heading', { name: 'Pictures', level: 1 });
  return { p, scenes };
}
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await page().findByRole('button', { name: 'Actions for A heron' }));
  return within(page().getByRole('group', { name: 'Actions for A heron' }));
}

describe('Replace picture… on the Pictures page', () => {
  it('comes after Edit description in each picture’s menu, and uses the file chooser of Add pictures', async () => {
    const user = userEvent.setup();
    await setUp(0);
    const menu = await openMenu(user);
    expect(menu.getAllByRole('button').map((b) => b.textContent)).toEqual(['Use as cover', 'Edit description', 'Replace picture…', 'Where it is used', 'Download', 'Move to trash']);
    expect(chooser()).toHaveAttribute('type', 'file');
    expect(chooser()).toHaveAttribute('accept', page().getByLabelText('Add pictures').getAttribute('accept'));
    expect(chooser()).not.toHaveAttribute('multiple');
  });

  it('a picture used in two places: asks first; Replace changes both scenes, keeps their own descriptions, says how many, and focuses the menu button', async () => {
    const user = userEvent.setup();
    const { p, scenes } = await setUp(2);
    const click = vi.spyOn(chooser(), 'click');
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    expect(click).toHaveBeenCalled();
    await user.upload(chooser(), file());
    expect(intake).toHaveBeenCalledWith(expect.any(File), 'scene');
    const question = await screen.findByRole('dialog', { name: 'This picture is used in 2 places. Replacing it changes all of them.' });
    await user.click(within(question).getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Picture replaced. It changed in 2 places.')).toHaveAttribute('role', 'status');
    const [now] = picturesOf(await store.loadManifest(pid));
    expect(now).toMatchObject({ description: 'A heron', ext: 'png', width: 1200, height: 800 });
    expect(now!.id).not.toBe(p.id);
    for (const [i, s] of scenes.entries()) {
      expect((await store.readScene(pid, s)).body).toBe(`Words ${i + 1}.\n\n![Scene ${i + 1}’s own](images/${now!.id}.png "Cap [${i}]")`);
    }
    expect((await store.trashIndex(pid)).map((t) => t.path)).toEqual([`trash/${p.id}.jpg`]);
    await waitFor(() => expect(page().getByRole('button', { name: 'Actions for A heron' })).toHaveFocus());
    expect(requestSync).toHaveBeenCalledWith('edit');
  });

  it('Cancel changes nothing and gives the focus back to the menu button', async () => {
    const user = userEvent.setup();
    const { p, scenes } = await setUp(1);
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    const question = await screen.findByRole('dialog', { name: 'This picture is used in 1 place. Replacing it changes it there.' });
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(page().getByRole('button', { name: 'Actions for A heron' })).toHaveFocus());
    expect(picturesOf(await store.loadManifest(pid)).map((x) => x.id)).toEqual([p.id]);
    expect((await store.readScene(pid, scenes[0]!)).body).toContain(`images/${p.id}.jpg`);
    expect(await store.listPictures(pid)).toHaveLength(1);
  });

  it('a picture used nowhere is replaced without a question: “Picture replaced.”', async () => {
    const user = userEvent.setup();
    const { p } = await setUp(0);
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(picturesOf(await store.loadManifest(pid)).map((x) => x.id)).not.toEqual([p.id]);
    await waitFor(() => expect(page().getByRole('button', { name: 'Actions for A heron' })).toHaveFocus());
  });

  it('a file the app cannot use shows the sentence Add pictures shows, and changes nothing', async () => {
    const user = userEvent.setup();
    const { p } = await setUp(1);
    intake.mockRejectedValue(new PictureError('too-large-to-open'));
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await page().findByRole('alert')).toHaveTextContent('This picture is too large to open in the browser.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(picturesOf(await store.loadManifest(pid)).map((x) => x.id)).toEqual([p.id]);
    await waitFor(() => expect(page().getByRole('button', { name: 'Actions for A heron' })).toHaveFocus());
  });

  it('a replace that fails says so, and nothing changed', async () => {
    const user = userEvent.setup();
    const { p, scenes } = await setUp(1);
    vi.spyOn(store, 'replacePicture').mockRejectedValue(new Error('The disk said no'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace' }));
    expect(await page().findByRole('alert')).toHaveTextContent('The picture could not be replaced. Nothing was changed.');
    expect((await store.readScene(pid, scenes[0]!)).body).toContain(`images/${p.id}.jpg`);
    await waitFor(() => expect(page().getByRole('button', { name: 'Actions for A heron' })).toHaveFocus());
  });

  it('the cover is replaced as a cover (scaled as a cover) and stays the cover', async () => {
    const user = userEvent.setup();
    await setUp(0, true);
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced.')).toBeInTheDocument();
    expect(intake).toHaveBeenCalledWith(expect.any(File), 'cover');
    const [now] = picturesOf(await store.loadManifest(pid));
    expect((await store.loadManifest(pid)).cover).toBe(now!.id);
  });
});
