// Replace picture… in the bar of a selected picture (2026-12-13): in a scene, an entry and a card.
// The same file chooser as Insert picture; a question only when the picture is used elsewhere too;
// unsaved words are written first and kept; the focus comes back to the picture.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NodeSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import { flushPendingSave } from './autosave';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref, worldHref } from './router';
import { rememberWorldView } from './worldViewMemory';
import { announcePicture } from './PictureLive';
import { PictureError } from '../project/imageIntake';
import { picturesOf } from '../project/manifest';
import type { ProjectStore } from '../store/projectStore';
import type { PictureAttrs } from '../editor/markdown';

const intake = vi.hoisted(() => vi.fn());
vi.mock('../project/imageIntake', async (importOriginal) => ({ ...(await importOriginal<typeof import('../project/imageIntake')>()), intake }));
const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

let store: ProjectStore;
let pid: string;
const JPEG = () => {
  const b = new Uint8Array(64).fill(1);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const PNG = () => {
  const b = new Uint8Array(64).fill(4);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};

beforeEach(async () => {
  announcePicture('');
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  requestSync.mockReset();
  intake.mockReset();
  intake.mockResolvedValue({ bytes: PNG(), ext: 'png', width: 1200, height: 800 });
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  vi.restoreAllMocks();
  localStorage.clear();
});

const file = () => new File([JPEG()], 'new.jpg', { type: 'image/jpeg' });
const bar = () => within(screen.getByRole('group', { name: 'Picture' }));
const chooser = () => document.querySelector<HTMLInputElement>('input[data-replace-picture]')!;
const line = (id: string) => `![A heron [grey] \\_still\\_](images/${id}.jpg "At dawn ]")`;

function selectPicture(editor: Editor) {
  let at = -1;
  editor.state.doc.forEach((n, pos) => void (n.type.name === 'picture' && at < 0 && (at = pos)));
  act(() => {
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
  });
}
const selectedId = (editor: Editor) => {
  const sel = editor.state.selection;
  return sel instanceof NodeSelection ? (sel.node.attrs as PictureAttrs).id : null;
};

/** A picture in scene `Harbour` (and, with `also`, in a second scene), the scene open with the picture selected. */
async function inScene(also = false) {
  const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'The list’s own');
  const sceneId = await addScene(store, pid, null, 'Harbour', `The lamp was dark.\n\n${line(p.id)}\n\nAfter.`);
  const other = also ? await addScene(store, pid, null, 'Quay', `Elsewhere.\n\n![Its own](images/${p.id}.jpg)`) : null;
  openApp(bookHref(pid, sceneId));
  const { editor } = await findEditor();
  selectPicture(editor);
  return { p, sceneId, other, editor };
}

