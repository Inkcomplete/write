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
//   (guardBody). The scene editor has no headings, rules, lists, quotes, code, links, HTML or tables:
//   to it all of these are plain text. So, line by line:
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
import { escapeInline } from '../editor/markdown';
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

/** Escapes the inline characters of `text`, leaving escapes the text already has as they are. */
function guardInline(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\\' && i + 1 < text.length && ASCII_PUNCT.test(text[i + 1]!)) {
      out += c + text[i + 1];
      i++;
    } else if (INLINE.test(c) || (c === '&' && ENTITY.test(text.slice(i)))) out += `\\${c}`;
    else out += c;
  }
  // An odd number of backslashes at the end of a line is a hard line break: make it an escape.
  return /(?:^|[^\\])(?:\\\\)*\\$/.test(out) ? `${out}\\` : out;
}

function guardLine(line: string): string {
  const indent = /^[ \t]*/.exec(line)![0];
  if (indent.length === line.length) return line; // a blank line separates paragraphs, as in the editor
  const kept = LONG_INDENT.test(indent) ? '' : indent;
  // Two spaces at the end of a line are a line break to a reader; the editor drops them.
  line = line.replace(/[ \t]+$/, '');
  // guardStart puts a backslash only before a marker character (never one of INLINE, never a
  // backslash), and guardInline keeps an escape as it is, so the two can run one after the other.
  return kept + guardInline(guardStart(line.slice(indent.length)));
}

/** The stored body, guarded so that a Markdown reader reads it as the editor does (see above). */
export function guardBody(body: string): string {
  return body
    .split(LINE_END)
    .map((part, i) => (i % 2 === 1 ? part : guardLine(part)))
    .join('');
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
    if (block.kind !== 'para') lastScene = undefined;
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
      case 'para': {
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
