// The layout engine (step 5, Task 5): typed lines → pages of placed rows. One test (or table) per
// rule; the rules and where each comes from are listed at the top of layout.ts.
import { describe, expect, it } from 'vitest';
import { parseFountain, withoutSpanningNotes, type LineType } from './fountain';
import {
  CONTD,
  MORE,
  PAGE_WIDTH,
  ROWS_PER_PAGE,
  layoutScript,
  printedRuns,
  wrapRows,
  type Layout,
  type Page,
  type PlacedLine,
} from './layout';
import { generate, rng } from './testing/generate';

const lay = (...texts: string[]): Layout => layoutScript(texts.map(parseFountain));
/** The rows of a page as [type, col, text]; blank rows as null; trailing blank rows dropped. */
const rowsOf = (page: Page) => {
  const out = page.lines.map((l) => (l ? ([l.type, l.col, l.text] as const) : null));
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
};
const lastPrinted = (page: Page): PlacedLine | undefined => [...page.lines].reverse().find((l): l is PlacedLine => l !== null);
const firstPrinted = (page: Page): PlacedLine | undefined => page.lines.find((l): l is PlacedLine => l !== null);
/** `n` short action lines in one element (single line breaks): exactly n rows. */
const actionRows = (n: number) => Array.from({ length: n }, (_, i) => `Row ${i + 1}.`).join('\n');
/** One dialogue block: the name, then `n` short dialogue lines (one row each). */
const speech = (name: string, n: number) => [name, ...Array.from({ length: n }, (_, i) => `Line ${i + 1}.`)].join('\n');
const words = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');

// (Task 7A review M10) a note may run over lines of one element; none of it is printed
describe('a note that runs over lines', () => {
  it('is left out of every line it covers, and the text around it is printed', () => {
    const texts = lay('A [[note\ncontinues\nstill]] b.\n\nNext.').pages[0]!.lines.flatMap((l) => (l ? [l.text] : []));
    expect(texts.join('|')).not.toMatch(/note|continues|still|\[\[|\]\]/);
    expect(texts.join('|')).toContain('b.');
    expect(texts).toContain('Next.');
  });
  it('ends at a blank line', () => {
    const texts = lay('A [[open\n\nNext.').pages[0]!.lines.flatMap((l) => (l ? [l.text] : []));
    expect(texts).toContain('Next.');
  });
});

describe('page breaks (ruling 5-a)', () => {
  it('a === line ends the page: the next element starts a new page, with no blank row at its top', () => {
    const l = lay('One.\n\n===\n\nTwo.');
    expect(l.pages.map(rowsOf)).toEqual([[['action', 0, 'One.']], [['action', 0, 'Two.']]]);
  });
  it('four or more = count, and a break runs across scene files; one at the top of a page, or at the end, adds nothing', () => {
    expect(lay('One.\n\n====', 'Two.').pages).toHaveLength(2);
    expect(lay('===\n\nOne.').pages).toHaveLength(1);
    expect(lay('One.\n\n===').pages).toHaveLength(1);
    expect(lay(`${actionRows(55)}\n\n===\n\nTwo.`).pages).toHaveLength(2);
  });
  it('a page break after a scene heading is not made: the heading stays with what follows', () => {
    expect(lay('One.\n\nINT. A - DAY\n\n===\n\nTwo.').pages).toHaveLength(1);
  });
  it('a === inside a comment or a note that runs over lines is no page break (final review I2)', () => {
    expect(lay('INT. A - DAY\n\nAction one.\n\n/*\n===\n*/\n\nAction two.\n').pages).toHaveLength(1);
    expect(lay('One.\n\n[[\n===\n]]\n\nTwo.').pages).toHaveLength(1);
    expect(lay('One.\n\n/* old\n\n===\n\n*/\n\nTwo.').pages).toHaveLength(1);
    expect(lay('One.\n\n[[a note]]\n\n===\n\nTwo.').pages).toHaveLength(2);
  });
  it('pageOfScene follows the break', () => {
    expect(lay('One.\n\n===', 'Two.').pageOfScene).toEqual([1, 2]);
  });
});

