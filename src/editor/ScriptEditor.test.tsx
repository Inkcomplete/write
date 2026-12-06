import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import ScriptEditor, { typeAnnouncement } from './ScriptEditor';
import { docText, settleTransaction } from './scriptLines';
import { parseFountain, type LineType } from '../screenplay/fountain';
import { generate, rng } from '../screenplay/testing/generate';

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
      ['action', 'Late.'], // as a reload reads it while the line above is empty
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

  it('Escape, then Tab, leaves the editor: the Tab is the browser’s and the line keeps its type', async () => {
    const { editor, box } = await setup('He waits.\n');
    caret(editor, 0);
    press(box, 'Escape');
    expect(press(box, 'Tab')).toBe(true);
    expect(shown(box)).toEqual([['action', 'He waits.']]);
    // only that one Tab: the next is the editor's again
    expect(press(box, 'Tab')).toBe(false);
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
    expect(onChange).toHaveBeenLastCalledWith('INT. DOCK - NIGHT\n\nRain on the boards.\n\nMARA\nLate again.\n\n');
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
    expect(onChange).toHaveBeenLastCalledWith('He waits.\n\nEXT. HARBOUR - DAY\n\nBOATS strain.\n\nMARA\nThe lamp.\n\n');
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

describe('ScriptEditor: what the writer sees is what a reload shows', () => {
  const blank = (t: string) => t !== '  ' && /^[ \t]*$/.test(t);
  const reload = (text: string) => parseFountain(text).lines.filter((l) => !blank(l.text)).map((l) => [l.type, l.text]);

  it('property: random typing, Enter, Backspace, Tab, paste, undo and redo', async () => {
    const r = rng(4242);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const WORDS = ['INT. ', 'EXT. BAY - DAY', 'MARA', 'he', 'Waits.', '(beat)', 'CUT TO:', '!', '@', '.', '>', '<', '~', '#',
      '/*', '*/', '[[', ']]', 'Title: ', '  ', '\t', '*x*', 'TO:', 'Café', '日本'];
    const PASTES = ['A.\nB.', 'INT. HOUSE - DAY\n\nHe sits.\n', 'BOB\nHi.\n\nShe goes.', '/*\nhidden\n*/\n', '\r\n\r\nx\r\n', 'one'];
    let first: unknown;
    const sessions = Number(process.env.EDITOR_SESSIONS ?? 120);
    for (let n = 0; n < sessions && !first; n++) {
      const body = n < fixtures.length ? fixtures[n]![1] : generate(r);
      const { editor, box, onChange } = await setup(body);
      for (let op = 0; op < 14 && !first; op++) {
        const lines = editor.state.doc.childCount;
        const i = Math.floor(r() * lines);
        const kind = pick(['type', 'type', 'enter', 'shiftEnter', 'backspace', 'tab', 'shiftTab', 'paste', 'undo', 'redo']);
        if (kind === 'type') {
          caret(editor, i, Math.floor(r() * (editor.state.doc.child(i).content.size + 1)));
          typeText(editor, pick(WORDS) + (r() < 0.5 ? pick(WORDS) : ''));
        } else if (kind === 'enter' || kind === 'shiftEnter') {
          caret(editor, i, r() < 0.6 ? undefined : Math.floor(r() * (editor.state.doc.child(i).content.size + 1)));
          press(box, 'Enter', { shiftKey: kind === 'shiftEnter' });
        } else if (kind === 'backspace') {
          caret(editor, i, 0);
          press(box, 'Backspace');
        } else if (kind === 'tab' || kind === 'shiftTab') {
          caret(editor, i);
          press(box, 'Tab', { shiftKey: kind === 'shiftTab' });
        } else if (kind === 'paste') {
          caret(editor, i, Math.floor(r() * (editor.state.doc.child(i).content.size + 1)));
          paste(editor, pick(PASTES));
        } else if (kind === 'undo') {
          act(() => void editor.commands.undo());
        } else {
          act(() => void editor.commands.redo());
        }
        const saved = docText(editor.state.doc);
        const seen = shown(box);
        const problems = [
          seen.some(([, t]) => /[\r\n]/.test(t)) && 'a line holds a line break',
          settleTransaction(editor.state) !== null && 'the document was left unsettled',
          JSON.stringify(seen.filter(([, t]) => !blank(t))) !== JSON.stringify(reload(saved)) && 'the screen differs from a reload',
          (onChange.mock.lastCall?.[0] ?? body) !== saved && 'the last text reported is not the document',
        ].filter(Boolean);
        if (problems.length) first = { n, op, kind, problems, body, saved, seen, reload: reload(saved) };
      }
      if (!first) {
        act(() => {
          while (editor.commands.undo());
        });
        if (docText(editor.state.doc) !== body) first = { n, problem: 'undoing everything did not give back the text', body, got: docText(editor.state.doc) };
      }
      cleanup();
    }
    expect(first).toBeUndefined();
  }, 120_000);
});

describe('typeAnnouncement', () => {
  it('names the caret line when its type changes, and says nothing when nothing does', () => {
    expect(typeAnnouncement({ types: ['action'], caret: 0 }, { types: ['character'], caret: 0 })).toBe('Character');
    expect(typeAnnouncement({ types: ['action'], caret: 0 }, { types: ['action'], caret: 0 })).toBe('');
  });

  it('names a neighbour whose type an edit changed', () => {
    expect(typeAnnouncement({ types: ['character', 'dialogue'], caret: 0 }, { types: ['action', 'action'], caret: 0 })).toBe(
      'Action. Next line is now Action',
    );
    expect(typeAnnouncement({ types: ['scene', 'action', 'dialogue'], caret: 1 }, { types: ['scene', 'action', 'action'], caret: 1 })).toBe(
      'Next line is now Action',
    );
  });
});
