// A novel as one Markdown file (step 6, Task 8; D7, F27). Rendered from the same blocks as the Word
// export (manuscript.ts), so both hold the same scenes in the same order.
//
// - Folders: `#`, `##`, `###` by depth; scene titles (option) one level below their folder. Heading
//   text is escaped as the editor escapes text (escapeInline) and, like scene text, where a reader
//   would read it as something else (guardInline), so it shows in a reader and reads back as written.
// - `***` between scenes, a blank line between blocks, `\n` between them, one final newline, no BOM,
//   no title line, no author and no front matter.
// - A scene's text is printed as it is stored (scene bodies already are Markdown: not re-wrapped or
//   normalised, and the bold and italic marks the editor wrote are left alone), with backslashes
//   added where a Markdown reader would otherwise read the writer's literal text as something else
//   (guardBody). The scene editor has no headings, rules, quotes, code, links, HTML or tables, and
//   lists only under its own marker line: to it all the rest is plain text. So, line by line:
//   - at the start of a line: `#`, `>`, a list marker (`-`, `+` or `*` before a space or the line
//     end), a number before `.` or `)` and a space, and a line made only of `-` or `=` (one or more),
//     or of three or more `-`, `=`, `*` or `_` with spaces between, get a backslash;
//   - anywhere: `<`, a backtick, `[`, `~`, `|` and an `&` that would start a character reference;
//   - a backslash at the end of a line (a hard line break to a Markdown reader) is doubled, and
//     white space at the end of a line (two spaces are a line break too) is left out;
//   - white space of four columns or more, or with a tab, before the first character of a line
//     (indented code to a Markdown reader) is left out; Markdown readers do not show a paragraph's
//     indentation, and the editor drops it on the lines after the first.
//   A `\` before ASCII punctuation is read by the editor and by the importer as that character, so
//   the editor reads the guarded text as the same words, and a Markdown reader shows the same text
//   as the Word export.
// - Strike-through and underline (plan 2026-12-12-text-formatting, Task 5): the `~~`, `<u>` and
//   `</u>` the editor reads as marks (formatMarkers, over the paragraph's lines joined as the editor
//   joins them) are left as they are, so a reader shows struck (GFM) and underlined (inline HTML)
//   text; a `~~` pair GFM would not read (it also weighs punctuation beside the marker) is written
//   `<s>…</s>`; every other `~` and `<` is escaped as above.
// - Lists (the same plan): the body is read block by block (mdToBlocks, one block per run of lines
//   that are not blank). A list is written as a real Markdown list, tight: no marker lines, one line
//   per item, `-` or its number and a space, then the item's text guarded as a line is (its leading
//   white space left out, as a reader drops it; an empty item holds `&nbsp;`, as a bare
//   marker cannot start an item under a line of text). A sub-list is indented four spaces under its item,
//   or as far as that item's text starts when its number is longer (`100. `), so a reader nests it.
//   Two lists of one kind that meet with nothing between them are kept apart by a line `<!-- end list -->` (an
//   HTML comment: a reader shows nothing, and a literal one in the text is always escaped); the
//   paragraph after a list loses its indentation, so no reader takes it into the last item.
//   Paragraphs and pictures keep their lines and the line ends between blocks as stored.
// - Pictures (step 7, F8): a picture line alone in its paragraph is written unguarded, as standard
//   Markdown, `![<alt>](images/<id>.<ext> "<caption>")`, from the line's own description and caption
//   (F18), escaped so a reader shows the writer's words; the editor still reads it as the same
//   picture. Any other line in that shape (a typed one, stored with `\!`) is guarded as above, so no
//   reader makes it an image. With pictures, the file goes in a zip with images/ (buildMarkdownZip).
import { strToU8, zipSync } from 'fflate';
import { escapeInline, formatMarkers, LIST_END, mdToBlocks, type MdBlock } from '../editor/markdown';
import { parsePictureLine, type PictureLine } from '../project/pictures';
import { MARKDOWN_ZIP_TEXT, picturePath } from '../project/paths';
import { zipTime } from './docx';
import type { Block } from './manuscript';

