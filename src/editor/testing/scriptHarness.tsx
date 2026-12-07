// The script editor's safety net (step 5, Task 4A review I3). Random sessions drive the real editor —
// typing (through the editor's own text-input handler), Enter, Shift+Enter, Backspace, Delete, Tab,
// Shift+Tab, the Line type picker, selections across lines then typing or deleting, cut, paste, drop,
// select-all and delete, undo and redo, opening and closing a construct, and copy or cut then paste
// back — and after every step check the rulings' principles:
// - P1: the test keeps its own record of what every line should hold — the text before the step plus
//   what was typed, pasted or dropped — and every line must still spell it. The only difference
//   allowed is a forcing mark that the saved line carries but the screen does not show (or the other
//   way round), never a character of the record;
// - P2: the screen is what a reload of the saved text shows, and nothing is left to settle;
// - P3: an edit and its inverse (a character typed then deleted, a character changed and changed back,
//   a construct opened and closed) give back the exact bytes, with every line's type as before.
// - the assistant (Task 8; F9, F10): a fix or a note's suggestion accepted in a line goes in only in
//   action, dialogue or parenthetical text and changes exactly the characters it claims, with every
//   line's type kept, or not at all; an accepted continuation adds at most one element at the end,
//   which shows exactly what was suggested; each is one undo step, and redo puts it back.
// - P5: copied text is, in other apps, each line selected in part as its selected visible characters
//   and each line selected whole as its saved bytes; pasted back here (whole or partial lines, with or
//   without marks) it shows exactly the selected visible characters: no mark shows as text.
// - with notes (step 5b, Task 11b; preflight F17): the same sessions can run with 3 to 8 of the writer's
//   notes on random words; each step is recorded (bytes, line types, undo and redo depth, onChange
//   calls) so a run with notes can be compared with the same seed without them, and every highlight
//   and placement must stay inside the document.
// Test-only (this folder is left out of the path-literal scan); ScriptEditor.property.test.tsx runs it,
// ScriptEditor.notes.property.test.tsx runs it with notes.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import type { Editor } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import type { Slice } from '@tiptap/pm/model';
import ScriptEditor, { type ScriptControl } from '../ScriptEditor';
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history';
import { noteMarkRanges, type NoteMarksOptions } from '../noteMarksPlugin';
import { makeAnchor, plainTextOfDoc, plainTextOfFountain, type Placement } from '../../notes/anchor';
import type { Note } from '../../notes/fold';
import { useNotes } from '../../notes/useNotes';
import { caretLineType, docText, readCopied, savedLines, setTypeTransaction, settleTransaction } from '../scriptLines';
import { charOps } from '../fixGuard';
import { continuationTransaction, fixTransaction, suggestionTransaction, type ScriptPiece } from '../scriptAssist';
import { parseFountain, type LineType } from '../../screenplay/fountain';
import { generate, rng } from '../../screenplay/testing/generate';


const editorOf = (el: HTMLElement): Editor => (el as HTMLElement & { editor: Editor }).editor;

export async function setup(body: string, opts: { noteMarks?: NoteMarksOptions } = {}) {
  const onChange = vi.fn();
  const control = createRef<ScriptControl>() as React.MutableRefObject<ScriptControl | null>;
  render(<ScriptEditor body={body} onChange={onChange} control={control} noteMarks={opts.noteMarks} />);
  const box = await screen.findByRole('textbox', { name: 'Scene text' });
  return { onChange, box, editor: editorOf(box), control };
}

const texts = (editor: Editor): string[] => {
  const out: string[] = [];
  editor.state.doc.forEach((n) => out.push(n.textContent));
  return out;
};
const types = (editor: Editor): LineType[] => {
  const out: LineType[] = [];
  editor.state.doc.forEach((n) => out.push(n.attrs.lineType as LineType));
  return out;
};
/** Each line's saved bytes (its text when it writes none). */
const bytes = (editor: Editor): string[] => {
  const saved = savedLines(editor.state.doc);
  return texts(editor).map((t, i) => saved[i] ?? t);
};

const posOf = (editor: Editor, index: number, offset = 0) => {
  let p = 0;
  for (let i = 0; i < index; i++) p += editor.state.doc.child(i).nodeSize;
  return p + 1 + Math.min(offset, editor.state.doc.child(index).content.size);
};
const select = (editor: Editor, a: [number, number], b: [number, number] = a) =>
  act(() => {
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, posOf(editor, ...a), posOf(editor, ...b))));
  });

/** Presses a key; true when the editor left it to the browser. */
export const press = (box: HTMLElement, key: string, opts: { shiftKey?: boolean } = {}) => {
  let free = true;
  act(() => {
    free = fireEvent.keyDown(box, { key, ...opts });
  });
  return free;
};

