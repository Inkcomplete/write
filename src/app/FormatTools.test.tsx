// Text formatting (Task 4): the six buttons above the text, beside a real SceneEditor.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Editor } from '@tiptap/core';
import SceneEditor from '../editor/SceneEditor';
import FormatTools from './FormatTools';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LABELS = [
  'Bold (Ctrl+B)',
  'Italic (Ctrl+I)',
  'Underline (Ctrl+U)',
  'Strike through (Ctrl+Shift+X)',
  'Bullet list (Ctrl+Shift+8)',
  'Numbered list (Ctrl+Shift+7)',
];
const KEYS = ['B', 'I', 'U', 'Shift+X', 'Shift+8', 'Shift+7'];

function Harness({ body, onChange }: { body: string; onChange(body: string): void }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  return (
    <>
      <FormatTools editor={editor} />
      <SceneEditor body={body} onChange={onChange} onEditor={setEditor} />
    </>
  );
}

async function setup(body: string) {
  const onChange = vi.fn();
  render(<Harness body={body} onChange={onChange} />);
  const box = await screen.findByRole('textbox', { name: 'Scene text' });
  const editor = (box as HTMLElement & { editor: Editor }).editor;
  const group = screen.getByRole('group', { name: 'Text formatting' });
  // The buttons come alive once the editor is there.
  await waitFor(() => expect(within(group).getByRole('button', { name: LABELS[0] })).toBeEnabled());
  return { onChange, box, editor, group };
}

const pressed = (group: HTMLElement) => within(group).getAllByRole('button').map((b) => b.getAttribute('aria-pressed'));

describe('FormatTools', () => {
  it('shows six buttons in order, named with their shortcut, in a group named Text formatting', async () => {
    const { group } = await setup('one');
    expect(group).toHaveClass('format-tools');
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(LABELS);
    buttons.forEach((b, i) => {
      expect(b).toHaveAccessibleName(LABELS[i]!);
      expect(b).toHaveAttribute('title', LABELS[i]);
      expect(b).toHaveAttribute('aria-keyshortcuts', `Control+${KEYS[i]} Meta+${KEYS[i]}`);
    });
  });

  it('each button toggles its format on the selection and keeps the focus in the text', async () => {
    const user = userEvent.setup();
    const { onChange, box, editor, group } = await setup('one');
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 4 });
    });
    await user.click(within(group).getByRole('button', { name: 'Strike through (Ctrl+Shift+X)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('~~one~~'));
    await waitFor(() => expect(document.activeElement).toBe(box));
    await user.click(within(group).getByRole('button', { name: 'Bullet list (Ctrl+Shift+8)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('<!-- list -->\n\n- ~~one~~'));
    await waitFor(() => expect(document.activeElement).toBe(box));
    // The selection stayed on the word: the other marks go on it too.
    await user.click(within(group).getByRole('button', { name: 'Bold (Ctrl+B)' }));
    await user.click(within(group).getByRole('button', { name: 'Italic (Ctrl+I)' }));
    await user.click(within(group).getByRole('button', { name: 'Underline (Ctrl+U)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('<!-- list -->\n\n- <u>~~***one***~~</u>'));
    await user.click(within(group).getByRole('button', { name: 'Numbered list (Ctrl+Shift+7)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('<!-- list -->\n\n1. <u>~~***one***~~</u>'));
    await user.click(within(group).getByRole('button', { name: 'Numbered list (Ctrl+Shift+7)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('<u>~~***one***~~</u>'));
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

  it('from the keyboard, the focus goes back to the text', async () => {
    const user = userEvent.setup();
    const { onChange, box, editor, group } = await setup('one');
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 4 });
    });
    const bold = within(group).getByRole('button', { name: 'Bold (Ctrl+B)' });
    bold.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('**one**'));
    await waitFor(() => expect(document.activeElement).toBe(box));
  });

  it('aria-pressed follows the caret', async () => {
    const { editor, group } = await setup('plain **bold**\n\n<!-- list -->\n\n- item\n\n    1. numbered');
    act(() => {
      editor.commands.setTextSelection(10); // inside "bold"
    });
    await waitFor(() => expect(pressed(group)).toEqual(['true', 'false', 'false', 'false', 'false', 'false']));
    act(() => {
      editor.commands.setTextSelection(3); // inside "plain"
    });
    await waitFor(() => expect(pressed(group)).toEqual(['false', 'false', 'false', 'false', 'false', 'false']));
    // Inside the numbered item, which is inside a bullet item: only the nearest list counts.
    const end = editor.state.doc.content.size;
    act(() => {
      editor.commands.setTextSelection(end - 5);
    });
    await waitFor(() => expect(pressed(group)).toEqual(['false', 'false', 'false', 'false', 'false', 'true']));
    // In the bullet item itself.
    let itemPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'item') itemPos = pos + 2;
    });
    act(() => {
      editor.commands.setTextSelection(itemPos);
    });
    await waitFor(() => expect(pressed(group)).toEqual(['false', 'false', 'false', 'false', 'true', 'false']));
  });

  it('a selection over several paragraphs: Bullet list makes one list of them, and the pressed button turns it off (Task 4 review, Important 1)', async () => {
    const user = userEvent.setup();
    const { onChange, editor, group } = await setup('Aldar\n\nBrea\n\nCai');
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    });
    const button = within(group).getByRole('button', { name: 'Bullet list (Ctrl+Shift+8)' });
    await user.click(button);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('<!-- list -->\n\n- Aldar\n\n- Brea\n\n- Cai'));
    await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'));
    await user.click(within(group).getByRole('button', { name: 'Numbered list (Ctrl+Shift+7)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('<!-- list -->\n\n1. Aldar\n\n2. Brea\n\n3. Cai'));
    await user.click(within(group).getByRole('button', { name: 'Numbered list (Ctrl+Shift+7)' }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('Aldar\n\nBrea\n\nCai'));
  });

  it('a button whose command cannot act is disabled, and comes back when it can (Task 4 review, minor 4)', async () => {
    const { editor, group } = await setup('Words.\n\n![A gull](images/abcdefghijkl.jpg)\n\nMore.');
    let picture = -1;
    editor.state.doc.forEach((node, offset) => {
      if (node.type.name === 'picture') picture = offset;
    });
    act(() => {
      editor.commands.setNodeSelection(picture);
    });
    const bullet = within(group).getByRole('button', { name: 'Bullet list (Ctrl+Shift+8)' });
    await waitFor(() => expect(bullet).toBeDisabled());
    expect(within(group).getByRole('button', { name: 'Numbered list (Ctrl+Shift+7)' })).toBeDisabled();
    act(() => {
      editor.commands.setTextSelection(2);
    });
    await waitFor(() => expect(bullet).toBeEnabled());
  });

  it('the buttons are disabled until there is an editor', () => {
    render(<FormatTools editor={null} />);
    const buttons = within(screen.getByRole('group', { name: 'Text formatting' })).getAllByRole('button');
    expect(buttons).toHaveLength(6);
    for (const b of buttons) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('aria-pressed', 'false');
    }
  });

  it('says Cmd on a Mac', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    render(<FormatTools editor={null} />);
    const names = within(screen.getByRole('group', { name: 'Text formatting' }))
      .getAllByRole('button')
      .map((b) => b.getAttribute('title'));
    expect(names).toEqual(LABELS.map((l) => l.replace('Ctrl', 'Cmd')));
    expect(screen.getByRole('button', { name: 'Bold (Cmd+B)' })).toBeVisible();
  });
});