const LINE_END = /(\r\n|\r|\n)/;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
/** Characters that mean something to a Markdown reader anywhere in a line, but not to the editor. */
const INLINE = /[<`[~|]/;
const ENTITY = /^&(?:#[0-9]{1,7};|#[xX][0-9a-fA-F]{1,6};|[A-Za-z][A-Za-z0-9]{0,31};)/;
const LONG_INDENT = /^(?:[ ]{0,3}\t|[ ]{4,})[ \t]*/;
const RULE = /^([-=*_])(?:[ \t]*\1){2,}[ \t]*$/;
const UNDERLINE = /^(?:-+|=+)[ \t]*$/;
const LIST = /^[-+*](?=[ \t]|$)/;
const ORDERED = /^([0-9]{1,9})([.)])(?=[ \t]|$)/;

/** `rest` (a line after its indentation) with a backslash where its start would begin a block. */
function guardStart(rest: string): string {
  if (UNDERLINE.test(rest) || LIST.test(rest) || /^[#>]/.test(rest)) return `\\${rest}`;
  if (RULE.test(rest)) return rest.replace(/[-=*_]/g, '\\$&');
  const ordered = ORDERED.exec(rest);
  if (ordered) return `${ordered[1]}\\${rest.slice(ordered[1]!.length)}`;
  return rest;
}

/** A stretch of a line (from, to) to leave as it is, or to write as `text`: a strike or underline marker the editor reads as a mark. */
type Keep = { from: number; to: number; text?: string };

const PUNCT = /[\p{P}\p{S}]/u;
const SPACE = /\s/u;

/**
 * The marks of one line as the editor reads it (formatMarkers). A pair of `~~` that a GFM reader
 * would not take for strike-through (its rule also looks at punctuation: `a~~"b"~~` is no strike
 * to it) is written as `<s>` and `</s>` instead, which every reader shows struck.
 */
function keptMarks(line: string): Keep[] {
  const marks: Keep[] = formatMarkers(line);
  const at = (i: number) => (i < 0 || i >= line.length ? ' ' : line[i]!);
  const opens = (m: Keep) => !SPACE.test(at(m.to)) && (!PUNCT.test(at(m.to)) || SPACE.test(at(m.from - 1)) || PUNCT.test(at(m.from - 1)));
  const closes = (m: Keep) => !SPACE.test(at(m.from - 1)) && (!PUNCT.test(at(m.from - 1)) || SPACE.test(at(m.to)) || PUNCT.test(at(m.to)));
  const strikes = marks.filter((m) => line.slice(m.from, m.to) === '~~');
  for (let i = 0; i + 1 < strikes.length; i += 2) {
    const [a, b] = [strikes[i]!, strikes[i + 1]!];
    if (opens(a) && closes(b)) continue;
    a.text = '<s>';
    b.text = '</s>';
  }
  return marks;
}

/** Escapes the inline characters of `text`, leaving escapes the text already has, and the `keep` ranges, as they are. */
function guardInline(text: string, keep: readonly Keep[] = []): string {
  let out = '';
  let k = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    while (k < keep.length && keep[k]!.to <= i) k++;
    const kept = keep[k];
    if (kept && kept.from === i) {
      out += kept.text ?? text.slice(kept.from, kept.to);
      i = kept.to - 1;
    } else if (c === '\\' && i + 1 < text.length && ASCII_PUNCT.test(text[i + 1]!)) {
      out += c + text[i + 1];
      i++;
    } else if (INLINE.test(c) || (c === '&' && ENTITY.test(text.slice(i)))) out += `\\${c}`;
    else out += c;
  }
  // An odd number of backslashes at the end of a line is a hard line break: make it an escape.
  return /(?:^|[^\\])(?:\\\\)*\\$/.test(out) ? `${out}\\` : out;
}

/**
 * One line, `keep` (marks, in the line's own offsets) left as they are. `dropIndent`: leave all the
 * line's indentation out (a paragraph right after a list).
 */
function guardLine(line: string, keep: readonly Keep[] = [], dropIndent = false): string {
  const indent = /^[ \t]*/.exec(line)![0];
  if (indent.length === line.length) return line; // a blank line separates paragraphs, as in the editor
  const kept = dropIndent || LONG_INDENT.test(indent) ? '' : indent;
  // Two spaces at the end of a line are a line break to a reader; the editor drops them.
  const end = line.replace(/[ \t]+$/, '').length;
  const rest = line.slice(indent.length, end);
  const marks = keep.filter((r) => r.from >= indent.length && r.to <= end).map((r) => ({ ...r, from: r.from - indent.length, to: r.to - indent.length }));
  // guardStart puts a backslash only before a marker character at the start (never one of INLINE,
  // never a backslash, never a mark: none starts a block), and guardInline keeps an escape as it
  // is, so the two can run one after the other; guardInline first keeps the marks' offsets.
  return kept + guardStart(guardInline(rest, marks));
}

const BLANK = /^[ \t]*$/;

/**
 * A picture as standard Markdown. The alt text escapes what a reader would read as markup in it
 * (`\`, `[`, `]`, `(`, `)`, emphasis, `<`, `>`, a backtick, `&`, `~`, `|`); the title escapes `\`, `"` and `&`.
 * Each escape is a backslash before ASCII punctuation, which the editor's picture line reads back.
 */
function exportPictureLine(p: PictureLine): string {
  const alt = p.description.replace(/[\\[\]()*_<>`&~|]/g, '\\$&');
  const title = p.caption ? ` "${p.caption.replace(/[\\"&]/g, '\\$&')}"` : '';
  return `![${alt}](${picturePath(p.id, p.ext)}${title})`;
}

