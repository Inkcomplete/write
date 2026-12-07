/*
 * The Fountain rules this parser implements (https://fountain.io/syntax could not be fetched from
 * the sandbox, preflight F41: these are worked from the spec as known and listed in the task report
 * under "API details to verify by hand"; the preflight rulings F15 to F19 are applied on top).
 *
 * Text, lines and gaps
 * - A line ends at \r\n, \r or \n. The serialiser writes back the exact endings it was given.
 * - A blank line is empty or holds only spaces and tabs, except a line of exactly two spaces,
 *   which is a deliberate line inside dialogue or action. Blank lines, line endings and a leading
 *   byte order mark live in `gaps`; every other line is a ScriptLine whose `source` is its exact text.
 * - Leading tabs and spaces are ignored when deciding a line's type (writers who indent like a
 *   printed script) and kept in `text`.
 *
 * Forcing marks (they win whatever the context, outside a dialogue block)
 * - `!` action. `.` followed by a letter or digit is a scene heading (so `...` starts action).
 *   `@` character. `>` transition. `>text<` centred. `~` is a lyric, read as dialogue (F15).
 * - The mark is not part of `text`; `forced` says the line carries it, so an edit keeps it.
 *
 * Natural types (no mark)
 * - Scene heading: starts INT, EXT, EST, INT./EXT, INT/EXT or I/E followed by `.` or a space, any
 *   case, with a blank line (or the start) before and a blank line (or the end) after. A scene
 *   number `#12#` stays in `text`.
 * - Transition: in capitals, ends `TO:`, blank line before and after.
 * - Character: in capitals (at least one capital letter, no small letter) before any `(` extension
 *   and an optional dual-dialogue `^`, a blank line before and a line straight after. `(V.O.)`,
 *   `(CONT'D)`, `(on the radio)` stay on the character line.
 * - Dialogue block: every line after a character until a blank line. A line wrapped in `( )` is a
 *   parenthetical; every other line is dialogue, whatever it starts with (`!`, `#`, `.`, `>`...), so
 *   whatever a character says stays dialogue.
 * - Everything else is action.
 *
 * Kept as written (`raw`): only when the whole line is one of these (F16)
 * - A title page: the first line of the text is `Title:`, `Credit:`, `Author:`, `Authors:`,
 *   `Source:`, `Draft date:`, `Contact:`, `Copyright:`, `Notes:` or `Revision:`, and every line after
 *   it up to the first blank line.
 * - A section (`#...`), a synopsis (`=...`), a page break (`===`), outside a dialogue block.
 * - A note `[[...]]` or boneyard `/*...*\/` filling the line. A line that starts `[[` without
 *   closing opens a note that runs to its `]]` or the next blank line; a line that starts `/*`
 *   without closing opens a boneyard that runs to the line holding `*\/`. An opener in the middle
 *   of a line is ordinary text; one at the start of a line opens the construct (ruling I1 below).
 * - A raw line's text is its exact bytes, forcing marks included, and it is written back as exactly
 *   those bytes. A line swallowed by a construct keeps its bytes too, so closing the construct gives
 *   every line back its type, byte for byte (rulings N1/N2).
 * - Inline notes and boneyard inside a line keep the line's type and are left out of `plainText`.
 *
 * Emphasis (F18): `*italic*`, `**bold**`, `***bold italic***`, `_underline_`, nested; `\*` and `\_`
 * are literal; a mark with nothing to close it, or nothing inside, is literal.
 *
 * The edit rule: a line is written as its `source` when that reads back as the same type and text in
 * its place; otherwise from `type` and `text`: bare when that reads back as the same type and text,
 * else with its forcing mark (a `forced` line keeps its mark), else as forced action or in whatever
 * form keeps the text. Every non-blank text reads back exactly; outside an edited line only forcing
 * marks change. A line with empty or blank text writes nothing. `settle` shows the reload at once.
 * A line-start `/*` or `[[` without its close, or `Title:` on line 0, that the writer types where no
 * mark can protect it (dialogue) means what Fountain says: the lines after it become raw (ruling I1).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deleteLine,
  editText,
  insertLine,
  joinLines,
  removeBlankLine,
  settle,
  splitLine,
  emphasisRuns,
  lineEnding,
  lineRuns,
  parseFountain,
  plainText,
  serialiseFountain,
  type LineType,
  type Script,
  type ScriptLine,
} from './fountain';
import { generate, generateLong, rng } from './testing/generate';
import { retype } from './lineTypes';
import { printedRuns } from './layout';

const types = (text: string) => parseFountain(text).lines.map((l) => l.type);
const pairs = (text: string) => parseFountain(text).lines.map((l) => [l.type, l.text]);
const roundTrip = (text: string) => serialiseFountain(parseFountain(text));

describe('parseFountain: scene headings', () => {
  it.each([
    'INT. HOUSE - DAY',
    'EXT. FIELD - NIGHT',
    'EST. CITY - DAWN',
    'INT./EXT. CAR - DAY',
    'INT/EXT CAR - DAY',
    'I/E TRAIN - NIGHT',
    'int. kitchen - day',
    'EXT FIELD',
  ])('%s is a scene heading', (h) => {
    expect(pairs(`${h}\n\nShe waits.\n`)).toEqual([
      ['scene', h],
      ['action', 'She waits.'],
    ]);
  });

  it('needs the prefix to end with a dot or a space', () => {
    expect(types('INTERIOR DECORATORS ARRIVE.\n\nThey do.\n')).toEqual(['action', 'action']);
  });

  it('a forced heading starts with one dot and a letter or digit; the dot is not in the text', () => {
    expect(parseFountain('.SNIPER SCOPE POV\n\nCrosshairs.\n').lines[0]).toEqual({
      type: 'scene',
      text: 'SNIPER SCOPE POV',
      source: '.SNIPER SCOPE POV',
      forced: true,
    });
    expect(types('...and then nothing.\n')).toEqual(['action']);
  });

  it('keeps a scene number in the text', () => {
    expect(pairs('\nINT. HOUSE - DAY #12#\n\nA.\n')[0]).toEqual(['scene', 'INT. HOUSE - DAY #12#']);
  });

  it('needs a blank line before and after (Fountain); without them it is read by the other rules', () => {
    expect(types('He looks.\nINT. HOUSE - DAY\n\nX.\n')).toEqual(['action', 'action', 'action']);
    // In capitals, blank line before, a line straight after: Fountain reads a character.
    expect(types('INT. HOUSE - DAY\nShe enters.\n')).toEqual(['character', 'dialogue']);
  });

  it('a heading at the very end of the text has the end as its blank line', () => {
    expect(types('Action.\n\nEXT. SEA - DAY')).toEqual(['action', 'scene']);
  });
});

describe('parseFountain: characters, parentheticals and dialogue', () => {
  it('reads a character, a parenthetical and dialogue', () => {
    expect(pairs('\nMARA\n(quietly)\nNot tonight.\n')).toEqual([
      ['character', 'MARA'],
      ['parenthetical', '(quietly)'],
      ['dialogue', 'Not tonight.'],
    ]);
  });

  it('a capitals action line followed by a blank line is action, not a character', () => {
    expect(types('\nTHE DOOR SLAMS.\n\nSilence.\n')).toEqual(['action', 'action']);
  });

  it('a capitals line without a blank line before is action', () => {
    expect(types('He sees\nBOB\nwaving.\n')).toEqual(['action', 'action', 'action']);
  });

  it.each(['MARA (V.O.)', "MARA (CONT'D)", 'HANS (on the radio)', 'R2D2', 'MOM (O. S.)'])(
    'keeps the extension on the character line: %s',
    (c) => {
      expect(pairs(`${c}\nHello.\n`)[0]).toEqual(['character', c]);
    },
  );

  it('needs a capital letter and no small letter in the name', () => {
    expect(types('McCLANE\nYippee.\n')).toEqual(['action', 'action']);
    expect(types('23\nNumbers.\n')).toEqual(['action', 'action']);
    expect(types('日本語\n次の行\n')).toEqual(['action', 'action']);
  });

  it('a forced character starts with @; the @ is not in the text', () => {
    expect(parseFountain('@McCLANE\nYippee ki-yay.\n').lines).toEqual([
      { type: 'character', text: 'McCLANE', source: '@McCLANE', forced: true },
      { type: 'dialogue', text: 'Yippee ki-yay.', source: 'Yippee ki-yay.' },
    ]);
  });

  it('a dual-dialogue character keeps its ^ in the text (F15)', () => {
    expect(pairs('BRICK ^\nScrew retirement.\n')).toEqual([
      ['character', 'BRICK ^'],
      ['dialogue', 'Screw retirement.'],
    ]);
  });

  it('a line of two spaces continues the dialogue', () => {
    expect(pairs('BOB\nLine one.\n  \nLine two.\n')).toEqual([
      ['character', 'BOB'],
      ['dialogue', 'Line one.'],
      ['dialogue', '  '],
      ['dialogue', 'Line two.'],
    ]);
  });

  it('a blank line ends the dialogue', () => {
    expect(types('BOB\nHi.\n\nHe goes.\n')).toEqual(['character', 'dialogue', 'action']);
  });

  it('whatever a character says stays dialogue, even if it starts like a mark or a construct', () => {
    expect(types('BOB\n!Hey!\n#1 in the charts\n= equals\n.5 per cent\n>_<\nJANE\n@home\n')).toEqual([
      'character',
      'dialogue',
      'dialogue',
      'dialogue',
      'dialogue',
      'dialogue',
      'dialogue',
      'dialogue',
    ]);
  });

  it('lyrics (~) are dialogue with the ~ kept in the text (F15)', () => {
    expect(pairs('~Haul away\n~Haul away\n')).toEqual([
      ['dialogue', '~Haul away'],
      ['dialogue', '~Haul away'],
    ]);
  });

  it('a parenthetical with a note after it is still a parenthetical', () => {
    expect(types('BOB\n(beat) [[slower?]]\nYes.\n')).toEqual(['character', 'parenthetical', 'dialogue']);
  });
});

describe('parseFountain: transitions, centred text and forced action', () => {
  it('a capitals line ending TO: between blank lines is a transition', () => {
    expect(types('A.\n\nCUT TO:\n\nB.\n')).toEqual(['action', 'transition', 'action']);
    expect(types('A.\n\nCut to:\n\nB.\n')).toEqual(['action', 'action', 'action']);
  });

  it('a forced transition starts with >', () => {
    expect(parseFountain('>FADE OUT.\n').lines[0]).toEqual({
      type: 'transition',
      text: 'FADE OUT.',
      source: '>FADE OUT.',
      forced: true,
    });
  });

  it('> alone is a transition with no text; > text < is centred', () => {
    expect(pairs('>\n')).toEqual([['transition', '']]);
    expect(parseFountain('> THE END <\n').lines[0]).toEqual({
      type: 'centred',
      text: ' THE END ',
      source: '> THE END <',
      forced: true,
    });
    expect(pairs('><\n')).toEqual([['centred', '']]);
  });

  it('a forced action line starts with !', () => {
    expect(parseFountain('!INT. NOT A HEADING\n\nNext.\n').lines[0]).toEqual({
      type: 'action',
      text: 'INT. NOT A HEADING',
      source: '!INT. NOT A HEADING',
      forced: true,
    });
  });

  it('a mark after leading spaces is still a mark; the spaces stay in the text', () => {
    expect(parseFountain('  @bob\nhi\n').lines[0]).toMatchObject({ type: 'character', text: '  bob', forced: true });
  });
});

describe('parseFountain: lines kept as written', () => {
  it('sections, synopses and page breaks', () => {
    expect(types('# ACT ONE\n\n## Sequence\n\n= She arrives.\n\n===\n')).toEqual(['raw', 'raw', 'raw', 'raw']);
  });

  it('a line that is only a note or boneyard is raw (F16)', () => {
    expect(types('[[a note]]\n\n/* gone */\n')).toEqual(['raw', 'raw']);
  });

  it('a note or boneyard inside a line keeps the line type (F16)', () => {
    expect(types('He waits. [[slower]]\n\nShe /* never */ goes.\n')).toEqual(['action', 'action']);
    expect(types('BOB [[angry]]\nNo.\n')).toEqual(['character', 'dialogue']);
  });

  it('a multi-line note runs to its close, or to the next blank line', () => {
    expect(types('[[\nline one\nline two\n]]\nAfter.\n')).toEqual(['raw', 'raw', 'raw', 'raw', 'action']);
    expect(types('[[unclosed\nstill note\n\nAction again.\n')).toEqual(['raw', 'raw', 'action']);
  });

  it('a multi-line boneyard runs across blank lines to the line holding */', () => {
    expect(types('/*\nINT. PUB - NIGHT\n\nCut scene.\n*/\n\nKept.\n')).toEqual(['raw', 'raw', 'raw', 'raw', 'action']);
  });

  it('an opener in the middle of a line is ordinary text and hides nothing', () => {
    expect(types('Fry the eggs /* or boil them\nEat.\n\nINT. X - DAY\n\nY.\n')).toEqual([
      'action',
      'action',
      'scene',
      'action',
    ]);
  });

  it('a title page block at the start is raw, up to the first blank line', () => {
    expect(types('Title: Big Film\nAuthor: Me\n    and you\n\nINT. HOUSE - DAY\n\nA.\n')).toEqual([
      'raw',
      'raw',
      'raw',
      'scene',
      'action',
    ]);
  });

  it('a title page key that is not on the first line is action', () => {
    expect(types('He reads.\n\nTitle: Big Film\n')).toEqual(['action', 'action']);
    expect(types('\nTitle: Big Film\n')).toEqual(['action']);
  });

  it('a file that is only a title page block is all raw', () => {
    const text = 'Title: Big Film\nCredit: Written by\nAuthor: Me\nDraft date: today\n';
    const script = parseFountain(text);
    expect(script.lines.map((l) => l.type)).toEqual(['raw', 'raw', 'raw', 'raw']);
    expect(serialiseFountain(script)).toBe(text);
  });
});

