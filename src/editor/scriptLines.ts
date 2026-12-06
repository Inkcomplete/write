// The script editor's document model (step 5, Task 4A): how a Fountain text becomes ProseMirror
// lines and back, and the edits Tab, Enter, Shift+Enter, Backspace and paste make. Pure functions of
// editor state; ScriptEditor.tsx wires them to keys.
//
// The document is a list of `line` nodes, one per Fountain line (src/screenplay/fountain.ts):
// - `lineType` is the line's type, as a reload of the saved text would read it;
// - `gap` is the blank-line run before it (the model's gaps[i]); null until filled in from F19;
// - `origin` is the line as the file had it when it was opened (type, text, exact source, forcing
//   mark). While the line still has that type and text its source is written again, so an
//   untouched line keeps its bytes; a line typed in the editor has none.
// The doc's own attributes keep what comes before the first line (`lead`: a byte order mark, leading
// blank lines) and after the last (`trail`).
//
// After every change the document is settled (`settle`): each line takes the type and text a reload
// would show, so what the writer sees is always what the saved text reads back as.
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import {
  parseFountain,
  serialiseFountain,
  settle,
  type LineType,
  type Script,
  type ScriptLine,
} from '../screenplay/fountain';
import { enterAddsLine, newLineGap, nextOnEnter, nextOnTab, retype, startsNewElement } from '../screenplay/lineTypes';

export interface LineOrigin {
  type: LineType;
  text: string;
  source?: string;
  forced?: boolean;
}

export interface LineAttrs {
  lineType: LineType;
  gap: string | null;
  origin: LineOrigin | null;
}

const EOL = /\r\n|\r|\n/;
const EOLS = /\r\n|\r|\n/g;
const isBlank = (text: string) => /^[ \t]*$/.test(text);
const endings = (gap: string) => gap.match(EOLS)?.length ?? 0;
/** The gap without its last blank line (as removeBlankLine in fountain.ts). */
const lessOneBlank = (gap: string) => gap.replace(/[ \t]*(?:\r\n|\r|\n)$/, '');

/** The ProseMirror JSON for a Fountain text. An empty text is one empty line of `emptyType`. */
export function scriptContent(body: string, emptyType: LineType) {
  const s = parseFountain(body);
  if (s.lines.length === 0) {
    return { type: 'doc', attrs: { lead: s.gaps[0] ?? '', trail: '' }, content: [lineJSON({ lineType: emptyType, gap: null, origin: null }, '')] };
  }
  return {
    type: 'doc',
    attrs: { lead: s.gaps[0]!, trail: s.gaps[s.lines.length]! },
    content: s.lines.map((l, i) => lineJSON({ lineType: l.type, gap: i === 0 ? null : s.gaps[i]!, origin: originOf(l) }, l.text)),
  };
}

function originOf(l: ScriptLine): LineOrigin {
  const o: LineOrigin = { type: l.type, text: l.text };
  if (l.source !== undefined) o.source = l.source;
  if (l.forced) o.forced = true;
  return o;
}

function lineJSON(attrs: LineAttrs, text: string) {
  return text ? { type: 'line', attrs, content: [{ type: 'text', text }] } : { type: 'line', attrs };
}

/** The file's first line ending (as lineEnding in fountain.ts), read straight from the document. */
export function docEnding(doc: PMNode): string {
  const gaps: string[] = [doc.attrs.lead as string];
  doc.forEach((n) => gaps.push((n.attrs.gap as string | null) ?? ''));
  gaps.push(doc.attrs.trail as string);
  for (const g of gaps) {
    const m = EOL.exec(g);
    if (m) return m[0];
  }
  return '\n';
}

/** A line of the model from a node: the file's source and mark only while they still fit (editText, retype). */
function modelLine(attrs: LineAttrs, text: string): ScriptLine {
  const { lineType: type, origin } = attrs;
  if (!origin || origin.type !== type) return { type, text };
  if (origin.text !== text) return origin.forced ? { type, text, forced: true } : { type, text };
  const line: ScriptLine = { type, text };
  if (origin.source !== undefined) line.source = origin.source;
  if (origin.forced) line.forced = true;
  return line;
}

