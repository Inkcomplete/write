// Rule the World, Task 8: Import a document. The preview lists what will be made; nothing is
// written until Import; a PDF, an empty file and a broken .docx are refused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { worldHref } from './router';
import { buildWorld, cardsOn } from '../world/model';
import type { ProjectStore } from '../store/projectStore';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({ ...(await importOriginal<typeof import('../sync/syncScheduler')>()), requestSync: vi.fn() }));

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  localStorage.clear();
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
  localStorage.clear();
});

const BIBLE = [
  '# The Salt Road bible',
  '## Magic',
  '### Devourers',
  'They eat salt.',
  '### Salt wells',
  '### Songs',
  '## Places',
  '### Harbour',
  '## People',
  '### Mara',
  '### Oren',
].join('\n\n');

const world = async () => buildWorld(await store.worldFiles(pid));

async function openDialog() {
  openApp(worldHref(pid));
  await userEvent.click(await screen.findByRole('button', { name: 'Import a document…' }));
  const dialog = await screen.findByRole('dialog', { name: 'Import a document' });
  expect(within(dialog).getByText('Choose a Word (.docx), Markdown or plain-text file. It is read on this device.')).toBeVisible();
  return dialog;
}
const choose = (dialog: HTMLElement, file: File) => fireEvent.change(within(dialog).getByLabelText('Document'), { target: { files: [file] } });
const rows = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('table', { name: 'What will be made' }))
    .getAllByRole('row')
    .slice(1);

