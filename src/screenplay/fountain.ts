// A lossless Fountain parser and serialiser (step 5, Task 2). `serialiseFountain(parseFountain(t))`
// gives back `t` byte for byte for any string: every line keeps its exact `source`, and the line
// endings, blank lines and a leading byte order mark between lines live in `gaps`. A line that has
// been edited (no `source`) is written from its `type` and `text`, with the Fountain forcing mark
// only where it is needed to read back as the same type and text. The rules are listed at the top
// of fountain.test.ts; the preflight rulings F15 to F19 apply.

export type LineType =
  | 'scene'
  | 'action'
  | 'character'
  | 'parenthetical'
  | 'dialogue'
  | 'transition'
  | 'centred'
  | 'raw';

export interface ScriptLine {
  type: LineType;
  /** The line as the writer edits it: without its forcing mark (`.` `@` `!` `>`, or `>` `<` around centred text). */
  text: string;
  /** Exact source for this line incl. forcing marks; set by parse, cleared when edited. */
  source?: string;
  /** The line carries its type's forcing mark in the file. Kept when only the text is edited; a change of type drops it. */
  forced?: boolean;
}

export interface Script {
  lines: ScriptLine[];
  /**
   * Blank-line runs and line endings needed for an exact round trip: one more than `lines`.
   * `gaps[0]` comes before the first line, `gaps[i]` between lines i-1 and i, the last after the last line.
   */
  gaps: string[];
}

export interface EmphasisRun {
  text: string;
  italic?: boolean;
  bold?: boolean;
  underline?: boolean;
}

const BOM = '﻿';
const EOL = /\r\n|\r|\n/g;
const HAS_EOL = /\r\n|\r|\n/;
/** A title-page key line (`Title:`, `Author:` ...). */
export const TITLE_KEY = /^(?:title|credit|authors?|source|draft date|contact|copyright|notes|revision)[ \t]*:/i;
const SCENE_PREFIX = /^(?:int\.\/ext|int\/ext|int|ext|est|i\/e)[. ]/i;
const FORCED_SCENE = /^\.[\p{L}\p{N}]/u;
const INLINE_NOTE = /\[\[[\s\S]*?\]\]|\/\*[\s\S]*?\*\//g;
const MARKS: Partial<Record<LineType, string>> = { action: '!', scene: '.', character: '@', transition: '>' };

const leadingSpace = (s: string) => /^[ \t]*/.exec(s)![0];
const trimStart = (s: string) => s.replace(/^[ \t]+/, '');
/**
 * Where the run of spaces and tabs at the end of `s` starts. A loop: a regular expression anchored
 * only at the end tries every start position, which is quadratic on a long run (review 2-3 M1).
 */
export function trailingSpaceAt(s: string): number {
  let i = s.length;
  while (i > 0 && (s[i - 1] === ' ' || s[i - 1] === '\t')) i--;
  return i;
}
const trimEnd = (s: string) => s.slice(0, trailingSpaceAt(s));
const SCENE_NUMBER = /#[\p{L}\p{N}.-]+#$/u;
/**
 * A scene heading's text without a scene number (`#12#`) at its end and the spaces before it: the
 * heading as printed and as the binder names the scene. Text with no number is returned as it is.
 */
export function withoutSceneNumber(text: string): string {
  const m = SCENE_NUMBER.exec(text);
  return m ? text.slice(0, trailingSpaceAt(text.slice(0, m.index))) : text;
}
/** The text without a dual-dialogue caret at its end (and the spaces around it), if it has one. */
const withoutCaret = (s: string) => {
  const t = trimEnd(s);
  return t.endsWith('^') ? trimEnd(t.slice(0, -1)) : s;
};
/** Empty or only spaces and tabs, but not the two spaces that keep a line inside dialogue or action. */
const isBlankLine = (s: string) => s !== '  ' && /^[ \t]*$/.test(s);
const lineEndings = (s: string) => s.match(EOL)?.length ?? 0;
const capitals = (s: string) => /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s);

