import type { JSONContent } from '@tiptap/core';
import { isPictureLine, parsePictureLine, pictureText, writePictureLine, type PictureLine } from '../project/pictures';
import { isAppId } from '../project/ids';

// Hand-written converter between scene Markdown and the editor document.
// Supported: paragraphs, *italic*/_italic_, **bold**/__bold__, ~~strike-through~~, <u>underline</u>,
// backslash escapes, pictures (step 7): a picture line alone in its paragraph (src/project/pictures.ts)
// is a `picture` node; and lists (bullet and numbered, three levels) under a `<!-- list -->` line,
// one item per block (docs/superpowers/specs/2026-12-12-text-formatting-design.md, "The stored form").
// Everything else is literal text. Output always uses asterisks.
//
// Byte for byte: a body read and written without an edit keeps its bytes. Strike and underline
// markers are read as marks only when the writer would write them back where they stand (the
// reading check); literal `~` and `<` are escaped only in a paragraph that would otherwise read
// back with other marks (the writing check).

export const LIST_START = '<!-- list -->';
export const LIST_END = '<!-- end list -->';
export type ListLevel = 0 | 1 | 2;
/** `number`: place in its own list, from 1. `list`: which list of the body (nested ones too), from 1 in reading order. */
export interface ItemInfo {
  level: ListLevel;
  ordered: boolean;
  number: number;
  list: number;
}
/** One per run of non-blank lines, in order. `node` is a `paragraph` or `picture` node; an item's is its paragraph. */
export type MdBlock =
  | { kind: 'paragraph'; node: JSONContent }
  | { kind: 'picture'; node: JSONContent }
  | { kind: 'item'; node: JSONContent; item: ItemInfo }
  | { kind: 'listStart' }
  | { kind: 'listEnd' };
type TextBlock = Exclude<MdBlock, { kind: 'listStart' | 'listEnd' }>;

type Mark = 'bold' | 'italic' | 'strike' | 'underline';
type Run = { text: string; bold: boolean; italic: boolean; strike: boolean; underline: boolean };
const MARKS: readonly Mark[] = ['bold', 'italic', 'strike', 'underline'];

const BLANK = /^[ \t]*$/;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const ALNUM = /[\p{L}\p{N}]/u;
const SPACE = /[ \t]/;

/** Escape literal text so it survives a Markdown round trip. */
export function escapeInline(text: string): string {
  return escapeText(text, true);
}

function escapeText(text: string, atLineStart: boolean, markers = false): string {
  const escaped = text.replace(markers ? /[\\*_~<]/g : /[\\*_]/g, '\\$&');
  // '#' only matters where it would begin a line.
  return escaped.replace(/(^|\n)([ \t]*)#/g, (m, nl: string, ws: string, offset: number) =>
    nl === '' && !atLineStart && offset === 0 ? m : `${nl}${ws}\\#`,
  );
}

// ---- Inline text: Markdown to runs ----------------------------------------

type Unit = { kind: 'unit'; mark: Mark; char: string; raw: string; canOpen: boolean; canClose: boolean; from: number; to: number };
type Token = { kind: 'text'; text: string } | Unit;

