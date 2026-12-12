import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, type Editor } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Strike from '@tiptap/extension-strike';
import Underline from '@tiptap/extension-underline';
import History from '@tiptap/extension-history';
import Placeholder from '@tiptap/extension-placeholder';
import { docToMd, mdToDoc } from './markdown';
import { FixAsYouType } from './fixPlugin';
import { Continue, type ContextLoader } from './continuePlugin';
import { Notes, type NotesOptions } from './notesPlugin';
import { NoteMarks, type NoteMarksOptions } from './noteMarksPlugin';
import { FocusedUndo } from './focusedUndo';
import { Picture, type PictureOptions } from './pictureNode';
import { FocusExtension } from './focusExtension';
import { ListKeys, ListNodes } from './lists';
import { getContinueActions, useSceneAssist } from '../assistant/assistantStore';
import { useSettings } from '../settings/settings';
import { completeLook, manuscriptAttributes } from '../app/look';

/**
 * The scene schema has no hard break (the Markdown writer keeps only paragraph
 * text), so Shift+Enter does what Enter does: in a list the next item (or, on an
 * empty item, out of the list), elsewhere a new paragraph. A pasted <br> needs
 * nothing extra: ProseMirror's parser turns it into whitespace.
 */
const LineBreaks = Extension.create({
  name: 'lineBreaks',
  addKeyboardShortcuts() {
    return {
      'Shift-Enter': () =>
        this.editor.commands.first(({ commands }) => [
          () => commands.splitListItem('listItem'),
          () => commands.liftEmptyBlock(),
          () => commands.splitBlock(),
        ]),
    };
  },
});

/** Which scene of which book the editor holds, for the assistant's plugins. */
export interface EditorAssistant {
  projectId: string;
  sceneId: string;
  /** The context for continuations and notes; without it the editor offers neither. */
  loadContext?: ContextLoader;
  /** Story bible names the typo fixer must never change; read at each use, so always current. */
  names?: () => readonly string[];
  /** The scene's facts, read and written for notes; without them the editor leaves no notes. */
  notes?: Pick<NotesOptions, 'facts' | 'onFacts' | 'revision' | 'factsBusy'>;
}

function buildExtensions(assistant: EditorAssistant | undefined, noteMarks: NoteMarksOptions | undefined, pictures: Partial<PictureOptions> | undefined) {
  const extensions = [
    Document,
    Paragraph,
    Text,
    Bold,
    Italic,
    // Lists, strike-through and underline (text formatting); typing `- ` or `1. ` never makes a list.
    ...ListNodes,
    Strike,
    Underline,
    // Tab, Shift+Tab and Ctrl/Cmd+Shift+X in lists; added after them, so its Tab is asked first.
    ListKeys,
    History,
    FocusedUndo,
    Placeholder.configure({ placeholder: 'Start writing…' }),
    LineBreaks,
    // Always in the schema, so that a picture line is a picture wherever the text is opened (step 7).
    Picture.configure({ source: pictures?.source ?? null, onFile: pictures?.onFile ?? null }),
    // Focus mode's typewriter scrolling and fading: reads and scrolls, never edits (step 10).
    FocusExtension,
  ];
  if (assistant) extensions.push(FixAsYouType.configure({ projectId: assistant.projectId, sceneId: assistant.sceneId, names: assistant.names }));
  if (assistant?.loadContext) extensions.push(Continue.configure({ ...assistant, loadContext: assistant.loadContext }));
  if (assistant?.loadContext && assistant.notes) {
    const { projectId, sceneId, loadContext, notes } = assistant;
    extensions.push(Notes.configure({ projectId, sceneId, loadContext, ...notes }));
  }
  // The writer's own notes: highlights only, never a change to the text (constraint 6).
  if (noteMarks) extensions.push(NoteMarks.configure(noteMarks));
  return extensions;
}

/**
 * Edits one scene body. `body`, `assistant` and `noteMarks` are read once, when the editor
 * mounts; give the component a new `key` to load different content. This way a
 * parent re-render can never reset the document or move the caret while the
 * writer is typing. Without `assistant` the editor has no assistant features;
 * without `noteMarks` it shows no notes.
 */
export default function SceneEditor({
  body,
  onChange,
  assistant,
  noteMarks,
  onEditor,
  pictures,
  label = 'Scene text',
}: {
  body: string;
  onChange(body: string): void;
  assistant?: EditorAssistant;
  /** The writer's notes on this scene, note page or entry (Task 6a); its functions are read live. */
  noteMarks?: NoteMarksOptions;
  /** Told the editor once it exists, and null when it goes (the notes margin reads its selection and places). */
  onEditor?(editor: Editor | null): void;
  /** The text box's name for screen readers. */
  label?: string;
  /** Where the pictures come from and where pasted or dropped image files go; read once. Without it pictures show as placeholders. */
  pictures?: Partial<PictureOptions>;
}) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const [extensions] = useState(() => buildExtensions(assistant, noteMarks, pictures));
  const wrap = useRef<HTMLDivElement>(null);
  // How the page looks (step 7): variables on the text itself, none for the usual look. A change,
  // here or from another device, reaches the editor as new attributes on the next render.
  const look = manuscriptAttributes(completeLook(useSettings().look));

  const editor = useEditor({
    extensions,
    content: mdToDoc(body),
    editorProps: {
      attributes: { 'aria-label': label, 'aria-multiline': 'true', class: 'manuscript', ...look },
    },
    onUpdate: ({ editor: e }) => onChangeRef.current(docToMd(e.getJSON())),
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

  return (
    <div className="scene-text" ref={wrap}>
      <EditorContent editor={editor} />
      {assistant && <ContinueButtons editor={editor} sceneId={assistant.sceneId} wrap={wrap} />}
    </div>
  );
}

/**
 * Accept and Dismiss for a suggested next sentence, just under its last line, outside the text.
 * For mouse and touch: they never take focus from the text (Tab and Escape do the same from the
 * keyboard), so they are left out of the Tab order.
 */
export function ContinueButtons({
  editor,
  sceneId,
  wrap,
}: {
  editor: ReturnType<typeof useEditor>;
  sceneId: string;
  wrap: React.RefObject<HTMLDivElement | null>;
}) {
  const shown = useSceneAssist(sceneId).continueShown === true;
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!shown || !editor) return;
    const place = () => {
      const ghost = editor.view.dom.querySelector('.continue-ghost');
      const box = wrap.current?.getBoundingClientRect();
      const lines = ghost?.getClientRects();
      const last = lines && lines.length ? lines[lines.length - 1] : ghost?.getBoundingClientRect();
      if (box && last) setTop(last.bottom - box.top + 6);
    };
    place();
    editor.on('transaction', place);
    return () => {
      editor.off('transaction', place);
    };
  }, [shown, editor, wrap]);
  if (!shown) return null;
  const keep = (e: React.MouseEvent) => e.preventDefault(); // focus stays in the text
  return (
    <div className="continue-actions" style={top === null ? undefined : { top }}>
      <button type="button" tabIndex={-1} onMouseDown={keep} onClick={() => getContinueActions(sceneId)?.accept()}>
        Accept
      </button>
      <button type="button" tabIndex={-1} onMouseDown={keep} onClick={() => getContinueActions(sceneId)?.dismiss()}>
        Dismiss
      </button>
    </div>
  );
}