describe('parseFountain: lines and gaps', () => {
  it('an empty file has no lines and one empty gap', () => {
    expect(parseFountain('')).toEqual({ lines: [], gaps: [''] });
    expect(roundTrip('')).toBe('');
  });

  it('a file of blank lines has no lines', () => {
    const text = '\n \t\n\r\n   ';
    expect(parseFountain(text)).toEqual({ lines: [], gaps: [text] });
  });

  it('gaps hold the endings and blank lines between lines, one more gap than lines', () => {
    const s = parseFountain('﻿\nA.\r\n\r\n  \t\nB.');
    expect(s.lines.map((l) => l.source)).toEqual(['A.', 'B.']);
    expect(s.gaps).toEqual(['﻿\n', '\r\n\r\n  \t\n', '']);
  });

  it('keeps tabs and trailing spaces in text and source', () => {
    const s = parseFountain('\tHe waits.   \n');
    expect(s.lines[0]).toEqual({ type: 'action', text: '\tHe waits.   ', source: '\tHe waits.   ' });
  });

  it('reads CRLF exactly as LF', () => {
    const lf = 'INT. HOUSE - DAY\n\nBOB\n(beat)\nHi.\n\nCUT TO:\n';
    expect(pairs(lf.replace(/\n/g, '\r\n'))).toEqual(pairs(lf));
    expect(pairs(lf.replace(/\n/g, '\r'))).toEqual(pairs(lf));
  });

  it('lineEnding gives the first line ending in the file, else \\n', () => {
    expect(lineEnding(parseFountain('A\r\nB\nC'))).toBe('\r\n');
    expect(lineEnding(parseFountain('\rA\nB'))).toBe('\r');
    expect(lineEnding(parseFountain('A'))).toBe('\n');
  });
});

