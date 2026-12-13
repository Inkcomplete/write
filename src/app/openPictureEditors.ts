// The open editors that can show pictures (a scene, sketchpad, entry or card each), for Replace
// picture… (2026-12-13): a text the writer typed in while a replace ran is not shown afresh, so its
// pictures are pointed at the new file in place, and the typing, once saved, carries them.
import type { Editor } from '@tiptap/core';
import { repointPictureNodes } from '../editor/pictureNode';
import type { PictureFile } from '../project/pictures';

const editors = new Set<Editor>();

/** Counts `editor` among the open ones until the returned function is called. */
export function trackPictureEditor(editor: Editor): () => void {
  editors.add(editor);
  return () => void editors.delete(editor);
}

/** Points every use of picture `from` in every open editor at picture `to`. */
export function repointOpenEditors(from: PictureFile, to: PictureFile): void {
  for (const editor of editors) {
    if (editor.isDestroyed) continue;
    const tr = repointPictureNodes(editor.state, from, to);
    if (tr) editor.view.dispatch(tr);
  }
}
