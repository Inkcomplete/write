// Undo and redo reach the text only from the text itself.
//
// Chromium keeps a single undo list for the whole page, shared by every text field and the editor.
// Ctrl+Z in a field that has nothing of its own to undo (an empty scene title, say) makes the
// browser undo the last typing it saw anywhere: it sends `beforeinput` with inputType
// `historyUndo` (or `historyRedo`) to the editor, though the focus stays in the field.
// prosemirror-history answers any such event with the editor's own undo, so three presses in the
// title emptied the scene (and the browser, left alone, would change the text behind the editor's
// back). This plugin, ahead of the history, cancels those events whenever the editor does not have
// the focus. From inside the text they are left to the history as before, and the editor's own keys
// (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y) are untouched.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

export const focusedUndoKey = new PluginKey('focusedUndo');

export const FocusedUndo = Extension.create({
  name: 'focusedUndo',
  // Before History (priority 100): ProseMirror asks plugins in order and stops at the first that
  // takes the event.
  priority: 1000,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: focusedUndoKey,
        props: {
          handleDOMEvents: {
            beforeinput(view, event) {
              const { inputType } = event as InputEvent;
              if (inputType !== 'historyUndo' && inputType !== 'historyRedo') return false;
              if (view.hasFocus()) return false;
              event.preventDefault();
              return true;
            },
          },
        },
      }),
    ];
  },
});
