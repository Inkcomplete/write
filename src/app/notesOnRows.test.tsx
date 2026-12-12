// Notes on binder rows and story bible entries (Task 8): the number of open notes on each row and in
// its name, `Add a note…` and `See its notes` in the row menus, the story bible rows' own menu,
// `?row=` and a folder note's Go to. Adding a note from a row writes one file under notes/ only.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { bookHref, notesHref, rowHref } from './router';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget } from '../notes/types';

let store: ProjectStore;
let pid: string;
let ferry: string;
let mara: string;
let ideas: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await store.updateBinder(pid, (b) => [
    ...b,
    {
      id: 'ch1',
      type: 'folder',
      title: 'The Storm',
      level: 'chapter',
      children: [{ id: 'sec1', type: 'folder', title: 'Landfall', level: 'section', children: [] }],
    },
  ]);
  ferry = await addScene(store, pid, 'ch1', 'Night ferry', 'The lamp was dark.');
  ideas = (await store.createScene(pid, null, 'Ideas', 'note')).id;
  mara = (await store.createBibleEntry(pid, 'character', 'Mara')).id;
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
});

let t = 0;
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  t++;
  await store.addNoteEvent(pid, { source: 'writer', at: `2026-12-06T11:00:${String(t % 60).padStart(2, '0')}Z`, text: '', ...e });
  if (useNotes.getState().projectId === pid) await act(() => useNotes.getState().load(pid));
}
const noteOn = (id: string, target: NoteTarget, text = 'A thought') => put({ id, kind: 'note', note: id, target, on: '', text });