/** The marks of a paragraph of several lines, as formatMarkers finds them in the lines joined as the editor joins them, in each line's own offsets. */
function marksByLine(lines: readonly string[]): Keep[][] {
  const out: Keep[][] = lines.map(() => []);
  if (!lines.some((l) => /~~|<\/?u>/.test(l))) return out;
  // The editor's join (paragraphFromLines): later lines lose their leading white space, earlier ones their trailing.
  const starts: { at: number; shift: number }[] = [];
  let joined = '';
  lines.forEach((l, i) => {
    const lead = i > 0 ? /^[ \t]*/.exec(l)![0].length : 0;
    const body = i < lines.length - 1 ? l.slice(lead).replace(/[ \t]+$/, '') : l.slice(lead);
    if (i > 0) joined += ' ';
    starts.push({ at: joined.length, shift: lead });
    joined += body;
  });
  for (const m of keptMarks(joined)) {
    let i = starts.length - 1;
    while (starts[i]!.at > m.from) i--;
    const { at, shift } = starts[i]!;
    out[i]!.push({ ...m, from: m.from - at + shift, to: m.to - at + shift });
  }
  return out;
}

// `[^\n]`, not `.`: an item's text may hold U+2028 or U+2029, which `.` does not match.
const ITEM_TEXT = /^((?: {4})*)(?:-|[1-9][0-9]*\.)(?: ([^\n]*))?$/;
type Item = Extract<MdBlock, { kind: 'item' }>;

/**
 * A list's items as tight Markdown lines. A sub-list goes four spaces further in than its item, or
 * as far as the item's text starts when its number is longer, so a reader nests it under the item.
 */