/** The Fountain model of the document. */
export function docScript(doc: PMNode): Script {
  const ending = docEnding(doc);
  const lines: ScriptLine[] = [];
  const gaps: string[] = [doc.attrs.lead as string];
  let prev: LineType = 'action';
  doc.forEach((node, _offset, i) => {
    const attrs = node.attrs as LineAttrs;
    lines.push(modelLine(attrs, node.textContent));
    if (i > 0) gaps.push(attrs.gap ?? newLineGap(prev, attrs.lineType, ending));
    prev = attrs.lineType;
  });
  gaps.push(doc.attrs.trail as string);
  return { lines, gaps };
}

/** The text the document saves as. */
export function docText(doc: PMNode): string {
  return serialiseFountain(docScript(doc));
}

/** Each line's type and text as a reload of the document's saved text would read them. */
function settledLines(doc: PMNode): ScriptLine[] | null {
  const script = docScript(doc);
  const settled = settle(script);
  return settled.lines.length === script.lines.length ? settled.lines : null;
}

interface LineAt {
  node: PMNode;
  /** Position before the node. */
  pos: number;
  index: number;
}

function lineAt(doc: PMNode, pos: number): LineAt {
  const $pos = doc.resolve(pos);
  const index = Math.min($pos.index(0), doc.childCount - 1);
  return { node: doc.child(index), pos: $pos.posAtIndex(index, 0), index };
}

