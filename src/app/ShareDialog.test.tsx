// The Share dialog and sharing by email (step 11, plan Task 9; preflight F6, F9, F10, F24, F30, F31).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strFromU8, unzipSync } from 'fflate';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref } from './router';
import type { ProjectStore } from '../store/projectStore';
import { resetSettingsForTests } from '../settings/settings';
import { resetVaultForTests } from '../vault/vault';
import { requestSync } from '../sync/syncScheduler';
import ShareDialog, { SHARE_TEXT } from './ShareDialog';
import { ShareNotSavedError } from '../store/projectStore';
import type { LinkTarget } from '../share/targets';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let downloads: { name: string; blob: Blob }[];
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  localStorage.clear();
  await resetSettingsForTests();
  await resetVaultForTests();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  downloads = [];
  const blobs = new Map<string, Blob>();
  let n = 0;
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
    const url = `blob:test/${n++}`;
    blobs.set(url, b as Blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: blobs.get(this.href)! });
  });
  vi.mocked(requestSync).mockClear();
  // No request on any path of this dialog: every test runs with the network refused.
  fetchSpy = vi.fn(() => Promise.reject(new TypeError('no network in this test')));
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  cleanup();
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (navigator as { canShare?: unknown }).canShare;
  delete (navigator as { share?: unknown }).share;
});

const SNAPSHOT_EMAIL = 'This shares a copy of the text as it is now. Changes you make later are not in it.';
const SNAPSHOT_LINK = 'This shares a copy of the text as it is now. Changes you make later are not sent until you choose “Update the shared copy”.';
const LINK_WARNING = 'Anyone who has the link can open this copy without signing in, and can pass the link on.';

/** Two chapters (the first with a section and a note page), a trashed scene, a loose scene and an open post-it. */
async function salt() {
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  const a = await addScene(store, pid, ch, 'Dawn', 'The river *dropped* overnight.');
  const section = await store.createFolder(pid, ch, 'Before', 'section');
  await addScene(store, pid, section, 'Ford', 'Nobody spoke.');
  const note = await store.createScene(pid, ch, 'Research', 'note');
  await store.writeScene(pid, note, 'A note page.');
  const ch2 = await store.createFolder(pid, null, 'Untitled chapter', 'chapter');
  await addScene(store, pid, ch2, 'Bank', 'Mara climbed out.');
  const gone = await addScene(store, pid, null, 'Cut', 'In the trash.');
  await store.trash(pid, gone);
  await store.addNoteEvent(pid, {
    id: 'postit000001',
    kind: 'note',
    note: 'postit000001',
    target: { kind: 'scene', id: a },
    on: 'Dawn',
    text: 'A post-it note.',
    source: 'writer',
    at: '2026-12-07T10:00:00.000Z',
  } as never);
  return { ch, ch2, a, section };
}

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
async function openBook(hash: string) {
  openApp(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
}

/** Opens the book and the Share dialog from a chapter's row menu. */
async function openFromChapter(title = 'The Crossing') {
  const user = userEvent.setup();
  await openBook(bookHref(pid));
  const actions = await binder().findByRole('button', { name: `Actions for ${title}` });
  await user.click(actions);
  await user.click(binder().getByRole('button', { name: 'Share this chapter…' }));
  const dialog = await screen.findByRole('dialog');
  return { user, actions, dialog };
}

/** The dialog alone, for the whole book (T4's stand-in for the Sharing page, which comes in T7). */
async function openAlone(props: Partial<Parameters<typeof ShareDialog>[0]> = {}) {
  const user = userEvent.setup();
  await openBook(bookHref(pid));
  await screen.findByRole('navigation', { name: 'Binder' });
  const onClose = vi.fn();
  render(<ShareDialog projectId={pid} onClose={onClose} {...props} />);
  const dialog = await screen.findByRole('dialog');
  return { user, dialog, onClose };
}

const parts = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()));
const shares = () => store.listShares(pid);

function withShareMenu(share: (data: { files: File[]; title: string }) => Promise<void>) {
  const canShare = vi.fn((data: { files: File[] }) => data.files.every((f) => f.name.endsWith('.docx')));
  const spy = vi.fn(share);
  Object.assign(navigator, { canShare, share: spy });
  return { canShare, share: spy };
}

