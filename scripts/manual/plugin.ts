// Vite plugin: builds the manual site from docs/MANUAL.md and the About page from README.md.
// The Markdown files stay the only source.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { ABOUT_CSS, buildAbout, renderAbout } from './about.ts';
import { buildManual, MANUAL_CSS, MANUAL_JS, MOVED_PAGES, renderDocument, renderMoved, REPO_BLOB } from './manual.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

export function manualSite(root = process.cwd()): Plugin {
  const load = () => {
    const manual = buildManual(readFileSync(resolve(root, 'docs/MANUAL.md'), 'utf8'), {
      repoBlob: REPO_BLOB,
      sourceDir: 'docs',
    });
    const files = new Map<string, string | Buffer>();
    manual.pages.forEach((page, i) => files.set(page.file, renderDocument(manual, i)));
    files.set('manual.css', MANUAL_CSS);
    files.set('manual.js', MANUAL_JS);
    for (const asset of manual.assets) files.set(asset.to, readFileSync(resolve(root, asset.from)));
    // Old addresses of renamed pages: served and published, but not listed for search engines.
    const moved = new Map(Object.entries(MOVED_PAGES).map(([from, to]) => [from, renderMoved(to)] as const));
    return { files, moved, unresolved: manual.unresolved };
  };
  const loadAbout = () => {
    const about = buildAbout(readFileSync(resolve(root, 'README.md'), 'utf8'));
    const files = new Map<string, string | Buffer>();
    files.set('index.html', renderAbout(about));
    files.set('about.css', ABOUT_CSS);
    for (const asset of about.assets) files.set(asset.to, readFileSync(resolve(root, asset.from)));
    return files;
  };
  const sites: Record<string, () => Map<string, string | Buffer>> = {
    manual: () => {
      const { files, moved } = load();
      return new Map([...moved, ...files]);
    },
    about: loadAbout,
  };

  return {
    name: 'inkcomplete-manual',
    generateBundle() {
      const { files, moved, unresolved } = load();
      for (const link of unresolved) this.warn(`docs/MANUAL.md links to ${link}, but no heading has that anchor.`);
      for (const [name, source] of [...moved, ...files]) this.emitFile({ type: 'asset', fileName: `manual/${name}`, source });
      for (const [name, source] of loadAbout()) this.emitFile({ type: 'asset', fileName: `about/${name}`, source });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap([...files.keys()]) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        const m = /^(?:\/write)?\/(manual|about)(?:\/(.*))?$/.exec(url);
        if (!m) return next();
        if (m[2] === undefined) {
          res.statusCode = 301;
          res.setHeader('Location', `/write/${m[1]}/`);
          return res.end();
        }
        const name = decodeURIComponent(m[2]) || 'index.html';
        const file = sites[m[1]!]!().get(name);
        if (file === undefined) return next();
        const ext = name.slice(name.lastIndexOf('.'));
        res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
        res.end(file);
      });
    },
    configurePreviewServer(server) {
      // The built pages are served from dist/ as they are; like GitHub Pages, the folder's address
      // without its slash moves to the one with it (otherwise preview would answer with the app).
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        const m = /^\/write\/(manual|about)$/.exec(url);
        if (!m) return next();
        res.statusCode = 301;
        res.setHeader('Location', `/write/${m[1]}/`);
        res.end();
      });
    },
  };
}

/** Where the built site is published; search engines read these addresses from sitemap.xml. */
export const SITE = 'https://inkcomplete.github.io/write/';

/** The site's pages for search engines: the app, About, privacy and every page of the manual. */
export function sitemap(manualFiles: readonly string[]): string {
  const pages = ['', 'about/', 'privacy.html', 'manual/'];
  for (const name of [...manualFiles].sort()) if (name.endsWith('.html') && name !== 'index.html') pages.push(`manual/${name}`);
  const urls = pages.map((p) => `<url><loc>${SITE}${p}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