function listLines(items: readonly { block: Item; line: string }[]): string[] {
  /** Each open level's indent and where its item's text starts. */
  const open: { indent: number; text: number }[] = [];
  return items.map(({ block, line }) => {
    const { level, ordered, number } = block.item;
    const parent = level > 0 ? open[level - 1] : undefined;
    const indent = parent ? Math.max(parent.indent + 4, parent.text) : 0;
    const marker = ordered ? `${number}.` : '-';
    open.length = level;
    open[level] = { indent, text: indent + marker.length + 1 };
    const match = ITEM_TEXT.exec(line);
    // mdToBlocks read this line as an item, so it has an item's shape; never write it as empty.
    if (!match) throw new Error('A list item could not be read for the Markdown file');
    const raw = match[2] ?? '';
    // A reader drops the item text's leading white space (five spaces or more would make it code).
    const text = raw.replace(/^[ \t]+/, '');
    const shift = raw.length - text.length;
    const keep = keptMarks(raw).map((m) => ({ ...m, from: m.from - shift, to: m.to - shift }));
    // An empty item is written `&nbsp;` (a literal one in the text is escaped): a bare marker cannot start an item after a
    // line of text (a reader joins it to that line, or takes a `-` for a heading underline).
    // An item of only other white space (U+2029, say) is blank to a reader too: `&nbsp;` goes before it.
    const guarded = BLANK.test(text) ? '&nbsp;' : /\S/u.test(text) ? guardLine(text, keep) : `&nbsp;${text}`;
    return `${' '.repeat(indent)}${marker} ${guarded}`;
  });
}

/** The stored body, guarded so that a Markdown reader reads it as the editor does (see above). */
export function guardBody(body: string): string {
  const parts = body.split(LINE_END);
  // Lines are the even parts. The runs of lines that are not blank, as mdToBlocks reads them: one block each.
  const runs: number[][] = [];
  let run: number[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    if (BLANK.test(parts[i]!)) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push(i);
  }
  if (run.length) runs.push(run);
  const blocks = mdToBlocks(body);
  if (blocks.length !== runs.length) throw new Error('The text could not be read paragraph by paragraph');
  if (runs.length === 0) return parts.map((part, i) => (i % 2 === 1 ? part : guardLine(part))).join('');

  /** What lies between block n - 1 and block n as stored (line ends and blank lines). */
  const sepBefore = (n: number) => parts.slice(runs[n - 1]![runs[n - 1]!.length - 1]! + 1, runs[n]![0]).join('');
  const lastRun = runs[runs.length - 1]!;
  let out = parts.slice(0, runs[0]![0]).join('');
  /** The last block written (marker lines are never written): what was stored after it goes before the next thing written. */
  let written = -1;
  const write = (text: string, last: number) => {
    out += (written < 0 ? '' : sepBefore(written + 1)) + text;
    written = last;
  };
  let items: { block: Item; line: string }[] = [];
  let listAt = -1;
  /** Whether the last thing written is a list, and of which kind. */
  let afterList = false;
  let lastOrdered = false;
  const endList = () => {
    if (!items.length) return;
    // The items' lines, joined by the line end the body uses (a list always follows its marker line).
    const nl = /\r\n|\r|\n/.exec(listAt > 0 ? sepBefore(listAt) : '')?.[0] ?? '\n';
    write(listLines(items).join(nl), listAt + items.length - 1);
    lastOrdered = items[0]!.block.item.ordered;
    items = [];
    afterList = true;
  };
  blocks.forEach((b, n) => {
    if (b.kind === 'item') {
      if (!items.length) listAt = n;
      items.push({ block: b, line: parts[runs[n]![0]!]! });
      return;
    }
    endList();
    if (b.kind === 'listEnd') return;
    if (b.kind === 'listStart') {
      // Two lists of one kind that meet: a line between them, so no reader reads them as one (lists
      // of two kinds are two to every reader).
      const first = blocks[n + 1];
      if (afterList && first?.kind === 'item' && first.item.ordered === lastOrdered) write(LIST_END, n);
      afterList = false;
      return;
    }
    const lines = runs[n]!;
    if (b.kind === 'picture') {
      const picture = parsePictureLine(parts[lines[0]!]!);
      write(picture ? exportPictureLine(picture) : guardLine(parts[lines[0]!]!), n);
    } else {
      const marks = marksByLine(lines.map((i) => parts[i]!));
      // A paragraph's lines keep the line ends between them as stored.
      write(lines.map((i, k) => guardLine(parts[i]!, marks[k], afterList && k === 0) + (k < lines.length - 1 ? parts[i + 1]! : '')).join(''), n);
      // A paragraph of only white space (U+2029, say) is a blank line to a reader: the lists on its
      // two sides still meet, so the end marker still goes between them.
      if (lines.every((i) => !/\S/u.test(parts[i]!))) return;
    }
    afterList = false;
  });
  endList();
  return out + parts.slice(lastRun[lastRun.length - 1]! + 1).join('');
}

