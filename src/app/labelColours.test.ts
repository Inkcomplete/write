import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LABEL_COLOURS } from '../project/types';

const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const light = css.slice(0, darkStart);
const dark = css.slice(darkStart, css.indexOf('\n}\n', darkStart));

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

describe('label colours', () => {
  for (const [theme, block] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    it(`every label’s name is readable on its pill in the ${theme} theme (at least 4.5:1)`, () => {
      for (const c of LABEL_COLOURS) {
        const ratio = contrast(token(block, `label-${c}-fg`), token(block, `label-${c}-bg`));
        expect(ratio, `${c} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it('every colour has a pill style', () => {
    for (const c of LABEL_COLOURS) expect(css).toContain(`.label-${c}`);
  });
});
