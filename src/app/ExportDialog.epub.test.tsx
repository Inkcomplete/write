// The e-book in the novel's Export menu (step 9, T5; plan Task 5; preflight F1, F11, F13, F15, F23,
// F33, F34, F38, section F): the dialog, its checklist, the ask before a download that leaves
// pictures out, and the result line. Also the Word dialog's author from Book details (F1, F23).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, detailsHref } from './router';
import { useProject } from './useProject';
import { EXPORT_CHOICES_KEY_PREFIX } from './exportChoicesKey';
import { willLeaveOutText } from './exportPictures';
import { checkEpub } from '../export/testing/epubCheck';
import type { ProjectStore } from '../store/projectStore';
import { requestSync } from '../sync/syncScheduler';

/** While set, reading the book for an export fails. */
let failReading = false;
vi.mock('./bookScenes', async (original) => {
  const real = await original<typeof import('./bookScenes')>();
  return {
    ...real,
    loadBookScenes: async (...args: Parameters<typeof real.loadBookScenes>) => {
      if (failReading) throw new Error('unreadable');
      return real.loadBookScenes(...args);
    },
  };
});
vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;
let downloads: { name: string; blob: Blob }[];

const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);
const line = (id: string, ext: string, description: string) => `![${description}](images/${id}.${ext})`;

