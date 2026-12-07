import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { POSTIT_COLOURS } from '../notes/types';

const css = readFileSync(resolve(process.cwd(), 'src/app/app.css'), 'utf8');
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const light = css.slice(0, darkStart);
const dark = css.slice(darkStart, css.indexOf('\n}\n', darkStart));
const section = css.slice(css.indexOf('/* ---------- Post-it notes ---------- */'), css.indexOf('/* ---------- End of post-it notes ---------- */'));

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

describe('post-it colours', () => {
  for (const [theme, block] of [
    ['light', light],
    ['dark', dark],
  ] as const) {
    it(`every post-it’s text is readable on its paper in the ${theme} theme (at least 4.5:1)`, () => {
      for (const c of POSTIT_COLOURS) {
        token(block, `postit-${c}-edge`);
        const ratio = contrast(token(block, `postit-${c}-fg`), token(block, `postit-${c}-bg`));
        expect(ratio, `${c} in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`the words a note is on stay readable in the ${theme} theme`, () => {
      expect(contrast(token(block, 'fg'), token(block, 'postit-mark-bg'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token(block, 'fg'), token(block, 'postit-mark-active-bg'))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token(block, 'postit-mark-underline'), token(block, 'postit-mark-bg'))).toBeGreaterThanOrEqual(3);
    });
  }

  it('every colour has a post-it style', () => {
    for (const c of POSTIT_COLOURS) expect(section).toContain(`.postit-${c} {`);
  });

  it('the post-it styles use only design tokens for colour', () => {
    expect(section.length).toBeGreaterThan(500);
    const rules = section.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(rules).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i);
    // Named colours: only `transparent`, `currentColor` and the forced-colours system colours.
    const values = [...rules.matchAll(/(?:color|background|border(?:-[a-z]+)?|outline|text-decoration|box-shadow|fill|stroke)\s*:\s*([^;{}]+)/gi)].map((m) => m[1]!);
    for (const v of values) {
      const words = v.replace(/var\(--[a-z0-9-]+\)/gi, '').match(/[a-z][a-z-]*/gi) ?? [];
      for (const w of words) {
        expect(
          ['transparent', 'currentcolor', 'canvastext', 'canvas', 'solid', 'dashed', 'none', 'underline', 'linear-gradient', 'to', 'top', 'left', 'px', 'inherit'].includes(w.toLowerCase()),
          `${w} in “${v.trim()}”`,
        ).toBe(true);
      }
    }
  });

  it('under forced colours every post-it has a visible border', () => {
    const forced = section.slice(section.indexOf('@media (forced-colors: active)'));
    expect(forced).toMatch(/\.postit\b[^{]*\{\s*border:\s*1px solid CanvasText;/);
  });
});
