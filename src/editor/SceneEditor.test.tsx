import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import SceneEditor from './SceneEditor';

afterEach(cleanup);

/** TipTap puts the editor instance on its root element. */
const editorOf = (el: HTMLElement): Editor => (el as HTMLElement & { editor: Editor }).editor;

async function setup(body: string) {
  const onChange = vi.fn();
  const view = render(<SceneEditor body={body} onChange={onChange} />);
  const box = await screen.findByRole('textbox');
  return { onChange, box, editor: editorOf(box), view };
}

describe('SceneEditor', () => {
  it('shows the Markdown body as paragraphs with bold and italic', async () => {
    const { box } = await setup('The *river* dropped.\n\n**Low** water.');
    const paragraphs = box.querySelectorAll('p');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]!.innerHTML).toBe('The <em>river</em> dropped.');
    expect(paragraphs[1]!.innerHTML).toBe('<strong>Low</strong> water.');
  });

  it('is named Scene text, or the label it is given', async () => {
    await setup('');
    expect(screen.getByRole('textbox', { name: 'Scene text' })).toBeVisible();
    cleanup();
    render(<SceneEditor body="" onChange={vi.fn()} label="Entry text" />);
    expect(await screen.findByRole('textbox', { name: 'Entry text' })).toBeVisible();
  });

  it('reports each edit as Markdown', async () => {
    const { editor, onChange } = await setup('One.');
    act(() => {
      editor.chain().focus('end').insertContent(' Two.').run();
    });
    expect(onChange).toHaveBeenLastCalledWith('One. Two.');
  });

  it('has only paragraphs, text, bold and italic in its schema', async () => {
    const { editor } = await setup('');
    expect(Object.keys(editor.schema.nodes).sort()).toEqual(['doc', 'paragraph', 'text']);
    expect(Object.keys(editor.schema.marks).sort()).toEqual(['bold', 'italic']);
  });

  it('Shift+Enter does not lose or fuse words', async () => {
    const user = userEvent.setup();
    const { box, editor, onChange } = await setup('');
    act(() => {
      box.focus();
      editor.commands.insertContent('first');
    });
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    act(() => {
      editor.chain().insertContent('second').run();
    });
    expect(onChange).toHaveBeenLastCalledWith('first\n\nsecond');
  });

  it('reduces pasted rich content to paragraphs without fusing words', async () => {
    const { editor, onChange } = await setup('');
    act(() => {
      editor.view.pasteHTML(
        '<h1>Title</h1><p>one<br>two <u>three</u></p><ul><li>four</li><li><b>five</b></li></ul><hr><blockquote>six</blockquote>',
        new Event('paste') as ClipboardEvent, // jsdom has no ClipboardEvent
      );
    });
    expect(onChange).toHaveBeenLastCalledWith('Title\n\none two three\n\nfour\n\n**five**\n\nsix');
  });

  it('keeps its content when the body prop changes (content is set once per mount)', async () => {
    const { editor, view, onChange } = await setup('Start.');
    act(() => {
      editor.chain().focus('end').insertContent(' More').run();
    });
    view.rerender(<SceneEditor body="Something else." onChange={onChange} />);
    expect(editor.getText()).toBe('Start. More');
    expect(editor.state.selection.from).toBe(editor.state.doc.content.size - 1);
  });
});
