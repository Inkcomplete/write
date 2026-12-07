// The assistant inside a screenplay (step 5, Task 8; preflight F9, F10, F29): what a fix, a note's
// suggestion and a continuation may change in the script editor, and the transactions that put them
// in. Every one goes through the editor's own paths (a text edit inside a line, or the paste path
// for new lines), so the settle step, the journal, autosave and undo treat it as the writer's own
// edit, and rulings P1 to P3 keep holding. Pure functions of editor state.
//
// A text edit (a fix, a note's suggestion) is offered only inside action, dialogue and parenthetical
// text. It is tried on the state first: it is kept only if, after the editor has settled it, every
// line keeps its type (and whether the writer chose it), only that line's text changed, the saved
// Fountain changed by exactly the characters the edit claims (so no forcing mark or other hidden byte
// moved) and the parser reads every line of the saved text as the same type as before.
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { Node as PmNode } from '@tiptap/pm/model';
import { parseFountain, type LineType } from '../screenplay/fountain';
import { docEnding, docText, insertLines, pastedLines, savedLines, type LineAttrs, type Pasted } from './scriptLines';
import { applyOps } from './fixItems';
import type { CharOp } from './fixGuard';

/** The line types whose text the assistant may change (F10): never capitals lines, raw lines or marks. */
export const ASSIST_TYPES: ReadonlySet<LineType> = new Set(['action', 'dialogue', 'parenthetical']);

/** Whether the node is a script line the assistant may change the text of. */
export function assistable(node: PmNode | null | undefined): boolean {
  return !!node && node.type.name === 'line' && ASSIST_TYPES.has(node.attrs.lineType as LineType);
}

/** What changed between two texts: the characters taken out and the ones put in, between their common start and end. */
function change(a: string, b: string): { removed: string; inserted: string } {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { removed: a.slice(head, a.length - tail), inserted: b.slice(head, b.length - tail) };
}

const sameLines = (a: PmNode, b: PmNode, i: number) => {
  const x = a.child(i).attrs as LineAttrs;
  const y = b.child(i).attrs as LineAttrs;
  return x.lineType === y.lineType && x.chosen === y.chosen;
};

/** The marks that open or close a comment or a note: another Fountain app may hide all after one, even mid-line. */
const CONSTRUCT = /\/\*|\*\/|\[\[|\]\]/g;
const constructs = (s: string) => s.match(CONSTRUCT)?.length ?? 0;

/** A scene heading's opening word: its full stop does not end a sentence. */
export const HEADING_START = /^(?:int\.\/ext|int\/ext|int|ext|est|i\/e)[. ]/i;

/**
 * Whether a continuation's first line, on a new line, is a character's name standing alone before a
 * line break: Claude meant a name and then what is said, and only the name would go in (as action or
 * as dialogue), which is junk (Task 8 review M1). A scene heading, a transition (`… TO:`) and a
 * forced or centred line are not names.
 */
export function nameBeforeBreak(line: string, followedByBreak: boolean): boolean {
  const t = line.trim();
  return followedByBreak && /\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t) && !HEADING_START.test(t) && !t.endsWith(':') && !/^[!.>@~]/.test(t);
}

const parsedTypes = (text: string) =>
  parseFountain(text)
    .lines.map((l) => l.type)
    .join(' ');

/**
 * Whether `tr`, a change to the text of one line, may go in (see the top of this file). Run on the
 * state the transaction was built on; nothing is dispatched.
 */
export function keepsLines(state: EditorState, tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  const before = state.doc;
  const after = state.apply(tr).doc;
  if (after.childCount !== before.childCount || tr.doc.childCount !== before.childCount) return false;
  let edited = -1;
  for (let i = 0; i < before.childCount; i++) {
    if (!sameLines(before, after, i)) return false;
    if (before.child(i).textContent === after.child(i).textContent) continue;
    if (edited >= 0) return false;
    edited = i;
  }
  if (edited < 0 || !assistable(before.child(edited))) return false;
  const was = before.child(edited).textContent;
  const now = after.child(edited).textContent;
  // no new "/*", "*/", "[[" or "]]": this app opens a comment or a note only at a line's start, but
  // another Fountain app may hide the rest of the script after one (Task 8 review M2)
  if (constructs(now) > constructs(was)) return false;
  // the screen shows the edit's own text: settling changed nothing of it
  if (now !== tr.doc.child(edited).textContent) return false;
  const savedBefore = docText(before);
  const savedAfter = docText(after);
  const visible = change(was, now);
  const saved = change(savedBefore, savedAfter);
  if (visible.removed !== saved.removed || visible.inserted !== saved.inserted) return false;
  return parsedTypes(savedBefore) === parsedTypes(savedAfter);
}

