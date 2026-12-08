import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, Node, type AnyExtension, type Editor } from '@tiptap/core';
import Text from '@tiptap/extension-text';
import History from '@tiptap/extension-history';
import Placeholder from '@tiptap/extension-placeholder';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { closeHistory, undo } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { LineType } from '../screenplay/fountain';
import { TYPE_LABELS } from '../screenplay/lineTypes';
import { ContinueButtons, type EditorAssistant } from './SceneEditor';
import { FixAsYouType } from './fixPlugin';
import { Continue, continueShown } from './continuePlugin';
import { Notes } from './notesPlugin';
import { NoteMarks, WORDS_KEPT_META, type NoteMarksOptions } from './noteMarksPlugin';
import { FocusedUndo } from './focusedUndo';
import { FocusExtension } from './focusExtension';
import {
  blankLineTransaction,
  caretLineType,
  copiedLines,
  deleteTransaction,
  docEnding,
  docText,
  droppedSlice,
  enterTransaction,
  insertLines,
  lineTypes,
  ownPasted,
  pastedLines,
  readCopied,
  scriptContent,
  setTypeTransaction,
  settleTransaction,
  shiftEnterTransaction,
  tabTransaction,
  textSlice,
  typeOverTransaction,
} from './scriptLines';

/** Said to screen readers of a line the editor keeps exactly as written (type `raw`). */
export const KEPT_AS_WRITTEN = 'Kept as written';

/** What the Line type picker (in the inspector and, on narrow screens, the scene header) asks of the editor. */
export interface ScriptControl {
  /**
   * Gives the line the caret is in (or every line a selection touches) this type, as Tab would, and
   * returns focus to the text unless `toText` is false (an arrow key in the picker keeps focus there).
   */
  setType(type: Exclude<LineType, 'raw'>, toText?: boolean): void;
  /** Focus has left the picker: the next arrow key starts a new run from the line as it then is. */
  endRun(): void;
}

/**
 * The undo history's plugin key name: a transaction carrying it sets the history outright (as undo
 * and redo themselves do). Used to put the history back as it was before a run that changed nothing.
 */
const HISTORY_META = 'history$';
const historyOf = (state: EditorState): unknown => state.plugins.find((p) => (p as unknown as { key: string }).key === HISTORY_META)?.getState(state);

const typeName = (type: LineType): string => (type === 'raw' ? KEPT_AS_WRITTEN : TYPE_LABELS[type]);

/**
 * What a screen reader is told after an edit: the new type of the line the caret is in, when the
 * edit changed it. Other lines are not named, so typing is not interrupted by news of lines the
 * writer is not on. Only edits count; moving the caret says nothing.
 */
export function typeAnnouncement(before: { types: LineType[]; caret: number }, after: { types: LineType[]; caret: number }): string {
  return before.types[before.caret] === after.types[after.caret] ? '' : typeName(after.types[after.caret]!);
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
      chosen: { default: null, rendered: false },
      written: { default: null, rendered: false },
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

/** The HTML attribute that carries the editor's own copy (copiedLines) on the clipboard. */
const COPY_ATTR = 'data-script-copy';

/**
 * Copy and cut (ruling P5): text/plain is what other apps get (copiedLines); text/html carries,
 * beside the copied lines as HTML, the editor's own copy (each line's visible text, type and whole
 * flag; ruling P7), so a paste back here gives the selected visible characters and, for whole lines,
 * their types, and never shows a hidden mark as text.
 */
function writeClipboard(view: EditorView, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data || view.state.selection.empty) return false;
  const copied = copiedLines(view.state);
  const { dom } = view.serializeForClipboard(view.state.selection.content());
  let holder = dom.firstElementChild;
  if (!holder) {
    holder = dom.ownerDocument.createElement('span');
    dom.appendChild(holder);
  }
  holder.setAttribute(COPY_ATTR, JSON.stringify({ lines: copied.lines }));
  event.preventDefault();
  data.clearData();
  data.setData('text/html', dom.innerHTML);
  data.setData('text/plain', copied.text);
  return true;
}

