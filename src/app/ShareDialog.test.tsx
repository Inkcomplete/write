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
import { hasActiveLink } from '../share/shareRecord';
import { isHandedOver, onedriveShareTarget } from '../share/onedriveShare';
import { fakeGraph, type FakeGraph } from '../storage/testing/fakeGraph';
import { LINK_TARGETS } from './shareTargets';
import type { LinkTarget } from '../share/targets';
import { googleShareTarget } from '../share/googleShare';
import { fakeDrive, type FakeDrive } from '../storage/testing/fakeDrive';
import { GoogleAuthRequiredError } from '../storage/googleAuth';
import { explainError } from '../storage/providers';

vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));
/** The Word copy last asked for, as made by the real builder: a test can wait for it to be done (final review M6). */
const wordFiles = vi.hoisted(() => ({ last: null as Promise<unknown> | null }));
vi.mock('./wordFile', async (original) => {
  const real = await original<typeof import('./wordFile')>();
  return {
    ...real,
    makeWordFile: (...args: Parameters<typeof real.makeWordFile>) => {
      const made = real.makeWordFile(...args);
      wordFiles.last = made;
      return made;
    },
  };
});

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
  await store.writeScene(pid, note, 'A sketchpad.');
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
    // This copy of the app has no Google or Microsoft client id in a test: the link choices are there, switched off, and say why.
    expect(within(how).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['By email', 'As a Google Docs link', 'As a OneDrive link']);
    const onedrive = within(how).getByRole('radio', { name: 'As a OneDrive link' });
    expect(onedrive).toBeDisabled();
    expect(onedrive).toHaveAccessibleDescription('OneDrive links are not set up on this copy of Inkcomplete.');
    const google = within(how).getByRole('radio', { name: 'As a Google Docs link' });
    expect(google).toBeDisabled();
    expect(google).toHaveAccessibleDescription('Google Docs links are not set up on this copy of Inkcomplete.');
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
    expect(dialog).toHaveTextContent('Sketchpads, notes, the story bible and the trash are left out.');
    expect(dialog).toHaveTextContent(SNAPSHOT_EMAIL);
    expect(dialog).not.toHaveTextContent(LINK_WARNING);
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Share', 'Cancel']);
    expect(within(dialog).getByRole('button', { name: 'Share' })).toHaveAccessibleDescription(`Sketchpads, notes, the story bible and the trash are left out. ${SNAPSHOT_EMAIL}`);
  });

  it('the title follows what is chosen; ticking notes changes what the dialog says goes in', async () => {
    await salt();
    const { user, dialog } = await openFromChapter('Untitled chapter');
    expect(dialog).toHaveAccessibleName('Share “The Salt Road - Chapter 2”');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to share' }), 'The whole book');
    expect(dialog).toHaveAccessibleName('Share “The Salt Road”');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include open notes' }));
    expect(dialog).toHaveTextContent('Sketchpads, the story bible and the trash are left out. Open notes are included as comments.');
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
    await waitFor(() => expect(write).toHaveFocus());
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
    expect(doc).not.toContain('A sketchpad.');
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
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    // An error whose words could hold the writer's text: only its kind is logged (final review M7).
    const broke = new Error('IndexedDB broke on “It was a dark night”');
    vi.spyOn(store, 'readScene').mockImplementation((p, id) => (id === a ? Promise.reject(broke) : read(p, id)));
    const { user, dialog } = await openFromChapter();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not make the Word copy.');
    expect(downloads).toHaveLength(0);
    expect(await shares()).toEqual([]);
    expect(logged).toHaveBeenCalled();
    for (const args of logged.mock.calls) {
      expect(args).not.toContain(broke);
      expect(args.map(String).join(' ')).not.toContain('dark night');
    }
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
    wordFiles.last = null;
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('Making the Word copy…');
    await expect.poll(() => wordFiles.last !== null).toBe(true);
    const making = wordFiles.last!;
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    release();
    // The copy is made after all (a positive signal that the work reached its end), and then dropped:
    // the dialog's own wait on it was registered first, so it has run by the time this one resumes.
    expect(await making).toMatchObject({ name: 'The Salt Road - The Crossing.docx' });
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

describe('link choices (the dialog renders the targets it is given)', () => {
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

describe('As a Google Docs link (T5; plan Task 10, preflight F16, F18, F20, F24)', () => {
  const SNAPSHOT = SNAPSHOT_LINK;
  const KEPT = 'It is kept in your Google Drive, in Inkcomplete › Shared copies.';

  /** The real Google target over the strict fake Drive; `hold` keeps a request waiting until released. */
  function google(over: { getToken?: (interactive: boolean) => Promise<string> } = {}) {
    const drive = fakeDrive();
    const auth = drive.auth();
    const preload = vi.fn();
    const holds: Array<{ match: (url: string, method: string) => boolean; wait: Promise<void> }> = [];
    let after: ((url: string, method: string) => void) | null = null;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      for (const h of holds) if (h.match(url, method)) await h.wait;
      const response = await drive.fetch(input, init);
      after?.(url, method);
      return response;
    }) as typeof fetch;
    const target = googleShareTarget(
      { getToken: over.getToken ?? auth.getToken, invalidate: auth.invalidate, isConfigured: () => true, preload },
      { fetchImpl, sleep: async () => {}, explainSignIn: (e) => explainError(e, 'gdrive') },
    );
    const hold = (match: (url: string, method: string) => boolean) => {
      let release!: () => void;
      holds.push({ match, wait: new Promise<void>((r) => (release = r)) });
      return release;
    };
    return { drive, auth, preload, target, hold, afterEach: (fn: typeof after) => (after = fn) };
  }
  const docsIn = (drive: FakeDrive) => [...drive.files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.document');
  const linkOfDoc = (id: string) => `https://docs.google.com/document/d/${id}/edit?usp=drivesdk`;

  async function openWithGoogle(g: ReturnType<typeof google>, props: Partial<Parameters<typeof ShareDialog>[0]> = {}) {
    const opened = await openAlone({ targets: [g.target], ...props });
    await opened.user.click(within(opened.dialog).getByRole('radio', { name: 'As a Google Docs link' }));
    return opened;
  }
  const share = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => user.click(within(dialog).getByRole('button', { name: 'Share' }));

  it('choosing the radio loads the sign-in and asks nothing else; nothing is sent until Share', async () => {
    await salt();
    const g = google();
    const { dialog } = await openWithGoogle(g);
    expect(g.preload).toHaveBeenCalledTimes(1);
    expect(g.auth.interactiveCalls).toBe(0);
    expect(g.drive.requests).toEqual([]);
    expect(within(dialog).getByRole('radio', { name: 'Comment' })).toHaveAccessibleDescription('Comments stay in the Google Doc. Inkcomplete does not bring them back.');
    expect(await shares()).toEqual([]);
  });

  it('Share signs in inside the click, says what it is doing, and shows the link, who can open it and where the copy is', async () => {
    const { ch } = await salt();
    const g = google();
    const releaseUpload = g.hold((url) => url.includes('/upload/'));
    const releaseLink = g.hold((url, method) => method === 'POST' && url.includes('/permissions'));
    const saveShare = vi.spyOn(store, 'saveShare');
    const { user, dialog, onClose } = await openWithGoogle(g, { chapterId: ch });
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const signIn = vi.spyOn(g.target, 'signIn');
    await share(user, dialog);
    // Asked for interactively, once, by the click itself: before the Word copy was made or anything was sent.
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(g.auth.interactiveCalls).toBe(1);
    expect(await within(dialog).findByText('Uploading to your Google Drive…')).toHaveAttribute('role', 'status');
    expect(docsIn(g.drive)).toEqual([]);
    releaseUpload();
    expect(await within(dialog).findByText('Making the link…')).toHaveAttribute('role', 'status');
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id)).toEqual([]);
    releaseLink();

    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
    const link = linkOfDoc(doc!.id);
    const field = within(dialog).getByRole('textbox', { name: 'Link' });
    expect(field).toHaveValue(link);
    expect(field).toHaveAttribute('readonly');
    const open = within(dialog).getByRole('link', { name: /^Open ?\(opens in a new tab\)$/ });
    expect(open).toHaveAttribute('href', link);
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(dialog).toHaveTextContent('Anyone who has this link can view this copy.');
    expect(dialog).not.toHaveTextContent('view and comment');
    expect(dialog).not.toHaveTextContent('Comments stay in the Google Doc.');
    expect(dialog).not.toHaveTextContent('Includes your open notes');
    expect(dialog).toHaveTextContent(SNAPSHOT);
    expect(dialog).toHaveTextContent(KEPT);
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Copy link', 'Done']);
    const copy = within(dialog).getByRole('button', { name: 'Copy link' });
    await waitFor(() => expect(copy).toHaveFocus());

    // The copy in Drive: the chapter's Word file under its name without the extension, readable by link.
    expect(doc!.name).toBe('The Salt Road - The Crossing');
    expect(g.drive.permissionsOf(doc!.id)).toEqual([{ id: 'anyoneWithLink', type: 'anyone', role: 'reader', allowFileDiscovery: false }]);
    const word = unzipSync(g.drive.importedBytesOf(doc!.id));
    expect(strFromU8(word['word/document.xml']!)).toContain('dropped');
    expect(word['word/comments.xml']).toBeUndefined();

    // The record: a new link, saved as one.
    const [record] = await shares();
    expect(record).toMatchObject({
      what: { kind: 'chapter', chapterId: ch },
      title: 'The Salt Road - The Crossing',
      where: 'gdocs',
      access: 'view',
      link,
      remoteId: doc!.id,
      permissionId: 'anyoneWithLink',
      fileName: 'The Salt Road - The Crossing.docx',
      options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
      stoppedAt: null,
      copyDeletedAt: null,
      removedAt: null,
    });
    // Recorded when the copy was up, then again as the link that was made (a new link, later than the first save).
    expect(Date.parse(record!.linkCreatedAt!)).toBeGreaterThan(Date.parse(record!.sharedAt));
    expect(record!.accessChangedAt).toBe(record!.linkCreatedAt);
    expect(doc!.appProperties).toEqual({ inkcompleteShare: record!.id, inkcompleteBook: pid });
    expect(saveShare).toHaveBeenCalledTimes(2);
    expect(saveShare.mock.calls.every(([, , options]) => options?.newLink === true)).toBe(true);
    expect(requestSync).toHaveBeenCalledWith('edit');

    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(link);
    expect(await within(dialog).findByText('Copied.')).toHaveAttribute('role', 'status');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the copy is recorded before it can be public: a tab that dies while the link is made leaves a listed record of that copy, from which it can be stopped (T5 review I1)', async () => {
    await salt();
    const g = google();
    const releaseLink = g.hold((url, method) => method === 'POST' && url.includes('/permissions'));
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByText('Making the link…');
    // The request for the link has not been answered; whatever happens to the tab now, the list holds the copy.
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id)).toEqual([]);
    const [early] = await shares();
    expect(early).toMatchObject({ where: 'gdocs', remoteId: doc!.id, link: linkOfDoc(doc!.id), permissionId: null, access: 'view', stoppedAt: null, copyDeletedAt: null });
    expect(early!.linkCreatedAt).not.toBeNull();
    expect(hasActiveLink(early!)).toBe(true);
    expect(doc!.appProperties!.inkcompleteShare).toBe(early!.id);
    // The tab is gone; Google makes the link. From the record alone, on a fresh start, the link can be removed.
    cleanup();
    releaseLink();
    await waitFor(() => expect(g.drive.permissionsOf(doc!.id)).toHaveLength(1));
    await g.target.stop(early!);
    expect(g.drive.permissionsOf(doc!.id)).toEqual([]);
  });

  it('M4: while Share works the choices cannot be changed', async () => {
    await salt();
    const g = google();
    const release = g.hold((url) => url.includes('/upload/'));
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByText('Uploading to your Google Drive…');
    for (const control of [...within(dialog).getAllByRole('radio'), ...within(dialog).getAllByRole('checkbox'), within(dialog).getByRole('combobox')]) expect(control).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeEnabled();
    release();
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
  });

  it('Comment, with open notes: a commenter link, the notes in the copy, and the screen says both', async () => {
    await salt();
    const g = google();
    const { user, dialog } = await openWithGoogle(g);
    await user.click(within(dialog).getByRole('radio', { name: 'Comment' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include open notes' }));
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id).map((p) => p.role)).toEqual(['commenter']);
    expect(dialog).toHaveTextContent('Anyone who has this link can view and comment on this copy.');
    expect(dialog).toHaveTextContent('Comments stay in the Google Doc. Inkcomplete does not bring them back.');
    expect(dialog).toHaveTextContent('Includes your open notes');
    expect(strFromU8(unzipSync(g.drive.importedBytesOf(doc!.id))['word/comments.xml']!)).toContain('A post-it note.');
    const [record] = await shares();
    expect(record).toMatchObject({ access: 'comment', what: { kind: 'book' }, options: { notes: true } });
    expect(doc!.name).toBe('The Salt Road');
  });

  it('where the browser will not copy for the writer, the link is selected in its field and the screen says so', async () => {
    await salt();
    const g = google();
    const { user, dialog } = await openWithGoogle(g);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'));
    await share(user, dialog);
    await user.click(await within(dialog).findByRole('button', { name: 'Copy link' }));
    expect(await within(dialog).findByText('The link could not be copied for you. It is selected: copy it yourself.')).toHaveAttribute('role', 'status');
    const field = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Link' });
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(field.value.length);
  });

  it('a sign-in window that was closed: said in the storage screen’s words, nothing sent, nothing recorded, and the writer can choose again', async () => {
    await salt();
    const closed = new GoogleAuthRequiredError('Google sign-in was closed or blocked. Sign in to keep saving.', 'popup_closed');
    const g = google({ getToken: () => Promise.reject(closed) });
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The sign-in window was closed.');
    expect(g.drive.requests).toEqual([]);
    expect(await shares()).toEqual([]);
    expect(within(dialog).getByRole('radio', { name: 'By email' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Share' })).not.toHaveAttribute('aria-disabled');
  });

  it('too large for Google Docs: said before anything is uploaded; nothing is recorded', async () => {
    await salt();
    const g = google();
    g.drive.about.maxImportSizes = { 'application/vnd.google-apps.document': '100' };
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This copy is too large for Google Docs. Share one chapter at a time, or share by email.');
    expect(g.drive.files.size).toBe(0);
    expect(await shares()).toEqual([]);
    expect(within(dialog).getByRole('heading', { name: 'Share “The Salt Road”' })).toBeInTheDocument();
  });

  it('offline, and a full Drive: each in its own sentence', async () => {
    await salt();
    const g = google();
    const { user, dialog } = await openWithGoogle(g);
    g.drive.failNetwork(1);
    await share(user, dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('You seem to be offline. Try again when you are back online.');
    g.drive.failWith(403, 1, 'storageQuotaExceeded');
    await share(user, dialog);
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Your Google Drive is full.'));
    expect(docsIn(g.drive)).toEqual([]);
    expect(await shares()).toEqual([]);
  });

  it('Google forbids a link anyone can open: the dialog says so and that the copy is in Drive, not shared; the copy is listed, as not shared', async () => {
    await salt();
    const g = google();
    g.drive.blockAnyoneLinks = true;
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe(
      'Google did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your Drive, not shared.',
    );
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id)).toEqual([]);
    // Listed, so that the copy can be deleted from the list of shared copies; and it does not read as shared.
    const [record] = await shares();
    expect(record).toMatchObject({ remoteId: doc!.id, permissionId: null, copyDeletedAt: null });
    expect(record!.stoppedAt).not.toBeNull();
    expect(hasActiveLink(record!)).toBe(false);
  });

  it('the connection goes after the upload and before the link: the sentence, and that the copy is in Drive, not shared', async () => {
    await salt();
    const g = google();
    g.drive.afterRequest('POST', '/upload/', () => g.drive.failNetwork(1));
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    expect((await within(dialog).findByRole('alert')).textContent).toBe('You seem to be offline. Try again when you are back online. The copy is in your Drive, not shared.');
    expect(g.drive.permissionsOf(docsIn(g.drive)[0]!.id)).toEqual([]);
    const [record] = await shares();
    expect(record!.remoteId).toBe(docsIn(g.drive)[0]!.id);
    expect(hasActiveLink(record!)).toBe(false);
  });

  it('the answer about the link is lost for good: the screen says the link may work, shows it, and the copy is listed as shared', async () => {
    await salt();
    const g = google();
    // The link request reaches Google, which makes the link; its answer and everything after are lost.
    g.afterEach((url, method) => {
      if (method === 'POST' && url.includes('/permissions')) {
        g.drive.failNetwork(1000);
        throw new TypeError('Failed to fetch');
      }
    });
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'The link may have been made' });
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id)).toHaveLength(1);
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'The copy is in your Google Drive, but the connection was lost before Google said whether the link was made. Treat the link as working: anyone who has it may be able to open this copy.',
    );
    expect(within(dialog).getByRole('textbox', { name: 'Link' })).toHaveValue(linkOfDoc(doc!.id));
    expect(dialog).not.toHaveTextContent('Anyone who has this link can view this copy.');
    expect(dialog).toHaveTextContent(KEPT);
    const [record] = await shares();
    expect(record).toMatchObject({ where: 'gdocs', link: linkOfDoc(doc!.id), remoteId: doc!.id, permissionId: null, access: 'view', stoppedAt: null });
    expect(record!.linkCreatedAt).toBe(record!.sharedAt);
  });

  it('the copy cannot be recorded: read again, tried once more, then no link is made, the copy goes to the trash, and it is said plainly; nothing of it in a log', async () => {
    await salt();
    const g = google();
    const saveShare = vi.spyOn(store, 'saveShare').mockRejectedValue(new ShareNotSavedError());
    const list = vi.spyOn(store, 'listShares');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    expect((await within(dialog).findByRole('alert')).textContent).toBe('This copy could not be added to the list of what you have shared from this book, so no link was made.');
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id)).toEqual([]);
    expect(doc!.trashed).toBe(true);
    expect(g.drive.requests.some((r) => r.method === 'POST' && r.url.includes('/permissions'))).toBe(false);
    expect(within(dialog).getByRole('heading', { name: 'Share “The Salt Road”' })).toBeInTheDocument();
    expect(saveShare).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain('docs.google.com');
    expect(JSON.stringify(logged.mock.calls)).not.toContain(doc!.id);
  });

  it('the link was made but cannot be added to the record: the link is on the screen, and the list already holds the copy as shared', async () => {
    await salt();
    const g = google();
    const real = store.saveShare.bind(store);
    vi.spyOn(store, 'saveShare').mockImplementationOnce(real).mockRejectedValue(new ShareNotSavedError());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
    const [doc] = docsIn(g.drive);
    expect(within(dialog).getByRole('textbox', { name: 'Link' })).toHaveValue(linkOfDoc(doc!.id));
    const [record] = await shares();
    expect(record).toMatchObject({ remoteId: doc!.id, link: linkOfDoc(doc!.id), permissionId: null, stoppedAt: null });
    expect(hasActiveLink(record!)).toBe(true);
    // The list says what is true (shared, this link), so nothing more is said.
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('a save that fails once is tried again; the link is then in the list and nothing is said', async () => {
    await salt();
    const g = google();
    const real = store.saveShare.bind(store);
    vi.spyOn(store, 'saveShare').mockRejectedValueOnce(new ShareNotSavedError()).mockImplementation(real);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(await shares()).toHaveLength(1);
  });

  it('Cancel while the copy is going up: no link is made, the copy goes to the Drive trash, nothing is recorded', async () => {
    await salt();
    const g = google();
    const release = g.hold((url) => url.includes('/upload/'));
    const { user, dialog, onClose } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByText('Uploading to your Google Drive…');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    release();
    await waitFor(() => expect(docsIn(g.drive)[0]?.trashed).toBe(true));
    expect(g.drive.permissionsOf(docsIn(g.drive)[0]!.id)).toEqual([]);
    expect(g.drive.requests.some((r) => r.method === 'POST' && r.url.includes('/permissions'))).toBe(false);
    expect(await shares()).toEqual([]);
  });

  it('Cancel while the link is being made: the link exists, so it is recorded all the same', async () => {
    await salt();
    const g = google();
    const release = g.hold((url, method) => method === 'POST' && url.includes('/permissions'));
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByText('Making the link…');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    release();
    await waitFor(async () => expect(await shares()).toHaveLength(1));
    const [doc] = docsIn(g.drive);
    expect(g.drive.permissionsOf(doc!.id)).toHaveLength(1);
    expect((await shares())[0]).toMatchObject({ link: linkOfDoc(doc!.id), remoteId: doc!.id, stoppedAt: null });
  });

  it('a link that is not https on a Google Docs host is never shown or stored', async () => {
    await salt();
    const g = google();
    vi.spyOn(g.target, 'create').mockResolvedValue({ remoteId: 'abc', permissionId: 'anyoneWithLink', link: 'javascript:alert(1)' });
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
    // No link but the app's own Sharing page (T7).
    expect(within(dialog).queryAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([`#/p/${pid}/sharing`]);
    expect(within(dialog).queryByRole('textbox', { name: 'Link' })).toBeNull();
    expect(dialog.innerHTML).not.toContain('javascript:');
    expect((await shares())[0]).toMatchObject({ link: null, remoteId: 'abc' });
  });

  it('no token is ever in the page', async () => {
    await salt();
    const g = google();
    const { user, dialog } = await openWithGoogle(g);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'Shared as a Google Doc' });
    expect(document.body.innerHTML).not.toContain('fake-token');
    expect(JSON.stringify(await shares())).not.toContain('fake-token');
  });
});

