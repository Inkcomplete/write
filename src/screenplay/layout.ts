// The layout engine (step 5, Task 5): typed lines → pages of placed rows. Pure and deterministic.
// The PDF export prints exactly these pages, and the page counts on screen are read from them, so
// the two always agree. It never changes text: a line's placed rows, with the whitespace dropped at
// the wrap points put back, are its printed text (printedRuns).
//
// Rules (source in brackets: brief = task-5-brief.md, PF = preflight ruling, own = this module's choice):
// - 55 rows per page [brief, D9]; every Page has exactly 55 entries, null = blank row [brief]. Pages
//   are numbered from 1; a title page is the PDF's business [PF §B 5→6].
// - Columns from the left text edge, widths in characters [brief]: scene heading and action 0, 61
//   wide; character 22 (39 wide: to the right edge [own]); parenthetical 16, 25 wide; dialogue 11,
//   35 wide; transition right-aligned to column 61; centred centred in 61 (left over space halved,
//   rounded down [own]). Widths count Unicode code points; a tab counts as one [own].
// - Word wrap at spaces and tabs; the spaces at a wrap point are dropped; a word longer than the
//   width is broken at the width [brief]. Leading spaces of an action line are kept [parser's
//   lineRuns]. A line that prints nothing (a two-space line) is a blank row between printed rows
//   of its own element, and takes no space at the end of an element or on its own [own].
// - What is printed of a line: lineRuns (no forcing marks, lyric ~, dual-dialogue ^, inline notes or
//   boneyard, emphasis marks) [PF F15, F16, F18], and no scene number `#12#` [PF F28]. Raw lines take
//   no space [brief, D2]: notes, boneyard, sections, synopses, page breaks `===` and the title page.
//   A page break is honoured as a forced page break [ruling 5-a]: the next printed element starts a
//   new page (nothing happens at the top of a page, a break with nothing after it adds no page, and a break right after
//   a scene heading, or a name with nothing under it, is not made: those stay with what follows).
// - Element = consecutive printed lines of one type with no blank line between them; a dialogue
//   block (character, then its parentheticals and dialogue) is one element [PF F17]. Raw lines
//   between two printed lines are skipped: a blank line anywhere between them separates them [own].
// - Blank rows: one before every element, two before a scene heading, none at the top of a page
//   [brief]. Each scene file runs on from the last (no forced page break between scenes) [brief].
// - A scene heading is never the last line of a page: it goes over unless it fits with the smallest
//   part of what follows that may stand on the page [brief]. A character name with nothing printed
//   under it is kept with what follows the same way [own, from the brief's character-name rule].
// - A dialogue block is never split after its name alone (a name is never last on a page), and
//   never with fewer than two rows of its speech on either side [brief: "never a single line of a
//   dialogue block alone on either side", read as rows of speech]. A split ends the page with
//   `(MORE)` at the character column and starts the next with `NAME (CONT'D)` [brief], where NAME is
//   the character line as printed, extensions such as (V.O.) included, and (CONT'D) is not added to a
//   name that already ends with it [own]. A split never leaves a parenthetical as the last row before
//   (MORE) [own: it belongs to the dialogue after it]. A block with no character (a lyric on its own)
//   splits with neither [own].
// - An action, transition or centred element splits between any two rows [own: the brief gives no
//   rule for them].
// - Anything that cannot keep these rules even on an empty page (a heading longer than a page, a
//   speech of parentheticals only) is split where the page ends [own: layout always finishes].
import { lineRuns, pageBreaks, trailingSpaceAt, withoutSpanningNotes, type EmphasisRun, type LineType, type Script, type ScriptLine } from './fountain';

export const ROWS_PER_PAGE = 55;
export const PAGE_WIDTH = 61;
export const MORE = '(MORE)';
export const CONTD = " (CONT'D)";

type Printed = Exclude<LineType, 'raw'>;

/** Column and width of each printed type, in characters from the left text edge. */
export const COLUMNS: Record<Printed, { col: number; width: number }> = {
  scene: { col: 0, width: PAGE_WIDTH },
  action: { col: 0, width: PAGE_WIDTH },
  character: { col: 22, width: PAGE_WIDTH - 22 },
  parenthetical: { col: 16, width: 25 },
  dialogue: { col: 11, width: 35 },
  transition: { col: 0, width: PAGE_WIDTH },
  centred: { col: 0, width: PAGE_WIDTH },
};

