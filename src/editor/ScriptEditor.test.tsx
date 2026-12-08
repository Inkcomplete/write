import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import ScriptEditor, { typeAnnouncement } from './ScriptEditor';
import { docText, readCopied } from './scriptLines';
import { parseFountain, type LineType } from '../screenplay/fountain';

afterEach(cleanup);

const editorOf = (el: HTMLElement): Editor => (el as HTMLElement & { editor: Editor }).editor;

async function setup(body: string, props: { emptyType?: LineType } = {}) {
  const onChange = vi.fn();
  render(<ScriptEditor body={body} onChange={onChange} {...props} />);
  const box = await screen.findByRole('textbox', { name: 'Scene text' });
  return { onChange, box, editor: editorOf(box) };
}

/** What the writer sees: each line's type and text. */
const shown = (box: HTMLElement): [string | undefined, string][] =>
  [...box.querySelectorAll<HTMLElement>('p.line')].map((p) => [p.dataset.lineType, p.textContent ?? '']);

/** Presses a key in the editor; true when the editor left it to the browser. */
const press = (box: HTMLElement, key: string, opts: { shiftKey?: boolean } = {}) => {
  let free = true;
  act(() => {
    free = fireEvent.keyDown(box, { key, ...opts });
  });
  return free;
};

const typeText = (editor: Editor, text: string) =>
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText(text));
  });

/** Puts the caret in line `index` at `offset` (or its end). */
function caret(editor: Editor, index: number, offset?: number) {
  act(() => {
    let pos = 0;
    for (let i = 0; i < index; i++) pos += editor.state.doc.child(i).nodeSize;
    const node = editor.state.doc.child(index);
    const at = pos + 1 + Math.min(offset ?? node.content.size, node.content.size);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  });
}

function paste(editor: Editor, text: string) {
  const event = new Event('paste') as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? text : ''), types: ['text/plain'] } });
  act(() => {
    editor.view.pasteText(text, event);
  });
}

const caretAt = (editor: Editor) => editor.state.selection.from;

const FIXTURES = join(process.cwd(), 'src/screenplay/fixtures');
const fixtures = readdirSync(FIXTURES)
  .filter((f) => f.endsWith('.fountain'))
  .map((f) => [f, readFileSync(join(FIXTURES, f), 'utf8')] as const);

/** Each fixture as is and with the line endings and edges files bring from other apps. */
const variants = (text: string): [string, string][] => [
  ['as is', text],
  ['CRLF', text.replace(/\r\n|\r|\n/g, '\r\n')],
  ['CR', text.replace(/\r\n|\r|\n/g, '\r')],
  ['with a BOM', '﻿' + text],
  ['no final newline', text.replace(/(\r\n|\r|\n)+$/, '')],
];

