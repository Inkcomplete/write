import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref } from './router';
import { COFFEE_URL } from './ProjectList';
import { ZIP_WITHOUT_PICTURES } from './ImportExport';
import { exportZip } from '../io/zip';
import { SAVE_DELAY_MS } from './autosave';
import type { ProjectStore } from '../store/projectStore';
import { setProviders } from '../storage/providers';
import { MemoryProvider } from '../storage/memoryProvider';
import { linkProject } from '../sync/syncEngine';
import { startSync, whenSyncIdle } from '../sync/syncScheduler';
import { loadSettings, normaliseSettings, resetSettingsForTests, saveSettings, settingsFile, type Settings } from '../settings/settings';
import { resetVaultForTests, setApiKey } from '../vault/vault';
import { TEST_API_KEY, TEST_PASSPHRASE } from '../vault/testing';

vi.mock('../vault/params', () => ({ PBKDF2_ITERATIONS: 1000 }));

let store: ProjectStore;
let pid: string;
let downloads: { name: string; blob: Blob }[];
let revoked: string[];
let blobs: Map<string, Blob>;

beforeEach(async () => {
  await resetSettingsForTests();
  await resetVaultForTests();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  downloads = [];
  revoked = [];
  blobs = new Map();
  let n = 0;
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
    const url = `blob:test/${n++}`;
    blobs.set(url, b as Blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn((u: string) => void revoked.push(u));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: blobs.get(this.href)! });
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const file = (content: BlobPart, name: string) => new File([content], name);
async function zipOf(title: string, version = 1): Promise<File> {
  const other = await store.createProject(title, 'novel');
  let bytes = await exportZip(store, other.id);
  await store.deleteProject(other.id);
  if (version !== 1) {
    const files = unzipSync(bytes);
    const m = JSON.parse(strFromU8(files['project.json']));
    files['project.json'] = strToU8(JSON.stringify({ ...m, formatVersion: version }));
    bytes = zipSync(files);
  }
  return file(bytes as BlobPart, 'book.zip');
}
const upload = (label: string, f: File) => fireEvent.change(screen.getByLabelText(label), { target: { files: [f] } });

describe('home screen', () => {
  it('shows the footer', async () => {
    openApp('#/');
    const footer = await screen.findByRole('contentinfo');
    expect(footer).toHaveTextContent(
      "Claude built most of this... Claude built himself in too. If you don't write, Claude might.",
    );
    expect(footer).toHaveTextContent(/^By QAnders ?\(opens in a new tab\) · Buy me a coffee/);
    const qanders = within(footer).getByRole('link', { name: /^QAnders/ });
    expect(qanders).toHaveAttribute('href', 'https://github.com/QAnders');
    expect(qanders).toHaveAttribute('target', '_blank');
    const privacy = within(footer).getByRole('link', { name: /^Privacy ?\(opens in a new tab\)$/ });
    expect(privacy).toHaveAttribute('href', '/privacy.html');
    expect(privacy).toHaveAttribute('target', '_blank');
    const about = within(footer).getByRole('link', { name: /^About ?\(opens in a new tab\)$/ });
    expect(about).toHaveAttribute('href', '/about/');
    expect(about).toHaveAttribute('target', '_blank');
    // The Manual moved to the top right corner (step 6b).
    expect(within(footer).queryByRole('link', { name: /^Manual/ })).toBeNull();
  });

  it('has the Manual in the top right corner: a drawn help icon and the word, opening in a new tab', async () => {
    openApp('#/');
    const manual = await screen.findByRole('link', { name: /^Manual ?\(opens in a new tab\)$/ });
    expect(manual).toHaveAttribute('href', '/manual/');
    expect(manual).toHaveAttribute('target', '_blank');
    expect(manual).toHaveAttribute('rel', 'noopener noreferrer');
    expect(manual).toHaveClass('home-manual');
    const icon = manual.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon!.querySelector('circle')).not.toBeNull();
    // Before the books, the form and the footer: the first thing in the page.
    const head = document.querySelector('.home-head')!;
    expect(head.compareDocumentPosition(manual) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(manual.compareDocumentPosition(screen.getByLabelText('Book title')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists the books first and the new-book form after them; with no books the form shows', async () => {
    await store.createProject('Harbour Lights', 'screenplay');
    openApp('#/');
    const list = await screen.findByRole('list');
    await within(list).findByRole('link', { name: /Harbour Lights/ });
    const form = screen.getByLabelText('Book title');
    expect(list.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    cleanup();
    for (const p of await store.listProjects()) await store.deleteProject(p.id);
    openApp('#/');
    expect(await screen.findByText('No books on this device yet.')).toBeVisible();
    expect(screen.getByLabelText('Book title')).toBeVisible();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('has a quiet coffee link after the author, opening in a new tab', async () => {
    openApp('#/');
    const footer = await screen.findByRole('contentinfo');
    const coffee = within(footer).getByRole('link', { name: /^Buy me a coffee ?\(opens in a new tab\)$/ });
    expect(coffee).toHaveAttribute('href', COFFEE_URL);
    expect(COFFEE_URL).toBe('https://paypal.me/awasen');
    expect(coffee).toHaveAttribute('target', '_blank');
    expect(coffee).toHaveAttribute('rel', 'noopener noreferrer');
    // A plain link like the author's: no button, no icon, no class of its own.
    expect(coffee).not.toHaveAttribute('class');
    expect(coffee.querySelector('svg, img')).toBeNull();
  });

  it('opening a zip, or importing a manuscript, asks the browser to keep this device\'s storage', async () => {
    const persist = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
    try {
      const f = await zipOf('Tidewrack');
      openApp('#/');
      await screen.findByText('The Salt Road');
      upload('Open a book from a zip file', f);
      await screen.findByText('Added “Tidewrack”.');
      expect(persist).toHaveBeenCalledTimes(1);
      cleanup();
      openApp(bookHref(pid));
      await screen.findByRole('navigation', { name: 'Binder' });
      upload('Import a manuscript', file('# One\n\nText.', 'm.md'));
      await screen.findByText(/^Imported 1 chapter/);
      expect(persist).toHaveBeenCalledTimes(2);
    } finally {
      delete (navigator as { storage?: unknown }).storage;
    }
  });

  it('opening a zip adds the book to the list and says so', async () => {
    const f = await zipOf('Tidewrack');
    openApp('#/');
    await screen.findByText('The Salt Road');
    upload('Open a book from a zip file', f);
    expect(await screen.findByText('Added “Tidewrack”.')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Added “Tidewrack”.');
    expect(screen.getByRole('link', { name: /Tidewrack/ })).toBeVisible();
    expect(location.hash).toBe('#/');
  });

  it('a bad zip shows an error and adds nothing', async () => {
    openApp('#/');
    await screen.findByText('The Salt Road');
    upload('Open a book from a zip file', file('not a zip', 'x.zip'));
    expect(await screen.findByRole('alert')).toHaveTextContent('That file is not an Inkcomplete book.');
    expect(await store.listProjects()).toHaveLength(1);
  });

  it('a newer-format zip is refused with an update message', async () => {
    const f = await zipOf('Future', 2);
    openApp('#/');
    await screen.findByText('The Salt Road');
    upload('Open a book from a zip file', f);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This book was saved by a newer version of Inkcomplete. Update the app to open it.',
    );
    expect(await store.listProjects()).toHaveLength(1);
  });

  it('choosing the same file again fires change again', async () => {
    const f = await zipOf('Again');
    openApp('#/');
    await screen.findByText('The Salt Road');
    const input = screen.getByLabelText('Open a book from a zip file') as HTMLInputElement;
    upload('Open a book from a zip file', f);
    await screen.findByText('Added “Again”.');
    expect(input.value).toBe('');
  });
});

describe('plain text import', () => {
  it('a .txt file without blank lines becomes one paragraph per line', async () => {
    openApp(bookHref(pid));
    await screen.findByRole('navigation', { name: 'Binder' });
    upload('Import a manuscript', file('One line.\nAnother line.\nA third.', 'notes.txt'));
    await screen.findByText(/^Imported 1 chapter, 1 scene, 6 words\./);
    const scene = (await store.sceneIndex(pid))[0]!;
    expect((await store.readScene(pid, scene.id)).body).toBe('One line.\n\nAnother line.\n\nA third.');
  });
});

/** Export → Book as a zip file (the novel's Export book button became this menu item, G6). */
async function exportZipFromMenu() {
  fireEvent.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Book as a zip file' }));
}

describe('book view export', () => {
  it('Export → Book as a zip file downloads <title>.zip and revokes the URL 10 seconds later', async () => {
    await addScene(store, pid, null, 'One', 'Hello there.');
    const timeouts = vi.spyOn(window, 'setTimeout');
    openApp(bookHref(pid));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].name).toBe('The Salt Road.zip');
    expect(downloads[0].blob.type).toBe('application/zip');
    expect(Object.keys(unzipSync(new Uint8Array(await downloads[0].blob.arrayBuffer())))).toContain('project.json');
    // Revoking right after click() can cancel the download in some browsers.
    expect(revoked).toEqual([]);
    const revoke = timeouts.mock.calls.find(([, ms]) => ms === 10_000);
    expect(revoke).toBeDefined();
    (revoke![0] as () => void)();
    expect(revoked).toEqual(['blob:test/0']);
  });

  it('a book that has shared something: the zip holds the list with the links, and the screen says so (preflight F13)', async () => {
    await addScene(store, pid, null, 'One', 'Hello there.');
    const at = '2026-12-01T10:00:00.000Z';
    await store.saveShare(pid, {
      id: 'share0000001',
      what: { kind: 'book' },
      title: 'The Salt Road',
      where: 'gdocs',
      access: 'view',
      link: 'https://docs.google.com/document/d/doc1/edit',
      remoteId: 'doc1',
      permissionId: 'anyoneWithLink',
      fileName: 'The Salt Road.docx',
      options: { sceneTitles: false, notes: false, paper: 'a4', cover: false },
      sharedAt: at,
      updatedAt: at,
      linkCreatedAt: at,
      accessChangedAt: at,
      stoppedAt: null,
      copyDeletedAt: null,
      removedAt: null,
    });
    openApp(bookHref(pid));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(Object.keys(unzipSync(new Uint8Array(await downloads[0].blob.arrayBuffer())))).toContain('shares/share0000001.md');
    const said = await screen.findByText('The backup also holds the list of what you have shared from this book, with the links.');
    expect(said).toHaveAttribute('role', 'status');
  });

  it('a book that has shared nothing: no word about shared copies', async () => {
    await addScene(store, pid, null, 'One', 'Hello there.');
    openApp(bookHref(pid));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(screen.queryByText(/what you have shared/)).toBeNull();
  });

  it('with the picture database out of reach, the zip carries the text and says the pictures are not in it (final review I5)', async () => {
    const id = await addScene(store, pid, null, 'One', 'Hello there.');
    await store.addPicture(pid, { bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 1]), ext: 'jpg', width: 4, height: 4 }, 'A heron');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = new Proxy({}, { get: () => { throw new Error('The picture database cannot be opened'); } });
    Object.defineProperty(store, 'pictureDb', { value: broken });
    openApp(bookHref(pid));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    const files = unzipSync(new Uint8Array(await downloads[0].blob.arrayBuffer()));
    expect(strFromU8(files[`manuscript/${id}.md`]!)).toContain('Hello there.');
    expect(await screen.findByRole('alert')).toHaveTextContent(ZIP_WITHOUT_PICTURES);
    expect(ZIP_WITHOUT_PICTURES).toBe('The zip holds the book’s text but not its pictures: they could not be read on this device.');
  });

  it('replaces unsafe characters in the file name', async () => {
    const p = await store.createProject('A/B: "C"?', 'novel');
    openApp(bookHref(p.id));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].name).toBe('A-B- -C--.zip');
  });

  it('falls back to "book" for an empty name', async () => {
    const p = await store.createProject('  ', 'novel');
    openApp(bookHref(p.id));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].name).toBe('book.zip');
  });

  it('includes text typed less than 500 ms before clicking Export', async () => {
    const id = await addScene(store, pid, null, 'One', 'Start.');
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    const item = screen.getByRole('menuitem', { name: 'Book as a zip file' });
    typeAtEnd(editor, ' Fresh words.');
    expect(SAVE_DELAY_MS).toBe(500);
    await act(async () => {
      fireEvent.click(item);
    });
    await waitFor(() => expect(downloads).toHaveLength(1));
    const files = unzipSync(new Uint8Array(await downloads[0].blob.arrayBuffer()));
    expect(strFromU8(files[`manuscript/${id}.md`])).toContain('Fresh words.');
  });
});