function lineStart(doc: PMNode, index: number): number {
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

/**
 * Replaces `from` (a line's text, starting at `textStart`) with `to`, touching only what differs, so
 * the caret stays where it was. Retyping changes letter case and a parenthetical's brackets; settling
 * adds or removes a forcing mark at the start of a line.
 */
function replaceText(tr: Transaction, textStart: number, from: string, to: string): void {
  if (from === to) return;
  const same = (a: string, b: string) => a === b || a.toUpperCase() === b.toUpperCase();
  let head = 0;
  while (head < from.length && head < to.length && same(from[head]!, to[head]!)) head++;
  let tail = 0;
  while (tail < from.length - head && tail < to.length - head && same(from[from.length - 1 - tail]!, to[to.length - 1 - tail]!)) tail++;
  const schema = tr.doc.type.schema;
  const swap = (at: number, a: string, b: string) => {
    if (a === b) return;
    if (!b) tr.delete(textStart + at, textStart + at + a.length);
    else if (!a) tr.insert(textStart + at, schema.text(b));
    else tr.replaceWith(textStart + at, textStart + at + a.length, schema.text(b));
  };
  // From the end, so earlier positions stay valid: the matched tail, the middle, the matched head.
  for (let k = 0; k < tail; k++) swap(from.length - 1 - k, from[from.length - 1 - k]!, to[to.length - 1 - k]!);
  swap(head, from.slice(head, from.length - tail), to.slice(head, to.length - tail));
  for (let k = head - 1; k >= 0; k--) swap(k, from[k]!, to[k]!);
}

/** The gap before a line of type `to` after a line of type `prev`, changed only where F19 says otherwise. */
function fittingGap(gap: string, prev: LineType, to: LineType, ending: string): string {
  const n = endings(gap);
  if (startsNewElement(prev, to)) return n >= 2 ? gap : gap + ending;
  return n >= 2 ? ending : gap;
}

/** Gives line `index` type `to`: letter case and brackets as `retype` says (D4), the gap before it as F19 says. */
function retypeLine(tr: Transaction, index: number, to: LineType): void {
  const pos = lineStart(tr.doc, index);
  const node = tr.doc.child(index);
  const attrs = node.attrs as LineAttrs;
  const text = node.textContent;
  const next = retype({ type: attrs.lineType, text }, to).text;
  const changed: LineAttrs = { ...attrs, lineType: to };
  if (index > 0) {
    const ending = docEnding(tr.doc);
    const prev = tr.doc.child(index - 1).attrs.lineType as LineType;
    changed.gap = fittingGap(attrs.gap ?? newLineGap(prev, to, ending), prev, to, ending);
  }
  const sel = tr.selection;
  const caret = sel.empty && sel.from > pos && sel.from <= pos + node.nodeSize - 1 ? sel.from - pos - 1 : null;
  tr.setNodeMarkup(pos, undefined, changed);
  replaceText(tr, pos + 1, text, next);
  if (caret === null || next.length === text.length) return;
  // Brackets put on or taken off: the caret stays with the words, inside the brackets.
  const lead = /^[ \t]*/.exec(text)![0].length;
  const core = text.trim().length;
  const at =
    next.length === text.length + 2
      ? Math.min(Math.max(caret + 1, lead + 1), lead + 1 + core)
      : Math.min(Math.max(caret - 1, lead), Math.max(lead, lead + core - 2));
  tr.setSelection(TextSelection.create(tr.doc, pos + 1 + at));
}

/**
 * Tab or Shift+Tab on every line the selection touches: the next type in Task 3's order that the
 * line can really have where it stands (a type a reload would not read back is skipped, so the
 * writer is never shown a type the file will not keep). Raw lines keep their type. Null when
 * nothing changes.
 */
export function tabTransaction(state: EditorState, shift: boolean): Transaction | null {
  const tr = state.tr;
  const { from, to } = state.selection;
  const first = lineAt(state.doc, from).index;
  const last = lineAt(state.doc, to).index;
  for (let i = first; i <= last; i++) {
    const was = tr.doc.child(i).attrs.lineType as LineType;
    if (was === 'raw') continue;
    for (let candidate = nextOnTab(was, shift); candidate !== was; candidate = nextOnTab(candidate, shift)) {
      if (retypeIfKept(state, tr, i, candidate)) break;
    }
  }
  return tr.docChanged ? tr : null;
}

/** Gives line `i` the type `to` in `tr` only if a reload of the saved text would read it back as `to`. */
function retypeIfKept(state: EditorState, tr: Transaction, i: number, to: LineType): boolean {
  const trial = state.apply(tr).tr;
  retypeLine(trial, i, to);
  if (settledLines(trial.doc)?.[i]?.type !== to) return false;
  retypeLine(tr, i, to);
  return true;
}

/**
 * The Line type picker: every line the selection touches becomes `to`, by the same step Tab takes
 * (retypeIfKept), so the caret stays and a type the file would not keep is refused. Raw lines keep
 * their type. Null when nothing changes.
 */
export function setTypeTransaction(state: EditorState, to: LineType): Transaction | null {
  const tr = state.tr;
  const { from, to: end } = state.selection;
  const first = lineAt(state.doc, from).index;
  const last = lineAt(state.doc, end).index;
  for (let i = first; i <= last; i++) {
    const was = tr.doc.child(i).attrs.lineType as LineType;
    if (was !== 'raw' && was !== to) retypeIfKept(state, tr, i, to);
  }
  return tr.docChanged ? tr : null;
}

/** The type of the line the caret is in. */
export function caretLineType(state: EditorState): LineType {
  return lineAt(state.doc, state.selection.from).node.attrs.lineType as LineType;
}

/** Every line's type, in order. */
export function lineTypes(doc: PMNode): LineType[] {
  const types: LineType[] = [];
  doc.forEach((n) => types.push(n.attrs.lineType as LineType));
  return types;
}

/** Enter (Task 3, F19): the line that usually follows, a blank line before a new element. */
export function enterTransaction(state: EditorState): Transaction {
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  const { node, pos, index } = lineAt(tr.doc, $from.pos);
  const type = node.attrs.lineType as LineType;
  const text = node.textContent;
  const offset = $from.parentOffset;
  const ending = docEnding(tr.doc);
  const line = tr.doc.type.schema.nodes.line!;
  // In a parenthetical the closing bracket Tab put there is part of the line's end: Enter just
  // before it ends the line, and Enter in an empty "()" makes it a dialogue line instead.
  const beforeClose = type === 'parenthetical' && /^\)[ \t]*$/.test(text.slice(offset));
  if (beforeClose && /^[ \t]*\($/.test(text.slice(0, offset))) {
    retypeLine(tr, index, 'dialogue');
    return tr.scrollIntoView();
  }
  if (offset === text.length || beforeClose) {
    const blank = isBlank(text);
    const next = nextOnEnter(type, blank);
    if (!enterAddsLine(type, blank)) {
      if (next !== type) retypeLine(tr, index, next);
      return tr.scrollIntoView();
    }
    tr.split(pos + 1 + text.length, 1, [{ type: line, attrs: { lineType: next, gap: newLineGap(type, next, ending), origin: null } }]);
    tr.setSelection(TextSelection.create(tr.doc, pos + text.length + 3));
  } else if (offset === 0) {
    // An empty line above (splitLine at offset 0); the line, its type and its bytes stay as they are.
    const inDialogue = type === 'dialogue' || type === 'parenthetical';
    const above: LineAttrs = { lineType: inDialogue ? 'dialogue' : 'action', gap: node.attrs.gap as string | null, origin: null };
    tr.split($from.pos, 1, [{ type: line, attrs: { ...node.attrs, gap: inDialogue ? ending : ending + ending } }]);
    tr.setNodeMarkup(pos, undefined, above);
  } else {
    const next = nextOnEnter(type, false);
    tr.split($from.pos, 1, [{ type: line, attrs: { lineType: next, gap: newLineGap(type, next, ending), origin: null } }]);
  }
  return tr.scrollIntoView();
}

/** The type a line break inside the same element (Shift+Enter) gives the new line. */
function sameElementType(type: LineType): LineType {
  if (type === 'character') return 'dialogue';
  if (type === 'scene' || type === 'transition' || type === 'raw') return nextOnEnter(type, false);
  return type;
}

/** Shift+Enter (F19): a line break inside the same element, one line ending before the new line. */
export function shiftEnterTransaction(state: EditorState): Transaction {
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  const { $from } = tr.selection;
  const { node } = lineAt(tr.doc, $from.pos);
  const attrs: LineAttrs = { lineType: sameElementType(node.attrs.lineType as LineType), gap: docEnding(tr.doc), origin: null };
  tr.split($from.pos, 1, [{ type: tr.doc.type.schema.nodes.line!, attrs }]);
  return tr.scrollIntoView();
}

/**
 * Backspace at the start of a line with blank lines above it takes out one blank line, not the
 * whole gap (removeBlankLine); with none, the default join (joinLines) runs. Delete at the end of a
 * line does the same for the line below. Null when the default should run.
 */
export function blankLineTransaction(state: EditorState, forward: boolean): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty) return null;
  const { node, index } = lineAt(state.doc, $from.pos);
  const tr = state.tr;
  if (!forward && $from.parentOffset === 0) {
    if (index === 0) {
      const lead = state.doc.attrs.lead as string;
      return endings(lead) > 0 && lessOneBlank(lead) !== lead ? tr.setDocAttribute('lead', lessOneBlank(lead)) : null;
    }
    const gap = node.attrs.gap as string | null;
    if (gap === null || endings(gap) < 2) return null;
    return tr.setNodeMarkup(lineStart(state.doc, index), undefined, { ...node.attrs, gap: lessOneBlank(gap) });
  }
  if (forward && $from.parentOffset === node.content.size && index + 1 < state.doc.childCount) {
    const below = state.doc.child(index + 1);
    const gap = below.attrs.gap as string | null;
    if (gap === null || endings(gap) < 2) return null;
    return tr.setNodeMarkup(lineStart(state.doc, index + 1), undefined, { ...below.attrs, gap: lessOneBlank(gap) });
  }
  return null;
}

