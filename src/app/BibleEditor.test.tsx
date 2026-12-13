import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { flushPendingSave } from './ProjectView';
import { useProject } from './useProject';
import { addScene, freshStore, openApp as open, typeText } from './testing';
import { bookHref } from './router';
import type { ProjectStore } from '../store/projectStore';

let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = await freshStore();
  pid = (await store.createProject('The Salt Road', 'novel')).id;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openApp(hash: string) {
  open(hash);
  await screen.findByRole('navigation', { name: 'Binder' });
}
const binder = () => within(screen.getByRole('navigation', { name: 'Binder' }));
const inspector = () => within(screen.getByRole('complementary', { name: 'Inspector' }));
const entryEditor = async () => {
  const box = await screen.findByRole('textbox', { name: 'Entry text' });
  return { box, editor: (box as HTMLElement & { editor: Editor }).editor };
};
const journal = (id: string) => JSON.parse(localStorage.getItem(`inkcomplete:unsaved-bible:${pid}/${id}`) ?? 'null');

describe('Story bible in the binder', () => {
  it('shows a heading and an empty note when there are no entries', async () => {
    await openApp(bookHref(pid));
    const heading = await binder().findByRole('heading', { name: 'Sideworld story bible' });
    expect(heading).toHaveTextContent('Sideworld · story bible');
    expect(binder().getByText('In the beginning there was a map. The book came later. Much later.')).toBeVisible();
    const plain = binder().getByText('Nothing here yet. Add the people and places of your book.');
    expect(plain).toBeVisible();
    expect(binder().getByText('No sidequests yet. The main quest thanks you.').nextElementSibling).toBe(plain);
    for (const name of ['Characters', 'Places', 'Notes', 'Research']) {
      expect(binder().queryByRole('heading', { name })).toBeNull();
    }
  });

  it('groups entries under their type, hides empty groups, and links each entry', async () => {
    const mara = await store.createBibleEntry(pid, 'character', 'Mara');
    const keep = await store.createBibleEntry(pid, 'place', 'The Keep');
    const arc = await store.createBibleEntry(pid, 'character', 'Arno');
    await openApp(bookHref(pid));
    await binder().findByRole('heading', { name: 'Characters' });
    expect(binder().getByRole('heading', { name: 'Places' })).toBeVisible();
    expect(binder().queryByRole('heading', { name: 'Notes' })).toBeNull();
    expect(binder().queryByRole('heading', { name: 'Research' })).toBeNull();
    expect(binder().queryByText('Nothing here yet. Add the people and places of your book.')).toBeNull();
    expect(binder().queryByText('No sidequests yet. The main quest thanks you.')).toBeNull();
    expect(binder().getByText('In the beginning there was a map. The book came later. Much later.')).toBeVisible();
    expect(binder().getByRole('link', { name: 'Mara' })).toHaveAttribute('href', bookHref(pid, { bibleId: mara.id }));
    expect(binder().getByRole('link', { name: 'The Keep' })).toHaveAttribute('href', `#/p/${pid}/b/${keep.id}`);
    const group = binder().getByRole('heading', { name: 'Characters' }).parentElement!;
    expect([...group.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Arno', 'Mara']);
    expect(arc.id).toBeTruthy();
  });

  it('offers the four types, creates an entry and opens it with the title selected', async () => {
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    const add = await binder().findByRole('button', { name: 'Add to story bible' });
    expect(add).toHaveAttribute('aria-expanded', 'false');
    await user.click(add);
    expect(add).toHaveAttribute('aria-expanded', 'true');
    const items = within(document.getElementById(add.getAttribute('aria-controls')!)!).getAllByRole('button');
    expect(items.map((b) => b.textContent)).toEqual(['Character', 'Place', 'Note', 'Research']);
    await user.click(items[0]!);
    const title = await screen.findByLabelText('Title');
    expect(title).toHaveValue('Untitled character');
    await waitFor(() => expect(title).toHaveFocus());
    const input = title as HTMLInputElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Untitled character'.length]);
    expect(add).toHaveAttribute('aria-expanded', 'false');
    const [entry] = await store.bibleIndex(pid);
    expect(entry).toMatchObject({ title: 'Untitled character', type: 'character' });
    expect(location.hash).toBe(bookHref(pid, { bibleId: entry!.id }));
    expect(await binder().findByRole('link', { name: 'Untitled character' })).toHaveAttribute('aria-current', 'page');
  });

  it('creates each of the four types', async () => {
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    for (const [label, type] of [['Place', 'place'], ['Note', 'note'], ['Research', 'research']] as const) {
      await user.click(await binder().findByRole('button', { name: 'Add to story bible' }));
      await user.click(await screen.findByRole('button', { name: label }));
      await waitFor(async () => expect((await store.bibleIndex(pid)).map((e) => e.title)).toContain(`Untitled ${type}`));
      // The new entry opens; the next menu is asked for only once that has settled.
      await waitFor(() => expect(binder().getByRole('link', { name: `Untitled ${type}` })).toHaveAttribute('aria-current', 'page'));
    }
  });

  it('closes the menu with Escape and returns focus to its button', async () => {
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    const add = await binder().findByRole('button', { name: 'Add to story bible' });
    await user.click(add);
    await user.keyboard('{Escape}');
    expect(add).toHaveAttribute('aria-expanded', 'false');
    expect(add).toHaveFocus();
  });
});

describe('Story bible entry editor', () => {
  it('opens an entry from a direct link with its fields and text', async () => {
    const meta = await store.createBibleEntry(pid, 'place', 'The Keep');
    await store.writeBibleEntry(pid, { ...meta, aliases: ['the tower', 'Old Grey'] }, 'A cold place by the sea.');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    expect(await screen.findByLabelText('Title')).toHaveValue('The Keep');
    expect(screen.getByLabelText('Type')).toHaveValue('place');
    expect([...screen.getByLabelText('Type').querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Character',
      'Place',
      'Note',
      'Research',
    ]);
    expect(screen.getByLabelText('Also called')).toHaveValue('the tower, Old Grey');
    expect(screen.getByText('Other names used in the book, separated by commas.')).toBeVisible();
    const { box } = await entryEditor();
    expect(box).toHaveTextContent('A cold place by the sea.');
    expect(screen.queryByRole('textbox', { name: 'Scene text' })).toBeNull();
  });

  it('journals each keystroke at once and saves the entry', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { editor } = await entryEditor();
    typeText(editor, 'Keeps the lighthouse.');
    expect(journal(meta.id)).toMatchObject({ meta: { id: meta.id, title: 'Mara' }, body: 'Keeps the lighthouse.' });
    await waitFor(async () => expect((await store.readBibleEntry(pid, meta.id)).body).toBe('Keeps the lighthouse.'));
    await waitFor(() => expect(journal(meta.id)).toBeNull());
  });

  it('renames, retypes and sets aliases, and the binder follows', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const user = userEvent.setup();
    const title = await screen.findByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Mara Venn');
    await user.selectOptions(screen.getByLabelText('Type'), 'place');
    const also = screen.getByLabelText('Also called');
    await user.type(also, 'Mar, , the ferrywoman,');
    expect(also).toHaveValue('Mar, , the ferrywoman,'); // what is typed stays as typed
    await waitFor(async () =>
      expect(await store.readBibleEntry(pid, meta.id)).toMatchObject({
        meta: { title: 'Mara Venn', type: 'place', aliases: ['Mar', 'the ferrywoman'] },
      }),
    );
    expect(await binder().findByRole('link', { name: 'Mara Venn' })).toBeVisible();
    expect(binder().getByRole('heading', { name: 'Places' })).toBeVisible();
    expect(binder().queryByRole('heading', { name: 'Characters' })).toBeNull();
  });

  it('keeps unsaved words when switching to a scene and back, and does not mix the two', async () => {
    const scene = await addScene(store, pid, null, 'Low water', 'The river dropped.');
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { editor } = await entryEditor();
    typeText(editor, 'Quiet.');
    const user = userEvent.setup();
    await user.click(await binder().findByRole('link', { name: 'Low water' }));
    const sceneBox = await screen.findByRole('textbox', { name: 'Scene text' });
    expect(sceneBox).toHaveTextContent('The river dropped.');
    expect(screen.queryByLabelText('Title')).toBeNull();
    await user.click(binder().getByRole('link', { name: 'Mara' }));
    expect(await screen.findByLabelText('Title')).toHaveValue('Mara');
    expect((await entryEditor()).box).toHaveTextContent('Quiet.');
    expect((await store.readScene(pid, scene)).body).toBe('The river dropped.');
    await waitFor(async () => expect((await store.readBibleEntry(pid, meta.id)).body).toBe('Quiet.'));
  });

  it('has no scene card and no fixes or notes for an entry; the assistant tab stays', async () => {
    const meta = await store.createBibleEntry(pid, 'note', 'Tides');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    await entryEditor();
    expect(inspector().getByText('Story bible entries have no scene card.')).toBeVisible();
    expect(inspector().queryByLabelText('Scene title')).toBeNull();
    expect(inspector().getByRole('tab', { name: 'Assistant' })).toBeVisible();
  });

  it('moves an entry to the trash after asking, then selects nothing', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { editor } = await entryEditor();
    typeText(editor, 'Last words.');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Move to trash' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move “Mara” to the trash?' });
    await user.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(location.hash).toBe(bookHref(pid)));
    expect(await binder().findByText('Nothing here yet. Add the people and places of your book.')).toBeVisible();
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(await store.bibleIndex(pid)).toEqual([]);
    // The newest words went to the trash with it.
    const trashed = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trashed.some((f) => f.text.includes('Last words.'))).toBe(true);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to story bible' })).toHaveFocus());
  });

  it('a failed save keeps the entry and its words: Move to trash does nothing until the save lands', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { editor } = await entryEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'writeBibleEntry').mockRejectedValue(new Error('quota'));
    typeText(editor, 'Newest words.');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your last changes on this device.');
    expect(await store.bibleIndex(pid)).toHaveLength(1);
    expect(location.hash).toBe(bookHref(pid, { bibleId: meta.id }));
    expect((await entryEditor()).box).toHaveTextContent('Newest words.');
    write.mockRestore(); // the save recovers: the next flush writes the words
    await act(() => flushPendingSave());
    expect((await store.readBibleEntry(pid, meta.id)).body).toBe('Newest words.');
    const trashed = (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/'));
    expect(trashed).toEqual([]);
  });

  it('Cancel leaves the entry as it was', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move to trash' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await store.bibleIndex(pid)).toHaveLength(1);
    expect(screen.getByLabelText('Title')).toBeVisible();
  });



  const GONE = 'This entry is not here any more. Choose another from the binder.';

  it('a link to an entry that is gone says so, with no error', async () => {
    await openApp(bookHref(pid, { bibleId: 'nope' }));
    expect(await screen.findByText(GONE)).toBeVisible();
    expect(screen.queryByLabelText('Title', { exact: true })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing about a missing entry while a real one is still loading', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    const real = store.readBibleEntry.bind(store);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'readBibleEntry').mockImplementation(async (...args) => {
      await held;
      return real(...args);
    });
    // Watch every change to the page from the first one: the sentence must never appear.
    let seen = false;
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes(GONE)) seen = true;
    });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    await openApp(bookHref(pid, { bibleId: meta.id }));
    // The open attempt is under way: no sentence, no editor.
    await waitFor(() => expect(store.readBibleEntry).toHaveBeenCalled());
    expect(screen.queryByText(GONE)).toBeNull();
    expect(document.querySelector('.empty-note')).toBeNull();
    release();
    expect(await screen.findByLabelText('Title', { exact: true })).toHaveValue('Mara');
    expect(screen.queryByText(GONE)).toBeNull();
    watch.disconnect();
    expect(seen).toBe(false);
  });

  it('says so when sync removes the open entry, and the Write tab no longer links to it', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    await screen.findByLabelText('Title', { exact: true });
    expect(screen.getByRole('link', { name: 'Write' })).toHaveAttribute('href', bookHref(pid, { bibleId: meta.id }));
    act(() => useProject.getState().closeBibleEntry(pid, meta.id));
    expect(await screen.findByText(GONE)).toBeVisible();
    expect(screen.queryByLabelText('Title', { exact: true })).toBeNull();
    await waitFor(() => expect(screen.getByRole('link', { name: 'Write' })).toHaveAttribute('href', bookHref(pid)));
  });

  it('switches from one entry to another without mixing or losing unsaved words', async () => {
    const mara = await store.createBibleEntry(pid, 'character', 'Mara');
    const keep = await store.createBibleEntry(pid, 'place', 'The Keep');
    await openApp(bookHref(pid, { bibleId: mara.id }));
    const { editor } = await entryEditor();
    typeText(editor, 'Quiet.');
    const user = userEvent.setup();
    await user.click(binder().getByRole('link', { name: 'The Keep' }));
    await waitFor(() => expect(screen.getByLabelText('Title', { exact: true })).toHaveValue('The Keep'));
    expect((await entryEditor()).box).not.toHaveTextContent('Quiet.');
    typeText((await entryEditor()).editor, 'Cold.');
    await user.click(binder().getByRole('link', { name: 'Mara' }));
    await waitFor(() => expect(screen.getByLabelText('Title', { exact: true })).toHaveValue('Mara'));
    expect((await entryEditor()).box).toHaveTextContent('Quiet.');
    await waitFor(async () => {
      expect((await store.readBibleEntry(pid, mara.id)).body).toBe('Quiet.');
      expect((await store.readBibleEntry(pid, keep.id)).body).toBe('Cold.');
    });
  });

  it('has no fixes, continuations or notes in an entry', async () => {
    const meta = await store.createBibleEntry(pid, 'note', 'Tides');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { editor } = await entryEditor();
    const names = editor.extensionManager.extensions.map((e) => e.name);
    for (const assistant of ['fixAsYouType', 'continueSentence', 'sceneNotes']) {
      expect(names.map((n) => n.toLowerCase())).not.toContain(assistant.toLowerCase());
    }
    expect(names).toContain('bold'); // the list is the editor's own, so the checks above can fail
  });

  it('announces a new entry and a trashed one, and the Write tab drops the trashed one', async () => {
    await openApp(bookHref(pid));
    const user = userEvent.setup();
    await user.click(await binder().findByRole('button', { name: 'Add to story bible' }));
    await user.click(screen.getByRole('button', { name: 'Place' }));
    await screen.findByLabelText('Title', { exact: true });
    await waitFor(() => expect(document.body).toHaveTextContent('Added “Untitled place” to the story bible.'));
    await user.click(screen.getByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(document.body).toHaveTextContent('Moved “Untitled place” to the trash.'));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Write' })).toHaveAttribute('href', bookHref(pid)));
  });

  it('Cancel returns focus to Move to trash', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move to trash' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move to trash' })).toHaveFocus());
  });

  it('a guarded trash (failed save) returns focus to Move to trash', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { editor } = await entryEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'writeBibleEntry').mockRejectedValue(new Error('quota'));
    typeText(editor, 'Words.');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move to trash' })).toHaveFocus());
  });

  it('a failed trash stays on the entry and says so plainly', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'trashBibleEntry').mockRejectedValue(new Error('disk'));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Move to trash' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not move this entry to the trash.');
    expect(location.hash).toBe(bookHref(pid, { bibleId: meta.id }));
    expect(screen.getByLabelText('Title', { exact: true })).toHaveValue('Mara');
    expect(await store.bibleIndex(pid)).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move to trash' })).toHaveFocus());
  });

  it('the add menu returns focus to its button when creating fails, and closes when Tab leaves it', async () => {
    await openApp(bookHref(pid));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'createBibleEntry').mockRejectedValueOnce(new Error('disk'));
    const user = userEvent.setup();
    const add = await binder().findByRole('button', { name: 'Add to story bible' });
    await user.click(add);
    await user.click(screen.getByRole('button', { name: 'Note' }));
    await waitFor(() => expect(add).toHaveFocus());
    expect(add).toHaveAttribute('aria-expanded', 'false');
    await user.click(add);
    await user.tab(); // Character
    await user.tab(); // Place
    await user.tab(); // Note
    await user.tab(); // Research
    await user.tab(); // out of the menu
    expect(add).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('an entry sent from Rule the World', () => {
  it('shows where it came from with a way back to the card; an entry without fromCard shows nothing new', async () => {
    const board = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', body: 'They eat salt.', x: 80, y: 80 });
    const sent = await store.sendCardToSideworld(pid, card, 'note');
    const plain = await store.createBibleEntry(pid, 'note', 'Plain');
    await openApp(bookHref(pid, { bibleId: sent }));
    await entryEditor();
    expect(await screen.findByText('Sent from Rule the World.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open the card' })).toHaveAttribute('href', `#/p/${pid}/world?board=${board}&card=${card}`);
    cleanup();
    await openApp(bookHref(pid, { bibleId: plain.id }));
    await entryEditor();
    expect(screen.queryByText('Sent from Rule the World.')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open the card' })).toBeNull();
  });

  it('says nothing when the card is no longer there', async () => {
    const board = await store.createBoard(pid, 'Magic');
    const card = await store.createCard(pid, { boardId: board, title: 'Devourers', x: 80, y: 80 });
    const sent = await store.sendCardToSideworld(pid, card, 'note');
    await store.trashCards(pid, [card]);
    await openApp(bookHref(pid, { bibleId: sent }));
    await entryEditor();
    expect(screen.queryByText('Sent from Rule the World.')).toBeNull();
  });
});

describe('text formatting in a story bible entry', () => {
  it('the six buttons sit after Aa, Move to trash stays last, and Italic works on the entry text', async () => {
    const meta = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, meta, 'A sailor.');
    await openApp(bookHref(pid, { bibleId: meta.id }));
    const { box, editor } = await entryEditor();
    const group = await screen.findByRole('group', { name: 'Text formatting' });
    await waitFor(() => expect(within(group).getByRole('button', { name: 'Italic (Ctrl+I)' })).toBeEnabled());
    expect(within(group).getAllByRole('button')).toHaveLength(6);
    const bar = group.closest('.entry-notes-bar')!;
    const kids = [...bar.children] as HTMLElement[];
    expect(kids[1]).toBe(group);
    expect(kids[0]!.matches('button') ? kids[0] : kids[0]!.querySelector('button')).toHaveAccessibleName('Aa, how the page looks');
    expect(kids.at(-1)).toHaveTextContent('Move to trash');
    act(() => {
      editor.commands.setTextSelection({ from: 3, to: 9 });
    });
    const user = userEvent.setup();
    await user.click(within(group).getByRole('button', { name: 'Italic (Ctrl+I)' }));
    await waitFor(() => expect(box.querySelector('em')?.textContent).toBe('sailor'));
  });
});
