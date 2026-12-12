// The novel's Export menu and the Word / Markdown export dialog (step 6, Task 8; G5, G6, F30, F36, F37, F51).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strFromU8, unzipSync } from 'fflate';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref } from './router';
import { SAVE_DELAY_MS } from './autosave';
import type { ProjectStore } from '../store/projectStore';
import { resetSettingsForTests, loadSettings } from '../settings/settings';
import { resetVaultForTests } from '../vault/vault';
import { requestSync } from '../sync/syncScheduler';
import { EXPORT_CHOICES_KEY_PREFIX, leftOutText } from './ExportDialog';

/** While set, reading the book for an export waits for it (a long book being read). */
let holdReading: Promise<void> | null = null;
vi.mock('./bookScenes', async (original) => {
  const real = await original<typeof import('./bookScenes')>();
  return {
    ...real,
    loadBookScenes: async (...args: Parameters<typeof real.loadBookScenes>) => {
      if (holdReading) await holdReading;
      return real.loadBookScenes(...args);
    },
  };
});
vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let downloads: { name: string; blob: Blob }[];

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
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const text = async (blob: Blob) => new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
const documentXml = async (blob: Blob) => strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['word/document.xml']!);

/** A chapter with two scenes, a note page, an untitled chapter, a trashed scene and a post-it note. */
async function salt() {
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  const a = await addScene(store, pid, ch, 'Dawn', 'The river *dropped* overnight.');
  await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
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
  return { ch, ch2, a };
}

async function openMenu() {
  const user = userEvent.setup();
  openApp(bookHref(pid));
  const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
  await user.click(button);
  return { user, button };
}

async function openDialog(item: 'Word document (.docx)' | 'Markdown (.md)') {
  const { user, button } = await openMenu();
  await user.click(screen.getByRole('menuitem', { name: item }));
  const dialog = await screen.findByRole('dialog', { name: item === 'Markdown (.md)' ? 'Export as Markdown' : 'Export as a Word document' });
  return { user, button, dialog };
}