export interface PlacedLine {
  /** The row's text, as printed. */
  text: string;
  type: LineType;
  /** Column of the first character, from the left text edge. */
  col: number;
  /** Scene headings are bold. */
  bold?: boolean;
  /** Only when some of the row is emphasised: the row's text in runs (their texts join to `text`). */
  runs?: EmphasisRun[];
  /** Where the text comes from: the index of the script (scene file) and of its line. Absent for `added`. */
  from?: { script: number; line: number };
  /** A row the layout adds: `(MORE)` at the end of a page, `NAME (CONT'D)` at the top of the next. */
  added?: 'more' | 'contd';
}

export interface Page {
  number: number;
  /** Exactly ROWS_PER_PAGE rows; null = blank row. */
  lines: (PlacedLine | null)[];
}

export interface Layout {
  pages: Page[];
  /** For each script: the page of its first printed row (where it starts, if it prints nothing). */
  pageOfScene: number[];
  /** For each script: the rows it takes, from its first blank row before its first element to where the next starts. */
  rowsOfScene: number[];
}

/** One wrapped row of a line, before it is placed. */
export interface Row {
  text: string;
  runs: EmphasisRun[];
}

const SCENE_NUMBER = /#[\p{L}\p{N}.-]+#$/u;

/** The runs of a line that are printed (see the rules above). Empty for a raw line. */
export function printedRuns(line: ScriptLine): EmphasisRun[] {
  if (line.type === 'raw') return [];
  // Printed composed (NFC): "e" plus a combining accent, as macOS and some files store "é", is the one
  // letter the typeface has, and one column wide. Only the printed copy: the saved text is never changed.
  const runs = lineRuns(line).map((r) => ({ ...r, text: r.text.normalize('NFC') }));
  if (line.type !== 'scene') return runs;
  const text = runs.map((r) => r.text).join('');
  const m = SCENE_NUMBER.exec(text);
  // the number and the spaces before it (found with a loop: see trailingSpaceAt)
  return m ? dropEnd(runs, [...text.slice(trailingSpaceAt(text.slice(0, m.index)))].length) : runs;
}

/** The runs without their last `n` code points. */
function dropEnd(runs: EmphasisRun[], n: number): EmphasisRun[] {
  const out = runs.map((r) => ({ ...r }));
  while (n > 0 && out.length) {
    const last = out[out.length - 1]!;
    const cps = [...last.text];
    if (cps.length <= n) {
      n -= cps.length;
      out.pop();
    } else {
      last.text = cps.slice(0, cps.length - n).join('');
      n = 0;
    }
  }
  return out;
}

const isSpace = (c: string | undefined) => c === ' ' || c === '\t';

/** The runs wrapped into rows of at most `width` code points (see the rules above). Empty text is one empty row. */
export function wrapRows(runs: readonly EmphasisRun[], width: number): Row[] {
  const chars: string[] = [];
  const runOf: number[] = [];
  runs.forEach((r, k) => {
    for (const c of r.text) {
      chars.push(c);
      runOf.push(k);
    }
  });
  const n = chars.length;
  if (n === 0) return [{ text: '', runs: [] }];
  const ranges: [number, number][] = [];
  let i = 0;
  while (i < n) {
    if (ranges.length > 0) {
      while (i < n && isSpace(chars[i])) i++;
      if (i >= n) break;
    }
    if (n - i <= width) {
      ranges.push([i, n]);
      break;
    }
    let end = -1;
    let next = -1;
    for (let q = i + width; q > i; q--) {
      if (!isSpace(chars[q])) continue;
      let e = q;
      while (e > i && isSpace(chars[e - 1])) e--;
      if (e > i) {
        end = e;
        next = q;
      }
      break;
    }
    if (end < 0) {
      end = i + width;
      next = end;
    }
    ranges.push([i, end]);
    i = next;
  }
  return ranges.map(([a, b]) => {
    const rowRuns: EmphasisRun[] = [];
    for (let j = a; j < b; ) {
      let k = j;
      while (k < b && runOf[k] === runOf[j]) k++;
      const { text: _t, ...style } = runs[runOf[j]!]!;
      rowRuns.push({ text: chars.slice(j, k).join(''), ...style });
      j = k;
    }
    return { text: chars.slice(a, b).join(''), runs: rowRuns };
  });
}

/** A wrapped row ready to be placed: its type, its origin, or what the layout added. */
interface Item {
  row: Row;
  type: Printed;
  from?: { script: number; line: number };
  added?: 'more' | 'contd';
}

type Element = { breakBefore?: boolean } & (
  | { kind: 'plain'; script: number; type: Printed; items: Item[] }
  | { kind: 'block'; script: number; name: Item[]; nameRuns: EmphasisRun[] | null; body: Item[] }
);


const itemsOf = (line: ScriptLine, script: number, index: number): Item[] => {
  const type = line.type as Printed;
  return wrapRows(printedRuns(line), COLUMNS[type].width).map((row) => ({ row, type, from: { script, line: index } }));
};

