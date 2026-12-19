import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { NoteDialog, draftKeyOf } from './NoteDialog';
import { NoteLive } from './NoteLive';
import { setStore } from './store';
import { ProjectStore } from '../store/projectStore';
import { resetNotes, useNotes } from '../notes/useNotes';
import { NOTE_DRAFT_PREFIX } from '../notes/drafts';
import type { NoteTarget } from '../notes/types';

vi.mock('../sync/syncScheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/syncScheduler')>()),
  requestSync: vi.fn(),
}));

let n = 0;
let store: ProjectStore;
let pid: string;

beforeEach(async () => {
  store = new ProjectStore(`notedialog-test-${Date.now()}-${n++}`);
  await store.open();
  setStore(store);
  resetNotes();
  localStorage.clear();
  pid = (await store.createProject('P', 'novel')).id;
  await useNotes.getState().load(pid);
});
afterEach(() => cleanup());

const folder: NoteTarget = { kind: 'folder', id: 'folder1' };

function Opener({ target, on, line, onClose }: { target: NoteTarget | null; on: string; line?: string; onClose?: (added: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Add a note…
      </button>
      {open && (
        <NoteDialog
          target={target}
          on={on}
          line={line}
          onClose={(added) => {
            setOpen(false);
            onClose?.(added);
          }}
        />
      )}
      <NoteLive />
    </>
  );
}

const openIt = () => {
  const opener = screen.getByRole('button', { name: 'Add a note…' });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole('dialog', { name: 'Add a note' }) };
};

describe('NoteDialog', () => {
  it('shows the heading, the line, the Note field, the colour group and its buttons', () => {
    render(<Opener target={folder} on="Chapter 2: The Storm" />);
    const { dialog } = openIt();
    expect(within(dialog).getByRole('heading', { name: 'Add a note' })).toBeInTheDocument();
    expect(within(dialog).getByText('On Chapter 2: The Storm')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Note' })).toHaveFocus();
    const group = within(dialog).getByRole('group', { name: 'Colour' });
    expect(within(group).getAllByRole('radio').map((r) => r.parentElement!.textContent)).toEqual(['Yellow', 'Green', 'Blue', 'Pink']);
    expect(within(group).getByRole('radio', { name: 'Yellow' })).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Add note' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('a loose note says “A loose note”; a given line is shown as it is', () => {
    render(<Opener target={null} on="" />);
    expect(within(openIt().dialog).getByText('A loose note')).toBeInTheDocument();
    cleanup();
    render(<Opener target={{ kind: 'scene', id: 's' }} on="2.3 Night ferry" line="On scene 2.3 Night ferry" />);
    expect(within(openIt().dialog).getByText('On scene 2.3 Night ferry')).toBeInTheDocument();
  });

  it('adds a note with the chosen colour, says so and gives focus back to the opener', async () => {
    const onClose = vi.fn();
    render(<Opener target={folder} on="Chapter 2: The Storm" onClose={onClose} />);
    const { opener, dialog } = openIt();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'Too slow here.' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Blue' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(screen.getByRole('status', { name: 'Note changes' })).toHaveTextContent('Note added.');
    await waitFor(() => expect(opener).toHaveFocus());
    const notes = useNotes.getState().notes;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ target: folder, on: 'Chapter 2: The Storm', text: 'Too slow here.', colour: 'blue' });
    expect(localStorage.getItem(`${NOTE_DRAFT_PREFIX}${pid}:new:folder:folder1`)).toBeNull();
  });

  it('a loose note is stored with no target and an empty on', async () => {
    render(<Opener target={null} on="ignored" />);
    const { dialog } = openIt();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'Loose thought' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(useNotes.getState().notes).toHaveLength(1));
    expect(useNotes.getState().notes[0]).toMatchObject({ target: null, on: '', colour: 'yellow' });
  });

  it('traps focus inside and Escape closes it, giving focus back', async () => {
    const onClose = vi.fn();
    render(<Opener target={folder} on="Chapter 2" onClose={onClose} />);
    const { opener, dialog } = openIt();
    const field = within(dialog).getByRole('textbox', { name: 'Note' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: 'Tab', shiftKey: true });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(within(dialog).getByRole('radio', { name: 'Green' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledWith(false);
    await waitFor(() => expect(opener).toHaveFocus());
    expect(useNotes.getState().notes).toHaveLength(0);
  });

  it('keeps a draft per target and asks before throwing text away', () => {
    render(<Opener target={folder} on="Chapter 2" />);
    let { dialog } = openIt();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'Half' } });
    expect(localStorage.getItem(`${NOTE_DRAFT_PREFIX}${pid}:new:folder:folder1`)).toBe('Half');
    fireEvent.keyDown(within(dialog).getByRole('radio', { name: 'Yellow' }), { key: 'Escape' });
    const ask = screen.getByRole('dialog', { name: 'Discard this note? It cannot be brought back.' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('dialog', { name: 'Add a note' })).toBeInTheDocument();
    cleanup();
    render(<Opener target={folder} on="Chapter 2" />);
    ({ dialog } = openIt());
    expect(within(dialog).getByRole('textbox', { name: 'Note' })).toHaveValue('Half');
    expect(within(dialog).getByText('Your unsaved note is back.')).toBeInTheDocument();
  });
});

describe('draft keys', () => {
  it('a happening’s unsaved note is kept apart from its storyline’s', () => {
    expect(draftKeyOf({ kind: 'plotline', id: 's1' })).toBe('new:plotline:s1');
    expect(draftKeyOf({ kind: 'plotline', id: 's1', happening: 'h1' })).toBe('new:happening:h1');
    expect(draftKeyOf({ kind: 'cell', scene: 'a', line: 'b' })).toBe('new:cell:a:b');
    expect(draftKeyOf(null)).toBe('new:loose');
  });
});
