// Pictures in the editor, from the writer's side (step 7, Task 5b): Insert picture in the scene's
// own line, the dialog, paste and drop, and the bar of a selected picture.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NodeSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import { flushPendingSave } from './ProjectView';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { mdToDoc } from '../editor/markdown';
import { PictureError } from '../project/imageIntake';
import type { ProjectStore } from '../store/projectStore';

const intake = vi.hoisted(() => vi.fn());
vi.mock('../project/imageIntake', async (importOriginal) => ({ ...(await importOriginal<typeof import('../project/imageIntake')>()), intake }));
const requestSync = vi.hoisted(() => vi.fn());
vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync }));

let store: ProjectStore;
let pid: string;
let sceneId: string;
const JPEG = () => {
  const b = new Uint8Array(64);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Harbour', 'The lamp was dark.');
  requestSync.mockReset();
  intake.mockReset();
  intake.mockResolvedValue({ bytes: JPEG(), ext: 'jpg', width: 1200, height: 800 });
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const file = () => new File([JPEG()], 'heron.jpg', { type: 'image/jpeg' });
const dialog = () => within(screen.getByRole('dialog', { name: 'Insert a picture' }));
async function savedBody(): Promise<string> {
  await act(() => flushPendingSave());
  return (await store.readScene(pid, sceneId)).body;
}
async function openScene(): Promise<Editor> {
  openApp(bookHref(pid, sceneId));
  const { editor } = await findEditor();
  act(() => {
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  });
  return editor;
}
async function chooseFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Insert picture' }));
  await user.upload(dialog().getByLabelText('Choose a file'), file());
  await waitFor(() => expect(intake).toHaveBeenCalled());
}