beforeEach(async () => {
  localStorage.clear();
  failReading = false;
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
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
  vi.mocked(requestSync).mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function salt() {
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  await addScene(store, pid, ch, 'Dawn', 'The river *dropped* overnight.');
  await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
  const ch2 = await store.createFolder(pid, null, 'Back', 'chapter');
  await addScene(store, pid, ch2, 'Bank', 'Mara climbed out.');
  return { ch, ch2 };
}

async function openEpub() {
  const user = userEvent.setup();
  openApp(bookHref(pid));
  const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
  await user.click(button);
  await user.click(screen.getByRole('menuitem', { name: 'E-book (.epub)' }));
  const dialog = await screen.findByRole('dialog', { name: 'Export as an e-book' });
  return { user, button, dialog };
}

const checklist = (dialog: HTMLElement) => within(within(dialog).getByRole('list', { name: 'Before you publish' }));

describe('the e-book dialog', () => {
  it('every string: title, options, help, checklist of a book with nothing filled in, the link and the Kindle note', async () => {
    await salt();
    const { dialog } = await openEpub();
    const d = within(dialog);
    expect(d.getByRole('combobox', { name: 'What to export' })).toHaveValue('book');
    expect(d.getByRole('checkbox', { name: 'Include scene titles' })).not.toBeChecked();
    expect(d.queryByRole('checkbox', { name: 'Include the cover' })).toBeNull();
    expect(d.queryByRole('radio', { name: 'A4' })).toBeNull();
    expect(d.queryByRole('textbox', { name: 'Author' })).toBeNull();
    expect(
      d.getByText('For e-readers, phones and e-book shops. The reader chooses the typeface and size. Note pages, notes, the story bible and the trash are left out.'),
    ).toBeVisible();
    expect(d.getByRole('heading', { name: 'Before you publish' })).toBeVisible();
    expect(checklist(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'No author yet.',
      'No language chosen. This export will say English (United Kingdom).',
      'No copyright notice yet.',
      'No cover yet. Choose one with the cover button in the left column.',
    ]);
    expect(d.getByRole('link', { name: 'Open Book details' })).toHaveAttribute('href', detailsHref(pid));
    expect(d.getByText('Amazon Kindle accepts EPUB files when you upload a book for sale. To read it on your own Kindle, use Send to Kindle.')).toBeVisible();
    expect(d.getByRole('button', { name: 'Export' })).toBeVisible();
    expect(d.getByRole('button', { name: 'Cancel' })).toBeVisible();
  });

  it('the checklist ticks what is set, and follows Book details while open', async () => {
    await salt();
    await store.setDetail(pid, 'author', 'Ann Writer');
    await store.setDetail(pid, 'language', 'sv');
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 1600, height: 2400 }, 'A ship');
    await store.setCover(pid, cover.id);
    const { dialog } = await openEpub();
    expect(checklist(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Author: Ann Writer',
      'Language: Swedish',
      'No copyright notice yet.',
      'Cover',
    ]);
    expect(within(dialog).getByRole('checkbox', { name: 'Include the cover' })).toBeChecked();
    await store.setDetail(pid, 'copyright', '© 2026 Ann Writer. All rights reserved.');
    await useProject.getState().refreshBook(pid);
    await waitFor(() => expect(checklist(dialog).getAllByRole('listitem')[2]).toHaveTextContent(/^Copyright notice$/));
  });

  it('counts pictures marked as decoration only, in what is chosen (F13)', async () => {
    const { ch, ch2 } = await salt();
    await addScene(store, pid, ch, 'Pics', [line('decor0000001', 'jpg', ''), 'Words.', line('described001', 'jpg', 'A map')].join('\n\n'));
    await addScene(store, pid, ch2, 'More', [line('decor0000002', 'png', ''), 'More words.'].join('\n\n'));
    const { user, dialog } = await openEpub();
    expect(await within(dialog).findByText('2 pictures are marked as decoration only. A screen reader will skip them.')).toBeVisible();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to export' }), ch);
    expect(await within(dialog).findByText('1 picture is marked as decoration only. A screen reader will skip it.')).toBeVisible();
  });

  it('exports the whole book: a valid .epub, the existing result line, nothing written, no sync (F23, F38)', async () => {
    await salt();
    const before = JSON.stringify(await store.listFiles(pid));
    const { user, button, dialog } = await openEpub();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road.epub');
    expect(downloads[0]!.blob.type).toBe('application/epub+zip');
    expect(checkEpub(new Uint8Array(await downloads[0]!.blob.arrayBuffer()))).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Exported 9 words to The Salt Road.epub.')).toBeVisible();
    expect(button).toHaveFocus();
    expect(JSON.stringify(await store.listFiles(pid))).toBe(before);
    expect(requestSync).not.toHaveBeenCalled();
  });

  it('one part: a small complete book named after the part, with the cover offered (F34)', async () => {
    const { ch2 } = await salt();
    const cover = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 1600, height: 2400 }, 'A ship');
    await store.setCover(pid, cover.id);
    const { user, dialog } = await openEpub();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'What to export' }), ch2);
    expect(within(dialog).getByRole('checkbox', { name: 'Include the cover' })).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('The Salt Road - Back.epub');
  });

  it('asks before a download that leaves pictures out; Cancel downloads nothing, Export anyway does (F11)', async () => {
    const { ch } = await salt();
    await store.mendPictureList(pid, [{ id: 'notyethere01', ext: 'jpg', description: 'Away', width: 10, height: 10, bytes: 64 }], []);
    await addScene(store, pid, ch, 'Pics', [line('notyethere01', 'jpg', 'Away'), 'Words here.', line('notinbook001', 'jpg', 'Imported')].join('\n\n'));
    const { user, dialog } = await openEpub();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    const ask = await screen.findByRole('dialog', {
      name: '1 picture is not on this device yet and will be left out. 1 picture is not in the book and will be left out.',
    });
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(downloads).toHaveLength(0);
    const back = await screen.findByRole('dialog', { name: 'Export as an e-book' });
    await user.click(within(back).getByRole('button', { name: 'Export' }));
    await user.click(within(await screen.findByRole('dialog', { name: /will be left out/ })).getByRole('button', { name: 'Export anyway' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(
      await screen.findByText('Exported 11 words to The Salt Road.epub. 1 picture not on this device yet was left out. 1 picture not in the book was left out.'),
    ).toBeVisible();
  });

  it('the sentences before the download, one and many', () => {
    expect(willLeaveOutText(1, 0)).toBe('1 picture is not on this device yet and will be left out.');
    expect(willLeaveOutText(3, 2)).toBe(
      '3 pictures are not on this device yet and will be left out. 2 pictures are not in the book and will be left out.',
    );
    expect(willLeaveOutText(0, 1)).toBe('1 picture is not in the book and will be left out.');
    expect(willLeaveOutText(0, 0)).toBe('');
  });

  it('nothing to export, and a failure, are said in the dialog', async () => {
    await store.createFolder(pid, null, 'Empty', 'chapter');
    const { user, dialog } = await openEpub();
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('There is nothing to export yet.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failReading = true;
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Could not export the e-book.'));
    expect(downloads).toHaveLength(0);
  });

  it('Open Book details closes the dialog and opens the page', async () => {
    await salt();
    const { user, dialog } = await openEpub();
    await user.click(within(dialog).getByRole('link', { name: 'Open Book details' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Book details' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The dialog is gone and the pane is another page: its heading takes the focus (final review m6).
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Book details' })).toHaveFocus());
  });
});

describe('the Word dialog’s author (F1, F23)', () => {
  it('starts with the book’s author when this device remembers none', async () => {
    await salt();
    await store.setDetail(pid, 'author', 'Ann Writer');
    const user = userEvent.setup();
    openApp(bookHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Word document (.docx)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export as a Word document' });
    expect(within(dialog).getByRole('textbox', { name: 'Author' })).toHaveValue('Ann Writer');
  });

  it('the name this device remembers comes first', async () => {
    await salt();
    await store.setDetail(pid, 'author', 'Ann Writer');
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}${pid}`, JSON.stringify({ author: 'A. W.' }));
    const user = userEvent.setup();
    openApp(bookHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Word document (.docx)' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export as a Word document' });
    expect(within(dialog).getByRole('textbox', { name: 'Author' })).toHaveValue('A. W.');
  });
});