function tokenise(line: string): Token[] {
  const tokens: Token[] = [];
  let text = '';
  const flush = () => {
    if (text) tokens.push({ kind: 'text', text });
    text = '';
  };
  const space = (ch: string) => ch === '' || SPACE.test(ch);
  const at = (k: number) => (k >= 0 && k < line.length ? line[k]! : '');
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length && ASCII_PUNCT.test(line[i + 1]!)) {
      text += line[i + 1];
      i += 2;
    } else if (c === '*' || c === '_') {
      let j = i;
      while (line[j] === c) j++;
      const n = j - i;
      if (n > 3) {
        text += line.slice(i, j); // too long to be emphasis: literal
      } else {
        const prev = at(i - 1);
        const next = at(j);
        // An opener needs a non-space after it, a closer a non-space before it.
        // Underscores also follow the no-intra-word rule.
        const word = (ch: string) => ch !== '' && ALNUM.test(ch);
        const canOpen = !space(next) && (c === '*' || !word(prev));
        const canClose = !space(prev) && (c === '*' || !word(next));
        flush();
        const units: Mark[] = n === 1 ? ['italic'] : n === 2 ? ['bold'] : ['bold', 'italic'];
        for (const mark of units) {
          const raw = mark === 'bold' ? c + c : c;
          tokens.push({ kind: 'unit', mark, char: c, raw, canOpen, canClose, from: i, to: j });
        }
      }
      i = j;
    } else if (c === '~') {
      let j = i;
      while (line[j] === '~') j++;
      if (j - i === 2) {
        // Exactly two: a strike marker, flanked as '**' is.
        flush();
        tokens.push({ kind: 'unit', mark: 'strike', char: '~', raw: '~~', canOpen: !space(at(j)), canClose: !space(at(i - 1)), from: i, to: j });
      } else text += line.slice(i, j);
      i = j;
    } else if (c === '<' && line.startsWith('<u>', i)) {
      flush();
      tokens.push({ kind: 'unit', mark: 'underline', char: 'u', raw: '<u>', canOpen: !space(at(i + 3)), canClose: false, from: i, to: i + 3 });
      i += 3;
    } else if (c === '<' && line.startsWith('</u>', i)) {
      flush();
      tokens.push({ kind: 'unit', mark: 'underline', char: 'u', raw: '</u>', canOpen: false, canClose: !space(at(i - 1)), from: i, to: i + 4 });
      i += 4;
    } else {
      text += c;
      i++;
    }
  }
  flush();
  return tokens;
}

/** Pair up toggles; unpaired markers stay literal text. */
function pair(tokens: Token[]): Set<Unit> {
  const open: Partial<Record<Mark, Unit>> = {};
  const paired = new Set<Unit>();
  for (const tok of tokens) {
    if (tok.kind !== 'unit') continue;
    const cur = open[tok.mark];
    if (cur) {
      if (cur.char === tok.char && tok.canClose) {
        paired.add(cur).add(tok);
        delete open[tok.mark];
      }
    } else if (tok.canOpen) {
      open[tok.mark] = tok;
    }
  }
  return paired;
}

const sameMarks = (a: Run, b: Run) => MARKS.every((m) => a[m] === b[m]);

/** Replay the tokens with only the paired markers acting. */
function replay(tokens: Token[], paired: Set<Unit>): Run[] {
  const runs: Run[] = [];
  const state: Run = { text: '', bold: false, italic: false, strike: false, underline: false };
  for (const tok of tokens) {
    let text = '';
    if (tok.kind === 'text') text = tok.text;
    else if (paired.has(tok)) state[tok.mark] = !state[tok.mark];
    else text = tok.raw;
    if (!text) continue;
    const last = runs[runs.length - 1];
    if (last && sameMarks(last, state)) last.text += text;
    else runs.push({ ...state, text });
  }
  return runs;
}

const isNewMark = (u: Unit) => u.mark === 'strike' || u.mark === 'underline';

/**
 * The runs one line of inline text reads as, and the strike and underline markers that act. Unless
 * `lenient`, those markers act only if writing the marked reading gives the same line as writing
 * the literal one (the reading check); else the line reads exactly as before this grammar.
 */
function readInline(line: string, lenient: boolean): { runs: Run[]; markers: Unit[] } {
  const tokens = tokenise(line);
  const paired = pair(tokens);
  const marked = replay(tokens, paired);
  const markers = [...paired].filter(isNewMark);
  if (lenient || !markers.length) return { runs: marked, markers };
  const literal = replay(tokens, new Set([...paired].filter((u) => !isNewMark(u))));
  const write = (runs: Run[]) => runsToMd(written(runs), true, false);
  return write(marked) === write(literal) ? { runs: marked, markers } : { runs: literal, markers: [] };
}

/** Runs as the writer sees them once read into a paragraph: edge spaces of marked runs outside the marks. */
const written = (runs: Run[]): Run[] => runsOf({ type: 'paragraph', content: runsToContent(runs) });

function runsToContent(runs: Run[]): JSONContent[] {
  return runs.map((run) => {
    const marks = MARKS.filter((m) => run[m]).map((type) => ({ type }));
    return marks.length ? { type: 'text', text: run.text, marks } : { type: 'text', text: run.text };
  });
}

