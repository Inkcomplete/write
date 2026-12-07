// The script editor's document model (step 5, Task 4A): how a Fountain text becomes ProseMirror
// lines and back, and the edits Tab, Enter, Shift+Enter, Backspace and paste make. Pure functions of
// editor state; ScriptEditor.tsx wires them to keys.
//
// The document is a list of `line` nodes, one per Fountain line (src/screenplay/fountain.ts):
// - `lineType` is the line's type, as a reload of the saved text would read it;
// - `gap` is the blank-line run before it (the model's gaps[i]); null until filled in from F19;
// - `chosen` is the type the writer chose for the line (Tab, Shift+Tab, the Line type picker, or the
//   type Enter gives a new line), or null when the line's type is derived: what Fountain reads from
//   its bytes (ruling P4). Only a chosen type may cause a forcing mark to be written;
// - `origin` is the line as it was last read (type, text, exact source, forcing mark): when the file
//   was opened, then after every edit. A derived line is its bytes: it writes its origin's source
//   with the writer's edits to the text applied, the forcing mark (if any) staying where it stood,
//   and is read again for what it says. So a derived type is never frozen into a mark, and an edit
//   undone by hand (a character typed then deleted) gives back the exact bytes (ruling P3).
// The doc's own attributes keep what comes before the first line (`lead`: a byte order mark, leading
// blank lines) and after the last (`trail`).
//
// After every change the document is settled (`settle`): each line takes the type and text a reload
// would show, so what the writer sees is always what the saved text reads back as.
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import {
  deleteLine,
  parseFountain,
  serialiseFountain,
  settle,
  trailingSpaceAt,
  type LineType,
  type Script,
  type ScriptLine,
} from '../screenplay/fountain';
import { TYPE_LABELS, enterAddsLine, newLineGap, nextOnEnter, nextOnTab, retype, startsNewElement } from '../screenplay/lineTypes';

export interface LineOrigin {
  type: LineType;
  text: string;
  source?: string;
  forced?: boolean;
  /**
   * The forcing mark showed as text until this reading (an edit made the line read as forced):
   * the writer saw it, so what they type just before where it stood goes before it.
   */
  shown?: boolean;
  /**
   * The edit that made this reading changed the text just after the mark: what the writer types
   * at the mark's place again goes after it (spaces too), so retyping a deleted character puts it back.
   */
  after?: boolean;
}

export interface LineAttrs {
  lineType: LineType;
  gap: string | null;
  origin: LineOrigin | null;
  /** The type the writer chose, or null when the type is what Fountain reads from the bytes. */
  chosen: LineType | null;
  /**
   * A chosen line's text and the bytes it was last written as outside any construct: what it keeps
   * when a construct opened above swallows it, so closing the construct gives back those bytes.
   */
  written: { text: string; bytes: string } | null;
}

const EOL = /\r\n|\r|\n/;
const BOM = '\uFEFF';
const EOLS = /\r\n|\r|\n/g;
const isBlank = (text: string) => /^[ \t]*$/.test(text);
const endings = (gap: string) => gap.match(EOLS)?.length ?? 0;
/** The gap without its last blank line (as removeBlankLine in fountain.ts). */
const lessOneBlank = (gap: string) => gap.replace(/[ \t]*(?:\r\n|\r|\n)$/, '');

/**
 * The ProseMirror JSON for a Fountain text. Every line read from the file is derived. An empty text is
 * one empty line of `emptyType`, chosen, as a new line Enter makes: the file has no line yet.
 */
export function scriptContent(body: string, emptyType: LineType) {
  const s = parseFountain(body);
  if (s.lines.length === 0) {
    return {
      type: 'doc',
      attrs: { lead: s.gaps[0] ?? '', trail: '' },
      content: [lineJSON({ lineType: emptyType, gap: null, origin: null, chosen: emptyType, written: null }, '')],
    };
  }
  return {
    type: 'doc',
    attrs: { lead: s.gaps[0]!, trail: s.gaps[s.lines.length]! },
    content: s.lines.map((l, i) => lineJSON({ lineType: l.type, gap: i === 0 ? null : s.gaps[i]!, origin: originOf(l), chosen: null, written: null }, l.text)),
  };
}

/** A new line whose type is read from its bytes (pasted lines, the rest of a line a line break split). */
const derivedAttrs = (gap: string | null, origin: LineOrigin | null = null, lineType: LineType = 'action'): LineAttrs => ({
  lineType,
  gap,
  origin,
  chosen: null,
  written: null,
});

/** A new line of the type the writer's key gave it (Enter, Shift+Enter). */
const chosenAttrs = (type: LineType, gap: string | null): LineAttrs => ({ lineType: type, gap, origin: null, chosen: type, written: null });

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

/** Where two texts start and stop differing: the common head, and where the changed part ends in `a`. */
function changed(a: string, b: string): { head: number; endA: number } {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { head, endA: a.length - tail };
}