describe('Share this chapter… in the binder (F2, F6)', () => {
  it('is in the menu of a top-level chapter only: not a section, a scene, a note page or a folder of note pages', async () => {
    await salt();
    const notesOnly = await store.createFolder(pid, null, 'Notes', 'chapter');
    const page = await store.createScene(pid, notesOnly, 'Idea', 'note');
    await store.writeScene(pid, page, 'Just an idea.');
    const user = userEvent.setup();
    await openBook(bookHref(pid));
    const has = async (row: string) => {
      await user.click(await binder().findByRole('button', { name: `Actions for ${row}` }));
      const found = binder().queryByRole('button', { name: 'Share this chapter…' }) !== null;
      await user.keyboard('{Escape}');
      return found;
    };
    expect(await has('The Crossing')).toBe(true);
    expect(await has('Untitled chapter')).toBe(true);
    expect(await has('Before')).toBe(false);
    expect(await has('Dawn')).toBe(false);
    expect(await has('Research')).toBe(false);
    expect(await has('Notes')).toBe(false);
  });

  it('is not in a screenplay at all (novels only)', async () => {
    const sp = (await store.createProject('The Pitch', 'screenplay')).id;
    await store.createFolder(sp, null, 'Act One', 'chapter');
    const user = userEvent.setup();
    await openBook(bookHref(sp));
    await user.click(await binder().findByRole('button', { name: 'Actions for Act One' }));
    expect(binder().getByRole('button', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Share/ })).toBeNull();
  });
});

describe('the choose screen', () => {
  it('every string; the chapter preselected; By email preselected; notes off; focus on the first control', async () => {
    const { ch } = await salt();
    const { dialog } = await openFromChapter();
    expect(dialog).toHaveAccessibleName('Share “The Salt Road - The Crossing”');
    const what = within(dialog).getByRole('combobox', { name: 'What to share' });
    expect(within(what).getAllByRole('option').map((o) => o.textContent)).toEqual(['The whole book', 'The Crossing', 'Chapter 2']);
    expect(what).toHaveValue(ch);
    expect(what).toHaveFocus();
    const how = within(dialog).getByRole('radiogroup', { name: 'How to share' });
    expect(within(how).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['By email']);
    const email = within(how).getByRole('radio', { name: 'By email' });
    expect(email).toBeChecked();
    expect(email).toHaveAccessibleDescription('A copy sent by email cannot be taken back.');
    expect(within(dialog).getByRole('checkbox', { name: 'Include scene titles' })).not.toBeChecked();
    const notes = within(dialog).getByRole('checkbox', { name: 'Include open notes' });
    expect(notes).not.toBeChecked();
    expect(notes).toHaveAccessibleDescription('Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out.');
    const paper = within(dialog).getByRole('group', { name: 'Paper size' });
    expect(within(paper).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['A4', 'US Letter']);
    expect(within(paper).getByRole('radio', { name: 'A4' })).toBeChecked();
    expect(dialog).toHaveTextContent('Note pages, notes, the story bible and the trash are left out.');
    expect(dialog).toHaveTextContent(SNAPSHOT_EMAIL);
    expect(dialog).not.toHaveTextContent(LINK_WARNING);
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Share', 'Cancel']);
    expect(within(dialog).getByRole('button', { name: 'Share' })).toHaveAccessibleDescription(`Note pages, notes, the story bible and the trash are left out. ${SNAPSHOT_EMAIL}`);
  });

  it('the title follows what is chosen; ticking notes changes what the dialog says goes in', async () => {
    await salt();
    const { user, dialog } = await openFromChapter('Untitled chapter');
    expect(dialog).toHaveAccessibleName('Share “The Salt Road - Chapter 2”');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to share' }), 'The whole book');
    expect(dialog).toHaveAccessibleName('Share “The Salt Road”');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include open notes' }));
    expect(dialog).toHaveTextContent('Note pages, the story bible and the trash are left out. Open notes are included as comments.');
  });

  it('a book with no chapters offers only the whole book', async () => {
    await addScene(store, pid, null, 'One', 'Hello there.');
    const { dialog } = await openAlone();
    const what = within(dialog).getByRole('combobox', { name: 'What to share' });
    expect(within(what).getAllByRole('option').map((o) => o.textContent)).toEqual(['The whole book']);
    expect(dialog).toHaveAccessibleName('Share “The Salt Road”');
  });

  it('a chapter that is not in the book falls back to the whole book', async () => {
    await salt();
    const { dialog } = await openAlone({ chapterId: 'gonegonegone' });
    expect(within(dialog).getByRole('combobox', { name: 'What to share' })).toHaveValue('book');
  });

  it('Include the cover is offered for the whole book of a book with a cover, ticked as in the export', async () => {
    await salt();
    const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 1600, height: 2400 }, 'A ship in fog');
    await store.setCover(pid, cover.id);
    const { user, dialog } = await openFromChapter();
    expect(within(dialog).queryByRole('checkbox', { name: 'Include the cover' })).toBeNull();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to share' }), 'The whole book');
    const box = within(dialog).getByRole('checkbox', { name: 'Include the cover' });
    expect(box).toBeChecked();
    await user.click(box);
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect((await shares())[0]!.options.cover).toBe(false);
  });

  it('Escape and Cancel close it; focus goes back to the chapter’s ⋯ button; nothing is made or recorded', async () => {
    await salt();
    const first = await openFromChapter();
    await first.user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(first.actions).toHaveFocus();
    await first.user.click(first.actions);
    await first.user.click(binder().getByRole('button', { name: 'Share this chapter…' }));
    await first.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(first.actions).toHaveFocus();
    expect(downloads).toHaveLength(0);
    expect(await shares()).toEqual([]);
  });

  it('works by keyboard: Tab stays inside the dialog', async () => {
    await salt();
    const { user, dialog } = await openFromChapter();
    for (let i = 0; i < 12; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });
});

