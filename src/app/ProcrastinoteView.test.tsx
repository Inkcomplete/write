// The Procrastinote page in the open book (Task 7b): its heading, summary and filters (in the
// address, so they survive a reload and Back), the groups in book order, loose notes, note pages,
// the trash and Restore, Make it a loose note, Go to, the unreadable count and the empty states.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addScene, freshStore, openApp } from './testing';
import { flushPendingSave } from './autosave';
import { notesHref } from './router';
import { useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { makeAnchor } from '../notes/anchor';
import type { ProjectStore } from '../store/projectStore';
import type { NoteEvent, NoteTarget } from '../notes/types';

let store: ProjectStore;
let pid: string;
let chapter: string;
let ferry: string;
let page: string;

const BODY = 'The lamp was dark.\n\nShe counted the boats.';

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  await store.updateBinder(pid, (b) => [...b, { id: 'ch1', type: 'folder', title: 'The Storm', level: 'chapter', children: [] }]);
  chapter = 'ch1';
  ferry = await addScene(store, pid, chapter, 'Night ferry', BODY);
  const p = await store.createScene(pid, null, 'Ideas', 'note');
  await store.writeScene(pid, p, 'Make the keeper older. ' + 'And more. '.repeat(30));
  page = p.id;
});

afterEach(async () => {
  cleanup();
  await flushPendingSave();
});

let t = 0;
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  t++;
  await store.addNoteEvent(pid, { source: 'writer', at: `2026-12-06T10:${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}Z`, text: '', ...e });
  if (useNotes.getState().projectId === pid) await act(() => useNotes.getState().load(pid));
}
const noteOn = (id: string, target: NoteTarget | null, text: string, on = '') => put({ id, kind: 'note', note: id, target, on, text });
const onWords = (quote: string): NoteTarget => {
  const plain = 'The lamp was dark.\nShe counted the boats.';
  const at = plain.indexOf(quote);
  return { kind: 'scene', id: ferry, anchor: makeAnchor(plain, at, at + quote.length) };
};

async function events(): Promise<NoteEvent[]> {
  return (await store.listNoteFiles(pid)).map((f) => parseNoteFile(f.path, f.text)!);
}

async function openNotes(f: Parameters<typeof notesHref>[1] = {}) {
  openApp(notesHref(pid, f));
  return screen.findByRole('heading', { level: 2, name: 'Procrastinote notes' });
}

const select = (name: string) => screen.getByRole('combobox', { name });

