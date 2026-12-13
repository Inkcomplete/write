// The picture line (step 7, preflight F3): the one module that reads and writes a picture's place
// in a text. A picture is one whole line, alone in its paragraph:
//   ![<description>](images/<id>.<ext>)   or   ![<description>](images/<id>.<ext> "<caption>")
// with <id> twelve characters a-z or 0-9 and <ext> jpg or png. The parser is anchored at both ends
// and takes the last `](images/<id>.<ext>` on the line, so `]`, `)` and `"` in a description or
// caption need no escape and get none. Description and caption are escaped only as the editor's
// escapeInline escapes text (`\`, `*`, `_`): the editor deployed before pictures reads such a line
// as an ordinary paragraph and writes it back byte for byte. Anything else (a remote URL, another
// path, a picture inside a sentence, another extension) is literal text and never loaded.
import { isAppId } from './ids';
import { IMAGES_PATH_PATTERN, PICTURE_FOLDER, picturePath, type PictureExt } from './paths';

export interface PictureLine {
  /** As the reader sees it (escapes removed); one line, trimmed. */
  description: string;
  id: string;
  ext: PictureExt;
  /** Present only when the line has one. */
  caption?: string;
}

/** The path part of the line, `](images/<id>.<ext>`, anchored where it is tried. */
const PATH_RE = new RegExp(`^\\]\\(${IMAGES_PATH_PATTERN}`);
const PATH_START = `](${PICTURE_FOLDER}/`;
/** The longest `](images/<id>.<ext>`. */
const PATH_LENGTH = PATH_START.length + 12 + 4;
/** What a line cannot hold: the characters a regular expression's `.` does not match. */
const LINE_BREAK = /[\n\r\u2028\u2029]/;
const BLANK = /^[ \t]*$/;
/** The editor's escapes (markdown.ts): a backslash before any ASCII punctuation. */
const UNESCAPE_RE = /\\([!-/:-@[-`{-~])/g;

/**
 * The picture a line holds, or null when the line is not exactly a picture line: the grammar
 * `^!\[(.*)\]\(images/<id>.<ext>(?: "(.*)")?\)$`, where the description runs to the last
 * `](images/<id>.<ext>` that makes the line whole. Read in time in proportion to the line (a
 * regular expression would backtrack over a hostile line for seconds): a cheap check first, then
 * each `](images/` from the last back, each tried in constant time.
 */
export function parsePictureLine(line: string): PictureLine | null {
  return readPictureLine(line)?.picture ?? null;
}

/** parsePictureLine, with where the line's path part `](images/<id>.<ext>` starts and ends. */
function readPictureLine(line: string): { picture: PictureLine; at: number; after: number } | null {
  if (!line.startsWith('![') || !line.endsWith(')') || !line.includes(PATH_START) || LINE_BREAK.test(line)) return null;
  const captioned = line.endsWith('")');
  for (let at = line.lastIndexOf(PATH_START); at >= 2; at = line.lastIndexOf(PATH_START, at - 1)) {
    const m = PATH_RE.exec(line.slice(at, at + PATH_LENGTH));
    if (!m) continue;
    const after = at + m[0].length;
    const bare = after === line.length - 1;
    if (!bare && !(captioned && line.startsWith(' "', after) && after + 4 <= line.length)) continue;
    const out: PictureLine = { description: unescape(line.slice(2, at)), id: m[1]!, ext: m[2] as PictureExt };
    if (!bare) out.caption = unescape(line.slice(after + 2, -2));
    return { picture: out, at, after };
  }
  return null;
}

/** A picture file: its id and extension. */
export interface PictureFile {
  id: string;
  ext: PictureExt;
}

/**
 * The line with its path changed from picture `from` to picture `to` (Replace picture…), or null
 * when the line is not a picture line of `from`. Only the path part changes: the description and
 * caption keep every byte as written.
 */
export function repointPictureLine(line: string, from: PictureFile, to: PictureFile): string | null {
  const read = readPictureLine(line);
  if (!read || read.picture.id !== from.id || read.picture.ext !== from.ext) return null;
  if (!isAppId(to.id) || (to.ext !== 'jpg' && to.ext !== 'png')) throw new Error(`Not a picture: ${to.id}.${String(to.ext)}`);
  return `${line.slice(0, read.at)}](${picturePath(to.id, to.ext)}${line.slice(read.after)}`;
}

/**
 * The text with every picture line of `from` that is alone in its paragraph (the lines that show
 * the picture) pointed at `to`, and how many there were. Every other byte of the text stays; a
 * text without such a line comes back as the same string.
 */
export function repointPictures(markdown: string, from: PictureFile, to: PictureFile): { text: string; count: number } {
  if (!markdown.includes(PATH_START)) return { text: markdown, count: 0 };
  const { lines, ends } = splitLines(markdown);
  let count = 0;
  eachPictureParagraph(lines, (i) => {
    const next = repointPictureLine(lines[i]!, from, to);
    if (next === null) return;
    lines[i] = next;
    count++;
  });
  return count ? { text: lines.map((l, i) => l + (ends[i] ?? '')).join(''), count } : { text: markdown, count: 0 };
}

/** Whether the line is exactly a picture line. */
export function isPictureLine(line: string): boolean {
  return parsePictureLine(line) !== null;
}

/**
 * The line for a picture. Description and caption are made one line and trimmed; an empty caption
 * is left out. A caption holding `](images/` gets a space after its `]`, so that no later part of
 * the line can be read as the picture's path. Throws for an id or extension that is not a picture's.
 */
export function writePictureLine(p: PictureLine): string {
  if (!isAppId(p.id) || (p.ext !== 'jpg' && p.ext !== 'png')) throw new Error(`Not a picture: ${p.id}.${String(p.ext)}`);
  const description = escape(pictureText(p.description));
  const caption = pictureText(p.caption ?? '').replaceAll(`](${PICTURE_FOLDER}/`, `] (${PICTURE_FOLDER}/`);
  return `![${description}](${picturePath(p.id, p.ext)}${caption ? ` "${escape(caption)}"` : ''})`;
}

/**
 * A description or caption as stored: one line (a line break, with the spaces around it, and a tab
 * are each one space), trimmed. A line break is CR, LF, or one of the separators U+0085, U+2028 and
 * U+2029 (pasted from a layout program or a PDF): the line pattern's `.` stops at the last two, so
 * a line holding one would not be read back as a picture.
 */
export function pictureText(text: string): string {
  return text.replace(/[ \t]*[\r\n\u0085\u2028\u2029]+[ \t]*/g, ' ').replace(/\t/g, ' ').trim();
}

/** Every picture line of a Markdown text that is alone in its paragraph, in order. */
export function pictureLinesIn(markdown: string): PictureLine[] {
  const out: PictureLine[] = [];
  eachPictureParagraph(splitLines(markdown).lines, (_i, p) => out.push(p));
  return out;
}

/** Whether a Markdown text holds a picture line for images/<id>.<ext>. */
export function usesPicture(markdown: string, id: string, ext: PictureExt): boolean {
  return pictureLinesIn(markdown).some((p) => p.id === id && p.ext === ext);
}

/** A picture's path, in images/ or the trash, inside a description. */
const PATH_IN_TEXT = /\b(?:images|trash)\/[a-z0-9]{12}\.(?:jpg|png)\b/g;

/**
 * The text as Claude gets it (preflight F22, owner default G13): each picture line becomes
 * `[picture: <description>]`, or `[picture]` without a description, from the line's own
 * description (never the book's picture list). Never the caption, the path or the id: a path
 * written into a description goes as `a picture`. Every other line is left exactly as it is, so a
 * text without picture lines comes back unchanged.
 */
export function pictureTextForClaude(markdown: string): string {
  if (!markdown.includes(PATH_START)) return markdown;
  const { lines, ends } = splitLines(markdown);
  eachPictureParagraph(lines, (i, p) => {
    lines[i] = pictureMarker(p.description);
  });
  return lines.map((l, i) => l + (ends[i] ?? '')).join('');
}

/**
 * What Claude gets for a picture with this description, as pictureTextForClaude writes it:
 * `[picture: <description>]`, or `[picture]` without one; a path in the description goes as `a picture`.
 */
export function pictureMarker(description: string): string {
  const said = pictureText(description).replace(PATH_IN_TEXT, 'a picture');
  return said ? `[picture: ${said}]` : '[picture]';
}

/** Text from Claude that names a picture: a marker as pictureTextForClaude writes it, or a picture's path. */
const PICTURE_IN_ANSWER = /\[picture(?:\]|:)|\]\(images\/|\b(?:images|trash)\/[a-z0-9]{12}\.(?:jpg|png)\b/i;

/**
 * Whether text Claude wrote, to go into the writer's text, carries a picture marker or a picture's
 * path (F22). Such text is refused, never put in: a picture is never added, moved or duplicated by
 * an answer, and no marker is left in the text to pass for one.
 */
export function carriesPicture(text: string): boolean {
  return PICTURE_IN_ANSWER.test(text);
}

/** A line that is exactly what pictureTextForClaude puts for a picture. */
const MARKER_LINE = /^\[picture(?:: .*)?\]$/;

/** Whether a line is exactly what pictureTextForClaude puts for a picture. */
export function isPictureMarker(line: string): boolean {
  return MARKER_LINE.test(line);
}

/**
 * A text as sent (after pictureTextForClaude) with each picture marker that is a paragraph of its
 * own left empty: for the word counts shown to the writer, which never count a picture.
 */
export function withoutPictureMarkers(text: string): string {
  if (!text.includes('[picture')) return text;
  const { lines, ends } = splitLines(text);
  lines.forEach((line, i) => {
    const alone = (i === 0 || BLANK.test(lines[i - 1]!)) && (i === lines.length - 1 || BLANK.test(lines[i + 1]!));
    if (alone && MARKER_LINE.test(line)) lines[i] = '';
  });
  return lines.map((l, i) => l + (ends[i] ?? '')).join('');
}

/** The text with each picture line (alone in its paragraph) left empty; nothing else changes. */
export function withoutPictureLines(markdown: string): string {
  if (!markdown.includes('](images/')) return markdown;
  const { lines, ends } = splitLines(markdown);
  eachPictureParagraph(lines, (i) => {
    lines[i] = '';
  });
  return lines.map((l, i) => l + (ends[i] ?? '')).join('');
}

/**
 * The lines of a text and the line end after each (none after the last). A line ends at LF, CRLF
 * or a lone CR, exactly where the editor's reader (src/editor/markdown.ts) ends one.
 */
function splitLines(markdown: string): { lines: string[]; ends: string[] } {
  const parts = markdown.split(/(\r\n|\r|\n)/);
  return { lines: parts.filter((_, i) => i % 2 === 0), ends: parts.filter((_, i) => i % 2 === 1) };
}

/** Calls `fn` with the line index of each picture line that is a paragraph on its own. */
function eachPictureParagraph(lines: string[], fn: (index: number, p: PictureLine) => void): void {
  lines.forEach((line, i) => {
    const alone = (i === 0 || BLANK.test(lines[i - 1]!)) && (i === lines.length - 1 || BLANK.test(lines[i + 1]!));
    const p = alone ? parsePictureLine(line) : null;
    if (p) fn(i, p);
  });
}

function escape(text: string): string {
  return text.replace(/[\\*_]/g, '\\$&');
}

function unescape(text: string): string {
  return text.replace(UNESCAPE_RE, '$1');
}

/** The stored format the bytes are, by their first bytes: JPEG (FF D8 FF) or PNG (its 8-byte signature); null for anything else. */
export function pictureExtOfBytes(bytes: Uint8Array): PictureExt | null {
  const starts = (head: number[]) => bytes.length >= head.length && head.every((b, i) => bytes[i] === b);
  if (starts([0xff, 0xd8, 0xff])) return 'jpg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return null;
}

/**
 * The width and height in pixels a stored picture's own header gives (PNG: the IHDR chunk; JPEG:
 * the first frame header), or null when the bytes are cut short or of neither format. Reads only
 * the header; nothing is decoded.
 */
export function pictureSizeOfBytes(bytes: Uint8Array): { width: number; height: number } | null {
  const ext = pictureExtOfBytes(bytes);
  const u16 = (at: number) => (bytes[at]! << 8) | bytes[at + 1]!;
  if (ext === 'png') {
    if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
    const u32 = (at: number) => u16(at) * 65536 + u16(at + 2);
    return { width: u32(16), height: u32(20) };
  }
  if (ext !== 'jpg') return null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at++; // a fill byte before the marker
      continue;
    }
    // A frame header: C0 to CF, but for the tables and the like at C4, C8 and CC.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return at + 9 <= bytes.length ? { width: u16(at + 7), height: u16(at + 5) } : null;
    }
    // Markers with no length: restarts, start and end of image, TEM.
    if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) at += 2;
    else at += 2 + u16(at + 2);
  }
  return null;
}