const lineEndings = (s: string) => s.match(/\r\n|\r|\n/g)?.length ?? 0;

/** The elements of the scripts, in order (PF F17). */
function elementsOf(scripts: readonly Script[]): Element[] {
  const out: Element[] = [];
  let breakNext = false; // a page break seen, for the next element (of this or a later scene file)
  scripts.forEach((parsed, s) => {
    const script = withoutSpanningNotes(parsed);
    let current: Element | null = null;
    let blank = true; // a blank line since the last printed line (or the start of the file)
    const breaks = pageBreaks(script);
    script.lines.forEach((line, i) => {
      if (i > 0 && lineEndings(script.gaps[i] ?? '') >= 2) blank = true;
      if (breaks[i]) {
        breakNext = true;
        current = null;
        blank = true;
        return;
      }
      if (line.type === 'raw') return;
      const items = itemsOf(line, s, i);
      const t = line.type;
      const empty = items.length === 1 && items[0]!.row.text === '';
      if (current && !blank && current.kind === 'block' && (t === 'dialogue' || t === 'parenthetical')) current.body.push(...items);
      else if (current && !blank && current.kind === 'plain' && current.type === t) current.items.push(...items);
      else if (empty) return; // prints nothing and starts nothing: no space, as a raw line
      else {
        if (t === 'character') current = { kind: 'block', script: s, name: items, nameRuns: printedRuns(line), body: [] };
        else if (t === 'dialogue' || t === 'parenthetical') current = { kind: 'block', script: s, name: [], nameRuns: null, body: items };
        else current = { kind: 'plain', script: s, type: t, items };
        if (breakNext) current.breakBefore = true;
        breakNext = false;
        out.push(current);
      }
      blank = false;
    });
  });
  // a line that prints nothing is a blank row only between printed rows of its element
  const trim = (items: Item[]) => {
    while (items.length > 0 && items[items.length - 1]!.row.text === '') items.pop();
  };
  for (const e of out) trim(e.kind === 'plain' ? e.items : e.body);
  // a heading (or a name with nothing under it) is never left last on a page: a break after it is not made
  out.forEach((e, j) => {
    if (e.breakBefore && j > 0 && keepsWithNext(out[j - 1]!)) delete e.breakBefore;
  });
  return out;
}

const spacing = (e: Element) => (e.kind === 'plain' && e.type === 'scene' ? 2 : 1);
const sizeOf = (e: Element) => (e.kind === 'plain' ? e.items.length : e.name.length + e.body.length);
/** Kept with what follows: a scene heading, or a character name with nothing printed under it. */
const keepsWithNext = (e: Element) => (e.kind === 'plain' ? e.type === 'scene' : e.body.length === 0);
const hasName = (e: Element & { kind: 'block' }) => e.nameRuns !== null;

/** Whether a dialogue block may be split after `k` rows of its speech. */
function canSplitAt(e: Element & { kind: 'block' }, k: number): boolean {
  return k >= 2 && e.body.length - k >= 2 && e.body[k - 1]!.type !== 'parenthetical';
}

/** Rows a split after `k` rows of speech takes on the first page: name, speech, (MORE). */
const splitCost = (e: Element & { kind: 'block' }, k: number) => e.name.length + k + (hasName(e) ? 1 : 0);

/** The rows of the smallest first part of each element that may stand at the foot of a page (keep-with-next included). */
function smallestFirstParts(elements: readonly Element[]): number[] {
  const min = new Array<number>(elements.length).fill(0);
  for (let j = elements.length - 1; j >= 0; j--) {
    const e = elements[j]!;
    const following = elements[j + 1];
    const next = following && !following.breakBefore ? spacing(following) + min[j + 1]! : 0;
    if (keepsWithNext(e)) min[j] = sizeOf(e) + next;
    else if (e.kind === 'plain') min[j] = 1;
    else {
      let k = 2;
      while (k <= e.body.length - 2 && !canSplitAt(e, k)) k++;
      min[j] = k <= e.body.length - 2 ? splitCost(e, k) : sizeOf(e);
    }
  }
  return min;
}

const COL_OF = (type: Printed, text: string): number => {
  if (type === 'transition') return Math.max(0, PAGE_WIDTH - [...text].length);
  if (type === 'centred') return Math.max(0, Math.floor((PAGE_WIDTH - [...text].length) / 2));
  return COLUMNS[type].col;
};

function placed(item: Item): PlacedLine | null {
  const { row, type } = item;
  if (row.text === '' && !item.added) return null;
  const line: PlacedLine = { text: row.text, type, col: COL_OF(type, row.text) };
  if (type === 'scene') line.bold = true;
  if (row.runs.some((r) => r.italic || r.bold || r.underline)) line.runs = row.runs;
  if (item.from) line.from = item.from;
  if (item.added) line.added = item.added;
  return line;
}