describe('wrapRows: word wrap', () => {
  const table: [string, string, number, string[]][] = [
    ['short text stays on one row', 'Hello there.', 10, ['Hello', 'there.']],
    ['exactly the width fits', 'abcde fghij', 11, ['abcde fghij']],
    ['one over the width wraps at the space', 'abcde fghijk', 11, ['abcde', 'fghijk']],
    ['the spaces at a break are dropped', 'abc    def', 5, ['abc', 'def']],
    ['a word longer than the width is broken', 'abcdefghijkl', 5, ['abcde', 'fghij', 'kl']],
    ['a long word after a short one starts its own row', 'ab abcdefghij', 5, ['ab', 'abcde', 'fghij']],
    ['leading spaces of the first row are kept', '   abc def', 7, ['   abc', 'def']],
    ['empty text is one empty row', '', 5, ['']],
    ['characters, not code units: an emoji counts once', '😀😀😀 ab', 4, ['😀😀😀', 'ab']],
  ];
  it.each(table)('%s', (_name, text, width, rows) => {
    expect(wrapRows([{ text }], width).map((r) => r.text)).toEqual(rows);
  });

  it('carries emphasis runs through the break, split where the row ends', () => {
    const rows = wrapRows([{ text: 'one ' }, { text: 'two three', bold: true }, { text: ' four', italic: true }], 9);
    expect(rows).toEqual([
      { text: 'one two', runs: [{ text: 'one ' }, { text: 'two', bold: true }] },
      { text: 'three', runs: [{ text: 'three', bold: true }] },
      { text: 'four', runs: [{ text: 'four', italic: true }] },
    ]);
  });
});

describe('printedRuns: what of a line is printed', () => {
  const table: [string, string, number, string][] = [
    ['forcing marks go', '.forced heading\n\nAction.', 0, 'forced heading'],
    ['an inline note goes, the rest of the action stays (F16)', 'He [[a note]] waits.', 0, 'He  waits.'],
    ['an inline boneyard goes, the rest stays (F16)', 'He /* hidden */ waits.', 0, 'He  waits.'],
    ['a scene number is not printed (F28)', 'INT. HOUSE - DAY #12#\n\nAction.', 0, 'INT. HOUSE - DAY'],
    ['a lyric prints as dialogue without its ~ (F15)', 'BOB\n~Sing along', 1, 'Sing along'],
    ['dual dialogue prints as an ordinary character (F15)', 'BRICK ^\nHello.', 0, 'BRICK'],
    ['emphasis marks go', 'He is *very* **late**.', 0, 'He is very late.'],
  ];
  it.each(table)('%s', (_name, text, line, printed) => {
    expect(printedRuns(parseFountain(text).lines[line]!).map((r) => r.text).join('')).toBe(printed);
  });
});

describe('columns and widths per line type', () => {
  // [type, Fountain, line index, column of every row, width]
  const table: [LineType, string, number, number | 'right' | 'centre', number][] = [
    ['scene', `INT. ${words(30, 'HALL')}\n\nAction.`, 0, 0, 61],
    ['action', words(40), 0, 0, 61],
    ['character', `${words(12, 'BOB')}\nHi.`, 0, 22, 39],
    ['dialogue', `BOB\n${words(30)}`, 1, 11, 35],
    ['parenthetical', `BOB\n(${words(20)})\nHi.`, 1, 16, 25],
    ['transition', `Action.\n\n${words(30, 'CUT')} TO:\n\nAction.`, 1, 'right', 61],
    ['centred', `>${words(25)}<`, 0, 'centre', 61],
  ];
  it.each(table)('%s', (type, text, line, col, width) => {
    const placed = lay(text).pages[0]!.lines.filter((l): l is PlacedLine => l?.from?.line === line);
    expect(placed.length).toBeGreaterThan(1); // the text was long enough to wrap
    for (const row of placed) {
      expect(row.type).toBe(type);
      expect([...row.text].length).toBeLessThanOrEqual(width);
      const want = col === 'right' ? PAGE_WIDTH - [...row.text].length : col === 'centre' ? Math.floor((PAGE_WIDTH - [...row.text].length) / 2) : col;
      expect(row.col).toBe(want);
    }
  });

  it('a scene heading is bold; nothing else is', () => {
    const page = lay('INT. HOUSE - DAY\n\nAction.\n\nBOB\nHi.').pages[0]!;
    expect(page.lines.filter((l) => l?.bold).map((l) => l!.text)).toEqual(['INT. HOUSE - DAY']);
  });

  it('carries emphasis into the placed row; a row with no emphasis has no runs', () => {
    const page = lay('He is *very* late.\n\nPlain.').pages[0]!;
    expect(page.lines[0]).toMatchObject({ text: 'He is very late.', runs: [{ text: 'He is ' }, { text: 'very', italic: true }, { text: ' late.' }] });
    expect(page.lines[2]!.runs).toBeUndefined();
  });
});