/**
 * The plain text of one line of inline Markdown from a file, read as the Markdown importer reads it
 * (lenient), when some of it is struck or underlined; null when none of it is.
 */
export function plainTextIfStruckOrUnderlined(line: string): string | null {
  const { runs } = readInline(line, true);
  return runs.some((r) => r.strike || r.underline) ? runs.map((r) => r.text).join('') : null;
}

function paragraphOf(line: string, lenient: boolean): JSONContent {
  const content = runsToContent(readInline(line, lenient).runs);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

function paragraphFromLines(lines: string[], lenient: boolean): JSONContent {
  const joined = lines
    .map((l, idx) => {
      let s = l;
      if (idx > 0) s = s.replace(/^[ \t]+/, '');
      if (idx < lines.length - 1) s = s.replace(/[ \t]+$/, '');
      return s;
    })
    .join(' ');
  return paragraphOf(joined, lenient);
}

/** Where, in one stored paragraph line (or an item's text), the `~~`, `<u>` and `</u>` that are read as marks stand. */
export function formatMarkers(line: string): { from: number; to: number }[] {
  return readInline(line, false)
    .markers.map(({ from, to }) => ({ from, to }))
    .sort((a, b) => a.from - b.from);
}

// ---- Blocks: Markdown to blocks --------------------------------------------

/** The attributes of a picture node; `line` is the line it was read from, written back as it was. */
export interface PictureAttrs {
  id: string;
  ext: PictureLine['ext'];
  description: string;
  caption: string | null;
  line: string | null;
}

/** The picture a paragraph of one line holds; a cheap check first (3a review M1). */
function pictureOf(lines: string[]): JSONContent | null {
  if (lines.length !== 1) return null;
  const line = lines[0]!;
  if (!line.endsWith(')') || !line.includes('](images/')) return null;
  const p = parsePictureLine(line);
  if (!p) return null;
  const attrs: PictureAttrs = { id: p.id, ext: p.ext, description: p.description, caption: p.caption ?? null, line };
  return { type: 'picture', attrs: { ...attrs } };
}

/** The lists open at each level while reading or writing one list: their kind and how many items so far. */
type ListState = { ordered: boolean; count: number; list: number }[];

/**
 * An item line of the stored form: its indent (1), its number when numbered (2), and its text (3),
 * absent for a bare marker. The one grammar of an item line, used by the Markdown export too.
 * `[^\n]`, not `.`: an item's text may hold U+2028 or U+2029, which are no line end here (lineRuns).
 */
export const ITEM_LINE = /^((?: {4})*)(?:-|([1-9][0-9]*)\.)(?: ([^\n]*))?$/;

/** What `line` is as the next item of the list in `state` (empty: a list's first item), or null if it is not. */
function nextItem(state: ListState, line: string): { level: ListLevel; ordered: boolean; number: number; text: string; fresh: boolean } | null {
  const m = ITEM_LINE.exec(line);
  if (!m) return null;
  const level = m[1]!.length / 4;
  const text = m[3];
  if (level > 2 || level > state.length) return null;
  if (text !== undefined && BLANK.test(text)) return null; // '- ' with nothing after it
  const ordered = m[2] !== undefined;
  const at = state[level];
  const fresh = !at || at.ordered !== ordered;
  if (at && fresh && level === 0) return null; // a change of kind ends a top-level list
  const number = fresh ? 1 : at!.count + 1;
  if (ordered && m[2] !== String(number)) return null;
  return { level: level as ListLevel, ordered, number, text: text ?? '', fresh };
}

const singleLine = (lines: readonly string[] | undefined) => (lines && lines.length === 1 ? lines[0]! : null);

/** The runs of non-blank lines of a body. A line ends at LF, CRLF or a lone CR, as in src/project/pictures.ts. */
function lineRuns(md: string): string[][] {
  const runs: string[][] = [];
  let lines: string[] = [];
  for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (BLANK.test(line)) {
      if (lines.length) runs.push(lines);
      lines = [];
    } else lines.push(line);
  }
  if (lines.length) runs.push(lines);
  return runs;
}