/** A fix's character edits in the line starting at `pos`, as one transaction; null when it may not go in. */
export function fixTransaction(state: EditorState, pos: number, ops: CharOp[]): Transaction | null {
  const tr = state.tr;
  applyOps(tr, pos + 1, ops);
  return keepsLines(state, tr) ? tr : null;
}

/** A note's suggestion (`find` at `at` becomes `replace`) as one transaction; null when it may not go in. */
export function suggestionTransaction(state: EditorState, at: number, find: string, replace: string): Transaction | null {
  const tr = state.tr.insertText(replace, at, at + find.length);
  return keepsLines(state, tr) ? tr : null;
}

/**
 * A continuation in a screenplay: `text` (one line, never a line break) after `breaks` line endings.
 * With none it is more of the line the caret is in; with one, a new line of the same element; with
 * two, a new element after a blank line (F9: at most one element).
 */
export interface ScriptPiece {
  breaks: 0 | 1 | 2;
  text: string;
}

/** What the grey text shows for a continuation: its line breaks, then its text. */
export const pieceText = (piece: ScriptPiece): string => '\n'.repeat(piece.breaks) + piece.text;

/**
 * Reads a continuation's text (control characters already taken out; `\n` the only line ending) as
 * a ScriptPiece: the line breaks it starts with (at most two count), then its first line. On a new,
 * empty line it is always that line's text.
 */
export function readPiece(text: string, onEmptyLine: boolean): { breaks: 0 | 1 | 2; rest: string } {
  const lead = /^(?:[ \t]*\n)+/.exec(text)?.[0] ?? '';
  const n = (lead.match(/\n/g) ?? []).length;
  if (onEmptyLine) return { breaks: 0, rest: text.slice(lead.length).replace(/^[ \t]+/, '') };
  if (n === 0) return { breaks: 0, rest: text };
  return { breaks: n >= 2 ? 2 : 1, rest: text.slice(lead.length).replace(/^[ \t]+/, '') };
}

/**
 * The transaction that puts a continuation in at the caret (the very end of the script), through the
 * editor's paste path: the text joins the caret's line, or comes as a new line read from its bytes
 * (derived, as a pasted line is), so it reloads exactly as shown (P2) and is edited like any line
 * read from the file. Null when it is refused: it must keep every line already there as it was (its
 * type, the writer's choice and its saved bytes; the caret's line may only grow at its end), and the
 * line it adds or grows must read as a non-raw line that shows exactly the suggested text.
 */
export function continuationTransaction(state: EditorState, piece: ScriptPiece): Transaction | null {
  if (piece.text === '' || /[\r\n]/.test(piece.text) || constructs(piece.text) > 0) return null;
  const pasted: Pasted =
    piece.breaks === 0
      ? { first: piece.text, middle: [], last: null, lastGap: '' }
      : pastedLines(pieceText(piece), docEnding(state.doc));
  const tr = insertLines(state, pasted);
  const before = state.doc;
  const after = state.apply(tr).doc;
  const n = before.childCount;
  const added = piece.breaks === 0 ? 0 : 1;
  if (after.childCount !== n + added) return null;
  const savedBefore = savedLines(before);
  const savedAfter = savedLines(after);
  for (let i = 0; i < n; i++) {
    if (!sameLines(before, after, i)) return null;
    const was = before.child(i).textContent;
    const now = after.child(i).textContent;
    if (i < n - 1 || added) {
      if (now !== was || savedAfter[i] !== savedBefore[i]) return null;
    } else {
      const grown = savedBefore[i] === null || (savedAfter[i] ?? '').startsWith(savedBefore[i]!);
      if (now !== was + piece.text || !grown) return null;
    }
  }
  const line = after.child(after.childCount - 1);
  if (line.attrs.lineType === 'raw' || savedAfter[after.childCount - 1] === null) return null;
  if (added && line.textContent !== piece.text) return null;
  return tr;
}
