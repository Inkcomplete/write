// A screenplay's Export menu (Task 6, preflight F25): PDF and Book as a zip file. A novel's menu offers its own formats (step 6, G6).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { unzipSync } from 'fflate';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import { resetSettingsForTests } from '../settings/settings';
import { resetVaultForTests } from '../vault/vault';
import { ExportMenu, pdfFileName, unprintableText } from './ImportExport';
import { parsePdf, shown, latin1 } from '../screenplay/testing/pdfParse';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let downloads: { name: string; blob: Blob }[];

beforeEach(async () => {
  await resetSettingsForTests();
  await resetVaultForTests();
  store = await freshStore();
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
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Types at the end of the editor's last line. */
function typeAtEndOfScript(editor: Editor, text: string) {
  act(() => {
    const end = editor.state.doc.content.size - 1;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)).insertText(text));
  });
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const texts = (stream: string) => shown(stream).map((s) => s.text);

async function screenplay(title = 'Harbour Lights') {
  const pid = (await store.createProject(title, 'screenplay')).id;
  const dock = await addScene(store, pid, null, 'Dock', 'INT. DOCK - NIGHT\n\nMara waits.');
  return { pid, dock };
}

describe('Export in a screenplay', () => {
  it('is a menu button with exactly PDF, Final Draft, Fountain and Book as a zip file; a novel’s menu offers none of the screenplay formats', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    expect(screen.queryByRole('button', { name: 'Export book' })).toBeNull();
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu', { name: 'Export' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['PDF', 'Final Draft (.fdx)', 'Fountain (.fountain)', 'Book as a zip file']);
    // Step 9 adds nothing to a screenplay: no e-book, no printed book, no Book details (F35).
    expect(screen.queryByRole('menuitem', { name: /E-book|Printed book/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Book details' })).toBeNull();
    cleanup();
    const novel = (await store.createProject('The Salt Road', 'novel')).id;
    openApp(bookHref(novel));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Word document (.docx)', 'Markdown (.md)', 'E-book (.epub)', 'Printed book (PDF)', 'Book as a zip file']);
  });

  it('works from the keyboard: Enter opens with focus on PDF, arrows move, Escape closes and returns focus', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menuitem', { name: 'PDF' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Final Draft (.fdx)' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'Book as a zip file' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'PDF' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('Tab and pressing outside both close the menu', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.tab();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('Shift+Tab from an item closes the menu with focus on Export (review 6-M6)', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    await user.click(button);
    expect(screen.getByRole('menuitem', { name: 'PDF' })).toHaveFocus();
    await user.tab({ shift: true });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(button).toHaveFocus();
  });

  it('adds its outside-press listener once while open, not on every render (review 6-M6)', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    const { rerender } = render(<ExportMenu projectId={pid} title="Harbour Lights" />);
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    const add = vi.spyOn(document, 'addEventListener');
    rerender(<ExportMenu projectId={pid} title="Harbour Lights II" />);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(add.mock.calls.filter(([type]) => type === 'pointerdown')).toHaveLength(0);
  });

  it.each([
    ['PDF', 'Could not export the PDF.'],
    ['Final Draft (.fdx)', 'Could not export the Final Draft file.'],
    ['Fountain (.fountain)', 'Could not export the Fountain file.'],
  ])('a scene that cannot be read stops the %s export with a message and no file (reviews 6-M3, 7A-M9)', async (item, said) => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    vi.spyOn(store, 'readScene').mockRejectedValue(new Error('storage failed'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: item }));
    expect(await screen.findByText(said)).toBeVisible();
    expect(downloads).toHaveLength(0);
  });

  it('PDF downloads <title>.pdf with a title page and the scenes, and focus returns to Export', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    await store.setAuthor(pid, 'Mara Quill');
    openApp(bookHref(pid));
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: 'PDF' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('Harbour Lights.pdf');
    expect(downloads[0]!.blob.type).toBe('application/pdf');
    const pdf = parsePdf(await bytesOf(downloads[0]!.blob));
    expect(pdf.streams).toHaveLength(2);
    expect(texts(pdf.streams[0]!)).toEqual(['HARBOUR LIGHTS', 'Written by', 'Mara Quill']);
    expect(texts(pdf.streams[1]!)).toEqual(['INT. DOCK - NIGHT', 'Mara waits.']);
    expect(button).toHaveFocus();
  });

  it('leaves out note pages and folders holding only note pages, as the page count does', async () => {
    const { pid } = await screenplay();
    const research = await store.createFolder(pid, null, 'Research', 'act');
    const inFolder = await store.createScene(pid, research, 'Boats', 'note');
    await store.writeScene(pid, inFolder, 'Boats are slow.');
    const loose = await store.createScene(pid, null, 'Ideas', 'note');
    await store.writeScene(pid, loose, 'An idea.');
    openApp(bookHref(pid));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await userEvent.setup().click(screen.getByRole('menuitem', { name: 'PDF' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const pdf = parsePdf(await bytesOf(downloads[0]!.blob));
    expect(pdf.streams).toHaveLength(2);
    expect(pdf.raw).not.toContain('Boats');
    expect(pdf.raw).not.toContain('An idea');
    expect(pdf.raw).not.toContain('Research');
    expect(texts(pdf.streams[1]!)).toEqual(['INT. DOCK - NIGHT', 'Mara waits.']);
  });

  it('prints no Written by without an author', async () => {
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await userEvent.setup().click(screen.getByRole('menuitem', { name: 'PDF' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const pdf = parsePdf(await bytesOf(downloads[0]!.blob));
    expect(texts(pdf.streams[0]!)).toEqual(['HARBOUR LIGHTS']);
    expect(pdf.raw).not.toContain('Written by');
  });

  it('includes text typed in the open scene less than 500 ms before choosing PDF', async () => {
    const { pid, dock } = await screenplay();
    openApp(bookHref(pid, dock));
    const { editor } = await findEditor();
    const button = await screen.findByRole('button', { name: 'Export (save a copy)' });
    typeAtEndOfScript(editor, ' Fresh words.');
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'PDF' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const pdf = parsePdf(await bytesOf(downloads[0]!.blob));
    expect(texts(pdf.streams[1]!)).toEqual(['INT. DOCK - NIGHT', 'Mara waits. Fresh words.']);
  });

  it('Final Draft and Fountain download <title>.fdx and <title>.fountain with the scenes, no note pages, and the open scene’s unsaved text', async () => {
    const { pid, dock } = await screenplay('A/B: Harbour');
    await store.setAuthor(pid, 'Mara Quill');
    const research = await store.createFolder(pid, null, 'Research', 'act');
    const inFolder = await store.createScene(pid, research, 'Boats', 'note');
    await store.writeScene(pid, inFolder, 'Boats are slow.');
    const loose = await store.createScene(pid, null, 'Ideas', 'note');
    await store.writeScene(pid, loose, 'An idea.');
    openApp(bookHref(pid, dock));
    const { editor } = await findEditor();
    typeAtEndOfScript(editor, ' Fresh *words*.');
    const choose = async (name: string) => {
      fireEvent.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
      fireEvent.click(await screen.findByRole('menuitem', { name }));
    };
    await choose('Final Draft (.fdx)');
    await waitFor(() => expect(downloads).toHaveLength(1));
    await choose('Fountain (.fountain)');
    await waitFor(() => expect(downloads).toHaveLength(2));
    expect(downloads.map((d) => d.name)).toEqual(['A-B- Harbour.fdx', 'A-B- Harbour.fountain']);
    const fdx = new TextDecoder().decode(await bytesOf(downloads[0]!.blob));
    expect(new DOMParser().parseFromString(fdx, 'application/xml').querySelector('parsererror')).toBeNull();
    expect(fdx).toContain('<Text>Mara waits. Fresh </Text><Text Style="Italic">words</Text><Text>.</Text>');
    expect(fdx).toContain('Written by');
    for (const gone of ['Boats', 'An idea', 'Research']) expect(fdx).not.toContain(gone);
    const fountain = new TextDecoder().decode(await bytesOf(downloads[1]!.blob));
    expect(fountain).toBe('Title: A/B: Harbour\nAuthor: Mara Quill\n\nINT. DOCK - NIGHT\n\nMara waits. Fresh *words*.\n');
  });

  it('Book as a zip file downloads the zip, as Export book does', async () => {
    const user = userEvent.setup();
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Book as a zip file' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('Harbour Lights.zip');
    expect(Object.keys(unzipSync(await bytesOf(downloads[0]!.blob)))).toContain('project.json');
  });

  it('asks first when characters cannot be printed: Cancel downloads nothing, Export anyway does', async () => {
    const user = userEvent.setup();
    const pid = (await store.createProject('Smile', 'screenplay')).id;
    await addScene(store, pid, null, 'a', 'INT. DOCK - NIGHT\n\nMara ☺ smiles ☺ and ★ nods.');
    openApp(bookHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'PDF' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(
      '2 characters cannot be printed in the PDF’s typeface and will show as “?”: ☺ (2), ★ (1). The Fountain export keeps them.',
    );
    expect(downloads).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(downloads).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Export (save a copy)' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'PDF' }));
    await user.click(await screen.findByRole('button', { name: 'Export anyway' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]!.name).toBe('Smile.pdf');
    expect(latin1(await bytesOf(downloads[0]!.blob))).toContain('Mara ? smiles ? and ? nods.');
  });
});

describe('the wording and the file name', () => {
  it('the unprintable message is singular for one character and shows invisible ones by code', () => {
    expect(unprintableText([{ char: '★', count: 1 }])).toBe(
      '1 character cannot be printed in the PDF’s typeface and will show as “?”: ★ (1). The Fountain export keeps them.',
    );
    expect(unprintableText([{ char: '​', count: 3 }])).toContain('U+200B (3)');
    // (Task 6 review M2) a combining mark or a variation selector would attach to the punctuation
    expect(unprintableText([{ char: '\u20DD', count: 1 }, { char: '\uFE0F', count: 2 }])).toContain(': U+20DD (1), U+FE0F (2).');
  });

  it('the file name is the title made safe plus .pdf', () => {
    expect(pdfFileName('A/B: "C"?')).toBe('A-B- -C--.pdf');
    expect(pdfFileName('  ')).toBe('book.pdf');
  });
});

describe('Import a Fountain file', () => {
  const upload = (f: File) => fireEvent.change(screen.getByLabelText('Import a Fountain file'), { target: { files: [f] } });
  const script = 'Title: Film\nAuthor: Mara Quill\n\nINT. A - DAY\n\nOne.\n\n.B POV\n\nTwo.\n';

  it('replaces Import a manuscript in a screenplay, accepts .fountain and .txt; a novel is unchanged', async () => {
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    const input = await screen.findByLabelText('Import a Fountain file');
    expect(input).toHaveAttribute('accept', '.fountain,.txt');
    expect(screen.queryByLabelText('Import a manuscript')).toBeNull();
    cleanup();
    const novel = (await store.createProject('The Salt Road', 'novel')).id;
    openApp(bookHref(novel));
    expect(await screen.findByLabelText('Import a manuscript')).toHaveAttribute('accept', '.md,.markdown,.txt,.docx');
    expect(screen.queryByLabelText('Import a Fountain file')).toBeNull();
  });

  it('adds one scene per heading after the existing ones, reads the author, and reports with the plural', async () => {
    const { pid, dock } = await screenplay();
    openApp(bookHref(pid));
    await screen.findByLabelText('Import a Fountain file');
    upload(new File([script], 'film.fountain'));
    const status = await screen.findByText('Imported 2 scenes.');
    expect(status).toHaveAttribute('role', 'status');
    const m = await store.loadManifest(pid);
    expect(m.author).toBe('Mara Quill');
    expect(m.binder).toHaveLength(3);
    expect(m.binder[0]!.id).toBe(dock);
    expect((await store.readScene(pid, m.binder[1]!.id)).body).toBe('INT. A - DAY\n\nOne.\n');
    expect((await store.readScene(pid, m.binder[2]!.id)).body).toBe('.B POV\n\nTwo.\n');
    expect(await screen.findByText('INT. A - DAY')).toBeVisible();
    upload(new File(['INT. C - DAY\n\nx.'], 'one.TXT'));
    expect(await screen.findByText('Imported 1 scene.')).toBeVisible();
    expect((await store.loadManifest(pid)).author).toBe('Mara Quill');
  });

  it('says some scenes may have been added when a failed import could not be undone (review 7B-M6)', async () => {
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    await screen.findByLabelText('Import a Fountain file');
    // Since step 8 an import makes each scene with its text (createScene), with no writeScene after it.
    const create = store.createScene.bind(store);
    let n = 0;
    vi.spyOn(store, 'createScene').mockImplementation(async (...args) => {
      if (++n === 2) throw new Error('disk full');
      return create(...args);
    });
    vi.spyOn(store, 'trash').mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    upload(new File([script], 'film.fountain'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong, and some scenes may have been added at the end of the book. Check them before you import again.',
    );
  });

  it('says so for a blank file and an unsupported type, and adds nothing', async () => {
    const { pid } = await screenplay();
    openApp(bookHref(pid));
    await screen.findByLabelText('Import a Fountain file');
    upload(new File(['\n \n'], 'empty.fountain'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing to import was found in that file.');
    upload(new File(['x'], 'pic.png'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That file type is not supported. Use .fountain or .txt.'));
    expect((await store.loadManifest(pid)).binder).toHaveLength(1);
  });
});
