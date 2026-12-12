// The quiet warning button (the entry editor's Move to trash): its words, edge and focus ring are
// readable on the button and on the page in both themes (WCAG AA: 4.5:1 text, 3:1 edge and ring).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const light = css.slice(0, darkStart);
const dark = css.slice(darkStart, css.indexOf('\n}\n', darkStart));
const chosenDark = css.slice(css.indexOf(":root[data-theme='dark'] {"));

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

describe('the quiet warning button', () => {
  it('has a rule built on the warning colours', () => {
    const rule = /\.btn-warn-quiet\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('var(--warn-bg)');
    expect(rule).toContain('var(--warn-fg)');
    expect(rule).toContain('var(--warn-border)');
  });

  it('the dark theme chosen in Settings has the same border as the system dark theme', () => {
    expect(token(chosenDark, 'warn-border')).toBe(token(dark, 'warn-border'));
  });

  for (const [theme, block] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    it(`is readable in the ${theme} theme`, () => {
      const bg = token(block, 'warn-bg');
      const fg = token(block, 'warn-fg');
      const edge = token(block, 'warn-border');
      const ring = token(block, 'accent');
      for (const page of [token(block, 'bg'), token(block, 'surface')]) {
        expect(contrast(fg, bg), 'words on the button').toBeGreaterThanOrEqual(4.5);
        expect(contrast(edge, page), 'edge on the page').toBeGreaterThanOrEqual(3);
        expect(contrast(ring, page), 'focus ring on the page').toBeGreaterThanOrEqual(3);
        expect(contrast(ring, bg), 'focus ring beside the button').toBeGreaterThanOrEqual(3);
      }
    });
  }
});