describe('Insert picture', () => {
  it('is in the scene’s own line; the dialog says what is removed, needs a description, and inserts', async () => {
    const user = userEvent.setup();
    await openScene();
    const header = document.querySelector('.scene-header') as HTMLElement;
    expect(within(header).getByRole('button', { name: 'Insert picture' })).toBeVisible();
    await chooseFile(user);
    expect(intake).toHaveBeenCalledWith(expect.any(File), 'scene');
    expect(dialog().getByText('Location and camera details are removed from pictures you add.')).toBeVisible();
    expect(dialog().getByText('Read aloud by screen readers and shown if the picture cannot load.')).toBeVisible();
    // No description, not decoration: not inserted.
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    expect(dialog().getByRole('alert')).toHaveTextContent('Describe the picture, or tick “This picture is decoration only”.');
    expect(await store.listPictures(pid)).toEqual([]);

    await user.type(dialog().getByLabelText('Describe the picture'), 'A heron on the weir');
    await user.type(dialog().getByLabelText('Caption (optional)'), 'At dawn');
    // Each pass asked for, and whether the picture's line was in the text yet when it was asked.
    const asked: Array<[string, boolean]> = [];
    requestSync.mockImplementation((reason: string) => asked.push([reason, !!document.querySelector('figure.picture')]));
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const [{ picture }] = await store.listPictures(pid);
    expect(picture).toMatchObject({ description: 'A heron on the weir', ext: 'jpg', width: 1200, height: 800 });
    // A picture alone asks for no pass: the dialog asks, once it is stored and before its line is in
    // the text (the text's own save asks again later) (review M6).
    expect(asked[0]).toEqual(['edit', false]);
    expect(await savedBody()).toBe(`The lamp was dark.\n\n![A heron on the weir](images/${picture!.id}.jpg "At dawn")`);
    const figure = document.querySelector('figure.picture')!;
    await waitFor(() => expect(figure.querySelector('img')).not.toBeNull());
    expect(figure.querySelector('img')!.alt).toBe('A heron on the weir');
  });

  it('Cancel while the picture is being stored: nothing is inserted and nothing is left in the book (review M2)', async () => {
    const user = userEvent.setup();
    await openScene();
    await chooseFile(user);
    await user.type(dialog().getByLabelText('Describe the picture'), 'A heron');
    const real = store.addPicture.bind(store);
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    const added = vi.spyOn(store, 'addPicture').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const withdrawn = vi.spyOn(store, 'withdrawPicture');
    go();
    await waitFor(() => expect(added).toHaveBeenCalled());
    await waitFor(() => expect(withdrawn).toHaveBeenCalled());
    await withdrawn.mock.results[0]!.value;
    expect(await store.listPictures(pid)).toEqual([]);
    expect(await store.pictureFiles(pid)).toEqual([]);
    expect(await savedBody()).toBe('The lamp was dark.');
    expect(document.querySelector('figure.picture')).toBeNull();
  });

  it('a picture that is decoration only has an empty description', async () => {
    const user = userEvent.setup();
    await openScene();
    await chooseFile(user);
    await user.click(dialog().getByLabelText('This picture is decoration only'));
    expect(dialog().getByLabelText('Describe the picture')).toBeDisabled();
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const [{ picture }] = await store.listPictures(pid);
    expect(await savedBody()).toBe(`The lamp was dark.\n\n![](images/${picture!.id}.jpg)`);
  });

  it('a description of only invisible or line-break characters counts as empty (review M3)', async () => {
    const user = userEvent.setup();
    await openScene();
    await chooseFile(user);
    for (const blank of ['\u0085', '\u2028 \u2029', '\u200b\u2060\ufeff', '\u00a0\u3000', '\u00ad\u200e']) {
      fireEvent.change(dialog().getByLabelText('Describe the picture'), { target: { value: blank } });
      await user.click(dialog().getByRole('button', { name: 'Insert' }));
      expect(dialog().getByRole('alert')).toHaveTextContent('Describe the picture, or tick “This picture is decoration only”.');
    }
    expect(await store.listPictures(pid)).toEqual([]);
    expect(await savedBody()).toBe('The lamp was dark.');
  });

  it('a caption is shown as it is stored', async () => {
    const user = userEvent.setup();
    await openScene();
    await chooseFile(user);
    await user.type(dialog().getByLabelText('Describe the picture'), 'd');
    fireEvent.change(dialog().getByLabelText('Caption (optional)'), { target: { value: 'see ](images/aaaaaaaaaaaa.jpg' } });
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('figure.picture figcaption')!.textContent).toBe('see ] (images/aaaaaaaaaaaa.jpg');
  });

  it('a file that cannot be used is refused with its sentence, and nothing is stored', async () => {
    const user = userEvent.setup();
    intake.mockRejectedValue(new PictureError('not-a-picture'));
    await openScene();
    await chooseFile(user);
    expect(await dialog().findByRole('alert')).toHaveTextContent('This file is not a picture Inkcomplete can use. Try a JPEG or PNG.');
    await user.type(dialog().getByLabelText('Describe the picture'), 'd');
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    expect(await store.listPictures(pid)).toEqual([]);
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await savedBody()).toBe('The lamp was dark.');
  });

  it('a picture already in the book is offered, with its own description to start from; nothing new is stored', async () => {
    const user = userEvent.setup();
    const kept = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'The old mill');
    await openScene();
    await user.click(screen.getByRole('button', { name: 'Insert picture' }));
    const group = await dialog().findByRole('group', { name: 'Pictures in this book' });
    await user.click(await within(group).findByRole('button', { name: 'The old mill' }));
    expect(dialog().getByLabelText('Describe the picture')).toHaveValue('The old mill');
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(intake).not.toHaveBeenCalled();
    expect(await store.listPictures(pid)).toHaveLength(1);
    expect(await savedBody()).toBe(`The lamp was dark.\n\n![The old mill](images/${kept.id}.jpg)`);
  });

  it('a pasted image file opens the dialog with it', async () => {
    const editor = await openScene();
    act(() => {
      editor.view.someProp('handlePaste', (f) => f(editor.view, { clipboardData: { files: [file()], getData: () => '' } } as unknown as ClipboardEvent, null as never));
    });
    expect(await screen.findByRole('dialog', { name: 'Insert a picture' })).toBeVisible();
    await waitFor(() => expect(intake).toHaveBeenCalledWith(expect.any(File), 'scene'));
  });
});