describe('ScriptEditor: opening never changes the text', () => {
  it('has the fixtures', () => expect(fixtures.length).toBeGreaterThanOrEqual(4));

  for (const [name, text] of fixtures) {
    for (const [how, body] of variants(text)) {
      it(`${name} ${how}: the document saves as the same bytes, and nothing is reported`, async () => {
        const { editor, onChange } = await setup(body);
        expect(docText(editor.state.doc)).toBe(body);
        expect(onChange).not.toHaveBeenCalled();
      });
    }
  }

  it.each(['', '\n\n', '﻿', '  \t\n'])('an empty or blank file %j: one empty line, the same bytes', async (body) => {
    const { editor, box, onChange } = await setup(body);
    expect(shown(box)).toEqual([['scene', '']]);
    expect(docText(editor.state.doc)).toBe(body);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('typing then undoing gives back the exact bytes (CRLF file)', async () => {
    const body = 'INT. DOCK - NIGHT\r\n\r\nMARA\r\nLate again.\r\n';
    const { editor, box, onChange } = await setup(body);
    caret(editor, 2);
    press(box, 'Tab'); // a type change between the edits
    typeText(editor, 'x');
    expect(onChange).toHaveBeenCalled();
    act(() => {
      while (editor.commands.undo());
    });
    expect(onChange).toHaveBeenLastCalledWith(body);
    expect(docText(editor.state.doc)).toBe(body);
  });
});

describe('ScriptEditor: lines and types', () => {
  it('shows the blank lines before a line as space above it, without touching the bytes', async () => {
    const { box, onChange } = await setup('INT. DOCK\r\n\r\nRain.\r\n\r\n\r\nMARA\r\nLate.\r\n');
    expect([...box.querySelectorAll<HTMLElement>('p.line')].map((p) => p.dataset.blankLines ?? '0')).toEqual(['0', '1', '2', '0']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows each line as a block with its type', async () => {
    const { box } = await setup('INT. DOCK - NIGHT\n\nRain.\n\nMARA\n(quietly)\nLate again.\n\n> CUT TO:\n\n> THE END <\n\n[[a note]]\n');
    expect(shown(box)).toEqual([
      ['scene', 'INT. DOCK - NIGHT'],
      ['action', 'Rain.'],
      ['character', 'MARA'],
      ['parenthetical', '(quietly)'],
      ['dialogue', 'Late again.'],
      ['transition', ' CUT TO:'],
      ['centred', ' THE END '],
      ['raw', '[[a note]]'],
    ]);
  });

  it('has only lines and text in its schema; the type is an attribute', async () => {
    const { editor } = await setup('');
    expect(Object.keys(editor.schema.nodes).sort()).toEqual(['doc', 'line', 'text']);
    expect(Object.keys(editor.schema.marks)).toEqual([]);
  });

  it('reports each edit as the whole Fountain text', async () => {
    const { editor, onChange } = await setup('INT. DOCK - NIGHT\n\nRain.\n');
    caret(editor, 1);
    typeText(editor, ' More rain.');
    expect(onChange).toHaveBeenLastCalledWith('INT. DOCK - NIGHT\n\nRain. More rain.\n');
  });

  it('starts an empty scene with a scene heading, a note page with action', async () => {
    expect(shown((await setup('')).box)).toEqual([['scene', '']]);
    cleanup();
    expect(shown((await setup('', { emptyType: 'action' })).box)).toEqual([['action', '']]);
  });

  it('after select-all and delete, the one line left is a new empty scene’s line (review 4A-M3)', async () => {
    const { box, editor, onChange } = await setup('INT. DOCK - NIGHT\n\nRain.\n');
    act(() => {
      editor.commands.selectAll();
    });
    press(box, 'Backspace');
    expect(shown(box)).toEqual([['scene', '']]);
    typeText(editor, 'EXT. PIER - DAY');
    expect(onChange).toHaveBeenLastCalledWith('EXT. PIER - DAY\n');
    expect(shown(box)).toEqual([['scene', 'EXT. PIER - DAY']]);
  });

  it('on a note page, select-all and delete leaves an action line', async () => {
    const { box, editor } = await setup('Ideas.\n', { emptyType: 'action' });
    act(() => {
      editor.commands.selectAll();
    });
    press(box, 'Delete');
    expect(shown(box)).toEqual([['action', '']]);
  });

  it('a text with no lines (only spaces) comes back byte for byte once what was typed is taken out', async () => {
    const { editor, onChange } = await setup('   ');
    typeIn(editor, 'x');
    expect(onChange).toHaveBeenLastCalledWith('   \n.x');
    deleteBefore(editor);
    expect(onChange).toHaveBeenLastCalledWith('   ');
  });
});

describe('ScriptEditor: Tab, Shift+Tab, Enter and Shift+Enter (Task 3, F19)', () => {
  it('Tab moves through the types in order, in capitals where Fountain wants them; the caret stays put', async () => {
    const { editor, box, onChange } = await setup('He waits.\n\nmara\nHello.\n');
    caret(editor, 1, 2);
    const at = caretAt(editor);
    expect(shown(box)[1]).toEqual(['action', 'mara']);
    press(box, 'Tab');
    expect(shown(box)[1]).toEqual(['character', 'MARA']);
    expect(caretAt(editor)).toBe(at);
    expect(onChange).toHaveBeenLastCalledWith('He waits.\n\nMARA\nHello.\n');
    press(box, 'Tab', { shiftKey: true });
    expect(shown(box)[1]).toEqual(['action', 'MARA']);
    expect(caretAt(editor)).toBe(at);
  });

  it('Tab to a parenthetical puts the brackets round the words and the caret inside them', async () => {
    const { editor, box, onChange } = await setup('MARA\nLate.\n');
    caret(editor, 0);
    press(box, 'Enter'); // character → dialogue
    press(box, 'Tab'); // dialogue → parenthetical: an empty line becomes ()
    expect(shown(box)[1]).toEqual(['parenthetical', '()']);
    typeText(editor, 'quietly');
    expect(shown(box)[1]).toEqual(['parenthetical', '(quietly)']);
    press(box, 'Tab', { shiftKey: true }); // back to dialogue: the brackets go, the caret stays after the word
    expect(shown(box)[1]).toEqual(['dialogue', 'quietly']);
    typeText(editor, ' now');
    expect(shown(box)[1]).toEqual(['dialogue', 'quietly now']);
    press(box, 'Tab');
    typeText(editor, '!');
    expect(shown(box)[1]).toEqual(['parenthetical', '(quietly now!)']);
    expect(onChange).toHaveBeenLastCalledWith('MARA\n(quietly now!)\nLate.\n');
  });

  it('Enter just before the closing bracket ends the parenthetical', async () => {
    const { editor, box, onChange } = await setup('MARA\nLate.\n');
    caret(editor, 0);
    press(box, 'Enter');
    press(box, 'Tab');
    typeText(editor, 'not looking up'); // the caret is before the ) that Tab put there
    press(box, 'Enter');
    expect(shown(box).slice(0, 3)).toEqual([
      ['character', 'MARA'],
      ['parenthetical', '(not looking up)'],
      ['dialogue', ''],
    ]);
    typeText(editor, 'Late again.');
    expect(onChange).toHaveBeenLastCalledWith('MARA\n(not looking up)\nLate again.\nLate.\n');
  });

  it('Enter in an empty () makes it an empty dialogue line, with no new line', async () => {
    const { editor, box, onChange } = await setup('MARA\nLate.\n');
    caret(editor, 0);
    press(box, 'Enter');
    press(box, 'Tab'); // an empty line → ()
    expect(shown(box)[1]).toEqual(['parenthetical', '()']);
    press(box, 'Enter');
    expect(shown(box)).toEqual([
      ['character', 'MARA'],
      ['dialogue', ''],
      ['dialogue', 'Late.'], // the empty line is not in the file yet, so nothing around it changes
    ]);
    typeText(editor, 'Wait.');
    expect(shown(box)[2]).toEqual(['dialogue', 'Late.']);
    expect(onChange).toHaveBeenLastCalledWith('MARA\nWait.\nLate.\n');
  });

  it('Tab skips a type the line cannot have where it stands (dialogue with no character above)', async () => {
    const { editor, box } = await setup('He waits.\n\nShe goes.\n');
    caret(editor, 1);
    press(box, 'Tab'); // action → character
    expect(shown(box)[1]![0]).toBe('character');
    press(box, 'Tab'); // dialogue and parenthetical cannot stand here: transition
    expect(shown(box)[1]![0]).toBe('transition');
  });

  it('Tab on a raw line changes nothing, and does not leave the editor', async () => {
    const { editor, box, onChange } = await setup('[[a note]]\n');
    caret(editor, 0);
    expect(press(box, 'Tab')).toBe(false);
    expect(shown(box)).toEqual([['raw', '[[a note]]']]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Tab on a centred line that no other type would keep changes nothing (and returns)', async () => {
    const { editor, box, onChange } = await setup('> =THE END <\n');
    caret(editor, 0, 3);
    press(box, 'Tab');
    press(box, 'Tab', { shiftKey: true });
    expect(shown(box)).toEqual([['centred', ' =THE END ']]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape, then Tab, leaves the editor: the Tab is the browser’s and the line keeps its type', async () => {
    const { editor, box } = await setup('He waits.\n');
    caret(editor, 0);
    press(box, 'Escape');
    expect(press(box, 'Tab')).toBe(true);
    expect(shown(box)).toEqual([['action', 'He waits.']]);
    // only that one Tab: the next is the editor's again
    expect(press(box, 'Tab')).toBe(false);
  });

  it('with escapeLeaves false (focus mode), Escape does not arm leaving: the next Tab is the editor’s; true again, it leaves', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<ScriptEditor body={'He waits.\n'} onChange={onChange} escapeLeaves={false} />);
    const box = await screen.findByRole('textbox', { name: 'Scene text' });
    const editor = editorOf(box);
    caret(editor, 0);
    expect(press(box, 'Escape')).toBe(true); // left to the page: focus mode takes it
    expect(press(box, 'Tab')).toBe(false);
    expect(shown(box)[0]![0]).not.toBe('action');
    rerender(<ScriptEditor body={'He waits.\n'} onChange={onChange} escapeLeaves />);
    expect(editorOf(screen.getByRole('textbox', { name: 'Scene text' }))).toBe(editor);
    press(box, 'Escape');
    expect(press(box, 'Tab')).toBe(true);
  });

  it('a scene, action, character and dialogue typed with Enter and Tab write the gaps F19 gives', async () => {
    const { editor, box, onChange } = await setup('');
    typeText(editor, 'INT. DOCK - NIGHT');
    press(box, 'Enter');
    typeText(editor, 'Rain on the boards.');
    press(box, 'Enter');
    press(box, 'Tab'); // action → character
    typeText(editor, 'MARA');
    press(box, 'Enter');
    typeText(editor, 'Late again.');
    press(box, 'Enter');
    expect(shown(box)).toEqual([
      ['scene', 'INT. DOCK - NIGHT'],
      ['action', 'Rain on the boards.'],
      ['character', 'MARA'],
      ['dialogue', 'Late again.'],
      ['action', ''],
    ]);
    // the empty line Enter made last is not in the file until something is typed on it
    expect(onChange).toHaveBeenLastCalledWith('INT. DOCK - NIGHT\n\nRain on the boards.\n\nMARA\nLate again.');
  });

  it('Enter on an empty dialogue line turns it into action; on an empty action line it adds nothing', async () => {
    const { editor, box } = await setup('MARA\nHi.\n');
    caret(editor, 1);
    press(box, 'Enter');
    expect(shown(box)[2]).toEqual(['action', '']);
    press(box, 'Tab');
    press(box, 'Tab');
    press(box, 'Tab'); // action → character → dialogue → parenthetical... back to dialogue
    press(box, 'Tab', { shiftKey: true });
    const type = shown(box)[2]![0];
    expect(type).toBe('dialogue');
    press(box, 'Enter');
    expect(shown(box)).toHaveLength(3);
    expect(shown(box)[2]).toEqual(['action', '']);
    press(box, 'Enter');
    expect(shown(box)).toHaveLength(3);
  });

  it('Enter at the start of a line puts an empty line above; the line keeps its type and text', async () => {
    const { editor, box, onChange } = await setup('INT. HOUSE - DAY\n\nHe waits.\n');
    caret(editor, 0, 0);
    press(box, 'Enter');
    expect(shown(box).slice(1)).toEqual([['scene', 'INT. HOUSE - DAY'], ['action', 'He waits.']]);
    expect(editor.state.selection.$from.index(0)).toBe(1); // the caret moved down with the line
    caret(editor, 0);
    typeText(editor, 'She runs.');
    expect(shown(box)).toEqual([['action', 'She runs.'], ['scene', 'INT. HOUSE - DAY'], ['action', 'He waits.']]);
    expect(onChange).toHaveBeenLastCalledWith('She runs.\n\nINT. HOUSE - DAY\n\nHe waits.\n');
  });

  it('Shift+Enter breaks the line inside the same element (one line ending)', async () => {
    const { editor, box, onChange } = await setup('MARA\nLate again.\n');
    caret(editor, 1);
    press(box, 'Enter', { shiftKey: true });
    typeText(editor, 'And again.');
    expect(shown(box)).toEqual([['character', 'MARA'], ['dialogue', 'Late again.'], ['dialogue', 'And again.']]);
    expect(onChange).toHaveBeenLastCalledWith('MARA\nLate again.\nAnd again.\n');
  });

  it('new lines copy the file’s line ending (CRLF stays CRLF)', async () => {
    const { editor, box, onChange } = await setup('INT. DOCK - NIGHT\r\n');
    caret(editor, 0);
    press(box, 'Enter');
    typeText(editor, 'Rain.');
    expect(onChange).toHaveBeenLastCalledWith('INT. DOCK - NIGHT\r\n\r\nRain.\r\n');
  });
});

describe('ScriptEditor: Backspace, delete and paste', () => {
  it('Backspace at the start of a line takes out one blank line at a time, then joins', async () => {
    const { editor, box, onChange } = await setup('He waits.\n\n\nShe goes.\n');
    caret(editor, 1, 0);
    press(box, 'Backspace');
    expect(onChange).toHaveBeenLastCalledWith('He waits.\n\nShe goes.\n');
    press(box, 'Backspace');
    expect(onChange).toHaveBeenLastCalledWith('He waits.\nShe goes.\n');
    press(box, 'Backspace');
    expect(shown(box)).toEqual([['action', 'He waits.She goes.']]);
  });

  it('deleting whole lines keeps the next line’s type and the blank line between elements', async () => {
    const { editor, box, onChange } = await setup('BOB\nHi.\n\nMARY\nYo.\n');
    act(() => {
      const from = 1; // start of BOB
      const to = editor.state.doc.child(0).nodeSize + editor.state.doc.child(1).nodeSize + 1; // start of MARY
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
    });
    press(box, 'Backspace');
    expect(shown(box)).toEqual([['character', 'MARY'], ['dialogue', 'Yo.']]);
    expect(onChange).toHaveBeenLastCalledWith('MARY\nYo.\n');
  });

  it('pasted lines are read as Fountain, one line each; no line holds a line break', async () => {
    const { editor, box, onChange } = await setup('He waits.\n');
    caret(editor, 0);
    press(box, 'Enter');
    paste(editor, 'EXT. HARBOUR - DAY\r\n\r\nBOATS strain.\r\n\r\nMARA\r\nThe lamp.\r\n');
    expect(shown(box)).toEqual([
      ['action', 'He waits.'],
      ['scene', 'EXT. HARBOUR - DAY'],
      ['action', 'BOATS strain.'],
      ['character', 'MARA'],
      ['dialogue', 'The lamp.'],
      ['action', ''],
    ]);
    expect(onChange).toHaveBeenLastCalledWith('He waits.\n\nEXT. HARBOUR - DAY\n\nBOATS strain.\n\nMARA\nThe lamp.\n');
  });

  it('a one-line paste goes into the line at the caret', async () => {
    const { editor, box } = await setup('He waits.\n');
    caret(editor, 0, 2);
    paste(editor, ' still');
    expect(shown(box)).toEqual([['action', 'He still waits.']]);
  });

  it('pasting into the middle of a line joins the first and last pasted lines to its two halves', async () => {
    const { editor, box } = await setup('He waits.\n');
    caret(editor, 0, 3);
    paste(editor, 'still\n\nShe ');
    expect(shown(box)).toEqual([['action', 'He still'], ['action', 'She waits.']]);
  });

  it('a line break that reaches a line by any other way splits it into lines', async () => {
    const { editor, box } = await setup('He waits.\n');
    caret(editor, 0);
    typeText(editor, 'A\nB\r\nC');
    expect(shown(box).map(([, t]) => t)).toEqual(['He waits.A', 'B', 'C']);
  });

  it('undo and redo work across type changes and give back the exact text', async () => {
    const body = 'He waits.\n\nmara\nHi.\n';
    const { editor, box, onChange } = await setup(body);
    caret(editor, 1);
    press(box, 'Tab');
    const typed = onChange.mock.lastCall![0] as string;
    act(() => {
      editor.commands.undo();
    });
    expect(onChange).toHaveBeenLastCalledWith(body);
    expect(shown(box)[1]).toEqual(['action', 'mara']);
    act(() => {
      editor.commands.redo();
    });
    expect(onChange).toHaveBeenLastCalledWith(typed);
    expect(shown(box)[1]).toEqual(['character', 'MARA']);
  });
});

describe('typeAnnouncement', () => {
  it('names the caret line when its type changes, and says nothing when nothing does', () => {
    expect(typeAnnouncement({ types: ['action'], caret: 0 }, { types: ['character'], caret: 0 })).toBe('Character');
    expect(typeAnnouncement({ types: ['action'], caret: 0 }, { types: ['action'], caret: 0 })).toBe('');
  });

  it('says nothing about other lines whose type an edit changed: only the caret line counts', () => {
    expect(typeAnnouncement({ types: ['character', 'dialogue'], caret: 0 }, { types: ['action', 'action'], caret: 0 })).toBe('Action');
    expect(typeAnnouncement({ types: ['scene', 'action', 'dialogue'], caret: 1 }, { types: ['scene', 'action', 'action'], caret: 1 })).toBe('');
    expect(typeAnnouncement({ types: ['action', 'character', 'dialogue'], caret: 0 }, { types: ['action', 'action', 'action'], caret: 0 })).toBe('');
  });
});

/** Selects from line a at offset ao to line b at offset bo. */
function selectLines(editor: Editor, a: number, ao: number, b: number, bo: number) {
  act(() => {
    const at = (i: number, o: number) => {
      let pos = 0;
      for (let k = 0; k < i; k++) pos += editor.state.doc.child(k).nodeSize;
      return pos + 1 + o;
    };
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(a, ao), at(b, bo))));
  });
}

