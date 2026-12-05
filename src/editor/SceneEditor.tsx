import { useEffect, useRef } from 'react';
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

/**
 * Edits one scene body. `body` is read once, when the editor mounts; give the
 * component a new `key` to load different content. This way a parent re-render
 * can never reset the document or move the caret while the writer is typing.
 */
export default function SceneEditor({ body, onChange }: { body: string; onChange(body: string): void }) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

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