describe('By email, where the browser cannot share a Word file (the fallback, D17)', () => {
  it('Share makes the copy, downloads it, records where: email, and shows the email screen', async () => {
    await salt();
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    const heading = await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect(dialog).toHaveAccessibleName('Send it by email');
    expect(heading).toBeInTheDocument();
    expect(downloads.map((d) => d.name)).toEqual(['The Salt Road - The Crossing.docx']);
    expect(dialog).toHaveTextContent(
      'Your browser cannot attach the file to an email by itself. The file “The Salt Road - The Crossing.docx” has been downloaded. Choose “Write the email”, then attach the file to it yourself.',
    );
    const write = within(dialog).getByRole('link', { name: 'Write the email' });
    expect(write).toHaveAttribute(
      'href',
      'mailto:?subject=The%20Salt%20Road%20-%20The%20Crossing&body=I%20am%20sending%20you%20%E2%80%9CThe%20Salt%20Road%20-%20The%20Crossing%E2%80%9D%20as%20a%20Word%20document.%20It%20is%20attached%20to%20this%20email.',
    );
    expect(write).toHaveFocus();
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Download again', 'Done']);

    const [record] = await shares();
    expect(record).toMatchObject({
      where: 'email',
      what: { kind: 'chapter' },
      title: 'The Salt Road - The Crossing',
      fileName: 'The Salt Road - The Crossing.docx',
      access: null,
      link: null,
      remoteId: null,
      permissionId: null,
      linkCreatedAt: null,
      options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
    });
    expect(record!.sharedAt).toBe(record!.updatedAt);
    expect(requestSync).toHaveBeenCalledWith('edit');

    // The Word file is the export's: the chapter's text, not the other chapter's, no note page.
    const doc = strFromU8((await parts(downloads[0]!.blob))['word/document.xml']!);
    expect(doc).toContain('Nobody spoke.');
    expect(doc).not.toContain('Mara climbed out.');
    expect(doc).not.toContain('A note page.');
    expect(doc).not.toContain('In the trash.');

    await user.click(within(dialog).getByRole('button', { name: 'Download again' }));
    expect(downloads.map((d) => d.name)).toEqual(['The Salt Road - The Crossing.docx', 'The Salt Road - The Crossing.docx']);
    expect(await shares()).toHaveLength(1);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(binder().getByRole('button', { name: 'Actions for The Crossing' })).toHaveFocus();
  });

  it('Include open notes goes into the file and the record; the next time the box is off again', async () => {
    await salt();
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include open notes' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include scene titles' }));
    await user.click(within(dialog).getByRole('radio', { name: 'US Letter' }));
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    const files = await parts(downloads[0]!.blob);
    expect(strFromU8(files['word/comments.xml']!)).toContain('A post-it note.');
    expect((await shares())[0]!.options).toEqual({ sceneTitles: true, notes: true, paper: 'letter', cover: false });
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));

    await user.click(binder().getByRole('button', { name: 'Actions for The Crossing' }));
    await user.click(binder().getByRole('button', { name: 'Share this chapter…' }));
    const again = await screen.findByRole('dialog');
    expect(within(again).getByRole('checkbox', { name: 'Include open notes' })).not.toBeChecked();
    expect(within(again).getByRole('radio', { name: 'By email' })).toBeChecked();
    expect(JSON.stringify({ ...localStorage })).not.toContain('notes');
  });

  it('without the tick: no comments part and no note text anywhere in the file', async () => {
    await salt();
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    const files = await parts(downloads[0]!.blob);
    expect(Object.keys(files)).not.toContain('word/comments.xml');
    for (const name of Object.keys(files)) expect(strFromU8(files[name]!)).not.toContain('A post-it note.');
  });

  it('the whole book: a record of kind book with the book’s title', async () => {
    await salt();
    const { user, dialog } = await openAlone();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect(downloads[0]!.name).toBe('The Salt Road.docx');
    expect((await shares())[0]).toMatchObject({ what: { kind: 'book' }, title: 'The Salt Road', where: 'email' });
  });

  it('text typed less than 500 ms before sharing is in the file', async () => {
    const id = await addScene(store, pid, null, 'One', 'Start.');
    const user = userEvent.setup();
    await openBook(bookHref(pid, id));
    const { editor } = await findEditor();
    render(<ShareDialog projectId={pid} onClose={() => {}} />);
    const dialog = await screen.findByRole('dialog');
    typeAtEnd(editor, ' Fresh words.');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Share' }));
    });
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect(strFromU8((await parts(downloads[0]!.blob))['word/document.xml']!)).toContain('Fresh words.');
    void user;
  });

  it('sharing writes nothing to the book but its one share record', async () => {
    await salt();
    const dump = async () => {
      const out: Record<string, unknown> = {};
      for (const table of store.db.tables) {
        const rows = await table.toArray();
        out[table.name] = rows.filter((r) => !String((r as { path?: unknown }).path ?? '').startsWith('shares/'));
      }
      return JSON.stringify(out, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v));
    };
    const { user, dialog } = await openFromChapter();
    const before = await dump();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect(await dump()).toBe(before);
    const files = (await store.db.files.toArray()).filter((r) => r.path.startsWith('shares/'));
    expect(files.map((r) => r.path)).toEqual([`shares/${(await shares())[0]!.id}.md`]);
  });

  it('nothing to share: says so, no file, no record', async () => {
    await store.createFolder(pid, null, 'Empty chapter', 'chapter');
    const { user, dialog } = await openFromChapter('Empty chapter');
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('There is nothing to share yet.');
    expect(downloads).toHaveLength(0);
    expect(await shares()).toEqual([]);
  });

  it('a failure to make the copy says so; nothing is downloaded or recorded', async () => {
    const { a } = await salt();
    const read = store.readScene.bind(store);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'readScene').mockImplementation((p, id) => (id === a ? Promise.reject(new Error('IndexedDB broke')) : read(p, id)));
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not make the Word copy.');
    expect(downloads).toHaveLength(0);
    expect(await shares()).toEqual([]);
  });

  it('Cancel while the copy is being made: nothing is downloaded or recorded afterwards', async () => {
    await salt();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const load = store.loadManifest.bind(store);
    const { user, dialog } = await openFromChapter();
    vi.spyOn(store, 'loadManifest').mockImplementation(async (p) => {
      await held;
      return load(p);
    });
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('Making the Word copy…');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(downloads).toHaveLength(0);
    expect(await shares()).toEqual([]);
  });
});

