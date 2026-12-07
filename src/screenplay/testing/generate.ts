// Seeded generators for the screenplay property tests: random Fountain-ish texts, constructs, noise
// and odd Unicode. Test-only (this folder is left out of the path-literal scan).

/** mulberry32 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LINES = [
  'INT. HOUSE - DAY', 'EXT. FIELD - NIGHT #12#', 'EST. CITY', 'INT./EXT. CAR', 'INT/EXT CAR', 'I/E TRAIN',
  '.SNIPER POV', 'int. kitchen', 'BOB', 'BOB (V.O.)', "MARY (CONT'D)", '@McCLANE', 'BRICK ^', 'HANS (on the radio)',
  '(beat)', '(quietly)', 'Hello there.', '~Some lyrics', '  ', 'CUT TO:', '>FADE OUT.', '> THE END <', '>', '><',
  '!INT. NOT A HEADING', 'He walks in.', 'ALL CAPS ACTION', '[[a note]]', 'Text [[inline]] more', '[[open note',
  'close note]]', '/*', '*/', '/* bone */', 'He /* hidden */ waits.', '# Act One', '## Seq', '= synopsis', '===',
  'Title: Big Film', 'Author: Someone', '    continued value', 'Notes: x', '*italic* **bold** ***both*** _under_',
  '\\*escaped\\*', 'tab\there', 'trailing   ', '\ttabbed', '   ', '\t', 'ünïcödé ✓', '日本語の行', 'مرحبا',
  '😀 emoji 👩‍👩‍👧', 'é', '​ zero width', ' ', '  ls', '\u0000 nul', '\uD800 lone', '', '﻿',
  '...ellipsis', '.5 seconds', '@', '!', '~', '#', '=', '(', ')', '  @bob', '\t>CUT', '  > x <  ',
];
const ENDINGS = ['\n', '\n', '\n', '\n\n', '\n\n', '\r\n', '\r\n\r\n', '\r', '\n\n\n', '', '\n \n', '\n\t\n'];
const NOISE = [' ', '\t', '\r', '\n', '*', '_', '[', ']', '/', '>', '<', '.', '@', '!', '~', '#', '=', '(', ')', '^',
  '\\', ':', 'A', 'a', 'TO:', '﻿', ' ', 'INT. ', '\r\n'];

export function generate(r: () => number): string {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const mode = r();
  if (mode < 0.1) {
    // pure noise: random UTF-16 code units, lone surrogates included
    let s = '';
    for (let i = Math.floor(r() * 60); i > 0; i--) s += String.fromCharCode(Math.floor(r() * 0x10000));
    return s;
  }
  let s = r() < 0.1 ? '﻿' : '';
  for (let i = Math.floor(r() * 30); i > 0; i--) {
    let line = pick(LINES);
    if (r() < 0.15) {
      const at = Math.floor(r() * (line.length + 1));
      line = line.slice(0, at) + pick(NOISE) + line.slice(at);
    }
    s += line + pick(ENDINGS);
  }
  return s;
}

/**
 * A text like `generate`'s with a few very long lines in it: thousands of spaces, tabs or letters
 * around a Fountain line's marks, where a regular expression that backtracks would take seconds
 * (review 2-3 M1, M7). Kept apart from `generate` so the seeds of the other property tests still
 * make the texts they always made.
 */
export function generateLong(r: () => number): string {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const RUNS = [' ', '\t', ' \t', 'a', 'A', '*', '_', '[', '/'];
  let s = '';
  for (let i = 1 + Math.floor(r() * 6); i > 0; i--) {
    let line = pick(LINES);
    if (r() < 0.6) {
      const run = pick(RUNS).repeat(1000 + Math.floor(r() * 9000));
      const at = Math.floor(r() * (line.length + 1));
      line = line.slice(0, at) + run + line.slice(at);
    }
    s += line + pick(ENDINGS);
  }
  return s;
}
