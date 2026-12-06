import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, Node } from '@tiptap/core';
import Text from '@tiptap/extension-text';
import History from '@tiptap/extension-history';
import Placeholder from '@tiptap/extension-placeholder';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { LineType } from '../screenplay/fountain';
import { TYPE_LABELS } from '../screenplay/lineTypes';
import {
  blankLineTransaction,
  caretLineType,
  copiedText,
  deleteLinesTransaction,
  docEnding,
  docText,
  enterTransaction,
  insertLines,
  lineTypes,
  pastedLines,
  scriptContent,
  setTypeTransaction,
  settleTransaction,
  shiftEnterTransaction,
  sliceLines,
  tabTransaction,
  textSlice,
} from './scriptLines';

/** Said to screen readers of a line the editor keeps exactly as written (type `raw`). */
export const KEPT_AS_WRITTEN = 'Kept as written';

/** What the Line type picker (in the inspector and, on narrow screens, the scene header) asks of the editor. */
export interface ScriptControl {
  /** Gives the line the caret is in (or every line a selection touches) this type, as Tab would, and returns focus to the text. */
  setType(type: Exclude<LineType, 'raw'>): void;
}

const typeName = (type: LineType): string => (type === 'raw' ? KEPT_AS_WRITTEN : TYPE_LABELS[type]);

/**
 * What a screen reader is told after an edit: the new type of the line the caret is in, and the new
 * type of any other line the edit changed (an empty line in a dialogue block ends the block, so the
 * line after it reads as Action). Only edits count; moving the caret says nothing.
 */
export function typeAnnouncement(before: { types: LineType[]; caret: number }, after: { types: LineType[]; caret: number }): string {
  const said: string[] = [];
  if (before.types[before.caret] !== after.types[after.caret]) said.push(typeName(after.types[after.caret]!));
  if (before.types.length === after.types.length) {
    after.types.forEach((type, i) => {
      if (i === after.caret || type === before.types[i]) return;
      const which = i === after.caret + 1 ? 'Next line' : i === after.caret - 1 ? 'Previous line' : `Line ${i + 1}`;
      said.push(`${which} is now ${typeName(type)}`);
    });
  }
  return said.join('. ');
}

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
    if (node.attrs.lineType === 'raw') attrs['aria-description'] = KEPT_AS_WRITTEN;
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
  onLineType,
  control,
}: {
  body: string;
  onChange(body: string): void;
  /** The text box's name for screen readers. */
  label?: string;
  /** The type of the one line of an empty script. */
  emptyType?: LineType;
  /** Told the type of the line the caret is in, whenever it changes (for the Line type picker). */
  onLineType?(type: LineType): void;
  /** Filled with the picker's way in while the editor is mounted. */
  control?: MutableRefObject<ScriptControl | null>;
}) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const onLineTypeRef = useRef(onLineType);
  useEffect(() => {
    onLineTypeRef.current = onLineType;
  }, [onLineType]);
  const last = useRef(body);
  const [announcement, setAnnouncement] = useState('');
  const seen = useRef<{ types: LineType[]; caret: number; reported: LineType | null } | null>(null);
  const [content] = useState(() => scriptContent(body, emptyType));

  const editor = useEditor({
    extensions: [ScriptDocument, Line, Text, History, Placeholder.configure({ placeholder: 'Start writing…' }), ScriptKeys],
    content,
    editorProps: {
      attributes: { 'aria-label': label, 'aria-multiline': 'true', class: 'manuscript script', spellcheck: 'true' },
    },
    onTransaction: ({ editor: e, transaction }) => {
      const state = e.state;
      const now = { types: lineTypes(state.doc), caret: 0, reported: null as LineType | null };
      const type = caretLineType(state);
      now.caret = state.doc.resolve(state.selection.from).index(0);
      const before = seen.current;
      if (before && transaction.docChanged) {
        const said = typeAnnouncement(before, now);
        if (said) setAnnouncement(said);
      }
      now.reported = before?.reported ?? null;
      if (now.reported !== type) {
        now.reported = type;
        onLineTypeRef.current?.(type);
      }
      seen.current = now;
    },
    onUpdate: ({ editor: e }) => {
      const text = docText(e.state.doc);
      if (text === last.current) return;
      last.current = text;
      onChangeRef.current(text);
    },
  });

  useEffect(() => {
    if (!editor) return;
    const type = caretLineType(editor.state);
    seen.current = { types: lineTypes(editor.state.doc), caret: editor.state.doc.resolve(editor.state.selection.from).index(0), reported: type };
    onLineTypeRef.current?.(type);
    if (!control) return;
    control.current = {
      setType(to) {
        const tr = setTypeTransaction(editor.state, to);
        if (tr) editor.view.dispatch(tr);
        else if (caretLineType(editor.state) !== to && caretLineType(editor.state) !== 'raw') setAnnouncement(`This line cannot be ${typeName(to)} here`);
        editor.view.focus();
      },
    };
    return () => {
      control.current = null;
    };
  }, [editor, control]);

  return (
    <div className="scene-text script-text">
      <EditorContent editor={editor} />
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