/** Whether the end marker is needed between a list in `state` and `runs`: the first of them that is not a literal end marker would read as its next item. */
function endMarkerNeeded(state: ListState, runs: readonly (readonly string[])[], from: number): boolean {
  let j = from;
  while (j < runs.length && singleLine(runs[j]) === LIST_END) j++;
  const after = singleLine(runs[j]);
  return after !== null && nextItem(state, after) !== null;
}

/** The blocks of a body, one per run of non-blank lines, in order. `[]` for a body with no text. */
export function mdToBlocks(md: string, opts?: { lenient?: boolean }): MdBlock[] {
  const lenient = opts?.lenient ?? false;
  const runs = lineRuns(md);
  const blocks: MdBlock[] = [];
  let state: ListState | null = null;
  let lists = 0;
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    const line = singleLine(run);
    if (state) {
      const item = line === null ? null : nextItem(state, line);
      if (item) {
        state.length = item.level + 1;
        if (item.fresh) state[item.level] = { ordered: item.ordered, count: 0, list: ++lists };
        const at = state[item.level]!;
        at.count++;
        blocks.push({ kind: 'item', node: paragraphOf(item.text, lenient), item: { level: item.level, ordered: item.ordered, number: at.count, list: at.list } });
        continue;
      }
      // The end marker counts only where the block after it (past any more of them) would be an item.
      if (line === LIST_END && endMarkerNeeded(state, runs, i + 1)) {
        blocks.push({ kind: 'listEnd' });
        state = null;
        continue;
      }
      state = null;
    }
    if (line === LIST_START) {
      const first = singleLine(runs[i + 1]);
      if (first !== null && nextItem([], first)) {
        blocks.push({ kind: 'listStart' });
        state = [];
        continue;
      }
    }
    const picture = pictureOf(run);
    blocks.push(picture ? { kind: 'picture', node: picture } : { kind: 'paragraph', node: paragraphFromLines(run, lenient) });
  }
  return blocks;
}

/** The text of each paragraph and item of a body, in order (pictures and marker lines give none). */
export function blockTexts(md: string): string[] {
  const out: string[] = [];
  for (const b of mdToBlocks(md)) {
    if (b.kind !== 'paragraph' && b.kind !== 'item') continue;
    out.push((b.node.content ?? []).map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join(''));
  }
  return out;
}

/**
 * A Markdown scene, note page or entry body, via mdToBlocks: the text of every paragraph and every
 * list item, joined by "\n"; equals plainTextOfDoc(editor doc).text (src/notes/anchor.ts). A picture
 * holds no text and gives nothing, not even a line (step 7, preflight F21); nor do a list's marker lines.
 */
export function plainTextOfMarkdown(body: string): string {
  return blockTexts(body).join('\n');
}