describe('the page', () => {
  it('is headed “Procrastinote · notes” (h2, as the other views), with its tagline, summary and filters', async () => {
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    const h = await openNotes();
    expect(h).toHaveTextContent('Procrastinote · notes');
    expect(h.nextElementSibling).toHaveTextContent('Feels like work. Isn’t writing.');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1); // the book's title in the top bar
    expect(await screen.findByText('1 open · 0 resolved · 1 sketchpad')).toBeVisible();
    expect(within(select('Show')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Open', 'Resolved', 'In the trash', 'Everything']);
    expect(within(select('On')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Anything',
      'Scenes',
      'Chapters and sections',
      'Story bible',
      'Storylines',
      'Loose notes',
      'Sketchpads',
      'No longer in the book',
    ]);
    expect(within(select('Label')).getAllByRole('option')[0]).toHaveTextContent('Any label');
    expect(within(select('Label')).getAllByRole('option').length).toBeGreaterThan(1);
    expect(screen.getByRole('searchbox', { name: 'Search notes' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add a loose note' })).toBeVisible();
  });

  it('groups in book order, headings in a correct outline, a note page card with its first 140 characters', async () => {
    await noteOn('loose', null, 'A loose thought');
    await noteOn('a', onWords('lamp was dark'), 'Why dark?', '1.1 Night ferry');
    await noteOn('b', { kind: 'scene', id: page }, 'On the page');
    await openNotes();
    await screen.findByRole('article', { name: 'Note on “lamp was dark” in 1.1 Night ferry' });
    const headings = screen.getAllByRole('heading').filter((h) => h.closest('main'));
    expect(headings.map((h) => `${h.tagName}:${h.textContent}`)).toEqual([
      'H2:Procrastinote · notes',
      'H3:Loose notes',
      'H3:Chapter 1 · The Storm',
      'H3:Sketchpads',
    ]);
    const card = screen.getByRole('article', { name: 'Sketchpad: Ideas' });
    expect(card).toHaveTextContent('Sketchpad');
    // The page's text is read after the list is shown, so its excerpt arrives a moment later.
    await waitFor(() => expect(card.querySelector('.note-page-excerpt')?.textContent).toHaveLength(141));
    expect(within(card).getByRole('link', { name: 'Open: Ideas' })).toHaveAttribute('href', `#/p/${pid}/s/${page}`);
    // The page's notes sit under its card.
    expect(card.parentElement!.querySelector('[data-note-id="b"]')).not.toBeNull();
    expect(screen.getByRole('article', { name: 'Loose note' })).toHaveTextContent('A loose thought');
  });

  it('a filter goes into the address, and the list follows it; Back brings the last one back', async () => {
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    await put({ id: 'r', kind: 'note', note: 'r', target: onWords('the boats'), on: '', text: 'Done one' });
    await put({ id: 'r1', kind: 'resolve', note: 'r' });
    await openNotes();
    await screen.findByText('Why dark?');
    expect(screen.queryByText('Done one')).toBeNull();
    fireEvent.change(select('Show'), { target: { value: 'resolved' } });
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/notes?show=resolved`));
    expect(await screen.findByText('Done one')).toBeVisible();
    expect(screen.queryByText('Why dark?')).toBeNull();
    fireEvent.change(select('On'), { target: { value: 'pages' } });
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/notes?show=resolved&on=pages`));
    expect(await screen.findByText('No notes match.')).toBeVisible();
    await act(async () => {
      history.back();
      await new Promise((r) => setTimeout(r, 50));
    });
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/notes?show=resolved`));
    expect(await screen.findByText('Done one')).toBeVisible();
    // Nothing matching: Show all notes goes back to the defaults.
    fireEvent.change(select('On'), { target: { value: 'bible' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Show all notes' }));
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/notes`));
    expect(await screen.findByText('Why dark?')).toBeVisible();
  });

  it('search waits for a pause, then goes into the address; accents and case aside', async () => {
    await noteOn('a', onWords('lamp was dark'), 'Le café is shut');
    await noteOn('b', onWords('the boats'), 'Count again');
    await openNotes();
    await screen.findByText('Count again');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search notes' }), { target: { value: 'CAFE' } });
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/notes?q=CAFE`));
    await waitFor(() => expect(screen.queryByText('Count again')).toBeNull());
    expect(screen.getByText('Le café is shut')).toBeVisible();
  });

  it('filters survive a reload (they are read from the address)', async () => {
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    await noteOn('loose', null, 'Loose one');
    await openNotes({ on: 'loose' });
    expect(await screen.findByText('Loose one')).toBeVisible();
    expect(screen.queryByText('Why dark?')).toBeNull();
    expect(select('On')).toHaveValue('loose');
  });

  it('a target filter: its line and Show all notes', async () => {
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    await noteOn('loose', null, 'Loose one');
    await openNotes({ target: `scene:${ferry}` });
    expect(await screen.findByText('Only the notes on scene 1.1 Night ferry.')).toBeVisible();
    expect(screen.getByText('Why dark?')).toBeVisible();
    expect(screen.queryByText('Loose one')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all notes' }));
    expect(await screen.findByText('Loose one')).toBeVisible();
  });
});

describe('what the page does', () => {
  it('Add a loose note saves a note with no target and an empty on', async () => {
    const user = userEvent.setup();
    await openNotes();
    await user.click(await screen.findByRole('button', { name: 'Add a loose note' }));
    await user.type(screen.getByRole('textbox', { name: 'Loose note' }), 'Ring the harbour master');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByRole('article', { name: 'Loose note' })).toHaveTextContent('Ring the harbour master');
    const [e] = await events();
    expect(e).toMatchObject({ kind: 'note', target: null, on: '', text: 'Ring the harbour master' });
    expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Note added.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a loose note' })).toHaveFocus());
  });

  it('trashed notes only under In the trash, with Restore', async () => {
    const user = userEvent.setup();
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    await put({ id: 't1', kind: 'trash', note: 'a' });
    await openNotes();
    await screen.findByText('1 sketchpad', { exact: false });
    expect(screen.queryByText('Why dark?')).toBeNull();
    fireEvent.change(select('Show'), { target: { value: 'trash' } });
    const postIt = await screen.findByRole('article', { name: /^Note on “lamp was dark”/ });
    await user.click(postIt);
    await user.click(within(postIt).getByRole('button', { name: /^Restore: / }));
    await waitFor(() => expect(screen.queryByText('Why dark?')).toBeNull());
    expect((await events()).filter((e) => e.kind === 'restore')).toMatchObject([{ kind: 'restore', note: 'a' }]);
    fireEvent.change(select('Show'), { target: { value: 'open' } });
    expect(await screen.findByText('Why dark?')).toBeVisible();
  });

  // Step 11, preflight section E.
  describe('notes in the trash deleted for good', () => {
    const ONE = 'Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.';
    const ALL = 'Delete all 2 notes in the trash for good? Their replies go too. They are removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.';

    async function twoInTheTrash() {
      await noteOn('a', onWords('lamp was dark'), 'Why dark?');
      await put({ id: 'ra', kind: 'reply', note: 'a', text: 'Because of the storm.' });
      await put({ id: 't1', kind: 'trash', note: 'a' });
      await noteOn('b', null, 'Ring the harbour master');
      await put({ id: 't2', kind: 'trash', note: 'b' });
      await noteOn('c', null, 'Still open');
    }

    it('Delete for good is on a trashed note beside Restore, asks first, and removes the note and its replies', async () => {
      const user = userEvent.setup();
      await twoInTheTrash();
      await openNotes({ show: 'trash' });
      const postIt = await screen.findByRole('article', { name: /^Note on “lamp was dark”/ });
      await user.click(postIt);
      expect(within(postIt).getAllByRole('button').map((b) => b.textContent)).toEqual(['Restore', 'Delete for good']);
      await user.click(within(postIt).getByRole('button', { name: /^Delete for good: / }));
      const dialog = screen.getByRole('dialog', { name: ONE });
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      await user.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
      await waitFor(() => expect(screen.queryByText('Why dark?')).toBeNull());
      expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Deleted the note for good.');
      // Focus goes to the next post-it in the trash.
      await waitFor(() => expect(screen.getByRole('article', { name: 'Loose note' })).toHaveFocus());
      const left = await events();
      expect(left.map((e) => e.id).filter((id) => ['a', 'ra', 't1'].includes(id))).toEqual([]);
      expect(left.filter((e) => e.extra?.forGood === true)).toMatchObject([{ kind: 'trash', note: 'a' }]);
      // Nothing else went: the other trashed note and the open one.
      expect(left.map((e) => e.id).filter((id) => ['b', 't2', 'c'].includes(id)).sort()).toEqual(['b', 'c', 't2']);
      // And it is in no other list either.
      fireEvent.change(select('Show'), { target: { value: 'all' } });
      await screen.findByText('Still open');
      expect(screen.queryByText('Why dark?')).toBeNull();
    });

    it('Delete all … is offered above the list under In the trash only, counts the notes in the trash, and asks first', async () => {
      const user = userEvent.setup();
      await twoInTheTrash();
      await openNotes();
      await screen.findByText('Still open');
      expect(screen.queryByRole('button', { name: /in the trash for good/ })).toBeNull();
      fireEvent.change(select('Show'), { target: { value: 'trash' } });
      const all = await screen.findByRole('button', { name: 'Delete all 2 notes in the trash for good…' });
      // Above the list.
      expect(all.compareDocumentPosition(screen.getAllByRole('article')[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const count = (await events()).length;
      await user.click(all);
      const dialog = screen.getByRole('dialog', { name: ALL });
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(all).toHaveFocus());
      expect(await events()).toHaveLength(count);

      await user.click(all);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
      await waitFor(() => expect(screen.queryAllByRole('article')).toHaveLength(0));
      expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Deleted 2 notes for good.');
      expect(screen.queryByRole('button', { name: /in the trash for good/ })).toBeNull();
      await waitFor(() => expect(screen.getByText('No notes match.').closest('[data-postit-empty]')).toHaveFocus());
      const left = await events();
      expect(left.filter((e) => e.extra?.forGood !== true).map((e) => e.id)).toEqual(['c']);
      expect(left.filter((e) => e.extra?.forGood === true).map((e) => e.note).sort()).toEqual(['a', 'b']);
    });

    it('one note in the trash: “Delete the 1 note in the trash for good…”; a book stored in Google Drive is told about its bin', async () => {
      const user = userEvent.setup();
      await noteOn('b', null, 'Ring the harbour master');
      await put({ id: 't2', kind: 'trash', note: 'b' });
      await store.setBinding(pid, 'gdrive', { id: 'folder-1', title: 'The Salt Road' });
      await openNotes({ show: 'trash' });
      await user.click(await screen.findByRole('button', { name: 'Delete the 1 note in the trash for good…' }));
      const dialog = screen.getByRole('dialog', {
        name: 'Delete the 1 note in the trash for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.',
      });
      expect(dialog).toHaveTextContent('Google Drive keeps deleted files in its own bin for a while.');
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      // The same sentence in a single note's confirmation.
      const postIt = screen.getByRole('article', { name: 'Loose note' });
      await user.click(postIt);
      await user.click(within(postIt).getByRole('button', { name: /^Delete for good: / }));
      expect(screen.getByRole('dialog')).toHaveTextContent('Google Drive keeps deleted files in its own bin for a while.');
    });

    // Fix round 1 (review I2): a note restored on another device is seen by the sync before the deletion, and is kept.
    it('a note that is no longer in the trash when the deletion runs is not deleted, and the page says so', async () => {
      const user = userEvent.setup();
      await twoInTheTrash();
      await openNotes({ show: 'trash' });
      // The sync before the deletion brings a restore from another device.
      const real = store.deleteNoteForGood.bind(store);
      const spy = vi.spyOn(store, 'deleteNoteForGood').mockImplementation(async (projectId, noteId) => {
        await store.addNoteEvent(pid, { id: 'elsewhere1', kind: 'restore', note: 'a', source: 'writer', at: '2026-12-07T10:00:00Z', text: '' });
        return real(projectId, noteId);
      });
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const postIt = await screen.findByRole('article', { name: /^Note on “lamp was dark”/ });
      await user.click(postIt);
      await user.click(within(postIt).getByRole('button', { name: /^Delete for good: / }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
      const SAID = 'This note is no longer in the trash, so it was not deleted.';
      expect(await screen.findByText(SAID, { selector: '.procrastinote-kept' })).toBeVisible();
      expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent(SAID);
      // It is out of the trash list, whole, and focus is on the next post-it there.
      await waitFor(() => expect(screen.queryByText('Why dark?')).toBeNull());
      await waitFor(() => expect(screen.getByRole('article', { name: 'Loose note' })).toHaveFocus());
      const left = await events();
      expect(left.some((e) => e.extra?.forGood === true)).toBe(false);
      expect(left.map((e) => e.id)).toEqual(expect.arrayContaining(['a', 'ra', 't1']));
      spy.mockRestore();
      // The sentence goes when the list is changed.
      fireEvent.change(select('Show'), { target: { value: 'open' } });
      expect(await screen.findByText('Why dark?')).toBeVisible();
      expect(screen.queryByText(SAID, { selector: '.procrastinote-kept' })).toBeNull();
    });

    it('Delete all … deletes only what is still in the trash, and says how many were not deleted', async () => {
      const user = userEvent.setup();
      await twoInTheTrash();
      await openNotes({ show: 'trash' });
      const real = store.deleteTrashedNotesForGood.bind(store);
      const spy = vi.spyOn(store, 'deleteTrashedNotesForGood').mockImplementation(async (projectId, only) => {
        await store.addNoteEvent(pid, { id: 'elsewhere2', kind: 'restore', note: 'b', source: 'writer', at: '2026-12-07T10:00:00Z', text: '' });
        return real(projectId, only);
      });
      await user.click(await screen.findByRole('button', { name: 'Delete all 2 notes in the trash for good…' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
      const SAID = 'Deleted the note for good. 1 note is no longer in the trash and was not deleted.';
      expect(await screen.findByText(SAID, { selector: '.procrastinote-kept' })).toBeVisible();
      expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent(SAID);
      const left = await events();
      expect(left.filter((e) => e.extra?.forGood === true).map((e) => e.note)).toEqual(['a']);
      expect(left.map((e) => e.id)).toEqual(expect.arrayContaining(['b', 't2']));

      // Every one of them restored meanwhile: nothing is deleted.
      spy.mockRestore();
      await put({ id: 't4', kind: 'trash', note: 'b', at: '2026-12-07T12:00:00Z' });
      vi.spyOn(store, 'deleteTrashedNotesForGood').mockImplementation(async (projectId, only) => {
        await store.addNoteEvent(pid, { id: 'elsewhere3', kind: 'restore', note: 'b', source: 'writer', at: '2026-12-08T10:00:00Z', text: '' });
        return real(projectId, only);
      });
      await user.click(await screen.findByRole('button', { name: 'Delete the 1 note in the trash for good…' }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
      const NONE = 'Nothing was deleted: the note is no longer in the trash.';
      expect(await screen.findByText(NONE, { selector: '.procrastinote-kept' })).toBeVisible();
      expect((await events()).filter((e) => e.extra?.forGood === true)).toHaveLength(1);
      vi.restoreAllMocks();
    });

    // Fix round 2 (re-review N1, N3).
    it('Delete all … deletes only the notes it asked about: one restored and one newly in the trash meanwhile both stay, and the sentence is true', async () => {
      const user = userEvent.setup();
      await twoInTheTrash();
      await openNotes({ show: 'trash' });
      const real = store.deleteTrashedNotesForGood.bind(store);
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      vi.spyOn(store, 'deleteTrashedNotesForGood').mockImplementation(async (projectId, only) => {
        // What the sync before the deletion brought: b restored elsewhere, c moved to the trash elsewhere.
        await store.addNoteEvent(pid, { id: 'elsewhere4', kind: 'restore', note: 'b', source: 'writer', at: '2026-12-07T10:00:00Z', text: '' });
        await store.addNoteEvent(pid, { id: 'elsewhere5', kind: 'trash', note: 'c', source: 'writer', at: '2026-12-07T10:00:00Z', text: '' });
        await held;
        return real(projectId, only);
      });
      const all = await screen.findByRole('button', { name: 'Delete all 2 notes in the trash for good…' });
      await user.click(all);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
      // While it runs it says so, and the button cannot be pressed again.
      await waitFor(() => expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Deleting…'));
      const busy = screen.getByRole('button', { name: 'Deleting…' });
      expect(busy).toHaveAttribute('aria-disabled', 'true');
      await user.click(busy);
      expect(screen.queryByRole('dialog')).toBeNull();
      release();
      const SAID = 'Deleted the note for good. 1 note is no longer in the trash and was not deleted.';
      expect(await screen.findByText(SAID, { selector: '.procrastinote-kept' })).toBeVisible();
      const left = await events();
      expect(left.filter((e) => e.extra?.forGood === true).map((e) => e.note)).toEqual(['a']);
      expect(left.map((e) => e.id)).toEqual(expect.arrayContaining(['b', 't2', 'c', 'elsewhere5']));
      // The note that came into the trash meanwhile is still there, with the button for it.
      expect(await screen.findByText('Still open')).toBeVisible();
      expect(await screen.findByRole('button', { name: 'Delete the 1 note in the trash for good…' })).toBeVisible();
      vi.restoreAllMocks();
    });

    it('a note that comes into the trash while the question is open is not in the question and is not deleted', async () => {
      const user = userEvent.setup();
      await twoInTheTrash();
      await openNotes({ show: 'trash' });
      await user.click(await screen.findByRole('button', { name: 'Delete all 2 notes in the trash for good…' }));
      await put({ id: 't9', kind: 'trash', note: 'c' });
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAccessibleName(expect.stringMatching(/^Delete all 2 notes in the trash for good\?/));
      await user.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
      await waitFor(() => expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Deleted 2 notes for good.'));
      const left = await events();
      expect(left.filter((e) => e.extra?.forGood === true).map((e) => e.note).sort()).toEqual(['a', 'b']);
      expect(left.map((e) => e.id)).toEqual(expect.arrayContaining(['c', 't9']));
    });

    it('a reply in the trash has no button of its own: it goes with its note', async () => {
      const user = userEvent.setup();
      await noteOn('c', null, 'Still open');
      await put({ id: 'rc', kind: 'reply', note: 'c', text: 'A trashed reply' });
      await put({ id: 't3', kind: 'trash', note: 'c', about: 'rc' });
      await openNotes({ show: 'trash' });
      expect(await screen.findByText('No notes match.')).toBeVisible();
      expect(screen.queryByRole('button', { name: /for good/ })).toBeNull();
      fireEvent.change(select('Show'), { target: { value: 'open' } });
      const postIt = await screen.findByRole('article', { name: 'Loose note' });
      await user.click(postIt);
      expect(within(postIt).queryByRole('button', { name: /for good/ })).toBeNull();
    });
  });

  it('a note whose scene is gone is under No longer in the book; Make it a loose note writes one attach to null', async () => {
    const user = userEvent.setup();
    await noteOn('g', { kind: 'scene', id: 'nowhere' }, 'Orphaned', '3.2 Old scene');
    await openNotes();
    expect(await screen.findByRole('heading', { name: 'No longer in the book' })).toBeVisible();
    const postIt = screen.getByRole('article', { name: /^Note on / });
    expect(postIt).toHaveTextContent('The scene this note was on is no longer in the book.');
    expect(postIt).toHaveTextContent('It was on: 3.2 Old scene');
    await user.click(postIt);
    const before = (await events()).length;
    await user.click(within(postIt).getByRole('button', { name: /^Make it a loose note: / }));
    await waitFor(async () => expect((await events()).length).toBe(before + 1));
    expect((await events()).filter((e) => e.kind === 'attach')).toMatchObject([{ kind: 'attach', note: 'g', target: null, on: '' }]);
    expect(await screen.findByRole('heading', { name: 'Loose notes' })).toBeVisible();
  });

  it('a reply whose note is missing is listed as a loose note, with Edit and Move to trash only', async () => {
    const user = userEvent.setup();
    await put({ id: 'rx', kind: 'reply', note: 'missing', text: 'Lost reply' });
    await openNotes();
    const postIt = await screen.findByRole('article', { name: 'Loose note' });
    expect(postIt).toHaveTextContent('The note this reply belonged to is missing.');
    await user.click(postIt);
    expect(within(postIt).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Move to trash']);
  });

  it('Go to on a scene note opens the scene at the note', async () => {
    const user = userEvent.setup();
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    await openNotes();
    const postIt = await screen.findByRole('article', { name: /^Note on “lamp was dark”/ });
    await user.click(postIt);
    await user.click(within(postIt).getByRole('button', { name: /^Go to: / }));
    await waitFor(() => expect(location.hash).toBe(`#/p/${pid}/s/${ferry}?note=a`));
  });

  it('a note pulled from another device appears at once', async () => {
    await openNotes();
    await screen.findByText('Nothing to procrastinate on yet.', { exact: false }).catch(() => null);
    await noteOn('p', null, 'From the other laptop');
    expect(await screen.findByText('From the other laptop')).toBeVisible();
  });

  it('the unreadable count', async () => {
    await openNotes();
    await screen.findByText('0 open · 0 resolved · 1 sketchpad');
    act(() => useNotes.setState({ unreadable: 1 }));
    expect(screen.getByText('1 note file could not be read. It is kept as it is.')).toBeVisible();
    act(() => useNotes.setState({ unreadable: 3 }));
    expect(screen.getByText('3 note files could not be read. They are kept as they are.')).toBeVisible();
  });

  it('an empty book says so; with only trashed notes too', async () => {
    const other = (await store.createProject('Blank', 'novel')).id;
    openApp(notesHref(other));
    expect(await screen.findByText('Nothing to procrastinate on yet.')).toBeVisible();
    expect(screen.getByText('Add a loose note here, or select some words in a scene and choose Add a note.')).toBeVisible();
    expect(screen.getByText('0 open · 0 resolved · 0 sketchpads')).toBeVisible();
    expect(screen.queryByText('No notes match.')).toBeNull();
  });

  it('1,000 notes are listed quickly', async () => {
    await openNotes();
    await screen.findByText('0 open · 0 resolved · 1 sketchpad');
    const many = Array.from({ length: 1000 }, (_, i) => ({
      id: `m${i}`,
      text: `Note number ${i}`,
      source: 'writer' as const,
      at: '2026-12-06T10:00:00Z',
      leaves: [`m${i}`],
      others: [],
      trashed: false,
      target: i % 2 ? null : onWords('lamp was dark'),
      on: '',
      colour: 'yellow' as const,
      status: 'open' as const,
      replies: [],
      updated: '2026-12-06T10:00:00Z',
    }));
    const t0 = performance.now();
    act(() => useNotes.setState({ notes: many }));
    const took = performance.now() - t0;
    expect(document.querySelectorAll('article.postit')).toHaveLength(1000);
    // The plan's 150 ms is for a browser; jsdom is several times slower, so this guards the order of magnitude.
    expect(took).toBeLessThan(150 * 8);
  });

  it('keyboard: the button, the filters, the search, then each post-it and its actions in order', async () => {
    const user = userEvent.setup();
    await noteOn('a', onWords('lamp was dark'), 'Why dark?');
    await openNotes();
    await screen.findByText('Why dark?');
    screen.getByRole('button', { name: 'Add a loose note' }).focus();
    await user.tab();
    expect(select('Show')).toHaveFocus();
    await user.tab();
    expect(select('On')).toHaveFocus();
    await user.tab();
    expect(select('Label')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('searchbox', { name: 'Search notes' })).toHaveFocus();
    await user.tab();
    const postIt = screen.getByRole('article', { name: /^Note on “lamp was dark”/ });
    expect(postIt).toHaveFocus();
    const names: string[] = [];
    for (let i = 0; i < 7; i++) {
      await user.tab();
      names.push((document.activeElement as HTMLElement).textContent ?? '');
    }
    expect(names).toEqual(['Reply', 'Resolve', 'Edit', 'Colour', 'Attach to…', 'Move to trash', 'Go to']);
  });
});

