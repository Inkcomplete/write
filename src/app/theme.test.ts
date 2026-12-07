// The light or dark theme (owner, step 7): kept on this device only, applied before the first paint.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { THEME_KEY, applyTheme, chosenTheme, setTheme } from './theme';

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

const css = readFileSync(join(__dirname, 'app.css'), 'utf8');
const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');

describe('the theme', () => {
  it('is “Same as this device” until chosen: no attribute, nothing stored (today’s behaviour)', () => {
    expect(chosenTheme()).toBe('device');
    applyTheme();
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it('Light and Dark are kept on this device and set on the page; Same as this device forgets the choice', () => {
    setTheme('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    setTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(chosenTheme()).toBe('light');
    setTheme('device');
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('anything else stored reads as Same as this device', () => {
    localStorage.setItem(THEME_KEY, 'purple');
    expect(chosenTheme()).toBe('device');
  });

  it('is applied in index.html before the app’s script and its styles load (no flash of the other theme)', () => {
    const inline = /<script>([\s\S]*?)<\/script>/.exec(html);
    expect(inline).not.toBeNull();
    expect(inline![1]).toContain(THEME_KEY);
    expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('type="module"'));
    // The inline script does what applyTheme does.
    localStorage.setItem(THEME_KEY, 'dark');
    new Function(inline![1]!)();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('the dark colours chosen by hand are exactly the dark colours of a dark device', () => {
    const block = (start: string) => {
      const at = css.indexOf(start);
      const open = css.indexOf('{', at + start.length - 1);
      const body = css.slice(open + 1, css.indexOf('}', open));
      return body.replace(/\s+/g, ' ').trim();
    };
    const device = block("@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {");
    const chosen = block(":root[data-theme='dark'] {");
    expect(device.length).toBeGreaterThan(500);
    expect(chosen).toBe(device);
  });
});