describe('round trip: serialiseFountain(parseFountain(text)) === text', () => {
  const dir = join(process.cwd(), 'src/screenplay/fixtures');
  const fixtures = readdirSync(dir).filter((f) => f.endsWith('fountain'));

  it('has the fixtures', () => expect(fixtures.length).toBeGreaterThanOrEqual(4));

  for (const name of fixtures) {
    const text = readFileSync(join(dir, name), 'utf8');
    it(`${name}, and as CRLF, CR, mixed, with a BOM and without its final newline`, () => {
      const variants = [
        text,
        text.replace(/\n/g, '\r\n'),
        text.replace(/\n/g, '\r'),
        text.replace(/\n/g, (_, i: number) => ['\n', '\r\n', '\r'][i % 3]!),
        `﻿${text}`,
        text.replace(/\n+$/, ''),
      ];
      for (const v of variants) expect(roundTrip(v)).toBe(v);
    });
  }

  it('reads the sample fixture as intended', () => {
    const s = parseFountain(readFileSync(join(dir, 'sample.fountain'), 'utf8'));
    const of = (src: string) => s.lines.find((l) => l.source === src)?.type;
    expect(of('Title: The Lighthouse Keeper')).toBe('raw');
    expect(of('    Porthleven')).toBe('raw');
    expect(of('# ACT ONE')).toBe('raw');
    expect(of('INT. LIGHTHOUSE - NIGHT #1#')).toBe('scene');
    expect(of('MARA (V.O.)')).toBe('character');
    expect(of('  ')).toBe('dialogue');
    expect(of('!SHE LAUGHS. It is not a happy sound.')).toBe('action');
    expect(of('Boats strain at their moorings. [[Check: is the harbour wall in shot?]]')).toBe('action');
    expect(of('TOM ^')).toBe('character');
    expect(of('@McCRAE (O.S.)')).toBe('character');
    expect(of('~Haul away, haul away')).toBe('dialogue');
    expect(of('CUT TO:')).toBe('transition');
    expect(of('.UNDERWATER - MOMENTS LATER')).toBe('scene');
    expect(of('A scene we cut.')).toBe('raw');
    expect(of('over three lines')).toBe('raw');
    expect(of('I/E. VAN - DAY')).toBe('scene');
    expect(of('INT./EXT. CAR - NIGHT')).toBe('scene');
    expect(of('est. the town - dawn')).toBe('scene');
    expect(of('>SMASH CUT TO BLACK.')).toBe('transition');
    expect(of('===')).toBe('raw');
    expect(of('> THE END <')).toBe('centred');
  });

  it('reads the indented fixture by ignoring the indents', () => {
    const s = parseFountain(readFileSync(join(dir, 'other-app.fountain'), 'utf8'));
    const of = (src: string) => s.lines.find((l) => l.source === src)?.type;
    expect(of('\tINT. DINER - DAY   ')).toBe('scene');
    expect(of('\t\t\t\tJOE')).toBe('character');
    expect(of('\t\t\t(to himself)')).toBe('parenthetical');
    expect(of('\t\tdollar.')).toBe('dialogue');
    expect(of('\t\t\t\t\t\tDISSOLVE TO:')).toBe('transition');
    expect(of('BOB')).toBe('action');
  });

  it.each([
    ['a lone CR in the middle of a line', 'A\rB\r\n\rC'],
    ['control characters and a lone surrogate', '\u0000\u0007\u000b\u000c\uD800 x \uDFFF\n  \u0085'],
    ['only a BOM', '﻿'],
    ['two BOMs', '﻿﻿Title: x\n'],
    ['unmatched constructs', '*/\n]]\n/*\n[[\n'],
    ['spaces only', '  '],
    ['a dialogue block ending the file', 'BOB\nHi'],
  ])('%s', (_, text) => {
    expect(roundTrip(text)).toBe(text);
  });
});

