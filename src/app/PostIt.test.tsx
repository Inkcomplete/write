import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import PostIt from './PostIt';
import { PostItCount } from './PostItCount';
import { NoteLive } from './NoteLive';
import { formatNoteDate } from './format';
import { setStore } from './store';
import { NotInTrashError, ProjectStore } from '../store/projectStore';
import { resetNotes, useNotes } from '../notes/useNotes';
import { parseNoteFile } from '../notes/noteFile';
import { notePath } from '../project/paths';
import type { Note } from '../notes/fold';
import type { NoteEvent, NoteTarget } from '../notes/types';
import type { Place } from '../notes/place';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
}));

let n = 0;
let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = new ProjectStore(`postit-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  resetNotes();
  localStorage.clear();
  pid = (await store.createProject('P', 'novel')).id;
  await useNotes.getState().load(pid);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const words: NoteTarget = { kind: 'scene', id: 'scene1', anchor: { quote: 'the lighthouse was dark when Mara reached the gallery and looked out', prefix: '', suffix: '', start: 0 } };
const QUOTE60 = 'the lighthouse was dark when Mara reached the gallery and lo…';
const QUOTE30 = 'the lighthouse was dark when M…';
const s = () => useNotes.getState();

async function events(): Promise<NoteEvent[]> {
  return (await store.listNoteFiles(pid)).map((f) => parseNoteFile(f.path, f.text)!).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
}
const last = async () => (await events()).at(-1)!;
/** A time after every event in the book (the hook's clock only goes forward, across tests too). */
const later = async () => new Date(Math.max(...(await events()).map((e) => Date.parse(e.at))) + 60_000).toISOString();

/** A note written straight into the book with fixed times, then loaded. */
async function put(e: Partial<NoteEvent> & Pick<NoteEvent, 'id' | 'kind' | 'note'>): Promise<void> {
  await store.addNoteEvent(pid, { source: 'writer', at: '2026-12-06T10:00:00Z', text: '', ...e });
  await s().load(pid);
}

type Props = Partial<Parameters<typeof PostIt>[0]>;

/** The post-it as a list shows it: the note read from the store, so it redraws after each action. */
function Live({ id, start = true, others = [], ...props }: Props & { id: string; start?: boolean; others?: string[] }) {
  const notes = useNotes((x) => x.notes);
  const [open, setOpen] = useState<string | null>(start ? id : null);
  const shown = [id, ...others].map((k) => notes.find((x) => x.id === k)).filter((x): x is Note => !!x && !x.trashed);
  return (
    <div data-postit-list>
      {shown.map((note) => (
        <PostIt key={note.id} context="margin" {...props} note={note} open={open === note.id} onOpen={(o) => setOpen(o ? note.id : null)} />
      ))}
      {shown.length === 0 && (
        <p data-postit-empty tabIndex={-1}>
          No notes on this scene.
        </p>
      )}
      <NoteLive />
    </div>
  );
}

const live = () => screen.getByRole('status', { name: 'Note changes' });

async function addNote(input: Partial<Parameters<ReturnType<typeof s>['add']>[0]> = {}): Promise<Note> {
  return s().add({ target: words, on: '2.3 Night ferry', text: 'Check the tide tables.', ...input });
}

describe('PostIt: names and looks', () => {
  const base: Note = {
    id: 'aaaaaaaaaaaa',
    text: 'Check the tide tables.',
    source: 'writer',
    at: '2026-12-06T10:00:00Z',
    leaves: ['aaaaaaaaaaaa'],
    others: [],
    trashed: false,
    target: words,
    on: '2.3 Night ferry',
    colour: 'yellow',
    status: 'open',
    replies: [],
    updated: '2026-12-06T10:00:00Z',
  };
  const show = (note: Partial<Note>, props: Props = {}) =>
    render(<PostIt note={{ ...base, ...note }} context="margin" open={false} onOpen={() => {}} {...props} />);

  it('is named by its quote, its whole scene, note page or entry, its line in the list, or as loose', () => {
    show({});
    expect(screen.getByRole('article', { name: `Note on “${QUOTE60}”` })).toBeInTheDocument();
    cleanup();
    show({ target: { kind: 'scene', id: 's' } });
    expect(screen.getByRole('article', { name: 'Note on the whole scene' })).toBeInTheDocument();
    cleanup();
    show({ target: { kind: 'scene', id: 's' } }, { notePage: true });
    expect(screen.getByRole('article', { name: 'Note on the whole sketchpad' })).toBeInTheDocument();
    cleanup();
    show({ target: { kind: 'entry', id: 'e' } });
    expect(screen.getByRole('article', { name: 'Note on the whole entry' })).toBeInTheDocument();
    cleanup();
    show({ target: { kind: 'folder', id: 'f' } }, { context: 'list', targetLine: 'On Chapter 2: The Storm' });
    expect(screen.getByRole('article', { name: 'Note on Chapter 2: The Storm' })).toBeInTheDocument();
    expect(screen.getByText('On Chapter 2: The Storm')).toBeInTheDocument();
    cleanup();
    show({ target: null, on: '' }, { context: 'list', targetLine: 'Loose note' });
    expect(screen.getByRole('article', { name: 'Loose note' })).toBeInTheDocument();
  });

  it('shows its colour, the meta line, (edited), From Claude, and Resolved with its date, a tick and a dashed edge', () => {
    show({ colour: 'pink', author: 'Anna' });
    const a = screen.getByRole('article');
    expect(a).toHaveClass('postit', 'postit-pink');
    expect(a).not.toHaveClass('postit-resolved');
    expect(within(a).getByText('Anna · 6 Dec 2026')).toBeInTheDocument();
    expect(within(a).queryByText('From Claude')).toBeNull();
    cleanup();
    show({ edited: '2026-12-07T10:00:00Z', source: 'claude', author: 'Claude', status: 'resolved', resolvedAt: '2026-12-08T09:00:00Z' });
    const b = screen.getByRole('article');
    expect(b).toHaveClass('postit-yellow', 'postit-resolved');
    expect(within(b).getByText('Claude · 6 Dec 2026 (edited)')).toBeInTheDocument();
    expect(within(b).getByText('From Claude')).toBeInTheDocument();
    expect(within(b).getByText('Resolved · 8 Dec 2026')).toBeInTheDocument();
    expect(within(b).getByText('✓')).toHaveAttribute('aria-hidden', 'true');
    cleanup();
    show({ status: 'resolved' });
    expect(screen.getByText('Resolved')).toBeInTheDocument();
    expect(screen.getByText('6 Dec 2026')).toBeInTheDocument();
  });

  it('formats dates as 6 Dec 2026, and shows nothing for a date it cannot read', () => {
    expect(formatNoteDate('2026-12-06T10:00:00Z')).toBe('6 Dec 2026');
    expect(formatNoteDate('nonsense')).toBe('');
  });

  it('uses fixed English short month names, not the browser’s (ruling 3)', () => {
    const spy = vi.spyOn(Date.prototype, 'toLocaleDateString').mockReturnValue('6 sept. 2026');
    try {
      expect(formatNoteDate('2026-09-06T10:00:00Z')).toBe('6 Sep 2026');
      expect(formatNoteDate('2026-01-15T10:00:00Z')).toBe('15 Jan 2026');
    } finally {
      spy.mockRestore();
    }
  });

  it('closed: clamps a long text to six lines with Show all and Show less', () => {
    const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('postit-clamp') ? 120 : 300;
      },
    });
    try {
      show({ text: 'line\n'.repeat(20) });
      const text = document.querySelector('.postit-text')!;
      expect(text).toHaveClass('postit-clamp');
      fireEvent.click(screen.getByRole('button', { name: `Show all: note on “${QUOTE30}”` }));
      expect(text).not.toHaveClass('postit-clamp');
      expect(screen.getByRole('button', { name: `Show less: note on “${QUOTE30}”` })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('button', { name: /^Show less/ })).toHaveTextContent('Show less');
    } finally {
      // jsdom defines both on Element.prototype: removing ours brings them back.
      if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh);
      else delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
    cleanup();
    show({ text: 'short' });
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('closed: no actions; a click or focus asks to open it', () => {
    const onOpen = vi.fn();
    show({}, { onOpen });
    expect(screen.queryByRole('button', { name: /^Reply/ })).toBeNull();
    fireEvent.click(screen.getByRole('article'));
    expect(onOpen).toHaveBeenLastCalledWith(true);
    onOpen.mockClear();
    fireEvent.focus(screen.getByRole('article'));
    expect(onOpen).toHaveBeenCalledWith(true);
  });

  it('open: every action, named with the note, in the margin and in the list', () => {
    show({}, { open: true, onGoTo: () => {}, onAttach: () => {} });
    for (const word of ['Reply', 'Resolve', 'Edit', 'Colour', 'Attach to…', 'Move to trash', 'Go to text']) {
      expect(screen.getByRole('button', { name: `${word}: note on “${QUOTE30}”` })).toHaveTextContent(word);
    }
    cleanup();
    show({ target: { kind: 'folder', id: 'f' }, status: 'resolved' }, { open: true, context: 'list', targetLine: 'On Chapter 2: The Storm', onGoTo: () => {} });
    for (const word of ['Reply', 'Reopen', 'Edit', 'Colour', 'Move to trash', 'Go to']) {
      expect(screen.getByRole('button', { name: `${word}: On Chapter 2: The Storm` })).toHaveTextContent(word);
    }
    expect(screen.queryByRole('button', { name: /^Attach to…/ })).toBeNull();
  });

  it('a trashed note offers only Restore and Delete for good; a reply whose note is missing only Edit and Move to trash', () => {
    show({ trashed: true }, { open: true, onGoTo: () => {}, onAttach: () => {} });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Restore', 'Delete for good']);
    expect(screen.getByRole('button', { name: `Delete for good: note on “${QUOTE30}”` })).toBeInTheDocument();
    cleanup();
    // Not in the trash: no way to delete for good, open, resolved or closed.
    show({}, { open: true });
    expect(screen.queryByRole('button', { name: /^Delete for good/ })).toBeNull();
    cleanup();
    show({ status: 'resolved' }, { open: true });
    expect(screen.queryByRole('button', { name: /^Delete for good/ })).toBeNull();
    cleanup();
    // In the trash, a reply whose note has only not arrived: Restore alone (its note may still come).
    show({ trashed: true, missingNote: true, target: null, on: '' }, { open: true, context: 'list', targetLine: 'Loose note' });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Restore']);
    cleanup();
    // Words left of a note that was deleted for good: they can go for good too.
    show({ trashed: true, missingNote: true, noteDeleted: true, target: null, on: '' }, { open: true, context: 'list', targetLine: 'Loose note' });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Restore', 'Delete for good']);
    cleanup();
    show({ missingNote: true, target: null, on: '' }, { open: true, context: 'list', targetLine: 'Loose note', onAttach: () => {}, place: { state: 'gone', sentence: 'The note this reply belonged to is missing.' } });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit', 'Move to trash']);
    expect(screen.getByRole('article', { name: 'Loose note' })).toBeInTheDocument();
  });

  it('says when the words were not found or have changed, and offers to attach it again', () => {
    const onAttachToSelection = vi.fn();
    const onMakeWhole = vi.fn();
    show({}, { open: true, anchor: 'unplaced', onAttachToSelection, onMakeWhole });
    expect(screen.getByText('The words this note was on have changed or gone.')).toBeInTheDocument();
    expect(screen.getByText(words.anchor!.quote)).toBeInTheDocument();
    const attach = screen.getByRole('button', { name: `Attach to the selected words: note on “${QUOTE30}”` });
    expect(attach).toHaveAttribute('aria-disabled', 'true');
    expect(attach).toHaveAccessibleDescription('Select the words first.');
    fireEvent.click(attach);
    expect(onAttachToSelection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: `Make it a note on the whole scene: note on “${QUOTE30}”` }));
    expect(onMakeWhole).toHaveBeenCalled();
    cleanup();
    show({}, { open: true, anchor: 'unplaced', canAttachToSelection: true, onAttachToSelection, onMakeWhole, notePage: true });
    fireEvent.click(screen.getByRole('button', { name: /^Attach to the selected words/ }));
    expect(onAttachToSelection).toHaveBeenCalled();
    expect(screen.queryByText('Select the words first.')).toBeNull();
    expect(screen.getByRole('button', { name: /^Make it a note on the whole sketchpad/ })).toBeInTheDocument();
    cleanup();
    show({ target: { kind: 'entry', id: 'e', anchor: words.anchor } }, { open: true, anchor: 'unplaced', onAttachToSelection, onMakeWhole });
    expect(screen.getByRole('button', { name: /^Make it a note on the whole entry/ })).toBeInTheDocument();
    cleanup();
    show({}, { anchor: 'changed' });
    expect(screen.getByText('The words have changed since this note was made.')).toBeInTheDocument();
  });

  it('a note whose target went says so, with what it was on', () => {
    const place: Place = { state: 'gone', sentence: 'The scene this note was on is no longer in the book.' };
    show({}, { open: true, context: 'list', targetLine: 'On “x”', place });
    expect(screen.getByText(/The scene this note was on is no longer in the book\./)).toBeInTheDocument();
    expect(screen.getByText('It was on: 2.3 Night ferry')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make it a loose note: note on “' + QUOTE30 + '”' })).toBeInTheDocument();
  });

  it('PostItCount shows the number and reads it as notes; nothing for none', () => {
    const { container, rerender } = render(<PostItCount count={3} />);
    expect(container.querySelector('.postit-count')).toHaveTextContent('33 notes');
    expect(screen.getByText('3 notes')).toHaveClass('sr-only');
    expect(screen.getByText('3')).toHaveAttribute('aria-hidden', 'true');
    rerender(<PostItCount count={1} />);
    expect(screen.getByText('1 note')).toBeInTheDocument();
    rerender(<PostItCount count={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PostIt: actions write one note event each', () => {
  it('Reply opens a box labelled Reply, adds the reply and says so; the thread shows it', async () => {
    const note = await addNote();
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: /^Reply:/ }));
    const box = screen.getByRole('textbox', { name: 'Reply' });
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: 'High tide at six.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(live()).toHaveTextContent('Reply added.'));
    expect(await last()).toMatchObject({ kind: 'reply', note: note.id, text: 'High tide at six.' });
    const thread = screen.getByRole('list');
    expect(within(thread).getByText('High tide at six.')).toBeInTheDocument();
    expect(within(thread).getByText(formatNoteDate(new Date().toISOString()))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Reply:/ })).toHaveFocus());
  });

  it('Edit opens a box labelled Edit note with the text, saves with the current leaves as base', async () => {
    const note = await addNote();
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: /^Edit:/ }));
    const box = screen.getByRole('textbox', { name: 'Edit note' });
    expect(box).toHaveValue('Check the tide tables.');
    fireEvent.change(box, { target: { value: 'Check the tide tables for March.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(live()).toHaveTextContent('Note saved.'));
    expect(await last()).toMatchObject({ kind: 'edit', note: note.id, base: [note.id], text: 'Check the tide tables for March.' });
    expect(screen.getByText(/\(edited\)$/)).toBeInTheDocument();
  });

  it('a reply can be edited and moved to the trash', async () => {
    const note = await addNote();
    await s().reply(note.id, 'First reply');
    const replyId = (await last()).id;
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: `Edit: reply 1 to note on “${QUOTE60}”` }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit note' }), { target: { value: 'Changed reply' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit note' })).toBeNull());
    expect(screen.getByText('Changed reply')).toBeInTheDocument();
    expect(await last()).toMatchObject({ kind: 'edit', note: note.id, about: replyId, base: [replyId] });
    fireEvent.click(screen.getByRole('button', { name: `Move to trash: reply 1 to note on “${QUOTE60}”` }));
    const dialog = screen.getByRole('dialog', { name: 'Move this reply to the trash?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.queryByText('Changed reply')).toBeNull());
    expect(await last()).toMatchObject({ kind: 'trash', note: note.id, about: replyId });
    expect(live()).toHaveTextContent('Note moved to the trash.');
  });

  it('Resolve and Reopen', async () => {
    const note = await addNote();
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(live()).toHaveTextContent('Note resolved.'));
    expect(await last()).toMatchObject({ kind: 'resolve', note: note.id });
    expect(screen.getByRole('article')).toHaveClass('postit-resolved');
    fireEvent.click(screen.getByRole('button', { name: /^Reopen:/ }));
    await waitFor(() => expect(live()).toHaveTextContent('Note reopened.'));
    expect(await last()).toMatchObject({ kind: 'reopen', note: note.id });
  });

  it('Colour opens the Colour group; one event per choice, arrow keys write nothing until the choice is made', async () => {
    const note = await addNote();
    render(<Live id={note.id} />);
    const button = screen.getByRole('button', { name: /^Colour:/ });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const group = screen.getByRole('group', { name: 'Colour' });
    expect(within(group).getAllByRole('radio').map((r) => r.parentElement!.textContent)).toEqual(['Yellow', 'Green', 'Blue', 'Pink']);
    expect(within(group).getByRole('radio', { name: 'Yellow' })).toBeChecked();
    // Focus goes into the group, to the colour it has now (final review M2).
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Yellow' })).toHaveFocus());
    const count = (await events()).length;
    // Arrows step through without writing.
    const blue = within(group).getByRole('radio', { name: 'Blue' });
    fireEvent.keyDown(blue, { key: 'ArrowDown' });
    fireEvent.click(blue);
    fireEvent.keyUp(blue, { key: 'ArrowDown' });
    expect((await events()).length).toBe(count);
    // A click chooses.
    fireEvent.click(within(group).getByRole('radio', { name: 'Green' }));
    await waitFor(() => expect(live()).toHaveTextContent('Colour changed.'));
    expect(await last()).toMatchObject({ kind: 'colour', note: note.id, colour: 'green' });
    expect((await events()).length).toBe(count + 1);
    await waitFor(() => expect(screen.getByRole('article')).toHaveClass('postit-green'));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Colour:/ })).toHaveFocus());
    expect(screen.queryByRole('group', { name: 'Colour' })).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect((await events()).length).toBe(count + 1);
  });

  it('Use this wording and Keep the one above each write one edit naming every wording', async () => {
    const note = await addNote();
    // Two devices edited at once: two leaves.
    await put({ id: 'editaaaaaaaa', kind: 'edit', note: note.id, base: [note.id], text: 'Wording A', at: '2030-01-01T00:00:00Z' });
    await put({ id: 'editbbbbbbbb', kind: 'edit', note: note.id, base: [note.id], text: 'Wording B', at: '2030-01-01T00:00:01Z' });
    render(<Live id={note.id} />);
    expect(screen.getByText('Wording B')).toBeInTheDocument();
    expect(screen.getByText('Another wording, from another device:')).toBeInTheDocument();
    expect(screen.getByText('Wording A')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Use this wording: note on “${QUOTE30}”` }));
    await waitFor(() => expect(screen.queryByText('Another wording, from another device:')).toBeNull());
    const used = (await events()).find((e) => e.kind === 'edit' && e.text === 'Wording A' && e.id !== 'editaaaaaaaa')!;
    expect(used).toMatchObject({ kind: 'edit', note: note.id, text: 'Wording A' });
    expect([...used.base!].sort()).toEqual(['editaaaaaaaa', 'editbbbbbbbb']);
    cleanup();
    await put({ id: 'editcccccccc', kind: 'edit', note: note.id, base: [used.id], text: 'Wording C', at: '2030-01-02T00:00:00Z' });
    await put({ id: 'editdddddddd', kind: 'edit', note: note.id, base: [used.id], text: 'Wording D', at: '2030-01-02T00:00:01Z' });
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: `Keep the one above: note on “${QUOTE30}”` }));
    await waitFor(() => expect(screen.queryByText('Another wording, from another device:')).toBeNull());
    const kept = (await events()).find((e) => e.kind === 'edit' && e.text === 'Wording D' && e.id !== 'editdddddddd')!;
    expect(kept).toMatchObject({ kind: 'edit', note: note.id, text: 'Wording D' });
    expect([...kept.base!].sort()).toEqual(['editcccccccc', 'editdddddddd']);
  });

  it('Move to trash asks, counting the replies; focus moves to the next post-it, or the empty line', async () => {
    const a = await addNote({ text: 'First' });
    const b = await addNote({ text: 'Second' });
    await s().reply(a.id, 'one');
    await s().reply(a.id, 'two');
    await s().reply(b.id, 'only');
    render(<Live id={a.id} others={[b.id]} />);
    const trashA = () => screen.getByRole('button', { name: `Move to trash: note on “${QUOTE30}”` });
    fireEvent.click(trashA());
    let dialog = screen.getByRole('dialog', { name: 'Move this note and its 2 replies to the trash?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(trashA()).toHaveFocus());
    expect((await last()).kind).toBe('reply');
    fireEvent.click(trashA());
    dialog = screen.getByRole('dialog', { name: 'Move this note and its 2 replies to the trash?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(live()).toHaveTextContent('Note moved to the trash.'));
    expect(await last()).toMatchObject({ kind: 'trash', note: a.id });
    expect((await last()).about).toBeUndefined();
    await waitFor(() => expect(screen.getByRole('article')).toHaveFocus());
    expect(screen.getByRole('article')).toHaveAttribute('data-note-id', b.id);
    // The one left has one reply.
    fireEvent.click(trashA());
    dialog = screen.getByRole('dialog', { name: 'Move this note and its 1 reply to the trash?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(screen.getByText('No notes on this scene.')).toHaveFocus());
  });

  it('a note with no replies asks “Move this note to the trash?”; Restore brings it back', async () => {
    const note = await addNote();
    function Trashable() {
      const found = useNotes((x) => x.notes.find((y) => y.id === note.id))!;
      return (
        <div data-postit-list>
          <PostIt note={found} context="list" targetLine="On scene 2.3 Night ferry" open onOpen={() => {}} />
          <NoteLive />
        </div>
      );
    }
    render(<Trashable />);
    fireEvent.click(screen.getByRole('button', { name: 'Move to trash: note on “' + QUOTE30 + '”' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Move this note to the trash?' })).getByRole('button', { name: 'Move to trash' }));
    const restore = await screen.findByRole('button', { name: /^Restore:/ });
    await waitFor(() => expect(screen.getByRole('article')).toHaveFocus());
    fireEvent.click(restore);
    await waitFor(() => expect(live()).toHaveTextContent('Note restored.'));
    expect(await last()).toMatchObject({ kind: 'restore', note: note.id });
  });

  it('Make it a loose note writes an attach to nothing', async () => {
    const note = await addNote();
    render(<Live id={note.id} context="list" targetLine="On x" place={{ state: 'trashed', sentence: 'The scene this note was on is in the trash.' }} />);
    fireEvent.click(screen.getByRole('button', { name: /^Make it a loose note:/ }));
    await waitFor(async () => expect(await last()).toMatchObject({ kind: 'attach', note: note.id, target: null, on: '' }));
  });

  it('a double click writes once: Resolve, Make it a loose note, Restore (Task 10 review I1)', async () => {
    const note = await addNote();
    render(<Live id={note.id} context="list" targetLine="On x" place={{ state: 'trashed', sentence: 'The scene this note was on is in the trash.' }} />);
    const twice = (name: RegExp) => {
      const button = screen.getByRole('button', { name });
      fireEvent.click(button);
      fireEvent.click(button);
    };
    const count = async (kind: string) => (await events()).filter((e) => e.kind === kind).length;
    twice(/^Resolve:/);
    await waitFor(() => expect(live()).toHaveTextContent('Note resolved.'));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Reopen:/ })).toBeInTheDocument());
    expect(await count('resolve')).toBe(1);
    twice(/^Make it a loose note:/);
    await waitFor(() => expect(s().notes[0]!.target).toBeNull());
    expect(await count('attach')).toBe(1);
    await act(() => s().setTrashed(note.id, true));
    cleanup();
    function Trashed() {
      const found = useNotes((x) => x.notes.find((y) => y.id === note.id))!;
      return (
        <div data-postit-list>
          <PostIt note={found} context="list" targetLine="Loose note" open onOpen={() => {}} />
          <NoteLive />
        </div>
      );
    }
    render(<Trashed />);
    twice(/^Restore:/);
    await waitFor(() => expect(s().notes[0]!.trashed).toBe(false));
    expect(await count('restore')).toBe(1);
  });

  it('Go to text and Attach to… call back', async () => {
    const note = await addNote();
    const onGoTo = vi.fn();
    const onAttach = vi.fn();
    render(<Live id={note.id} onGoTo={onGoTo} onAttach={onAttach} />);
    fireEvent.click(screen.getByRole('button', { name: /^Go to text:/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Attach to…:/ }));
    expect(onGoTo).toHaveBeenCalledTimes(1);
    expect(onAttach).toHaveBeenCalledTimes(1);
  });

  it('an action only ever adds one file: every other note file stays as it was (constraint 1)', async () => {
    const note = await addNote();
    await store.writeRawFile(pid, notePath('zzzzzzzzzzzz'), 'not a note');
    const before = await store.listNoteFiles(pid);
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(live()).toHaveTextContent('Note resolved.'));
    const after = await store.listNoteFiles(pid);
    expect(after.length).toBe(before.length + 1);
    for (const f of before) expect(after.find((g) => g.path === f.path)!.text).toBe(f.text);
  });
});

describe('PostIt: boxes', () => {
  it('Escape in the reply box cancels, asking first when it holds text', async () => {
    const note = await addNote();
    render(<Live id={note.id} />);
    fireEvent.click(screen.getByRole('button', { name: /^Reply:/ }));
    const box = screen.getByRole('textbox', { name: 'Reply' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Reply:/ })).toHaveFocus());
    act(() => screen.getByRole('button', { name: /^Reply:/ }).click());
    fireEvent.change(screen.getByRole('textbox', { name: 'Reply' }), { target: { value: 'half a thought' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Reply' }), { key: 'Escape' });
    const ask = screen.getByRole('dialog', { name: 'Discard this note? It cannot be brought back.' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Discard note' }));
    expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull();
  });
});

describe('PostIt: a failed write (final review I3)', () => {
  const FAILED = 'Could not save this note. Try again.';
  const failing = () => vi.spyOn(store, 'addNoteEvent').mockRejectedValue(new Error('storage full'));

  it('Resolve, Make it a loose note and the colour say so on the post-it and in Note changes; the control works again after', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const note = await addNote();
    render(<Live id={note.id} context="list" targetLine="On x" place={{ state: 'trashed', sentence: 'The scene this note was on is in the trash.' }} />);
    const article = () => screen.getByRole('article');
    const spy = failing();
    fireEvent.click(screen.getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(live()).toHaveTextContent(FAILED));
    expect(within(article()).getByText(FAILED)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Make it a loose note:/ }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));

    // A colour that failed can be chosen again.
    fireEvent.click(screen.getByRole('button', { name: /^Colour:/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
    spy.mockRestore();
    fireEvent.click(screen.getByRole('button', { name: /^Colour:/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }));
    await waitFor(async () => expect(await last()).toMatchObject({ kind: 'colour', colour: 'green' }));
    await waitFor(() => expect(within(article()).queryByText(FAILED)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /^Resolve:/ }));
    await waitFor(async () => expect(await last()).toMatchObject({ kind: 'resolve' }));
  });

  it('Move to trash and Restore say so, and focus goes back to the button', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const note = await addNote();
    render(<Live id={note.id} context="list" targetLine="On x" />);
    const spy = failing();
    const trash = screen.getByRole('button', { name: /^Move to trash:/ });
    fireEvent.click(trash);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(live()).toHaveTextContent(FAILED));
    expect(screen.getByRole('article')).toHaveTextContent(FAILED);
    await waitFor(() => expect(trash).toHaveFocus());
    spy.mockRestore();
  });

  it('Attach to the selected words: a failed write says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const note = await addNote();
    const onAttachToSelection = vi.fn().mockRejectedValue(new Error('storage full'));
    render(<Live id={note.id} anchor="unplaced" canAttachToSelection onAttachToSelection={onAttachToSelection} />);
    fireEvent.click(screen.getByRole('button', { name: /^Attach to the selected words:/ }));
    await waitFor(() => expect(live()).toHaveTextContent(FAILED));
    expect(screen.getByRole('article')).toHaveTextContent(FAILED);
  });
});

describe('PostIt: focus after Resolve (final review I4)', () => {
  it('in a list of open notes, Resolve goes to the next post-it, and the last to the empty line', async () => {
    const a = await addNote({ text: 'First' });
    const b = await addNote({ text: 'Second' });
    function OpenOnly() {
      const notes = useNotes((x) => x.notes).filter((x) => x.status === 'open' && !x.trashed);
      const [open, setOpen] = useState<string | null>(a.id);
      return (
        <div data-postit-list>
          {notes.map((note) => (
            <PostIt key={note.id} context="margin" note={note} open={open === note.id} onOpen={(o) => setOpen(o ? note.id : null)} />
          ))}
          {notes.length === 0 && (
            <p data-postit-empty tabIndex={-1}>
              No notes on this scene.
            </p>
          )}
        </div>
      );
    }
    render(<OpenOnly />);
    const user = (await import('@testing-library/user-event')).default.setup();
    const articles = screen.getAllByRole('article');
    await user.click(within(articles[0]!).getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('article')).toHaveFocus());
    expect(screen.getByRole('article')).toHaveAttribute('data-note-id', b.id);
    await user.click(within(screen.getByRole('article')).getByRole('button', { name: /^Resolve:/ }));
    await waitFor(() => expect(screen.getByText('No notes on this scene.')).toHaveFocus());
  });
});

