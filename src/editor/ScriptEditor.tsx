import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, Node } from '@tiptap/core';
import Text from '@tiptap/extension-text';
import History from '@tiptap/extension-history';
import Placeholder from '@tiptap/extension-placeholder';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { LineType } from '../screenplay/fountain';
import {
  blankLineTransaction,
  copiedText,
  deleteLinesTransaction,
  docEnding,
  docText,
  enterTransaction,
  insertLines,
  pastedLines,
  scriptContent,
  settleTransaction,
  shiftEnterTransaction,
  sliceLines,
  tabTransaction,
  textSlice,
} from './scriptLines';

/** The script's top node: its lines, and what comes before the first and after the last (scriptLines.ts). */
const ScriptDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: 'line+',
  addAttributes() {
    return { lead: { default: '', rendered: false }, trail: { default: '', rendered: false } };
  },
});

/** One Fountain line: a block whose type is an attribute, so changing it can never drop its text. */
const Line = Node.create({
  name: 'line',
  group: 'block',
  content: 'text*',
  marks: '',
  defining: true,
  addAttributes() {
    return {
      lineType: { default: 'action', rendered: false },
      gap: { default: null, rendered: false },
      origin: { default: null, rendered: false },
    };
  },
  parseHTML() {
    return [{ tag: 'p' }, { tag: 'div' }, { tag: 'li' }, { tag: 'h1' }, { tag: 'h2' }, { tag: 'h3' }, { tag: 'blockquote' }];
  },
  renderHTML({ node }) {
    // the blank lines before it, shown as space above (the gap's bytes stay in the attribute)
    const blanks = Math.max(0, ((node.attrs.gap as string | null) ?? '').split(/\r\n|\r|\n/).length - 2);
    const attrs: Record<string, string> = { class: 'line', 'data-line-type': node.attrs.lineType as string };
    if (blanks > 0) attrs['data-blank-lines'] = String(Math.min(blanks, 3));
    return ['p', attrs, 0];
  },
});

const scriptKey = new PluginKey('scriptLines');

/**
 * Tab, Shift+Tab, Enter, Shift+Enter, Backspace and Delete as Task 3 and F19 say; paste read as
 * Fountain; settle after every change. Escape then Tab leaves the editor (Tab is the browser's own
 * again for that one key press), so keyboard users are never trapped.
 */
const ScriptKeys = Extension.create({
  name: 'scriptKeys',
  priority: 1000,
  addProseMirrorPlugins() {
    let leaving = false;
    return [
      new Plugin({
        key: scriptKey,
        appendTransaction: (transactions, _old, state) =>
          transactions.some((t) => t.docChanged) ? settleTransaction(state) : null,
        props: {
          handleKeyDown(view, event) {
            if (event.isComposing) return false;
            const leave = leaving;
            leaving = false;
            if (event.key === 'Escape') {
              leaving = true;
              return false;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return false;
            const run = (tr: ReturnType<typeof tabTransaction>) => {
              if (tr) view.dispatch(tr);
              return true;
            };
            if (event.key === 'Tab') return leave ? false : run(tabTransaction(view.state, event.shiftKey));
            if (event.key === 'Enter') return run(event.shiftKey ? shiftEnterTransaction(view.state) : enterTransaction(view.state));
            if (event.key === 'Backspace' || event.key === 'Delete') {
              const tr = deleteLinesTransaction(view.state) ?? blankLineTransaction(view.state, event.key === 'Delete');
              return tr ? run(tr) : false;
            }
            return false;
          },
          handleDOMEvents: {
            blur() {
              leaving = false;
              return false;
            },
          },
          handlePaste(view, event, slice) {
            const text = event.clipboardData?.getData('text/plain');
            const pasted = text ? pastedLines(text, docEnding(view.state.doc)) : { lines: sliceLines(slice), endsWithBreak: false };
            view.dispatch(insertLines(view.state, pasted));
            return true;
          },
          clipboardTextSerializer: (slice) => copiedText(slice),
          clipboardTextParser: (text, _context, _plain, view) => textSlice(view.state.schema, text, docEnding(view.state.doc)),
        },
      }),
    ];
  },
});

/**
 * Edits one screenplay scene or note page (a .fountain file) line by line. `body` is read once,
 * when the editor mounts (give it a new `key` for different content); `onChange` gets the whole
 * Fountain text after each edit that changes it, the same contract as SceneEditor, so the journal,
 * autosave and sync are the prose editor's. Opening and leaving without typing calls nothing, so
 * the file is not written. No assistant (it comes to screenplays later).
 */
export default function ScriptEditor({
  body,
  onChange,
  label = 'Scene text',
  emptyType = 'scene',
}: {
  body: string;
  onChange(body: string): void;
  /** The text box's name for screen readers. */
  label?: string;
  /** The type of the one line of an empty script. */
  emptyType?: LineType;
}) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const last = useRef(body);
  const [content] = useState(() => scriptContent(body, emptyType));

  const editor = useEditor({
    extensions: [ScriptDocument, Line, Text, History, Placeholder.configure({ placeholder: 'Start writing…' }), ScriptKeys],
    content,
    editorProps: {
      attributes: { 'aria-label': label, 'aria-multiline': 'true', class: 'manuscript script', spellcheck: 'true' },
    },
    onUpdate: ({ editor: e }) => {
      const text = docText(e.state.doc);
      if (text === last.current) return;
      last.current = text;
      onChangeRef.current(text);
    },
  });

  return (
    <div className="scene-text script-text">
      <EditorContent editor={editor} />
    </div>
  );
}