describe('round trip property', () => {
  it('holds for 4,000 generated texts, and every line keeps its exact source', () => {
    const r = rng(20261206);
    for (let n = 0; n < 4000; n++) {
      const text = generate(r);
      const s = parseFountain(text);
      expect(s.gaps.length).toBe(s.lines.length + 1);
      let joined = s.gaps[0]!;
      s.lines.forEach((l, i) => (joined += l.source! + s.gaps[i + 1]!));
      expect(joined).toBe(text);
      if (serialiseFountain(s) !== text) expect(JSON.stringify(serialiseFountain(s))).toBe(JSON.stringify(text));
    }
  });

  it('holds for 150 texts with very long lines, each read, written and printed quickly (review 2-3 M7)', () => {
    const r = rng(20261207);
    for (let n = 0; n < 150; n++) {
      const text = generateLong(r);
      const t0 = performance.now();
      const s = parseFountain(text);
      expect(serialiseFountain(s) === text).toBe(true);
      s.lines.forEach((l) => {
        plainText(l);
        printedRuns(l);
      });
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });

  it('a script with every source cleared reads back as the same types and texts', () => {
    // A line whose text is empty (`>` alone, `@` alone) writes nothing once its source is gone, so
    // those scripts are left out here; the session property covers them.
    const r = rng(7);
    let checked = 0;
    for (let n = 0; n < 3000; n++) {
      const s = parseFountain(generate(r));
      if (s.lines.some((l) => /^[ \t]*$/.test(l.text) && l.text !== '  ')) continue;
      checked++;
      const cleared: Script = { lines: s.lines.map(({ source: _source, ...l }) => l), gaps: s.gaps };
      const back = parseFountain(serialiseFountain(cleared));
      const want = s.lines.map((l) => [l.type, l.text]);
      const got = back.lines.map((l) => [l.type, l.text]);
      if (JSON.stringify(got) !== JSON.stringify(want)) expect({ text: serialiseFountain(s), got }).toEqual({ text: serialiseFountain(s), got: want });
    }
    expect(checked).toBeGreaterThan(1500);
  });
});

describe('the edit rule', () => {
  const edit = (text: string, i: number, newText: string, type?: LineType) => {
    const s = parseFountain(text);
    const line: ScriptLine = type ? { type, text: newText } : editText(s.lines[i]!, newText);
    return serialiseFountain({ ...s, lines: s.lines.map((l, j) => (j === i ? line : l)) });
  };

  it('changes only the edited line', () => {
    const text = 'INT. HOUSE - DAY\r\n\r\nShe waits.  \r\n\r\nBOB\r\n(beat)\r\nHi.\r\n';
    expect(edit(text, 1, 'She sits.')).toBe('INT. HOUSE - DAY\r\n\r\nShe sits.\r\n\r\nBOB\r\n(beat)\r\nHi.\r\n');
    expect(edit(text, 4, 'Hello.')).toBe('INT. HOUSE - DAY\r\n\r\nShe waits.  \r\n\r\nBOB\r\n(beat)\r\nHello.\r\n');
  });

  it('adds the forcing mark when the new text would be read as another type', () => {
    expect(edit('Start.\n\nShe waits.\n\nEnd.\n', 1, 'INT. KITCHEN')).toBe('Start.\n\n!INT. KITCHEN\n\nEnd.\n');
    expect(edit('INT. A - DAY\n\nB.\n', 0, 'SNIPER POV')).toBe('.SNIPER POV\n\nB.\n');
    expect(edit('BOB\nHi.\n', 0, 'McCLANE')).toBe('@McCLANE\nHi.\n');
    expect(edit('A.\n\nCUT TO:\n\nB.\n', 1, 'FADE OUT.')).toBe('A.\n\n>FADE OUT.\n\nB.\n');
    expect(edit('A.\n\nHe goes.\nNext.\n', 1, 'BOB')).toBe('A.\n\nHe goes.\nNext.\n'.replace('He goes.', '!BOB'));
    expect(edit('Title: X\n', 0, 'Title: as action', 'action')).toBe('!Title: as action\n');
    expect(edit('A.\n\nB.\n', 1, '# not a section', 'action')).toBe('A.\n\n!# not a section\n');
  });

  it('writes a mark the writer typed so it survives, by doubling it', () => {
    expect(edit('A.\n', 0, '!wow')).toBe('!!wow\n');
    expect(parseFountain('!!wow\n').lines[0]).toMatchObject({ type: 'action', text: '!wow' });
  });

  it('keeps a forcing mark when only the text changed, even if it is no longer needed', () => {
    expect(edit('!He waits.\n', 0, 'She waits.')).toBe('!She waits.\n');
    expect(edit('@McCLANE\nHi.\n', 0, 'BOB')).toBe('@BOB\nHi.\n');
  });

  it('drops a mark that is no longer needed when the writer changed the type', () => {
    // A line that has just been given its type carries no `forced`.
    expect(serialiseFountain({ lines: [{ type: 'action', text: 'SUDDENLY' }], gaps: ['', '\n'] })).toBe('SUDDENLY\n');
  });

  it('centred text is always wrapped in > <', () => {
    expect(edit('A.\n\n> THE END <\n', 1, 'FIN')).toBe('A.\n\n>FIN<\n');
    expect(serialiseFountain({ lines: [{ type: 'centred', text: 'X' }], gaps: ['', ''] })).toBe('>X<');
  });

  it('a stale source never wins over edited text', () => {
    const s = parseFountain('He waits.\n');
    const stale: ScriptLine = { ...s.lines[0]!, text: 'She runs.' };
    expect(serialiseFountain({ ...s, lines: [stale] })).toBe('She runs.\n');
  });

  it('a missing gap between lines gets the file’s line ending', () => {
    const lines: ScriptLine[] = [
      { type: 'action', text: 'a.' },
      { type: 'action', text: 'b.' },
    ];
    expect(serialiseFountain({ lines, gaps: ['', '', ''] })).toBe('a.\nb.');
    expect(serialiseFountain({ lines, gaps: [] })).toBe('a.\nb.');
  });

  it('an empty line writes nothing of its own', () => {
    expect(serialiseFountain({ lines: [{ type: 'scene', text: '' }], gaps: ['', '\n'] })).toBe('\n');
  });

  it('editText keeps type and forced and drops source', () => {
    expect(editText({ type: 'character', text: 'A', source: '@A', forced: true }, 'B')).toEqual({
      type: 'character',
      text: 'B',
      forced: true,
    });
    expect(editText({ type: 'action', text: 'A', source: 'A' }, 'B')).toEqual({ type: 'action', text: 'B' });
  });

  const WORDS = ['he', 'She', 'WAITS', 'Café', '日本', 'x*y', '_u_', 'a<b', 'TO:', '2', 'ok.', 'R2D2', 'é'];
  const PREFIX = ['', '', '', 'INT. ', 'EXT ', '!', '@', '.', '>', '~', '#', '=', 'Title: ', 'BOB ', '  ', '\t'];

  it('property: editing one line changes only its bytes, and it reads back as the type and text given', () => {
    const r = rng(42);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const body = () => {
      let s = '';
      for (let i = 1 + Math.floor(r() * 4); i > 0; i--) s += (s ? ' ' : '') + pick(WORDS);
      return `${s}z`; // ends with a letter: not a parenthetical, not centred-looking
    };
    let checked = 0;
    for (let n = 0; n < 3000; n++) {
      const s = parseFountain(generate(r));
      const editable = s.lines
        .map((l, i) => ({ l, i }))
        .filter(({ l }) => l.type !== 'raw' && !/\[\[|\]\]|\/\*|\*\//.test(l.source!));
      if (!editable.length) continue;
      const { l, i } = pick(editable);
      let text: string;
      switch (l.type) {
        case 'scene':
          text = pick(['', '', 'INT. ', 'EXT. ', 'I/E ', '  ', '\t']) + 'A' + body();
          break;
        case 'dialogue':
          text = (/^[ \t]*~/.test(l.text) ? '~' : pick(PREFIX.filter((p) => p !== '~'))) + body();
          break;
        case 'parenthetical':
          text = `(${body()})`;
          break;
        default:
          text = pick(PREFIX) + body();
      }
      const lines = s.lines.map((x, j) => (j === i ? editText(x, text) : x));
      const out = serialiseFountain({ lines, gaps: s.gaps });
      let prefix = s.gaps[0]!;
      for (let j = 0; j < i; j++) prefix += s.lines[j]!.source! + s.gaps[j + 1]!;
      let suffix = s.gaps[i + 1]!;
      for (let j = i + 1; j < s.lines.length; j++) suffix += s.lines[j]!.source! + s.gaps[j + 1]!;
      expect(out.startsWith(prefix) && out.endsWith(suffix)).toBe(true);
      expect(out.length).toBeGreaterThanOrEqual(prefix.length + suffix.length);
      expect(out.slice(prefix.length, out.length - suffix.length)).not.toMatch(/[\r\n]/);
      const want = s.lines.map((x, j) => (j === i ? [x.type, text] : [x.type, x.text]));
      const got = parseFountain(out).lines.map((x) => [x.type, x.text]);
      if (JSON.stringify(got) !== JSON.stringify(want)) expect({ out, got }).toEqual({ out, got: want });
      checked++;
    }
    expect(checked).toBeGreaterThan(2000);
  });
});

describe('emphasisRuns', () => {
  it.each<[string, ReturnType<typeof emphasisRuns>]>([
    ['plain', [{ text: 'plain' }]],
    ['*italic*', [{ text: 'italic', italic: true }]],
    ['**bold**', [{ text: 'bold', bold: true }]],
    ['***both***', [{ text: 'both', bold: true, italic: true }]],
    ['_under_', [{ text: 'under', underline: true }]],
    ['a *b **c** d* e', [{ text: 'a ' }, { text: 'b ', italic: true }, { text: 'c', italic: true, bold: true }, { text: ' d', italic: true }, { text: ' e' }]],
    ['_**x**_', [{ text: 'x', underline: true, bold: true }]],
    ['\\*not\\* \\_this\\_', [{ text: '*not* _this_' }]],
    ['5 * 3', [{ text: '5 * 3' }]],
    ['____', [{ text: '____' }]],
    ['****', [{ text: '****' }]],
    ['say [[a note]]*hi*', [{ text: 'say ' }, { text: 'hi', italic: true }]],
    ['keep /* gone */this', [{ text: 'keep this' }]],
    ['open [[ only', [{ text: 'open [[ only' }]],
    ['', []],
  ])('%s', (text, runs) => {
    expect(emphasisRuns(text)).toEqual(runs);
  });

  it('property: the runs hold every character of the text but marks, escapes and inline notes', () => {
    const r = rng(99);
    const ALPHA = ['*', '**', '_', '\\', 'a', 'B', ' ', 'é', '[[', ']]', '/*', '*/', '\\*', '😀'];
    const marks = (s: string) => s.replace(/[*_\\]/g, '');
    const notes = (s: string) => s.replace(/\[\[[\s\S]*?\]\]|\/\*[\s\S]*?\*\//g, '');
    for (let n = 0; n < 3000; n++) {
      let s = '';
      for (let i = Math.floor(r() * 12); i > 0; i--) s += ALPHA[Math.floor(r() * ALPHA.length)];
      const runs = emphasisRuns(s);
      expect(marks(runs.map((x) => x.text).join(''))).toBe(marks(notes(s)));
      for (const x of runs) expect(x.text).not.toBe('');
    }
  });
});

describe('plainText and lineRuns', () => {
  it.each<[ScriptLine, string]>([
    [{ type: 'scene', text: 'INT. HOUSE - DAY #12#' }, 'INT. HOUSE - DAY #12#'],
    [{ type: 'scene', text: 'SNIPER POV', forced: true }, 'SNIPER POV'],
    [{ type: 'character', text: '\t\tBRICK ^ ' }, 'BRICK'],
    [{ type: 'character', text: "MARA (CONT'D)" }, "MARA (CONT'D)"],
    [{ type: 'dialogue', text: '~Haul *away*' }, 'Haul away'],
    [{ type: 'parenthetical', text: '\t(beat)' }, '(beat)'],
    [{ type: 'centred', text: ' THE END ' }, 'THE END'],
    [{ type: 'action', text: '    Indented *action* [[note]]  ' }, '    Indented action'],
    [{ type: 'raw', text: '[[a note]]' }, '[[a note]]'],
  ])('%j', (line, plain) => {
    expect(plainText(line)).toBe(plain);
    expect(lineRuns(line).map((x) => x.text).join('')).toBe(plain);
  });

  it('lineRuns carries the emphasis', () => {
    expect(lineRuns({ type: 'dialogue', text: '~*sung*' })).toEqual([{ text: 'sung', italic: true }]);
  });
});

describe('fix round 1: an edited script never loses or gains a character of text', () => {
  const back = (s: Script) => parseFountain(serialiseFountain(s)).lines.map((l) => [l.type, l.text]);

  it('C1a: a leading character of the text is never read as a forcing mark', () => {
    for (const text of ['!wow', '.5 seconds', '>no', '#1 fan', '@bob says', '/* not sure', '[[ hmm', '=)']) {
      const s: Script = { lines: [{ type: 'action', text: 'a.' }, { type: 'dialogue', text }], gaps: ['', '\n\n', '\n'] };
      expect(back(s)).toEqual([['action', 'a.'], ['action', text]]);
    }
  });

  it('C1a: a line that cannot keep its type does not change the next line', () => {
    const s: Script = {
      lines: [{ type: 'action', text: 'a.' }, { type: 'dialogue', text: '@bob says' }, { type: 'action', text: 'He leaves.' }],
      gaps: ['', '\n\n', '\n', '\n'],
    };
    expect(back(s)).toEqual([['action', 'a.'], ['action', '@bob says'], ['action', 'He leaves.']]);
  });

  it('C1b: a mark never leaks into the text', () => {
    const emptied: Script = { lines: [{ type: 'action', text: 'a.' }, { type: 'scene', text: '', forced: true }], gaps: ['', '\n\n', '\n'] };
    expect(serialiseFountain(emptied)).toBe('a.\n\n\n');
    const later: Script = { lines: [{ type: 'scene', text: '...later', forced: true }], gaps: ['', '\n'] };
    expect(back(later)).toEqual([['action', '...later']]);
    const underDialogue: Script = {
      lines: [{ type: 'character', text: 'BOB' }, { type: 'dialogue', text: 'Hi.' }, { type: 'action', text: 'BANG', forced: true }, { type: 'centred', text: 'END', forced: true }],
      gaps: ['', '\n', '\n', '\n', '\n'],
    };
    expect(back(underDialogue).map(([, t]) => t)).toEqual(['BOB', 'Hi.', 'BANG', 'END']);
  });

  it('I3: a neighbour moved into a new context keeps its text (only its mark changes)', () => {
    const s = parseFountain('BOB\nHi.\n\n!LOUD NOISE\n');
    const deleted = deleteLine(s, 1);
    expect(serialiseFountain(deleted)).toBe('@BOB\n\n!LOUD NOISE\n');
    expect(back(deleted)).toEqual([['character', 'BOB'], ['action', 'LOUD NOISE']]);
    const s2 = parseFountain('\nBOB\n!wow\n');
    expect(back(deleteLine(s2, 0))).toEqual([['action', '!wow']]);
  });

  it('I3: an unedited neighbour that would lose its type gets the mark that keeps it', () => {
    const s = parseFountain('BOB\nHi.\n');
    const out = serialiseFountain(deleteLine(s, 1));
    expect(out).toBe('@BOB\n');
  });

  it('I1 ruling: dialogue typed as an unclosed /* or [[ means what Fountain says, and keeps every byte', () => {
    const s = parseFountain('BOB\nHi.\n\nHe leaves.\n\nINT. B\n');
    const edited = settle({ ...s, lines: s.lines.map((l, i) => (i === 1 ? editText(l, '/* not sure') : l)) });
    expect(edited.lines.map((l) => [l.type, l.text])).toEqual([
      ['character', 'BOB'],
      ['raw', '/* not sure'],
      ['raw', 'He leaves.'],
      ['raw', 'INT. B'],
    ]);
    expect(serialiseFountain(edited)).toBe('BOB\n/* not sure\n\nHe leaves.\n\nINT. B\n');
  });

  it('M3: a BOM at the start of line 0’s text is kept', () => {
    const s: Script = { lines: [{ type: 'action', text: '﻿Hello' }], gaps: ['', '\n'] };
    expect(back(s)).toEqual([['action', '﻿Hello']]);
  });

  it('M8: editText refuses a line break', () => {
    expect(() => editText({ type: 'action', text: 'a' }, 'a\nb')).toThrow(RangeError);
    expect(() => editText({ type: 'action', text: 'a' }, 'a\rb')).toThrow(RangeError);
  });
});

describe('settle', () => {
  it('is the script as a reload reads it, and settling twice changes nothing', () => {
    const s = parseFountain('BOB\nHi.\n\nShe goes.\n');
    const changed = settle({ ...s, lines: s.lines.map((l, i) => (i === 1 ? retype(l, 'transition') : l)) });
    expect(changed.lines.map((l) => [l.type, l.text])).toEqual([
      ['character', 'BOB'],
      ['dialogue', 'HI.'],
      ['action', 'She goes.'],
    ]);
    expect(settle(changed)).toEqual(changed);
  });

  it('keeps an empty line in place (it writes nothing) so the line being typed does not vanish', () => {
    const s = settle({ lines: [{ type: 'scene', text: 'INT. A - DAY' }, { type: 'action', text: '' }], gaps: ['', '\n\n', '\n'] });
    expect(s.lines).toEqual([{ type: 'scene', text: 'INT. A - DAY', source: 'INT. A - DAY' }, { type: 'action', text: '' }]);
    expect(serialiseFountain(s)).toBe('INT. A - DAY\n\n\n');
  });

  it('leaves an unedited script as parsed', () => {
    const s = parseFountain('Title: X\n\nINT. A - DAY\n\nBOB\n(beat)\nHi.\n');
    expect(settle(s)).toEqual(s);
  });
});

describe('line helpers', () => {
  const s = parseFountain('﻿A.\n\nB.\n\nC.\n');
  const srcs = (x: Script) => serialiseFountain(x);

  it('insertLine puts the gap before the new line (after it at the top)', () => {
    expect(srcs(insertLine(s, 1, { type: 'action', text: 'x.' }, '\n\n'))).toBe('﻿A.\n\nx.\n\nB.\n\nC.\n');
    expect(srcs(insertLine(s, 3, { type: 'action', text: 'x.' }, '\n\n'))).toBe('﻿A.\n\nB.\n\nC.\n\nx.\n');
    expect(srcs(insertLine(s, 0, { type: 'action', text: 'x.' }, '\n\n'))).toBe('﻿x.\n\nA.\n\nB.\n\nC.\n');
    expect(srcs(insertLine(parseFountain(''), 0, { type: 'action', text: 'x.' }, '\n'))).toBe('x.\n');
  });

  it('deleteLine keeps the gap before, and never drops the first or last gap', () => {
    expect(srcs(deleteLine(s, 0))).toBe('﻿B.\n\nC.\n');
    expect(srcs(deleteLine(s, 1))).toBe('﻿A.\n\nC.\n');
    expect(srcs(deleteLine(s, 2))).toBe('﻿A.\n\nB.\n');
    expect(srcs(deleteLine(parseFountain('\nA.\n\n'), 0))).toBe('\n\n\n');
  });

  it('joinLines joins a line with the next; splitLine splits it with the gap given', () => {
    expect(srcs(joinLines(parseFountain('a.\nb.\n'), 0))).toBe('a.b.\n');
    // across a blank line nothing is joined: removeBlankLine takes the blank lines out first (N5)
    expect(joinLines(s, 1)).toBe(s);
    // 'B' straight before another line reads as a character, so the action gets its mark
    expect(srcs(splitLine(s, 1, 1, 'action', '\n'))).toBe('﻿A.\n\n!B\n.\n\nC.\n');
  });
});

describe('fix round 2 (re-review N1 to N5)', () => {
  const marked = 'BOB\nHi.\n\n.SNIPER POV\n\n@McCLANE\nYo.\n\n> THE END <\n\n!LOUD\n';
  const edit = (s: Script, i: number, text: string) => ({ ...s, lines: s.lines.map((l, j) => (j === i ? editText(l, text) : l)) });

  it('N1: lines a typed /* swallows keep their bytes, marks included; closing it gives every type back', () => {
    let s = parseFountain(marked);
    s = settle(edit(s, 1, '/*Hi.'));
    expect(serialiseFountain(s)).toBe('BOB\n/*Hi.\n\n.SNIPER POV\n\n@McCLANE\nYo.\n\n> THE END <\n\n!LOUD\n');
    expect(s.lines.slice(2).map((l) => [l.type, l.text])).toEqual([
      ['raw', '.SNIPER POV'],
      ['raw', '@McCLANE'],
      ['raw', 'Yo.'],
      ['raw', '> THE END <'],
      ['raw', '!LOUD'],
    ]);
    s = settle(edit(s, 1, 'Hi.'));
    expect(serialiseFountain(s)).toBe(marked);
    expect(s).toEqual(parseFountain(marked));
  });

  it('N1: the same for a note', () => {
    const note = settle(edit(parseFountain('BOB\nHi.\n.SNIPER\n'), 1, '[[Hi.'));
    expect(serialiseFountain(note)).toBe('BOB\n[[Hi.\n.SNIPER\n');
    expect(serialiseFountain(settle(edit(note, 1, 'Hi.')))).toBe('BOB\nHi.\n.SNIPER\n');
  });

  it('N2: deleting a boneyard opener re-reads the lines as they are, with no ! added', () => {
    const s = settle(deleteLine(parseFountain('/*\n.SNIPER POV\n@McCLANE\n> THE END <\n!LOUD\n*/\n'), 0));
    expect(serialiseFountain(s)).toBe('.SNIPER POV\n@McCLANE\n> THE END <\n!LOUD\n*/\n');
  });

  it('N3: deleting the last line of an element keeps the blank line that separated elements', () => {
    expect(serialiseFountain(settle(deleteLine(parseFountain('BOB\nHi.\n\nMARY ^\nYo.\n'), 1)))).toBe('@BOB\n\nMARY ^\nYo.\n');
    expect(serialiseFountain(deleteLine(parseFountain('She runs.\nHe waits.\n\nINT. HOUSE - DAY\n'), 1))).toBe(
      'She runs.\n\nINT. HOUSE - DAY\n',
    );
  });

  it('N4: splitLine at offset 0 puts an empty line above and leaves the line untouched', () => {
    const s = splitLine(parseFountain('INT. HOUSE - DAY\n\nHe waits.\n'), 0, 0, 'action', '\n\n');
    expect(s.lines.map((l) => [l.type, l.text])).toEqual([['action', ''], ['scene', 'INT. HOUSE - DAY'], ['action', 'He waits.']]);
    expect(serialiseFountain(settle(s))).toBe('\n\nINT. HOUSE - DAY\n\nHe waits.\n');
    expect(settle(s).lines[1]!.type).toBe('scene');
  });

  it('N5: removeBlankLine takes one blank line out of a gap; joinLines refuses across blank lines', () => {
    const s = parseFountain('a.\n\n\n\nb.\n');
    expect(joinLines(s, 0)).toBe(s);
    const one = removeBlankLine(s, 1);
    expect(serialiseFountain(one)).toBe('a.\n\n\nb.\n');
    const none = removeBlankLine(removeBlankLine(one, 1), 1);
    expect(serialiseFountain(none)).toBe('a.\nb.\n');
    expect(removeBlankLine(none, 1)).toBe(none);
    expect(serialiseFountain(joinLines(none, 0))).toBe('a.b.\n');
    expect(serialiseFountain(removeBlankLine(parseFountain('a.\r\n \t\r\nb.\r\n'), 1))).toBe('a.\r\nb.\r\n');
    expect(serialiseFountain(removeBlankLine(parseFountain('﻿\n\na.\n'), 0))).toBe('﻿\na.\n');
    expect(removeBlankLine(parseFountain('a.\n'), 1)).toEqual(parseFountain('a.\n'));
  });

  it('M-b: insertLine refuses a line break', () => {
    expect(() => insertLine(parseFountain('A.\n'), 1, { type: 'action', text: 'B\nC' }, '\n\n')).toThrow(RangeError);
  });

  it('M-c: an empty line between a \\r gap and a \\n gap stays a blank line', () => {
    const s: Script = { lines: [{ type: 'action', text: 'a.' }, { type: 'action', text: '' }, { type: 'action', text: 'b.' }], gaps: ['', '\r', '\n', '\n'] };
    expect(parseFountain(serialiseFountain(s)).gaps[1]).toBe('\r\n\n');
    expect(serialiseFountain(s)).toBe('a.\r\n\nb.\n');
  });
});

describe('fix round 2: a new line inside a construct', () => {
  it('is written as it would be outside it, so closing the construct keeps its type', () => {
    const s: Script = {
      lines: [{ type: 'character', text: 'BOB' }, { type: 'dialogue', text: 'Hi.' }, { type: 'scene', text: 'snow field' }, { type: 'character', text: 'MARY' }],
      gaps: ['', '\n', '\n\n', '\n\n', '\n'],
    };
    const opened = settle({ ...s, lines: s.lines.map((l, i) => (i === 1 ? editText(l, '/*Hi.') : l)) });
    expect(serialiseFountain(opened)).toBe('BOB\n/*Hi.\n\n.snow field\n\n@MARY\n');
    const closed = settle({ ...opened, lines: opened.lines.map((l, i) => (i === 1 ? editText(l, 'Hi.') : l)) });
    expect(closed.lines.map((l) => [l.type, l.text])).toEqual([['character', 'BOB'], ['dialogue', 'Hi.'], ['scene', 'snow field'], ['character', 'MARY']]);
  });
});

// (review 2-3 M1) a regular expression anchored only at a line's end is quadratic on long runs of spaces
describe('long runs of spaces and tabs', () => {
  it.each([
    ['a' + ' '.repeat(40000) + 'b'],
    ['\t'.repeat(40000) + 'x'],
    ['BOB' + ' '.repeat(40000) + 'x\nHi.'],
    ['BOB' + ' '.repeat(40000) + '^\nHi.'],
    ['INT. A' + ' '.repeat(40000) + '#1#'],
  ])('%#: read, written and printed in well under a second', (text) => {
    const t0 = performance.now();
    const s = parseFountain(text);
    expect(serialiseFountain(s)).toBe(text);
    s.lines.forEach((l) => plainText(l));
    printedRuns(s.lines[0]!);
    retype(s.lines[0]!, 'parenthetical');
    expect(performance.now() - t0).toBeLessThan(500);
  });
});