/**
 * The editor's own copy on a clipboard whose plain text is `text`, or null for text from anywhere
 * else. Any page can write this HTML, so readCopied trusts it only as far as ruling P7 allows.
 */
function ownCopy(html: string, text: string) {
  if (!html.includes(COPY_ATTR)) return null;
  const json = new DOMParser().parseFromString(html, 'text/html').querySelector(`[${COPY_ATTR}]`)?.getAttribute(COPY_ATTR);
  return json ? readCopied(json, text) : null;
}

/** Keys that are only held down with another (Shift before Shift+Tab): they neither disarm nor do anything. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS']);

/**
 * Tab, Shift+Tab, Enter, Shift+Enter, Backspace and Delete as Task 3 and F19 say; copy and cut as
 * ruling P5 says (writeClipboard); paste read as Fountain, or as the editor's own copy; settle
 * after every change. Escape then Tab leaves the editor (Tab is the browser's own
 * again for that one key press), so keyboard users are never trapped.
 */
const ScriptKeys = Extension.create<{ emptyType: LineType; escapeLeaves: () => boolean }>({
  name: 'scriptKeys',
  priority: 1000,
  addOptions() {
    return { emptyType: 'scene', escapeLeaves: () => true };
  },
  addProseMirrorPlugins() {
    let leaving = false;
    const { emptyType, escapeLeaves } = this.options;
    return [
      new Plugin({
        key: scriptKey,
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          // TipTap's clearDocument resets a script that shows no text after an edit over the whole
          // document to default attributes, which would drop the bytes of a line that is only a
          // forcing mark (`@`); the editor clears the whole text itself (clearSelection).
          const settled = settleTransaction(state);
          // (settling changes no word of the writer's: a note whose line it rewrites is looked for there again)
          if (settled) return settled.setMeta('preventClearDocument', true).setMeta(WORDS_KEPT_META, true);
          return state.doc.textContent === '' ? state.tr.setMeta('preventClearDocument', true) : null;
        },
        props: {
          handleKeyDown(view, event) {
            if (event.isComposing || MODIFIER_KEYS.has(event.key)) return false;
            const leave = leaving;
            leaving = false;
            if (event.key === 'Escape') {
              // In focus mode Escape is focus mode's (it leaves it): the next Tab stays the editor's (F28).
              leaving = escapeLeaves();
              return false;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) return false;
            // A continuation on screen: Tab accepts it (the Continue extension takes the key), it
            // neither changes the line type nor leaves the editor (F9).
            if (event.key === 'Tab' && !event.shiftKey && continueShown(view.state)) return false;
            const run = (tr: ReturnType<typeof tabTransaction>) => {
              if (tr) view.dispatch(tr);
              return true;
            };
            if (event.key === 'Tab') return leave ? false : run(tabTransaction(view.state, event.shiftKey)?.setMeta(WORDS_KEPT_META, true) ?? null);
            if (event.key === 'Enter') return run(event.shiftKey ? shiftEnterTransaction(view.state) : enterTransaction(view.state));
            if (event.key === 'Backspace' || event.key === 'Delete') {
              const tr = deleteTransaction(view.state, emptyType) ?? blankLineTransaction(view.state, event.key === 'Delete');
              return tr ? run(tr) : false;
            }
            return false;
          },
          handleTextInput(view, from, to, text) {
            const sel = view.state.selection;
            if (sel.from !== from || sel.to !== to) return false;
            const tr = typeOverTransaction(view.state, text);
            if (tr) view.dispatch(tr);
            return !!tr;
          },
          handleDOMEvents: {
            blur() {
              leaving = false;
              return false;
            },
            copy(view, event) {
              return writeClipboard(view, event as ClipboardEvent);
            },
            cut(view, event) {
              if (!writeClipboard(view, event as ClipboardEvent)) return false;
              // Cutting whole lines takes them out as Backspace does (the last line keeps its type).
              const tr = deleteTransaction(view.state, emptyType) ?? view.state.tr.deleteSelection();
              view.dispatch(tr.scrollIntoView().setMeta('uiEvent', 'cut'));
              return true;
            },
          },
          handlePaste(view, event, slice) {
            const data = event.clipboardData;
            const text = data?.getData('text/plain') || slice.content.textBetween(0, slice.content.size, '\n');
            const ending = docEnding(view.state.doc);
            const own = data ? ownCopy(data.getData('text/html'), text) : null;
            view.dispatch(insertLines(view.state, own ? ownPasted(own, ending) : pastedLines(text, ending)));
            return true;
          },
          // (a paste never uses the slice: handlePaste reads the clipboard; a drag inside the editor does)
          transformPasted: (slice) => droppedSlice(slice),
          clipboardTextSerializer: (_slice, view) => copiedLines(view.state).text,
          clipboardTextParser: (text, _context, _plain, view) => textSlice(view.state.schema, text, docEnding(view.state.doc)),
        },
      }),
    ];
  },
});