/** Typing as the browser does it: the editor's text-input handler first, else the default insert. */
export function typeIn(view: EditorView, text: string) {
  act(() => {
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

export function paste(view: EditorView, text: string) {
  const event = new Event('paste') as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', { value: { getData: (t: string) => (t === 'text/plain' ? text : ''), types: ['text/plain'] } });
  act(() => {
    view.pasteText(text, event);
  });
}

/** Plain text dropped at the caret, as ProseMirror's drop handler inserts it. */
export function drop(view: EditorView, text: string) {
  act(() => {
    const at = view.state.selection.from;
    const slice = view.someProp('clipboardTextParser', (f) => f(text, view.state.doc.resolve(at), true, view)) as Slice | undefined;
    if (slice) view.dispatch(view.state.tr.replaceRange(at, at, slice));
  });
}

export function cut(view: EditorView): string {
  let copied = '';
  const event = new Event('cut', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: { clearData() {}, setData: (t: string, v: string) => void (t === 'text/plain' && (copied = v)), getData: () => '' },
  });
  act(() => {
    view.dom.dispatchEvent(event);
  });
  return copied;
}

/** Copy or cut as the browser does it: every type the editor puts on the clipboard (text/plain is what other apps get). */
export function clipboard(view: EditorView, kind: 'copy' | 'cut'): Record<string, string> {
  const store: Record<string, string> = {};
  const event = new Event(kind, { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: {
      clearData: () => Object.keys(store).forEach((k) => delete store[k]),
      setData: (t: string, v: string) => void (store[t] = v),
      getData: (t: string) => store[t] ?? '',
    },
  });
  act(() => {
    view.dom.dispatchEvent(event);
  });
  return store;
}

/** Pastes a clipboard (what copy or cut left on it) at the selection, through the browser's paste event. */
export function pasteClipboard(view: EditorView, store: Record<string, string>) {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (t: string) => store[t] ?? '', types: Object.keys(store), files: [], items: [] },
  });
  act(() => {
    view.dom.dispatchEvent(event);
  });
}

const FIXTURES = join(process.cwd(), 'src/screenplay/fixtures');
const fixtures = readdirSync(FIXTURES)
  .filter((f) => f.endsWith('.fountain'))
  .map((f) => readFileSync(join(FIXTURES, f), 'utf8'));
const BODIES = [
  'INT. DOCK - NIGHT\n\nRain hammers the boards.\n\nMARA\n(quietly)\nLate again.\n\nCUT TO:\n\nEXT. ROOF - DAY\n',
  'Title: Big\nAuthor: Me\n\n.SNIPER POV\n\n@McCLANE\nYo.\n~La la\n\nBRICK ^\nHey.\n\n> THE END <\n\n!LOUD\n',
  'INT. A\r\n\r\n/*\r\nold\r\n@OLD\r\nGone.\r\n*/\r\n\r\n[[a note]]\r\n\r\n# Act\r\n\r\n= syn\r\n\r\n===\r\n\r\nShe goes.\r\n',
  '/*\nold line\n@OLDNAME\nGone.\n*/\n\nINT. X - DAY\n',
  'BOB\nHi.\n\n\n\nMARY\nYo.\n  \nStill.\n',
  '',
];

const BLANK = (s: string) => s !== '  ' && /^[ \t]*$/.test(s);
const reload = (text: string) => parseFountain(text).lines.filter((l) => !BLANK(l.text)).map((l) => [l.type, l.text]);
const EOLS = /\r\n|\r|\n/;

/** A saved line without its forcing mark (or a centred line's marks). */
const unmark = (b: string) => {
  const centred = /^[ \t]*>(.*)<[ \t]*$/.exec(b);
  if (centred) return centred[1]!;
  return b.replace(/^([ \t]*)[!@.>]/, '$1');
};
/** Tab and the picker change letter case and a parenthetical's brackets (D4), nothing else. */
const loosely = (s: string) => s.toUpperCase().replace(/[()]/g, '');

/** The forcing-mark characters. */
const MARKS = '!@.><';
const count = (s: string, c: string) => s.split(c).length - 1;

/**
 * Whether `got` is `want` with only forcing-mark characters added: a mark the line was read with can
 * show once the line reads differently (an edit before it), which loses nothing.
 */
function withMarks(want: string, got: string): boolean {
  // can[i][j]: want[i..] matches got[j..]
  let next = Array.from({ length: got.length + 1 }, (_, j) => [...got.slice(j)].every((c) => MARKS.includes(c)));
  for (let i = want.length - 1; i >= 0; i--) {
    const row: boolean[] = new Array(got.length + 1).fill(false);
    for (let j = got.length - 1; j >= 0; j--) row[j] = (got[j] === want[i] && next[j + 1]!) || (MARKS.includes(got[j]!) && row[j + 1]!);
    next = row;
  }
  return next[0]!;
}