describe('the novel’s Export menu (G6)', () => {
  it('is a menu button with exactly Word document, Markdown, E-book, Printed book and Book as a zip file; there is no Export book', async () => {
    const { button } = await openMenu();
    expect(screen.queryByRole('button', { name: 'Export book' })).toBeNull();
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu', { name: 'Export' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Word document (.docx)',
      'Markdown (.md)',
      'E-book (.epub)',
      'Printed book (PDF)',
      'Book as a zip file',
    ]);
  });

  it('works from the keyboard: Enter opens on the first item, arrows move, Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    openApp(bookHref(pid));
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menuitem', { name: 'Word document (.docx)' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Markdown (.md)' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'Book as a zip file' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Word document (.docx)' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('Book as a zip file downloads the zip at once, as Export book did', async () => {
    await addScene(store, pid, null, 'One', 'Hello there.');
    const { user } = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: 'Book as a zip file' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road.zip');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the export dialog', () => {
  it('Word: every string, in order; the whole book and each top-level folder; A4 and scene titles off by default', async () => {
    await salt();
    const { dialog } = await openDialog('Word document (.docx)');
    const what = within(dialog).getByRole('combobox', { name: 'What to export' });
    expect(within(what).getAllByRole('option').map((o) => o.textContent)).toEqual(['The whole book', 'The Crossing', 'Chapter 2']);
    expect(what).toHaveValue('book');
    expect(within(dialog).getByRole('checkbox', { name: 'Include scene titles' })).not.toBeChecked();
    const paper = within(dialog).getByRole('group', { name: 'Paper size' });
    expect(within(paper).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['A4', 'US Letter']);
    expect(within(paper).getByRole('radio', { name: 'A4' })).toBeChecked();
    expect(within(dialog).getByRole('textbox', { name: 'Author' })).toHaveValue('');
    expect(dialog).toHaveTextContent('For sending to someone to read. Sketchpads, notes, the story bible and the trash are left out.');
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Export', 'Cancel']);
    expect(what).toHaveFocus();
  });

  it('Markdown: no paper size and no author', async () => {
    await salt();
    const { dialog } = await openDialog('Markdown (.md)');
    expect(within(dialog).getByRole('combobox', { name: 'What to export' })).toBeInTheDocument();
    expect(within(dialog).getByRole('checkbox', { name: 'Include scene titles' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('group', { name: 'Paper size' })).toBeNull();
    expect(within(dialog).queryByRole('textbox', { name: 'Author' })).toBeNull();
  });

  it('Cancel while the book is being read: nothing is downloaded when it is done (review m4)', async () => {
    await salt();
    let release!: () => void;
    holdReading = new Promise<void>((r) => (release = r));
    try {
      const { user, dialog } = await openDialog('Markdown (.md)');
      await user.click(within(dialog).getByRole('button', { name: 'Export' }));
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      release();
      await new Promise((r) => setTimeout(r, 50));
      expect(downloads).toHaveLength(0);
      expect(screen.queryByText(/^Exported /)).toBeNull();
    } finally {
      holdReading = null;
    }
  });

  it('leaving the screen while the book is being read is a cancel: nothing is downloaded (review M4)', async () => {
    await salt();
    let release!: () => void;
    holdReading = new Promise<void>((r) => (release = r));
    try {
      const { user, dialog } = await openDialog('Word document (.docx)');
      await user.click(within(dialog).getByRole('button', { name: 'Export' }));
      act(() => {
        location.hash = '#/';
      });
      await screen.findByLabelText('Book title');
      release();
      await new Promise((r) => setTimeout(r, 50));
      expect(downloads).toHaveLength(0);
    } finally {
      holdReading = null;
    }
  });

  it('the "Exported …" line goes when the menu is opened again (review M2)', async () => {
    await salt();
    const { user, button, dialog } = await openDialog('Markdown (.md)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    const line = await screen.findByText(/^Exported \d+ words to The Salt Road\.md\.$/);
    await user.click(button);
    expect(line).toBeEmptyDOMElement();
    await user.keyboard('{Escape}');
  });

  it('keeps focus inside, and Cancel or Escape close it with focus back on Export; nothing is downloaded', async () => {
    await salt();
    const { user, button, dialog } = await openDialog('Markdown (.md)');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    await user.tab();
    expect(within(dialog).getByRole('combobox', { name: 'What to export' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(cancel).toHaveFocus();
    await user.click(cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: 'Word document (.docx)' }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
    expect(downloads).toHaveLength(0);
  });

  it('Word export: <title>.docx with the book’s text in binder order; never the note page, the trash or the post-it note', async () => {
    await salt();
    const { user, button, dialog } = await openDialog('Word document (.docx)');
    await user.type(within(dialog).getByRole('textbox', { name: 'Author' }), 'A. Writer');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road.docx');
    expect(downloads[0]!.blob.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const xml = await documentXml(downloads[0]!.blob);
    const at = ['The Salt Road', 'A. Writer', 'The Crossing', 'The river ', 'dropped', 'Nobody spoke.', 'Chapter 2', 'Mara climbed out.'].map((t) => xml.indexOf(`>${t}<`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    for (const absent of ['A sketchpad.', 'In the trash.', 'A post-it note.', 'Research']) expect(xml).not.toContain(absent);
    expect(screen.getByText('Exported 9 words to The Salt Road.docx.')).toHaveAttribute('role', 'status');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });

  it('Markdown export: <title>.md, exactly the stored scene text, headings and breaks', async () => {
    await salt();
    const { user, dialog } = await openDialog('Markdown (.md)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road.md');
    expect(downloads[0]!.blob.type).toBe('text/markdown;charset=utf-8');
    expect(await text(downloads[0]!.blob)).toBe('# The Crossing\n\nThe river *dropped* overnight.\n\n***\n\nNobody spoke.\n\n# Chapter 2\n\nMara climbed out.\n');
    expect(await screen.findByText('Exported 9 words to The Salt Road.md.')).toBeVisible();
  });

  it('one chapter, with scene titles: "<title> - <chapter>" and only that chapter', async () => {
    const { ch } = await salt();
    const { user, dialog } = await openDialog('Markdown (.md)');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to export' }), ch);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include scene titles' }));
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road - The Crossing.md');
    expect(await text(downloads[0]!.blob)).toBe('# The Crossing\n\n## Dawn\n\nThe river *dropped* overnight.\n\n## Ford\n\nNobody spoke.\n');
    expect(await screen.findByText('Exported 6 words to The Salt Road - The Crossing.md.')).toBeVisible();
  });

  it('1 word is singular', async () => {
    await addScene(store, pid, null, 'One', 'Hello.');
    const { user, dialog } = await openDialog('Markdown (.md)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await screen.findByText('Exported 1 word to The Salt Road.md.')).toBeVisible();
  });

  it('remembers the choices per book on this device only: not in settings, not in the book', async () => {
    const { ch } = await salt();
    const settingsBefore = JSON.stringify(await loadSettings());
    const manifestBefore = JSON.stringify(await store.loadManifest(pid));
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to export' }), ch);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include scene titles' }));
    await user.click(within(dialog).getByRole('radio', { name: 'US Letter' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Author' }), 'A. Writer');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(JSON.parse(localStorage.getItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`)!)).toEqual({ what: ch, sceneTitles: true, paper: 'letter', author: 'A. Writer', cover: true });
    expect(JSON.stringify(await loadSettings())).toBe(settingsBefore);
    expect(JSON.stringify(await store.loadManifest(pid))).toBe(manifestBefore);

    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Word document (.docx)' }));
    const again = await screen.findByRole('dialog');
    expect(within(again).getByRole('combobox', { name: 'What to export' })).toHaveValue(ch);
    expect(within(again).getByRole('checkbox', { name: 'Include scene titles' })).toBeChecked();
    expect(within(again).getByRole('radio', { name: 'US Letter' })).toBeChecked();
    expect(within(again).getByRole('textbox', { name: 'Author' })).toHaveValue('A. Writer');
    cleanup();

    pid = (await store.createProject('Another Book', 'novel')).id;
    const other = await openDialog('Word document (.docx)');
    expect(within(other.dialog).getByRole('checkbox', { name: 'Include scene titles' })).not.toBeChecked();
    expect(within(other.dialog).getByRole('textbox', { name: 'Author' })).toHaveValue('');
  });

  it('a remembered chapter that is gone falls back to the whole book', async () => {
    await salt();
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`, JSON.stringify({ what: 'gone', sceneTitles: false, paper: 'a4', author: '' }));
    const { dialog } = await openDialog('Markdown (.md)');
    expect(within(dialog).getByRole('combobox', { name: 'What to export' })).toHaveValue('book');
  });

  it('text typed less than 500 ms before exporting is in the file', async () => {
    const id = await addScene(store, pid, null, 'One', 'Start.');
    const user = userEvent.setup();
    openApp(bookHref(pid, id));
    const { editor } = await findEditor();
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    const dialog = await screen.findByRole('dialog');
    typeAtEnd(editor, ' Fresh words.');
    expect(SAVE_DELAY_MS).toBe(500);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    });
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(await text(downloads[0]!.blob)).toBe('Start. Fresh words.\n');
  });

  it('exporting changes nothing in the book: every stored row is identical afterwards, and no sync is asked for', async () => {
    await salt();
    const { user, dialog } = await openDialog('Word document (.docx)');
    const dump = async () => {
      const out: Record<string, unknown> = {};
      for (const table of store.db.tables) out[table.name] = await table.toArray();
      return JSON.stringify(out, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v));
    };
    const before = await dump();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(2));
    expect(await dump()).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });

  it('an empty book, or one with only empty scenes: "There is nothing to export yet." and no file', async () => {
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('There is nothing to export yet.');
    expect(downloads).toHaveLength(0);
    cleanup();
    await store.createFolder(pid, null, 'Empty chapter', 'chapter');
    await addScene(store, pid, null, 'Blank', '  \n\n');
    openApp(bookHref(pid));
    await screen.findByRole('link', { name: 'Blank' }); // the book has loaded
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    const second = await screen.findByRole('dialog', { name: 'Export as Markdown' });
    await user.click(within(second).getByRole('button', { name: 'Export' }));
    expect(await within(second).findByRole('alert')).toHaveTextContent('There is nothing to export yet.');
    expect(downloads).toHaveLength(0);
  });

  it('a failure says so plainly and keeps the dialog open; nothing is downloaded', async () => {
    const { a } = await salt();
    const read = store.readScene.bind(store);
    vi.spyOn(store, 'readScene').mockImplementation((p, id) => (id === a ? Promise.reject(new Error('IndexedDB broke')) : read(p, id)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not export the Word document.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    const md = await screen.findByRole('dialog');
    await user.click(within(md).getByRole('button', { name: 'Export' }));
    expect(await within(md).findByRole('alert')).toHaveTextContent('Could not export the Markdown file.');
    expect(downloads).toHaveLength(0);
  });
});

describe('pictures in the Word and Markdown exports (step 7, F8, F27, G8)', () => {
  const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  const files = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const lineFor = (id: string, ext: string, description: string, caption?: string) => `![${description}](images/${id}.${ext}${caption ? ` "${caption}"` : ''})`;

  /** A chapter: a scene with words and a picture, and a scene that holds only a picture; a cover. */
  async function pictured() {
    const heron = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 1200, height: 800 }, 'The list’s heron');
    const map = await store.addPicture(pid, { bytes: PNG, ext: 'png', width: 1, height: 1 }, 'A map');
    const cover = await store.addPicture(pid, { bytes: JPG.map((b, i) => (i < 4 ? b : b ^ 1)), ext: 'jpg', width: 1600, height: 2400 }, 'A ship in fog');
    await store.setCover(pid, cover.id);
    const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
    await addScene(store, pid, ch, 'Dawn', `The river rose.\n\n${lineFor(heron.id, 'jpg', 'A heron', 'At dawn')}`);
    await addScene(store, pid, ch, 'Map', lineFor(map.id, 'png', 'The ford'));
    return { heron, map, cover, ch };
  }

  it('Word: the pictures in word/media with the line’s alt text and caption, the cover first; "Include the cover" on by default', async () => {
    const { heron, map, cover } = await pictured();
    const { user, dialog } = await openDialog('Word document (.docx)');
    const include = within(dialog).getByRole('checkbox', { name: 'Include the cover' });
    expect(include).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road.docx');
    const zip = await files(downloads[0]!.blob);
    // In document order: the cover, the heron, the map; no picture id in a part name.
    expect(Object.keys(zip).filter((n) => n.startsWith('word/media/'))).toEqual(['word/media/image1.jpg', 'word/media/image2.jpg', 'word/media/image3.png']);
    expect([...zip['word/media/image3.png']!]).toEqual([...PNG]);
    for (const id of [cover.id, heron.id, map.id]) expect(Object.keys(zip).join(' ')).not.toContain(id);
    const xml = strFromU8(zip['word/document.xml']!);
    expect([...xml.matchAll(/descr="([^"]*)"/g)].map((m) => m[1])).toEqual(['A ship in fog', 'A ship in fog', 'A heron', 'A heron', 'The ford', 'The ford']);
    expect(xml).not.toContain('The list’s heron');
    expect(xml).toContain('>At dawn<');
    expect(xml.indexOf('A ship in fog')).toBeLessThan(xml.indexOf('>The Salt Road<'));
    expect(screen.getByText('Exported 3 words to The Salt Road.docx.')).toHaveAttribute('role', 'status');
  });

  it('"Include the cover" unticked: no cover; the choice is remembered on this device; it is not offered for one chapter or Markdown', async () => {
    const { ch } = await pictured();
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Include the cover' }));
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(Object.keys(await files(downloads[0]!.blob)).filter((n) => n.startsWith('word/media/'))).toEqual(['word/media/image1.jpg', 'word/media/image2.png']);
    expect(strFromU8((await files(downloads[0]!.blob))['word/document.xml']!)).not.toContain('A ship in fog');
    expect(JSON.parse(localStorage.getItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`)!)).toMatchObject({ cover: false });
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Word document (.docx)' }));
    const again = await screen.findByRole('dialog');
    expect(within(again).getByRole('checkbox', { name: 'Include the cover' })).not.toBeChecked();
    await user.selectOptions(within(again).getByRole('combobox', { name: 'What to export' }), ch);
    expect(within(again).queryByRole('checkbox', { name: 'Include the cover' })).toBeNull();
    await user.click(within(again).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    expect(within(await screen.findByRole('dialog')).queryByRole('checkbox', { name: 'Include the cover' })).toBeNull();
  });

  it('a book without a cover is not offered the choice', async () => {
    await salt();
    const { dialog } = await openDialog('Word document (.docx)');
    expect(within(dialog).queryByRole('checkbox', { name: 'Include the cover' })).toBeNull();
  });

  it('Markdown with pictures: <title>.zip of book.md and images/ (only the pictures printed, never the cover)', async () => {
    const { heron, map } = await pictured();
    const { user, dialog } = await openDialog('Markdown (.md)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road.zip');
    expect(downloads[0]!.blob.type).toBe('application/zip');
    const zip = await files(downloads[0]!.blob);
    expect(Object.keys(zip)).toEqual(['book.md', `images/${heron.id}.jpg`, `images/${map.id}.png`].sort((a, b) => (a === 'book.md' ? -1 : b === 'book.md' ? 1 : a < b ? -1 : 1)));
    expect(strFromU8(zip['book.md']!)).toBe(`# The Crossing\n\nThe river rose.\n\n${lineFor(heron.id, 'jpg', 'A heron', 'At dawn')}\n\n***\n\n${lineFor(map.id, 'png', 'The ford')}\n`);
    expect([...zip[`images/${heron.id}.jpg`]!]).toEqual([...JPG]);
    expect(await screen.findByText('Exported 3 words to The Salt Road.zip.')).toBeVisible();
  });

  it('a scene that holds only a picture is something to export', async () => {
    const map = await store.addPicture(pid, { bytes: PNG, ext: 'png', width: 1, height: 1 }, 'A map');
    await addScene(store, pid, null, 'Map', lineFor(map.id, 'png', 'The ford'));
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(await screen.findByText('Exported 0 words to The Salt Road.docx.')).toBeVisible();
  });

  it('pictures not on this device yet, or not in the book, are left out and the result line says how many and why', async () => {
    const here = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 10, height: 10 }, 'Here');
    await store.mendPictureList(pid, [{ id: 'notyethere01', ext: 'jpg', description: 'Away', width: 10, height: 10, bytes: 64 }, { id: 'notyethere02', ext: 'png', description: 'Away', width: 10, height: 10, bytes: 64 }], []);
    await store.setCover(pid, 'notyethere02');
    await addScene(store, pid, null, 'One', [lineFor(here.id, 'jpg', 'Here'), lineFor('notyethere01', 'jpg', 'Away'), 'Words here.', lineFor('notinbook001', 'jpg', 'Imported'), lineFor('notyethere01', 'jpg', 'Again')].join('\n\n'));
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(Object.keys(await files(downloads[0]!.blob)).filter((n) => n.startsWith('word/media/'))).toEqual(['word/media/image1.jpg']);
    expect(
      await screen.findByText('Exported 2 words to The Salt Road.docx. 2 pictures not on this device yet were left out. 1 picture not in the book was left out.'),
    ).toHaveAttribute('role', 'status');

    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(2));
    const zip = await files(downloads[1]!.blob);
    expect(Object.keys(zip)).toEqual(['book.md', `images/${here.id}.jpg`]);
    expect(strFromU8(zip['book.md']!)).toContain(lineFor('notinbook001', 'jpg', 'Imported'));
    expect(
      await screen.findByText('Exported 2 words to The Salt Road.zip. 1 picture not on this device yet was left out. 1 picture not in the book was left out.'),
    ).toBeVisible();
  });

  it('exporting a book with pictures changes nothing in the book or its pictures, and asks for no sync', async () => {
    await pictured();
    const pictureDump = async () => JSON.stringify(await store.pictureSyncSnapshot(pid));
    const dump = async () => {
      const out: Record<string, unknown> = {};
      for (const table of store.db.tables) out[table.name] = await table.toArray();
      return JSON.stringify(out, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v)) + (await pictureDump());
    };
    const before = await dump();
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(2));
    expect(await dump()).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });
});

