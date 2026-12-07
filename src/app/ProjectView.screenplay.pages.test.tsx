// A screenplay's page counts (Task 5): the scene header shows where the open scene starts and how
// long the script is (F24), the binder footer the book's pages, the corkboard pages per card and
// group (F36). Note pages are left out (F7). A novel shows its words exactly as before.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import { TextSelection } from '@tiptap/pm/state';
import { addScene, findEditor, freshStore, openApp } from './testing';
import { bookHref } from './router';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
beforeEach(async () => {
  store = await freshStore();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** `n` action rows in one paragraph. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => `Row ${i + 1}.`).join('\n');
const header = () => document.querySelector<HTMLElement>('.scene-header')!;
const binderTotal = () => document.querySelector<HTMLElement>('.binder-total')!;

async function screenplay() {
  const pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  const chapter = await store.createFolder(pid, null, 'Opening', 'chapter');
  const a = await addScene(store, pid, chapter, 'Dock', `INT. DOCK - NIGHT\n\n${rows(60)}`);
  const b = await addScene(store, pid, chapter, 'Office', 'INT. OFFICE - DAY\n\nMara waits.');
  const note = await store.createScene(pid, null, 'Ideas', 'note');
  await store.writeScene(pid, note, rows(300)); // a note page: never counted
  return { pid, a, b, note: note.id };
}

describe('screenplay page counts', () => {
  it('the scene header shows the open scene’s first page and the script’s length, not words', async () => {
    const { pid, b } = await screenplay();
    openApp(bookHref(pid, b));
    await findEditor();
    expect(await within(header()).findByText('Page 2 of 2 · about 2 minutes')).toBeVisible();
    expect(header().textContent).not.toMatch(/word/);
  });

  it('the binder footer shows the book’s pages; a note page adds none', async () => {
    const { pid, a } = await screenplay();
    openApp(bookHref(pid, a));
    await findEditor();
    await within(header()).findByText('Page 1 of 2 · about 2 minutes');
    expect(binderTotal().textContent).toBe('2 pages');
  });

  it('a note page shows its words and no page status', async () => {
    const { pid, note } = await screenplay();
    openApp(bookHref(pid, note));
    await findEditor('Note page text');
    expect(await within(header()).findByText('600 words')).toBeVisible();
    expect(header().textContent).not.toMatch(/Page \d/);
    expect(binderTotal().textContent).toBe('2 pages');
  });

  it('typing a long line moves the count after a pause, from the unsaved text', async () => {
    const { pid, a } = await screenplay();
    openApp(bookHref(pid, a));
    const { editor } = await findEditor();
    await within(header()).findByText('Page 1 of 2 · about 2 minutes');
    act(() => {
      const end = editor.state.doc.content.size - 1;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)).insertText(' word'.repeat(800)));
    });
    expect(await within(header()).findByText('Page 1 of 3 · about 3 minutes', {}, { timeout: 3000 })).toBeVisible();
    expect(binderTotal().textContent).toBe('3 pages');
  });

  it('the corkboard shows pages per card and per group in place of words (F36)', async () => {
    const { pid } = await screenplay();
    openApp(`#/p/${pid}/corkboard`);
    const group = await screen.findByRole('region', { name: /Opening/ });
    expect(await within(group).findByText(/· 2 scenes · 1 page$/)).toBeVisible();
    const cards = within(group).getAllByRole('listitem');
    expect(cards.map((c) => c.querySelector('.cork-meta')!.textContent)).toEqual(['1 page', 'under 1 page']);
    expect(group.textContent).not.toMatch(/word/);
  });

  it('the corkboard’s hint speaks of the script, not the manuscript', async () => {
    const { pid } = await screenplay();
    openApp(`#/p/${pid}/corkboard`);
    expect(await screen.findByText('Drag a card to move its scene in the script.')).toBeVisible();
  });
});

describe('a novel’s counts are unchanged', () => {
  it('shows words in the scene header and the binder footer, and no pages', async () => {
    const pid = (await store.createProject('The Salt Road', 'novel')).id;
    const id = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    openApp(bookHref(pid, id));
    await findEditor();
    expect(await within(header()).findByText('3 words')).toBeVisible();
    expect(binderTotal().textContent).toBe('3 words');
    expect(header().textContent).not.toMatch(/page|minute/i);
  });
});