/**
 * The bytes of a derived line: its origin's source with the edits to its text since then applied.
 * The forcing mark it was read with stays where it stood (a centred line keeps its `>` and `<` and
 * the spaces outside them); it is never added, so the line is simply read again for what it says.
 */
export function derivedBytes(origin: LineOrigin | null, text: string): string {
  if (!origin) return text;
  const source = origin.source ?? origin.text;
  if (origin.text === text) return source;
  if (!origin.forced) return text;
  if (origin.type === 'centred') {
    const lead = /^[ \t]*/.exec(source)![0];
    const trail = source.slice(trailingSpaceAt(source));
    return `${lead}>${text}<${trail}`;
  }
  // One mark character, at index `at` of the text it was read with: source = text[..at] + mark + text[at..].
  let at = 0;
  while (at < origin.text.length && source[at] === origin.text[at]) at++;
  const mark = source[at] ?? '';
  const { head, endA } = changed(origin.text, text);
  const inserted = text.slice(head, text.length - (origin.text.length - endA));
  if (head < at) at = endA <= at ? at + text.length - origin.text.length : head;
  // Put in just before the mark: after it (the line stays forced, as editText keeps it), except
  // spaces, which are more of the leading spaces it follows, and text where the writer saw the mark.
  else if (head === at && endA === head && !origin.after && (origin.shown || /^[ \t]+$/.test(inserted))) at += inserted.length;
  return text.slice(0, at) + mark + text.slice(at);
}

/** Whether a text read on its own line is a construct Fountain keeps as written (boneyard, note, section, synopsis...). */
const readsAsRaw = (text: string) => parseFountain('\n' + text).lines[0]?.type === 'raw';

/**
 * A line of the model from a node. A derived line is its bytes, written as they are and read again
 * (to the serialiser it is raw text). A chosen line is its type and text, written with a forcing
 * mark where Fountain needs one, its file source kept while it still has that type and text; but a
 * chosen line whose text is a construct (`/*`, `[[`, `#`, `=`...) is written as typed, so typing a
 * construct opens it, as Fountain says (ruling P4).
 */
function modelLine(attrs: LineAttrs, text: string): ScriptLine {
  const { chosen, origin } = attrs;
  if (chosen === null) return { type: 'raw', text: derivedBytes(origin, text) };
  if (readsAsRaw(text)) return { type: 'raw', text };
  if (!origin || origin.type !== chosen) return { type: chosen, text };
  if (origin.text !== text) return origin.forced ? { type: chosen, text, forced: true } : { type: chosen, text };
  const line: ScriptLine = { type: chosen, text };
  if (origin.source !== undefined) line.source = origin.source;
  if (origin.forced) line.forced = true;
  return line;
}

/**
 * The Fountain model of the document, and for each of its lines the index of the document line it
 * comes from. An empty line (the one being started; no bytes at all) is not in the file yet: the file reads as if
 * it were deleted (deleteLine: the gap with more blank lines stays), so pressing Enter changes no
 * byte and no neighbour's type until something is typed on the new line.
 */
function docModel(doc: PMNode): { script: Script; from: number[] } {
  const ending = docEnding(doc);
  const lines: ScriptLine[] = [];
  const gaps: string[] = [doc.attrs.lead as string];
  const empty: number[] = [];
  let prev: LineType = 'action';
  doc.forEach((node, _offset, i) => {
    const attrs = node.attrs as LineAttrs;
    const line = modelLine(attrs, node.textContent);
    lines.push(line);
    if (i > 0) gaps.push(attrs.gap ?? newLineGap(prev, attrs.lineType, ending));
    if (line.text === '') empty.push(i);
    prev = attrs.lineType;
  });
  gaps.push(doc.attrs.trail as string);
  let script: Script = { lines, gaps };
  for (let k = empty.length - 1; k >= 0; k--) script = deleteLine(script, empty[k]!);
  // No line writes anything: the file is only what comes before the first line and after the last.
  if (script.lines.length === 0) script = { lines: [], gaps: [`${doc.attrs.lead as string}${doc.attrs.trail as string}`] };
  const skip = new Set(empty);
  return { script, from: lines.map((_, i) => i).filter((i) => !skip.has(i)) };
}

/** The Fountain model of the document (empty lines left out, see docModel). */
export function docScript(doc: PMNode): Script {
  return docModel(doc).script;
}

/** The text the document saves as. */
export function docText(doc: PMNode): string {
  return serialiseFountain(docScript(doc));
}

/** Each document line's bytes as saved, or null for a line that writes none (empty or blank). */
export function savedLines(doc: PMNode): (string | null)[] {
  const { script, from } = docModel(doc);
  const settled = settle(script).lines;
  const out: (string | null)[] = Array.from({ length: doc.childCount }, () => null);
  from.forEach((d, k) => (out[d] = settled[k]?.source ?? null));
  return out;
}