/** Typing as the browser does it: the editor's text-input handler first. */
function typeIn(editor: Editor, text: string) {
  act(() => {
    const view = editor.view;
    const { from, to } = view.state.selection;
    const deflt = () => view.state.tr.insertText(text, from, to);
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, text, deflt))) view.dispatch(deflt());
  });
}

/** A native Backspace inside a line: the character before the caret goes. */
const deleteBefore = (editor: Editor) =>
  act(() => {
    const p = editor.state.selection.from;
    editor.view.dispatch(editor.state.tr.delete(p - 1, p));
  });

describe('ScriptEditor: a derived type is never frozen into a mark (review C1, rulings P3 and P4)', () => {
  const CONSTRUCTS = [
    '/*\nold line\n@OLDNAME\nGone.\n*/\n\nINT. X - DAY\n',
    '# Act one\n\nINT. X - DAY\n',
    '[[a note]]\n\nINT. X - DAY\n',
    '= synopsis\n\nINT. X\n',
    '===\n\nINT. X\n',
  ];

  it.each(CONSTRUCTS)('%j: a character typed before the first line, then deleted, gives back the bytes and types', async (body) => {
    const { editor, box, onChange } = await setup(body);
    const types = shown(box).map(([t]) => t);
    caret(editor, 0, 0);
    typeIn(editor, 'x');
    expect(shown(box)[0]).toEqual(['action', `x${body.split('\n')[0]}`]);
    deleteBefore(editor);
    expect(docText(editor.state.doc)).toBe(body);
    expect(shown(box).map(([t]) => t)).toEqual(types);
    expect(onChange).toHaveBeenLastCalledWith(body);
  });

  it.each(CONSTRUCTS)('%j: fixing the first character (deleted and typed again) gives back the bytes and types', async (body) => {
    const { editor, box } = await setup(body);
    const types = shown(box).map(([t]) => t);
    caret(editor, 0, 1);
    deleteBefore(editor);
    typeIn(editor, body[0]!);
    expect(docText(editor.state.doc)).toBe(body);
    expect(shown(box).map(([t]) => t)).toEqual(types);
  });

  // (review 3, X1; property seeds 77 and 90817) emptied, the first line writes nothing, so the U+FEFF
  // line below is the file's start for a moment and is saved with a "!" to stay text; that "!" must go
  // again once the line above is back
  it.each(['a\n﻿x\n', '#\n﻿\n', ')\n﻿\rx\n'])('%j: the line above a U+FEFF line deleted and typed again gives back the bytes', async (body) => {
    const { editor, box } = await setup(body);
    const types = shown(box).map(([t]) => t);
    caret(editor, 0, 1);
    deleteBefore(editor);
    expect(docText(editor.state.doc)).toContain('﻿');
    typeIn(editor, body[0]!);
    expect(docText(editor.state.doc)).toBe(body);
    expect(shown(box).map(([t]) => t)).toEqual(types);
  });

  it('while the boneyard is open its lines read as script; closed again, nothing of it is printed', async () => {
    const body = CONSTRUCTS[0]!;
    const { editor, box } = await setup(body);
    caret(editor, 0, 0);
    typeIn(editor, 'x');
    expect(shown(box).slice(0, 4)).toEqual([
      ['action', 'x/*'],
      ['action', 'old line'],
      ['character', 'OLDNAME'],
      ['dialogue', 'Gone.'],
    ]);
    deleteBefore(editor);
    expect(shown(box).slice(0, 5).every(([t]) => t === 'raw')).toBe(true);
  });

  it('typing /* on a new line opens a boneyard; deleting it closes it again', async () => {
    const body = 'INT. A\n\nRain.\n\nMARA\nHi.\n';
    const { editor, box } = await setup(body);
    caret(editor, 0);
    press(box, 'Enter'); // a new Action line, chosen by Enter
    typeIn(editor, '/*');
    expect(shown(box).slice(1).map(([t]) => t)).toEqual(['raw', 'raw', 'raw', 'raw']);
    expect(docText(editor.state.doc)).toBe('INT. A\n\n/*\n\nRain.\n\nMARA\nHi.\n');
    deleteBefore(editor);
    deleteBefore(editor);
    expect(docText(editor.state.doc)).toBe(body);
    expect(shown(box).slice(1)).toEqual([['action', ''], ['action', 'Rain.'], ['character', 'MARA'], ['dialogue', 'Hi.']]);
  });

  it('a character name the writer chose, swallowed by a boneyard opened above it and freed again, keeps its bytes and type', async () => {
    const { editor, box } = await setup('Rain.\n\nmara\nHi.\n');
    caret(editor, 1);
    press(box, 'Tab'); // action → character: MARA
    const chosen = docText(editor.state.doc);
    caret(editor, 0, 0);
    typeIn(editor, '/*');
    expect(shown(box).map(([t]) => t)).toEqual(['raw', 'raw', 'raw']);
    deleteBefore(editor);
    deleteBefore(editor);
    expect(docText(editor.state.doc)).toBe(chosen);
    expect(shown(box)).toEqual([['action', 'Rain.'], ['character', 'MARA'], ['dialogue', 'Hi.']]);
  });

  it('a heading typed on a line read from the file reads as a heading; on a line Enter made it stays Action (P4)', async () => {
    const { editor, box, onChange } = await setup('Rain.\n\nSnow.\n');
    selectLines(editor, 1, 0, 1, 5);
    typeIn(editor, 'EXT. ROOF - NIGHT');
    expect(shown(box)[1]).toEqual(['scene', 'EXT. ROOF - NIGHT']);
    expect(onChange).toHaveBeenLastCalledWith('Rain.\n\nEXT. ROOF - NIGHT\n');
    press(box, 'Enter');
    typeIn(editor, 'INT. DOCK');
    expect(shown(box)[2]).toEqual(['action', 'INT. DOCK']);
    expect(onChange).toHaveBeenLastCalledWith('Rain.\n\nEXT. ROOF - NIGHT\n\n!INT. DOCK\n');
  });

  it('Enter after a character name read from the file changes no byte and no type until something is typed', async () => {
    const body = 'INT. A\n\nMARA\nLate again.\n';
    const { editor, box, onChange } = await setup(body);
    caret(editor, 1);
    press(box, 'Enter');
    expect(shown(box)).toEqual([['scene', 'INT. A'], ['character', 'MARA'], ['dialogue', ''], ['dialogue', 'Late again.']]);
    expect(docText(editor.state.doc)).toBe(body);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('ScriptEditor: paste and drop keep every character (review I1)', () => {
  it.each([
    ['@bob', 'Hello @bob'],
    ['.5 seconds later', 'Hello .5 seconds later'],
    ['!wow', 'Hello !wow'],
    ['> THE END <', 'Hello > THE END <'],
    [' ', 'Hello  '],
    ['\t', 'Hello \t'],
    ['  ', 'Hello   '],
  ])('a one-line paste of %j goes in exactly as it is', async (text, line) => {
    const { editor, box, onChange } = await setup('BOB\nHello \n');
    caret(editor, 1);
    paste(editor, text);
    expect(shown(box)).toEqual([['character', 'BOB'], ['dialogue', line]]);
    expect(onChange).toHaveBeenLastCalledWith(`BOB\n${line}\n`);
  });

  it('a multi-line paste joins its first and last pieces exactly; the lines between are read from their bytes', async () => {
    const { editor, box, onChange } = await setup('BOB\nHello \n');
    caret(editor, 1);
    paste(editor, '@bob\r\n\r\n@ALICE\r\nHi.\r\n!wow');
    expect(shown(box)).toEqual([
      ['character', 'BOB'],
      ['dialogue', 'Hello @bob'],
      ['character', 'ALICE'],
      ['dialogue', 'Hi.'],
      ['dialogue', '!wow'], // in a dialogue block "!" is a character like any other
    ]);
    expect(onChange).toHaveBeenLastCalledWith('BOB\nHello @bob\n\n@ALICE\nHi.\n!wow\n');
  });

  it('a paste that starts with a line break splits the line there', async () => {
    const { editor, onChange } = await setup('Rain falls.\n');
    caret(editor, 0, 4);
    paste(editor, '\nfoo');
    expect(onChange).toHaveBeenLastCalledWith('Rain\nfoo falls.\n');
  });

  it('a line between that starts with U+FEFF keeps it as text (only the very start of a file holds a byte order mark)', async () => {
    const { editor, box, onChange } = await setup('Rain.\n');
    caret(editor, 0);
    paste(editor, ' falls.\n\uFEFF\n\uFEFFWind.\nSun.');
    expect(shown(box).map(([, t]) => t)).toEqual(['Rain. falls.', '\uFEFF', '\uFEFFWind.', 'Sun.']);
    expect(onChange).toHaveBeenLastCalledWith('Rain. falls.\n\uFEFF\n\uFEFFWind.\nSun.\n');
  });

  it('dropped text goes in as a paste does', async () => {
    const { editor, box, onChange } = await setup('BOB\nHello \n');
    caret(editor, 1);
    act(() => {
      const view = editor.view;
      const at = view.state.selection.from;
      const slice = view.someProp('clipboardTextParser', (f) => f('@bob\n.5 later', view.state.doc.resolve(at), true, view));
      view.dispatch(view.state.tr.replaceRange(at, at, slice!));
    });
    expect(shown(box)).toEqual([['character', 'BOB'], ['dialogue', 'Hello @bob'], ['dialogue', '.5 later']]);
    expect(onChange).toHaveBeenLastCalledWith('BOB\nHello @bob\n.5 later\n');
  });

  /** Drags the selection a..b inside the editor and drops it at `at`, as ProseMirror's own drop handler does. */
  function dragDrop(editor: Editor, a: [number, number], b: [number, number], at: [number, number]) {
    selectLines(editor, ...a, ...b);
    act(() => {
      const view = editor.view as typeof editor.view & { dragging: unknown };
      let pos = 0;
      for (let k = 0; k < at[0]; k++) pos += editor.state.doc.child(k).nodeSize;
      view.dragging = { slice: view.state.selection.content(), move: true };
      view.posAtCoords = () => ({ pos: pos + 1 + at[1], inside: -1, affinity: 0 });
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { getData: () => '', types: [], files: [] } });
      view.dom.dispatchEvent(event);
    });
  }

  it('a piece of a line dragged inside the editor brings no hidden mark of the line it came from (final wave)', async () => {
    const { editor, box, onChange } = await setup('Rain falls.\n\n@MARA\nHi.\n\nSun.\n');
    expect(shown(box)[1]).toEqual(['character', 'MARA']);
    // "falls." and the "MA" of "@MARA" (whose "@" the screen hides), dropped at the start of "Sun."
    dragDrop(editor, [0, 5], [1, 2], [3, 0]);
    const saved = onChange.mock.lastCall![0] as string;
    expect(saved).not.toContain('@');
    expect(shown(box).map(([, t]) => t).join('|')).toBe(saved.split(/\n+/).filter(Boolean).join('|'));
  });
});

describe('ScriptEditor: keys and selections (review I2, M2, M7)', () => {
  it('Escape, then Shift+Tab as a browser sends it (Shift first) leaves the editor and changes nothing', async () => {
    const { editor, box, onChange } = await setup('INT. A\n\nShe runs.\n');
    caret(editor, 1);
    press(box, 'Escape');
    press(box, 'Shift', { shiftKey: true });
    expect(press(box, 'Tab', { shiftKey: true })).toBe(true);
    expect(shown(box)[1]).toEqual(['action', 'She runs.']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a raw line edited down to a lone mark character keeps it', async () => {
    const { editor, box, onChange } = await setup('Title: Big\nAuthor: Me\n\nINT. A\n');
    selectLines(editor, 1, 0, 1, 10);
    typeIn(editor, '@');
    expect(shown(box)[1]).toEqual(['raw', '@']);
    expect(onChange).toHaveBeenLastCalledWith('Title: Big\n@\n\nINT. A\n');
    cleanup();
    const s = await setup('# Act\n\nINT. A\n');
    selectLines(s.editor, 0, 0, 0, 5);
    typeIn(s.editor, '@');
    expect(s.onChange).toHaveBeenLastCalledWith('@\n\nINT. A\n'); // read as a character mark, kept in the file
  });

  it('a character deleted on either side of a hidden mark and typed again goes back where it was (P3)', async () => {
    for (const [body, offset] of [['  > x\nRain.\n', 3], ['  > x\nRain.\n', 2], ['!wow\n', 1]] as const) {
      const { editor, onChange } = await setup(body);
      caret(editor, 0, offset);
      const gone = editor.state.doc.child(0).textContent[offset - 1]!;
      deleteBefore(editor);
      typeIn(editor, gone);
      expect(onChange).toHaveBeenLastCalledWith(body);
      cleanup();
    }
    // a space deleted before the mark of "  @bob", then the mark character typed and deleted there
    const { editor, onChange } = await setup('  @bob\n');
    caret(editor, 0, 2);
    deleteBefore(editor);
    typeIn(editor, '@');
    deleteBefore(editor);
    typeIn(editor, ' ');
    expect(onChange).toHaveBeenLastCalledWith('  @bob\n');
    cleanup();
    // the character after the mark of "!aAY" changed to the mark character and back
    const s = await setup('!aAY\n');
    caret(s.editor, 0, 1);
    deleteBefore(s.editor);
    typeIn(s.editor, '!');
    deleteBefore(s.editor);
    typeIn(s.editor, 'a');
    expect(s.onChange).toHaveBeenLastCalledWith('!aAY\n');
  });

  it('typing over a selection from the start of one line to the start of the next keeps the next line as it was', async () => {
    const { editor, box, onChange } = await setup('Rain falls.\n\nMARA\nLate again.\n');
    selectLines(editor, 1, 0, 2, 0);
    typeIn(editor, 'Sun.');
    expect(shown(box).map(([, t]) => t)).toEqual(['Rain falls.', 'Sun.', 'Late again.']);
    expect(onChange).toHaveBeenLastCalledWith('Rain falls.\n\nSun.\nLate again.\n');
  });

  it('cutting whole lines keeps the next line’s type, as Backspace does', async () => {
    const { editor, box, onChange } = await setup('BOB\nHi.\n\nMARY\nYo.\n');
    selectLines(editor, 0, 0, 2, 0);
    let copied = '';
    const event = new Event('cut', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { clearData() {}, setData: (t: string, v: string) => void (t === 'text/plain' && (copied = v)) } });
    act(() => void editor.view.dom.dispatchEvent(event));
    expect(copied).toBe('BOB\nHi.\n\n');
    expect(shown(box)).toEqual([['character', 'MARY'], ['dialogue', 'Yo.']]);
    expect(onChange).toHaveBeenLastCalledWith('MARY\nYo.\n');
  });

  it('select all and delete leaves one empty line with no mark of the old text; a heading typed there reads as one', async () => {
    const { editor, box, onChange } = await setup('﻿.SNIPER POV\n\nRain.\n');
    act(() => {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, editor.state.doc.content.size - 1)));
    });
    press(box, 'Backspace');
    expect(shown(box).map(([, t]) => t)).toEqual(['']);
    expect(onChange).toHaveBeenLastCalledWith('﻿\n');
    typeIn(editor, 'EXT. B');
    expect(shown(box)).toEqual([['scene', 'EXT. B']]);
    expect(onChange).toHaveBeenLastCalledWith('﻿EXT. B\n');
  });
});