/** Whether a line still spells what the record says it should. */
function spells(want: string, shownText: string, saved: string, loose: boolean): boolean {
  const f = loose ? loosely : (s: string) => s;
  // (also the bytes without a centred line's outer spaces, which the screen does not show)
  const inner = saved.replace(/^[ \t]+|[ \t]+$/g, '');
  return [shownText, saved, unmark(saved), inner].some((x) => f(x) === f(want) || withMarks(f(want), f(x)));
}

type Pos = [number, number];

/**
 * The lines after replacing the selection a..b with `inserted` (text with line breaks). A selection
 * from the start of one line to the start of another, replaced by typing or pasting, keeps the line
 * it ends at as it was (M7); deleting it takes out the whole lines before it.
 */
function replaced(lines: string[], a: Pos, b: Pos, inserted: string | null): string[] {
  const out = [...lines];
  const [ai, ao] = a;
  const [bi, bo] = b;
  if (ai < bi && ao === 0 && (inserted === null || bo === 0)) {
    if (inserted === null) {
      out.splice(ai, bi - ai + 1, lines[bi]!.slice(bo));
      return out;
    }
    out.splice(ai, bi - ai, ...joinInserted('', inserted, ''));
    return out;
  }
  out.splice(ai, bi - ai + 1, ...joinInserted(lines[ai]!.slice(0, ao), inserted ?? '', lines[bi]!.slice(bo)));
  return out;
}

/** Inserted text between two halves of a line: its first and last pieces join them; blank pieces between are blank lines (gaps). */
function joinInserted(before: string, inserted: string, after: string): string[] {
  const parts = inserted.split(EOLS);
  if (parts.length === 1) return [before + parts[0] + after];
  const middle = parts.slice(1, -1).filter((p) => !BLANK(p));
  return [before + parts[0], ...middle, parts[parts.length - 1] + after];
}

/** The lines after pasting the editor's own copied pieces (one per copied line) at a caret: the first and last join the text there. */
function pastedBack(lines: string[], [i, o]: Pos, pieces: string[]): string[] {
  const head = lines[i]!.slice(0, o);
  const tail = lines[i]!.slice(o);
  const joined = pieces.length === 1 ? [head + pieces[0] + tail] : [head + pieces[0], ...pieces.slice(1, -1), pieces[pieces.length - 1] + tail];
  return [...lines.slice(0, i), ...joined, ...lines.slice(i + 1)];
}

/** Line i joined with the line after it. */
const joinedAt = (lines: string[], i: number) => [...lines.slice(0, i), lines[i]! + lines[i + 1]!, ...lines.slice(i + 2)];

const WORDS = ['a', 'Hello ', 'INT. ', 'EXT. BAY - DAY', 'MARA', 'he', '(beat)', '(', ')', 'CUT TO:', 'TO:', '!', '@', '.', '>', '<',
  '~', '#', '=', '^', '/*', '*/', '[[', ']]', ' ', '  ', '\t', 'Title: ', '*x*', 'Café', '日本', 'é'];
const PASTES = ['@bob', '.5 seconds later', '!wow', '> THE END <', ' ', '\t', '  ', '~La la', 'BRICK ^', 'one', '# Act', '= syn',
  'A.\nB.', '@bob\nHi.', 'INT. HOUSE - DAY\n\nHe sits.\n', 'BOB\nHi.\n\nShe goes.', '/*\nhidden\n*/\n', '\r\n\r\nx\r\n',
  'x\r\n@y\r\n.z', '\nfoo', 'foo\n', '\n', '  \n\t\n!a', '[[\nnote\n]]', 'Title: X\nAuthor: Y\n\nINT. A'];
/** What Claude might put in a line (a fix, a note's suggestion), including what would change how it reads. */
const FIXES = ['the', 'a', '', 'É', 'INT. ', 'EXT. BAY - DAY', 'CUT TO:', ':', '(', ')', '!', '@', '.', '>', '<', '~', '#', '=',
  '[[', ']]', '/*', '*/', ' ', '  ', 'MARA', 'Mara', 'TO:', 'beat', '日本'];
/** What Claude might continue with: the text of one line. */
const CONTINUATIONS = [' and waits.', 'She goes.', 'MARA', '(beat)', 'INT. ROOF - NIGHT', 'EXT. BAY - DAY', 'CUT TO:', '@bob', '!wow',
  '.5 SECONDS', '> THE END <', '[[a note]]', '# Act', '= syn', '~La la', ' ', 'Not tonight.', 'Title: X', '/* x */', 'é'];
const PICKS: Exclude<LineType, 'raw'>[] = ['scene', 'action', 'character', 'parenthetical', 'dialogue', 'transition', 'centred'];

interface Step {
  kind: string;
  /** What every line should spell afterwards, by the record; null when the step makes no promise (undo, redo). */
  want: string[] | null;
  loose?: boolean;
}

/** A failed session again, from its body and the random numbers it drew (`tape` in a failure); `trace` sees each step. */
export interface Replay {
  body: string;
  tape: number[];
  trace?(op: number, log: unknown, editor: Editor): void;
}