/**
 * Each document line's type and text as a reload of the saved text would read them; a line that
 * writes nothing (empty or blank) has no `source` and its own type and text.
 */
function settledLines(doc: PMNode): ScriptLine[] | null {
  const { script, from } = docModel(doc);
  const settled = settle(script);
  if (settled.lines.length !== script.lines.length) return null;
  const out: ScriptLine[] = [];
  doc.forEach((node) => out.push({ type: (node.attrs as LineAttrs).chosen ?? (node.attrs.lineType as LineType), text: node.textContent }));
  from.forEach((d, k) => (out[d] = settled.lines[k]!));
  return out;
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

/**
 * Gives line `index` the type `to`, chosen by the writer: letter case and brackets as `retype` says
 * (D4), the gap before it as F19 says.
 */
function retypeLine(tr: Transaction, index: number, to: LineType): void {
  const pos = lineStart(tr.doc, index);
  const node = tr.doc.child(index);
  const attrs = node.attrs as LineAttrs;
  const text = node.textContent;
  const next = retype({ type: attrs.lineType, text }, to).text;
  const changed: LineAttrs = { ...attrs, lineType: to, chosen: to };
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
    // Each type once at most: a centred line is not in the order, so the round never comes back to it.
    const start = nextOnTab(was, shift);
    let candidate = start;
    do {
      if (retypeIfKept(state, tr, i, candidate)) break;
      candidate = nextOnTab(candidate, shift);
    } while (candidate !== was && candidate !== start);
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
 * The Line type picker: every line the selection touches becomes `to`, chosen, by the same step Tab
 * takes (retypeIfKept), so the caret stays and a type the file would not keep is refused. A line
 * that already reads as `to` keeps it as the writer's choice from now on. Raw lines keep their type.
 * Null when nothing changes.
 */
export function setTypeTransaction(state: EditorState, to: LineType): Transaction | null {
  const tr = state.tr;
  const { from, to: end } = state.selection;
  const first = lineAt(state.doc, from).index;
  const last = lineAt(state.doc, end).index;
  for (let i = first; i <= last; i++) {
    const node = tr.doc.child(i);
    const attrs = node.attrs as LineAttrs;
    if (attrs.lineType === 'raw') continue;
    if (attrs.lineType !== to) retypeIfKept(state, tr, i, to);
    else if (attrs.chosen !== to) tr.setNodeMarkup(lineStart(tr.doc, i), undefined, { ...attrs, chosen: to });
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
  clearSelection(tr, true);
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
    tr.split(pos + 1 + text.length, 1, [{ type: line, attrs: chosenAttrs(next, newLineGap(type, next, ending)) }]);
    tr.setSelection(TextSelection.create(tr.doc, pos + text.length + 3));
  } else if (offset === 0) {
    // An empty line above (splitLine at offset 0); the line, its type and its bytes stay as they are.
    const inDialogue = type === 'dialogue' || type === 'parenthetical';
    const above = chosenAttrs(inDialogue ? 'dialogue' : 'action', node.attrs.gap as string | null);
    tr.split($from.pos, 1, [{ type: line, attrs: { ...node.attrs, gap: inDialogue ? ending : ending + ending } }]);
    tr.setNodeMarkup(pos, undefined, above);
  } else {
    const next = nextOnEnter(type, false);
    tr.split($from.pos, 1, [{ type: line, attrs: chosenAttrs(next, newLineGap(type, next, ending)) }]);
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
  clearSelection(tr, true);
  const { $from } = tr.selection;
  const { node } = lineAt(tr.doc, $from.pos);
  const attrs = chosenAttrs(sameElementType(node.attrs.lineType as LineType), docEnding(tr.doc));
  tr.split($from.pos, 1, [{ type: tr.doc.type.schema.nodes.line!, attrs }]);
  return tr.scrollIntoView();
}

/**
 * Backspace at the start of a line with blank lines above it takes out one blank line, not the
 * whole gap (removeBlankLine); with none, the default join (joinLines) runs. Delete at the end of a
 * line does the same for the line below; Delete in an empty line takes that line out (deleteLine:
 * the gap with more blank lines stays). At the very start or end of the script the key does
 * nothing. Null when the default should run.
 */
export function blankLineTransaction(state: EditorState, forward: boolean): Transaction | null {
  const { $from, empty } = state.selection;
  if (!empty) return null;
  const { node, index } = lineAt(state.doc, $from.pos);
  const tr = state.tr;
  if (!forward && $from.parentOffset === 0) {
    if (index === 0) {
      const lead = state.doc.attrs.lead as string;
      return endings(lead) > 0 && lessOneBlank(lead) !== lead ? tr.setDocAttribute('lead', lessOneBlank(lead)) : tr;
    }
    const gap = node.attrs.gap as string | null;
    if (gap === null || endings(gap) < 2) return null;
    return tr.setNodeMarkup(lineStart(state.doc, index), undefined, { ...node.attrs, gap: lessOneBlank(gap) });
  }
  if (forward && $from.parentOffset === node.content.size) {
    if (index + 1 === state.doc.childCount) return tr;
    if (node.content.size === 0) {
      removeLines(tr, index, index + 1);
      return tr.setSelection(TextSelection.create(tr.doc, lineStart(tr.doc, index) + 1));
    }
    const below = state.doc.child(index + 1);
    const gap = below.attrs.gap as string | null;
    if (gap === null || endings(gap) < 2) return null;
    return tr.setNodeMarkup(lineStart(state.doc, index + 1), undefined, { ...below.attrs, gap: lessOneBlank(gap) });
  }
  return null;
}

/** Whether the selection holds all the script's text, from the start of the first line to the end of the last. */
function coversAll(tr: Transaction): boolean {
  const { from, to, empty } = tr.selection;
  return !empty && from <= 1 && to >= tr.doc.content.size - 1;
}

/** The selection's first and last line when it starts at the very start of a line and ends in a later line. */
function fromLineStart(tr: Transaction): { a: number; b: number; offset: number } | null {
  const { $from, $to, empty } = tr.selection;
  if (empty || $from.depth !== 1 || $to.depth !== 1 || $from.parentOffset !== 0) return null;
  const a = $from.index(0);
  const b = $to.index(0);
  return b > a ? { a, b, offset: $to.parentOffset } : null;
}

/**
 * Takes out lines a..b-1 whole (deleteLine): the line after them keeps its own type, text and bytes,
 * and of the two gaps the one with more blank lines stays, so no element is glued onto another.
 */
function removeLines(tr: Transaction, a: number, b: number): void {
  const doc = tr.doc;
  const keep = doc.child(b).attrs as LineAttrs;
  const before = doc.child(a).attrs.gap as string | null;
  const gap = a === 0 ? keep.gap : before !== null && keep.gap !== null && endings(before) >= endings(keep.gap) ? before : keep.gap;
  const from = lineStart(doc, a);
  tr.delete(from, lineStart(doc, b));
  tr.setNodeMarkup(from, undefined, { ...keep, gap });
}

/**
 * Takes the selection out so that no line is glued onto another. A selection from the start of one
 * line into a later one takes out the whole lines before the last, then the selected start of the
 * last, which keeps its own type. Typing or pasting over a selection from the start of one line to
 * the start of another replaces the text of the lines it covers and leaves the line it ends at as it
 * was (review M7). Any other selection is deleted as usual. The caret ends where the selection began.
 */
function clearSelection(tr: Transaction, forInsert: boolean, emptyType?: LineType): void {
  if (tr.selection.empty) return;
  const span = fromLineStart(tr);
  const start = span ? lineStart(tr.doc, span.a) + 1 : 0;
  if (span && forInsert && span.offset === 0) tr.delete(start, lineStart(tr.doc, span.b) - 1);
  else if (coversAll(tr)) {
    // Everything selected: one fresh empty line (no forcing mark of the old first line survives).
    // Deleted, it is the line a new empty scene starts with (`emptyType`, chosen: 4A review M3);
    // typed or pasted over, what goes in is read from its text.
    const attrs = !forInsert && emptyType ? chosenAttrs(emptyType, null) : derivedAttrs(null);
    tr.replaceWith(0, tr.doc.content.size, lineNode(tr.doc.type.schema, attrs, ''));
    tr.setSelection(TextSelection.create(tr.doc, 1));
    return;
  } else if (span) {
    removeLines(tr, span.a, span.b);
    tr.delete(start, start + span.offset);
  } else {
    tr.deleteSelection();
    return;
  }
  tr.setSelection(TextSelection.create(tr.doc, start));
}

/**
 * Backspace or Delete over a selection from the start of one line into a later one, or over all
 * the text (and cut, the same): see clearSelection. Null for any other selection.
 */
export function deleteTransaction(state: EditorState, emptyType?: LineType): Transaction | null {
  const tr = state.tr;
  if (!fromLineStart(tr) && !coversAll(tr)) return null;
  clearSelection(tr, false, emptyType);
  return tr.scrollIntoView();
}

/** Typing over a selection from the start of one line into a later one, or over all the text (clearSelection). Null for any other. */
export function typeOverTransaction(state: EditorState, text: string): Transaction | null {
  const tr = state.tr;
  if (!fromLineStart(tr) && !coversAll(tr)) return null;
  clearSelection(tr, true);
  return tr.insertText(text).scrollIntoView();
}

export interface PastedLine {
  attrs: LineAttrs;
  text: string;
}

/**
 * Plain text to insert (paste, drop), split at its line breaks (ruling I1). `first` and `last` are
 * the pieces that join the text either side of the caret, exactly as they are; `last` is null for
 * text with no line break, which goes in as typed. The lines between are new lines whose types are
 * read from the pasted bytes; blank lines between become the gaps. Line endings are made the file's.
 */
export interface Pasted {
  first: string;
  middle: PastedLine[];
  last: string | null;
  /** The gap before `last`. */
  lastGap: string;
  /**
   * For the editor's own copy (ownPasted): the attributes of `first` and `last` when each was a
   * whole line, used where the piece stands on a line of its own. Text from outside has none.
   */
  firstAttrs?: LineAttrs | null;
  lastAttrs?: LineAttrs | null;
}

export function pastedLines(text: string, ending: string): Pasted {
  const breaks = [...text.matchAll(EOLS)];
  if (breaks.length === 0) return { first: text, middle: [], last: null, lastGap: '' };
  const fix = (g: string) => g.replace(EOLS, ending);
  const firstBreak = breaks[0]!;
  const lastBreak = breaks[breaks.length - 1]!;
  const first = text.slice(0, firstBreak.index);
  const last = text.slice(lastBreak.index + lastBreak[0].length);
  if (breaks.length === 1) return { first, middle: [], last, lastGap: fix(firstBreak[0]) };
  // A U+FEFF that starts the lines between is text, not a byte order mark (which only the very
  // start of a file holds): one put in front for the parser to take as the mark keeps it.
  const between = text.slice(firstBreak.index + firstBreak[0].length, lastBreak.index);
  const bom = between.startsWith(BOM) ? BOM : '';
  const parsed = parseFountain(bom + between);
  const s = { ...parsed, gaps: [parsed.gaps[0]!.slice(bom.length), ...parsed.gaps.slice(1)] };
  const n = s.lines.length;
  if (n === 0) return { first, middle: [], last, lastGap: fix(firstBreak[0] + s.gaps[0]! + lastBreak[0]) };
  const middle = s.lines.map((l, i) => ({
    attrs: derivedAttrs(fix(i === 0 ? firstBreak[0] + s.gaps[0]! : s.gaps[i]!), originOf(l), l.type),
    text: l.text,
  }));
  return { first, middle, last, lastGap: fix(s.gaps[n]! + lastBreak[0]) };
}

/**
 * Inserts pasted text at the selection (ruling I1). Text with no line break goes in as typed. Else
 * the first piece joins the text before the caret and the last piece the text after it, exactly; the
 * lines between are new lines read from the pasted bytes (or, for the editor's own copy, the copied
 * lines; ruling P5). No line ever holds a line break.
 */
export function insertLines(state: EditorState, pasted: Pasted): Transaction {
  const tr = state.tr;
  clearSelection(tr, true);
  const { $from } = tr.selection;
  const { node, pos } = lineAt(tr.doc, $from.pos);
  const text = node.textContent;
  const before = text.slice(0, $from.parentOffset);
  const after = text.slice($from.parentOffset);
  const own = node.attrs as LineAttrs;
  if (pasted.last === null) {
    // A whole line of the editor's own pasted into an empty line: the line takes its attributes.
    if (pasted.firstAttrs && text === '') tr.setNodeMarkup(pos, undefined, { ...pasted.firstAttrs, gap: own.gap });
    return pasted.first ? tr.insertText(pasted.first).scrollIntoView() : tr;
  }
  // The line keeps its attributes (type, bytes) where its own text goes; a line made only of pasted
  // text is read from its bytes, or keeps its attributes when it was a whole line of the editor's
  // own. Pasted into an empty line, the empty line is kept for the caret only when the paste ends
  // with a line break.
  const ownAt = before !== '' ? 'first' : after !== '' || pasted.last === '' ? 'last' : null;
  const schema = tr.doc.type.schema;
  const firstAttrs = ownAt === 'first' ? own : pasted.firstAttrs ? { ...pasted.firstAttrs, gap: own.gap } : derivedAttrs(own.gap);
  const lastAttrs =
    ownAt === 'last' ? { ...own, gap: pasted.lastGap } : after === '' && pasted.lastAttrs ? { ...pasted.lastAttrs, gap: pasted.lastGap } : derivedAttrs(pasted.lastGap);
  const nodes = [
    lineNode(schema, firstAttrs, before + pasted.first),
    ...pasted.middle.map((l) => lineNode(schema, l.attrs, l.text)),
    lineNode(schema, lastAttrs, pasted.last + after),
  ];
  tr.replaceWith(pos, pos + node.nodeSize, nodes);
  const lastStart = pos + nodes.slice(0, -1).reduce((n, x) => n + x.nodeSize, 0);
  tr.setSelection(TextSelection.create(tr.doc, lastStart + 1 + pasted.last.length));
  return tr.scrollIntoView();
}

function lineNode(schema: Schema, attrs: LineAttrs, text: string): PMNode {
  return schema.nodes.line!.create(attrs, text ? schema.text(text) : null);
}

/**
 * What copy and cut put on the clipboard (rulings P5, P7). `text` is the plain text other apps get: a
 * line selected in part gives exactly its selected visible characters (a forcing mark the screen
 * hides is never part of it); a line selected whole, start to end, gives its saved bytes, so whole
 * lines pasted elsewhere keep their types. `lines` is the editor's own copy, for a paste back: for
 * each selected line only its visible text, its type and whether it was selected whole.
 */
export interface Copied {
  text: string;
  lines: CopiedLine[];
}

export interface CopiedLine {
  text: string;
  type: LineType;
  whole: boolean;
}

/** The gap of the two with more blank lines (as deleteLine keeps). */
const largerGap = (a: string, b: string) => (endings(a) >= endings(b) ? a : b);

/**
 * The selection as copied (Copied). An empty line inside the selection writes nothing, so it is
 * left out, as the file leaves it out: of its gap and the next line's, the larger stays.
 */
export function copiedLines(state: EditorState): Copied {
  const { from, to } = state.selection;
  const saved = savedLines(state.doc);
  const lines: CopiedLine[] = [];
  const pieces: string[] = [];
  let carry = '';
  state.doc.forEach((node, pos, i) => {
    const start = pos + 1;
    const end = start + node.content.size;
    if (end < from || start > to) return;
    const text = node.textContent;
    const a = Math.max(from, start) - start;
    const b = Math.min(to, end) - start;
    const whole = a === 0 && b === text.length && (text !== '' || (start > from && end < to));
    const gap = lines.length === 0 ? '' : largerGap(carry, ((node.attrs.gap as string | null) ?? '\n').replace(EOLS, '\n'));
    if (whole && text === '') {
      carry = gap;
      return;
    }
    carry = '';
    lines.push({ text: text.slice(a, b), type: node.attrs.lineType as LineType, whole });
    pieces.push(gap, whole ? (saved[i] ?? text) : text.slice(a, b));
  });
  return { text: pieces.join(''), lines };
}

/** A copied line read back from the clipboard (readCopied), with the gap before it taken from the plain text. */
export interface OwnLine extends CopiedLine {
  /** The blank lines and line ending before it, from the clipboard's plain text ('' for the first). */
  gap: string;
}

/**
 * The editor's own copied lines as a paste (pastedLines): the first and last pieces join the text
 * either side of the caret as visible text only; a piece that was a whole line and stands on a line
 * of its own there, and every line between, keeps its type. Its attributes are made here, from its
 * type alone (ruling P7): nothing but the text and the type comes from the clipboard.
 */
export function ownPasted(lines: OwnLine[], ending: string): Pasted {
  const fix = (g: string) => g.replace(EOLS, ending);
  // A whole line keeps the type it showed as the writer's choice, so a forcing mark is written where
  // its new place needs one and never shows as text there (a construct line is read from its text).
  const whole = (l: OwnLine): LineAttrs | null =>
    !l.whole ? null : l.type === 'raw' ? derivedAttrs(fix(l.gap), null, 'raw') : chosenAttrs(l.type, fix(l.gap));
  const first = lines[0]!;
  if (lines.length === 1) return { first: first.text, firstAttrs: whole(first), middle: [], last: null, lastGap: '' };
  const last = lines[lines.length - 1]!;
  return {
    first: first.text,
    firstAttrs: whole(first),
    middle: lines.slice(1, -1).map((l) => ({ attrs: whole(l) ?? derivedAttrs(fix(l.gap)), text: l.text })),
    last: last.text,
    lastAttrs: whole(last),
    lastGap: fix(last.gap),
  };
}

const LINE_TYPES = new Set<string>([...Object.keys(TYPE_LABELS), 'raw']);
/** A row of plain text that is a blank line between lines (two spaces are a line: they keep dialogue going). */
const isGapRow = (row: string) => row !== '  ' && isBlank(row);

/**
 * Whether `bytes`, as a line of the file, read as a line of `type` and `text` in some place: as a
 * construct or swallowed line (its bytes are its text), between blank lines, before a line, after
 * one, or inside dialogue. A line selected whole copies as its saved bytes, which read so where it was.
 */
function spells(bytes: string, type: LineType, text: string): boolean {
  if (type === 'raw' && bytes === text) return true;
  const places: [string, number][] = [
    [`\n${bytes}`, 0],
    [`\n${bytes}\nx`, 0],
    [`\nx\n${bytes}`, 1],
    [`\n@A\n${bytes}`, 1],
  ];
  return places.some(([s, i]) => {
    const l = parseFountain(s).lines[i];
    return l !== undefined && l.source === bytes && l.type === type && l.text === text;
  });
}

/**
 * The editor's own copy read back from the clipboard (ruling P7), or null when the paste is to be
 * read as outside plain text. The clipboard may have been written by any page, so only each line's
 * visible text, type and whole flag are read, and they are used only when they rebuild `text`, the
 * clipboard's plain text, exactly as copiedLines writes it: each line in part as its text, each line
 * selected whole as bytes that spell its type and text, only blank lines between. Every type must be
 * a known one and no text may hold a line break. The gaps are taken from `text`, never from the copy.
 */
export function readCopied(json: string, text: string): OwnLine[] | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const list: unknown = typeof data === 'object' && data !== null ? (data as { lines?: unknown }).lines : null;
  const rows = text.split(EOL);
  if (!Array.isArray(list) || list.length === 0 || list.length > rows.length) return null;
  const n = list.length;
  const lines: CopiedLine[] = [];
  for (const [i, l] of list.entries()) {
    if (typeof l !== 'object' || l === null) return null;
    const { text: t, type, whole } = l as Record<string, unknown>;
    if (typeof t !== 'string' || EOL.test(t) || typeof type !== 'string' || !LINE_TYPES.has(type) || typeof whole !== 'boolean') return null;
    // only the first and last line can be selected in part; a copy never holds a whole line of empty text
    // (an empty line writes nothing and is left out), so one would only swallow blank rows (review 3, N1)
    if ((!whole && i > 0 && i < n - 1) || (whole && t === '')) return null;
    lines.push({ text: t, type: type as LineType, whole });
  }
  // (a whole line of blank text writes its forcing mark, if it has one, or nothing: then its bytes are its text)
  const fits = (row: string, l: CopiedLine) => (l.whole ? spells(row, l.type, l.text) || (isGapRow(l.text) && row === l.text) : row === l.text);
  /**
   * The row of a line between the first and the last: after blank rows, the first row that spells it.
   * A whole line of blank text that wrote a mark ("@\t") spells only its bytes, which can come after
   * blank rows equal to its text; only when none does is it a blank row itself (it wrote nothing).
   */
  const rowOf = (l: CopiedLine, from: number) => {
    let j = from;
    while (j < rows.length && isGapRow(rows[j]!)) j++;
    if (j < rows.length && fits(rows[j]!, l)) return j;
    if (!isGapRow(l.text)) return j;
    j = from;
    while (j < rows.length && isGapRow(rows[j]!) && rows[j] !== l.text) j++;
    return j;
  };
  const out: OwnLine[] = [];
  let at = -1;
  for (const [i, l] of lines.entries()) {
    const j = i === 0 ? 0 : i === n - 1 ? rows.length - 1 : rowOf(l, at + 1);
    if (j <= at || j >= rows.length || !fits(rows[j]!, l)) return null;
    const between = rows.slice(at + 1, j);
    if (!between.every(isGapRow)) return null;
    // a whole line keeps its type only where its bytes spell it (a blank line that writes nothing is read from its text)
    const whole = l.whole && spells(rows[j]!, l.type, l.text);
    out.push({ ...l, whole, gap: i === 0 ? '' : '\n' + between.map((r) => r + '\n').join('') });
    at = j;
  }
  return at === rows.length - 1 ? out : null;
}

/** Plain text dropped into the editor, as a slice: the same pieces and lines as a paste (pastedLines). */
export function textSlice(schema: Schema, text: string, ending: string): Slice {
  const pasted = pastedLines(text, ending);
  if (pasted.last === null) return text ? new Slice(Fragment.from(schema.text(text)), 0, 0) : Slice.empty;
  const nodes = [
    lineNode(schema, derivedAttrs(null), pasted.first),
    ...pasted.middle.map((l) => lineNode(schema, l.attrs, l.text)),
    lineNode(schema, derivedAttrs(pasted.lastGap), pasted.last),
  ];
  return new Slice(Fragment.from(nodes), 1, 1);
}

/**
 * A slice of the editor's own lines moved by drag and drop. Its first and last pieces can be parts of
 * lines that still carry their whole line's reading (origin), which would put that line's hidden
 * mark into the line they land in: they are made plain text, read from what they show (as a paste
 * of the editor's own copy joins them, ruling P5). Whole lines between keep their bytes.
 */
export function droppedSlice(slice: Slice): Slice {
  const n = slice.content.childCount;
  if (n === 0 || (slice.openStart === 0 && slice.openEnd === 0)) return slice;
  const nodes: PMNode[] = [];
  slice.content.forEach((node, _offset, i) => {
    const edge = node.type.name === 'line' && ((i === 0 && slice.openStart > 0) || (i === n - 1 && slice.openEnd > 0));
    nodes.push(edge ? node.type.create(derivedAttrs(node.attrs.gap as string | null), node.content) : node);
  });
  return new Slice(Fragment.from(nodes), slice.openStart, slice.openEnd);
}

/**
 * Which side of its mark a line's last edit was on, for derivedBytes: 'shown' when the edit changed
 * the text just before the mark (deleting "ü" from "ü@nïcödé" makes "@" a mark: the writer saw that
 * character there), 'after' when it changed the text just after it. What the writer types at the
 * mark's place next goes on that side, so deleting a character and typing it again restores the bytes.
 * When the bytes cannot tell (a character next to the same character, typed or deleted at the mark,
 * or a mark next to its own character), the side the line had before stays.
 */
function markSide(before: string, read: LineOrigin, was: LineOrigin): 'shown' | 'after' | null {
  const source = read.source!;
  let at = 0;
  while (at < read.text.length && source[at] === read.text[at]) at++;
  const { head, endA } = changed(source, before);
  const size = endA - head; // what the edit left in the new bytes
  // The same edit can sit anywhere from `low` to `head` when it is next to equal characters.
  let tail = 0;
  const shorter = Math.min(source.length, before.length);
  while (tail < shorter && source[source.length - 1 - tail] === before[before.length - 1 - tail]) tail++;
  let low = 0;
  while (low < shorter - tail && source[low] === before[low]) low++;
  low = Math.min(low, head);
  // The mark can be any character of a run of the same character ("!!AY" read as "!AY").
  let first = at;
  while (first > 0 && source[first - 1] === source[at]) first--;
  let onBefore = false;
  let after = false;
  for (let m = first; m <= at; m++) {
    for (let h = low; h <= head; h++) if (h + size === m || (h <= m && m < h + size)) onBefore = true;
    if (m + 1 >= low && m + 1 <= head) after = true;
  }
  if (onBefore && after) return was.shown ? 'shown' : was.after ? 'after' : null;
  return onBefore ? 'shown' : after ? 'after' : null;
}

/** Whether two origins are the same reading. */
const sameOrigin = (a: LineOrigin | null, b: LineOrigin | null) =>
  a === b || (!!a && !!b && a.type === b.type && a.text === b.text && a.source === b.source && !!a.forced === !!b.forced);
// (`shown` and `after` are left out: a reading that does not change keeps what it had.)

/**
 * Runs after every change. A line break that reached a line's text (input the paste handler did
 * not see) splits it into lines; a new line's empty gap is filled in from F19 so it no longer
 * depends on its neighbours; then every line takes the type and text a reload would show (settle),
 * changing only the characters that differ, so the caret stays put. A derived line records the
 * reading as its new origin (its bytes do not change); a chosen line keeps its choice and records
 * the bytes it is written as, unless a construct opened above swallows it and its mark would show:
 * then it is those recorded bytes from now on (derived), so closing the construct gives them back.
 * Null when nothing is needed.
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
    const nodes = parts.map((p, k) => lineNode(schema, k === 0 ? attrs : derivedAttrs(ending, null, attrs.lineType), p));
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
      const attrs = node.attrs as LineAttrs;
      if (want.source === undefined) {
        // writes nothing (an empty line): nothing to read back; a chosen line shows its choice
        if (attrs.chosen !== null && attrs.chosen !== attrs.lineType) tr.setNodeMarkup(lineStart(tr.doc, i), undefined, { ...attrs, lineType: attrs.chosen });
        continue;
      }
      const pos = lineStart(tr.doc, i);
      let next: LineAttrs;
      let text = want.text;
      if (attrs.chosen === null) {
        const own = derivedBytes(attrs.origin, node.textContent);
        let read = originOf(want);
        // Written other than as its own bytes: a line starting with U+FEFF that is the file's start for
        // now (the line above it emptied) gets a "!" so its first character is not read as a byte order
        // mark. The line is still its own bytes: the "!" goes again once it is not at the start (X1, P3).
        if (want.source !== own && want.text === own) read = { type: want.type, text: own, source: own };
        else if (read.forced && read.type !== 'centred' && attrs.origin?.source !== undefined) {
          const side = markSide(attrs.origin.source, read, attrs.origin);
          if (side) read[side] = true;
        }
        next = { ...attrs, lineType: want.type, origin: sameOrigin(read, attrs.origin) ? attrs.origin : read, written: null };
      }
      else if (want.text === node.textContent) {
        const written = attrs.written?.text === node.textContent && attrs.written.bytes === want.source ? attrs.written : { text: node.textContent, bytes: want.source };
        next = { ...attrs, lineType: want.type, written };
      } else {
        // Swallowed by a construct opened above, and its mark would show: from now on it is the bytes
        // it was written as before (derived), so closing the construct gives them back.
        const bytes = attrs.written?.text === node.textContent ? attrs.written.bytes : node.textContent;
        next = { ...attrs, lineType: 'raw', chosen: null, origin: { type: 'raw', text: bytes, source: bytes }, written: null };
        text = bytes;
      }
      if (next.lineType !== attrs.lineType || next.chosen !== attrs.chosen || next.written !== attrs.written || !sameOrigin(next.origin, attrs.origin)) {
        tr.setNodeMarkup(pos, undefined, next);
      }
      replaceText(tr, pos + 1, node.textContent, text);
    }
    if (tr.steps.length === before) break;
  }
  return tr.docChanged ? tr : null;
}
