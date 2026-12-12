// A frozen copy of src/editor/markdown.ts as deployed before text formatting (lists, strike-through,
// underline; at 9dbce75), for the compatibility property tests: a device still on that editor must
// keep every body the new one writes byte for byte, and the new one every body it wrote. Never edit this file.
//
// Truly frozen: the parts of src/project/pictures.ts, ids.ts and paths.ts it used are copied in below,
// as they stood at 9dbce75, so a later change to those modules does not change this copy. Below that
// section the file is markdown.ts at 9dbce75, unchanged.
import type { JSONContent } from '@tiptap/core';

// ---- Copied from src/project/ids.ts, paths.ts and pictures.ts at 9dbce75 ----

const isAppId = (s: string): boolean => /^[a-z0-9]{12}$/.test(s);
const PICTURE_FOLDER = 'images';
type PictureExt = 'jpg' | 'png';
const IMAGES_PATH_PATTERN = `${PICTURE_FOLDER}/([a-z0-9]{12})\\.(jpg|png)`;
const picturePath = (id: string, ext: PictureExt): string => `${PICTURE_FOLDER}/${id}.${ext}`;

interface PictureLine {
  description: string;
  id: string;
  ext: PictureExt;
  caption?: string;
}

const PATH_RE = new RegExp(`^\\]\\(${IMAGES_PATH_PATTERN}`);
const PATH_START = `](${PICTURE_FOLDER}/`;
const PATH_LENGTH = PATH_START.length + 12 + 4;
const PICTURE_LINE_BREAK = /[\n\r\u2028\u2029]/;
const UNESCAPE_RE = /\\([!-/:-@[-`{-~])/g;

function parsePictureLine(line: string): PictureLine | null {
  if (!line.startsWith('![') || !line.endsWith(')') || !line.includes(PATH_START) || PICTURE_LINE_BREAK.test(line)) return null;
  const captioned = line.endsWith('")');
  for (let at = line.lastIndexOf(PATH_START); at >= 2; at = line.lastIndexOf(PATH_START, at - 1)) {
    const m = PATH_RE.exec(line.slice(at, at + PATH_LENGTH));
    if (!m) continue;
    const after = at + m[0].length;
    const bare = after === line.length - 1;
    if (!bare && !(captioned && line.startsWith(' "', after) && after + 4 <= line.length)) continue;
    const out: PictureLine = { description: pictureUnescape(line.slice(2, at)), id: m[1]!, ext: m[2] as PictureExt };
    if (!bare) out.caption = pictureUnescape(line.slice(after + 2, -2));
    return out;
  }
  return null;
}

function isPictureLine(line: string): boolean {
  return parsePictureLine(line) !== null;
}

function writePictureLine(p: PictureLine): string {
  if (!isAppId(p.id) || (p.ext !== 'jpg' && p.ext !== 'png')) throw new Error(`Not a picture: ${p.id}.${String(p.ext)}`);
  const description = pictureEscape(pictureText(p.description));
  const caption = pictureText(p.caption ?? '').replaceAll(`](${PICTURE_FOLDER}/`, `] (${PICTURE_FOLDER}/`);
  return `![${description}](${picturePath(p.id, p.ext)}${caption ? ` "${pictureEscape(caption)}"` : ''})`;
}

function pictureText(text: string): string {
  return text.replace(/[ \t]*[\r\n\u0085\u2028\u2029]+[ \t]*/g, ' ').replace(/\t/g, ' ').trim();
}

function pictureEscape(text: string): string {
  return text.replace(/[\\*_]/g, '\\$&');
}

function pictureUnescape(text: string): string {
  return text.replace(UNESCAPE_RE, '$1');
}

// ---- src/editor/markdown.ts at 9dbce75 ----

// Hand-written converter between scene Markdown and the editor document.
// Supported: paragraphs, *italic*/_italic_, **bold**/__bold__, backslash escapes, and pictures
// (step 7): a picture line alone in its paragraph (src/project/pictures.ts) is a `picture` node.
// Everything else is literal text. Output always uses asterisks.

type Mark = 'bold' | 'italic';
type Run = { text: string; bold: boolean; italic: boolean };

const BLANK = /^[ \t]*$/;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const ALNUM = /[\p{L}\p{N}]/u;
const SPACE = /[ \t]/;

/** Escape literal text so it survives a Markdown round trip. */
export function escapeInline(text: string): string {
  return escapeText(text, true);
}

function escapeText(text: string, atLineStart: boolean): string {
  const escaped = text.replace(/[\\*_]/g, '\\$&');
  // '#' only matters where it would begin a line.
  return escaped.replace(/(^|\n)([ \t]*)#/g, (m, nl: string, ws: string, offset: number) =>
    nl === '' && !atLineStart && offset === 0 ? m : `${nl}${ws}\\#`,
  );
}

// ---- Markdown to document -------------------------------------------------

type Token =
  | { kind: 'text'; text: string }
  | { kind: 'unit'; mark: Mark; char: '*' | '_'; raw: string; canOpen: boolean; canClose: boolean };

function tokenise(line: string): Token[] {
  const tokens: Token[] = [];
  let text = '';
  const flush = () => {
    if (text) tokens.push({ kind: 'text', text });
    text = '';
  };
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length && ASCII_PUNCT.test(line[i + 1])) {
      text += line[i + 1];
      i += 2;
    } else if (c === '*' || c === '_') {
      let j = i;
      while (line[j] === c) j++;
      const n = j - i;
      if (n > 3) {
        text += line.slice(i, j); // too long to be emphasis: literal
      } else {
        const prev = i > 0 ? line[i - 1] : '';
        const next = j < line.length ? line[j] : '';
        // An opener needs a non-space after it, a closer a non-space before it.
        // Underscores also follow the no-intra-word rule.
        const word = (ch: string) => ch !== '' && ALNUM.test(ch);
        const space = (ch: string) => ch === '' || SPACE.test(ch);
        const canOpen = !space(next) && (c === '*' || !word(prev));
        const canClose = !space(prev) && (c === '*' || !word(next));
        flush();
        const units: Mark[] = n === 1 ? ['italic'] : n === 2 ? ['bold'] : ['bold', 'italic'];
        for (const mark of units) {
          const raw = mark === 'bold' ? c + c : c;
          tokens.push({ kind: 'unit', mark, char: c, raw, canOpen, canClose });
        }
      }
      i = j;
    } else {
      text += c;
      i++;
    }
  }
  flush();
  return tokens;
}

