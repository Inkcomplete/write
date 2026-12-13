// Replace picture… after review (2026-12-13): a replace the store finished is never reported as
// "Nothing was changed" (I1); each refusal says what to do (I2); a failed count replaces nothing
// (M6); one replace at a time in a tab (M3); and the sentence in the text is visible in the
// picture's bar (M7).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NodeSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/core';
import { flushPendingSave } from './autosave';
import { setBookLocks } from './bookLock';
import { addScene, findEditor, freshStore, memoryLocks, openApp, typeAtEnd } from './testing';
import { bookHref, picturesHref } from './router';
import { sayAboutPicture } from './pictureSaid';
import { forgetThumbnails } from './pictureThumbs';
import { ANOTHER_TAB, NOT_KEPT, NOT_REPLACED, NOT_SAVED_YET, replacePictureInOpenBook } from './replacePicture';
import { picturesOf } from '../project/manifest';
import { HistoryNotKeptError, type ProjectStore } from '../store/projectStore';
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
const NEW = () => ({ bytes: PNG(), ext: 'png' as const, width: 1200, height: 800 });

beforeEach(async () => {
  sayAboutPicture('');
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  forgetThumbnails();
  requestSync.mockReset();
  intake.mockReset();
  intake.mockImplementation(async () => NEW());
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  setBookLocks(undefined);
  vi.restoreAllMocks();
  localStorage.clear();
});

const file = () => new File([JPEG()], 'new.jpg', { type: 'image/jpeg' });
const chooser = () => document.querySelector<HTMLInputElement>('input[data-replace-picture]')!;
const bar = () => within(screen.getByRole('group', { name: 'Picture' }));
const page = () => within(screen.getByRole('main'));

function selectPicture(editor: Editor) {
  let at = -1;
  editor.state.doc.forEach((n, pos) => void (n.type.name === 'picture' && at < 0 && (at = pos)));
  act(() => {
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
  });
}
const pictureIds = (editor: Editor) => {
  const ids: string[] = [];
  editor.state.doc.descendants((n) => void (n.type.name === 'picture' && ids.push((n.attrs as PictureAttrs).id)));
  return ids;
};

/** A picture used in scene `Harbour` (and with `also` in `Quay`), the scene open with the picture selected. */
async function inScene(also = false) {
  const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 10, height: 10 }, 'A heron');
  const sceneId = await addScene(store, pid, null, 'Harbour', `The lamp was dark.\n\n![One](images/${p.id}.jpg)\n\nAfter.`);
  if (also) await addScene(store, pid, null, 'Quay', `Elsewhere.\n\n![Two](images/${p.id}.jpg)`);
  openApp(bookHref(pid, sceneId));
  const { editor } = await findEditor();
  selectPicture(editor);
  return { p, sceneId, editor };
}

/** A picture `A heron` used in `uses` scenes, and the Pictures page open. */
async function onPage(uses: number) {
  const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 40, height: 60 }, 'A heron');
  const scenes: string[] = [];
  for (let i = 0; i < uses; i++) scenes.push(await addScene(store, pid, null, `Scene ${i + 1}`, `Words.\n\n![Own](images/${p.id}.jpg)`));
  openApp(picturesHref(pid));
  await screen.findByRole('heading', { name: 'Pictures', level: 1 });
  return { p, scenes };
}
async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  // The list is drawn again after a replace, which closes a menu opened a moment before: open it until it stays.
  await waitFor(async () => {
    const button = page().getByRole('button', { name: 'Actions for A heron' });
    if (button.getAttribute('aria-expanded') !== 'true') await user.click(button);
    expect(page().getByRole('group', { name: 'Actions for A heron' })).toBeInTheDocument();
  });
  return within(page().getByRole('group', { name: 'Actions for A heron' }));
}

describe('I1: once the store has replaced the picture, it is done', () => {
  it('a reload of the open scene that fails still says it was replaced; the editor holds the new picture, and the next save keeps it', async () => {
    const user = userEvent.setup();
    const { p, sceneId, editor } = await inScene();
    const real = store.replacePicture.bind(store);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'replacePicture').mockImplementation(async (...args) => {
      const done = await real(...args);
      vi.spyOn(store, 'readScene').mockRejectedValueOnce(new Error('The disk said no'));
      return done;
    });
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByText('Picture replaced. It changed in 1 place.')).toBeInTheDocument();
    expect(screen.queryByText(NOT_REPLACED)).toBeNull();
    const [now] = picturesOf(await store.loadManifest(pid));
    const shown = (await findEditor()).editor;
    expect(pictureIds(shown)).toEqual([now!.id]);
    typeAtEnd(shown, ' Typed after.');
    await act(() => flushPendingSave());
    const body = (await store.readScene(pid, sceneId)).body;
    expect(body).toContain(`images/${now!.id}.png`);
    expect(body).not.toContain(p.id);
    expect(body.endsWith('Typed after.')).toBe(true);
    void editor;
  });
});