/**
 * Deleting a selection that runs from the start of one line to the start of another removes those
 * whole lines (deleteLine): the line after them keeps its own type and text, and the gap with more
 * blank lines stays, so no element is glued onto another. Null for any other selection.
 */
export function deleteLinesTransaction(state: EditorState): Transaction | null {
  const { $from, $to, empty } = state.selection;
  if (empty || $from.parentOffset !== 0 || $to.parentOffset !== 0) return null;
  const a = lineAt(state.doc, $from.pos);
  const b = lineAt(state.doc, $to.pos);
  if (b.index <= a.index) return null;
  const tr = state.tr;
  const keep = b.node.attrs as LineAttrs;
  const before = a.node.attrs.gap as string | null;
  const gap = a.index === 0 ? keep.gap : before !== null && keep.gap !== null && endings(before) >= endings(keep.gap) ? before : keep.gap;
  tr.delete(a.pos, b.pos);
  tr.setNodeMarkup(a.pos, undefined, { ...keep, gap });
  return tr.scrollIntoView();
}

export interface PastedLine {
  attrs: LineAttrs;
  text: string;
}

export interface Pasted {
  lines: PastedLine[];
  /** The text ended with a line break: the text after the caret keeps its own line, as it was. */
  endsWithBreak: boolean;
}