/** The document a body reads as: `mdToBlocks` nested into lists. */
export function mdToDoc(md: string, opts?: { lenient?: boolean }): JSONContent {
  const content: JSONContent[] = [];
  // The lists open at each level, and the last item of each.
  let open: { list: number; node: JSONContent; last: JSONContent }[] = [];
  for (const block of mdToBlocks(md, opts)) {
    if (block.kind === 'listStart' || block.kind === 'listEnd') continue;
    if (block.kind !== 'item') {
      open = [];
      content.push(block.node);
      continue;
    }
    const { level, ordered, list } = block.item;
    const item: JSONContent = { type: 'listItem', content: [block.node] };
    open.length = Math.min(open.length, level + 1);
    const at = open[level];
    if (at && at.list === list) {
      at.node.content!.push(item);
      at.last = item;
    } else {
      const node: JSONContent = { type: ordered ? 'orderedList' : 'bulletList', content: [item] };
      if (level === 0) content.push(node);
      else open[level - 1]!.last.content!.push(node);
      open[level] = { list, node, last: item };
    }
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

// ---- Inline text: runs to Markdown ----------------------------------------

function runsOf(paragraph: JSONContent): Run[] {
  const runs: Run[] = [];
  for (const node of paragraph.content ?? []) {
    if (node.type !== 'text' || !node.text) continue;
    const text = node.text.replace(/\r\n|\r|\n/g, ' ');
    const types = (node.marks ?? []).map((m) => m.type);
    const marks = { bold: types.includes('bold'), italic: types.includes('italic'), strike: types.includes('strike'), underline: types.includes('underline') };
    const plain = (t: string): Run => ({ text: t, bold: false, italic: false, strike: false, underline: false });
    // Whitespace at the edge of a marked run is written outside the mark.
    const [, lead, core, trail] = /^([ \t]*)([\s\S]*?)([ \t]*)$/.exec(text)!;
    const parts: Run[] = core && MARKS.some((m) => marks[m]) ? [plain(lead!), { text: core, ...marks }, plain(trail!)] : [plain(text)];
    for (const part of parts) {
      if (!part.text) continue;
      const last = runs[runs.length - 1];
      if (last && sameMarks(last, part)) last.text += part.text;
      else runs.push(part);
    }
  }
  return runs;
}

const stars = (bold: boolean, italic: boolean) => (bold && italic ? '***' : bold ? '**' : italic ? '*' : '');

/**
 * Runs as inline Markdown. Markers go in one order: closing stars, `~~`, `</u>`; then opening
 * `<u>`, `~~`, stars. With `markers`, every literal `~` and `<` is escaped too.
 */
function runsToMd(runs: Run[], atLineStart: boolean, markers: boolean): string {
  if (runs.every((r) => BLANK.test(r.text))) return '';
  let out = '';
  const cur: Omit<Run, 'text'> = { bold: false, italic: false, strike: false, underline: false };
  const to = (next: Omit<Run, 'text'>) => {
    const flipBold = next.bold !== cur.bold;
    const flipItalic = next.italic !== cur.italic;
    if (next.strike === cur.strike && next.underline === cur.underline) {
      // A run of stars toggles each mark named; bold+italic together is '***' (as before this grammar).
      out += stars(flipBold, flipItalic);
    } else {
      out += stars(flipBold && cur.bold, flipItalic && cur.italic);
      if (cur.strike && !next.strike) out += '~~';
      if (cur.underline && !next.underline) out += '</u>';
      if (!cur.underline && next.underline) out += '<u>';
      if (!cur.strike && next.strike) out += '~~';
      out += stars(flipBold && next.bold, flipItalic && next.italic);
    }
    Object.assign(cur, { bold: next.bold, italic: next.italic, strike: next.strike, underline: next.underline });
  };
  for (const run of runs) {
    to(run);
    out += escapeText(run.text, atLineStart && BLANK.test(out), markers);
  }
  to({ bold: false, italic: false, strike: false, underline: false });
  return out;
}

/** Each character's marks, as one string to compare. */
const markKey = (runs: Run[]) => runs.map((r) => [...r.text].map((c) => c + MARKS.map((m) => (r[m] ? 1 : 0)).join('')).join('')).join('');

/**
 * A paragraph's (or an item's) inline Markdown. One that holds strike or underline, or whose text
 * would write `~~`, `<u>` or `</u>`, is read back; if that gives other marks, it is written again
 * with every literal `~` and `<` escaped (the writing check). Any other takes the path it always did.
 */
function inlineToMd(paragraph: JSONContent, atLineStart: boolean): string {
  const runs = runsOf(paragraph);
  const raw = runsToMd(runs, atLineStart, false);
  if (!runs.some((r) => r.strike || r.underline) && !/~~|<\/?u>/.test(raw)) return raw;
  return markKey(written(readInline(raw, false).runs)) === markKey(runs) ? raw : runsToMd(runs, atLineStart, true);
}

// ---- Blocks to Markdown ----------------------------------------------------

/**
 * A picture node's line: the line it was read from while that still says the same, else a new one.
 * Never throws (review M9): a node that does not name a picture (no path makes one today) keeps the
 * line it was read from if that names one, else its words as text, else nothing; the text saves.
 */
function pictureToMd(node: JSONContent): string | null {
  const a = (node.attrs ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const picture: PictureLine = { description: str(a.description), id: str(a.id), ext: str(a.ext) as PictureLine['ext'] };
  if (str(a.caption)) picture.caption = str(a.caption);
  const line = str(a.line);
  const read = line ? parsePictureLine(line) : null;
  if (read && read.id === picture.id && read.ext === picture.ext && read.description === picture.description && (read.caption ?? '') === (picture.caption ?? '')) {
    return line;
  }
  if (isAppId(picture.id) && (picture.ext === 'jpg' || picture.ext === 'png')) return writePictureLine(picture);
  console.error('A picture with no usable id or extension was written without its picture line', a);
  if (read) return line;
  const words = pictureText([picture.description, picture.caption ?? ''].join(' '));
  return words ? guardedParagraph({ type: 'paragraph', content: [{ type: 'text', text: words }] }) : null;
}

/** A paragraph's Markdown; typed text in the exact shape of a picture line stays text (preflight F3). */
function guardedParagraph(n: JSONContent): string {
  const md = inlineToMd(n, true);
  return md.startsWith('![') && isPictureLine(md) ? `\\${md}` : md;
}

const itemLine = (level: number, ordered: boolean, number: number, md: string) =>
  `${'    '.repeat(level)}${ordered ? `${number}.` : '-'}${BLANK.test(md) ? '' : ` ${md}`}`;

/** The single line one paragraph, picture or item block is written as, by itself (an item from its `item`). */
export function blockLine(block: TextBlock): string {
  if (block.kind === 'picture') return pictureToMd(block.node) ?? '';
  if (block.kind === 'paragraph') return guardedParagraph(block.node);
  return itemLine(block.item.level, block.item.ordered, block.item.number, inlineToMd(block.node, false));
}

/** Lines the writer's look-ahead visits, counted for the test that it stays linear (src/editor/markdown.linear.test.ts). */
export const writerLineVisits = { count: 0 };

type ListEntry = { level: number; ordered: boolean; list?: number; md: string };
type Entry = { kind: 'paragraph' | 'other'; line: string } | { kind: 'list'; lines: string[]; state: ListState };

/**
 * Items as list lines, numbered from 1 in step; an item deeper than one level under the one before
 * it is written one level under it (so at level 2 at most). A new top-level list (another kind, or
 * another `list`) gets its own marker line.
 */
function listEntries(items: readonly ListEntry[]): Entry[] {
  const out: Entry[] = [];
  let entry: Extract<Entry, { kind: 'list' }> | null = null;
  for (const it of items) {
    const state: ListState = entry?.state ?? [];
    const level = Math.max(0, Math.min(it.level, state.length, 2));
    const at = state[level];
    const fresh = !at || at.ordered !== it.ordered || (level === 0 && it.list !== undefined && at.list !== it.list);
    if (!entry || (fresh && level === 0)) {
      entry = { kind: 'list', lines: [LIST_START], state: [] };
      out.push(entry);
    }
    const s = entry.state;
    s.length = level + 1;
    if (fresh) s[level] = { ordered: it.ordered, count: 0, list: it.list ?? 0 };
    const cur = s[level]!;
    cur.count++;
    entry.lines.push(itemLine(level, it.ordered, cur.count, it.md));
  }
  return out;
}

/**
 * Entries as a body. A paragraph that is the list marker and would start a list is escaped; a list
 * gets the end marker when the next block (past any literal end markers) would read as its item.
 */
function entriesToMd(entries: Entry[]): string {
  // Each entry's lines, flat, and where each list ends.
  const lines: string[] = [];
  const paragraphs = new Set<number>();
  const ends: { at: number; state: ListState }[] = [];
  for (const e of entries) {
    if (e.kind === 'list') {
      lines.push(...e.lines);
      ends.push({ at: lines.length, state: e.state });
    } else {
      if (e.kind === 'paragraph') paragraphs.add(lines.length);
      lines.push(e.line);
    }
  }
  // The next line from `i` on that the reader sees as a block (an empty paragraph is none), or
  // `lines.length`: one backward pass, so the look-ahead below is linear in the body.
  const next = new Array<number>(lines.length + 1);
  next[lines.length] = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    writerLineVisits.count++;
    next[i] = lines[i] !== '' ? i : next[i + 1]!;
  }
  const blockAt = (i: number) => (i < lines.length ? lines[i]! : null);
  for (const i of paragraphs) {
    if (lines[i] !== LIST_START) continue;
    const first = blockAt(next[i + 1]!);
    if (first !== null && nextItem([], first)) lines[i] = `\\${LIST_START}`;
  }
  // A list gets the end marker when its next block, past any literal end markers, would read as its item.
  const endBefore = new Set<number>();
  for (const { at, state } of ends) {
    let j = next[at]!;
    while (j < lines.length && lines[j] === LIST_END) {
      writerLineVisits.count++;
      j = next[j + 1]!;
    }
    const after = blockAt(j);
    if (after !== null && nextItem(state, after)) endBefore.add(at);
  }
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (endBefore.has(i)) out.push(LIST_END);
    out.push(line);
  });
  if (endBefore.has(lines.length)) out.push(LIST_END);
  return out.join('\n\n');
}