describe('blank rows between elements', () => {
  const table: [string, string[], (readonly [LineType, number, string] | null)[]][] = [
    ['one blank row between two action paragraphs', ['One.\n\nTwo.'], [['action', 0, 'One.'], null, ['action', 0, 'Two.']]],
    ['lines of one element with no blank line between take no blank row', ['One.\nTwo.'], [['action', 0, 'One.'], ['action', 0, 'Two.']]],
    [
      'two blank rows before a scene heading, none at the top of the page',
      ['INT. A\n\nOne.\n\nEXT. B\n\nTwo.'],
      [['scene', 0, 'INT. A'], null, ['action', 0, 'One.'], null, null, ['scene', 0, 'EXT. B'], null, ['action', 0, 'Two.']],
    ],
    [
      'no blank row before dialogue or a parenthetical after the character; one before the block',
      ['Action.\n\nBOB\n(quietly)\nHello.\n(beat)\nBye.'],
      [['action', 0, 'Action.'], null, ['character', 22, 'BOB'], ['parenthetical', 16, '(quietly)'], ['dialogue', 11, 'Hello.'], ['parenthetical', 16, '(beat)'], ['dialogue', 11, 'Bye.']],
    ],
    ['raw lines take no space (D2)', ['One.\n\n[[a note]]\n\n# Act\n\n= synopsis\n\nTwo.'], [['action', 0, 'One.'], null, ['action', 0, 'Two.']]],
    ['a raw line between two lines of one element does not split it', ['One.\n[[note]]\nTwo.'], [['action', 0, 'One.'], ['action', 0, 'Two.']]],
    ['an empty file adds nothing', ['One.', '', 'Two.'], [['action', 0, 'One.'], null, ['action', 0, 'Two.']]],
    [
      'each scene file runs on from the last (no forced page break)',
      ['INT. A\n\nOne.', 'EXT. B\n\nTwo.'],
      [['scene', 0, 'INT. A'], null, ['action', 0, 'One.'], null, null, ['scene', 0, 'EXT. B'], null, ['action', 0, 'Two.']],
    ],
    ['a two-space line inside dialogue is a blank row of the block', ['BOB\nOne.\n  \nTwo.'], [['character', 22, 'BOB'], ['dialogue', 11, 'One.'], null, ['dialogue', 11, 'Two.']]],
    ['a line that prints nothing takes no space at the end of its element or on its own', ['BOB\nOne.\n  \n\n  \n\nTwo.'], [['character', 22, 'BOB'], ['dialogue', 11, 'One.'], null, ['action', 0, 'Two.']]],
  ];
  it.each(table)('%s', (_name, texts, rows) => {
    const { pages } = lay(...texts);
    expect(pages).toHaveLength(1);
    expect(rowsOf(pages[0]!)).toEqual(rows);
  });
});