/** Plain text as lines, read as Fountain, with its line endings made the file's. */
export function pastedLines(text: string, ending: string): Pasted {
  const s = parseFountain(text);
  const fix = (g: string) => g.replace(EOLS, ending);
  const lines: PastedLine[] = s.lines.map((l, i) => ({
    attrs: { lineType: l.type, gap: i === 0 ? null : fix(s.gaps[i]!), origin: originOf(l) },
    text: l.text,
  }));
  const tail = s.gaps[s.lines.length] ?? '';
  const endsWithBreak = s.lines.length > 0 && EOL.test(tail);
  if (endsWithBreak) lines.push({ attrs: { lineType: 'action', gap: fix(tail), origin: null }, text: '' });
  return { lines, endsWithBreak };
}

/**
 * Inserts pasted lines at the selection. One line goes into the line at the caret. Several lines:
 * the first joins the text before the caret (and keeps its own type when that text is empty), the
 * last joins the text after it; after a text that ends with a line break, the text after the caret
 * keeps its line as it was. No line ever holds a line break.
 */
export function insertLines(state: EditorState, pasted: Pasted): Transaction {
  const tr = state.tr;
  if (!state.selection.empty) tr.deleteSelection();
  const lines = pasted.lines.map((l) => ({ text: l.text, attrs: { ...l.attrs } }));
  if (lines.length === 0) return tr;
  if (lines.length === 1) return tr.insertText(lines[0]!.text).scrollIntoView();
  const { $from } = tr.selection;
  const { node, pos } = lineAt(tr.doc, $from.pos);
  const text = node.textContent;
  const before = text.slice(0, $from.parentOffset);
  const after = text.slice($from.parentOffset);
  const own = node.attrs as LineAttrs;
  const first = lines[0]!;
  first.attrs = before === '' ? { ...first.attrs, gap: own.gap } : { ...own };
  first.text = before + first.text;
  const last = lines[lines.length - 1]!;
  if (pasted.endsWithBreak) last.attrs = { ...own, gap: last.attrs.gap };
  const caret = last.text.length;
  last.text += after;
  const schema = tr.doc.type.schema;
  const nodes = lines.map((l) => lineNode(schema, l.attrs, l.text));
  tr.replaceWith(pos, pos + node.nodeSize, nodes);
  const lastStart = pos + nodes.slice(0, -1).reduce((n, x) => n + x.nodeSize, 0);
  tr.setSelection(TextSelection.create(tr.doc, lastStart + 1 + (pasted.endsWithBreak ? 0 : caret)));
  return tr.scrollIntoView();
}