/** Writes blocks as a body; `listStart` / `listEnd` entries are ignored and written where the grammar needs them. */
export function blocksToMd(blocks: readonly MdBlock[]): string {
  const entries: Entry[] = [];
  let items: ListEntry[] = [];
  const endList = () => {
    if (items.length) entries.push(...listEntries(items));
    items = [];
  };
  for (const b of blocks) {
    if (b.kind === 'listStart' || b.kind === 'listEnd') continue;
    if (b.kind === 'item') {
      items.push({ level: b.item.level, ordered: b.item.ordered, list: b.item.list, md: inlineToMd(b.node, false) });
      continue;
    }
    endList();
    if (b.kind === 'paragraph') entries.push({ kind: 'paragraph', line: guardedParagraph(b.node) });
    else {
      const line = pictureToMd(b.node);
      if (line !== null) entries.push({ kind: 'other', line });
    }
  }
  endList();
  return entriesToMd(entries);
}

/** A list's stored Markdown from inline Markdown per item; with `LIST_END` when `next` (the following block's Markdown) would read as its item. */
export function listMd(items: readonly { level: ListLevel; ordered: boolean; md: string }[], next?: string): string {
  const entries = listEntries(items);
  const body = entriesToMd(entries);
  const last = entries[entries.length - 1];
  if (next === undefined || !last || last.kind !== 'list') return body;
  return endMarkerNeeded(last.state, lineRuns(next), 0) ? `${body}\n\n${LIST_END}` : body;
}

