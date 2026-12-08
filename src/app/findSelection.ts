// `?find=<paragraph>:<from>:<to>` on a scene, note page or entry (step 8, T7; preflight G12,
// section H): the Find and replace page's `Open` selects the match in the editor, by the same
// plain-text offsets the find gave (`PlainText.toPos`, as note anchors are placed).
import { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { findParam, useRoute } from './router';
import { plainTextOfDoc } from '../notes/anchor';

export function useFindSelection(editor: Editor | null): void {
  const route = useRoute();
  const wanted = route.name === 'book' ? route.query.get('find') : null;
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !wanted || handled.current === wanted) return;
    const range = findParam(new URLSearchParams({ find: wanted }));
    if (!range) return;
    handled.current = wanted;
    const plain = plainTextOfDoc(editor.state.doc);
    const { state, view } = editor;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, plain.toPos(range.from), plain.toPos(range.to))).scrollIntoView());
    view.focus();
  }, [editor, wanted]);
}