function isCharacterName(visible: string): boolean {
  const open = visible.indexOf('(');
  const name = trimEnd(withoutCaret(open >= 0 ? visible.slice(0, open) : visible));
  return capitals(name);
}

/** The text with complete inline notes `[[...]]` and boneyard `/* ... *\/` taken out. */
function stripInlineNotes(s: string): string {
  return s.replace(INLINE_NOTE, '');
}

interface ReadState {
  boneyard: boolean;
  note: boolean;
  dialogue: boolean;
  titlePage: boolean;
}

interface LineContext {
  blankBefore: boolean;
  blankAfter: boolean;
  titleAllowed: boolean;
}

interface Read {
  type: LineType;
  text: string;
  forced: boolean;
}

const raw = (content: string): Read => ({ type: 'raw', text: content, forced: false });
const forcedRead = (type: LineType, text: string): Read => ({ type, text, forced: true });
const plain = (type: LineType, text: string): Read => ({ type, text, forced: false });

/** Read one non-blank line in its context, and move the state on past it. */
function readLine(content: string, ctx: LineContext, st: ReadState): Read {
  if (ctx.blankBefore) {
    st.note = false;
    st.dialogue = false;
    st.titlePage = false;
  }
  if (ctx.titleAllowed && TITLE_KEY.test(content)) st.titlePage = true;
  if (st.titlePage) return raw(content);
  if (st.boneyard) {
    if (content.includes('*/')) st.boneyard = false;
    return raw(content);
  }
  if (st.note) {
    if (content.includes(']]')) st.note = false;
    return raw(content);
  }
  const ws = leadingSpace(content);
  const t = content.slice(ws.length);
  if (t.startsWith('/*') && !t.includes('*/', 2)) {
    st.boneyard = true;
    return raw(content);
  }
  if (t.startsWith('[[') && !t.includes(']]', 2)) {
    st.note = true;
    return raw(content);
  }
  if (content === '  ') return plain(st.dialogue ? 'dialogue' : 'action', content);
  const visible = trimStart(stripInlineNotes(content));
  if (visible === '') return raw(content);

  if (st.dialogue) {
    const v = trimEnd(visible);
    return plain(v.startsWith('(') && v.endsWith(')') ? 'parenthetical' : 'dialogue', content);
  }

  let read: Read;
  if (t.startsWith('!')) read = forcedRead('action', ws + t.slice(1));
  else if (t.startsWith('#') || t.startsWith('=')) read = raw(content);
  else if (t.startsWith('>')) {
    const te = trimEnd(t);
    read = te.length >= 2 && te.endsWith('<') ? forcedRead('centred', te.slice(1, -1)) : forcedRead('transition', ws + t.slice(1));
  } else if (FORCED_SCENE.test(t)) read = forcedRead('scene', ws + t.slice(1));
  else if (t.startsWith('@')) read = forcedRead('character', ws + t.slice(1));
  else if (t.startsWith('~')) read = plain('dialogue', content);
  else if (ctx.blankBefore && ctx.blankAfter && SCENE_PREFIX.test(visible)) read = plain('scene', content);
  else if (ctx.blankBefore && ctx.blankAfter && capitals(visible) && trimEnd(visible).endsWith('TO:'))
    read = plain('transition', content);
  else if (ctx.blankBefore && !ctx.blankAfter && isCharacterName(visible)) read = plain('character', content);
  else read = plain('action', content);
  st.dialogue = read.type === 'character';
  return read;
}

const newState = (): ReadState => ({ boneyard: false, note: false, dialogue: false, titlePage: false });

export interface ParseOptions {
  /**
   * Whether the text may open with a title-page block (default true, as a file does). False reads
   * the text as it sits in the middle of a file, after a blank line, where a `Title:` line is text.
   */
  titlePage?: boolean;
}

/** Lines (with their exact source) and the gaps between them. */
export function parseFountain(text: string): Script {
  return parseText(text, true);
}

/** As parseFountain, for text that sits in the middle of a file (after a title page): no title page is read. */
export function parseFountainMidFile(text: string): Script {
  return parseText(text, false);
}