/**
 * The assistant's extensions in a screenplay, as SceneEditor's for prose (same switches, same
 * options), each told it works on script lines (F29): fixes and notes' suggestions only where they
 * keep every line's type and hidden marks, continuations as at most one element (scriptAssist.ts).
 */
function assistantExtensions(assistant: EditorAssistant | undefined): AnyExtension[] {
  if (!assistant) return [];
  const { projectId, sceneId, names, loadContext, notes } = assistant;
  const extensions: AnyExtension[] = [FixAsYouType.configure({ projectId, sceneId, names, script: true })];
  if (loadContext) extensions.push(Continue.configure({ projectId, sceneId, loadContext, script: true }));
  if (loadContext && notes) extensions.push(Notes.configure({ projectId, sceneId, loadContext, ...notes, script: true }));
  return extensions;
}

/**
 * Edits one screenplay scene or note page (a .fountain file) line by line. `body` is read once,
 * when the editor mounts (give it a new `key` for different content); `onChange` gets the whole
 * Fountain text after each edit that changes it, the same contract as SceneEditor, so the journal,
 * autosave and sync are the prose editor's. Opening and leaving without typing calls nothing, so
 * the file is not written. `assistant` (read once, like `body`) switches the assistant on, as in
 * SceneEditor; a note page gets none. `noteMarks` (read once; its functions are read live) shows the
 * writer's notes on words, as in SceneEditor (step 5b, Task 11b): decorations only, never part of
 * the text, the undo history or what is saved.
 */
