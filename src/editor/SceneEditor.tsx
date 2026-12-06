import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import History from '@tiptap/extension-history';
import Placeholder from '@tiptap/extension-placeholder';
import { docToMd, mdToDoc } from './markdown';
import { FixAsYouType } from './fixPlugin';
import { Continue } from './continuePlugin';

/**
 * The scene schema has no hard break (the Markdown writer keeps only paragraph
 * text), so Shift+Enter starts a new paragraph like Enter. A pasted <br> needs
 * nothing extra: ProseMirror's parser turns it into whitespace.
 */
const LineBreaks = Extension.create({
  name: 'lineBreaks',
  addKeyboardShortcuts() {
    return { 'Shift-Enter': () => this.editor.commands.splitBlock() };
  },
});

/** Which scene of which book the editor holds, for the assistant's plugins. */
export interface EditorAssistant {
  projectId: string;
  sceneId: string;
}

function buildExtensions(assistant: EditorAssistant | undefined) {
  const extensions = [
    Document,
    Paragraph,
    Text,
    Bold,
    Italic,
    History,
    Placeholder.configure({ placeholder: 'Start writing…' }),
    LineBreaks,
  ];
  if (assistant) extensions.push(FixAsYouType.configure(assistant), Continue.configure(assistant));
  return extensions;
}

/**
 * Edits one scene body. `body` and `assistant` are read once, when the editor
 * mounts; give the component a new `key` to load different content. This way a
 * parent re-render can never reset the document or move the caret while the
 * writer is typing. Without `assistant` the editor has no assistant features.
 */
export default function SceneEditor({
  body,
  onChange,
  assistant,
}: {
  body: string;
  onChange(body: string): void;
  assistant?: EditorAssistant;
}) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const [extensions] = useState(() => buildExtensions(assistant));

  const editor = useEditor({
    extensions,
    content: mdToDoc(body),
    editorProps: {
      attributes: { 'aria-label': 'Scene text', 'aria-multiline': 'true', class: 'manuscript' },
    },
    onUpdate: ({ editor: e }) => onChangeRef.current(docToMd(e.getJSON())),
  });

  return <EditorContent editor={editor} />;
}
