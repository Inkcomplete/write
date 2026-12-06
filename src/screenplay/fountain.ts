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
const TITLE_KEY = /^(?:title|credit|authors?|source|draft date|contact|copyright|notes|revision)[ \t]*:/i;
const SCENE_PREFIX = /^(?:int\.\/ext|int\/ext|int|ext|est|i\/e)[. ]/i;
const FORCED_SCENE = /^\.[\p{L}\p{N}]/u;
const INLINE_NOTE = /\[\[[\s\S]*?\]\]|\/\*[\s\S]*?\*\//g;
const MARKS: Partial<Record<LineType, string>> = { action: '!', scene: '.', character: '@', transition: '>' };

const leadingSpace = (s: string) => /^[ \t]*/.exec(s)![0];
const trimStart = (s: string) => s.replace(/^[ \t]+/, '');
const trimEnd = (s: string) => s.replace(/[ \t]+$/, '');
/** Empty or only spaces and tabs, but not the two spaces that keep a line inside dialogue or action. */
const isBlankLine = (s: string) => s !== '  ' && /^[ \t]*$/.test(s);
const lineEndings = (s: string) => s.match(EOL)?.length ?? 0;
const capitals = (s: string) => /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s);

function isCharacterName(visible: string): boolean {
  const open = visible.indexOf('(');
  const name = (open >= 0 ? visible.slice(0, open) : visible).replace(/[ \t]*\^?[ \t]*$/, '');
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

/** Lines (with their exact source) and the gaps between them. */
export function parseFountain(text: string): Script {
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
    const r = readLine(source, contextAt(gaps, n, i), st);
    return r.forced ? { type: r.type, text: r.text, source, forced: true } : { type: r.type, text: r.text, source };
  });
  return { lines, gaps };
}

function contextAt(gaps: readonly string[], n: number, i: number): LineContext {
  return {
    blankBefore: i === 0 || lineEndings(gaps[i]!) >= 2,
    blankAfter: i === n - 1 || lineEndings(gaps[i + 1]!) >= 2,
    titleAllowed: i === 0 && (gaps[0] === '' || gaps[0] === BOM),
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

/** The line with new text: same type, its forcing mark kept, its source dropped. */
export function editText(line: ScriptLine, text: string): ScriptLine {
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

/** The source still says what the line's text says (so an editor that forgot to clear it loses nothing). */
function sourceFits(line: ScriptLine): boolean {
  const s = line.source!;
  if (s === line.text) return true;
  if (line.type === 'centred') {
    const t = trimEnd(trimStart(s));
    return t.length >= 2 && t.startsWith('>') && t.endsWith('<') && t.slice(1, -1) === line.text;
  }
  const mark = MARKS[line.type];
  const ws = leadingSpace(s);
  return !!mark && s.startsWith(mark, ws.length) && ws + s.slice(ws.length + 1) === line.text;
}

/** What to write for an edited line: bare when that reads back as its type and text, else with its mark. */
function writeLine(line: ScriptLine, ctx: LineContext, st: ReadState): string {
  const { type, text } = line;
  if (type === 'raw' || (isBlankLine(text) && !line.forced)) return text;
  const marked = markedForm(type, text);
  const candidates: string[] = [];
  if (type === 'centred' || line.forced) {
    if (marked !== null) candidates.push(marked);
    if (type !== 'centred') candidates.push(text);
  } else {
    candidates.push(text);
    if (marked !== null) candidates.push(marked);
  }
  for (const c of candidates) {
    if (isBlankLine(c)) continue;
    const r = readLine(c, ctx, { ...st });
    if (r.type === type && r.text === text) return c;
  }
  return candidates[0]!;
}

/** The text of the script: each line's source where it has one, else its type and text with the marks Fountain needs. */
export function serialiseFountain(script: Script): string {
  const { lines } = script;
  const n = lines.length;
  if (n === 0) return script.gaps[0] ?? '';
  const ending = lineEnding(script);
  const gaps = Array.from({ length: n + 1 }, (_, i) => {
    const g = script.gaps[i] ?? (i === 0 || i === n ? '' : ending);
    return i > 0 && i < n && !HAS_EOL.test(g) ? ending + g : g;
  });
  const st = newState();
  let out = gaps[0]!;
  lines.forEach((line, i) => {
    const ctx = contextAt(gaps, n, i);
    const src = line.source !== undefined && sourceFits(line) ? line.source : writeLine(line, ctx, st);
    if (!isBlankLine(src)) readLine(src, ctx, st);
    out += src + gaps[i + 1]!;
  });
  return out;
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
  if (line.type === 'character') t = t.replace(/[ \t]*\^[ \t]*$/, '');
  return emphasisRuns(trimEnd(t));
}

/** Text without forcing marks or emphasis characters (see lineRuns). */
export function plainText(line: ScriptLine): string {
  return lineRuns(line)
    .map((r) => r.text)
    .join('');
}