function parseText(text: string, titlePage: boolean): Script {
  let body = text;
  let lead = '';
  if (body.startsWith(BOM)) {
    lead = BOM;
    body = body.slice(1);
  }
  const sources: string[] = [];
  const gaps: string[] = [lead];
  let from = 0;
  const take = (content: string, ending: string) => {
    if (isBlankLine(content)) gaps[gaps.length - 1] += content + ending;
    else {
      sources.push(content);
      gaps.push(ending);
    }
  };
  for (const m of body.matchAll(EOL)) {
    take(body.slice(from, m.index), m[0]);
    from = m.index + m[0].length;
  }
  take(body.slice(from), '');

  const st = newState();
  const n = sources.length;
  const lines = sources.map((source, i): ScriptLine => {
    const r = readLine(source, contextAt(gaps, n, i, titlePage), st);
    return r.forced ? { type: r.type, text: r.text, source, forced: true } : { type: r.type, text: r.text, source };
  });
  return { lines, gaps };
}

/**
 * True when the script's last line leaves a boneyard comment open (`/*` with no `*\/`): the parser
 * reads on inside it. `titlePage: false` judges the text as it sits in the middle of a file.
 */
export function endsInOpenBoneyard(script: Script, options: ParseOptions = {}): boolean {
  const st = newState();
  const n = script.lines.length;
  script.lines.forEach((l, i) => readLine(l.source ?? l.text, contextAt(script.gaps, n, i, options.titlePage ?? true), st));
  return st.boneyard;
}

/**
 * The script as it is printed: a note opened in the middle of a line (`[[` with no `]]` after it)
 * and closed on a later line of the same element is left out of every line it covers, as a note on
 * one line is (Task 7A review M10). A line wholly inside such a note prints nothing (it reads as
 * raw). A blank line ends it, as Fountain says. For printing only: the line count, the other types
 * and the saved text are unchanged, and a line that starts a note reads as one already.
 */
export function withoutSpanningNotes(script: Script): Script {
  let open = false;
  const lines = script.lines.map((l, i): ScriptLine => {
    if (i > 0 && lineEndings(script.gaps[i]!) >= 2) open = false;
    if (l.type === 'raw') return l;
    let text = l.text;
    if (open) {
      const close = text.indexOf(']]');
      if (close < 0) return { ...l, type: 'raw', text: '' };
      text = text.slice(close + 2);
      open = false;
    }
    // (complete notes, and inline comments, are left to lineRuns: only an opener with no closer counts)
    const at = text.replace(INLINE_NOTE, (m) => '\0'.repeat(m.length)).indexOf('[[');
    if (at >= 0) {
      text = text.slice(0, at);
      open = true;
    }
    return text === l.text ? l : { ...l, text };
  });
  return { ...script, lines };
}

/**
 * For each line, whether it is a Fountain page break: a raw line of three or more `=` that is not
 * inside a comment (`/*` … `*\/`), a note that runs over lines (`[[` … `]]`) or a title page, where
 * it is commented out like any other line (final review I2). The one rule the layout (page count,
 * PDF) and the FDX export share.
 */
export function pageBreaks(script: Script): boolean[] {
  const st = newState();
  const n = script.lines.length;
  return script.lines.map((l, i) => {
    const ctx = contextAt(script.gaps, n, i);
    const inside = swallowed(ctx, st);
    readLine(l.source ?? l.text, ctx, st);
    return !inside && l.type === 'raw' && /^={3,}$/.test(l.text.trim());
  });
}

/**
 * How many of the script's first lines are its title-page block (`Title:`, `Author:` ...): the
 * lines up to the first blank line, when the first line starts with a title-page key and the file
 * has nothing before it. 0 when there is no title page.
 */
export function titlePageLines(script: Script): number {
  const first = script.lines[0];
  if (!first?.source || !TITLE_KEY.test(first.source) || (script.gaps[0] !== '' && script.gaps[0] !== BOM)) return 0;
  let n = 1;
  while (n < script.lines.length && lineEndings(script.gaps[n]!) < 2) n++;
  return n;
}

