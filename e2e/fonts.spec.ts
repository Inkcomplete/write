// The typefaces are files of the app (step 7, F12–F14): the built site names nothing on another
// origin that a browser would fetch, every font file the CSS names is there, and the service worker
// precaches them all, so every face works offline.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { APP_ORIGIN } from './helpers/app';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const dist = fileURLToPath(new URL('../dist', import.meta.url));

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

/** A URL that leaves the site: with a scheme (other than data:) or protocol-relative. */
const offOrigin = (url: string) => /^\s*['"]?\s*(\/\/|[a-z][a-z0-9+.-]*:)/i.test(url) && !/^\s*['"]?\s*data:/i.test(url);

test('the built site fetches nothing from another origin, and every font file it names is there', () => {
  const files = filesIn(dist);
  const css = files.filter((f) => f.endsWith('.css'));
  const html = files.filter((f) => f.endsWith('.html'));
  expect(css.length).toBeGreaterThan(0);
  expect(html.length).toBeGreaterThan(0);

  const fontsNamed = new Set<string>();
  for (const file of css) {
    const text = readFileSync(file, 'utf8');
    for (const [, url] of text.matchAll(/url\(([^)]*)\)/g)) {
      expect(offOrigin(url!), `${relative(dist, file)}: url(${url})`).toBe(false);
      const path = url!.replace(/['"\s]/g, '');
      if (path.endsWith('.woff2')) fontsNamed.add(path);
    }
    for (const [, target] of text.matchAll(/@import\s+([^;]+);/g)) {
      expect(offOrigin(target!.replace(/^url\(/, '')), `${relative(dist, file)}: @import ${target}`).toBe(false);
    }
  }

  for (const file of html) {
    const text = readFileSync(file, 'utf8');
    const where = relative(dist, file);
    for (const [tag] of text.matchAll(/<(link|script|img|iframe|source|video|audio|embed|object)\b[^>]*>/gi)) {
      // A canonical link names the page's own published address for search engines; a browser fetches nothing from it.
      if (/^<link\b[^>]*\brel\s*=\s*["']canonical["']/i.test(tag)) {
        expect(tag, where).toMatch(/href="https:\/\/inkcomplete\.github\.io\/write\//);
        continue;
      }
      for (const [, , url] of tag.matchAll(/\b(href|src|srcset|data)\s*=\s*["']([^"']*)["']/gi)) {
        expect(offOrigin(url!), `${where}: ${tag}`).toBe(false);
      }
    }
    for (const [, url] of text.matchAll(/url\(([^)]*)\)/g)) expect(offOrigin(url!), `${where}: url(${url})`).toBe(false);
    expect(text, where).not.toMatch(/@import\s+(url\()?\s*['"]?\s*(https?:)?\/\//i);
  }

  // Every font the CSS names is under the base path and in dist/, and every face of the app is named.
  expect(fontsNamed.size).toBe(50);
  for (const url of fontsNamed) {
    expect(url).toMatch(/^\/write\/fonts\/[a-z0-9-]+\/[a-z0-9-]+\.woff2$/);
    expect(existsSync(join(dist, url.replace(/^\/write\//, ''))), url).toBe(true);
  }
  // Each family's licence ships next to its files.
  for (const family of readdirSync(join(dist, 'fonts'))) expect(existsSync(join(dist, 'fonts', family, 'OFL.txt'))).toBe(true);

  // The service worker precaches every font file, and still caches nothing at run time.
  const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
  for (const url of fontsNamed) expect(sw, url).toContain(`"${url.replace(/^\/write\//, '')}"`);
  // The one route is the app shell for navigations: no runtime cache was added for fonts.
  expect(sw.match(/registerRoute\(/g)).toHaveLength(1);
  expect(sw).toMatch(/registerRoute\(new \w+\.NavigationRoute/);
});

test('every typeface works with the network off once the app has been opened', async ({ context, page }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  const fonts = readdirSync(join(dist, 'fonts')).flatMap((family) =>
    readdirSync(join(dist, 'fonts', family))
      .filter((f) => f.endsWith('.woff2'))
      .map((f) => `fonts/${family}/${f}`),
  );
  const fetched = await page.evaluate(
    (urls) => Promise.all(urls.map((u) => fetch(u).then((r) => r.ok && r.headers.get('content-type')?.includes('font')))),
    fonts,
  );
  expect(fetched).toEqual(fonts.map(() => true));
});

test('changing the look fetches the chosen face from the app itself and nothing from another origin', async ({ context, page }) => {
  const foreign: string[] = [];
  const fonts: string[] = [];
  context.on('request', (r) => {
    const url = new URL(r.url());
    if (url.origin !== APP_ORIGIN && url.protocol !== 'data:') foreign.push(r.url());
    if (url.pathname.endsWith('.woff2')) fonts.push(url.pathname);
  });
  await page.goto('./');
  await page.getByLabel('Book title').fill('The Salt Road');
  await page.getByRole('button', { name: 'Create book' }).click();
  await page.getByRole('button', { name: 'Add scene' }).click();
  await page.getByLabel('Scene text').click();
  await page.keyboard.type('The river dropped in the night.');
  await page.getByRole('button', { name: 'How the page looks' }).click();
  const look = page.getByRole('dialog', { name: 'How the page looks' });
  await look.getByLabel('Typeface').selectOption({ label: 'Atkinson Hyperlegible' });
  await look.getByLabel('Text size').fill('22');
  const text = page.getByLabel('Scene text');
  await expect(text).toHaveCSS('font-size', '22px');
  await expect.poll(() => text.evaluate(() => document.fonts.check("22px 'Atkinson Hyperlegible'"))).toBe(true);
  expect(fonts).toContain('/write/fonts/atkinson-hyperlegible/atkinson-hyperlegible-latin-400-normal.woff2');
  // The interface keeps its own face.
  await expect(page.getByRole('button', { name: 'Add a note' })).toHaveCSS('font-family', /^"IBM Plex Sans"/);
  expect(foreign).toEqual([]);
});
