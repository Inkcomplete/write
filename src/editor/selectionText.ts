// The words the writer has highlighted, as Check the selection sends them (Rule the World). Reads
// the editor's state only; never changes it.
import type { EditorState } from '@tiptap/pm/state';
import { pictureMarker } from '../project/pictures';

/**
 * The selected text: the selected part of each paragraph, list item or script line, one per line,
 * without marks; a picture as its description (`[picture: A heron]`), never its path or caption.
 * Empty when nothing is selected.
 */
export function selectedPassage(state: EditorState): string {
  const { from, to, empty } = state.selection;
  if (empty) return '';
  const lines: string[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'picture') {
      lines.push(pictureMarker(String(node.attrs.description ?? '')));
      return false;
    }
    if (!node.isTextblock) return true;
    const start = Math.max(from, pos + 1);
    const end = Math.min(to, pos + 1 + node.content.size);
    lines.push(start < end ? state.doc.textBetween(start, end, '', '') : '');
    return false;
  });
  return lines.join('\n').trim();
}

/** Whether any text (or a picture) is selected: cheaper than reading the passage. */
export function hasSelectedText(state: EditorState): boolean {
  const { from, to, empty } = state.selection;
  return !empty && state.doc.textBetween(from, to, ' ', '￼').trim() !== '';
}
