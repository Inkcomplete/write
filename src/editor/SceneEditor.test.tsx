import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import SceneEditor from './SceneEditor';
import { mdToDoc } from './markdown';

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

  it('opens a text with a picture line as a picture, without reporting a change; with no source it is a placeholder', async () => {
    const body = 'One.\n\n![A heron](images/abcdefghij12.jpg "At dawn")\n\nTwo.';
    const { box, onChange, editor } = await setup(body);
    const figure = box.querySelector('figure.picture')!;
    expect(figure).not.toBeNull();
    expect(figure.textContent).toContain('A heron');
    expect(figure.textContent).toContain('Picture not on this device yet.');
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      editor.chain().focus('end').insertContent(' Three.').run();
    });
    expect(onChange).toHaveBeenLastCalledWith('One.\n\n![A heron](images/abcdefghij12.jpg "At dawn")\n\nTwo. Three.');
  });

  it('reports each edit as Markdown', async () => {
    const { editor, onChange } = await setup('One.');
    act(() => {
      editor.chain().focus('end').insertContent(' Two.').run();
    });
    expect(onChange).toHaveBeenLastCalledWith('One. Two.');
  });

  it('has paragraphs, pictures, lists, text, bold, italic, strike and underline in its schema', async () => {
    const { editor } = await setup('');
    expect(Object.keys(editor.schema.nodes).sort()).toEqual(['bulletList', 'doc', 'listItem', 'orderedList', 'paragraph', 'picture', 'text']);
    expect(Object.keys(editor.schema.marks).sort()).toEqual(['bold', 'italic', 'strike', 'underline']);
    // An item holds one paragraph, then any lists inside it.
    expect(editor.schema.nodes.listItem!.spec.content).toBe('paragraph (bulletList | orderedList)*');
  });

  it('opens a stored list, strike and underline, and reports no change', async () => {
    // Two top-level lists of one kind side by side: each has its own marker line, and they stay two.
    const body = '<!-- list -->\n\n- one\n\n    1. two\n\n<!-- list -->\n\n- three\n\n~~gone~~ <u>kept</u>';
    const { box, onChange, editor } = await setup(body);
    expect(box.querySelector('ul > li > ol > li')?.textContent).toBe('two');
    expect(box.querySelectorAll(':scope > ul')).toHaveLength(2);
    expect(box.querySelector('s')?.textContent).toBe('gone');
    expect(box.querySelector('u')?.textContent).toBe('kept');
    // The editor holds exactly what was read, and a transaction through it (no change to the text)
    // is handled synchronously, appended transactions included: nothing was left to shape or report.
    expect(editor.state.doc.toJSON()).toEqual(editor.schema.nodeFromJSON(mdToDoc(body)).toJSON());
    act(() => {
      editor.view.dispatch(editor.state.tr.setMeta('probe', true));
    });
    expect(editor.state.doc.toJSON()).toEqual(editor.schema.nodeFromJSON(mdToDoc(body)).toJSON());
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      editor.chain().focus('end').insertContent('!').run();
    });
    // Typed at the end of underlined words, as at the end of bold ones, it is underlined too.
    expect(onChange).toHaveBeenLastCalledWith('<!-- list -->\n\n- one\n\n    1. two\n\n<!-- list -->\n\n- three\n\n~~gone~~ <u>kept!</u>');
    expect(box.querySelectorAll(':scope > ul')).toHaveLength(2);
  });

  it('typing "- " or "1. " at the start of a paragraph stays text', async () => {
    const user = userEvent.setup();
    const { box, onChange } = await setup('');
    await user.click(box);
    await user.keyboard('- one{Enter}1. two');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('- one\n\n1. two'));
    expect(box.querySelector('ul, ol')).toBeNull();
  });

  it('typing ~~word~~ strikes it, as **word** bolds it', async () => {
    const user = userEvent.setup();
    const { box, onChange } = await setup('');
    await user.click(box);
    await user.keyboard('a ~~word~~ b');
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('a ~~word~~ b'));
    expect(box.querySelector('s')?.textContent).toBe('word');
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

  it('reduces pasted rich content to what the editor holds, keeping lists and underline, without fusing words', async () => {
    const { editor, onChange } = await setup('');
    act(() => {
      editor.view.pasteHTML(
        '<h1>Title</h1><p>one<br>two <u>three</u></p><ul><li>four</li><li><b>five</b></li></ul><hr><blockquote>six</blockquote>',
        new Event('paste') as ClipboardEvent, // jsdom has no ClipboardEvent
      );
    });
    expect(onChange).toHaveBeenLastCalledWith('Title\n\none two <u>three</u>\n\n<!-- list -->\n\n- four\n\n- **five**\n\nsix');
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

describe('SceneEditor with the writer’s notes (Task 6a)', () => {
  it('draws the notes it is given, and saves exactly what it saves without them', async () => {
    const { makeAnchor, plainTextOfMarkdown } = await import('../notes/anchor');
    const body = 'The river *dropped*.\n\nLow water at dawn.';
    const plain = plainTextOfMarkdown(body);
    const at = plain.indexOf('Low water');
    const note = { id: 'n1', target: { kind: 'scene', id: 's1', anchor: makeAnchor(plain, at, at + 9) } } as never;
    const onChange = vi.fn();
    const noteMarks = {
      notes: () => [note],
      onPlacements: vi.fn(),
      activeId: () => null,
      onActivate: vi.fn(),
      onAdd: vi.fn(),
      onJump: vi.fn(),
    };
    render(<SceneEditor body={body} onChange={onChange} noteMarks={noteMarks} />);
    const box = await screen.findByRole('textbox');
    expect(box.querySelector('.postit-mark')?.textContent).toBe('Low water');
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      editorOf(box).chain().focus('end').insertContent(' Then rain.').run();
    });
    expect(onChange).toHaveBeenLastCalledWith('The river *dropped*.\n\nLow water at dawn. Then rain.');
    expect(noteMarks.onPlacements).toHaveBeenCalled();
  });
});

describe('SceneEditor: the notes refresh when the writer leaves (6a review I2)', () => {
  it('one scene switch with one changed note writes one refresh; plugins registered again mid-visit write none', async () => {
    const { makeAnchor, plainTextOfMarkdown } = await import('../notes/anchor');
    const { useNotes } = await import('../notes/useNotes');
    const { Plugin, PluginKey } = await import('@tiptap/pm/state');
    const real = useNotes.getState().refreshAnchors;
    const refresh = vi.fn().mockResolvedValue(undefined);
    useNotes.setState({ refreshAnchors: refresh as never });
    try {
      const body = 'The broken pane again.\n\nLow water at dawn.';
      const plain = plainTextOfMarkdown(body);
      const at = plain.indexOf('broken pane');
      const note = { id: 'n1', target: { kind: 'scene', id: 's1', anchor: makeAnchor(plain, at, at + 11) } } as never;
      const noteMarks = { notes: () => [note], onPlacements: vi.fn(), activeId: () => null, onActivate: vi.fn(), onAdd: vi.fn(), onJump: vi.fn() };
      const view = render(<SceneEditor key="s1" body={body} onChange={() => {}} noteMarks={noteMarks} />);
      const box = await screen.findByRole('textbox');
      const editor = editorOf(box);
      act(() => {
        editor.commands.setTextSelection(12);
        editor.commands.insertContent('old ');
      });
      // A plugin registered and removed mid-visit rebuilds every plugin view: nothing is written.
      act(() => {
        const key = new PluginKey('probe');
        editor.registerPlugin(new Plugin({ key }));
        editor.unregisterPlugin(key);
      });
      expect(refresh).not.toHaveBeenCalled();
      view.rerender(<SceneEditor key="s2" body="Another scene." onChange={() => {}} />);
      await new Promise((r) => setTimeout(r, 20));
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(refresh.mock.calls[0]![0]).toEqual([{ noteId: 'n1', target: { kind: 'scene', id: 's1', anchor: expect.objectContaining({ quote: 'broken old pane' }) } }]);
    } finally {
      useNotes.setState({ refreshAnchors: real });
    }
  });
});