const moreItem = (): Item => ({ row: { text: MORE, runs: [{ text: MORE }] }, type: 'character', added: 'more' });

function contdItems(nameRuns: EmphasisRun[]): Item[] {
  const name = nameRuns.map((r) => r.text).join('');
  const runs = /\(CONT'D\)$/i.test(name) ? nameRuns : [...nameRuns, { text: CONTD }];
  return wrapRows(runs, COLUMNS.character.width).map((row) => ({ row, type: 'character', added: 'contd' }));
}

/** Lays out the scripts (one per scene file, in book order) on pages. */
export function layoutScript(scripts: readonly Script[]): Layout {
  const elements = elementsOf(scripts);
  const minFirst = smallestFirstParts(elements);
  const pages: Page[] = [];
  let rows: (PlacedLine | null)[] = [];
  const pageOfScene = new Array<number>(scripts.length).fill(0);
  const startOf = new Array<number>(scripts.length).fill(-1);

  const position = () => pages.length * ROWS_PER_PAGE + rows.length;
  const newPage = () => {
    while (rows.length < ROWS_PER_PAGE) rows.push(null);
    pages.push({ number: pages.length + 1, lines: rows });
    rows = [];
  };
  const blank = (n: number) => {
    for (let i = 0; i < n; i++) rows.push(null);
  };
  const put = (items: readonly Item[]) => {
    for (const item of items) {
      if (rows.length >= ROWS_PER_PAGE) newPage();
      const line = placed(item);
      if (line?.from && pageOfScene[line.from.script] === 0) pageOfScene[line.from.script] = pages.length + 1;
      rows.push(line);
    }
  };
  /** Marks scripts up to `s` as started here (scripts with no elements start where the next one does). */
  let started = 0;
  const startScripts = (upTo: number) => {
    for (; started <= upTo; started++) startOf[started] = position();
  };

  elements.forEach((first, j) => {
    if (first.breakBefore && rows.length > 0) newPage();
    startScripts(first.script);
    const next = elements[j + 1];
    let e: Element = first;
    for (;;) {
      if (rows.length >= ROWS_PER_PAGE) newPage();
      const atTop = rows.length === 0;
      const s = atTop ? 0 : spacing(e);
      const room = ROWS_PER_PAGE - rows.length;
      const all = e.kind === 'plain' ? e.items : [...e.name, ...e.body];
      if (keepsWithNext(e)) {
        const need = s + all.length + (next && !next.breakBefore ? spacing(next) + minFirst[j + 1]! : 0);
        if (need <= room || atTop) {
          blank(s);
          put(all); // a heading longer than a page runs over: put starts new pages
          break;
        }
        newPage();
        continue;
      }
      if (s + all.length <= room) {
        blank(s);
        put(all);
        break;
      }
      if (e.kind === 'plain') {
        const fit = room - s;
        if (fit >= 1) {
          blank(s);
          put(e.items.slice(0, fit));
          e = { ...e, items: e.items.slice(fit) };
        }
        newPage();
        continue;
      }
      // a dialogue block that does not fit whole
      let k = Math.min(e.body.length - 2, room - s - e.name.length - (hasName(e) ? 1 : 0));
      while (k >= 2 && !canSplitAt(e, k)) k--;
      if (k < 2 && atTop) {
        // no split keeps the rules even on an empty page: split where the page ends
        k = Math.max(1, Math.min(e.body.length - 1, room - e.name.length - (hasName(e) ? 1 : 0)));
        if (e.name.length + k + (hasName(e) ? 1 : 0) > room) {
          put(all); // a name longer than a page: runs over
          break;
        }
      }
      if (k < 1 || (k < 2 && !atTop)) {
        newPage();
        continue;
      }
      blank(s);
      put([...e.name, ...e.body.slice(0, k), ...(hasName(e) ? [moreItem()] : [])]);
      newPage();
      e = { ...e, name: hasName(e) ? contdItems(e.nameRuns!) : [], body: e.body.slice(k) };
    }
  });
  startScripts(scripts.length - 1);
  const end = position();
  if (rows.length > 0 || pages.length === 0) newPage();

  for (let s = 0; s < scripts.length; s++) {
    if (pageOfScene[s] === 0) pageOfScene[s] = Math.min(Math.floor(startOf[s]! / ROWS_PER_PAGE) + 1, pages.length);
  }
  const rowsOfScene = startOf.map((start, s) => (s + 1 < scripts.length ? startOf[s + 1]! : end) - start);
  return { pages, pageOfScene, rowsOfScene };
}