/**
 * Heading text on one line, escaped as the editor escapes text (escapeInline) and then as scene text is
 * (guardInline: `<`, a backtick, `[`, `~`, `|`, a character reference), so a title like `<Interlude>`
 * shows in a reader and reads back as written; a closing run of `#` (which Markdown would drop) is kept as text.
 */
function headingText(text: string): string {
  return guardInline(escapeInline(text.replace(/[\r\n]+/g, ' ').trim())).replace(/([ \t])#(#*)$/, '$1\\#$2');
}

/** Ends `text` with a blank line, counting the line ends it already has. */
function withBlankLine(text: string): string {
  if (/(\r\n|\r|\n)(\r\n|\r|\n)$/.test(text)) return text;
  return /(\r\n|\r|\n)$/.test(text) ? `${text}\n` : `${text}\n\n`;
}

/**
 * The Markdown file for `blocks`. `scenes` gives each scene's stored body by id (what
 * loadBookScenes read); a paragraph block without a known scene is not expected and is skipped.
 */
export function buildMarkdown(blocks: readonly Block[], scenes: readonly { meta: { id: string }; body: string }[]): string {
  const bodies = new Map(scenes.map((s) => [s.meta.id, s.body]));
  const parts: string[] = [];
  let lastScene: string | undefined;
  for (const block of blocks) {
    if (block.kind !== 'para' && block.kind !== 'picture') lastScene = undefined;
    switch (block.kind) {
      case 'title':
        break; // no title line in Markdown (D7)
      case 'heading':
      case 'sceneTitle':
        parts.push(`${'#'.repeat(block.depth)} ${headingText(block.text)}`);
        break;
      case 'break':
        parts.push('***');
        break;
      case 'para':
      case 'picture': {
        if (block.scene === undefined || block.scene === lastScene) break;
        lastScene = block.scene;
        const body = bodies.get(block.scene);
        if (body !== undefined) parts.push(guardBody(body));
        break;
      }
    }
  }
  if (parts.length === 0) return '';
  const text = parts.map((p, i) => (i < parts.length - 1 ? withBlankLine(p) : p)).join('');
  return /(\r\n|\r|\n)$/.test(text) ? text : `${text}\n`;
}

/**
 * The Markdown export of a book with pictures (G8): `book.md`, then each picture file under
 * images/, sorted by path. Zip times are fixed as in the Word export, so the same book gives the
 * same bytes in every time zone; pictures (already JPEG or PNG) are stored, not compressed again.
 */
export function buildMarkdownZip(markdown: string, pictures: readonly { path: string; bytes: Uint8Array }[]): Uint8Array {
  const mtime = zipTime();
  const entries: Record<string, [Uint8Array, { mtime: Date; level?: 0 }]> = { [MARKDOWN_ZIP_TEXT]: [strToU8(markdown), { mtime }] };
  for (const { path, bytes } of [...pictures].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    entries[path] = [bytes, { mtime, level: 0 }];
  }
  return zipSync(entries, { level: 6, mtime });
}