/** The blocks of a document, in order; lists flattened to their items. */
function docBlocks(doc: JSONContent): MdBlock[] {
  const blocks: MdBlock[] = [];
  let lists = 0;
  const walkList = (list: JSONContent, depth: number) => {
    const id = ++lists;
    const ordered = list.type === 'orderedList';
    const level = Math.min(depth, 2) as ListLevel;
    let number = 0;
    for (const item of list.content ?? []) {
      let first = true;
      for (const child of item.type === 'listItem' ? (item.content ?? []) : [item]) {
        if (child.type === 'bulletList' || child.type === 'orderedList') walkList(child, depth + 1);
        else if (child.type === 'picture') blocks.push({ kind: 'picture', node: child });
        else if (child.type === 'paragraph' || first) {
          // An item's first paragraph; any more (pasted) are items of their own, so no word is lost.
          const node = child.type === 'paragraph' ? child : { type: 'paragraph', content: (child.content ?? []).filter((n) => n.type === 'text') };
          blocks.push({ kind: 'item', node, item: { level, ordered, number: ++number, list: id } });
        }
        first = false;
      }
    }
  };
  const nodes = (doc.content ?? []).filter((n) => n.type === 'paragraph' || n.type === 'picture' || n.type === 'bulletList' || n.type === 'orderedList');
  // The empty paragraph the editor keeps after a closing picture (to type in) is not written.
  const last = nodes[nodes.length - 1];
  if (nodes.length > 1 && nodes[nodes.length - 2]!.type === 'picture' && last!.type === 'paragraph' && inlineToMd(last!, true) === '') nodes.pop();
  for (const n of nodes) {
    if (n.type === 'paragraph') blocks.push({ kind: 'paragraph', node: n });
    else if (n.type === 'picture') blocks.push({ kind: 'picture', node: n });
    else walkList(n, 0);
  }
  return blocks;
}

export function docToMd(doc: JSONContent): string {
  return blocksToMd(docBlocks(doc));
}