describe('As a OneDrive link, inside the permission the app has (T6; preflight F1, F21)', () => {
  const KEPT = 'It is kept in your OneDrive, in Inkcomplete’s own folder in Apps, in Shared copies.';
  const HANDOVER =
    'Microsoft does not let Inkcomplete make a sharing link with the access it has, and Inkcomplete will not ask for access to all your files. Open the copy in OneDrive and choose Share there.';
  const OWN_LINK = 'Inkcomplete cannot see or remove a link you make in OneDrive. If you make one, remove it there.';

  /** The real OneDrive target over the strict fake Graph; `hold` keeps a request waiting until released. */
  function onedrive(options: { mayLink?: boolean; answer?: (url: string, method: string, real: () => Promise<Response>) => Promise<Response> | null } = {}) {
    const graph = fakeGraph();
    graph.appFolderMayCreateLinks = options.mayLink === true;
    const auth = graph.auth();
    const preload = vi.fn();
    const holds: Array<{ match: (url: string, method: string) => boolean; wait: Promise<void> }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      for (const h of holds) if (h.match(url, method)) await h.wait;
      return options.answer?.(url, method, () => graph.fetch(input, init)) ?? graph.fetch(input, init);
    }) as typeof fetch;
    const target = onedriveShareTarget(
      { getToken: auth.getToken, invalidate: auth.invalidate, isConfigured: () => true, preload },
      { fetchImpl, sleep: async () => {}, explainSignIn: (e) => explainError(e, 'onedrive') },
    );
    const hold = (match: (url: string, method: string) => boolean) => {
      let release!: () => void;
      holds.push({ match, wait: new Promise<void>((r) => (release = r)) });
      return release;
    };
    return { graph, auth, preload, target, hold };
  }
  const copiesIn = (graph: FakeGraph) => {
    const folder = graph.children(graph.approotId()).find((i) => i.name === 'Shared copies');
    // Each copy is in a folder of its own, named by its record's id.
    return folder ? graph.children(folder.id).flatMap((own) => graph.children(own.id)) : [];
  };
  async function openWithOneDrive(o: ReturnType<typeof onedrive>, props: Partial<Parameters<typeof ShareDialog>[0]> = {}) {
    const opened = await openAlone({ targets: [o.target], ...props });
    await opened.user.click(within(opened.dialog).getByRole('radio', { name: 'As a OneDrive link' }));
    return opened;
  }
  const share = (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => user.click(within(dialog).getByRole('button', { name: 'Share' }));

  it('is one of the app’s own link choices, after Google Docs', () => {
    expect(LINK_TARGETS.map((t) => t.where)).toEqual(['gdocs', 'onedrive']);
    expect(LINK_TARGETS[1]!.setAccess).toBeUndefined();
  });

  it('choosing the radio gets the sign-in ready and asks nothing; it says who can open a link, and the warning, before Share', async () => {
    await salt();
    const o = onedrive();
    const { dialog } = await openWithOneDrive(o);
    expect(o.preload).toHaveBeenCalledTimes(1);
    expect(o.auth.interactiveCalls).toBe(0);
    expect(o.graph.requests).toEqual([]);
    expect(dialog).toHaveTextContent('Anyone with the link can view.');
    expect(dialog).toHaveTextContent(LINK_WARNING);
    expect(within(dialog).queryByRole('radio', { name: 'Comment' })).toBeNull();
    expect(await shares()).toEqual([]);
  });

  it('Microsoft will not make the link: the copy is in OneDrive, the screen hands over and says what the app cannot do; it is never called shared', async () => {
    const { ch } = await salt();
    const o = onedrive();
    const releaseUpload = o.hold((url, method) => method === 'PUT' && url.includes('/content'));
    const releaseLink = o.hold((url) => url.includes('/createLink'));
    const { user, dialog, onClose } = await openWithOneDrive(o, { chapterId: ch });
    const signIn = vi.spyOn(o.target, 'signIn');
    await share(user, dialog);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(o.auth.interactiveCalls).toBe(1);
    expect(await within(dialog).findByText('Uploading to your OneDrive…')).toHaveAttribute('role', 'status');
    releaseUpload();
    expect(await within(dialog).findByText('Making the link…')).toHaveAttribute('role', 'status');
    releaseLink();

    await within(dialog).findByRole('heading', { name: 'The copy is in your OneDrive' });
    const [copy] = copiesIn(o.graph);
    expect(copy!.name).toBe('The Salt Road - The Crossing.docx');
    expect(strFromU8(unzipSync(o.graph.bytesOf(copy!.id))['word/document.xml']!)).toContain('dropped');
    expect(o.graph.linksOf(copy!.id)).toEqual([]);
    expect(dialog).toHaveTextContent(HANDOVER);
    expect(dialog).toHaveTextContent(OWN_LINK);
    expect(dialog).toHaveTextContent(SNAPSHOT_LINK);
    expect(dialog).toHaveTextContent(KEPT);
    // Not one word that says it is shared, and no link of the app's to copy.
    expect(dialog).not.toHaveTextContent('Shared as a OneDrive link');
    expect(dialog).not.toHaveTextContent('Anyone who has this link');
    expect(within(dialog).queryByRole('textbox', { name: 'Link' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Copy link' })).toBeNull();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    const open = within(dialog).getByRole('link', { name: /^Open in OneDrive ?\(opens in a new tab\)$/ });
    expect(open).toHaveAttribute('href', `https://onedrive.live.com/?id=${copy!.id}`);
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Done']);
    await waitFor(() => expect(open).toHaveFocus());

    // Asked once, with the sign-in the app has; nothing wider was asked for.
    expect(o.graph.requests.filter((r) => r.url.includes('/createLink'))).toHaveLength(1);
    expect(o.graph.tokenRequests).toEqual([]);
    expect(o.auth.interactiveCalls).toBe(1);

    // The record: the copy, with no link, no access and not shared; the list can tell it is a handed-over copy.
    const [record] = await shares();
    expect(record).toMatchObject({
      what: { kind: 'chapter', chapterId: ch },
      where: 'onedrive',
      access: null,
      link: null,
      remoteId: copy!.id,
      permissionId: null,
      fileName: 'The Salt Road - The Crossing.docx',
      copyDeletedAt: null,
      removedAt: null,
    });
    expect(hasActiveLink(record!)).toBe(false);
    expect(isHandedOver(record!)).toBe(true);
    expect(document.body.innerHTML).not.toContain('EwB-fake');
    expect(JSON.stringify(record)).not.toContain('EwB-fake');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with open notes: the hand-over screen says so', async () => {
    await salt();
    const o = onedrive();
    const { user, dialog } = await openWithOneDrive(o);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include open notes' }));
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'The copy is in your OneDrive' });
    expect(dialog).toHaveTextContent('Includes your open notes');
  });

  it('Microsoft makes the link: the link with Copy link and Open, who can open it and where the copy is kept', async () => {
    await salt();
    const o = onedrive({ mayLink: true });
    const { user, dialog } = await openWithOneDrive(o);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'Shared as a OneDrive link' });
    const [copy] = copiesIn(o.graph);
    const [link] = o.graph.linksOf(copy!.id);
    expect(new URL(link!).hostname).toBe('1drv.ms');
    expect(within(dialog).getByRole('textbox', { name: 'Link' })).toHaveValue(link);
    const open = within(dialog).getByRole('link', { name: /^Open ?\(opens in a new tab\)$/ });
    expect(open).toHaveAttribute('href', link);
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(dialog).toHaveTextContent('Anyone who has this link can view this copy.');
    expect(dialog).not.toHaveTextContent('comment');
    expect(dialog).toHaveTextContent(SNAPSHOT_LINK);
    expect(dialog).toHaveTextContent(KEPT);
    expect(dialog).not.toHaveTextContent('The copy is in your OneDrive');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(link);
    const [record] = await shares();
    expect(record).toMatchObject({ where: 'onedrive', access: 'view', link, remoteId: copy!.id, stoppedAt: null });
    expect(record!.permissionId).toMatch(/^PERM/);
    expect(hasActiveLink(record!)).toBe(true);
    expect(isHandedOver(record!)).toBe(false);
  });

  it('the copy is recorded before the link is asked for: a tab that dies in that moment leaves it listed, as shared, so that it can be stopped', async () => {
    await salt();
    const o = onedrive({ mayLink: true });
    const release = o.hold((url) => url.includes('/createLink'));
    const { user, dialog } = await openWithOneDrive(o);
    await share(user, dialog);
    await within(dialog).findByText('Making the link…');
    const [copy] = copiesIn(o.graph);
    const [early] = await shares();
    expect(early).toMatchObject({ where: 'onedrive', remoteId: copy!.id, link: null, permissionId: null, stoppedAt: null });
    expect(hasActiveLink(early!)).toBe(true);
    cleanup();
    release();
    await waitFor(() => expect(o.graph.linksOf(copy!.id)).toHaveLength(1));
    await o.target.stop(early!);
    expect(o.graph.linksOf(copy!.id)).toEqual([]);
  });

  it('an organisation forbids such links: said in the plan’s sentence, once; the copy is listed as not shared', async () => {
    await salt();
    const o = onedrive({ mayLink: true });
    o.graph.blockAnonymousLinks = true;
    const { user, dialog } = await openWithOneDrive(o);
    await share(user, dialog);
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Microsoft did not allow a link that anyone can open. If this is a work or school account, your organisation may have turned such links off. The copy is in your OneDrive, not shared.',
    );
    const [record] = await shares();
    expect(record!.remoteId).toBe(copiesIn(o.graph)[0]!.id);
    expect(hasActiveLink(record!)).toBe(false);
  });

  it('offline before the upload: the sentence, nothing in OneDrive, nothing recorded', async () => {
    await salt();
    const o = onedrive();
    o.graph.failNetwork(1);
    const { user, dialog } = await openWithOneDrive(o);
    await share(user, dialog);
    expect((await within(dialog).findByRole('alert')).textContent).toBe('You seem to be offline. Try again when you are back online.');
    expect(o.graph.items.size).toBe(0);
    expect(await shares()).toEqual([]);
  });

  it('the answer about the link is lost for good: the screen says the link may work; with no link to show, the copy is listed as shared', async () => {
    await salt();
    let dead = false;
    const o = onedrive({
      mayLink: true,
      answer: (url, _method, real) => {
        if (dead) return Promise.reject(new TypeError('Failed to fetch'));
        if (!url.includes('/createLink')) return null;
        dead = true;
        return real().then(() => Promise.reject(new TypeError('Failed to fetch')));
      },
    });
    const { user, dialog } = await openWithOneDrive(o);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'The link may have been made' });
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'The copy is in your OneDrive, but the connection was lost before Microsoft said whether the link was made. Treat the link as working: anyone who has it may be able to open this copy.',
    );
    expect(within(dialog).queryByRole('textbox', { name: 'Link' })).toBeNull();
    expect(dialog).not.toHaveTextContent('Anyone who has this link can view this copy.');
    const [record] = await shares();
    expect(record).toMatchObject({ where: 'onedrive', link: null, permissionId: null, stoppedAt: null });
    expect(hasActiveLink(record!)).toBe(true);
  });

  it('a link Microsoft returns that is not a OneDrive link is never shown or stored: the screen says a link exists and where to find it', async () => {
    await salt();
    const o = onedrive({
      mayLink: true,
      answer: (url, _method, real) =>
        url.includes('/createLink')
          ? real().then(async (r) => Response.json({ ...((await r.json()) as object), link: { type: 'view', scope: 'anonymous', webUrl: 'https://evil.example.com/s/1' } }, { status: 201 }))
          : null,
    });
    const { user, dialog } = await openWithOneDrive(o);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'The link may have been made' });
    expect(within(dialog).getByRole('alert').textContent).toBe('OneDrive made a link to this copy, but Inkcomplete could not read it. Open the copy in OneDrive to see the link or to remove it.');
    expect(dialog.innerHTML).not.toContain('evil.example.com');
    // No link but the app's own Sharing page (T7).
    expect(within(dialog).queryAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([`#/p/${pid}/sharing`]);
    const [record] = await shares();
    expect(record!.link).toBeNull();
    expect(hasActiveLink(record!)).toBe(true);
  });

  it('a target that hands over without having told of the upload is recorded all the same, and an address that is not OneDrive’s is not used', async () => {
    await salt();
    const o = onedrive();
    vi.spyOn(o.target, 'create').mockResolvedValue({ remoteId: 'ITEM000009', permissionId: null, link: null, openUrl: 'javascript:alert(1)' });
    const { user, dialog } = await openWithOneDrive(o);
    await share(user, dialog);
    await within(dialog).findByRole('heading', { name: 'The copy is in your OneDrive' });
    expect(dialog.innerHTML).not.toContain('javascript:');
    expect(within(dialog).getByRole('link', { name: /^Open in OneDrive/ })).toHaveAttribute('href', 'https://onedrive.live.com/');
    const [record] = await shares();
    expect(record).toMatchObject({ remoteId: 'ITEM000009', link: null, access: null });
    expect(isHandedOver(record!)).toBe(true);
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

describe('See everything you have shared (T7; plan Task 12)', () => {
  it('each screen after a share links to the Sharing page; following it closes the dialog and the page takes the focus', async () => {
    await salt();
    const { user, dialog, onClose } = await openAlone();
    await user.click(within(dialog).getByRole('button', { name: 'Share' }));
    await within(dialog).findByRole('heading', { name: 'Send it by email' });
    const link = within(dialog).getByRole('link', { name: 'See everything you have shared' });
    expect(link).toHaveAttribute('href', `#/p/${pid}/sharing`);
    expect(link).not.toHaveAttribute('target');
    await user.click(link);
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/sharing`));
  });

  it('is not offered before anything is shared', async () => {
    const { dialog } = await openAlone();
    expect(within(dialog).queryByRole('link', { name: 'See everything you have shared' })).toBeNull();
  });
});
