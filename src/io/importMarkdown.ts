import { docToMd, LIST_END, LIST_START, mdToDoc, type ListLevel } from '../editor/markdown';
import { manuscriptBlocks, type Block, type ReadBlock } from './splitManuscript';

const BREAK = /^(\*\*\*|\* \* \*|---|___|#)$/;
const HEADING = /^(#{1,6})[ \t]+([^\n]*)$/;

/**
 * `<s>…</s>` (strike-through as HTML; the Markdown export writes it where a GFM reader would not
 * read `~~`) as the editor's `~~…~~`. An escaped `\<s>` stays text.
 */
function strikeTags(text: string): string {
  if (!text.includes('<s>')) return text;
  // Where the unescaped tags are (a backslash escapes the character after it).
  const tags: { at: number; open: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text.startsWith('<s>', i)) tags.push({ at: i, open: true });
    else if (text.startsWith('</s>', i)) tags.push({ at: i, open: false });
  }
  let out = '';
  let from = 0;
  for (let k = 0; k + 1 < tags.length; k++) {
    const [a, b] = [tags[k]!, tags[k + 1]!];
    // An opening tag before a character that is not a space, a closing one after one.
    if (!a.open || b.open || /[ \t]/.test(text[a.at + 3] ?? ' ') || /[ \t]/.test(text[b.at - 1]!) || b.at === a.at + 3) continue;
    out += `${text.slice(from, a.at)}~~${text.slice(a.at + 3, b.at)}~~`;
    from = b.at + 4;
    k++;
  }
  return out + text.slice(from);
}

/**
 * Inline Markdown as stored: `<s>` read as `~~`, and text holding `~~`, `<u>` or `</u>` read by the
 * lenient reader and written again, so its strike and underline marks are stored in the editor's
 * order (a file from elsewhere has no bytes to keep).
 */
function inlineMd(text: string): string {
  const md = strikeTags(text);
  return /~~|<\/?u>/.test(md) ? docToMd(mdToDoc(md, { lenient: true })) : md;
}

/**
 * White space off both ends, as `trim()` but for the line and paragraph separators (U+2028, U+2029):
 * at a line's end they are the writer's text, and a paragraph of only U+2029 is not blank.
 */
const trimSpaces = (text: string) => text.replace(/^[^\S\u2028\u2029]+|[^\S\u2028\u2029]+$/gu, '');

/** Whether a line is blank: white space only, the separators apart (one test for Markdown and .txt). */
const isBlank = (line: string) => trimSpaces(line) === '';

/** A list item line: indent, `-`, `*`, `+`, `N.` or `N)`, then a space and the text, or nothing. */
const ITEM = /^([ \t]*)(?:([-*+])|([0-9]{1,9})[.)])(?:[ \t]+([^\n]*))?$/;
type Item = Extract<Block, { kind: 'list' }>['items'][number];

/** The indent of a line in columns, a tab counting as four. */
const columns = (indent: string) => [...indent].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0);

type ItemLine = { level: ListLevel; ordered: boolean; col: number; text: string };

/**
 * Reads item lines in order, keeping the levels and the numbering. An item two or more columns
 * further in than the item before it is one level deeper (a fourth level and below arrive at the
 * third). A numbered line is an item only when its number is the next one at its level (1, 2, 3…
 * in each list, written without a leading zero): otherwise (`1984. That year`, a list from 5) it is
 * not an item, so every character of it stays text.
 */
class ItemReader {
  private indents: number[] = [];
  /** For each open level, the last item's number, or 0 when it was a bullet. */
  private numbers: number[] = [];

  read(line: string): ItemLine | null {
    const m = ITEM.exec(line);
    if (!m) return null;
    const col = columns(m[1]!);
    const indents = [...this.indents];
    while (indents.length > 1 && col < indents[indents.length - 1]!) indents.pop();
    if (!indents.length) indents.push(col);
    else if (col >= indents[indents.length - 1]! + 2 && indents.length < 3) indents.push(col);
    const level = indents.length - 1;
    const ordered = m[3] !== undefined;
    // The level's list goes on only while the levels above it stay open (a new level starts afresh).
    const before = level < this.indents.length ? this.numbers[level] : undefined;
    const number = before ? before + 1 : 1;
    if (ordered && m[3] !== String(number)) return null;
    this.indents = indents;
    this.numbers = this.numbers.slice(0, level);
    this.numbers[level] = ordered ? number : 0;
    return { level: level as ListLevel, ordered, col, text: m[4] ?? '' };
  }
}

/**
 * The Markdown export writes an empty item as `&nbsp;`, and one of only white space (separators,
 * spaces, a no-break space) with `&nbsp;` before it: that item's text, as the export found it. Null
 * for any other item text.
 */
const emptyItemText = (text: string) => (/^&nbsp;\s*$/u.test(text) ? text.slice('&nbsp;'.length) : null);

/**
 * Lines (the first an item line) as list items. A line that is not an item goes on the text of the
 * item before it, as a Markdown reader reads it.
 */
function listOf(lines: readonly string[]): Item[] {
  const items: Item[] = [];
  const reader = new ItemReader();
  for (const line of lines) {
    const it = reader.read(line);
    if (!it) {
      const last = items[items.length - 1]!;
      last.md = trimSpaces(`${last.md} ${trimSpaces(line)}`);
      continue;
    }
    items.push({ level: it.level, ordered: it.ordered, md: emptyItemText(it.text) ?? trimSpaces(it.text) });
  }
  return items.map((it) => ({ ...it, md: inlineMd(it.md) }));
}

/**
 * Whether a list starts at `lines[i]`: it is a first item, and the next line that is not a
 * continuation of it (a line indented past its marker) is an item too.
 */