describe('focus after a note leaves the list (final review I4)', () => {
  it('Resolve under Show: Open goes to the next post-it; the last one to the empty block', async () => {
    await noteOn('a1', null, 'First loose');
    await noteOn('b2', null, 'Second loose');
    await openNotes();
    const user = userEvent.setup();
    const articles = await screen.findAllByRole('article', { name: /^Loose note/ });
    expect(articles).toHaveLength(2);
    await user.click(articles[0]!);
    await user.click(within(articles[0]!).getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(screen.getAllByRole('article', { name: /^Loose note/ })).toHaveLength(1));
    const left = screen.getByRole('article', { name: /^Loose note/ });
    await waitFor(() => expect(left).toHaveFocus());
    await user.click(within(left).getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(screen.queryAllByRole('article', { name: /^Loose note/ })).toHaveLength(0));
    // The note page is still listed, so there is no empty block: focus goes to Add a loose note.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a loose note' })).toHaveFocus());
  });

  it('Move to trash on the only listed note leaves focus on the empty block, not the page', async () => {
    await noteOn('a1', null, 'Only loose');
    await openNotes();
    const user = userEvent.setup();
    const article = await screen.findByRole('article', { name: /^Loose note/ });
    await user.click(article);
    await user.click(within(article).getByRole('button', { name: /^Move to trash:/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.queryAllByRole('article', { name: /^Loose note/ })).toHaveLength(0));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a loose note' })).toHaveFocus());
  });

  it('with nothing else listed, the last note resolved leaves focus on No notes match', async () => {
    await noteOn('a1', null, 'Only loose');
    await openNotes({ on: 'loose' });
    const user = userEvent.setup();
    const article = await screen.findByRole('article', { name: /^Loose note/ });
    await user.click(article);
    await user.click(within(article).getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(screen.getByText('No notes match.').closest('[data-postit-empty]')).toHaveFocus());
  });
});
