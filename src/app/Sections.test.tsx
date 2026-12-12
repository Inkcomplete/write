import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, findEditor, freshStore, openApp, typeAtEnd } from './testing';
import { bookHref, notesHref } from './router';
import { flushPendingSave } from './autosave';
import { act } from '@testing-library/react';
import { moveNode } from '../project/binder';
import type { ProjectStore } from '../store/projectStore';
import type { BinderNode } from '../project/types';

let store: ProjectStore;
let pid: string;
let ch: string;
let s1: string;
let s2: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  ch = await store.createFolder(pid, null, 'The ferry', 'chapter');
  s1 = await addScene(store, pid, ch, 'Low water', 'The river dropped.');
  s2 = await addScene(store, pid, ch, 'High tide', 'It rose again.');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
type Folder = Extract<BinderNode, { type: 'folder' }>;
const chapter = async () => (await store.loadManifest(pid)).binder.find((n) => n.id === ch) as Folder;
async function openBook(hash = bookHref(pid)) {
  openApp(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
  await binder().findByRole('link', { name: /Low water/ });
}
async function openMenu(name: string) {
  const user = userEvent.setup();
  await user.click(binder().getByRole('button', { name: `Actions for ${name}` }));
  return user;
}
const menu = () => within(document.querySelector<HTMLElement>('.row-menu')!);
/** A section in the chapter holding s2, and a note page in the chapter. */
async function withSectionAndNote() {
  const sec = await store.createFolder(pid, ch, 'Storm', 'section');
  await store.updateBinder(pid, (b) => moveNode(b, s2, sec, 0));
  const note = await store.createScene(pid, ch, 'Plot ideas', 'note');
  await store.writeScene(pid, note, 'Ideas for the ending, nine words in all here, ok.');
  return { sec, note: note.id };
}

describe('sections in the binder', () => {
  it('Add section puts a section in the chosen chapter', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: /^The ferry/ }));
    await user.click(binder().getByRole('button', { name: 'Add section' }));
    await waitFor(async () => expect((await chapter()).children.at(-1)).toMatchObject({ type: 'folder', level: 'section', title: 'Untitled section' }));
    expect(await binder().findByRole('button', { name: /^Untitled section/ })).toBeVisible();
  });

  it('Add section with nothing chosen goes to the chapter of the open scene', async () => {
    await openBook(bookHref(pid, s1));
    await userEvent.setup().click(binder().getByRole('button', { name: 'Add section' }));
    await waitFor(async () => expect((await chapter()).children.at(-1)).toMatchObject({ level: 'section' }));
  });

  it('a chapter’s menu has Add section; a section’s menu does not', async () => {
    const { sec } = await withSectionAndNote();
    await openBook();
    const user = await openMenu('The ferry');
    await user.click(menu().getByRole('button', { name: 'Add section' }));
    await waitFor(async () => expect((await chapter()).children.filter((c) => c.type === 'folder')).toHaveLength(2));
    await openMenu('Storm');
    expect(menu().queryByRole('button', { name: 'Add section' })).toBeNull();
    expect(menu().getByRole('button', { name: 'Add sketchpad' })).toBeVisible();
    expect(sec).toBeTruthy();
  });

  it('a section’s menu has Add scene, above Add note page: the scene goes last in that section and opens', async () => {
    const { sec } = await withSectionAndNote();
    await openBook();
    const create = vi.spyOn(store, 'createScene');
    const user = userEvent.setup();
    // By keyboard, like the menu's other items.
    binder().getByRole('button', { name: 'Actions for Storm' }).focus();
    await user.keyboard('{Enter}');
    const items = menu().getAllByRole('button').map((b) => b.textContent);
    expect(items.indexOf('Add scene')).toBe(items.indexOf('Add sketchpad') - 1);
    menu().getByRole('button', { name: 'Add scene' }).focus();
    await user.keyboard('{Enter}');
    const link = await binder().findByRole('link', { name: /Untitled scene/ });
    await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'));
    await findEditor();
    // The same store path as Add scene above the binder: one createScene, into the section.
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0].slice(0, 2)).toEqual([pid, sec]);
    const section = (await chapter()).children.find((c) => c.id === sec) as Folder;
    expect(section.children.map((c) => c.id)).toEqual([s2, section.children.at(-1)!.id]);
    expect(section.children).toHaveLength(2);
    const added = section.children[1].id;
    expect((await store.readScene(pid, added)).meta.page).toBeUndefined();
    expect(document.querySelector('.row-menu')).toBeNull();
  });

  it('a scene moves into a section, and out again, by keyboard (Move into…)', async () => {
    const sec = await store.createFolder(pid, ch, 'Storm', 'section');
    await openBook();
    const user = userEvent.setup();
    binder().getByRole('button', { name: 'Actions for Low water' }).focus();
    await user.keyboard('{Enter}');
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    await user.click(within(binder().getByRole('group', { name: 'Move Low water into' })).getByRole('button', { name: 'Storm' }));
    await waitFor(async () => expect(((await chapter()).children.find((c) => c.id === sec) as Folder).children).toEqual([{ id: s1, type: 'scene' }]));
    expect(await binder().findByRole('button', { name: 'Actions for Low water' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.click(binder().getByRole('button', { name: 'Move into…' }));
    await user.click(within(binder().getByRole('group', { name: 'Move Low water into' })).getByRole('button', { name: 'The ferry' }));
    await waitFor(async () => expect(((await chapter()).children.find((c) => c.id === sec) as Folder).children).toEqual([]));
    expect((await chapter()).children.map((c) => c.id)).toContain(s1);
  });

  it('the scene header names the section: Chapter 1 · Section 1 · Scene 1', async () => {
    await withSectionAndNote();
    await openBook(bookHref(pid, s2));
    await findEditor();
    expect(await screen.findByText('Chapter 1 · Section 1.2 · Scene 1')).toBeVisible();
  });
});

describe('note pages in the binder', () => {
  it('Add note page at the top level makes “Untitled note” and opens it', async () => {
    await openBook();
    await userEvent.setup().click(binder().getByRole('button', { name: 'Add sketchpad' }));
    const link = await binder().findByRole('link', { name: 'Sketchpad Untitled sketchpad' });
    await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'));
    const m = await store.loadManifest(pid);
    expect(m.binder.at(-1)).toMatchObject({ type: 'scene' });
    const id = (m.binder.at(-1) as { id: string }).id;
    expect((await store.readScene(pid, id)).meta).toMatchObject({ page: 'note', title: 'Untitled sketchpad' });
    await findEditor('Sketchpad text');
  });

  it('a folder’s menu has Add note page, which adds it inside that folder', async () => {
    await openBook();
    const user = await openMenu('The ferry');
    await user.click(menu().getByRole('button', { name: 'Add sketchpad' }));
    await binder().findByRole('link', { name: 'Sketchpad Untitled sketchpad' });
    expect((await chapter()).children).toHaveLength(3);
  });

  it('is marked by a pencil and the words “Note page”, is not counted in the total, and Mark as complete is not offered', async () => {
    const { note } = await withSectionAndNote();
    await openBook();
    const link = binder().getByRole('link', { name: 'Sketchpad Plot ideas' });
    expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(within(link).getByText('Sketchpad')).toHaveClass('sr-only');
    // 3 + 3 words in the two scenes; the note’s nine are left out.
    expect(binder().getByText('6 words')).toBeVisible();
    await openMenu('Plot ideas');
    expect(binder().queryByRole('button', { name: 'Mark as complete' })).toBeNull();
    expect(binder().getByRole('button', { name: 'Labels…' })).toBeVisible();
    expect(binder().getByRole('button', { name: 'Turn into a scene' })).toBeVisible();
    expect(note).toBeTruthy();
  });

  it('Turn into a note page, and Turn into a scene, never change the text', async () => {
    await openBook();
    const user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Turn into a sketchpad' }));
    expect(await binder().findByRole('link', { name: 'Sketchpad Low water' })).toBeVisible();
    expect((await store.readScene(pid, s1)).body).toBe('The river dropped.');
    expect((await store.readScene(pid, s1)).meta.page).toBe('note');
    expect(binder().getByText('3 words')).toBeVisible(); // only High tide is left in the total
    await user.click(binder().getByRole('button', { name: 'Actions for Low water' }));
    await user.click(binder().getByRole('button', { name: 'Turn into a scene' }));
    expect(await binder().findByRole('link', { name: 'Low water' })).toBeVisible();
    expect((await store.readScene(pid, s1)).body).toBe('The river dropped.');
    expect('page' in (await store.readScene(pid, s1)).meta).toBe(false);
  });

  it('turning the open scene into a note page goes through its draft: words typed just before are kept', async () => {
    await openBook(bookHref(pid, s1));
    const { editor } = await findEditor();
    typeAtEnd(editor, ' Then it stopped.');
    expect(screen.queryByRole('heading', { name: 'Sketchpad' })).toBeNull(); // a scene's card
    const user = await openMenu('Low water');
    await user.click(binder().getByRole('button', { name: 'Turn into a sketchpad' }));
    expect(await screen.findByText('Not part of the book.')).toBeVisible();
    const again = await findEditor('Sketchpad text');
    typeAtEnd(again.editor, ' Quiet.');
    await act(() => flushPendingSave());
    const { meta, body } = await store.readScene(pid, s1);
    expect(body).toBe('The river dropped. Then it stopped. Quiet.');
    expect(meta.page).toBe('note');
  });

  it('an open note page shows “Note page” over the text and a card without status or complete', async () => {
    const { note } = await withSectionAndNote();
    await openBook(bookHref(pid, note));
    await findEditor('Sketchpad text');
    const card = within(screen.getByRole('complementary', { name: 'Inspector' }));
    // D14: the card names one page plainly; Procrastinote names the notes page it is listed on.
    const heading = card.getByRole('heading', { name: 'Sketchpad' });
    expect(heading).toHaveTextContent(/^Sketchpad$/);
    const plain = card.getByText('Not part of the book.');
    expect(plain).toBeVisible();
    expect(heading.nextElementSibling).toBe(plain);
    const listed = card.getByRole('link', { name: 'Listed in Procrastinote notes' });
    expect(listed).toHaveTextContent('Listed in Procrastinote · notes');
    expect(listed).toHaveAttribute('href', notesHref(pid, { on: 'pages' }));
    expect(plain.nextElementSibling).toBe(listed);
    // The dry line moved to the Procrastinote page.
    expect(card.queryByText('Feels like work. Isn’t writing.')).toBeNull();
    expect(card.queryByLabelText('Status')).toBeNull();
    expect(card.queryByRole('checkbox', { name: 'Complete' })).toBeNull();
    expect(card.getByLabelText('Sketchpad title')).toHaveValue('Plot ideas');
    expect(card.getByRole('group', { name: 'Labels' })).toBeVisible();
    const header = document.querySelector('.scene-header')!;
    expect(header).toHaveTextContent('Sketchpad');
    expect(header).not.toHaveTextContent('Scene 1');
  });

  it('a chapter whose scenes are all complete offers the hint even with a note page that is not', async () => {
    await withSectionAndNote();
    await store.setDone(pid, s1, true);
    await store.setDone(pid, s2, true);
    await openBook();
    expect(await binder().findByRole('button', { name: 'Mark chapter as complete' })).toBeVisible();
  });

  it('moving a folder to the trash counts note pages apart from scenes', async () => {
    await withSectionAndNote();
    await openBook();
    const user = await openMenu('The ferry');
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    expect(screen.getByText('Move “The ferry” and its 2 scenes and 1 sketchpad to trash?')).toBeVisible();
  });

  it('a folder with only note pages still asks before it goes to the trash', async () => {
    const empty = await store.createFolder(pid, null, 'Research', 'chapter');
    await store.createScene(pid, empty, 'Idea', 'note');
    await openBook();
    const user = await openMenu('Research');
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    expect(screen.getByText('Move “Research” and its 1 sketchpad to trash?')).toBeVisible();
  });
});

describe('sections and note pages on the corkboard and the plot grid', () => {
  it('cards in a section are numbered 1.2.1 and say which section; note pages are not cards', async () => {
    await withSectionAndNote();
    openApp(`#/p/${pid}/corkboard`);
    const heading = await screen.findByRole('heading', { name: /The ferry/ });
    expect(heading).toHaveTextContent('Chapter 1 · The ferry · 2 scenes · 6 words');
    const card = screen.getByRole('button', { name: 'High tide' }).closest('li')!;
    expect(within(card).getByText('1.2.1')).toBeVisible();
    expect(within(card).getByText('Section 1.2 · Storm')).toBeVisible();
    expect(within(screen.getByRole('button', { name: 'Low water' }).closest('li')!).getByText('1.1')).toBeVisible();
    expect(screen.queryByText('Plot ideas')).toBeNull();
  });

  it('plot grid rows are numbered with the section and leave note pages out', async () => {
    await withSectionAndNote();
    openApp(`#/p/${pid}/plot`);
    expect(await screen.findByRole('rowheader', { name: /High tide/ })).toHaveTextContent('1.2.1');
    expect(screen.getByRole('rowheader', { name: /Low water/ })).toHaveTextContent('1.1');
    expect(screen.queryByText('Plot ideas')).toBeNull();
  });
});

describe('Add section needs a chapter', () => {
  it('is off, with its reason, when nothing is chosen and no scene is open', async () => {
    await openBook();
    const add = binder().getByRole('button', { name: 'Add section' });
    expect(add).toBeDisabled();
    expect(binder().getByText('Choose a chapter first.')).toBeVisible();
    expect(add).toHaveAccessibleDescription('Choose a chapter first.');
    await userEvent.setup().click(binder().getByRole('button', { name: /^The ferry/ }));
    expect(add).toBeEnabled();
    expect(binder().queryByText('Choose a chapter first.')).toBeNull();
  });

  it('is off when an act is chosen, and never makes a top-level section', async () => {
    const act = await store.createFolder(pid, null, 'Part one', 'act');
    await openBook();
    await userEvent.setup().click(binder().getByRole('button', { name: /^Part one/ }));
    expect(binder().getByRole('button', { name: 'Add section' })).toBeDisabled();
    expect((await store.loadManifest(pid)).binder.some((n) => n.type === 'folder' && n.level === 'section')).toBe(false);
    expect(act).toBeTruthy();
  });

  it('goes into the chapter of the chosen section', async () => {
    const { sec } = await withSectionAndNote();
    await openBook();
    await userEvent.setup().click(binder().getByRole('button', { name: /^Storm/ }));
    await userEvent.setup().click(binder().getByRole('button', { name: 'Add section' }));
    await waitFor(async () => expect((await chapter()).children.filter((c) => c.type === 'folder')).toHaveLength(2));
    expect(sec).toBeTruthy();
  });

  it('from a chapter’s menu, moves focus to the new section’s row', async () => {
    await openBook();
    const user = await openMenu('The ferry');
    await user.click(menu().getByRole('button', { name: 'Add section' }));
    const row = await binder().findByRole('button', { name: /^Untitled section/ });
    await waitFor(() => expect(row).toHaveFocus());
  });
});

describe('a complete mark on a note page', () => {
  it('is not shown, not counted, and comes back when the page is a scene again', async () => {
    await store.setDone(pid, s1, true);
    await store.setPageKind(pid, s1, 'note');
    await store.setDone(pid, s2, true);
    await openBook();
    expect(binder().getByRole('link', { name: 'Sketchpad Low water' })).toBeVisible();
    expect(within(binder().getByRole('link', { name: 'Sketchpad Low water' })).queryByText('Complete')).toBeNull();
    // Only High tide counts, and it is complete: the chapter offers its mark.
    expect(await binder().findByRole('button', { name: 'Mark chapter as complete' })).toBeVisible();
    expect((await store.readScene(pid, s1)).meta.done).toBe(true); // data untouched
    const user = await openMenu('Low water');
    await user.click(menu().getByRole('button', { name: 'Turn into a scene' }));
    expect(await binder().findByRole('link', { name: 'Complete Low water' })).toBeVisible();
  });
});

describe('more behaviour of sections and note pages', () => {
  it('the assistant is off inside a note page: its tab acts as if no scene is open', async () => {
    const { note } = await withSectionAndNote();
    await openBook(bookHref(pid, note));
    await findEditor('Sketchpad text');
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Assistant' }));
    expect(await screen.findByText('Open a scene to ask about it.')).toBeVisible();
    cleanup();
    openApp(bookHref(pid, s1));
    await findEditor();
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Assistant' }));
    expect(screen.queryByText('Open a scene to ask about it.')).toBeNull();
  });

  it('a section whose scenes are all complete offers Mark section as complete', async () => {
    const { sec } = await withSectionAndNote();
    await store.setDone(pid, s2, true);
    await openBook();
    const hint = await binder().findByRole('button', { name: 'Mark section as complete' });
    await userEvent.setup().click(hint);
    await waitFor(async () => expect(((await chapter()).children.find((c) => c.id === sec) as Folder).done).toBe(true));
  });

  it('moving a note page that has words to the trash asks “Move this note page to the trash?”', async () => {
    const { note } = await withSectionAndNote();
    await openBook();
    const user = await openMenu('Plot ideas');
    await user.click(menu().getByRole('button', { name: 'Move to trash' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Move this sketchpad to the trash?')).toBeVisible();
    expect(within(dialog).getByText(/^“Plot ideas” has 10 words\./)).toBeVisible();
    expect(note).toBeTruthy();
  });
});