describe('a selected picture', () => {
  async function withPicture() {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'The list’s own description');
    const line = `![A heron](images/${p.id}.jpg "At dawn")`;
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, `The lamp was dark.\n\n${line}\n\nAfter.`);
    const editor = await openScene();
    let at = -1;
    editor.state.doc.forEach((n, pos) => void (n.type.name === 'picture' && (at = pos)));
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    });
    return { p, line, editor };
  }
  const bar = () => within(screen.getByRole('group', { name: 'Picture' }));

  it('Edit description changes this line only, never the book’s list', async () => {
    const user = userEvent.setup();
    const { p } = await withPicture();
    await user.click(bar().getByRole('button', { name: 'Edit description' }));
    const box = within(screen.getByRole('dialog', { name: 'Edit description' }));
    expect(box.getByLabelText('Describe the picture')).toHaveValue('A heron');
    expect(box.getByLabelText('Caption (optional)')).toHaveValue('At dawn');
    await user.clear(box.getByLabelText('Describe the picture'));
    await user.type(box.getByLabelText('Describe the picture'), 'A grey heron');
    await user.clear(box.getByLabelText('Caption (optional)'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await savedBody()).toBe(`The lamp was dark.\n\n![A grey heron](images/${p.id}.jpg)\n\nAfter.`);
    expect((await store.listPictures(pid))[0]!.picture.description).toBe('The list’s own description');
  });

  it('Edit description changes the picture it was opened on, even when the text was rebuilt meanwhile (4+5 M4)', async () => {
    const user = userEvent.setup();
    const { p, line, editor } = await withPicture();
    const other = '![A boat](images/zzzzzzzzzzz9.png "Moored")';
    await user.click(bar().getByRole('button', { name: 'Edit description' }));
    const box = within(screen.getByRole('dialog', { name: 'Edit description' }));
    await user.clear(box.getByLabelText('Describe the picture'));
    await user.type(box.getByLabelText('Describe the picture'), 'A grey heron');
    // A pull from another device rebuilds the scene: another picture now stands where this one was.
    act(() => {
      editor.commands.setContent(mdToDoc(`The lamp was dark.\n\n${other}\n\nAfter.\n\n${line}`), { emitUpdate: true });
    });
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await savedBody()).toBe(`The lamp was dark.\n\n${other}\n\nAfter.\n\n![A grey heron](images/${p.id}.jpg "At dawn")`);
  });

  it('Edit description on a picture taken out of the text meanwhile changes nothing, and says so (4+5 M4)', async () => {
    const user = userEvent.setup();
    const { editor } = await withPicture();
    const other = '![A boat](images/zzzzzzzzzzz9.png "Moored")';
    await user.click(bar().getByRole('button', { name: 'Edit description' }));
    const box = within(screen.getByRole('dialog', { name: 'Edit description' }));
    await user.clear(box.getByLabelText('Describe the picture'));
    await user.type(box.getByLabelText('Describe the picture'), 'A grey heron');
    act(() => {
      editor.commands.setContent(mdToDoc(`The lamp was dark.\n\n${other}\n\nAfter.`), { emitUpdate: true });
    });
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This picture is no longer in the text, so nothing was changed.');
    expect(await savedBody()).toBe(`The lamp was dark.\n\n${other}\n\nAfter.`);
  });

  it('Edit description refuses a description of only invisible characters (review M3)', async () => {
    const user = userEvent.setup();
    const { line } = await withPicture();
    await user.click(bar().getByRole('button', { name: 'Edit description' }));
    const box = within(screen.getByRole('dialog', { name: 'Edit description' }));
    fireEvent.change(box.getByLabelText('Describe the picture'), { target: { value: '\u0085\u200b' } });
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(box.getByRole('alert')).toHaveTextContent('Describe the picture, or tick “This picture is decoration only”.');
    expect(await savedBody()).toBe(`The lamp was dark.\n\n${line}\n\nAfter.`);
  });

  it('Remove from this scene takes the line out; the picture stays in the book', async () => {
    const user = userEvent.setup();
    await withPicture();
    await user.click(bar().getByRole('button', { name: 'Remove from this scene' }));
    expect(await savedBody()).toBe('The lamp was dark.\n\nAfter.');
    expect(await store.listPictures(pid)).toHaveLength(1);
  });

  it('Move to trash says where it is used, then trashes it; the line stays and shows the frame', async () => {
    const user = userEvent.setup();
    const { line } = await withPicture();
    await user.click(bar().getByRole('button', { name: 'Move to trash' }));
    const confirm = await screen.findByRole('dialog');
    expect(confirm).toHaveTextContent('This picture is used in 1 place. They will show an empty frame.');
    await user.click(within(confirm).getByRole('button', { name: 'Move to trash' }));
    await waitFor(async () => expect(await store.listPictures(pid)).toEqual([]));
    await waitFor(() => expect(requestSync).toHaveBeenCalledWith('edit'));
    await waitFor(() => expect(document.querySelector('figure.picture')!.textContent).toContain('This picture is in the trash. Restore it from the Trash screen.'));
    expect(await savedBody()).toBe(`The lamp was dark.\n\n${line}\n\nAfter.`);
  });
});

