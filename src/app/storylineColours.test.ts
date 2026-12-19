// The storyline colours (Plotris storylines): each line, dot and card edge stands out from the board
// (at least 3:1 on --surface, WCAG 1.4.11) in the light theme, the dark theme and the dark theme set
// by hand.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STORYLINE_COLOURS } from '../plot/types';

const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const handStart = css.indexOf(":root[data-theme='dark'] {");
const blocks = {
  light: css.slice(0, darkStart),
  dark: css.slice(darkStart, css.indexOf('\n}\n', darkStart)),
  'dark (chosen)': css.slice(handStart, css.indexOf('\n}\n', handStart)),
};

function token(block: string, name: string): string {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block);
  if (!m) throw new Error(`--${name} is missing`);
  return m[1]!;
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('storyline colours', () => {
  for (const [theme, block] of Object.entries(blocks)) {
    it(`every storyline colour is at least 3:1 on the board in the ${theme} theme`, () => {
      for (const c of STORYLINE_COLOURS) expect(contrast(token(block, `line-${c}`), token(block, 'surface')), `${c} in ${theme}`).toBeGreaterThanOrEqual(3);
    });
  }
});