describe('Import a document', () => {
  it('the preview lists the boards with their number of cards, each ticked, each Idea', async () => {
    const dialog = await openDialog();
    choose(dialog, new File([BIBLE], 'bible.md'));
    await within(dialog).findByRole('table', { name: 'What will be made' });
    expect(rows(dialog).map((r) => [r.querySelector('th')!.textContent, r.querySelectorAll('td')[1]!.textContent])).toEqual([
      ['Magic', '3 cards'],
      ['Places', '1 card'],
      ['People', '2 cards'],
    ]);
    for (const name of ['Magic', 'Places', 'People']) expect(within(dialog).getByRole('checkbox', { name: `Import “${name}”` })).toBeChecked();
    for (const r of rows(dialog)) expect(within(r).getByRole('combobox', { name: 'Cards start as' })).toHaveValue('idea');
    expect(within(dialog).getByText('This adds 3 boards with 6 cards. It never changes or replaces a board you already have.')).toBeVisible();
  });

  it('a slow first file read after a second was chosen does not replace the second’s preview', async () => {
    const dialog = await openDialog();
    let release!: (text: string) => void;
    const held = new Promise<string>((r) => (release = r));
    const slow = new File(['x'], 'slow.md');
    Object.defineProperty(slow, 'text', { value: () => held });
    choose(dialog, slow);
    choose(dialog, new File([BIBLE], 'bible.md'));
    await within(dialog).findByRole('table', { name: 'What will be made' });
    release('## Slow one\n\n### a\n\n## Slow two\n\n### b');
    await held;
    await new Promise((r) => setTimeout(r, 50));
    expect(rows(dialog).map((r) => r.querySelector('th')!.textContent)).toEqual(['Magic', 'Places', 'People']);
  });

  it('unticking a board changes the count sentence and leaves it out', async () => {
    const old = await store.createBoard(pid, 'Old');
    const dialog = await openDialog();
    choose(dialog, new File([BIBLE], 'bible.md'));
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Import “Places”' }));
    expect(within(dialog).getByText('This adds 2 boards with 5 cards. It never changes or replaces a board you already have.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('Added 2 boards with 5 cards.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const w = await world();
    expect(w.boards.map((b) => b.name)).toEqual(['Old', 'Magic', 'People']);
    expect(w.boards[0]!.id).toBe(old);
    // The first new board is opened.
    expect(await screen.findByRole('button', { name: 'Magic', current: true })).toBeVisible();
  });

  it('choosing Settled for one board marks only its cards', async () => {
    const dialog = await openDialog();
    choose(dialog, new File([BIBLE], 'bible.md'));
    await within(dialog).findByRole('table', { name: 'What will be made' });
    await userEvent.selectOptions(within(rows(dialog)[2]!).getByRole('combobox', { name: 'Cards start as' }), 'Settled');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    await screen.findByText('Added 3 boards with 6 cards.');
    const w = await world();
    const states = (name: string) => cardsOn(w, w.boards.find((b) => b.name === name)!.id).map((c) => c.state);
    expect(states('Magic')).toEqual(['idea', 'idea', 'idea']);
    expect(states('Places')).toEqual(['idea']);
    expect(states('People')).toEqual(['settled', 'settled']);
  });

  it('a PDF, an empty file and a broken .docx are refused with their sentence and nothing is made', async () => {
    const dialog = await openDialog();
    choose(dialog, new File(['%PDF-1.4'], 'bible.pdf'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('PDF files cannot be imported. Use a Word, Markdown or plain-text file.');
    choose(dialog, new File([''], 'bible.md'));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('This file is empty.'));
    choose(dialog, new File(['not a zip'], 'bible.docx'));
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('This file is not a valid .docx document.'));
    expect(within(dialog).queryByRole('table')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(await store.worldFiles(pid)).toEqual([]);
  });

  it('a file with no extension, or .text, is read as plain text, not refused', async () => {
    const dialog = await openDialog();
    for (const name of ['bible', 'bible.text']) {
      choose(dialog, new File(['Magic\n\nDevourers eat salt.'], name));
      expect(await within(dialog).findByRole('table', { name: 'What will be made' })).toBeVisible();
      expect(within(dialog).queryByRole('alert')).toBeNull();
    }
    expect(within(dialog).getByLabelText('Document')).toHaveAttribute('accept', '.docx,.md,.markdown,.txt,.text');
  });

  it('pictures left out are counted', async () => {
    const buf = readFileSync('src/io/fixtures/world-bible.docx');
    const dialog = await openDialog();
    choose(dialog, new File([new Uint8Array(buf)], 'world-bible.docx'));
    expect(await within(dialog).findByText('1 picture in the document is left out. Add it to a card afterwards.')).toBeVisible();
    expect(rows(dialog).map((r) => [r.querySelector('th')!.textContent, r.querySelectorAll('td')[1]!.textContent])).toEqual([
      ['Magic', '3 cards'],
      ['Places', '1 card'],
    ]);
  });

  it('nothing is written until Import', async () => {
    await store.createBoard(pid, 'Old');
    const before = await store.worldFiles(pid);
    const dialog = await openDialog();
    choose(dialog, new File([BIBLE], 'bible.md'));
    await within(dialog).findByRole('table', { name: 'What will be made' });
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Import “Magic”' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await store.worldFiles(pid)).toEqual(before);
    // With nothing ticked Import is disabled.
    await userEvent.click(await screen.findByRole('button', { name: 'Import a document…' }));
    const again = await screen.findByRole('dialog', { name: 'Import a document' });
    choose(again, new File(['# One\n\ntext'], 'one.md'));
    await userEvent.click(await within(again).findByRole('checkbox', { name: 'Import “One”' }));
    expect(within(again).getByRole('button', { name: 'Import' })).toBeDisabled();
  });

  it('a Word file: every count left out is said, with the sentence Import a manuscript uses, and pictures once in their own sentence', async () => {
    const dialog = await openDialog();
    choose(dialog, new File([new Uint8Array(readFileSync('src/io/fixtures/sample.docx'))], 'sample.docx'));
    // Pictures are said once, in their own sentence, not again in the list.
    expect(await within(dialog).findByText('Left out: 1 comment, 1 tracked change, 1 footnote.')).toBeVisible();
    expect(within(dialog).getByText('1 picture in the document is left out. Add it to a card afterwards.')).toBeVisible();
    expect(within(dialog).queryByText(/image/)).toBeNull();
  });

  it('a Word file holding only a picture says what was left out, not that it is empty', async () => {
    const files = unzipSync(new Uint8Array(readFileSync('src/io/fixtures/sample.docx')));
    const xml = strFromU8(files['word/document.xml']!);
    const picture = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g)!.find((p) => p.includes('<w:drawing'))!;
    const only = zipSync({ ...files, 'word/document.xml': strToU8(xml.replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body>${picture}</w:body>`)) });
    const dialog = await openDialog();
    choose(dialog, new File([only], 'picture.docx'));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Left out: 1 image. Nothing else is in this file.');
    expect(within(dialog).queryByText('This file is empty.')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Import' })).toBeDisabled();
  });

  it('with nothing ticked the count sentence says so', async () => {
    const dialog = await openDialog();
    choose(dialog, new File([BIBLE], 'bible.md'));
    for (const name of ['Magic', 'Places', 'People']) await userEvent.click(await within(dialog).findByRole('checkbox', { name: `Import “${name}”` }));
    expect(within(dialog).getByText('Nothing is ticked.')).toBeVisible();
    expect(within(dialog).queryByText(/^This adds 0 boards/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Import' })).toBeDisabled();
  });
});
