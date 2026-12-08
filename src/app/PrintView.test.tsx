// The print view (step 9, T5; plan Task 7; preflight F6–F8, F11, F12, F15, F23, F25, F26, F30, F38,
// section F; T4 review I1, I2, m3): #/p/<id>/print in the Write view's main pane.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { bookHref, printHref, writeHref } from './router';
import { forgetExportChoices, EXPORT_CHOICES_KEY_PREFIX, PRINT_CHOICES_KEY_PREFIX } from './exportChoicesKey';
import { buildInChunks } from './PrintView';
import type { PrintCapabilities } from './printBook';
import type { ProjectStore } from '../store/projectStore';
import { missingFromFace, printedText } from '../export/print';
import { useProject } from './useProject';
import { requestSync } from '../sync/syncScheduler';

let caps: PrintCapabilities = { size: true, leftRight: true, marginBoxes: true };
vi.mock('./printBook', async (original) => {
  const real = await original<typeof import('./printBook')>();
  return { ...real, printCapabilities: () => caps };
});
vi.mock('../export/print', async (original) => {
  const real = await original<typeof import('../export/print')>();
  return { ...real, missingFromFace: vi.fn(real.missingFromFace), printedText: vi.fn(real.printedText) };
});
vi.mock('../sync/syncScheduler', async (original) => ({ ...(await original<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;

const JPG = Uint8Array.from({ length: 64 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? (i * 7) & 0xff);

beforeEach(async () => {
  localStorage.clear();
  caps = { size: true, leftRight: true, marginBoxes: true };
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
  vi.mocked(requestSync).mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function salt() {
  const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
  await addScene(store, pid, ch, 'Dawn', 'The river dropped overnight.');
  await addScene(store, pid, ch, 'Ford', 'Nobody spoke.');
  return { ch };
}

const page = () => within(screen.getByRole('region', { name: 'Printed book' }));
const frame = () => screen.getByTitle('Preview of the printed book') as HTMLIFrameElement;
const srcdoc = () => frame().getAttribute('srcdoc') ?? '';

async function openPrint() {
  openApp(printHref(pid));
  await screen.findByRole('heading', { level: 1, name: 'Printed book' });
  await waitFor(() => expect(srcdoc()).toContain('</html>'));
}

/** The frame's document, with a font set whose loads are given. */
function fakeFrameDocument(load: (font: string, text: string) => Promise<FontFace[]>) {
  const doc = frame().contentDocument!;
  Object.defineProperty(doc, 'fonts', { configurable: true, value: { load: vi.fn(load) } });
  const print = vi.fn();
  Object.defineProperty(frame().contentWindow!, 'print', { configurable: true, value: print });
  fireEvent.load(frame());
  return { fonts: (doc as Document & { fonts: { load: ReturnType<typeof vi.fn> } }).fonts, print };
}

describe('the print view', () => {
  it('opens from the Export menu’s Printed book (PDF), with every fixed string and no right-hand box (m3)', async () => {
    await salt();
    const user = userEvent.setup();
    openApp(bookHref(pid));
    await user.click(await screen.findByRole('button', { name: 'Export (save a copy)' }));
    await user.click(screen.getByRole('menuitem', { name: 'Printed book (PDF)' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Printed book' })).toBeVisible();
    expect(location.hash).toBe(printHref(pid));
    // The pane changed under a menu in the left column: the new page's heading takes the focus (final review m6).
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Printed book' })).toHaveFocus());
    expect(
      page().getByText(
        'A typeset interior in a real book size, for a proof copy or a print service. The PDF is made by your browser’s own print dialog; Chrome and Edge give the best result.',
      ),
    ).toBeVisible();
    expect(page().getByText('Printing a book works best on a computer.')).toBeInTheDocument();
    for (const s of [
      '1. Choose “Save as PDF” as the printer.',
      '2. Set margins to “Default” and turn off “Headers and footers” if your browser shows them.',
      '3. Keep the paper size the browser suggests.',
      'This shows the page width, typeface and text size. Page breaks are made when you print.',
      'This is the inside of the book. A print service also asks for a separate cover file, which Inkcomplete does not make yet.',
    ])
      expect(page().getByText(s)).toBeInTheDocument();
    expect(page().getByRole('link', { name: 'Back to the book' })).toHaveAttribute('href', writeHref(pid));
    expect(page().getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
    expect(page().queryByRole('checkbox', { name: 'Start chapters on a right-hand page' })).toBeNull();
    expect(page().queryByText(/right-hand/)).toBeNull();
  });

  it('offers exactly the sizes, typefaces, text sizes and boxes of section F, with their defaults', async () => {
    await salt();
    await openPrint();
    const options = (name: string) => within(page().getByRole('combobox', { name })).getAllByRole('option').map((o) => o.textContent);
    expect(options('Book size')).toEqual([
      '5 × 8 in (127 × 203 mm)',
      '5.25 × 8 in (133 × 203 mm)',
      '5.5 × 8.5 in (140 × 216 mm)',
      '6 × 9 in (152 × 229 mm)',
      'A5 (148 × 210 mm)',
      'B-format (129 × 198 mm)',
    ]);
    expect(options('Typeface')).toEqual(['Literata', 'Source Serif 4', 'EB Garamond']);
    expect(options('Text size')).toEqual(['10 pt', '10.5 pt', '11 pt', '11.5 pt', '12 pt']);
    expect(page().getByRole('combobox', { name: 'Book size' })).toHaveDisplayValue('5.5 × 8.5 in (140 × 216 mm)');
    expect(page().getByRole('combobox', { name: 'Typeface' })).toHaveDisplayValue('Literata');
    expect(page().getByRole('combobox', { name: 'Text size' })).toHaveDisplayValue('11 pt');
    expect(page().getAllByRole('checkbox').map((c) => [c.parentElement!.textContent, (c as HTMLInputElement).checked])).toEqual([
      ['Running heads (author and title at the top)', true],
      ['Plain scene breaks', false],
      ['Table of contents', false],
      ['Include scene titles', false],
    ]);
  });

  it('the frame holds only the book: sandboxed, its own black-on-white sheet, no app stylesheet, element or script (F7)', async () => {
    await salt();
    document.documentElement.dataset.theme = 'dark';
    await openPrint();
    expect(frame().getAttribute('sandbox')).toBe('allow-same-origin allow-modals');
    const doc = new DOMParser().parseFromString(srcdoc(), 'text/html');
    expect(doc.body.textContent).toContain('The river dropped overnight.');
    expect(doc.querySelectorAll('link, script, base')).toHaveLength(0);
    expect(doc.querySelectorAll('style')).toHaveLength(1);
    expect(doc.querySelector('meta[name="color-scheme"]')!.getAttribute('content')).toBe('light');
    expect(srcdoc()).toContain('color-scheme: light');
    expect(srcdoc()).not.toMatch(/Printed book|Back to the book|var\(--/);
    // The fonts come from the app's own origin, under its base.
    expect(srcdoc()).toContain(`url("${new URL(`${import.meta.env.BASE_URL}fonts/`, location.href).href}literata/`);
    // Right-hand chapters are never asked for (m3).
    expect(srcdoc()).toContain('break-before: page');
    expect(srcdoc()).not.toContain('break-before: right');
    delete document.documentElement.dataset.theme;
  });

  it('an option changes the frame without reading the book again, and is remembered on this device only (F25)', async () => {
    await salt();
    const user = userEvent.setup();
    const manifestBefore = JSON.stringify(await store.loadManifest(pid));
    await openPrint();
    const reads = vi.spyOn(store, 'readScene');
    await user.selectOptions(page().getByRole('combobox', { name: 'Typeface' }), 'EB Garamond');
    await waitFor(() => expect(srcdoc()).toContain("font-family: 'EB Garamond', serif"));
    await user.click(page().getByRole('checkbox', { name: 'Include scene titles' }));
    await waitFor(() => expect(srcdoc()).toContain('Dawn'));
    await user.selectOptions(page().getByRole('combobox', { name: 'Book size' }), 'A5 (148 × 210 mm)');
    await waitFor(() => expect(srcdoc()).toContain('size: 148mm 210mm'));
    expect(reads).not.toHaveBeenCalled();
    const kept = JSON.parse(localStorage.getItem(`${PRINT_CHOICES_KEY_PREFIX}${pid}`)!);
    expect(kept).toEqual({ trim: 'a5', typeface: 'eb-garamond', sizePt: 11, runningHeads: true, plainBreaks: false, contents: false, sceneTitles: true });
    expect(JSON.stringify(await store.loadManifest(pid))).toBe(manifestBefore);
    cleanup();
    await openPrint();
    expect(page().getByRole('combobox', { name: 'Typeface' })).toHaveDisplayValue('EB Garamond');
    expect(page().getByRole('checkbox', { name: 'Include scene titles' })).toBeChecked();
  });

  it('follows a text edit that leaves every count as it was, when the book is read again after a sync (final review m3)', async () => {
    const ch = await store.createFolder(pid, null, 'The Crossing', 'chapter');
    const scene = await addScene(store, pid, ch, 'Dawn', 'The river dropped overnight.');
    await openPrint();
    expect(srcdoc()).toContain('The river dropped overnight.');
    // Another device replaced one word by another: same title, same word count, same binder.
    await store.writeScene(pid, (await store.readScene(pid, scene)).meta, 'The river climbed overnight.');
    await act(() => useProject.getState().refreshBook(pid));
    await waitFor(() => expect(srcdoc()).toContain('The river climbed overnight.'));
    // A refresh that brought nothing new leaves the frame alone.
    const reads = vi.spyOn(store, 'readScene');
    const before = srcdoc();
    await act(() => useProject.getState().refreshBook(pid));
    await waitFor(() => expect(reads).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(frame().getAttribute('srcdoc')).toBe(before);
    expect(screen.queryByText('Preparing the pages…')).toBeNull();
  });

  it('the button waits for the new frame to load, also when an option is switched and switched back (final review m4)', async () => {
    await salt();
    const user = userEvent.setup();
    await openPrint();
    const button = () => page().getByRole('button', { name: 'Print or save as PDF' });
    fireEvent.load(frame());
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'));
    await user.click(page().getByRole('checkbox', { name: 'Plain scene breaks' }));
    await waitFor(() => expect(srcdoc()).not.toContain('content: "* * *"'));
    await user.click(page().getByRole('checkbox', { name: 'Plain scene breaks' }));
    await waitFor(() => expect(srcdoc()).toContain('content: "* * *"'));
    // The same document as the first one, in a frame that has not loaded yet.
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.load(frame());
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'));
  });

  it('scans the book’s text for missing letters once, not on every render (final review m5)', async () => {
    await salt();
    const user = userEvent.setup();
    await openPrint();
    const scans = vi.mocked(missingFromFace).mock.calls.length;
    const texts = vi.mocked(printedText).mock.calls.length;
    await user.click(page().getByRole('checkbox', { name: 'Plain scene breaks' }));
    await waitFor(() => expect(srcdoc()).not.toContain('content: "* * *"'));
    await user.selectOptions(page().getByRole('combobox', { name: 'Text size' }), '12 pt');
    await waitFor(() => expect(srcdoc()).toContain('12pt'));
    expect(vi.mocked(missingFromFace).mock.calls.length).toBe(scans);
    expect(vi.mocked(printedText).mock.calls.length).toBe(texts);
    // Another typeface has other letters: one more scan.
    await user.selectOptions(page().getByRole('combobox', { name: 'Typeface' }), 'EB Garamond');
    await waitFor(() => expect(srcdoc()).toContain("font-family: 'EB Garamond', serif"));
    expect(vi.mocked(missingFromFace).mock.calls.length).toBe(scans + 1);
  });

  it('options stored badly read as the defaults', async () => {
    await salt();
    localStorage.setItem(`${PRINT_CHOICES_KEY_PREFIX}${pid}`, JSON.stringify({ trim: 'huge', typeface: 'Comic', sizePt: 99, contents: 'yes', rightHandChapters: true }));
    await openPrint();
    expect(page().getByRole('combobox', { name: 'Book size' })).toHaveValue('5.5x8.5');
    expect(page().getByRole('combobox', { name: 'Typeface' })).toHaveValue('literata');
    expect(page().getByRole('combobox', { name: 'Text size' })).toHaveValue('11');
    expect(page().getByRole('checkbox', { name: 'Table of contents' })).not.toBeChecked();
  });

  it('the contents in the frame have no links (I2)', async () => {
    await salt();
    const user = userEvent.setup();
    await openPrint();
    await user.click(page().getByRole('checkbox', { name: 'Table of contents' }));
    await waitFor(() => expect(srcdoc()).toContain('id="toc"'));
    expect(new DOMParser().parseFromString(srcdoc(), 'text/html').querySelectorAll('a')).toHaveLength(0);
  });

  it('Print loads every face the book needs on the frame’s document first, then prints the frame, never the app (I1)', async () => {
    await salt();
    await store.setDetail(pid, 'author', 'Ann Writer');
    const user = userEvent.setup();
    await openPrint();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { fonts, print } = fakeFrameDocument(async () => {
      await gate;
      return [{} as FontFace];
    });
    const appPrint = vi.spyOn(window, 'print').mockImplementation(() => {});
    await user.click(page().getByRole('button', { name: 'Print or save as PDF' }));
    await waitFor(() => expect(fonts.load).toHaveBeenCalledTimes(5));
    expect(fonts.load.mock.calls.map((c) => c[0])).toContain('italic 400 9pt "Literata"');
    expect(fonts.load.mock.calls.at(-1)![1]).toContain('Ann Writer');
    expect(print).not.toHaveBeenCalled();
    act(() => release());
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(appPrint).not.toHaveBeenCalled();
  });

  it('a face that does not load is said, and nothing is printed', async () => {
    await salt();
    const user = userEvent.setup();
    await openPrint();
    const { print } = fakeFrameDocument(async (font) => (font.startsWith('italic 400 9pt') ? [] : [{} as FontFace]));
    await user.click(page().getByRole('button', { name: 'Print or save as PDF' }));
    expect(await page().findByRole('alert')).toHaveTextContent('The typeface could not be loaded. Check your connection and try again.');
    expect(print).not.toHaveBeenCalled();
  });

  it('says what this browser cannot do, each note only where it applies (F6)', async () => {
    await salt();
    await openPrint();
    expect(page().queryByRole('heading', { name: 'In this browser' })).toBeNull();
    cleanup();
    caps = { size: false, leftRight: false, marginBoxes: false };
    await openPrint();
    expect(page().getByRole('heading', { name: 'In this browser' })).toBeVisible();
    expect(page().getByText('This browser cannot print page numbers or running heads. Chrome and Edge can.')).toBeVisible();
    expect(page().getByText('This browser gives every page the same side margins, so the inner margin is not wider.')).toBeVisible();
    expect(page().getByText('This browser may not set the paper to the book’s size. Choose it yourself in the print dialog, or use Chrome or Edge.')).toBeVisible();
    // Without left and right pages, both side margins are the same.
    expect(srcdoc()).not.toMatch(/margin-left: 0\.6in/);
    cleanup();
    caps = { size: true, leftRight: true, marginBoxes: false };
    await openPrint();
    expect(page().getAllByText(/^This browser /)).toHaveLength(1);
  });

  it('says which language divides words when none is chosen; nothing when one is', async () => {
    await salt();
    await openPrint();
    expect(page().getByText('No language is chosen in Book details, so words are divided as in English (United Kingdom).')).toBeVisible();
    cleanup();
    await store.setDetail(pid, 'language', 'sv');
    await openPrint();
    expect(page().queryByText(/No language is chosen/)).toBeNull();
  });

  it('counts letters the typeface does not have (F12, G10), for the chosen typeface', async () => {
    const ch = await store.createFolder(pid, null, 'One', 'chapter');
    await addScene(store, pid, ch, 'Greek', 'Ωμέγα and ζ.');
    await openPrint();
    expect(page().getByText(/characters are not in Literata and will print in one of your device’s own typefaces: /)).toHaveTextContent(
      '6 characters are not in Literata and will print in one of your device’s own typefaces: Ω (1), μ (1), έ (1), γ (1), α (1), ζ (1).',
    );
  });

  it('says how many pictures are left out (F11) and frees their blob: URLs when it closes', async () => {
    const { ch } = await salt();
    const pic = await store.addPicture(pid, { bytes: JPG, ext: 'jpg', width: 40, height: 60 }, 'A ford');
    await addScene(store, pid, ch, 'Pics', [`![A ford](images/${pic.id}.jpg)`, `![Gone](images/notinbook001.jpg)`].join('\n\n'));
    await openPrint();
    expect(page().getByText('1 picture is not in the book and will be left out.')).toBeVisible();
    expect(srcdoc()).toMatch(/src="blob:test\/\d+"/);
    const url = /src="(blob:test\/\d+)"/.exec(srcdoc())![1];
    location.hash = bookHref(pid);
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith(url));
  });

  it('nothing to print: said, and no frame', async () => {
    await store.createFolder(pid, null, 'Empty', 'chapter');
    openApp(printHref(pid));
    expect(await screen.findByText('There is nothing to print yet.')).toBeVisible();
    expect(screen.queryByTitle('Preview of the printed book')).toBeNull();
  });

  it('writes nothing and asks for no sync (F38)', async () => {
    await salt();
    const before = JSON.stringify(await store.listFiles(pid));
    const rows = JSON.stringify(await store.listProjects());
    const user = userEvent.setup();
    await openPrint();
    await user.click(page().getByRole('checkbox', { name: 'Plain scene breaks' }));
    await waitFor(() => expect(srcdoc()).not.toContain('content: "* * *"'));
    expect(JSON.stringify(await store.listFiles(pid))).toBe(before);
    expect(JSON.stringify(await store.listProjects())).toBe(rows);
    expect(requestSync).not.toHaveBeenCalled();
  });

  it('is not shown for a screenplay (F35)', async () => {
    const sp = (await store.createProject('Night Shift', 'screenplay')).id;
    await addScene(store, sp, null, 'INT. DINER - NIGHT', 'INT. DINER - NIGHT\n\nRain.');
    openApp(printHref(sp));
    await screen.findByRole('navigation', { name: /binder/i });
    expect(screen.queryByRole('heading', { name: 'Printed book' })).toBeNull();
    expect(screen.queryByTitle('Preview of the printed book')).toBeNull();
  });
});

describe('buildInChunks (F8)', () => {
  it('yields after every piece, and gives the whole document', async () => {
    const pause = vi.fn(() => Promise.resolve());
    expect(await buildInChunks(['a', 'b', 'c', 'd'], pause, () => false)).toBe('abcd');
    expect(pause).toHaveBeenCalledTimes(4);
  });

  it('a build made stale mid-way (an option changed) stops and gives nothing', async () => {
    let stale = false;
    const made: string[] = [];
    function* pieces() {
      for (const p of ['a', 'b', 'c', 'd']) {
        made.push(p);
        yield p;
      }
    }
    const pause = vi.fn(async () => {
      if (made.length === 2) stale = true;
    });
    expect(await buildInChunks(pieces(), pause, () => stale)).toBeNull();
    expect(made).toEqual(['a', 'b']);
  });
});

describe('forgetting a deleted book (F25)', () => {
  it('forgets its print options with its export choices', () => {
    localStorage.setItem(`${EXPORT_CHOICES_KEY_PREFIX}b1`, '{}');
    localStorage.setItem(`${PRINT_CHOICES_KEY_PREFIX}b1`, '{}');
    localStorage.setItem(`${PRINT_CHOICES_KEY_PREFIX}b2`, '{}');
    forgetExportChoices('b1');
    expect(localStorage.getItem(`${EXPORT_CHOICES_KEY_PREFIX}b1`)).toBeNull();
    expect(localStorage.getItem(`${PRINT_CHOICES_KEY_PREFIX}b1`)).toBeNull();
    expect(localStorage.getItem(`${PRINT_CHOICES_KEY_PREFIX}b2`)).toBe('{}');
  });
});