function inline(line: string): JSONContent[] {
  const tokens = tokenise(line);
  // Pass 1: pair up toggles; unpaired markers stay literal text.
  const open: Partial<Record<Mark, { char: string; token: Token }>> = {};
  const paired = new Set<Token>();
  for (const tok of tokens) {
    if (tok.kind !== 'unit') continue;
    const { canOpen, canClose } = tok;
    const cur = open[tok.mark];
    if (cur) {
      if (cur.char === tok.char && canClose) {
        paired.add(cur.token).add(tok);
        delete open[tok.mark];
      }
    } else if (canOpen) {
      open[tok.mark] = { char: tok.char, token: tok };
    }
  }
  // Pass 2: replay with only the paired markers acting.
  const runs: Run[] = [];
  let bold = false;
  let italic = false;
  for (const tok of tokens) {
    let text = '';
    if (tok.kind === 'text') text = tok.text;
    else if (paired.has(tok)) {
      if (tok.mark === 'bold') bold = !bold;
      else italic = !italic;
    } else text = tok.raw;
    if (!text) continue;
    const last = runs[runs.length - 1];
    if (last && last.bold === bold && last.italic === italic) last.text += text;
    else runs.push({ text, bold, italic });
  }
  return runs.map(({ text, bold: b, italic: i }) => {
    const marks = [...(b ? [{ type: 'bold' }] : []), ...(i ? [{ type: 'italic' }] : [])];
    return marks.length ? { type: 'text', text, marks } : { type: 'text', text };
  });
}

