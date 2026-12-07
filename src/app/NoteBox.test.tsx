import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NoteBox } from './NoteBox';
import { NOTE_DRAFT_PREFIX } from '../notes/drafts';
import { resetNotes, useNotes } from '../notes/useNotes';

const KEY = `${NOTE_DRAFT_PREFIX}book1:reply:n1`;

beforeEach(() => {
  localStorage.clear();
  resetNotes();
  useNotes.setState({ projectId: 'book1' });
});
afterEach(() => cleanup());

function box(props: Partial<Parameters<typeof NoteBox>[0]> = {}) {
  const onSubmit = vi.fn(async (_text: string) => {});
  const onCancel = vi.fn();
  render(<NoteBox label="Reply" draftKey="reply:n1" submitLabel="Reply" onSubmit={onSubmit} onCancel={onCancel} {...props} />);
  return { onSubmit: (props.onSubmit as typeof onSubmit | undefined) ?? onSubmit, onCancel: (props.onCancel as typeof onCancel | undefined) ?? onCancel, field: screen.getByRole('textbox', { name: 'Reply' }) };
}

describe('NoteBox', () => {
  it('keeps the text under inkcomplete:note-draft:<projectId>:<key> on each change, a prefix apart from the unsaved journal', () => {
    expect(NOTE_DRAFT_PREFIX.startsWith('inkcomplete:unsaved:')).toBe(false);
    const { field } = box();
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'H' } });
    expect(localStorage.getItem(KEY)).toBe('H');
    fireEvent.change(field, { target: { value: 'High tide' } });
    expect(localStorage.getItem(KEY)).toBe('High tide');
    fireEvent.change(field, { target: { value: '' } });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('restores the draft with “Your unsaved note is back.”', () => {
    localStorage.setItem(KEY, 'half a thought');
    const { field } = box();
    expect(field).toHaveValue('half a thought');
    expect(screen.getByText('Your unsaved note is back.')).toBeInTheDocument();
    expect(field).toHaveAccessibleDescription('Your unsaved note is back.');
    cleanup();
    localStorage.clear();
    box();
    expect(screen.queryByText('Your unsaved note is back.')).toBeNull();
  });

  it('an edit box starts with the text; a draft equal to it is not news, and keeping the text unchanged keeps no draft', () => {
    localStorage.setItem(`${NOTE_DRAFT_PREFIX}book1:edit:n1`, 'As it was');
    render(<NoteBox label="Edit note" draftKey="edit:n1" initial="As it was" submitLabel="Save" onSubmit={async () => {}} onCancel={() => {}} />);
    const field = screen.getByRole('textbox', { name: 'Edit note' });
    expect(field).toHaveValue('As it was');
    expect(screen.queryByText('Your unsaved note is back.')).toBeNull();
    fireEvent.change(field, { target: { value: 'As it was now' } });
    expect(localStorage.getItem(`${NOTE_DRAFT_PREFIX}book1:edit:n1`)).toBe('As it was now');
    fireEvent.change(field, { target: { value: 'As it was' } });
    expect(localStorage.getItem(`${NOTE_DRAFT_PREFIX}book1:edit:n1`)).toBeNull();
  });

  it('two clicks before it redraws submit once (Task 10 review I1)', async () => {
    let finish = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const { field } = box({ onSubmit });
    fireEvent.change(field, { target: { value: 'Done' } });
    const button = screen.getByRole('button', { name: 'Reply' });
    act(() => {
      button.click();
      button.click();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('removes the draft once submitted', async () => {
    const { field, onSubmit } = box();
    expect(screen.getByRole('button', { name: 'Reply' })).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('Done'));
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
  });

  it('keeps the text and the draft when saving fails', async () => {
    const onSubmit = vi.fn(async () => {
      throw new Error('disk full');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { field } = box({ onSubmit });
    fireEvent.change(field, { target: { value: 'Keep me' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this note. Try again.');
    expect(field).toHaveValue('Keep me');
    expect(localStorage.getItem(KEY)).toBe('Keep me');
  });

  it('says when the text is too long and does not submit it', () => {
    const { field, onSubmit } = box();
    fireEvent.change(field, { target: { value: 'x'.repeat(10_001) } });
    expect(screen.getByRole('alert')).toHaveTextContent('This note is too long. Shorten it to 10,000 characters or fewer.');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '😀'.repeat(10_000) } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Cancel with no text closes at once; with text it asks first', () => {
    const { field, onCancel } = box();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: 'Something' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    const ask = screen.getByRole('dialog', { name: 'Discard this note? It cannot be brought back.' });
    expect(within(ask).getByRole('button', { name: 'Discard note' })).toHaveFocus();
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Something');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard note' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('Escape cancels, asking first when there is text; the question’s own Escape goes back to writing', () => {
    const outer = vi.fn();
    const onCancel = vi.fn();
    render(
      <div onKeyDown={outer}>
        <NoteBox label="Reply" draftKey="reply:n1" submitLabel="Reply" onSubmit={async () => {}} onCancel={onCancel} />
      </div>,
    );
    const field = screen.getByRole('textbox', { name: 'Reply' });
    fireEvent.change(field, { target: { value: 'Something' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    const ask = screen.getByRole('dialog', { name: 'Discard this note? It cannot be brought back.' });
    fireEvent.keyDown(within(ask).getByRole('button', { name: 'Discard note' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe('Something');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
  });

  it('keeps no draft when no book is open', () => {
    resetNotes();
    const { field } = box();
    fireEvent.change(field, { target: { value: 'x' } });
    expect(localStorage.length).toBe(0);
  });
});