describe('pages', () => {
  it('an empty script is one page; no scripts is one page', () => {
    for (const layout of [lay(''), layoutScript([])]) {
      expect(layout.pages).toHaveLength(1);
      expect(layout.pages[0]!.lines).toEqual(Array(ROWS_PER_PAGE).fill(null));
    }
    expect(lay('').pageOfScene).toEqual([1]);
    expect(layoutScript([]).pageOfScene).toEqual([]);
  });

  it('every page has 55 rows and is numbered from 1', () => {
    const { pages } = lay(actionRows(200));
    expect(pages.map((p) => p.number)).toEqual([1, 2, 3, 4]);
    for (const p of pages) expect(p.lines).toHaveLength(ROWS_PER_PAGE);
    expect(rowsOf(pages[3]!)).toHaveLength(200 - 3 * 55);
  });

  it('an action paragraph splits between rows at the end of a page', () => {
    const { pages } = lay(`${actionRows(54)}\n\n${actionRows(3)}`);
    expect(rowsOf(pages[0]!)).toHaveLength(54); // 54 rows, then the blank row; nothing fits after it
    expect(rowsOf(pages[1]!)[0]).toEqual(['action', 0, 'Row 1.']);
    const split = lay(`${actionRows(52)}\n\n${actionRows(3)}`).pages;
    expect(rowsOf(split[0]!).slice(-2)).toEqual([['action', 0, 'Row 1.'], ['action', 0, 'Row 2.']]);
    expect(rowsOf(split[1]!)).toEqual([['action', 0, 'Row 3.']]); // no blank row at the top of a page
  });

  it('pageOfScene is the page of each scene’s first printed row', () => {
    const layout = lay('INT. A\n\nOne.', actionRows(60), '[[only a note]]', 'EXT. B\n\nTwo.');
    expect(layout.pageOfScene).toEqual([1, 1, 2, 2]);
    expect(layout.pages).toHaveLength(2);
  });

  it('rowsOfScene counts the rows each scene takes, its blank rows before it included', () => {
    const layout = lay('One.', 'Two.\nThree.', 'INT. C\n\nFour.', '[[only a note]]');
    expect(layout.rowsOfScene).toEqual([1, 3, 5, 0]);
  });
});

describe('page breaks', () => {
  it('a scene heading is never the last line of a page: it goes over with what follows', () => {
    // 50 rows, then the heading would take rows 53 (after two blank rows) with its action at 55:
    // that fits. With a dialogue block after it, the block needs 4 rows on the page: it does not fit.
    const fits = lay(`${actionRows(50)}\n\nINT. HALL\n\nAction.`).pages;
    expect(fits).toHaveLength(1);
    expect(lastPrinted(fits[0]!)!.text).toBe('Action.');
    const moves = lay(`${actionRows(50)}\n\nINT. HALL\n\n${speech('BOB', 6)}`).pages;
    expect(lastPrinted(moves[0]!)!.text).toBe('Row 50.');
    expect(rowsOf(moves[1]!)[0]).toEqual(['scene', 0, 'INT. HALL']);
  });

  it('a scene heading at the end of one file goes over with the next file’s first lines', () => {
    const { pages } = lay(actionRows(51), 'INT. HALL', 'Action.');
    // the heading fits at row 54 (two blank rows), its action would need rows 55 and 56: over it goes
    expect(lastPrinted(pages[0]!)!.text).toBe('Row 51.');
    expect(rowsOf(pages[1]!)).toEqual([['scene', 0, 'INT. HALL'], null, ['action', 0, 'Action.']]);
  });

  it('a character name is never the last line of a page', () => {
    const { pages } = lay(`${actionRows(53)}\n\n${speech('BOB', 1)}`);
    expect(lastPrinted(pages[0]!)!.text).toBe('Row 53.');
    expect(rowsOf(pages[1]!)).toEqual([['character', 22, 'BOB'], ['dialogue', 11, 'Line 1.']]);
  });

  it('a split dialogue block ends the page with (MORE) and goes on with NAME (CONT’D)', () => {
    const { pages } = lay(`${actionRows(40)}\n\n${speech('BOB (V.O.)', 20)}`);
    const one = rowsOf(pages[0]!);
    expect(one).toHaveLength(ROWS_PER_PAGE);
    expect(one.slice(40, 43)).toEqual([null, ['character', 22, 'BOB (V.O.)'], ['dialogue', 11, 'Line 1.']]);
    expect(one[53]).toEqual(['dialogue', 11, 'Line 12.']);
    expect(one[54]).toEqual(['character', 22, MORE]);
    expect(pages[0]!.lines[54]!.added).toBe('more');
    const two = rowsOf(pages[1]!);
    expect(two[0]).toEqual(['character', 22, `BOB (V.O.)${CONTD}`]);
    expect(pages[1]!.lines[0]!.added).toBe('contd');
    expect(two.slice(1)).toEqual(Array.from({ length: 8 }, (_, i) => ['dialogue', 11, `Line ${i + 13}.`]));
  });

  it('a name that already says (CONT’D) does not get it twice', () => {
    const { pages } = lay(`${actionRows(40)}\n\n${speech("BOB (CONT'D)", 20)}`);
    expect(pages[1]!.lines[0]!.text).toBe("BOB (CONT'D)");
  });

  it('never a single line of a dialogue block alone on either side of a break', () => {
    // three lines cannot be split 1 + 2 or 2 + 1: with room for one line before (MORE), the block goes over whole
    const three = lay(`${actionRows(51)}\n\n${speech('BOB', 3)}`).pages;
    expect(lastPrinted(three[0]!)!.text).toBe('Row 51.');
    expect(rowsOf(three[1]!)[0]).toEqual(['character', 22, 'BOB']);
    // four lines with room for two before (MORE): split 2 + 2
    const four = lay(`${actionRows(50)}\n\n${speech('BOB', 4)}`).pages;
    expect(rowsOf(four[0]!).slice(-3)).toEqual([['dialogue', 11, 'Line 1.'], ['dialogue', 11, 'Line 2.'], ['character', 22, MORE]]);
    expect(rowsOf(four[1]!)).toEqual([['character', 22, `BOB${CONTD}`], ['dialogue', 11, 'Line 3.'], ['dialogue', 11, 'Line 4.']]);
    // four lines with room for one before (MORE): over whole, never 1 + 3
    const over = lay(`${actionRows(51)}\n\n${speech('BOB', 4)}`).pages;
    expect(lastPrinted(over[0]!)!.text).toBe('Row 51.');
    // five lines with room for three before (MORE): 3 + 2
    const five = lay(`${actionRows(49)}\n\n${speech('BOB', 5)}`).pages;
    expect(rowsOf(five[1]!).slice(1)).toEqual([['dialogue', 11, 'Line 4.'], ['dialogue', 11, 'Line 5.']]);
  });

  it('a parenthetical is never the last row before (MORE) (own rule: it belongs to what follows)', () => {
    const text = `${actionRows(49)}\n\nBOB\nOne.\nTwo.\n(beat)\nThree.\nFour.`;
    // room for three rows before (MORE): the third would be "(beat)", so two go
    const { pages } = lay(text);
    expect(rowsOf(pages[0]!).slice(-2)).toEqual([['dialogue', 11, 'Two.'], ['character', 22, MORE]]);
    expect(rowsOf(pages[1]!)[1]).toEqual(['parenthetical', 16, '(beat)']);
  });

  it('a speech longer than two pages is split again on each page', () => {
    const { pages } = lay(speech('BOB', 120));
    expect(pages).toHaveLength(3);
    expect(pages[0]!.lines[54]!.text).toBe(MORE);
    expect(pages[1]!.lines[0]!.text).toBe(`BOB${CONTD}`);
    expect(pages[1]!.lines[54]!.text).toBe(MORE);
    expect(pages[2]!.lines[0]!.text).toBe(`BOB${CONTD}`);
    const said = pages.flatMap((p) => p.lines.filter((l) => l?.type === 'dialogue').map((l) => l!.text));
    expect(said).toEqual(Array.from({ length: 120 }, (_, i) => `Line ${i + 1}.`));
  });

  it('a line longer than a whole page still lays out (split across pages)', () => {
    const { pages } = lay(words(2000));
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect(p.lines).toHaveLength(ROWS_PER_PAGE);
  });
});