describe('I2: a refusal says what to do', () => {
  it('another tab holds the book', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 1, height: 1 }, 'd');
    const sceneId = await addScene(store, pid, null, 'Harbour', `![x](images/${p.id}.jpg)`);
    const locks = memoryLocks();
    setBookLocks(locks);
    locks.held.add(`inkcomplete:book:${pid}`);
    expect(await replacePictureInOpenBook(pid, p.id, NEW())).toEqual({ status: 'refused', sentence: ANOTHER_TAB });
    expect(ANOTHER_TAB).toBe('This book is open in another tab. Close it there to replace a picture here.');
    expect((await store.readScene(pid, sceneId)).body).toContain(p.id);
  });

  it('a text’s last save failed', async () => {
    const { p, sceneId, editor } = await inScene();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk'));
    typeAtEnd(editor, ' More.');
    let outcome!: Awaited<ReturnType<typeof replacePictureInOpenBook>>;
    await act(async () => {
      outcome = await replacePictureInOpenBook(pid, p.id, NEW());
    });
    expect(outcome).toEqual({ status: 'refused', sentence: NOT_SAVED_YET });
    expect(NOT_SAVED_YET).toBe('Some of your text has not been saved yet. Wait for it to save, then replace the picture.');
    write.mockRestore();
    expect(picturesOf(await store.loadManifest(pid)).map((x) => x.id)).toEqual([p.id]);
    expect((await store.readScene(pid, sceneId)).body).toContain(p.id);
  });

  it('History could not keep a text', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 1, height: 1 }, 'd');
    const sceneId = await addScene(store, pid, null, 'Harbour', `![x](images/${p.id}.jpg)`);
    vi.spyOn(store.history, 'keep').mockResolvedValue(null);
    expect(await replacePictureInOpenBook(pid, p.id, NEW())).toEqual({ status: 'refused', sentence: NOT_KEPT });
    expect(NOT_KEPT).toBe('History could not keep the text as it was, so the picture was not replaced. Nothing was changed.');
    expect((await store.readScene(pid, sceneId)).body).toContain(p.id);
  });

  it('anything else: the general sentence', async () => {
    const p = await store.addPicture(pid, { bytes: JPEG(), ext: 'jpg', width: 1, height: 1 }, 'd');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'replacePicture').mockRejectedValue(new Error('The disk said no'));
    expect(await replacePictureInOpenBook(pid, p.id, NEW())).toEqual({ status: 'failed' });
  });

  it('the Pictures page shows the refusal’s own sentence', async () => {
    const user = userEvent.setup();
    await onPage(0);
    vi.spyOn(store, 'replacePicture').mockRejectedValue(new HistoryNotKeptError('manuscript/x.md'));
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await page().findByRole('alert')).toHaveTextContent(NOT_KEPT);
  });
});

describe('M6: when the uses cannot be counted, nothing is replaced', () => {
  it('on the Pictures page', async () => {
    const user = userEvent.setup();
    const { p } = await onPage(1);
    vi.spyOn(store, 'pictureUses').mockRejectedValueOnce(new Error('The disk said no'));
    const replace = vi.spyOn(store, 'replacePicture');
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await page().findByRole('alert')).toHaveTextContent(NOT_REPLACED);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(picturesOf(await store.loadManifest(pid)).map((x) => x.id)).toEqual([p.id]);
  });

  it('in the text', async () => {
    const user = userEvent.setup();
    const { p } = await inScene();
    vi.spyOn(store, 'pictureUses').mockRejectedValueOnce(new Error('The disk said no'));
    const replace = vi.spyOn(store, 'replacePicture');
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    expect(await screen.findByRole('alert')).toHaveTextContent(NOT_REPLACED);
    expect(replace).not.toHaveBeenCalled();
    expect(picturesOf(await store.loadManifest(pid)).map((x) => x.id)).toEqual([p.id]);
  });
});

describe('M3: one replace at a time in a tab', () => {
  /** Holds the store's replace until `release` is called. */
  function held() {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const real = store.replacePicture.bind(store);
    const spy = vi.spyOn(store, 'replacePicture').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    return { spy, release };
  }

  it('on the Pictures page: Replace picture… is unavailable while one runs, and a second file makes no second picture', async () => {
    const user = userEvent.setup();
    const { p } = await onPage(0);
    const { spy, release } = held();
    await user.click((await openMenu(user)).getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect((await openMenu(user)).getByRole('button', { name: 'Replace picture…' })).toBeDisabled();
    await user.keyboard('{Escape}');
    await user.upload(chooser(), file());
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).toHaveBeenCalledTimes(1);
    release();
    expect(await screen.findByText('Picture replaced.')).toBeInTheDocument();
    const listed = await store.listPictures(pid);
    expect(listed).toHaveLength(1);
    expect(listed[0]!.picture.id).not.toBe(p.id);
    await waitFor(() => expect(page().getByRole('button', { name: 'Actions for A heron' })).toHaveFocus());
    expect((await openMenu(user)).getByRole('button', { name: 'Replace picture…' })).toBeEnabled();
  });

  it('in the text: the bar’s Replace picture… is unavailable while one runs', async () => {
    const user = userEvent.setup();
    await inScene();
    const { spy, release } = held();
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(bar().getByRole('button', { name: 'Replace picture…' })).toBeDisabled();
    release();
    expect(await screen.findByText('Picture replaced. It changed in 1 place.')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('M7: in the text, the sentence is visible in the picture’s bar', () => {
  it('muted, polite, said once', async () => {
    const user = userEvent.setup();
    await inScene(true);
    await user.click(bar().getByRole('button', { name: 'Replace picture…' }));
    await user.upload(chooser(), file());
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace' }));
    const said = await waitFor(() => bar().getByText('Picture replaced. It changed in 2 places.'));
    expect(said).toHaveClass('muted');
    expect(said.closest('[role="status"]')).not.toBeNull();
    expect(said.closest('.sr-only')).toBeNull();
    expect(screen.getAllByText('Picture replaced. It changed in 2 places.')).toHaveLength(1);
    expect(screen.queryByRole('status', { name: 'Picture changes' })).toBeNull();
  });
});