function listStartsAt(lines: readonly string[], i: number): boolean {
  const reader = new ItemReader();
  const first = reader.read(lines[i]!);
  if (!first) return false;
  for (let j = i + 1; j < lines.length; j++) {
    if (reader.read(lines[j]!)) return true;
    if (columns(/^[ \t]*/.exec(lines[j]!)![0]) <= first.col) return false;
  }
  return false;
}

/**
 * Reads Markdown into blocks. Paragraph text is passed through as inline Markdown (see inlineMd).
 * With `lists` (the default), a run of lines that holds two item lines in a row (the first may wrap
 * onto lines indented past its marker) becomes a list from the first of them; the lines before it
 * are a paragraph. A numbered line is an item only when it
 * counts on from the item before it (see ItemReader). A lone item line, and items with blank
 * lines between them, stay paragraphs. A `<!-- list -->` or `<!-- end list -->` line that starts a
 * block is no text; after a list (the Markdown export writes the end marker between two lists of
 * one kind) the item lines after the end marker are a list even when there is only one. After a
 * `<!-- list -->` line (the app's own stored form), blocks of one item line each are the items of
 * one list, up to the end marker or the first block that is not its next item.
 */
export function markdownToBlocks(md: string, opts?: { lists?: boolean }): Block[] {
  return manuscriptBlocks(readMarkdown(md, opts));
}

/** Reads Markdown as markdownToBlocks does, every heading kept with its level. */
export function readMarkdown(md: string, opts?: { lists?: boolean }): ReadBlock[] {
  const lists = opts?.lists ?? true;
  const blocks: ReadBlock[] = [];
  let lines: string[] = [];
  /** After an end marker that closed a list: the next run of lines may be a list of one item. */
  let afterEnd = false;
  /**
   * After a `<!-- list -->` line (the app's own stored form): each block of one item line is the
   * list's next item, until the end marker or the first block that is not its next item.
   */
  let stored: { reader: ItemReader; list: Extract<Block, { kind: 'list' }> | null } | null = null;
  /** Whether `line`, a block by itself, is the next item of the stored-form list; if so it is added. */
  const storedItem = (line: string): boolean => {
    if (!stored) return false;
    const it = stored.reader.read(line);
    // As the editor reads the stored form, a change of kind at the top level ends the list.
    if (!it || (it.level === 0 && stored.list && stored.list.items[0]!.ordered !== it.ordered)) return false;
    if (!stored.list) blocks.push((stored.list = { kind: 'list', items: [] }));
    stored.list.items.push({ level: it.level, ordered: it.ordered, md: inlineMd(emptyItemText(it.text) ?? trimSpaces(it.text)) });
    return true;
  };
  const paragraph = (from: string[]) => {
    if (!from.length) return;
    // A list of one empty item, as the Markdown export writes it (`- &nbsp;`), is the paragraph of its marker, as a list of one item is.
    const lone = lists && from.length === 1 ? ITEM.exec(from[0]!) : null;
    const empty = lone?.[4] === undefined ? null : emptyItemText(lone[4]);
    let text = from.map(trimSpaces).join(' ');
    if (lone && empty !== null) {
      const marker = trimSpaces(lone[0].slice(0, lone[0].length - lone[4]!.length));
      text = trimSpaces(empty) ? `${marker} ${empty}` : marker;
    }
    blocks.push({ kind: 'p', text: inlineMd(text) });
  };
  const endParagraph = () => {
    if (!lines.length) return;
    if (lines.length === 1 && storedItem(lines[0]!)) {
      lines = [];
      return;
    }
    stored = null;
    let start = -1;
    if (lists) {
      if (afterEnd && new ItemReader().read(lines[0]!)) start = 0;
      else for (let i = 0; i + 1 < lines.length && start < 0; i++) if (listStartsAt(lines, i)) start = i;
    }
    if (start < 0) paragraph(lines);
    else {
      paragraph(lines.slice(0, start));
      blocks.push({ kind: 'list', items: listOf(lines.slice(start)) });
    }
    lines = [];
    afterEnd = false;
  };
  for (const raw of md.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = trimSpaces(raw);
    const heading = HEADING.exec(line);
    if (line === '') endParagraph();
    else if (BREAK.test(line)) {
      endParagraph();
      afterEnd = false;
      stored = null;
      blocks.push({ kind: 'break', text: '' });
    } else if (heading) {
      endParagraph();
      afterEnd = false;
      stored = null;
      // manuscriptBlocks keeps a deeper heading than ## as a paragraph of its text.
      blocks.push({ kind: 'h', level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6, text: trimSpaces(heading[2]) });
    } else if (lists && (line === LIST_END || line === LIST_START) && !lines.length) {
      // HTML comments a reader does not show: no text. The end marker the Markdown export writes
      // between two lists of one kind keeps them two lists.
      afterEnd = line === LIST_END && blocks[blocks.length - 1]?.kind === 'list';
      stored = line === LIST_START ? { reader: new ItemReader(), list: null } : null;
    } else lines.push(raw.replace(/[ \t]+$/, ''));
  }
  endParagraph();
  return blocks;
}

/**
 * Reads a plain-text file. Text with no blank lines at all is one paragraph per
 * line (as many editors save it); otherwise it reads as Markdown.
 */
export function textToBlocks(text: string): Block[] {
  return manuscriptBlocks(readText(text));
}

/** Reads a plain-text file as textToBlocks does, every heading kept with its level. Never a list. */
export function readText(text: string): ReadBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const hasBlankLine = lines.some((l, i) => isBlank(l) && i > 0 && i < lines.length - 1);
  return readMarkdown(hasBlankLine ? text : lines.join('\n\n'), { lists: false });
}