describe('manuscript import', () => {
  const open = async () => {
    openApp(bookHref(pid));
    await screen.findByRole('button', { name: 'Export (save a copy)' });
  };

  it('importing a .md file adds chapters and reports the result', async () => {
    await open();
    upload('Import a manuscript', file('# One\n\nA b c.', 'draft.md'));
    expect(await screen.findByText('Imported 1 chapter, 1 scene, 3 words.')).toBeVisible();
    expect(screen.getByText('Imported 1 chapter, 1 scene, 3 words.')).toHaveAttribute('role', 'status');
    expect(await screen.findByText('One')).toBeVisible(); // the binder refreshed
    expect((await store.loadManifest(pid)).binder).toHaveLength(1);
  });

  it('importing into a linked book asks for a push', async () => {
    const provider = new MemoryProvider(new Map(), 'gdrive');
    setProviders({ gdrive: provider });
    await linkProject(store, provider, pid);
    await open();
    const stop = startSync(pid, provider);
    try {
      await act(() => whenSyncIdle());
      expect(await screen.findByText('Saved to Google Drive')).toBeVisible();
      upload('Import a manuscript', file('# One\n\nA b c.', 'draft.md'));
      expect(await screen.findByText('Imported 1 chapter, 1 scene, 3 words.')).toBeVisible();
      expect(await screen.findByText('Saving…')).toBeVisible();
    } finally {
      stop();
      await whenSyncIdle();
    }
  });

  it('uses plurals and thousands separators', async () => {
    const words = Array(1200).fill('w').join(' ');
    await open();
    upload('Import a manuscript', file(`# A\n\n${words}\n\n# B\n\nx y.\n\n***\n\nz`, 'big.TXT'));
    expect(await screen.findByText('Imported 2 chapters, 3 scenes, 1,203 words.')).toBeVisible();
  });

  it('importing a .docx reports what was left out', async () => {
    await open();
    const data = readFileSync('src/io/fixtures/sample.docx');
    upload('Import a manuscript', new File([data], 'sample.docx'));
    const status = await screen.findByText(/^Imported /);
    expect(status).toHaveTextContent('Left out: 1 comment, 1 tracked change, 1 footnote, 1 image.');
  });

  it('an unreadable .docx is reported', async () => {
    await open();
    upload('Import a manuscript', file('nope', 'bad.docx'));
    expect(await screen.findByRole('alert')).toHaveTextContent('That Word file could not be read.');
  });

  it('an unsupported file type is refused with the accepted types named', async () => {
    await open();
    upload('Import a manuscript', file('x', 'pic.png'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That file type is not supported. Use .md, .markdown, .txt or .docx.',
    );
  });

  it('a file with nothing to import adds nothing', async () => {
    await open();
    upload('Import a manuscript', file('\n\n', 'empty.md'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing to import was found in that file.');
    expect((await store.loadManifest(pid)).binder).toHaveLength(0);
  });

  it('shows Importing… and disables the input while it runs', async () => {
    await open();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const f = file('# One\n\nA.', 'a.md');
    f.text = async () => {
      await gate;
      return '# One\n\nA.';
    };
    upload('Import a manuscript', f);
    expect(await screen.findByText('Importing…')).toBeVisible();
    expect(screen.getByLabelText('Import a manuscript')).toBeDisabled();
    release();
    expect(await screen.findByText('Imported 1 chapter, 1 scene, 1 word.')).toBeVisible();
    expect(screen.getByLabelText('Import a manuscript')).toBeEnabled();
  });

  it('reports an unexpected failure', async () => {
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = file('# One\n\nA.', 'a.md');
    f.text = () => Promise.reject(new Error('boom'));
    upload('Import a manuscript', f);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Nothing was imported.');
  });
});

describe('settings travel with the zip', () => {
  const fromZip: Settings = normaliseSettings({
    version: 1,
    assistant: { fix: 'ask', continue: 'off', notes: 'on' },
    models: { fast: 'fast-model', deep: 'deep-model' },
    perBook: { elsewhere: { assistantOff: false } },
    updated: '2026-11-01T10:00:00.000Z',
  });
  async function zipWithSettings(settings: unknown): Promise<File> {
    const other = await store.createProject('From Elsewhere', 'novel');
    const bytes = await exportZip(store, other.id, JSON.stringify(settings));
    await store.deleteProject(other.id);
    return file(bytes as BlobPart, 'book.zip');
  }

  it('zip export contains settings.json and never vault.json or any key material', async () => {
    await setApiKey(TEST_API_KEY, TEST_PASSPHRASE);
    const settings = await saveSettings({ models: { deep: 'my-deep-model' } });
    openApp(bookHref(pid));
    await exportZipFromMenu();
    await waitFor(() => expect(downloads).toHaveLength(1));
    const files = unzipSync(new Uint8Array(await downloads[0].blob.arrayBuffer()));
    expect(JSON.parse(strFromU8(files['settings.json']))).toEqual(settingsFile(settings));
    expect(Object.keys(files).some((k) => k.includes('vault'))).toBe(false);
    const everything = Object.values(files).map((f) => strFromU8(f)).join('\n');
    for (const secret of [TEST_API_KEY, TEST_PASSPHRASE, '"wraps"', '"secret"']) expect(everything).not.toContain(secret);
  });

  it('zip import applies settings.json only when the writer agrees', async () => {
    const mine = await saveSettings({ assistant: { fix: 'on' } });
    openApp('#/');
    upload('Open a book from a zip file', await zipWithSettings(fromZip));
    const dialog = await screen.findByRole('dialog', { name: 'Use the settings in this zip?' });
    expect(await screen.findByText('Added “From Elsewhere”.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await loadSettings()).toEqual(mine);

    upload('Open a book from a zip file', await zipWithSettings(fromZip));
    const again = await screen.findByRole('dialog', { name: 'Use the settings in this zip?' });
    await userEvent.click(within(again).getByRole('button', { name: 'Use these settings' }));
    expect(await screen.findByText('The newer settings from the zip are now in use.')).toBeVisible();
    // Merged field by field, as settings from another device are: the change made here since is kept.
    expect(await loadSettings()).toMatchObject({
      assistant: { fix: 'on', continue: 'off', notes: 'on' },
      models: fromZip.models,
    });
    expect(mine.stamps['assistant.fix']).toBe((await loadSettings()).stamps['assistant.fix']);
  });

  it('zip import never replaces this device’s per-book switches, and brings no other book’s switch', async () => {
    const mine = await saveSettings({ perBook: { [pid]: { assistantOff: true } } });
    openApp('#/');
    upload(
      'Open a book from a zip file',
      await zipWithSettings({ ...fromZip, perBook: { [pid]: { assistantOff: false } }, updated: new Date(Date.now() + 60_000).toISOString() }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Use the settings in this zip?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use these settings' }));
    await screen.findByText('The newer settings from the zip are now in use.');
    const after = await loadSettings();
    expect(after.perBook[pid]).toEqual(mine.perBook[pid]);
    expect(after.perBook.elsewhere).toBeUndefined();
  });

  it('a book exported with the assistant off is off under its new id at once, without asking', async () => {
    const other = await store.createProject('Memoir', 'novel');
    await saveSettings({ perBook: { [other.id]: { assistantOff: true } } });
    const bytes = await exportZip(store, other.id, JSON.stringify(settingsFile(await loadSettings())));
    await store.deleteProject(other.id);
    await resetSettingsForTests();
    openApp('#/');
    await screen.findByLabelText('Open a book from a zip file');
    upload('Open a book from a zip file', file(bytes as BlobPart, 'book.zip'));
    expect(await screen.findByText('Added “Memoir”.')).toBeVisible();
    const imported = (await store.listProjects()).find((p) => p.title === 'Memoir')!;
    expect(imported.id).not.toBe(other.id);
    await waitFor(async () => expect((await loadSettings()).perBook[imported.id]?.assistantOff).toBe(true));
    expect((await loadSettings()).perBook[other.id]).toBeUndefined();
  });

  it('the settings offered apply to the imported book under its new id', async () => {
    const other = await store.createProject('Memoir', 'novel');
    const zipped = { ...fromZip, perBook: { [other.id]: { assistantOff: false, updated: new Date().toISOString() } } };
    const bytes = await exportZip(store, other.id, JSON.stringify(zipped));
    await store.deleteProject(other.id);
    openApp('#/');
    await screen.findByLabelText('Open a book from a zip file');
    upload('Open a book from a zip file', file(bytes as BlobPart, 'book.zip'));
    const dialog = await screen.findByRole('dialog', { name: 'Use the settings in this zip?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use these settings' }));
    await screen.findByText('The newer settings from the zip are now in use.');
    const imported = (await store.listProjects()).find((p) => p.title === 'Memoir')!;
    const after = await loadSettings();
    expect(after.perBook[imported.id]?.assistantOff).toBe(false);
    expect(after.perBook[other.id]).toBeUndefined();
    expect(after.models).toEqual(fromZip.models);
  });

  it('does not ask when nothing in the zip is newer than the settings in use', async () => {
    await saveSettings({ assistant: { fix: 'on', continue: 'on', notes: 'on' }, models: { fast: 'fast-model', deep: 'deep-model' } });
    await saveSettings({ assistant: { notes: 'off' }, perBook: { elsewhere: { assistantOff: true } } });
    openApp('#/');
    upload('Open a book from a zip file', await zipWithSettings(fromZip));
    expect(await screen.findByText('Added “From Elsewhere”.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not ask when the zip holds the settings already in use, or none', async () => {
    await saveSettings({ assistant: { fix: 'on' } });
    openApp('#/');
    upload('Open a book from a zip file', await zipWithSettings(await loadSettings()));
    expect(await screen.findByText('Added “From Elsewhere”.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('settings from a newer version are not used, and the writer is told', async () => {
    const mine = await saveSettings({ assistant: { fix: 'on' } });
    openApp('#/');
    upload('Open a book from a zip file', await zipWithSettings({ ...fromZip, version: 2 }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Use these settings' }));
    expect(
      await screen.findByText('Those settings were saved by a newer version of Inkcomplete, so they were not used.'),
    ).toBeVisible();
    expect(await loadSettings()).toEqual(mine);
  });
});