/** A note of the writer's on `quote` at plain-text offsets from..to, as useNotes would give it. */
export function scriptNote(id: string, plain: string, from: number, to: number): Note {
  return {
    id,
    text: `note ${id}`,
    source: 'writer',
    at: '2026-12-06T10:00:00Z',
    leaves: [id],
    others: [],
    trashed: false,
    target: { kind: 'scene', id: 'scene1', anchor: makeAnchor(plain, from, to) },
    on: '',
    colour: 'yellow',
    status: 'open',
    replies: [],
    updated: '2026-12-06T10:00:00Z',
  };
}

/** 3 to 8 notes on random words of `body` (none when it has no words), from their own random numbers. */
function randomNotes(body: string, random: () => number): Note[] {
  const plain = plainTextOfFountain(body);
  const words = [...plain.matchAll(/\S+/g)].map((m) => [m.index!, m.index! + m[0].length] as const);
  if (!words.length) return [];
  const notes: Note[] = [];
  const n = 3 + Math.floor(random() * 6);
  for (let k = 0; k < n; k++) {
    const a = Math.floor(random() * words.length);
    const b = Math.min(words.length - 1, a + Math.floor(random() * 4));
    notes.push(scriptNote(`note${String(k).padStart(8, '0')}`, plain, words[a]![0], words[b]![1]));
  }
  return notes;
}

/** What a step left, for comparing a session with notes and the same session without. */
export interface StepRecord {
  n: number;
  op: number;
  text: string;
  types: LineType[];
  changes: number;
  last: unknown;
  undo: number;
  redo: number;
}

export interface SessionOptions {
  /** Each session opens with 3 to 8 notes on random words (step 5b), and every placement is checked. */
  notes?: boolean;
  /** Told what each step left (and, as op -1, the end of the session after undoing everything). */
  record?(r: StepRecord): void;
}

export async function runSessions(sessions: number, seed: number, replay?: Replay, options: SessionOptions = {}): Promise<unknown> {
  // The notes leave when a session ends: their refresh goes nowhere (no book is open here).
  const realRefresh = useNotes.getState().refreshAnchors;
  if (options.notes) useNotes.setState({ refreshAnchors: async () => {} });
  try {
    return await sessionsOf(sessions, seed, replay, options);
  } finally {
    if (options.notes) useNotes.setState({ refreshAnchors: realRefresh });
  }
}