export default function ScriptEditor({
  body,
  onChange,
  label = 'Scene text',
  emptyType = 'scene',
  onLineType,
  control,
  assistant,
  noteMarks,
  onEditor,
  escapeLeaves = true,
}: {
  body: string;
  onChange(body: string): void;
  /** The text box's name for screen readers. */
  label?: string;
  /** Whether Escape, then Tab, leaves the editor (read at each key); false in focus mode, whose Escape it is (F28). */
  escapeLeaves?: boolean;
  /** The type of the one line of an empty script. */
  emptyType?: LineType;
  /** Told the type of the line the caret is in, whenever it changes (for the Line type picker). */
  onLineType?(type: LineType): void;
  /** Filled with the picker's way in while the editor is mounted. */
  control?: MutableRefObject<ScriptControl | null>;
  /** Which scene of which book this is, for the assistant; without it the editor has no assistant features. */
  assistant?: EditorAssistant;
  /** The writer's notes on this scene or note page (step 5b); without it the editor shows no notes. */
  noteMarks?: NoteMarksOptions;
  /** Told the editor once it exists, and null when it goes (the notes margin reads its selection and places). */
  onEditor?(editor: Editor | null): void;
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
  const escapeRef = useRef(escapeLeaves);
  useEffect(() => {
    escapeRef.current = escapeLeaves;
  }, [escapeLeaves]);
  // Each announcement is a new node in the live region, so the same words said twice are read twice
  // (final review M5).
  const [announcement, setSaid] = useState({ text: '', n: 0 });
  const setAnnouncement = useCallback((text: string) => setSaid((a) => ({ text, n: a.n + 1 })), []);
  const seen = useRef<{ types: LineType[]; caret: number; reported: LineType | null } | null>(null);
  /** True while a picker step is being taken back (see `setType`). */
  const quiet = useRef(false);
  const [content] = useState(() => scriptContent(body, emptyType));
  const [extensions] = useState(() => [
    ScriptDocument,
    Line,
    Text,
    History,
    FocusedUndo,
    Placeholder.configure({ placeholder: 'Start writing…' }),
    ScriptKeys.configure({ emptyType, escapeLeaves: () => escapeRef.current }),
    // Focus mode's typewriter scrolling and fading by line: reads and scrolls, never edits (step 10, F30).
    FocusExtension,
    ...assistantExtensions(assistant),
    ...(noteMarks ? [NoteMarks.configure(noteMarks)] : []),
  ]);
  const wrap = useRef<HTMLDivElement>(null);

  const editor = useEditor({
    extensions,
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
      // a picker step taken back is not news: the step that follows it is compared with what came before
      if (quiet.current && before) {
        now.types = before.types;
        now.caret = before.caret;
      } else if (before && transaction.docChanged) {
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

  const onEditorRef = useRef(onEditor);
  useEffect(() => {
    onEditorRef.current = onEditor;
  }, [onEditor]);
  useEffect(() => {
    if (!editor) return;
    onEditorRef.current?.(editor);
    return () => onEditorRef.current?.(null);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const type = caretLineType(editor.state);
    seen.current = { types: lineTypes(editor.state.doc), caret: editor.state.doc.resolve(editor.state.selection.from).index(0), reported: type };
    onLineTypeRef.current?.(type);
    if (!control) return;
    // A run of arrow keys in the picker (final re-review R-I1): each step first takes back the step
    // before it, so the run ends exactly as if its last type had been chosen from the line as it was
    // when the run began (the capitals of a type passed on the way do not stay), and is one undo step.
    // The run lasts while the document and the selection are the ones its last step left.
    // `history` is the undo history as it was before the run's first step.
    let run: { doc: PMNode; from: number; to: number; stepped: boolean; history: unknown } | null = null;
    /** Takes back the run's last step, if the run goes on; returns the run, or null when a new one starts. */
    const takeBack = () => {
      const state = editor.state;
      if (!run || run.doc !== state.doc || run.from !== state.selection.from || run.to !== state.selection.to) return (run = null);
      if (run.stepped) {
        quiet.current = true;
        try {
          undo(state, editor.view.dispatch);
        } finally {
          quiet.current = false;
        }
      }
      return run;
    };
    control.current = {
      setType(to, toText = true) {
        const before = historyOf(editor.state);
        const going = takeBack();
        const history = going ? going.history : before;
        let tr = setTypeTransaction(editor.state, to)?.setMeta(WORDS_KEPT_META, true) ?? null;
        // a step is its own undo step, apart from any typing just before the run
        if (tr && !toText) tr = closeHistory(tr);
        if (tr) editor.view.dispatch(tr);
        else if (caretLineType(editor.state) !== to && caretLineType(editor.state) !== 'raw') setAnnouncement(`This line cannot be ${typeName(to)} here`);
        // A refused step after a take-back: the history goes back to what it was before the run, so a
        // redo cannot bring back a step the writer passed (step-5 recheck R2-M1); as a refused click.
        if (!tr && going?.stepped) editor.view.dispatch(editor.state.tr.setMeta(HISTORY_META, { redo: false, historyState: history }));
        // after a step taken back and none given, the next edit is compared with the line as it now is
        if (!tr && seen.current) seen.current = { ...seen.current, types: lineTypes(editor.state.doc) };
        const { selection } = editor.state;
        run = toText ? null : { doc: editor.state.doc, from: selection.from, to: selection.to, stepped: !!tr, history };
        if (toText) editor.view.focus();
      },
      endRun() {
        run = null;
      },
    };
    return () => {
      control.current = null;
    };
  }, [editor, control]);

  return (
    <div className="scene-text script-text" ref={wrap}>
      <EditorContent editor={editor} />
      {assistant && <ContinueButtons editor={editor} sceneId={assistant.sceneId} wrap={wrap} />}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement.text && <span key={announcement.n}>{announcement.text}</span>}
      </div>
    </div>
  );
}
