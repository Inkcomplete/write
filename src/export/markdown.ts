// A novel as one Markdown file (step 6, Task 8; D7, F27). Rendered from the same blocks as the Word
// export (manuscript.ts), so both hold the same scenes in the same order.
//
// - Folders: `#`, `##`, `###` by depth; scene titles (option) one level below their folder. Heading
//   text is escaped as the editor escapes text (escapeInline), so it reads back as written.
// - `***` between scenes, a blank line between blocks, `\n` between them, one final newline, no BOM,
//   no title line, no author and no front matter.
// - A scene's text is printed exactly as it is stored: scene bodies already are Markdown, so they are
//   not re-escaped, re-wrapped or normalised. One exception (guardBody): a stored line that would
//   read as a heading or a break in a Markdown file stays text with a backslash: a line starting
//   with `#`, or made only of three or more `-` or `=`, gets one in front; a line made only of three
//   or more `*` or `_` gets one before each of them (the editor never reads such a line as bold or
//   italic, so escaping all of them keeps what it shows). The editor reads the guarded line as the
//   same words; Markdown readers and the importer read it as text, not a chapter or a scene break.
import { escapeInline } from '../editor/markdown';
import type { Block } from './manuscript';

const LINE_END = /(\r\n|\r|\n)/;
const HEADING_OR_RULE = /^([ \t]*)(?=#|([-=])(?:[ \t]*\2){2,}[ \t]*$)/;
const STARS = /^[ \t]*([*_])(?:[ \t]*\1){2,}[ \t]*$/;

function guardLine(line: string): string {
  if (STARS.test(line)) return line.replace(/[*_]/g, '\\$&');
  return line.replace(HEADING_OR_RULE, '$1\\');
}

/** The stored body with the lines that would read as a heading or a break escaped (see above). */
export function guardBody(body: string): string {
  return body
    .split(LINE_END)
    .map((part, i) => (i % 2 === 1 ? part : guardLine(part)))
    .join('');
}

/** Heading text on one line, escaped; a closing run of `#` (which Markdown would drop) is kept as text. */
function headingText(text: string): string {
  return escapeInline(text.replace(/[\r\n]+/g, ' ').trim()).replace(/([ \t])#(#*)$/, '$1\\#$2');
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