describe('Replace picture… in a scene', () => {
  it('is in the bar after Edit description, and opens the file chooser Insert picture uses', async () => {
    const user = userEvent.setup();
    await inScene();
    const names = bar().getAllByRole('button').map((b) => b.textContent);
    expect(names.slice(0, 2)).toEqual(['Edit description', 'Replace picture…']);
    expect(chooser()).toHaveAttribute('accept', 'image/*,.heic,.heif,.avif');
    const click = vi.spyOn(chooser(), 'click');
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    expect(click).toHaveBeenCalled();
  });

  it('used here only: no question; the line keeps its description and caption, the sentence is said, the picture is selected again', async () => {
    const user = userEvent.setup();
    const { p, sceneId, editor } = await inScene();
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect((await screen.findByText('Picture replaced. It changed in 1 place.')).closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    const [now] = picturesOf(await store.loadManifest(pid));
    expect(now!.id).not.toBe(p.id);
    expect((await store.readScene(pid, sceneId)).body).toBe(`The lamp was dark.\n\n${line(now!.id).replace('.jpg', '.png')}\n\nAfter.`);
    // The text is shown afresh (a new editor): the new picture, selected, with the focus in the text.
    await waitFor(async () => expect(selectedId((await findEditor()).editor)).toBe(now!.id));
    expect((await findEditor()).editor.isFocused).toBe(true);
    expect(editor.isDestroyed).toBe(true);
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, sceneId)).body).toBe(`The lamp was dark.\n\n${line(now!.id).replace('.jpg', '.png')}\n\nAfter.`);
  });

  it('used in two places: asks first, with the count; Cancel changes nothing and gives the picture back', async () => {
    const user = userEvent.setup();
    const { p, sceneId, other, editor } = await inScene(true);
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    const question = await screen.findByRole('dialog', { name: 'This picture is used in 2 places. Replacing it changes all of them.' });
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(editor.isFocused).toBe(true));
    expect(selectedId(editor)).toBe(p.id);
    expect((await store.readScene(pid, sceneId)).body).toContain(`images/${p.id}.jpg`);
    expect((await store.readScene(pid, other!)).body).toContain(`images/${p.id}.jpg`);
    expect(await store.listPictures(pid)).toHaveLength(1);
  });

  it('used in two places: Replace changes both, each with its own description', async () => {
    const user = userEvent.setup();
    const { sceneId, other } = await inScene(true);
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Picture replaced. It changed in 2 places.')).toBeInTheDocument();
    const [now] = picturesOf(await store.loadManifest(pid));
    expect((await store.readScene(pid, other!)).body).toBe(`Elsewhere.\n\n![Its own](images/${now!.id}.png)`);
    expect((await store.readScene(pid, sceneId)).body).toContain(`](images/${now!.id}.png "At dawn ]")`);
  });

  it('words typed just before are written first and kept, with the new picture', async () => {
    const user = userEvent.setup();
    const { sceneId, editor } = await inScene();
    typeAtEnd(editor, ' Typed just now.');
    selectPicture(editor);
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced. It changed in 1 place.')).toBeInTheDocument();
    const [now] = picturesOf(await store.loadManifest(pid));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, sceneId)).body).toBe(`The lamp was dark.\n\n${line(now!.id).replace('.jpg', '.png')}\n\nAfter. Typed just now.`);
    // History has the text from before, with the words typed.
    const [kept] = await store.history.listVersions(pid, sceneId);
    expect(kept).toMatchObject({ reason: 'picture' });
  });

  it('words typed while the replace runs are kept, and the open text points at the new picture in place', async () => {
    const user = userEvent.setup();
    const { p, sceneId, editor } = await inScene();
    const real = store.replacePicture.bind(store);
    vi.spyOn(store, 'replacePicture').mockImplementation(async (...args) => {
      const done = await real(...args);
      typeAtEnd(editor, ' Typed meanwhile.');
      return done;
    });
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced. It changed in 1 place.')).toBeInTheDocument();
    const [now] = picturesOf(await store.loadManifest(pid));
    await act(() => flushPendingSave());
    const body = (await store.readScene(pid, sceneId)).body;
    expect(body).toBe(`The lamp was dark.\n\n${line(now!.id).replace('.jpg', '.png')}\n\nAfter. Typed meanwhile.`);
    expect(body).not.toContain(p.id);
  });

  it('a file the app cannot use shows the sentence Insert picture shows; nothing changes', async () => {
    const user = userEvent.setup();
    const { p, sceneId } = await inScene();
    intake.mockRejectedValue(new PictureError('not-a-picture'));
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByRole('alert')).toHaveTextContent('This file is not a picture Inkcomplete can use. Try a JPEG or PNG.');
    expect((await store.readScene(pid, sceneId)).body).toContain(`images/${p.id}.jpg`);
    expect(await store.listPictures(pid)).toHaveLength(1);
  });

  it('a picture not in the book has no Replace picture…', async () => {
    const sceneId = await addScene(store, pid, null, 'Harbour', '![Gone](images/zzzzzzzzzzz9.jpg)');
    openApp(bookHref(pid, sceneId));
    const { editor } = await findEditor();
    selectPicture(editor);
    await waitFor(() => expect(bar().queryByRole('button', { name: 'Replace picture…' })).toBeNull());
  });
});

describe('Replace picture… in an entry and a card', () => {
  it('a story bible entry: replaced in place', async () => {
    const user = userEvent.setup();
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'd');
    const entry = await store.createBibleEntry(pid, 'place', 'The marsh');
    await store.writeBibleEntry(pid, entry, `Reeds.\n\n${line(p.id)}`);
    openApp(bookHref(pid, { bibleId: entry.id }));
    const { editor } = await findEditor('Entry text');
    selectPicture(editor);
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced. It changed in 1 place.')).toBeInTheDocument();
    const [now] = picturesOf(await store.loadManifest(pid));
    expect((await store.readBibleEntry(pid, entry.id)).body).toBe(`Reeds.\n\n${line(now!.id).replace('.jpg', '.png')}`);
  });

  it('a card: words typed in the card are saved through the card’s own save first and kept', async () => {
    const user = userEvent.setup();
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'd');
    const board = await store.createBoard(pid, 'Places');
    const card = await store.createCard(pid, { boardId: board, title: 'Salt flats', body: `Wide.\n\n${line(p.id)}\n\nMore.`, x: 80, y: 80 });
    rememberWorldView(pid, { mode: 'outline', boardId: board });
    openApp(worldHref(pid));
    const outline = await screen.findByRole('region', { name: 'Outline' });
    await user.click(await within(outline).findByRole('button', { name: /^Salt flats/ }));
    const { editor } = await findEditor('Card text');
    typeAtEnd(editor, ' Typed.');
    selectPicture(editor);
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    expect(bar().getByRole('button', { name: 'Remove from this card' })).toBeVisible();
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced. It changed in 1 place.')).toBeInTheDocument();
    const [now] = picturesOf(await store.loadManifest(pid));
    await act(() => flushPendingSave());
    expect((await store.readCard(pid, card)).body).toBe(`Wide.\n\n${line(now!.id).replace('.jpg', '.png')}\n\nMore. Typed.`);
  });
});