/** The clipboard as copy or cut leaves it: every type the editor wrote (text/plain is what other apps paste). */
function clipboard(editor: Editor, kind: 'copy' | 'cut'): Record<string, string> {
  const store: Record<string, string> = {};
  const event = new Event(kind, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      clearData: () => Object.keys(store).forEach((k) => delete store[k]),
      setData: (t: string, v: string) => void (store[t] = v),
      getData: (t: string) => store[t] ?? '',
    },
  });
  act(() => void editor.view.dom.dispatchEvent(event));
  return store;
}

/** Pastes a clipboard (everything copy or cut wrote) at the selection, as the browser does. */
function pasteClipboard(editor: Editor, store: Record<string, string>) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (t: string) => store[t] ?? '', types: Object.keys(store), files: [], items: [] },
  });
  act(() => void editor.view.dom.dispatchEvent(event));
}

describe('ScriptEditor: copy, cut and paste inside the editor add no mark (review N2, ruling P5)', () => {
  it('cut on-screen "NOISE" / "mo" from "!LOUD NOISE" / "more", pasted after "H" in "Hi.": no "!" comes with it', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\n!LOUD NOISE\nmore\n\n@BOB\nHi.\n');
    selectLines(editor, 1, 5, 2, 2);
    const clip = clipboard(editor, 'cut');
    expect(clip['text/plain']).toBe('NOISE\nmo');
    expect(shown(box).map(([, t]) => t)).toEqual(['INT. A - DAY', 'LOUD re', 'BOB', 'Hi.']);
    caret(editor, 3, 1);
    pasteClipboard(editor, clip);
    expect(shown(box)).toEqual([['scene', 'INT. A - DAY'], ['action', 'LOUD re'], ['character', 'BOB'], ['dialogue', 'HNOISE'], ['dialogue', 'moi.']]);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\n!LOUD re\n\n@BOB\nHNOISE\nmoi.\n');
  });

  it('copy (not only cut) of the same selection pastes the same visible text and leaves the original as it was', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\n!LOUD NOISE\nmore\n\n@BOB\nHi.\n');
    selectLines(editor, 1, 5, 2, 2);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('NOISE\nmo');
    caret(editor, 4, 1);
    pasteClipboard(editor, clip);
    expect(shown(box).map(([, t]) => t)).toEqual(['INT. A - DAY', 'LOUD NOISE', 'more', 'BOB', 'HNOISE', 'moi.']);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\n!LOUD NOISE\nmore\n\n@BOB\nHNOISE\nmoi.\n');
  });

  it('"in." to "BO" across a character line, cut and pasted into a line: no "@" shows', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\nRain.\n\n@BOB\nHi.\n\nShe goes.\n');
    selectLines(editor, 1, 2, 2, 2);
    const clip = clipboard(editor, 'cut');
    expect(clip['text/plain']).toBe('in.\n\nBO');
    caret(editor, 3, 3);
    pasteClipboard(editor, clip);
    const texts = shown(box).map(([, t]) => t);
    expect(texts).toEqual(['INT. A - DAY', 'RaB', 'Hi.', 'Shein.', 'BO goes.']);
    expect(onChange.mock.lastCall![0]).not.toContain('@');
  });

  it('a whole line that carries a mark ("@mara") copies as its bytes; pasted onto the end of "Rain." it joins as "mara"', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\nRain.\n\n@mara\nHi.\n');
    selectLines(editor, 2, 0, 2, 4);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('@mara'); // what another app gets: the line keeps its type there
    caret(editor, 1);
    pasteClipboard(editor, clip);
    expect(shown(box)[1]).toEqual(['action', 'Rain.mara']);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\nRain.mara\n\n@mara\nHi.\n');
  });

  it('a chosen lowercase name, written "@mara", copied whole and pasted onto the end of "Rain.", joins as "mara"', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\nRain.\n');
    caret(editor, 1);
    press(box, 'Enter');
    press(box, 'Tab');
    typeIn(editor, 'mara');
    press(box, 'Enter');
    typeIn(editor, 'Hi.');
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\nRain.\n\n@mara\nHi.\n');
    selectLines(editor, 2, 0, 2, 4);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('@mara');
    caret(editor, 1);
    pasteClipboard(editor, clip);
    expect(shown(box)[1]).toEqual(['action', 'Rain.mara']);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\nRain.mara\n\n@mara\nHi.\n');
  });

  it('a whole forced line ("!LOUD NOISE") and part of the next, pasted into a line, join as visible text only', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\n!LOUD NOISE\nmore\n\n@BOB\nHi.\n');
    selectLines(editor, 1, 0, 2, 2);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('!LOUD NOISE\nmo');
    caret(editor, 4, 1);
    pasteClipboard(editor, clip);
    expect(shown(box).slice(4)).toEqual([['dialogue', 'HLOUD NOISE'], ['dialogue', 'moi.']]);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\n!LOUD NOISE\nmore\n\n@BOB\nHLOUD NOISE\nmoi.\n');
  });

  it('a selection covering whole lines exactly copies their bytes and pastes them on a new line with their types', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\nRain.\n\n@mara\nHi.\n\nEXT. B - DAY\n');
    selectLines(editor, 2, 0, 3, 3);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('@mara\nHi.');
    caret(editor, 4);
    press(box, 'Enter');
    pasteClipboard(editor, clip);
    expect(shown(box).slice(4)).toEqual([['scene', 'EXT. B - DAY'], ['character', 'mara'], ['dialogue', 'Hi.']]);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\nRain.\n\n@mara\nHi.\n\nEXT. B - DAY\n\n@mara\nHi.\n');
    // pasted again onto the end of "Rain.": the first line joins it as visible text; "Hi." stands alone
    caret(editor, 1);
    pasteClipboard(editor, clip);
    expect(shown(box).slice(1, 3)).toEqual([['action', 'Rain.mara'], ['action', 'Hi.']]);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\nRain.mara\nHi.\n\n@mara\nHi.\n\nEXT. B - DAY\n\n@mara\nHi.\n');
  });

  it('a partial selection inside one line copies only its visible characters, and pastes them as they are', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\n!LOUD NOISE\n\n@BOB\nHi.\n');
    selectLines(editor, 1, 0, 1, 4);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('LOUD');
    caret(editor, 3, 1);
    pasteClipboard(editor, clip);
    expect(shown(box)[3]).toEqual(['dialogue', 'HLOUDi.']);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\n!LOUD NOISE\n\n@BOB\nHLOUDi.\n');
  });

  it('the same text pasted from another app (plain text only) keeps every character, as before (P1)', async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\nRain.\n\n@mara\nHi.\n');
    caret(editor, 1);
    pasteClipboard(editor, { 'text/plain': '@mara' });
    expect(shown(box)[1]).toEqual(['action', 'Rain.@mara']);
    expect(onChange).toHaveBeenLastCalledWith('INT. A - DAY\n\nRain.@mara\n\n@mara\nHi.\n');
  });
});