function contextAt(gaps: readonly string[], n: number, i: number, titlePage = true): LineContext {
  return {
    blankBefore: i === 0 || lineEndings(gaps[i]!) >= 2,
    blankAfter: i === n - 1 || lineEndings(gaps[i + 1]!) >= 2,
    titleAllowed: titlePage && i === 0 && (gaps[0] === '' || gaps[0] === BOM),
  };
}

/** The file's first line ending, for new lines; `\n` when it has none. */
export function lineEnding(script: Script): string {
  for (const g of script.gaps) {
    const m = HAS_EOL.exec(g);
    if (m) return m[0];
  }
  return '\n';
}

/**
 * The line with new text: same type, its forcing mark kept, its source dropped. The text is one
 * line: a line break in it throws (split pasted text into lines first, with splitLine/insertLine).
 */
export function editText(line: ScriptLine, text: string): ScriptLine {
  if (HAS_EOL.test(text)) throw new RangeError('A script line cannot hold a line break; split it into lines.');
  return line.forced ? { type: line.type, text, forced: true } : { type: line.type, text };
}

/** The line's text written with its type's forcing mark, or null for a type that has none. */
function markedForm(type: LineType, text: string): string | null {
  if (type === 'centred') return `>${text}<`;
  const mark = MARKS[type];
  if (!mark) return null;
  const ws = leadingSpace(text);
  return ws + mark + text.slice(ws.length);
}

/**
 * What to write for a line in its context, or null when its (blank) text cannot be written as a
 * line. The candidates are its source, its bare text and its marked form (marked first for a forced
 * or centred line), then the text forced as action. The first that reads back here as the same type
 * and text wins; else the first that keeps the text and is printed; else the first that keeps the
 * text. A leading character of the text is never read as a mark and a mark never becomes text.
 */
function chooseForm(line: ScriptLine, ctx: LineContext, st: ReadState, atFileStart: boolean): string | null {
  const { type, text } = line;
  // A raw line's text is its bytes: written exactly as they are, re-read for what they say (ruling N1/N2).
  // (Not a text that starts with a byte order mark at the very start of the file: that would be read as one.)
  if (type === 'raw' && !(atFileStart && text.startsWith(BOM))) return isBlankLine(text) ? null : text;
  // Inside a boneyard, a note or a title page the line is swallowed: it keeps its exact bytes, mark
  // included, so closing the construct gives it back its type (ruling N1).
  // A line with no bytes of its own yet is written as it would be outside the construct.
  if (swallowed(ctx, st)) {
    if (line.source !== undefined && readsAsText(line.source, line)) return line.source;
    return chooseForm(line, ctx, { ...st, boneyard: false, note: false, titlePage: false }, atFileStart);
  }
  const candidates: string[] = [];
  if (line.source !== undefined) candidates.push(line.source);
  const marked = markedForm(type, text);
  if (marked !== null && (line.forced || type === 'centred')) candidates.push(marked, text);
  else candidates.push(text, ...(marked !== null ? [marked] : []));
  candidates.push(markedForm('action', text)!);
  const reads = candidates
    // a byte order mark at the very start of the file is read as one, not as text
    .filter((c) => !isBlankLine(c) && !(atFileStart && c.startsWith(BOM)))
    .map((c) => ({ c, r: readLine(c, ctx, { ...st }) }));
  const first = (ok: (r: Read) => boolean) => reads.find(({ r }) => ok(r))?.c;
  return (
    first((r) => r.type === type && r.text === text) ??
    (type !== 'raw' ? first((r) => r.text === text && r.type !== 'raw') : undefined) ??
    first((r) => r.text === text) ??
    (isBlankLine(text) ? null : text)
  );
}

/** Whether the next line is read inside a boneyard, a note or a title page, whatever it holds. */
function swallowed(ctx: LineContext, st: ReadState): boolean {
  if (ctx.blankBefore) return st.boneyard;
  return st.boneyard || st.note || st.titlePage;
}