describe('the result line for pictures left out (final fix wave)', () => {
  it('reads "1 picture … was left out" for one, "were" for more, in both sentences', () => {
    expect(leftOutText(1, 1)).toBe('1 picture not on this device yet was left out. 1 picture not in the book was left out.');
    expect(leftOutText(2, 3)).toBe('2 pictures not on this device yet were left out. 3 pictures not in the book were left out.');
    expect(leftOutText(0, 0)).toBe('');
  });
});

describe('Include open notes (step 11, plan Task 8; F24, F25)', () => {
  const NOTES_BOX = 'Include open notes';
  const NOTES_HELP = 'Open notes on the text become Word comments in the margin, with their replies. Resolved notes are left out.';
  const parts = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()));

  it('Word only: the box, off, described by its help; not in the Markdown or e-book dialog', async () => {
    await salt();
    const { user, dialog } = await openDialog('Word document (.docx)');
    const box = within(dialog).getByRole('checkbox', { name: NOTES_BOX });
    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription(NOTES_HELP);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    expect(within(await screen.findByRole('dialog', { name: 'Export as Markdown' })).queryByRole('checkbox', { name: NOTES_BOX })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'E-book (.epub)' }));
    expect(within(await screen.findByRole('dialog', { name: 'Export as an e-book' })).queryByRole('checkbox', { name: NOTES_BOX })).toBeNull();
  });

  it('ticked: the open note is a Word comment; off again each time the dialog opens, and never remembered', async () => {
    await salt();
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('checkbox', { name: NOTES_BOX }));
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const files = await parts(downloads[0]!.blob);
    expect(strFromU8(files['word/comments.xml']!)).toContain('A post-it note.');
    expect(strFromU8(files['word/document.xml']!)).not.toContain('A post-it note.');
    expect(localStorage.getItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`)).not.toContain('notes');

    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Word document (.docx)' }));
    const again = await screen.findByRole('dialog');
    expect(within(again).getByRole('checkbox', { name: NOTES_BOX })).not.toBeChecked();
  });

  it('the general help is true either way: notes left out unticked, included as comments ticked (T3 owed)', async () => {
    await salt();
    const { user, dialog } = await openDialog('Word document (.docx)');
    const exportButton = within(dialog).getByRole('button', { name: 'Export' });
    expect(exportButton).toHaveAccessibleDescription('For sending to someone to read. Sketchpads, notes, the story bible and the trash are left out.');
    await user.click(within(dialog).getByRole('checkbox', { name: NOTES_BOX }));
    expect(exportButton).toHaveAccessibleDescription(
      'For sending to someone to read. Sketchpads, the story bible and the trash are left out. Open notes are included as comments.',
    );
    await user.click(within(dialog).getByRole('checkbox', { name: NOTES_BOX }));
    expect(exportButton).toHaveAccessibleDescription('For sending to someone to read. Sketchpads, notes, the story bible and the trash are left out.');
  });

  it('a stored choice that says notes is ignored: the box starts off', async () => {
    await salt();
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`, JSON.stringify({ what: 'book', sceneTitles: false, paper: 'a4', author: '', cover: true, notes: true }));
    const { dialog } = await openDialog('Word document (.docx)');
    expect(within(dialog).getByRole('checkbox', { name: NOTES_BOX })).not.toBeChecked();
  });

  it('not ticked: no comments part and no note text; the file is the one makeWordFile makes without notes', async () => {
    await salt();
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const files = await parts(downloads[0]!.blob);
    expect(Object.keys(files)).not.toContain('word/comments.xml');
    for (const name of Object.keys(files)) expect(strFromU8(files[name]!)).not.toContain('A post-it note.');
  });

  it('Markdown never holds a note; the zip holds notes/ whatever the box said', async () => {
    await salt();
    const { user, dialog } = await openDialog('Word document (.docx)');
    await user.click(within(dialog).getByRole('checkbox', { name: NOTES_BOX }));
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(2));
    expect(await text(downloads[1]!.blob)).not.toContain('A post-it note.');
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Book as a zip file' }));
    await waitFor(() => expect(downloads).toHaveLength(3));
    const zip = await parts(downloads[2]!.blob);
    expect(Object.keys(zip).filter((n) => n.startsWith('notes/'))).toEqual(['notes/postit000001.md']);
  });
});
