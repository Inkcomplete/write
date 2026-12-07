// What the assistant may change in a screenplay (Task 8; F9, F10, F29): a fix or a note's suggestion
// only inside action, dialogue and parenthetical text, never a line's type or a hidden mark; a
// continuation only as one element, through the editor's paste path, reloading exactly as shown.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { setup } from './testing/scriptHarness';
import { docText } from './scriptLines';
import { charOps } from './fixGuard';
import { continuationTransaction, fixTransaction, keepsLines, readPiece, suggestionTransaction } from './scriptAssist';
import { parseFountain } from '../screenplay/fountain';

afterEach(cleanup);

const lineStart = (editor: Editor, index: number) => {
  let p = 0;
  for (let i = 0; i < index; i++) p += editor.state.doc.child(i).nodeSize;
  return p;
};
/** The transaction that changes `find` (the first in line `index`) to `replace`, as a fix's character edits. */
const fixIn = (editor: Editor, index: number, find: string, replace: string) => {
  const pos = lineStart(editor, index);
  const at = editor.state.doc.child(index).textContent.indexOf(find);
  return fixTransaction(editor.state, pos, charOps(find, replace).map((op) => ({ ...op, at: op.at + at })));
};
const types = (editor: Editor) => {
  const out: string[] = [];
  editor.state.doc.forEach((n) => out.push(`${n.attrs.lineType as string}:${n.textContent}`));
  return out;
};
const toEnd = (editor: Editor) =>
  act(() => {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, editor.state.doc.content.size - 1)));
  });
const run = (editor: Editor, tr: ReturnType<typeof fixIn>) =>
  act(() => {
    editor.view.dispatch(closeHistory(tr!));
    editor.view.dispatch(closeHistory(editor.state.tr));
  });

const SCRIPT = 'INT. DOCK - NIGHT\n\nMara waits on teh dock.\n\nMARA\n(quietyl)\nNot tonihgt.\n\nCUT TO:\n';

describe('a fix in a screenplay', () => {
  it('goes into action, dialogue and parenthetical text, one undo step, changing only the characters it claims', async () => {
    const { editor } = await setup(SCRIPT);
    for (const [i, find, replace] of [
      [1, 'teh', 'the'],
      [3, 'quietyl', 'quietly'],
      [4, 'tonihgt', 'tonight'],
    ] as const) {
      const before = docText(editor.state.doc);
      const tr = fixIn(editor, i, find, replace);
      expect([find, tr === null]).toEqual([find, false]);
      run(editor, tr);
      expect(docText(editor.state.doc)).toBe(before.replace(find, replace));
      act(() => void editor.commands.undo());
      expect(docText(editor.state.doc)).toBe(before);
      act(() => void editor.commands.redo());
    }
    expect(docText(editor.state.doc)).toBe('INT. DOCK - NIGHT\n\nMara waits on the dock.\n\nMARA\n(quietly)\nNot tonight.\n\nCUT TO:\n');
  });

  it('never touches a scene heading, a character name, a transition or a raw line', async () => {
    const { editor } = await setup('INT. DOKC - NIGHT\n\nMARRA\nHi.\n\nCUT TOO:\n\n[[a noet]]\n\n# Act Oen\n');
    expect(fixIn(editor, 0, 'DOKC', 'DOCK')).toBeNull();
    expect(fixIn(editor, 1, 'MARRA', 'MARA')).toBeNull();
    expect(fixIn(editor, 3, 'TOO:', 'TO:')).toBeNull();
    expect(fixIn(editor, 4, 'noet', 'note')).toBeNull();
    expect(fixIn(editor, 5, 'Oen', 'One')).toBeNull();
  });

  it('is discarded if the parser would read any line as another type', async () => {
    // making the parenthetical lose its closing bracket would make it dialogue
    const { editor } = await setup('INT. A - DAY\n\nMARA\n(softly))\nNo.\n');
    expect(fixIn(editor, 2, '(softly))', '(softly)')).not.toBeNull();
    expect(fixIn(editor, 2, '(softly))', '(softly')).toBeNull();
  });

  it('is discarded if an action line would read as a transition', async () => {
    const { editor } = await setup('INT. A - DAY\n\nCUT TOO:\n\nEnd.\n');
    expect(types(editor)[1]).toBe('action:CUT TOO:');
    expect(fixIn(editor, 1, 'TOO:', 'TO:')).toBeNull();
  });

  it('never moves or drops a hidden forcing mark', async () => {
    const { editor } = await setup('INT. A - DAY\n\n!SHOUTING teh WORDS\n\n@McCLANE\nYippe.\n');
    expect(types(editor)[1]).toBe('action:SHOUTING teh WORDS');
    const tr = fixIn(editor, 1, 'teh', 'the');
    expect(tr).not.toBeNull();
    run(editor, tr);
    expect(docText(editor.state.doc)).toBe('INT. A - DAY\n\n!SHOUTING the WORDS\n\n@McCLANE\nYippe.\n');
  });

  it('keepsLines refuses an edit of two lines at once', async () => {
    const { editor } = await setup('INT. A - DAY\n\nOne teh.\n\nTwo teh.\n');
    const tr = editor.state.tr.insertText('the', lineStart(editor, 1) + 5, lineStart(editor, 1) + 8);
    expect(keepsLines(editor.state, tr)).toBe(true);
    tr.insertText('the', lineStart(editor, 2) + 5, lineStart(editor, 2) + 8);
    expect(keepsLines(editor.state, tr)).toBe(false);
  });
});