/** Whether `source` still spells the line's text (read on its own, in a dialogue block for dialogue). */
function readsAsText(source: string, line: ScriptLine): boolean {
  const st = newState();
  st.dialogue = line.type === 'dialogue' || line.type === 'parenthetical';
  return readLine(source, { blankBefore: false, blankAfter: false, titleAllowed: false }, st).text === line.text;
}

function normalisedGaps(script: Script): string[] {
  const n = script.lines.length;
  const ending = lineEnding(script);
  return Array.from({ length: n + 1 }, (_, i) => {
    let g = script.gaps[i] ?? (i === 0 || i === n ? '' : ending);
    if (i > 0 && i < n && !HAS_EOL.test(g)) g = ending + g;
    // spaces after the last line ending would join the next line's text: they end a blank line of their own
    if (i < n && /(?:^|[\r\n])[ \t]+$/.test(g)) g += ending;
    return g;
  });
}

/**
 * The bytes of each line, in its real context. A line with empty or blank text (other than two
 * spaces) writes only that text, so it is not a line on reload; a blank-text line that would need
 * bytes to read back as itself becomes such a line too, and the pass runs again with it gone.
 */
function render(script: Script): { gaps: string[]; outs: string[] } {
  const { lines } = script;
  const normal = normalisedGaps(script);
  const vanish = lines.map((l) => isBlankLine(l.text) && (l.source === undefined || isBlankLine(l.source)));
  for (;;) {
    const gaps = keptApart(normal, lines, vanish);
    const outs = lines.map((l) => l.text);
    const kept: number[] = [];
    const effective = [gaps[0]!];
    lines.forEach((l, i) => {
      if (vanish[i]) effective[effective.length - 1] += l.text + gaps[i + 1]!;
      else {
        kept.push(i);
        effective.push(gaps[i + 1]!);
      }
    });
    const st = newState();
    let again = false;
    kept.forEach((i, k) => {
      if (again) return;
      const ctx = contextAt(effective, kept.length, k);
      const out = chooseForm(lines[i]!, ctx, st, k === 0 && effective[0] === '');
      if (out === null) {
        vanish[i] = true;
        again = true;
        return;
      }
      outs[i] = out;
      readLine(out, ctx, st);
    });
    if (!again) return { gaps, outs };
  }
}

/**
 * Gaps with every line that writes nothing still a line ending apart from the next: a `\r` gap
 * before such a line and a `\n` gap after it would otherwise read as one `\r\n` (review M-c).
 */
function keptApart(gaps: readonly string[], lines: readonly ScriptLine[], vanish: readonly boolean[]): string[] {
  const out = [...gaps];
  vanish.forEach((v, i) => {
    if (v && lines[i]!.text === '' && out[i]!.endsWith('\r') && out[i + 1]!.startsWith('\n')) out[i] += '\n';
  });
  return out;
}

const joined = ({ gaps, outs }: { gaps: string[]; outs: string[] }) =>
  outs.reduce((acc, o, i) => acc + o + gaps[i + 1]!, gaps[0]!);

/**
 * The text of the script. The contract: every non-blank line's `text` reads back exactly, in order,
 * except that a raw line's text is its bytes (a swallowed line's forcing mark shows in its raw text);
 * a line keeps its type where Fountain can spell it there. A line is written as its `source` when
 * that reads back as the same type and text in its place; otherwise (edited, or moved into a new
 * context by an edit next to it) from its type and text, so the only bytes that change outside an
 * edited line are forcing marks (and, for centred text, the spaces outside its marks).
 */
export function serialiseFountain(script: Script): string {
  if (script.lines.length === 0) return script.gaps[0] ?? '';
  return joined(render(script));
}

/**
 * The script exactly as a reload reads it: parseFountain(serialiseFountain(script)), except that a
 * line with empty or blank text stays in place (it writes nothing, so the line being typed does not
 * vanish). The editor calls it after every edit, so a type an edit changes is shown at once.
 * settle(settle(s)) equals settle(s), and serialiseFountain(settle(s)) equals serialiseFountain(s).
 */