describe('properties over generated scripts', () => {
  /** Longer screenplay-like texts: headings, paragraphs, long speeches, emphasis, notes. */
  function screenplay(r: () => number): string {
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const vocab = ['the', 'door', '*slams*', '**shut**', '_now_', 'a', 'supercalifragilisticexpialidocious-and-then-some-more-letters', 'rain', '[[note]]', 'é', '😀', 'x'];
    const sentence = (n: number) => Array.from({ length: n }, () => pick(vocab)).join(pick([' ', ' ', '  ']));
    const parts: string[] = [];
    for (let i = Math.floor(r() * 40); i > 0; i--) {
      const k = r();
      if (k < 0.15) parts.push(`${pick(['INT.', 'EXT.'])} PLACE ${Math.floor(r() * 99)} - DAY${r() < 0.2 ? ' #3A#' : ''}`);
      else if (k < 0.45) parts.push(Array.from({ length: 1 + Math.floor(r() * 4) }, () => sentence(1 + Math.floor(r() * 30))).join('\n'));
      else if (k < 0.8) {
        const lines = [pick(['BOB', 'MARA (V.O.)', '@hans', 'BRICK ^'])];
        for (let j = 1 + Math.floor(r() * 12); j > 0; j--) lines.push(r() < 0.2 ? `(${sentence(1 + Math.floor(r() * 6))})` : sentence(1 + Math.floor(r() * 25)));
        parts.push(lines.join('\n'));
      } else if (k < 0.9) parts.push(pick(['CUT TO:', '> FADE OUT.', '> THE END <']));
      else parts.push(pick(['[[a note]]', '/* bone */', '# Act', '= synopsis', '===']));
    }
    return parts.join('\n\n');
  }
  const scripts = (seed: number) => {
    const r = rng(seed);
    return Array.from({ length: 1 + Math.floor(r() * 4) }, () => parseFountain(r() < 0.3 ? generate(r) : screenplay(r)));
  };
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  it('never changes text: each line’s placed rows, with wrapping whitespace between, are its printed text', () => {
    let checked = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const input = scripts(seed);
      const { pages } = layoutScript(input);
      const placed = new Map<string, string[]>();
      for (const l of pages.flatMap((p) => p.lines)) {
        if (!l?.from) continue;
        const key = `${l.from.script}:${l.from.line}`;
        placed.set(key, [...(placed.get(key) ?? []), l.text]);
        if (l.runs) expect(l.runs.map((r) => r.text).join('')).toBe(l.text);
      }
      input.forEach((script, s) =>
        // (as printed: a note that runs over lines is left out, see withoutSpanningNotes)
        withoutSpanningNotes(script).lines.forEach((line, i) => {
          const printed = printedRuns(line).map((r) => r.text).join('');
          const rows = placed.get(`${s}:${i}`) ?? [];
          if (line.type === 'raw' || printed === '') return expect(rows).toEqual([]);
          checked++;
          expect(printed, `seed ${seed} line ${s}:${i}`).toMatch(new RegExp(`^${rows.map(escape).join('[ \\t]*')}$`, 'u'));
        }),
      );
    }
    expect(checked).toBeGreaterThan(5000);
  });

  it('keeps every rule: 55 rows, widths, no heading or name last on a page, (MORE) then (CONT’D)', () => {
    const widths: Record<string, number> = { scene: 61, action: 61, character: 39, parenthetical: 25, dialogue: 35, transition: 61, centred: 61 };
    for (let seed = 1; seed <= 400; seed++) {
      const { pages } = layoutScript(scripts(seed));
      pages.forEach((page, p) => {
        expect(page.lines).toHaveLength(ROWS_PER_PAGE);
        expect(page.number).toBe(p + 1);
        for (const l of page.lines) if (l) expect([...l.text].length + l.col).toBeLessThanOrEqual(l.type === 'character' ? 61 : l.col + widths[l.type]!);
        const last = lastPrinted(page);
        if (p < pages.length - 1 && last) {
          expect(last.type === 'scene', `seed ${seed} page ${p + 1}`).toBe(false);
          expect(last.type === 'character' && !last.added, `seed ${seed} page ${p + 1}`).toBe(false);
        }
        if (last?.added === 'more') expect(firstPrinted(pages[p + 1]!)!.added).toBe('contd');
      });
    }
  });

  it('is deterministic', () => {
    for (let seed = 1; seed <= 50; seed++) expect(layoutScript(scripts(seed))).toEqual(layoutScript(scripts(seed)));
  });
});

describe('performance', () => {
  /** About `pages` pages of a typical script, in scene files of about one page each. */
  const longScript = (pages: number) =>
    Array.from({ length: pages }, (_, i) =>
      parseFountain(
        `INT. ROOM ${i} - DAY\n\nMara crosses the room and looks out at the rain over the harbour, then back at Bob.\n\n` +
          `BOB\n(quietly)\nYou are late again, and the boat will not wait for anyone, not even for you.\n\n` +
          `MARA\nI know. I know. I was held up at the office by a man who would not stop talking about fish.\n\n` +
          `She sits.\n\nBOB\nFish.\n\nMARA\nFish. Big ones. Small ones. Fish that sing. Fish that do not sing but would like to, given the chance and a decent microphone.\n\nCUT TO:`,
      ),
    );

  it('lays out a long script quickly (generous guard, preflight F45)', () => {
    const scripts = longScript(1000);
    const t0 = performance.now();
    const { pages } = layoutScript(scripts);
    const ms = performance.now() - t0;
    expect(pages.length).toBeGreaterThan(500);
    expect(ms).toBeLessThan(1000);
  });
});