function lineNode(schema: Schema, attrs: LineAttrs, text: string): PMNode {
  return schema.nodes.line!.create(attrs, text ? schema.text(text) : null);
}

/** Pasted lines from a slice (a paste with no plain text): its lines as they are. */
export function sliceLines(slice: Slice): PastedLine[] {
  const lines: PastedLine[] = [];
  slice.content.forEach((n) => {
    if (n.isText) lines.push({ attrs: { lineType: 'action', gap: null, origin: null }, text: n.text ?? '' });
    else lines.push({ attrs: { ...(n.attrs as LineAttrs) }, text: n.textContent.replace(EOLS, ' ') });
  });
  return lines;
}

/** Copied lines as text: one line's own text; several as Fountain, so pasting them reads their types back. */
export function copiedText(slice: Slice): string {
  const lines = sliceLines(slice);
  if (lines.length <= 1) return lines[0]?.text ?? '';
  const script: Script = {
    lines: lines.map((l) => ({ type: l.attrs.lineType, text: l.text })),
    gaps: ['', ...lines.slice(1).map((l) => (l.attrs.gap ?? '\n').replace(EOLS, '\n')), ''],
  };
  return serialiseFountain(script);
}

/** Plain text dropped into the editor, as a slice of lines. */
export function textSlice(schema: Schema, text: string, ending: string): Slice {
  const { lines } = pastedLines(text, ending);
  if (lines.length === 0) return Slice.empty;
  return new Slice(Fragment.from(lines.map((l) => lineNode(schema, l.attrs, l.text))), 1, 1);
}

/**
 * Runs after every change. A line break that reached a line's text (input the paste handler did
 * not see) splits it into lines; a new line's empty gap is filled in from F19 so it no longer
 * depends on its neighbours; then every line takes the type and text a reload would show (settle),
 * changing only the characters that differ, so the caret stays put. Null when nothing is needed.
 */
export function settleTransaction(state: EditorState): Transaction | null {
  const tr = state.tr;
  const ending = docEnding(state.doc);
  const schema = state.schema;
  const broken: { pos: number; node: PMNode }[] = [];
  state.doc.forEach((node, pos) => {
    if (EOL.test(node.textContent)) broken.push({ pos, node });
  });
  for (const { pos, node } of broken.reverse()) {
    const attrs = node.attrs as LineAttrs;
    const parts = node.textContent.split(EOLS);
    const nodes = parts.map((p, k) => lineNode(schema, k === 0 ? attrs : { lineType: attrs.lineType, gap: ending, origin: null }, p));
    tr.replaceWith(pos, pos + node.nodeSize, nodes);
  }
  let prev: LineType = 'action';
  tr.doc.forEach((node, pos, i) => {
    const attrs = node.attrs as LineAttrs;
    if (i > 0 && attrs.gap === null) tr.setNodeMarkup(pos, undefined, { ...attrs, gap: newLineGap(prev, attrs.lineType, ending) });
    prev = attrs.lineType;
  });
  // A line given its settled type is written from that type, which can move a later line on, so
  // this runs until nothing changes (in practice once or twice; ProseMirror does not call it again).
  for (let round = 0; round < 8; round++) {
    const settled = settledLines(tr.doc);
    if (!settled) break;
    const before = tr.steps.length;
    // From the last line up, so the positions of the lines above stay valid.
    for (let i = tr.doc.childCount - 1; i >= 0; i--) {
      const node = tr.doc.child(i);
      const want = settled[i]!;
      const pos = lineStart(tr.doc, i);
      if (want.type !== node.attrs.lineType) tr.setNodeMarkup(pos, undefined, { ...node.attrs, lineType: want.type });
      replaceText(tr, pos + 1, node.textContent, want.text);
    }
    if (tr.steps.length === before) break;
  }
  return tr.docChanged ? tr : null;
}