export function settle(script: Script): Script {
  const rendered = render(script);
  const parsed = parseFountain(joined(rendered));
  const writes = rendered.outs.map((o) => !isBlankLine(o));
  if (parsed.lines.length !== writes.filter(Boolean).length) return parsed; // a text held a line break
  let j = 0;
  const kept = ({ source: _source, ...l }: ScriptLine): ScriptLine => l; // writes nothing: no source of its own
  return { lines: script.lines.map((l, i) => (writes[i] ? parsed.lines[j++]! : kept(l))), gaps: rendered.gaps };
}

/**
 * The script with `line` inserted at index `at`. `gap` goes between it and the line above (for
 * `at` 0, between it and the line below), so gaps[0] (a byte order mark, leading blank lines) stays first.
 */
export function insertLine(script: Script, at: number, line: ScriptLine, gap: string): Script {
  if (HAS_EOL.test(line.text)) throw new RangeError('A script line cannot hold a line break; split it into lines.');
  const lines = [...script.lines];
  const gaps = normalisedGaps(script);
  lines.splice(at, 0, line);
  gaps.splice(at === 0 ? 1 : at, 0, gap);
  return { lines, gaps };
}

/**
 * The script without line i. Of the gaps either side of a middle line the one with more line endings
 * stays (the one before on a tie), so deleting the last line of an element never glues the next
 * element onto it (review N3). The first and last gaps are never dropped.
 */
export function deleteLine(script: Script, i: number): Script {
  const n = script.lines.length;
  if (i < 0 || i >= n) return script;
  const lines = script.lines.filter((_, j) => j !== i);
  const gaps = normalisedGaps(script);
  if (n === 1) gaps.splice(0, 2, gaps[0]! + gaps[1]!);
  else if (i === n - 1) gaps.splice(i, 1);
  else if (i > 0 && lineEndings(gaps[i + 1]!) > lineEndings(gaps[i]!)) gaps.splice(i, 1);
  else gaps.splice(i + 1, 1);
  return { lines, gaps };
}

/**
 * The script with one blank line taken out of the gap before line i (Backspace at the start of a
 * line with blank lines above it, review N5): the last blank line and its line ending go. For line
 * 0 the blank lines before the first line count. Unchanged when that gap holds no blank line.
 */
export function removeBlankLine(script: Script, i: number): Script {
  const n = script.lines.length;
  if (i < 0 || i > n) return script;
  const gaps = normalisedGaps(script);
  const gap = gaps[i]!;
  const minimum = i === 0 ? 0 : 1; // after a line, the gap keeps that line's own ending
  if (lineEndings(gap) <= minimum) return script;
  gaps[i] = gap.replace(/[ \t]*(?:\r\n|\r|\n)$/, '');
  if (lineEndings(gaps[i]!) === lineEndings(gap)) return script; // trailing spaces after the last ending: not a blank line of its own
  return { lines: script.lines, gaps };
}

/**
 * Line i joined with the line after it (Backspace at the start of line i+1): line i's type, both
 * texts. Only for lines with no blank line between them: otherwise the script is returned
 * unchanged, and removeBlankLine takes the blank lines out one at a time (review N5).
 */
export function joinLines(script: Script, i: number): Script {
  const a = script.lines[i];
  const b = script.lines[i + 1];
  if (!a || !b) return script;
  if (lineEndings(script.gaps[i + 1] ?? '') > 1) return script;
  const lines = [...script.lines];
  lines.splice(i, 2, editText(a, a.text + b.text));
  const gaps = normalisedGaps(script);
  gaps.splice(i + 1, 1);
  return { lines, gaps };
}

/**
 * Line i split at `offset` (Enter or Shift+Enter in the middle of it): the first part keeps the line,
 * the rest becomes a new line of `type` after `gap` (newLineGap for Enter, lineEnding for Shift+Enter).
 * At offset 0 an empty line of `type` goes above instead, `gap` between them, and the line is untouched.
 */