// Step 11, preflight section E: the one irreversible act of the notes.
describe('PostIt: Delete for good', () => {
  const ASK = 'Delete this note for good? Its replies go too. It is removed from this device, from your storage, and from your other devices when they next sync. This cannot be undone.';

  /** The trash as the Procrastinote page lists it: trashed notes only. */
  function Trash({ bin }: { bin?: string }) {
    const notes = useNotes((x) => x.notes).filter((x) => x.trashed);
    const [open, setOpen] = useState<string | null>(null);
    return (
      <main>
        <button type="button" data-postit-fallback>
          Add a loose note
        </button>
        <div data-postit-list>
          {notes.map((note) => (
            <PostIt key={note.id} context="list" targetLine="Loose note" note={note} open={open === note.id} onOpen={(o) => setOpen(o ? note.id : null)} binSentence={bin} />
          ))}
        </div>
        {notes.length === 0 && (
          <div data-postit-empty tabIndex={-1}>
            <p>No notes match.</p>
          </div>
        )}
        <NoteLive />
      </main>
    );
  }
  async function trashed(text: string): Promise<Note> {
    const note = await s().add({ target: null, on: '', text });
    await s().setTrashed(note.id, true);
    return note;
  }

  it('asks first, starting on Cancel, with the whole truth; Cancel and Escape write nothing and give focus back to the button', async () => {
    const note = await trashed('Check the tide tables.');
    await s().reply(note.id, 'A reply').catch(() => undefined);
    render(<Trash />);
    const user = (await import('@testing-library/user-event')).default.setup();
    await user.click(screen.getByRole('article'));
    const count = (await events()).length;
    const button = () => screen.getByRole('button', { name: /^Delete for good:/ });
    await user.click(button());
    const dialog = screen.getByRole('dialog', { name: ASK });
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Delete for good', 'Cancel']);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Delete for good' })).toHaveClass('btn-danger');
    // Enter on the default button cancels.
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(button()).toHaveFocus());
    await user.click(button());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(button()).toHaveFocus());
    expect(await events()).toHaveLength(count);
    expect(screen.getByRole('article')).toHaveTextContent('Check the tide tables.');
  });

  it('confirmed, the note is gone for good and said so; focus goes to the next post-it, then to the empty line', async () => {
    const a = await trashed('First');
    const b = await trashed('Second');
    render(<Trash />);
    const user = (await import('@testing-library/user-event')).default.setup();
    const first = screen.getAllByRole('article').find((x) => x.dataset.noteId === a.id)!;
    await user.click(first);
    await user.click(within(first).getByRole('button', { name: /^Delete for good:/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
    expect(live()).toHaveTextContent('Deleted the note for good.');
    await waitFor(() => expect(screen.getByRole('article')).toHaveFocus());
    expect(screen.getByRole('article')).toHaveAttribute('data-note-id', b.id);
    expect((await events()).some((e) => e.id === a.id)).toBe(false);
    expect((await events()).filter((e) => e.extra?.forGood === true)).toMatchObject([{ kind: 'trash', note: a.id }]);
    // The keyboard alone for the last one: Tab to the button, Enter, Tab back to the red button, Enter.
    const lastOne = screen.getByRole('article');
    within(lastOne).getByRole('button', { name: /^Delete for good:/ }).focus();
    await user.keyboard('{Enter}');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryAllByRole('article')).toHaveLength(0));
    await waitFor(() => expect(screen.getByText('No notes match.').closest('[data-postit-empty]')).toHaveFocus());
    expect(s().notes).toEqual([]);
  });

  it('says where the storage keeps deleted files, when the list knows (step 8’s sentence)', async () => {
    await trashed('Only');
    render(<Trash bin="Google Drive keeps deleted files in its own bin for a while." />);
    fireEvent.click(screen.getByRole('article'));
    fireEvent.click(screen.getByRole('button', { name: /^Delete for good:/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('This cannot be undone.Google Drive keeps deleted files in its own bin for a while.');
  });

  it('a note that is no longer in the trash (restored elsewhere, seen by the sync first) is not deleted: said so, told to the list, focus moves on', async () => {
    const note = await trashed('Restored elsewhere');
    const told: string[] = [];
    function List() {
      const notes = useNotes((x) => x.notes).filter((x) => x.trashed);
      return (
        <main>
          <button type="button" data-postit-fallback>
            Add a loose note
          </button>
          <div data-postit-list>
            {notes.map((n) => (
              <PostIt key={n.id} context="list" targetLine="Loose note" note={n} open onOpen={() => {}} onNotDeleted={(said) => told.push(said)} />
            ))}
          </div>
          {notes.length === 0 && (
            <div data-postit-empty tabIndex={-1}>
              <p>No notes match.</p>
            </div>
          )}
          <NoteLive />
        </main>
      );
    }
    render(<List />);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'deleteNoteForGood').mockImplementation(async () => {
      await store.addNoteEvent(pid, { id: 'elsewhere000', kind: 'restore', note: note.id, source: 'writer', at: await later(), text: '' });
      throw new NotInTrashError(notePath(note.id));
    });
    fireEvent.click(screen.getByRole('button', { name: /^Delete for good:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
    const SAID = 'This note is no longer in the trash, so it was not deleted.';
    await waitFor(() => expect(live()).toHaveTextContent(SAID));
    expect(told).toEqual([SAID]);
    expect(s().notes.map((x) => [x.id, x.trashed])).toEqual([[note.id, false]]);
    await waitFor(() => expect(screen.getByText('No notes match.').closest('[data-postit-empty]')).toHaveFocus());
  });

  it('while the deletion runs it says Deleting…, and neither Restore nor Delete for good can be pressed (re-review N3)', async () => {
    const note = await trashed('Slow storage');
    render(<Trash />);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const real = store.deleteNoteForGood.bind(store);
    const spy = vi.spyOn(store, 'deleteNoteForGood').mockImplementation(async (projectId, noteId) => {
      await held;
      return real(projectId, noteId);
    });
    fireEvent.click(screen.getByRole('article'));
    fireEvent.click(screen.getByRole('button', { name: /^Delete for good:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
    await waitFor(() => expect(live()).toHaveTextContent('Deleting…'));
    const busy = screen.getByRole('button', { name: /^Deleting…/ });
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    const restore = screen.getByRole('button', { name: /^Restore/ });
    expect(restore).toHaveAttribute('aria-disabled', 'true');
    const count = (await events()).length;
    fireEvent.click(restore);
    fireEvent.click(busy);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await events()).toHaveLength(count);
    expect(spy).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() => expect(live()).toHaveTextContent('Deleted the note for good.'));
    expect(s().notes.find((x) => x.id === note.id)).toBeUndefined();
  });

  it('a deletion that fails says so on the post-it, and the note stays in the trash', async () => {
    const note = await trashed('Stays');
    render(<Trash />);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'deleteNoteForGood').mockRejectedValue(new Error('disk'));
    fireEvent.click(screen.getByRole('article'));
    fireEvent.click(screen.getByRole('button', { name: /^Delete for good:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete for good' }));
    expect(await screen.findByText('Could not delete this note. Try again.', { selector: '.postit-error' })).toBeVisible();
    expect(live()).toHaveTextContent('Could not delete this note. Try again.');
    expect(s().notes.map((x) => [x.id, x.trashed])).toEqual([[note.id, true]]);
  });
});

