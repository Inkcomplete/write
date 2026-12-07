import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import SceneEditor from './SceneEditor';
import ScriptEditor from './ScriptEditor';
import { docText } from './scriptLines';

afterEach(cleanup);

const editorOf = (el: HTMLElement): Editor => (el as HTMLElement & { editor: Editor }).editor;

/**
 * Chromium keeps one undo list for the whole page. Ctrl+Z in a field with nothing of its own to
 * undo asks the browser to undo the last typing it saw anywhere, which may be in the text: it then
 * sends `beforeinput` (historyUndo) to the text while the focus stays in the field.
 */
const browserUndo = (box: HTMLElement, inputType: 'historyUndo' | 'historyRedo' = 'historyUndo') => {
  const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true });
  act(() => {
    box.dispatchEvent(event);
  });
  return event;
};

const kinds = [
  {
    name: 'SceneEditor',
    mount: (body: string) => render(<SceneEditor body={body} onChange={vi.fn()} />),
    text: (e: Editor) => e.getText(),
    loaded: 'The crossing took longer.',
  },
  {
    name: 'ScriptEditor',
    mount: (body: string) => render(<ScriptEditor body={body} onChange={vi.fn()} />),
    text: (e: Editor) => docText(e.state.doc),
    loaded: 'INT. FERRY - NIGHT\n\nThe crossing took longer.',
  },
];

describe.each(kinds)('$name undo', ({ mount, text, loaded }) => {
  async function setup() {
    render(<input aria-label="Scene title" />);
    mount(loaded);
    const box = await screen.findByRole('textbox', { name: 'Scene text' });
    const editor = editorOf(box);
    const title = screen.getByRole('textbox', { name: 'Scene title' });
    return { box, editor, title, start: text(editor) };
  }

  const type = (editor: Editor, words: string) =>
    act(() => {
      editor.commands.focus('end');
      editor.view.dispatch(editor.state.tr.insertText(words));
    });

  it('an undo or redo the browser sends while the focus is in a field outside the text changes nothing', async () => {
    const { box, editor, title, start } = await setup();
    type(editor, ' Then the wind.');
    const typed = text(editor);
    expect(typed).not.toBe(start);
    act(() => title.focus());
    for (let i = 0; i < 3; i++) {
      const event = browserUndo(box);
      // nor may the browser undo it in the page behind the editor's back
      expect(event.defaultPrevented).toBe(true);
    }
    expect(text(editor)).toBe(typed);
    // and a redo that comes from outside the text does nothing either
    act(() => box.focus());
    fireEvent.keyDown(box, { key: 'z', ctrlKey: true });
    expect(text(editor)).toBe(start);
    act(() => title.focus());
    browserUndo(box, 'historyRedo');
    expect(text(editor)).toBe(start);
  });

  it('an undo the browser sends while the focus is in the text still undoes the typing', async () => {
    const { box, editor, start } = await setup();
    type(editor, ' Then the wind.');
    act(() => box.focus());
    browserUndo(box);
    expect(text(editor)).toBe(start);
    browserUndo(box, 'historyRedo');
    expect(text(editor)).toBe(`${start} Then the wind.`);
  });

  it('Ctrl+Z straight after loading leaves the text as it was loaded', async () => {
    const { box, editor, start } = await setup();
    act(() => box.focus());
    for (let i = 0; i < 3; i++) fireEvent.keyDown(box, { key: 'z', ctrlKey: true });
    browserUndo(box);
    expect(text(editor)).toBe(start);
    expect(start).toBe(loaded);
  });

  it('Ctrl+Z undoes the typing back to the text as it was loaded, and no further', async () => {
    const { box, editor, start } = await setup();
    type(editor, ' Then the wind.');
    act(() => box.focus());
    for (let i = 0; i < 5; i++) fireEvent.keyDown(box, { key: 'z', ctrlKey: true });
    expect(text(editor)).toBe(start);
    fireEvent.keyDown(box, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(text(editor)).toBe(`${start} Then the wind.`);
  });
});