/** A clipboard another page could write: `plain` as text/plain and `json` as the editor's own copy in its HTML. */
function craftedClipboard(plain: string, json: string): Record<string, string> {
  const p = document.createElement('p');
  p.setAttribute('data-script-copy', json);
  p.textContent = 'x';
  return { 'text/plain': plain, 'text/html': p.outerHTML };
}

const BLANK_TEXT = (s: string) => s !== '  ' && /^[ \t]*$/.test(s);
/** What a reload of `text` shows: each non-blank line's type and text. */
const reloadOf = (text: string) => parseFountain(text).lines.filter((l) => !BLANK_TEXT(l.text)).map((l) => [l.type, l.text]);
const shownLines = (box: HTMLElement) => shown(box).filter(([, t]) => !BLANK_TEXT(t));

/** Pastes `store` into `body` at line `index` (its end) and gives what is shown and saved; the editor is then removed. */
async function pasteInto(body: string, index: number, store: Record<string, string>) {
  const { editor, box } = await setup(body);
  caret(editor, index);
  pasteClipboard(editor, store);
  const result = { shown: shown(box), visible: shownLines(box), saved: docText(editor.state.doc) };
  cleanup();
  return result;
}

describe('ScriptEditor: the clipboard HTML is untrusted (review R1, ruling P7)', () => {
  const BODY = 'INT. A - DAY\n\nRain.\n';

  /** The paste of a crafted clipboard: what is saved is what is shown (P2), and the same as text/plain alone gives. */
  async function expectPlainOnly(plain: string, json: string) {
    const alone = await pasteInto(BODY, 1, { 'text/plain': plain });
    const got = await pasteInto(BODY, 1, craftedClipboard(plain, json));
    expect(got.visible).toEqual(reloadOf(got.saved));
    expect(got.saved).toBe(alone.saved);
    expect(got.shown).toEqual(alone.shown);
    return got;
  }

  it('a gap holding text (the reviewer\'s input A) puts no hidden line into the file', async () => {
    const json = JSON.stringify({
      text: 'x\ny\nz',
      lines: [
        { text: 'a', attrs: null, gap: '' },
        { text: 'b', attrs: null, gap: '\nSECRET LINE\n\n' },
        { text: 'c', attrs: null, gap: '\n' },
      ],
    });
    const got = await expectPlainOnly('x\ny\nz', json);
    expect(got.saved).not.toContain('SECRET');
  });

  it('a raw line with a crafted source (the reviewer\'s input B) puts no hidden scene heading into the file', async () => {
    const plain = '\n\nHi.\n\nc';
    const json = JSON.stringify({
      text: plain,
      lines: [
        { text: '', attrs: null, gap: '' },
        {
          text: 'Hi.',
          attrs: { lineType: 'raw', gap: '\n\n', origin: { type: 'raw', text: 'Hi.', source: 'Hi.\n\nEXT. HIDDEN - NIGHT' }, chosen: null, written: null },
          gap: '\n\n',
        },
        { text: 'c', attrs: null, gap: '\n\n' },
      ],
    });
    const got = await expectPlainOnly(plain, json);
    expect(got.saved).not.toContain('HIDDEN');
  });

  it('lines that disagree with text/plain (the reviewer\'s input C) are not pasted: text/plain is', async () => {
    const got = await expectPlainOnly('hello', JSON.stringify({ text: 'hello', lines: [{ text: 'EVIL', attrs: null, gap: '' }] }));
    expect(got.saved).toContain('Rain.hello');
    expect(got.saved).not.toContain('EVIL');
  });

  it('extra fields (gap, origin, attributes) are never used, even on lines that match text/plain', async () => {
    const plain = 'x\n\nINT. B - NIGHT\n\nz';
    const json = JSON.stringify({
      lines: [
        { text: 'x', type: 'action', whole: false, gap: '\nSECRET\n' },
        {
          text: 'INT. B - NIGHT',
          type: 'scene',
          whole: true,
          gap: '\n\nSECRET\n\n',
          origin: { type: 'scene', text: 'INT. B - NIGHT', source: 'INT. B - NIGHT\n\nSECRET' },
          attrs: { lineType: 'scene', origin: { type: 'scene', text: 'INT. B - NIGHT', source: 'SECRET' }, chosen: 'scene', written: { text: 'INT. B - NIGHT', bytes: 'SECRET' } },
          written: { text: 'INT. B - NIGHT', bytes: 'SECRET' },
        },
        { text: 'z', type: 'action', whole: false, origin: { source: 'SECRET' } },
      ],
    });
    const got = await expectPlainOnly(plain, json);
    expect(got.saved).toBe('INT. A - DAY\n\nRain.x\n\nINT. B - NIGHT\n\nz\n');
  });

  it.each([
    ['an unknown line type', 'x\nHi.\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'Hi.', type: 'villain', whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['a text that is not a string', 'x\n5\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 5, type: 'action', whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['a whole flag that is not a boolean', 'x\nHi.\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'Hi.', type: 'action', whole: 'yes' }, { text: 'z', type: 'action', whole: false }] })],
    ['a type that is not a string', 'x\nHi.\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'Hi.', type: null, whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['lines that are not a list', 'hello', JSON.stringify({ lines: { text: 'hello', type: 'action', whole: false } })],
    ['no lines at all', 'hello', JSON.stringify({ lines: [] })],
    ['a line that is not an object', 'hello', JSON.stringify({ lines: ['hello'] })],
    ['a copy that is not an object', 'hello', 'null'],
    ['malformed JSON', 'hello', '{"lines":[{"text":"hello","type":"action","whole":false}'],
    ['JSON nested very deep', 'hello', '['.repeat(100000) + ']'.repeat(100000)],
    ['a line text holding "\\n"', 'a\nSECRET', JSON.stringify({ lines: [{ text: 'a\nSECRET', type: 'action', whole: false }] })],
    ['a line text holding "\\r"', 'a\rSECRET', JSON.stringify({ lines: [{ text: 'a\rSECRET', type: 'action', whole: false }] })],
    ['a line text holding "\\r\\n"', 'a\r\nb', JSON.stringify({ lines: [{ text: 'a\r\nb', type: 'action', whole: true }] })],
    ['a whole flag that lies (a line between said to be in part)', 'x\nHi.\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'Hi.', type: 'action', whole: false }, { text: 'z', type: 'action', whole: false }] })],
    ['a whole flag that lies (bytes that do not spell the type: "Hello" as a scene heading)', 'x\nHello\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'Hello', type: 'scene', whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['a type that lies ("Rain" as a character)', 'x\n\nRain\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'Rain', type: 'character', whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['a line in part whose text is not its bytes ("mara" for "@mara")', '@mara', JSON.stringify({ lines: [{ text: 'mara', type: 'character', whole: false }] })],
    ['a whole line whose text is more than its bytes show', 'x\n@mara\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'mara SECRET', type: 'character', whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['fewer lines than text/plain', 'x\ny\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'z', type: 'action', whole: false }] })],
    ['more lines than text/plain', 'x\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'y', type: 'action', whole: true }, { text: 'z', type: 'action', whole: false }] })],
    ['a gap row that is a line ("  ") in text/plain', 'x\n  \nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: 'z', type: 'action', whole: false }] })],
    ['a huge list of lines', 'hello', JSON.stringify({ lines: Array.from({ length: 200000 }, (_, i) => ({ text: `l${i}`, type: 'action', whole: true })) })],
    // (review 3, N1: a real copy never writes a whole line of empty text; matched to blank rows, it swallowed them)
    ['whole lines of empty text', 'x\n\n\nz', JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, { text: '', type: 'scene', whole: true }, { text: '', type: 'scene', whole: true }, { text: 'z', type: 'action', whole: false }] })],
  ])('%s: the paste is text/plain alone', async (_name, plain, json) => {
    await expectPlainOnly(plain, json);
  });

  it("the editor's own copy is still used when the clipboard comes back with other line endings", async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\nRain.\n\n@mara\nHi.\n');
    selectLines(editor, 2, 0, 3, 3);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/html']).not.toContain('origin');
    caret(editor, 1);
    pasteClipboard(editor, { ...clip, 'text/plain': clip['text/plain']!.replace(/\n/g, '\r\n') });
    expect(shown(box)[1]).toEqual(['action', 'Rain.mara']); // as text/plain alone it would be "Rain.@mara"
    expect(shownLines(box)).toEqual(reloadOf(onChange.mock.lastCall![0] as string));
  });

  it("a whole line of blank text that writes a mark (\"\\t>\") is still the editor's own copy", async () => {
    const { editor, box, onChange } = await setup('INT. A - DAY\n\n\t>\n\nRain.\n');
    expect(shown(box)[1]).toEqual(['transition', '\t']);
    selectLines(editor, 1, 0, 2, 2);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('\t>\n\nRa');
    const json = new DOMParser().parseFromString(clip['text/html']!, 'text/html').querySelector('[data-script-copy]')!.getAttribute('data-script-copy')!;
    expect(readCopied(json, clip['text/plain']!)).toEqual([
      { text: '\t', type: 'transition', whole: true, gap: '' },
      { text: 'Ra', type: 'action', whole: false, gap: '\n\n' },
    ]);
    caret(editor, 2);
    pasteClipboard(editor, clip);
    expect(shown(box)[2]).toEqual(['action', 'Rain.\t']); // the mark does not come with it
    expect(shownLines(box)).toEqual(reloadOf(onChange.mock.lastCall![0] as string));
  });

  it("a whole blank line written with a mark (\"@\\t\") after blank rows that equal its text is still the editor's own copy (seed 4242)", async () => {
    const { editor } = await setup('5 sg Film\n\t\n\t\n \n@\t\n\nRain.\n');
    expect(shown(editor.view.dom)[1]).toEqual(['character', '\t']);
    selectLines(editor, 0, 0, 2, 0);
    const clip = clipboard(editor, 'copy');
    expect(clip['text/plain']).toBe('5 sg Film\n\t\n\t\n \n@\t\n\n');
    const json = new DOMParser().parseFromString(clip['text/html']!, 'text/html').querySelector('[data-script-copy]')!.getAttribute('data-script-copy')!;
    expect(readCopied(json, clip['text/plain']!)).toEqual([
      { text: '5 sg Film', type: 'action', whole: true, gap: '' },
      { text: '\t', type: 'character', whole: true, gap: '\n\t\n\t\n \n' },
      { text: '', type: 'action', whole: false, gap: '\n\n' },
    ]);
  });

  it('a huge copy that does match text/plain pastes, and saves what it shows', async () => {
    const texts = Array.from({ length: 2000 }, (_, i) => `Line ${i}.`);
    const plain = ['x', ...texts, 'z'].join('\n\n');
    const json = JSON.stringify({ lines: [{ text: 'x', type: 'action', whole: false }, ...texts.map((t) => ({ text: t, type: 'action', whole: true })), { text: 'z', type: 'action', whole: false }] });
    const got = await pasteInto(BODY, 1, craftedClipboard(plain, json));
    expect(got.visible).toEqual(reloadOf(got.saved));
    expect(got.saved).toBe(`INT. A - DAY\n\nRain.${plain}\n`);
  });
});