describe('Move to trash on a placeholder (3b note 1, 4+5 review)', () => {
  async function select(line: string) {
    await store.writeScene(pid, (await store.readScene(pid, sceneId)).meta, `The lamp was dark.\n\n${line}`);
    const editor = await openScene();
    let at = -1;
    editor.state.doc.forEach((n, pos) => void (n.type.name === 'picture' && (at = pos)));
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    });
    return within(await screen.findByRole('group', { name: 'Picture' }));
  }

  it('is not offered for a picture neither in the book’s list nor here: there is nothing to trash', async () => {
    const bar = await select('![Gone](images/zzzzzzzzzzz9.jpg)');
    expect(bar.getByRole('button', { name: 'Edit description' })).toBeVisible();
    await waitFor(() => expect(bar.queryByRole('button', { name: 'Move to trash' })).toBeNull());
  });

  it('is offered for a listed picture whose bytes are not here yet: the only way to drop its entry', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'Away');
    const pdb = (store as unknown as { pictureDb: { pictureBytes: { delete(k: unknown): Promise<void> }; pictures: { delete(k: unknown): Promise<void> } } }).pictureDb;
    await pdb.pictureBytes.delete([pid, `images/${p.id}.jpg`]);
    await pdb.pictures.delete([pid, `images/${p.id}.jpg`]);
    const bar = await select(`![Away](images/${p.id}.jpg)`);
    expect(await bar.findByRole('button', { name: 'Move to trash' })).toBeVisible();
  });
});

describe('note pages, story bible entries and scripts', () => {
  it('a note page has the button and says “page”', async () => {
    const user = userEvent.setup();
    const noteId = await addScene(store, pid, null, 'Ideas', 'Scraps.', { page: 'note' });
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'd');
    await store.writeScene(pid, (await store.readScene(pid, noteId)).meta, `Scraps.\n\n![d](images/${p.id}.jpg)`);
    openApp(bookHref(pid, noteId));
    const { editor } = await findEditor('Sketchpad text');
    expect(screen.getByRole('button', { name: 'Insert picture' })).toBeVisible();
    let at = -1;
    editor.state.doc.forEach((n, pos) => void (n.type.name === 'picture' && (at = pos)));
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    });
    await user.click(within(screen.getByRole('group', { name: 'Picture' })).getByRole('button', { name: 'Remove from this page' }));
    await act(() => flushPendingSave());
    expect((await store.readScene(pid, noteId)).body).toBe('Scraps.');
  });

  it('a story bible entry has the button in its bar and says “entry”', async () => {
    const user = userEvent.setup();
    const entry = await store.createBibleEntry(pid, 'character', 'Mara');
    openApp(bookHref(pid, { bibleId: entry.id }));
    await findEditor('Entry text');
    const bar = document.querySelector('.entry-notes-bar') as HTMLElement;
    await user.click(within(bar).getByRole('button', { name: 'Insert picture' }));
    await user.upload(dialog().getByLabelText('Choose a file'), file());
    await user.type(dialog().getByLabelText('Describe the picture'), 'Mara at forty');
    await user.click(dialog().getByRole('button', { name: 'Insert' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(() => flushPendingSave());
    const [{ picture }] = await store.listPictures(pid);
    expect((await store.readBibleEntry(pid, entry.id)).body).toBe(`![Mara at forty](images/${picture!.id}.jpg)`);
    expect(await store.pictureUses(pid, picture!.id)).toEqual([{ path: `bible/${entry.id}.md`, title: 'Mara' }]);
  });
});

describe('pictures in a card of Rule the World', () => {
  it('typed text of a card counts for its file; the bar of a card says “Remove from this card”', async () => {
    const { typedText, REMOVE_LABEL } = await import('./InsertPicture');
    const { scheduleSave } = await import('./autosave');
    const pid = (await store.createProject('Cards', 'novel')).id;
    const board = await store.createBoard(pid, 'Places');
    const card = await store.createCard(pid, { boardId: board, title: 'Salt flats', body: 'Wide.', x: 0, y: 0 });
    expect(typedText(pid)(`world/${card}.md`)).toBeNull();
    scheduleSave({ kind: 'card', projectId: pid, meta: (await store.readCard(pid, card)).meta, body: 'Typed.' });
    expect(typedText(pid)(`world/${card}.md`)).toEqual({ title: 'Salt flats', body: 'Typed.' });
    expect(REMOVE_LABEL.card).toBe('Remove from this card');
    await flushPendingSave();
  });
});