describe('By email, where the browser’s share menu takes the file (F9: two clicks)', () => {
  it('Share makes the copy; Send it… opens the menu with the file; on success a record where: device', async () => {
    await salt();
    const menu = withShareMenu(() => Promise.resolve());
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    const send = await within(dialog).findByRole('button', { name: 'Send it…' });
    expect(dialog).toHaveTextContent('The copy is ready.');
    expect(send).toHaveFocus();
    expect(menu.share).not.toHaveBeenCalled();
    expect(downloads).toHaveLength(0);
    expect(await shares()).toEqual([]);
    await user.click(send);
    expect(menu.share).toHaveBeenCalledTimes(1);
    const [{ files, title }] = menu.share.mock.calls[0]!;
    expect(title).toBe('The Salt Road - The Crossing');
    expect(files.map((f) => [f.name, f.type])).toEqual([['The Salt Road - The Crossing.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]);
    expect(await within(dialog).findByText('Shared “The Salt Road - The Crossing”.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Done' })).toHaveFocus();
    expect((await shares())[0]).toMatchObject({ where: 'device', title: 'The Salt Road - The Crossing', link: null });
    expect(downloads).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(binder().getByRole('button', { name: 'Actions for The Crossing' })).toHaveFocus();
  });

  it('closing the menu (AbortError) goes back to Send it… with no record; a second try records once', async () => {
    await salt();
    let answer: Promise<void> = Promise.reject(new DOMException('closed', 'AbortError'));
    answer.catch(() => {});
    const menu = withShareMenu(() => answer);
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Send it…' }));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Send it…' })).not.toHaveAttribute('aria-disabled'));
    expect(await shares()).toEqual([]);
    answer = Promise.resolve();
    await user.click(within(dialog).getByRole('button', { name: 'Send it…' }));
    expect(await within(dialog).findByText('Shared “The Salt Road - The Crossing”.')).toBeInTheDocument();
    expect(menu.share).toHaveBeenCalledTimes(2);
    expect(await shares()).toHaveLength(1);
  });

  it('a menu that refuses (NotAllowedError) falls back: download, email screen, record where: email', async () => {
    await salt();
    withShareMenu(() => Promise.reject(new DOMException('too late', 'NotAllowedError')));
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Send it…' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect(downloads).toHaveLength(1);
    expect((await shares()).map((r) => r.where)).toEqual(['email']);
  });
});

