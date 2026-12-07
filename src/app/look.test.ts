import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SPACINGS,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  TYPEFACES,
  USUAL_LOOK,
  WIDTHS,
  completeLook,
  isUsualLook,
  manuscriptAttributes,
  pageColumn,
  readLook,
} from './look';

const root = join(__dirname, '..', '..');

describe('the look of the writing page', () => {
  it('the usual look is the page as it was: 18 px, spacing 1.7, a column of 620 px', () => {
    expect(USUAL_LOOK).toEqual({ font: 'literata', size: 18, leading: 'normal', measure: 'normal' });
    expect(SPACINGS.find((s) => s.id === 'normal')?.lineHeight).toBe(1.7);
    expect(isUsualLook(completeLook({}))).toBe(true);
    // Nothing chosen: no variable, no attribute, no column; the stylesheet's own values hold.
    expect(manuscriptAttributes(USUAL_LOOK)).toEqual({});
    expect(pageColumn(USUAL_LOOK)).toBeUndefined();
  });

  it('the choices are the ones the rulings name, with their values', () => {
    expect(TYPEFACES.map((t) => t.label)).toEqual([
      'Literata',
      'Source Serif 4',
      'EB Garamond',
      'IBM Plex Sans',
      'Atkinson Hyperlegible',
      'Courier Prime (typewriter)',
      'OpenDyslexic',
      "Your device's serif",
      "Your device's sans-serif",
    ]);
    expect(SPACINGS.map((s) => [s.label, s.lineHeight])).toEqual([
      ['Tight', 1.4],
      ['Normal', 1.7],
      ['Loose', 1.9],
      ['Double', 2],
    ]);
    expect(WIDTHS.map((w) => [w.label, w.em])).toEqual([
      ['Narrow', 28.5],
      ['Normal', 34.5],
      ['Wide', 42.5],
    ]);
    expect([TEXT_SIZE_MIN, TEXT_SIZE_MAX]).toEqual([14, 28]);
  });

  it('a chosen look sets the four variables, in em of the text size for the width, and never wider than the space', () => {
    const look = completeLook({ font: 'eb-garamond', size: 20, leading: 'loose', measure: 'wide' });
    expect(manuscriptAttributes(look)).toEqual({
      style: "--write-font: 'EB Garamond', var(--serif); --write-size: 20px; --write-leading: 1.9; --write-measure: min(42.5em, 100%);",
    });
    expect(pageColumn(look)).toBe('850px');
    // Any one choice away from the usual sets all four, so the page is whole.
    expect(manuscriptAttributes(completeLook({ size: 24 }))).toEqual({
      style: '--write-font: var(--serif); --write-size: 24px; --write-leading: 1.7; --write-measure: min(34.5em, 100%);',
    });
  });

  it('Double spacing is 2.0 with no paragraph gap and a first-line indent (marked for the stylesheet)', () => {
    const attrs = manuscriptAttributes(completeLook({ leading: 'double' }));
    expect(attrs['data-spacing']).toBe('double');
    expect(attrs.style).toContain('--write-leading: 2;');
    expect(manuscriptAttributes(completeLook({ leading: 'loose' }))['data-spacing']).toBeUndefined();
  });

  it('the device faces load nothing; the bundled ones fall back to the stacks the page used', () => {
    const stack = (id: string) => TYPEFACES.find((t) => t.id === id)!.stack;
    expect(stack('literata')).toBe('var(--serif)');
    expect(stack('ibm-plex-sans')).toBe('var(--sans)');
    expect(stack('courier-prime')).toBe('var(--script)');
    expect(stack('device-serif')).not.toMatch(/Literata|Source|Garamond|var\(/);
    expect(stack('device-sans')).not.toMatch(/Plex|Atkinson|var\(/);
  });

  it('unknown or out-of-range values read as nothing chosen, one by one', () => {
    expect(readLook({ font: 'comic-sans', size: 13, leading: 'airy', measure: 'normal' })).toEqual({ measure: 'normal' });
    expect(readLook({ size: 28 })).toEqual({ size: 28 });
    expect(readLook({ size: 29 })).toEqual({});
    expect(readLook({ size: 18.5 })).toEqual({});
    expect(readLook({ size: '18' })).toEqual({});
    expect(readLook({ font: 'toString' })).toEqual({});
    expect(readLook('garbage')).toEqual({});
    expect(readLook(null)).toEqual({});
    expect(completeLook(readLook({ font: 'x', size: 99 }))).toEqual(USUAL_LOOK);
  });
});

describe('the font files', () => {
  const css = readFileSync(join(root, 'src/app/fonts.css'), 'utf8');
  const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  const family = (face: string) => /font-family:\s*'([^']+)'/.exec(face)?.[1];

  it('every @font-face swaps, and names a file of the app under the base path that is there', () => {
    expect(faces.length).toBeGreaterThan(0);
    for (const face of faces) {
      expect(face).toContain('font-display: swap;');
      const urls = [...face.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]!.replace(/['"]/g, ''));
      expect(urls.length).toBe(1);
      // Root-relative: the build puts the base path (/write/) in front; never a scheme or //.
      expect(urls[0]).toMatch(/^\/fonts\/[a-z0-9-]+\/[a-z0-9-]+\.woff2$/);
      expect(existsSync(join(root, 'public', urls[0]!))).toBe(true);
    }
    expect(css).not.toMatch(/@import|https?:|url\(\s*['"]?\/\//);
  });

  it('every bundled typeface has regular, italic, bold and bold italic, and Plex 400, 600 and 700', () => {
    const styles = (name: string) =>
      faces
        .filter((f) => family(f) === name)
        .map((f) => `${/font-weight:\s*(\d+)/.exec(f)?.[1]} ${/font-style:\s*(\w+)/.exec(f)?.[1]}`);
    for (const name of ['Literata', 'Source Serif 4', 'EB Garamond', 'Atkinson Hyperlegible', 'Courier Prime', 'OpenDyslexic']) {
      expect(new Set(styles(name))).toEqual(new Set(['400 normal', '400 italic', '700 normal', '700 italic']));
    }
    expect(new Set(styles('IBM Plex Sans'))).toEqual(new Set(['400 normal', '600 normal', '700 normal']));
    // Every face a choice names is declared.
    for (const t of TYPEFACES) {
      const named = /^'([^']+)'/.exec(t.stack)?.[1];
      if (named) expect(styles(named).length).toBeGreaterThan(0);
    }
  });

  it('every font folder holds its licence, the SIL Open Font License 1.1, and only files the CSS names', () => {
    const named = new Set(faces.map((f) => /url\('?([^')]*)'?\)/.exec(f)![1]));
    const folders = readdirSync(join(root, 'public/fonts'));
    expect(folders.sort()).toEqual(
      ['atkinson-hyperlegible', 'courier-prime', 'eb-garamond', 'ibm-plex-sans', 'literata', 'opendyslexic', 'source-serif-4'],
    );
    for (const folder of folders) {
      const files = readdirSync(join(root, 'public/fonts', folder));
      expect(files).toContain('OFL.txt');
      expect(readFileSync(join(root, 'public/fonts', folder, 'OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
      for (const file of files.filter((f) => f !== 'OFL.txt')) expect(named.has(`/fonts/${folder}/${file}`)).toBe(true);
    }
  });
});