describe('a note’s suggestion in a screenplay', () => {
  it('follows the fix guard (F10)', async () => {
    const { editor } = await setup('INT. A - DAY\n\nMara feels sad.\n\nMARA\nGo.\n');
    const at = lineStart(editor, 1) + 1 + 'Mara '.length;
    expect(suggestionTransaction(editor.state, at, 'feels sad', 'looks down')).not.toBeNull();
    // in the character name: refused
    expect(suggestionTransaction(editor.state, lineStart(editor, 2) + 1, 'MARA', 'Mara')).toBeNull();
    // a change that would make the action line a scene heading: refused
    expect(suggestionTransaction(editor.state, lineStart(editor, 1) + 1, 'Mara feels sad.', 'INT. CAR')).toBeNull();
  });
});

describe('a continuation in a screenplay (F9)', () => {
  it('reads its text: at most two line breaks count; on an empty line it is that line’s text', () => {
    expect(readPiece(' and waits.', false)).toEqual({ breaks: 0, rest: ' and waits.' });
    expect(readPiece('\nNot tonight.', false)).toEqual({ breaks: 1, rest: 'Not tonight.' });
    expect(readPiece('\n\n\n  She goes.', false)).toEqual({ breaks: 2, rest: 'She goes.' });
    expect(readPiece('\n\nShe goes.', true)).toEqual({ breaks: 0, rest: 'She goes.' });
  });

  it('a new element goes in as a line read from its bytes, and reloads exactly as shown', async () => {
    const { editor } = await setup('INT. DOCK - NIGHT\n\nMara waits.\n');
    toEnd(editor);
    const tr = continuationTransaction(editor.state, { breaks: 2, text: 'A ferry horn sounds.' });
    expect(tr).not.toBeNull();
    run(editor, tr);
    const saved = docText(editor.state.doc);
    expect(saved).toBe('INT. DOCK - NIGHT\n\nMara waits.\n\nA ferry horn sounds.\n');
    expect(types(editor)).toEqual(['scene:INT. DOCK - NIGHT', 'action:Mara waits.', 'action:A ferry horn sounds.']);
    expect(parseFountain(saved).lines.map((l) => `${l.type}:${l.text}`)).toEqual(types(editor));
    expect(editor.state.doc.lastChild!.attrs.chosen).toBeNull();
    act(() => void editor.commands.undo());
    expect(docText(editor.state.doc)).toBe('INT. DOCK - NIGHT\n\nMara waits.\n');
  });

  it('a line of dialogue after a character’s name, and more of the line the caret is in', async () => {
    const { editor } = await setup('INT. DOCK - NIGHT\n\nMARA\nNot\n');
    toEnd(editor);
    run(editor, continuationTransaction(editor.state, { breaks: 0, text: ' tonight.' }));
    toEnd(editor);
    run(editor, continuationTransaction(editor.state, { breaks: 1, text: '(beat)' }));
    expect(docText(editor.state.doc)).toBe('INT. DOCK - NIGHT\n\nMARA\nNot tonight.\n(beat)\n');
    expect(types(editor).slice(1)).toEqual(['character:MARA', 'dialogue:Not tonight.', 'parenthetical:(beat)']);
  });

  it('is refused when it would change a line already there, or adds only a raw line, or hides a mark', async () => {
    const { editor } = await setup('INT. DOCK - NIGHT\n\nCUT TO:\n');
    toEnd(editor);
    // a line right under the transition would make it action
    expect(continuationTransaction(editor.state, { breaks: 1, text: 'More.' })).toBeNull();
    expect(continuationTransaction(editor.state, { breaks: 2, text: '[[a note]]' })).toBeNull();
    expect(continuationTransaction(editor.state, { breaks: 2, text: '@BOB' })).toBeNull();
    expect(continuationTransaction(editor.state, { breaks: 0, text: ' x' })).toBeNull();
    expect(continuationTransaction(editor.state, { breaks: 2, text: 'EXT. ROOF - DAY' })).not.toBeNull();
  });

  it('typing after an accepted continuation edits it like any line', async () => {
    const { editor } = await setup('INT. DOCK - NIGHT\n\nMara waits.\n');
    toEnd(editor);
    run(editor, continuationTransaction(editor.state, { breaks: 2, text: 'Gulls cry.' }));
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText(' Loud.'));
    });
    expect(docText(editor.state.doc)).toBe('INT. DOCK - NIGHT\n\nMara waits.\n\nGulls cry. Loud.\n');
  });
});
