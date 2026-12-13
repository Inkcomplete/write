// The highlighted passage as Check the selection sends it: the selected part of each paragraph and
// list item, one per line; a picture as its description, never its path.
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import Bold from '@tiptap/extension-bold';
import { ListNodes } from './lists';
import { Picture } from './pictureNode';
import { mdToDoc } from './markdown';
import { selectedPassage } from './selectionText';
import { writePictureLine } from '../project/pictures';

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function open(md: string): Editor {
  editor = new Editor({ extensions: [Document, Paragraph, Text, Bold, ...ListNodes, Picture], content: mdToDoc(md) });
  return editor;
}

/** Selects from the first character of `start` to the last of `end` (plain-text search in the doc). */
function select(e: Editor, start: string, end: string): void {
  let from = -1;
  let to = -1;
  e.state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const i = node.text!.indexOf(start);
    if (from < 0 && i >= 0) from = pos + i;
    const j = node.text!.indexOf(end);
    if (j >= 0) to = pos + j + end.length;
    return false;
  });
  e.commands.setTextSelection({ from, to });
}

describe('selectedPassage', () => {
  it('is empty with no selection', () => {
    const e = open('One two.');
    expect(selectedPassage(e.state)).toBe('');
  });

  it('takes only the selected words, without marks', () => {
    const e = open('First paragraph here.\n\nThe **machine** hummed loudly.');
    select(e, 'machine', 'hummed');
    expect(selectedPassage(e.state)).toBe('machine hummed');
  });

  it('puts each paragraph and list item on its own line, and a picture as its description', () => {
    const picture = writePictureLine({ id: 'k3v9q2m8x1ab', ext: 'jpg', description: 'A heron', caption: 'By J. Fenn' });
    const e = open(`Before the list.\n\n<!-- list -->\n\n- Item one\n\n- Item two\n\n${picture}\n\nAfter it all.`);
    select(e, 'list.', 'After');
    expect(selectedPassage(e.state)).toBe('list.\nItem one\nItem two\n[picture: A heron]\nAfter');
  });
});