async function sessionsOf(sessions: number, seed: number, replay: Replay | undefined, options: SessionOptions): Promise<unknown> {
  const random = rng(seed);
  let tape: number[] = [];
  const r = () => {
    const v = replay ? (replay.tape[tape.length] ?? random()) : random();
    tape.push(v);
    return v;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const somewhere = (editor: Editor): Pos => {
    const i = Math.floor(r() * editor.state.doc.childCount);
    return [i, Math.floor(r() * (editor.state.doc.child(i).content.size + 1))];
  };
  const range = (editor: Editor): [Pos, Pos] => {
    const n = editor.state.doc.childCount;
    let a = Math.floor(r() * n);
    let b = Math.min(n - 1, a + Math.floor(r() * 3));
    if (a > b) [a, b] = [b, a];
    const lineStarts = r() < 0.5;
    const ao = lineStarts ? 0 : Math.floor(r() * (editor.state.doc.child(a).content.size + 1));
    let bo = lineStarts ? 0 : Math.floor(r() * (editor.state.doc.child(b).content.size + 1));
    if (a === b && bo < ao) bo = ao;
    if (a === b && lineStarts && b + 1 < n) b++;
    return [
      [a, ao],
      [b, bo],
    ];
  };

  for (let n = 0; n < (replay ? 1 : sessions); n++) {
    const body = replay
      ? replay.body
      : n < fixtures.length
        ? fixtures[n]!
        : n < fixtures.length + BODIES.length
          ? BODIES[n - fixtures.length]!
          : generate(random);
    tape = [];
    // (their own random numbers, so the session draws the same ones with notes and without)
    const notes = options.notes ? randomNotes(body, rng(seed * 31 + n)) : [];
    let placements = new Map<string, Placement>();
    const noteMarks: NoteMarksOptions | undefined = options.notes
      ? {
          notes: () => notes,
          onPlacements: (p) => (placements = p),
          activeId: () => notes[0]?.id ?? null,
          onActivate: () => {},
          onAdd: () => {},
          onJump: () => {},
        }
      : undefined;
    const { editor, box, onChange, control } = await setup(body, { noteMarks });
    const view = editor.view;
    const log: unknown[] = [];
    const record = (op: number) =>
      options.record?.({
        n,
        op,
        text: docText(editor.state.doc),
        types: types(editor),
        changes: onChange.mock.calls.length,
        last: onChange.mock.lastCall?.[0],
        undo: undoDepth(editor.state),
        redo: redoDepth(editor.state),
      });
    /** Every highlight and placement inside the document (notes only). */
    const notesInside = (): string[] => {
      if (!options.notes) return [];
      const problems: string[] = [];
      const size = editor.state.doc.content.size;
      for (const [id, r] of noteMarkRanges(editor.state))
        if (r.from < 0 || r.to > size || r.to <= r.from) problems.push(`the highlight of ${id} is outside the document: ${r.from}..${r.to} of ${size}`);
      const length = plainTextOfDoc(editor.state.doc).text.length;
      for (const [id, p] of placements) if (p && (p.from < 0 || p.to > length || p.to <= p.from)) problems.push(`the placement of ${id} is outside the text: ${JSON.stringify(p)} of ${length}, range ${JSON.stringify(noteMarkRanges(editor.state).get(id))}`);
      if (editor.state.doc.textContent && view.dom.querySelectorAll('.postit-mark').length === 0 && noteMarkRanges(editor.state).size > 0)
        problems.push('placed notes are not drawn');
      return problems;
    };

    /** P1 and P2 after a step. */
    const check = (step: Step): string[] => {
      const shownTexts = texts(editor);
      const saved = docText(editor.state.doc);
      const lineBytes = bytes(editor);
      const problems: string[] = [];
      if (shownTexts.some((t) => EOLS.test(t))) problems.push('a line holds a line break');
      if (settleTransaction(editor.state) !== null) problems.push('the document was left unsettled');
      const seen = shownTexts.map((t, i) => [types(editor)[i], t]).filter(([, t]) => !BLANK(t!));
      if (JSON.stringify(seen) !== JSON.stringify(reload(saved))) problems.push('the screen differs from a reload (P2)');
      if ((onChange.mock.lastCall?.[0] ?? body) !== saved) problems.push('the last text reported is not the document');
      if (step.want) {
        if (step.want.length !== shownTexts.length) problems.push(`P1: ${shownTexts.length} lines, the record has ${step.want.length}`);
        else
          step.want.forEach((w, i) => {
            if (!spells(w, shownTexts[i]!, lineBytes[i]!, step.loose ?? false))
              problems.push(`P1: line ${i} should spell ${JSON.stringify(w)}; shows ${JSON.stringify(shownTexts[i])}, saved ${JSON.stringify(lineBytes[i])}`);
          });
      }
      return problems;
    };

    for (let op = 0; op < 16; op++) {
      const before = texts(editor);
      const beforeText = docText(editor.state.doc);
      /** The types of the lines in the file (an empty line is not in it yet). */
      const fileTypes = () => types(editor).filter((_, i) => savedLines(editor.state.doc)[i] !== null);
      const beforeTypes = fileTypes();
      const kind = pick([
        'type', 'type', 'type', 'selectType', 'enter', 'shiftEnter', 'backspaceStart', 'deleteEnd', 'backspaceMid', 'tab', 'shiftTab',
        'picker', 'pickerRun', 'selectDelete', 'cut', 'paste', 'paste', 'pasteOver', 'drop', 'selectAllDelete', 'undo', 'redo',
        'pairType', 'pairChange', 'pairConstruct', 'copyBack', 'cutBack', 'assistFix', 'assistNote', 'assistContinue',
      ]);
      let step: Step = { kind, want: null };
      let pair: string | null = null;
      /** Problems a step found along the way (copy and cut, then paste back). */
      let extra: string[] = [];
      let inverse = kind.startsWith('pair');
      if (kind === 'type') {
        const at = somewhere(editor);
        const w = pick(WORDS);
        select(editor, at);
        typeIn(view, w);
        step = { kind, want: replaced(before, at, at, w) };
        log.push([kind, at, w]);
      } else if (kind === 'selectType' || kind === 'pasteOver') {
        const [a, b] = range(editor);
        const w = kind === 'selectType' ? pick(WORDS) : pick(PASTES);
        select(editor, a, b);
        if (kind === 'selectType') typeIn(view, w);
        else paste(view, w);
        step = { kind, want: replaced(before, a, b, w) };
        log.push([kind, a, b, w]);
      } else if (kind === 'selectDelete' || kind === 'cut') {
        const [a, b] = range(editor);
        select(editor, a, b);
        if (kind === 'cut') cut(view);
        else press(box, r() < 0.5 ? 'Backspace' : 'Delete');
        const empty = a[0] === b[0] && a[1] === b[1];
        step = { kind, want: empty ? null : replaced(before, a, b, null) };
        log.push([kind, a, b]);
      } else if (kind === 'enter' || kind === 'shiftEnter') {
        const at: Pos = r() < 0.6 ? [Math.floor(r() * before.length), Infinity] : somewhere(editor);
        const line = before[at[0]]!;
        at[1] = Math.min(at[1], line.length);
        // Enter just before a parenthetical's closing bracket ends the line after the bracket (enterTransaction)
        const beforeClose = kind === 'enter' && types(editor)[at[0]] === 'parenthetical' && /^\)[ \t]*$/.test(line.slice(at[1]));
        select(editor, at);
        press(box, 'Enter', { shiftKey: kind === 'shiftEnter' });
        const added = texts(editor).length === before.length + 1;
        const end: Pos = [at[0], line.length];
        // Enter on an empty line, or in an empty "()", changes its type instead of adding a line
        step = { kind, want: !added ? before : beforeClose ? replaced(before, end, end, '\n') : replaced(before, at, at, '\n'), loose: true };
        log.push([kind, at]);
      } else if (kind === 'backspaceStart') {
        const i = Math.floor(r() * before.length);
        select(editor, [i, 0]);
        press(box, 'Backspace');
        const joined = texts(editor).length === before.length - 1 && i > 0;
        step = { kind, want: joined ? joinedAt(before, i - 1) : before };
        log.push([kind, i]);
      } else if (kind === 'deleteEnd') {
        const i = Math.floor(r() * before.length);
        select(editor, [i, before[i]!.length]);
        press(box, 'Delete');
        const joined = texts(editor).length === before.length - 1 && i + 1 < before.length;
        step = { kind, want: joined ? joinedAt(before, i) : before };
        log.push([kind, i]);
      } else if (kind === 'backspaceMid') {
        const at = somewhere(editor);
        if (at[1] === 0) continue;
        select(editor, at);
        deleteBefore(editor);
        step = { kind, want: replaced(before, [at[0], at[1] - 1], at, '') };
        log.push([kind, at]);
      } else if (kind === 'tab' || kind === 'shiftTab' || kind === 'picker') {
        const at = somewhere(editor);
        select(editor, at);
        if (kind === 'picker') {
          const to = pick(PICKS);
          act(() => control.current!.setType(to));
          log.push([kind, at, to]);
        } else {
          press(box, 'Tab', { shiftKey: kind === 'shiftTab' });
          log.push([kind, at]);
        }
        step = { kind, want: before, loose: true };
      } else if (kind === 'pickerRun') {
        // A run of arrow keys in the Line type picker (step-5 R-I1, R2-M1): 1 to 7 steps up or down
        // the list (wrapping, as a radio group does), ended by focus leaving, a click or Enter on the
        // last type, or nothing. It must end exactly as choosing the last type directly from the line
        // as it was, and a run that ends on a refused type leaves the redo history as it was.
        const at = somewhere(editor);
        select(editor, at);
        const start = editor.state;
        const redoBefore = redoDepth(start);
        let k = Math.max(0, PICKS.indexOf(caretLineType(start) as (typeof PICKS)[number]));
        const down = r() < 0.5;
        const count = 1 + Math.floor(r() * 7);
        const path: LineType[] = [];
        for (let i = 0; i < count; i++) {
          k = (k + (down ? 1 : PICKS.length - 1)) % PICKS.length;
          const to = PICKS[k]!;
          path.push(to);
          act(() => control.current!.setType(to, false));
        }
        const last = PICKS[k]!;
        const end = pick(['leave', 'choose', 'none'] as const);
        if (end === 'choose') act(() => control.current!.setType(last, true));
        else if (end === 'leave') act(() => control.current!.endRun());
        log.push([kind, at, path, end]);
        const direct = setTypeTransaction(start, last);
        const want = docText((direct ? start.apply(direct) : start).doc);
        if (docText(editor.state.doc) !== want) extra.push(`a run of picker steps to ${last} differs from choosing it directly (R-I1)`);
        if (!direct && redoDepth(editor.state) !== redoBefore) extra.push('a run ending on a refused type changed what redo brings back (R2-M1)');
        step = { kind, want: before, loose: true };
      } else if (kind === 'paste' || kind === 'drop') {
        const at = somewhere(editor);
        const w = pick(PASTES);
        select(editor, at);
        if (kind === 'paste') paste(view, w);
        else drop(view, w);
        step = { kind, want: replaced(before, at, at, w) };
        log.push([kind, at, w]);
      } else if (kind === 'copyBack' || kind === 'cutBack') {
        // P5: copy or cut, then paste back somewhere. Other apps get, for each line selected in part,
        // its selected visible characters, and for each line selected whole its saved bytes; a paste
        // back here gives exactly the selected visible characters, with no mark showing as text.
        const [a, b] = range(editor);
        if (a[0] === b[0] && a[1] === b[1]) continue;
        const saved = savedLines(editor.state.doc);
        const pieces: string[] = [];
        const plain: string[] = [];
        for (let i = a[0]; i <= b[0]; i++) {
          const text = before[i]!;
          const from = i === a[0] ? a[1] : 0;
          const to = i === b[0] ? b[1] : text.length;
          const whole = from === 0 && to === text.length && (text !== '' || (i !== a[0] && i !== b[0]));
          if (whole && text === '') continue; // an empty line writes nothing
          pieces.push(text.slice(from, to));
          plain.push(whole ? (saved[i] ?? text) : text.slice(from, to));
        }
        select(editor, a, b);
        const clip = clipboard(view, kind === 'cutBack' ? 'cut' : 'copy');
        const problems: string[] = [];
        // (compared without blank lines: the gaps between lines hold them too)
        const solid = (ps: string[]) => ps.filter((p) => !/^[ \t]*$/.test(p));
        if (JSON.stringify(solid((clip['text/plain'] ?? '').split(EOLS))) !== JSON.stringify(solid(plain)))
          problems.push(`P5: the plain text copied is ${JSON.stringify(clip['text/plain'])}; its lines should be ${JSON.stringify(plain)}`);
        // P7: the editor's own copy, read back as any clipboard is, must be accepted, or the paste
        // back would be read as outside text
        const json = new DOMParser().parseFromString(clip['text/html'] ?? '', 'text/html').querySelector('[data-script-copy]')?.getAttribute('data-script-copy');
        if (!json || readCopied(json, clip['text/plain'] ?? '') === null) problems.push(`P7: the editor's own copy ${JSON.stringify(json)} is not accepted back`);
        if (kind === 'cutBack') problems.push(...check({ kind, want: replaced(before, a, b, null) }));
        // (what the lines show now: the cut can change how a line next to it reads, as any edit can)
        const mid = texts(editor);
        const at = somewhere(editor);
        const ownBytes = bytes(editor)[at[0]]!;
        // now and then the clipboard goes through another app, which keeps only the plain text
        const outside = r() < 0.25;
        select(editor, at);
        pasteClipboard(view, outside ? { 'text/plain': clip['text/plain'] ?? '' } : clip);
        log.push([kind, a, b, at, outside]);
        const want = outside ? replaced(mid, at, at, clip['text/plain'] ?? '') : pastedBack(mid, at, pieces);
        step = { kind, want };
        // the editor's own copy pasted back gives exactly the lines it holds (4A rereview 2, R3)
        if (!outside && want.length !== texts(editor).length) {
          problems.push(`P5: the paste back gives ${texts(editor).length} lines; it should give ${want.length}: ${JSON.stringify(texts(editor))}`);
        } else if (!outside) {
          const shownNow = texts(editor);
          const bytesNow = bytes(editor);
          for (let k = at[0]; k < at[0] + pieces.length; k++) {
            const w = want[k]!;
            // Only mark characters the line the paste went into already had in its bytes may be added (that line's own
            // marks can show once the paste changes how it reads, as for any edit; P1), with a centred line's outer spaces.
            const ownMarksOnly = (x: string) =>
              [x, x.replace(/^[ \t]+|[ \t]+$/g, '')].some(
                (y) => withMarks(w, y) && [...MARKS].every((m) => count(y, m) - count(w, m) <= count(ownBytes, m)),
              );
            const edge = k === at[0] || k === at[0] + pieces.length - 1;
            const ok =
              shownNow[k] === w ||
              (edge && ownMarksOnly(shownNow[k]!)) ||
              // a mark character of the writer's own text that Fountain reads as the line's mark (it stays in the bytes)
              ((bytesNow[k] === w || (edge && ownMarksOnly(bytesNow[k]!))) && unmark(bytesNow[k]!) === shownNow[k]);
            if (!ok) problems.push(`P5: line ${k} should show ${JSON.stringify(w)}; shows ${JSON.stringify(shownNow[k])}, saved ${JSON.stringify(bytesNow[k])}`);
          }
        }
        extra = problems;
      } else if (kind === 'selectAllDelete') {
        act(() => {
          view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
        });
        press(box, 'Backspace');
        step = { kind, want: [''] };
        log.push([kind]);
      } else if (kind === 'assistFix' || kind === 'assistNote' || kind === 'assistContinue') {
        // Accepting what Claude offered, through the transactions the assistant uses (scriptAssist.ts),
        // dispatched as the plugins dispatch them: one undo step each.
        let tr: ReturnType<typeof fixTransaction> = null;
        let want: string[];
        if (kind === 'assistContinue') {
          const piece: ScriptPiece = { breaks: pick([0, 1, 2] as const), text: pick(CONTINUATIONS) };
          select(editor, [before.length - 1, Infinity]);
          tr = continuationTransaction(editor.state, piece);
          want = piece.breaks === 0 ? [...before.slice(0, -1), before.at(-1)! + piece.text] : [...before, piece.text];
          log.push([kind, piece, tr !== null]);
        } else {
          const [i, o] = somewhere(editor);
          const length = Math.min(Math.floor(r() * 4), before[i]!.length - o);
          const find = before[i]!.slice(o, o + length);
          const replace = pick(FIXES);
          if (find === replace) continue;
          tr =
            kind === 'assistFix'
              ? fixTransaction(editor.state, posOf(editor, i) - 1, charOps(find, replace).map((c) => ({ ...c, at: c.at + o })))
              : suggestionTransaction(editor.state, posOf(editor, i, o), find, replace);
          want = replaced(before, [i, o], [i, o + length], replace);
          if (tr && !['action', 'dialogue', 'parenthetical'].includes(types(editor)[i]!))
            extra.push(`the assistant changed a ${types(editor)[i]} line`);
          log.push([kind, [i, o], find, replace, tr !== null]);
        }
        const typesBefore = types(editor);
        if (tr) {
          act(() => {
            view.dispatch(closeHistory(tr));
            view.dispatch(closeHistory(view.state.tr));
          });
          if (kind !== 'assistContinue' && JSON.stringify(types(editor)) !== JSON.stringify(typesBefore))
            extra.push('an accepted fix changed a line type');
          if (kind === 'assistContinue' && JSON.stringify(types(editor).slice(0, typesBefore.length)) !== JSON.stringify(typesBefore))
            extra.push('an accepted continuation changed the type of a line already there');
          const afterText = docText(editor.state.doc);
          act(() => void editor.commands.undo());
          if (docText(editor.state.doc) !== beforeText) extra.push('undo did not take the accepted suggestion out in one step');
          act(() => void editor.commands.redo());
          if (docText(editor.state.doc) !== afterText) extra.push('redo did not put the accepted suggestion back');
        } else {
          want = before;
          if (docText(editor.state.doc) !== beforeText) extra.push('a refused suggestion changed the text');
        }
        step = { kind, want };
      } else if (kind === 'undo' || kind === 'redo') {
        act(() => void (kind === 'undo' ? editor.commands.undo() : editor.commands.redo()));
        log.push([kind]);
      } else {
        // P3: an edit, then its inverse, as the writer makes it on screen. That is possible only while
        // the edited line shows exactly what was typed with the caret just after it: when the edit
        // makes Fountain read the line differently, a forcing mark (and a centred line's spaces) can
        // leave the screen and take the caret with them. Then only P1 and P2 are checked.
        const at = somewhere(editor);
        /** Whether line `i` shows `text` with the caret at `offset`. */
        const exactly = (i: number, text: string, offset: number) => {
          const { $from, empty } = view.state.selection;
          return empty && $from.index(0) === i && $from.parentOffset === offset && $from.parent.textContent === text;
        };
        const [i, o] = at;
        let mid: string[] | null = null;
        let typed: string;
        let undoable = true;
        if (kind === 'pairChange') {
          if (o === 0) continue;
          typed = pick([...'x@!./*[#=']);
          select(editor, at);
          deleteBefore(editor);
          const less = replaced(before, [i, o - 1], at, '');
          if (exactly(i, less[i]!, o - 1)) {
            typeIn(view, typed);
            mid = replaced(before, [i, o - 1], at, typed);
          } else {
            mid = less;
            undoable = false;
          }
        } else {
          typed = kind === 'pairType' ? pick([...'a@!.>#=~( )\t<*/[]']) : pick(['/*', '[[', '/* ', '[[ ']);
          if (kind === 'pairConstruct' && r() < 0.6) at[1] = 0;
          select(editor, at);
          typeIn(view, typed);
          mid = replaced(before, at, at, typed);
        }
        log.push([kind, at, typed]);
        pair = check({ kind, want: mid }).join('; ') || null;
        if (pair !== null || !undoable || !exactly(at[0], mid[at[0]]!, (kind === 'pairChange' ? at[1] - 1 : at[1]) + typed.length)) {
          step = { kind, want: mid };
          inverse = false;
        } else {
          replay?.trace?.(op, 'typed', editor);
          for (let k = 0; k < typed.length; k++) {
            deleteBefore(editor);
            replay?.trace?.(op, 'deleted', editor);
          }
          if (kind === 'pairChange') typeIn(view, before[i]![o - 1]!);
          step = { kind, want: before };
        }
      }
      replay?.trace?.(op, log[log.length - 1], editor);
      const problems = check(step);
      problems.push(...notesInside());
      record(op);
      if (pair) problems.unshift(`between the two edits: ${pair}`);
      problems.push(...extra);
      if (pair === null && inverse) {
        if (docText(editor.state.doc) !== beforeText) problems.push('P3: the edit and its inverse did not give back the bytes');
        if (JSON.stringify(fileTypes()) !== JSON.stringify(beforeTypes)) problems.push('P3: the edit and its inverse did not give back the types');
      }
      if (problems.length) {
        const failure = { n, op, kind, problems, body, log, before, beforeText, after: texts(editor), saved: docText(editor.state.doc), tape };
        cleanup();
        return failure;
      }
    }
    act(() => {
      while (editor.commands.undo()) replay?.trace?.(-1, 'undo', editor);
    });
    record(-1);
    if (docText(editor.state.doc) !== body) {
      const failure = { n, problem: 'undoing everything did not give back the text', body, log, got: docText(editor.state.doc), tape };
      cleanup();
      return failure;
    }
    cleanup();
  }
  return undefined;
}