describe('the record of what was shared (T1: saveShare)', () => {
  it('a save that fails once is tried again after reading the list; nothing is said when it then works', async () => {
    await salt();
    const save = store.saveShare.bind(store);
    const spy = vi.spyOn(store, 'saveShare').mockRejectedValueOnce(new ShareNotSavedError()).mockImplementation(save);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const list = vi.spyOn(store, 'listShares');
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(list).toHaveBeenCalled();
    expect(spy.mock.calls.every(([, , options]) => options?.newLink === true)).toBe(true);
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(await shares()).toHaveLength(1);
  });

  it('a save that fails twice is told plainly; the copy was still handed over', async () => {
    await salt();
    vi.spyOn(store, 'saveShare').mockRejectedValue(new Error('IndexedDB broke'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This copy could not be added to the list of what you have shared from this book.');
    expect(downloads).toHaveLength(1);
  });
});

describe('link choices (empty in T4; the dialog renders what targets.ts lists)', () => {
  const target = (where: 'gdocs' | 'onedrive', configured: boolean): LinkTarget => ({
    where,
    isConfigured: () => configured,
    create: vi.fn(),
    update: vi.fn(),
    stop: vi.fn(),
    deleteCopy: vi.fn(),
  });

  it('a target not set up is shown disabled with its sentence; By email stays preselected', async () => {
    await salt();
    const { dialog } = await openAlone({ targets: [target('gdocs', false), target('onedrive', false)] });
    const how = within(dialog).getByRole('radiogroup', { name: 'How to share' });
    expect(within(how).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['By email', 'As a Google Docs link', 'As a OneDrive link']);
    expect(within(how).getByRole('radio', { name: 'By email' })).toBeChecked();
    const google = within(how).getByRole('radio', { name: 'As a Google Docs link' });
    expect(google).toBeDisabled();
    expect(google).toHaveAccessibleDescription('Google Docs links are not set up on this copy of Inkcomplete.');
    expect(within(how).getByRole('radio', { name: 'As a OneDrive link' })).toHaveAccessibleDescription('OneDrive links are not set up on this copy of Inkcomplete.');
  });

  it('choosing a link shows who can open it and the warning before Share can be pressed; View is the default', async () => {
    await salt();
    const { user, dialog } = await openAlone({ targets: [target('gdocs', true), target('onedrive', true)] });
    expect(dialog).not.toHaveTextContent(LINK_WARNING);
    await user.click(within(dialog).getByRole('radio', { name: 'As a Google Docs link' }));
    const access = within(dialog).getByRole('radiogroup', { name: 'Anyone with the link can' });
    expect(within(access).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['View', 'Comment']);
    expect(within(access).getByRole('radio', { name: 'View' })).toBeChecked();
    expect(dialog).toHaveTextContent(LINK_WARNING);
    expect(dialog).toHaveTextContent(SNAPSHOT_LINK);
    expect(within(dialog).getByRole('button', { name: 'Share' })).toHaveAccessibleDescription(expect.stringContaining(LINK_WARNING));
    await user.click(within(dialog).getByRole('radio', { name: 'As a OneDrive link' }));
    expect(within(dialog).queryByRole('radiogroup', { name: 'Anyone with the link can' })).toBeNull();
    expect(dialog).toHaveTextContent('Anyone with the link can view.');
    expect(dialog).toHaveTextContent(LINK_WARNING);
    await user.click(within(dialog).getByRole('radio', { name: 'By email' }));
    expect(dialog).not.toHaveTextContent(LINK_WARNING);
    expect(dialog).toHaveTextContent(SNAPSHOT_EMAIL);
  });
});

describe('SHARE_TEXT', () => {
  it('holds the plan’s strings as the pre-flight changed them', () => {
    expect(SHARE_TEXT.menuItem).toBe('Share this chapter…');
    expect(SHARE_TEXT.making).toBe('Making the Word copy…');
    expect(SHARE_TEXT.ready).toBe('The copy is ready.');
    expect(SHARE_TEXT.send).toBe('Send it…');
  });
});