const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
async function openBook(hash = bookHref(pid)) {
  openApp(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
  await binder().findByRole('link', { name: /^Night ferry/ });
}
async function events(): Promise<NoteEvent[]> {
  return (await store.listNoteFiles(pid)).map((f) => parseNoteFile(f.path, f.text)!);
}
const others = async () => ({
  files: (await store.db.files.where('projectId').equals(pid).toArray()).filter((r) => !r.path.startsWith('notes/')),
  index: await store.db.sceneIndex.where('projectId').equals(pid).toArray(),
  project: await store.db.projects.get(pid),
});

describe('the number of open notes on a row', () => {
  it('a book without notes shows no number and no See its notes; names are the titles alone', async () => {
    await openBook();
    expect(document.querySelector('#binder .postit-count')).toBeNull();
    expect(binder().getByRole('link', { name: 'Night ferry' })).toBeVisible();
    expect(binder().getByRole('button', { name: 'The Storm' })).toBeVisible();
    expect(binder().getByRole('link', { name: 'Mara' })).toBeVisible();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for The Storm' }));
    expect(binder().getByRole('button', { name: 'Add a note…' })).toBeVisible();
    expect(binder().queryByRole('button', { name: 'See its notes' })).toBeNull();
  });

  it('counts open notes per row kind: a scene’s whole and word notes, a folder’s own, a note page’s, an entry’s', async () => {
    await noteOn('n1', { kind: 'scene', id: ferry });
    await noteOn('n2', { kind: 'scene', id: ferry, anchor: { quote: 'lamp', prefix: 'The ', suffix: ' was', start: 4 } });
    await noteOn('n3', { kind: 'folder', id: 'ch1' });
    await noteOn('n4', { kind: 'folder', id: 'sec1' });
    await noteOn('n5', { kind: 'scene', id: ideas });
    await noteOn('n6', { kind: 'entry', id: mara });
    await noteOn('n7', { kind: 'entry', id: mara, anchor: { quote: 'x', prefix: '', suffix: '', start: 0 } });
    await noteOn('n8', { kind: 'cell', scene: ferry, line: 'nope' }); // not the scene's row
    await openBook();
    expect(await binder().findByRole('link', { name: 'Night ferry, 2 notes' })).toBeVisible();
    // The chapter's number is its own note only, not the ones inside it.
    expect(binder().getByRole('button', { name: 'The Storm, 1 note' })).toBeVisible();
    expect(binder().getByRole('button', { name: /^Landfall\s?Section, 1 note$/ })).toBeVisible();
    expect(binder().getByRole('link', { name: 'Sketchpad Ideas, 1 note' })).toBeVisible();
    expect(binder().getByRole('link', { name: 'Mara, 2 notes' })).toBeVisible();
    // The number is seen; the words are heard.
    const badge = binder().getByRole('link', { name: 'Night ferry, 2 notes' }).querySelector('.postit-count')!;
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent('2');
  });

  it('follows the notes at once: added, resolved, trashed', async () => {
    await openBook();
    await noteOn('n1', { kind: 'scene', id: ferry });
    expect(await binder().findByRole('link', { name: 'Night ferry, 1 note' })).toBeVisible();
    await noteOn('n2', { kind: 'scene', id: ferry });
    expect(await binder().findByRole('link', { name: 'Night ferry, 2 notes' })).toBeVisible();
    await put({ id: 'r1', kind: 'resolve', note: 'n1' });
    expect(await binder().findByRole('link', { name: 'Night ferry, 1 note' })).toBeVisible();
    await put({ id: 't1', kind: 'trash', note: 'n2' });
    expect(await binder().findByRole('link', { name: 'Night ferry' })).toBeVisible();
    expect(document.querySelector('#binder .postit-count')).toBeNull();
  });
});

describe('the row menus', () => {
  it('Add a note… on a chapter writes one note on the folder, named as it is now; nothing else changes', async () => {
    await openBook();
    const before = await others();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for The Storm' }));
    await user.click(binder().getByRole('button', { name: 'Add a note…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(within(dialog).getByText('On The Storm')).toBeVisible();
    await user.type(within(dialog).getByLabelText('Note'), 'Too long a chapter?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Note added.');
    const [e] = await events();
    expect(e).toMatchObject({ kind: 'note', target: { kind: 'folder', id: 'ch1' }, on: 'Chapter 1: The Storm', text: 'Too long a chapter?' });
    expect(await others()).toEqual(before);
    expect(await binder().findByRole('button', { name: 'The Storm, 1 note' })).toBeVisible();
    // Focus is back on the row's ⋯ button.
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for The Storm' })).toHaveFocus());
  });

  it('Add a note… on a scene and on a note page are notes on the whole of it', async () => {
    await openBook();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for Night ferry' }));
    await user.click(binder().getByRole('button', { name: 'Add a note…' }));
    let dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(within(dialog).getByText('On scene 1.2 Night ferry')).toBeVisible();
    await user.type(within(dialog).getByLabelText('Note'), 'Shorter');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(binder().getByRole('button', { name: 'Actions for Ideas' }));
    await user.click(binder().getByRole('button', { name: 'Add a note…' }));
    dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(within(dialog).getByText('On the sketchpad “Ideas”')).toBeVisible();
    await user.type(within(dialog).getByLabelText('Note'), 'Use this');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect((await events()).map((e) => [e.target, e.on])).toEqual(
      expect.arrayContaining([
        [{ kind: 'scene', id: ferry }, '1.2 Night ferry'],
        [{ kind: 'scene', id: ideas }, 'Ideas'],
      ]),
    );
  });

  it('See its notes opens Procrastinote showing only that row’s notes', async () => {
    await noteOn('n1', { kind: 'folder', id: 'ch1' }, 'On the chapter');
    await noteOn('n2', { kind: 'scene', id: ferry }, 'On the scene');
    await openBook();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for The Storm' }));
    await user.click(binder().getByRole('button', { name: 'See its notes' }));
    expect(location.hash).toBe(notesHref(pid, { target: 'folder:ch1' }));
    expect(await screen.findByText('Only the notes on The Storm.')).toBeVisible();
    expect(screen.getByText('On the chapter')).toBeVisible();
    expect(screen.queryByText('On the scene')).toBeNull();
  });

  it('the binder menu items are reached with Tab, as the row menu’s others', async () => {
    await noteOn('n1', { kind: 'scene', id: ferry });
    await openBook();
    const user = userEvent.setup();
    binder().getByRole('button', { name: 'Actions for Night ferry' }).focus();
    await user.keyboard('{Enter}');
    const reached: string[] = [];
    for (let i = 0; i < 12 && !reached.includes('Move to trash'); i++) {
      await user.tab();
      reached.push(document.activeElement?.textContent ?? '');
    }
    expect(reached).toEqual(expect.arrayContaining(['Add a note…', 'See its notes', 'Move to trash']));
    expect(reached.indexOf('Add a note…')).toBeLessThan(reached.indexOf('See its notes'));
  });
});

describe('story bible rows', () => {
  it('have an Actions button whose menu is stepped with arrows; Add a note… writes an entry note', async () => {
    await openBook();
    const before = await others();
    const user = userEvent.setup();
    const actions = binder().getByRole('button', { name: 'Actions for Mara' });
    expect(actions).toHaveAttribute('aria-expanded', 'false');
    await user.click(actions);
    const menu = binder().getByRole('group', { name: 'Actions for Mara' });
    expect(within(menu).getByRole('button', { name: 'Add a note…' })).toHaveFocus();
    expect(within(menu).queryByRole('button', { name: 'See its notes' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(binder().queryByRole('group', { name: 'Actions for Mara' })).toBeNull();
    expect(actions).toHaveFocus();

    await user.keyboard('{Enter}');
    await user.click(within(binder().getByRole('group', { name: 'Actions for Mara' })).getByRole('button', { name: 'Add a note…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a note' });
    expect(within(dialog).getByText('On the story bible entry “Mara”')).toBeVisible();
    await user.type(within(dialog).getByLabelText('Note'), 'Older?');
    await user.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await events())[0]).toMatchObject({ target: { kind: 'entry', id: mara }, on: 'Mara', text: 'Older?' });
    expect(await others()).toEqual(before);
    expect(await binder().findByRole('link', { name: 'Mara, 1 note' })).toBeVisible();
    await waitFor(() => expect(binder().getByRole('button', { name: 'Actions for Mara' })).toHaveFocus());

    // With a note, See its notes follows Add a note…, one arrow away.
    await user.keyboard('{Enter}');
    const again = binder().getByRole('group', { name: 'Actions for Mara' });
    expect(within(again).getByRole('button', { name: 'Add a note…' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(again).getByRole('button', { name: 'See its notes' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(location.hash).toBe(notesHref(pid, { target: `entry:${mara}` }));
    expect(await screen.findByText('Only the notes on the story bible entry “Mara”.')).toBeVisible();
  });
});

describe('?row= and a folder note’s Go to', () => {
  it('?row= focuses the row', async () => {
    await openBook(rowHref(pid, 'sec1'));
    await waitFor(() => expect(binder().getByRole('button', { name: /^Landfall\s?Section$/ })).toHaveFocus());
  });

  it('Go to on a chapter note in Procrastinote lands on the chapter’s row', async () => {
    await noteOn('n1', { kind: 'folder', id: 'ch1' }, 'Rename it');
    openApp(notesHref(pid));
    const user = userEvent.setup();
    const postIt = await screen.findByRole('article', { name: 'Note on The Storm' });
    await user.click(postIt);
    await user.click(within(postIt).getByRole('button', { name: 'Go to: On The Storm' }));
    expect(location.hash).toBe(rowHref(pid, 'ch1'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'The Storm, 1 note' })).toHaveFocus());
  });

  it('a chapter moved to the trash keeps its notes: listed as no longer in the book', async () => {
    await put({ id: 'n1', kind: 'note', note: 'n1', target: { kind: 'folder', id: 'sec1' }, on: 'Section 1.1: Landfall', text: 'Cut this?' });
    await openBook();
    const user = userEvent.setup();
    await user.click(binder().getByRole('button', { name: 'Actions for Landfall' }));
    await user.click(binder().getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(binder().queryByRole('button', { name: /^Landfall/ })).toBeNull());
    expect(await store.listNoteFiles(pid)).toHaveLength(1);
    cleanup();
    openApp(notesHref(pid));
    const postIt = await screen.findByRole('article', { name: /Note on/ });
    expect(postIt).toHaveTextContent('The chapter or section this note was on is no longer in the book.');
    expect(postIt).toHaveTextContent('It was on: Section 1.1: Landfall');
  });
});