export function splitLine(script: Script, i: number, offset: number, type: LineType, gap: string): Script {
  const line = script.lines[i];
  if (!line) return script;
  if (offset <= 0) {
    // Enter at the start: an empty line of `type` above; the line, its type and bytes untouched (review N4).
    const lines = [...script.lines];
    lines.splice(i, 0, { type, text: '' });
    const gaps = normalisedGaps(script);
    gaps.splice(i + 1, 0, gap);
    return { lines, gaps };
  }
  const lines = [...script.lines];
  lines.splice(i, 1, editText(line, line.text.slice(0, offset)), { type, text: line.text.slice(offset) });
  const gaps = normalisedGaps(script);
  gaps.splice(i + 1, 0, gap);
  return { lines, gaps };
}

/**
 * Emphasis runs of a piece of text (F18): `*italic*`, `**bold**`, `***bold italic***`, `_underline_`,
 * nested. `\*` and `\_` are literal; a mark with nothing to close it, or nothing inside, is literal.
 * Inline notes and boneyard are left out (they are not printed).
 */
export function emphasisRuns(text: string): EmphasisRun[] {
  type Token = { delim: string } | { text: string };
  const s = stripInlineNotes(text);
  const tokens: Token[] = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i]!;
    if (c === '\\' && (s[i + 1] === '*' || s[i + 1] === '_')) {
      tokens.push({ text: s[i + 1]! });
      i += 2;
    } else if (c === '*') {
      let k = 1;
      while (s[i + k] === '*') k++;
      tokens.push(k <= 3 ? { delim: '*'.repeat(k) } : { text: '*'.repeat(k) });
      i += k;
    } else if (c === '_') {
      tokens.push({ delim: '_' });
      i++;
    } else {
      let j = i + 1;
      while (j < s.length && s[j] !== '\\' && s[j] !== '*' && s[j] !== '_') j++;
      tokens.push({ text: s.slice(i, j) });
      i = j;
    }
  }

  const closes = new Map<number, number>(); // opener index -> closer index
  const closers = new Set<number>();
  const open: number[] = [];
  tokens.forEach((tok, i) => {
    if (!('delim' in tok)) return;
    let p = open.length - 1;
    while (p >= 0 && (tokens[open[p]!] as { delim: string }).delim !== tok.delim) p--;
    if (p >= 0 && open[p]! !== i - 1) {
      closes.set(open[p]!, i);
      closers.add(i);
      open.length = p;
    } else open.push(i);
  });

  const runs: EmphasisRun[] = [];
  const active = { italic: 0, bold: 0, underline: 0 };
  const styleOf = (delim: string) =>
    delim === '_' ? ['underline'] : delim === '*' ? ['italic'] : delim === '**' ? ['bold'] : ['bold', 'italic'];
  const emit = (t: string) => {
    if (!t) return;
    const run: EmphasisRun = { text: t };
    if (active.italic) run.italic = true;
    if (active.bold) run.bold = true;
    if (active.underline) run.underline = true;
    const last = runs[runs.length - 1];
    if (last && last.italic === run.italic && last.bold === run.bold && last.underline === run.underline) last.text += t;
    else runs.push(run);
  };
  tokens.forEach((tok, i) => {
    if ('text' in tok) return emit(tok.text);
    const step = closes.has(i) ? 1 : closers.has(i) ? -1 : 0;
    if (step === 0) return emit(tok.delim);
    for (const k of styleOf(tok.delim)) active[k as keyof typeof active] += step;
  });
  return runs;
}

/**
 * The printed runs of a line: no forcing marks, lyric `~`, dual-dialogue `^`, inline notes or
 * emphasis marks; leading spaces kept only in action, trailing spaces dropped. A raw line is its text.
 */
export function lineRuns(line: ScriptLine): EmphasisRun[] {
  if (line.type === 'raw') return line.text ? [{ text: line.text }] : [];
  let t = stripInlineNotes(line.text);
  if (line.type !== 'action') t = trimStart(t);
  if (line.type === 'dialogue' && t.startsWith('~')) t = t.slice(1);
  if (line.type === 'character') t = withoutCaret(t);
  return emphasisRuns(trimEnd(t));
}

/** Text without forcing marks or emphasis characters (see lineRuns). */
export function plainText(line: ScriptLine): string {
  return lineRuns(line)
    .map((r) => r.text)
    .join('');
}
