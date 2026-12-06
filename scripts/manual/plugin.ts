// Vite plugin: builds the manual site from docs/MANUAL.md. The Markdown file stays the only source.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { buildManual, MANUAL_CSS, MANUAL_JS, renderDocument, REPO_BLOB } from './manual.ts';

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
    return { files, unresolved: manual.unresolved };
  };

  return {
    name: 'inkcomplete-manual',
    generateBundle() {
      const { files, unresolved } = load();
      for (const link of unresolved) this.warn(`docs/MANUAL.md links to ${link}, but no heading has that anchor.`);
      for (const [name, source] of files) this.emitFile({ type: 'asset', fileName: `manual/${name}`, source });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        const m = /^(?:\/write)?\/manual(?:\/(.*))?$/.exec(url);
        if (!m) return next();
        if (m[1] === undefined) {
          res.statusCode = 301;
          res.setHeader('Location', '/write/manual/');
          return res.end();
        }
        const name = decodeURIComponent(m[1]) || 'index.html';
        const file = load().files.get(name);
        if (file === undefined) return next();
        const ext = name.slice(name.lastIndexOf('.'));
        res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
        res.end(file);
      });
    },
  };
}