function paragraphFromLines(lines: string[]): JSONContent {
  const joined = lines
    .map((l, idx) => {
      let s = l;
      if (idx > 0) s = s.replace(/^[ \t]+/, '');
      if (idx < lines.length - 1) s = s.replace(/[ \t]+$/, '');
      return s;
    })
    .join(' ');
  const content = inline(joined);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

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

export function mdToDoc(md: string): JSONContent {
  const paragraphs: JSONContent[] = [];
  let lines: string[] = [];
  const end = () => {
    if (lines.length) paragraphs.push(pictureOf(lines) ?? paragraphFromLines(lines));
    lines = [];
  };
  // A line ends at LF, CRLF or a lone CR, as in src/project/pictures.ts.
  for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (BLANK.test(line)) end();
    else lines.push(line);
  }
  end();
  return { type: 'doc', content: paragraphs.length ? paragraphs : [{ type: 'paragraph' }] };
}

// ---- Document to Markdown -------------------------------------------------

function runsOf(paragraph: JSONContent): Run[] {
  const runs: Run[] = [];
  for (const node of paragraph.content ?? []) {
    if (node.type !== 'text' || !node.text) continue;
    const text = node.text.replace(/\r\n|\r|\n/g, ' ');
    const types = (node.marks ?? []).map((m) => m.type);
    const bold = types.includes('bold');
    const italic = types.includes('italic');
    // Whitespace at the edge of a marked run is written outside the mark.
    const [, lead, core, trail] = /^([ \t]*)([\s\S]*?)([ \t]*)$/.exec(text)!;
    const plain = (t: string): Run => ({ text: t, bold: false, italic: false });
    const parts: Run[] =
      core && (bold || italic)
        ? [plain(lead), { text: core, bold, italic }, plain(trail)]
        : [{ text, bold: false, italic: false }];
    for (const part of parts) {
      if (!part.text) continue;
      const last = runs[runs.length - 1];
      if (last && last.bold === part.bold && last.italic === part.italic) last.text += part.text;
      else runs.push(part);
    }
  }
  return runs;
}

function paragraphToMd(paragraph: JSONContent): string {
  const runs = runsOf(paragraph);
  if (runs.every((r) => BLANK.test(r.text))) return '';
  let out = '';
  let bold = false;
  let italic = false;
  const toggle = (b: boolean, i: boolean) => {
    // A run of stars toggles each mark named; bold+italic together is '***'.
    const flipBold = b !== bold;
    const flipItalic = i !== italic;
    out += flipBold && flipItalic ? '***' : flipBold ? '**' : flipItalic ? '*' : '';
    bold = b;
    italic = i;
  };
  for (const run of runs) {
    toggle(run.bold, run.italic);
    out += escapeText(run.text, BLANK.test(out));
  }
  toggle(false, false);
  return out;
}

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
  const md = paragraphToMd(n);
  return md.startsWith('![') && isPictureLine(md) ? `\\${md}` : md;
}

export function docToMd(doc: JSONContent): string {
  const nodes = (doc.content ?? []).filter((n) => n.type === 'paragraph' || n.type === 'picture');
  // The empty paragraph the editor keeps after a closing picture (to type in) is not written.
  const last = nodes[nodes.length - 1];
  if (nodes.length > 1 && nodes[nodes.length - 2]!.type === 'picture' && last!.type === 'paragraph' && paragraphToMd(last!) === '') nodes.pop();
  return nodes
    .map((n) => (n.type === 'picture' ? pictureToMd(n) : guardedParagraph(n)))
    .filter((md): md is string => md !== null)
    .join('\n\n');
}
