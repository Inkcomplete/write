// Turns docs/MANUAL.md into a small static site: one page per `##` section plus an index.
// Pure functions only (no file access), so the split, the names and the link rewriting are testable.
import { Marked, type Tokens } from 'marked';

export interface ManualOptions {
  /** Where files of the repository are shown, with no trailing slash. */
  repoBlob: string;
  /** The folder of the Markdown source inside the repository. */
  sourceDir: string;
}

export interface ManualPage {
  /** File name inside manual/, `index.html` for the index. */
  file: string;
  /** The heading text, e.g. "1. Start a book". */
  heading: string;
  /** `<title>` text. */
  title: string;
  /** Rendered body HTML, starting with the page's h1. */
  html: string;
}

export interface ManualAsset {
  /** Path in the repository, e.g. docs/screenshots/write.png. */
  from: string;
  /** Path inside manual/, e.g. screenshots/write.png. */
  to: string;
}

export interface Manual {
  pages: ManualPage[];
  assets: ManualAsset[];
  /** Anchors the Markdown links to but no heading has. */
  unresolved: string[];
}

export const MANUAL_TITLE = 'Inkcomplete manual';
export const REPO_BLOB = 'https://github.com/Inkcomplete/write/blob/main';

/** GitHub-style heading anchor: "1. Start a book" becomes "1-start-a-book". */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

/** File stem for a section heading: the leading number goes, so renumbering never renames a page. */
export function pageStem(heading: string): string {
  const stem = slugify(heading.replace(/^\d+\.\s+/, ''));
  return stem || 'section';
}

/** Plain text of a heading's inline Markdown (links, emphasis and code reduced to their words). */
function plainHeading(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .trim();
}

interface Section {
  heading: string;
  body: string;
}

/** Splits on `## ` headings outside fenced code. The text before the first one is the preface. */
export function splitSections(markdown: string): { preface: string; sections: Section[] } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const preface: string[] = [];
  const sections: { heading: string; lines: string[] }[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
    }
    const h2 = fence === null ? /^## +(.+?)\s*#*\s*$/.exec(line) : null;
    if (h2) sections.push({ heading: plainHeading(h2[1]!), lines: [] });
    else (sections.length ? sections[sections.length - 1]!.lines : preface).push(line);
  }
  return {
    preface: preface.join('\n'),
    sections: sections.map((s) => ({ heading: s.heading, body: s.lines.join('\n') })),
  };
}

const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function normalizePath(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/**
 * A link that leaves the manual (another site, GitHub, the app or its privacy page) opens in a
 * new tab, so the manual stays open; links between manual pages and to anchors stay in the tab.
 */
export const leavesManual = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('../') || href.startsWith('/');
// How deep the renderer is inside a link: a picture in one is not wrapped in another.
let inLink = 0;
export const NEW_TAB = ' target="_blank" rel="noopener noreferrer"';
export const NEW_TAB_NOTE = '<span class="sr-only"> (opens in a new tab)</span>';

/** Repository path of a link or image target written relative to the Markdown file. */
function repoPath(target: string, sourceDir: string): string {
  return normalizePath(target.startsWith('/') ? target : `${sourceDir}/${target}`);
}

export function buildManual(markdown: string, options: ManualOptions): Manual {
  const { preface, sections: all } = splitSections(markdown);
  // The hand-written contents list is replaced by the generated sidebar and index.
  const sections = all.filter((s) => s.heading.toLowerCase() !== 'contents');
  const sourceFile = `${options.sourceDir}/MANUAL.md`;

  // Pass 1: file names, and which page each heading anchor lives on.
  const files = new Set<string>(['index.html']);
  const pageFiles = sections.map((s) => {
    const stem = pageStem(s.heading);
    let file = `${stem}.html`;
    for (let n = 2; files.has(file); n++) file = `${stem}-${n}.html`;
    files.add(file);
    return file;
  });
  const anchorPage = new Map<string, string>();
  const sectionAnchors = new Set<string>();
  const used = new Set<string>();
  const unique = (text: string): string => {
    const base = slugify(text);
    let id = base;
    for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  const sectionIds: string[] = [];
  const innerIds: string[][] = [];
  sections.forEach((s, i) => {
    const id = unique(s.heading);
    sectionIds.push(id);
    anchorPage.set(id, pageFiles[i]!);
    sectionAnchors.add(id);
    const headings = new Marked().lexer(s.body).filter((t): t is Tokens.Heading => t.type === 'heading');
    innerIds.push(
      headings.map((h) => {
        const hid = unique(plainHeading(h.text));
        anchorPage.set(hid, pageFiles[i]!);
        return hid;
      }),
    );
  });
  anchorPage.set('', 'index.html');

  const assets = new Map<string, ManualAsset>();
  const unresolved = new Set<string>();

  const renderPage = (file: string, h1Id: string, headingText: string, body: string, ids: string[], demote: boolean): string => {
    const queue = [...ids];
    const rewrite = (href: string): string => {
      if (ABSOLUTE.test(href) || href === '') return href;
      if (href.startsWith('#')) {
        const id = decodeURIComponent(href.slice(1));
        const target = anchorPage.get(id);
        if (!target) {
          unresolved.add(href);
          return href;
        }
        if (target === file) return href;
        return sectionAnchors.has(id) ? target : `${target}#${id}`;
      }
      const hashAt = href.indexOf('#');
      const path = repoPath(hashAt < 0 ? href : href.slice(0, hashAt), options.sourceDir);
      const hash = hashAt < 0 ? '' : href.slice(hashAt);
      if (path === sourceFile) return hash ? rewrite(hash) : 'index.html';
      // The privacy page is part of the app's own site, one level up.
      if (path === 'public/privacy.html') return `../privacy.html${hash}`;
      return `${options.repoBlob}/${path}${hash}`;
    };

    const marked = new Marked({
      gfm: true,
      renderer: {
        heading({ tokens, depth, text }) {
          const inline = this.parser.parseInline(tokens);
          // The page's own section heading is the page h1, so headings inside it move up one level.
          const level = Math.min(6, Math.max(2, demote ? depth - 1 : depth));
          const id = queue.shift() ?? slugify(plainHeading(text));
          return `<h${level} id="${id}">${inline}</h${level}>\n`;
        },
        link({ href, title, tokens }) {
          const out = rewrite(href);
          const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
          const outward = leavesManual(out);
          inLink += 1;
          let inner: string;
          try {
            inner = this.parser.parseInline(tokens);
          } finally {
            inLink -= 1;
          }
          return `<a href="${out.replace(/"/g, '&quot;')}"${t}${outward ? NEW_TAB : ''}>${inner}${outward ? NEW_TAB_NOTE : ''}</a>`;
        },
        image({ href, title, text }) {
          let src = href;
          if (!ABSOLUTE.test(href)) {
            const from = repoPath(href, options.sourceDir);
            const inside = from.startsWith(`${options.sourceDir}/`);
            const to = inside ? from.slice(options.sourceDir.length + 1) : `assets/${from.split('/').pop()}`;
            assets.set(from, { from, to });
            src = to;
          }
          const t = title ? ` title="${title.replace(/"/g, '&quot;')}"` : '';
          const alt = escapeHtml(text);
          const img = `<img src="${src}" alt="${alt}"${t} loading="lazy">`;
          // A picture of the app is shown smaller than it is: pressing it opens the file itself, full size.
          if (inLink || ABSOLUTE.test(href)) return img;
          return `<a class="zoom" href="${src}" aria-label="Open the picture full size: ${alt}">${img}</a>`;
        },
      },
    });
    const h1 = `<h1 id="${h1Id}">${escapeHtml(headingText)}</h1>\n`;
    return h1 + marked.parse(body, { async: false });
  };

  const pages: ManualPage[] = sections.map((s, i) => {
    const file = pageFiles[i]!;
    return { file, heading: s.heading, title: `${s.heading} · ${MANUAL_TITLE}`, html: renderPage(file, sectionIds[i]!, s.heading, s.body, innerIds[i]!, true) };
  });

  // Index: the preface (its `# ` title becomes the h1) and a generated contents list.
  const titleMatch = /^# +(.+?)\s*$/m.exec(preface);
  const indexHeading = titleMatch ? plainHeading(titleMatch[1]!) : 'Inkcomplete user manual';
  const intro = preface.replace(/^# .*$/m, '').trim();
  const contents =
    `<h2 id="contents">Contents</h2>\n<ol class="contents">\n` +
    pages.map((p) => `<li><a href="${p.file}">${escapeHtml(p.heading.replace(/^\d+\.\s+/, ''))}</a></li>`).join('\n') +
    `\n</ol>\n`;
  const indexBody = renderPage('index.html', slugify(indexHeading), indexHeading, intro, [], false);
  pages.unshift({
    file: 'index.html',
    heading: indexHeading,
    title: MANUAL_TITLE,
    html: indexBody + contents,
  });

  return { pages, assets: [...assets.values()], unresolved: [...unresolved] };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The full HTML document for one page, with the sidebar and the previous and next links. */
export function renderDocument(manual: Manual, index: number): string {
  const { pages } = manual;
  const page = pages[index]!;
  const label = (p: ManualPage): string => (p.file === 'index.html' ? 'Contents' : p.heading);
  const side = pages
    .map((p, i) => {
      const current = i === index ? ' aria-current="page"' : '';
      return `<li><a href="${p.file}"${current}>${escapeHtml(label(p))}</a></li>`;
    })
    .join('\n');
  const prev = pages[index - 1];
  const next = pages[index + 1];
  const pager = [
    prev ? `<a class="prev" href="${prev.file}" rel="prev"><span>Previous</span> ${escapeHtml(label(prev))}</a>` : '',
    next ? `<a class="next" href="${next.file}" rel="next"><span>Next</span> ${escapeHtml(label(next))}</a>` : '',
  ].join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(page.title)}</title>
<link rel="canonical" href="https://inkcomplete.github.io/write/manual/${page.file === 'index.html' ? '' : page.file}">
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="manual.css">
<script src="manual.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
<header class="bar">
<!-- The brand and Back to the app lead to the app on this site: the same tab. -->
<a class="brand" href="../"><img src="../icon.svg" alt="" width="24" height="24"> Inkcomplete</a>
<span class="bar-title">User manual</span>
<a class="to-app" href="../">Back to the app</a>
</header>
<div class="layout">
<nav class="side" aria-label="Manual pages">
<details class="pages" open>
<summary>Pages</summary>
<ol>
${side}
</ol>
</details>
</nav>
<main id="main" tabindex="-1">
<article class="doc">
${page.html}
</article>
<nav class="pager" aria-label="Previous and next page">
${pager}
</nav>
</main>
</div>
<footer class="foot">
<p>Every book starts unfinished. This manual is written in <a href="${REPO_BLOB}/docs/MANUAL.md"${NEW_TAB}>docs/MANUAL.md${NEW_TAB_NOTE}</a>. It loads nothing from other sites.</p>
</footer>
</body>
</html>
`;
}

/** Narrow screens start with the page list folded away; wide screens always show it. */
export const MANUAL_JS = `(function () {
  var pages = document.querySelector('details.pages');
  var narrow = window.matchMedia('(max-width: 860px)');
  function sync() { if (pages) pages.open = !narrow.matches; }
  sync();
  narrow.addEventListener('change', sync);
})();
`;

export const MANUAL_CSS = `:root {
  --bg: #f4f6f5;
  --surface: #ffffff;
  --border: #dde3e2;
  --fg: #1b2428;
  --fg-soft: #46535a;
  --muted: #56636a;
  --accent: #0f6b6b;
  --accent-strong: #0a4f4f;
  --accent-soft: #e3f0ef;
  --code-bg: #eaefee;
  color-scheme: light dark;
  font-family: 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  font-size: 16px;
  line-height: 1.6;
  color: var(--fg);
  background: var(--bg);
  -webkit-text-size-adjust: 100%;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111719;
    --surface: #182023;
    --border: #2a3538;
    --fg: #e4eae9;
    --fg-soft: #b4c0bf;
    --muted: #96a3a5;
    --accent: #5ec4bb;
    --accent-strong: #8fdad3;
    --accent-soft: #17393a;
    --code-bg: #1f2a2d;
  }
}
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); }
a { color: var(--accent); }
a:hover { color: var(--accent-strong); }
a:focus-visible, summary:focus-visible, main:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
main:focus-visible { outline: none; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.skip { position: absolute; left: 8px; top: -60px; padding: 8px 12px; background: var(--surface); border: 1px solid var(--accent); border-radius: 6px; z-index: 10; }
.skip:focus { top: 8px; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; padding: 12px 24px; background: var(--surface); border-bottom: 1px solid var(--border); }
.brand { display: inline-flex; align-items: center; gap: 8px; font-weight: 600; font-size: 18px; color: var(--fg); text-decoration: none; }
.brand:hover { color: var(--accent-strong); }
.bar-title { color: var(--fg-soft); flex: 1; white-space: nowrap; }
.layout { display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 32px; max-width: 1140px; margin: 0 auto; padding: 24px; }
.side { align-self: start; position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow-y: auto; padding: 14px 8px 14px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; font-size: 15px; }
.side summary { display: none; font-weight: 600; cursor: pointer; }
.side ol { list-style: none; margin: 0; padding: 0; }
.side li { margin: 0; }
.side a { display: block; padding: 5px 10px; border-radius: 6px; color: var(--fg-soft); text-decoration: none; line-height: 1.35; }
.side a:hover { background: var(--accent-soft); color: var(--accent-strong); }
.side a[aria-current='page'] { background: var(--accent-soft); color: var(--accent-strong); font-weight: 600; box-shadow: inset 3px 0 0 var(--accent); }
main { min-width: 0; }
.doc { padding: 28px 32px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow-wrap: break-word; }
.doc h1 { margin: 0 0 16px; font-size: 28px; line-height: 1.2; font-weight: 600; }
.doc h2 { margin: 32px 0 8px; font-size: 21px; line-height: 1.3; font-weight: 600; }
.doc h3 { margin: 24px 0 6px; font-size: 17px; line-height: 1.3; font-weight: 600; }
.doc h4 { margin: 20px 0 6px; font-size: 16px; font-weight: 600; }
.doc p, .doc ul, .doc ol, .doc table, .doc pre, .doc blockquote { margin: 0 0 14px; }
.doc ul, .doc ol { padding-left: 24px; }
.doc li { margin-bottom: 4px; }
.doc ol.contents { columns: 2 280px; }
.doc img { max-width: 100%; height: auto; border: 1px solid var(--border); border-radius: 8px; }
.doc a.zoom { display: block; width: fit-content; max-width: 100%; border-radius: 8px; cursor: zoom-in; }
.doc a.zoom img { display: block; }
.doc code { font-size: 0.92em; padding: 1px 4px; background: var(--code-bg); border-radius: 4px; overflow-wrap: anywhere; }
.doc pre { padding: 12px 14px; background: var(--code-bg); border-radius: 8px; overflow-x: auto; }
.doc pre code { padding: 0; background: none; }
.doc blockquote { padding: 4px 16px; border-left: 3px solid var(--accent); background: var(--accent-soft); border-radius: 0 6px 6px 0; }
.doc blockquote p:last-child { margin-bottom: 0; }
.doc table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
.doc th, .doc td { padding: 6px 10px; border: 1px solid var(--border); text-align: left; vertical-align: top; }
.doc th { background: var(--accent-soft); }
.doc hr { border: 0; border-top: 1px solid var(--border); margin: 24px 0; }
.pager { display: flex; justify-content: space-between; gap: 12px; margin-top: 16px; }
.pager a { display: block; max-width: 48%; padding: 10px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; text-decoration: none; }
.pager a:hover { border-color: var(--accent); }
.pager span { display: block; font-size: 13px; color: var(--muted); }
.pager .next { margin-left: auto; text-align: right; }
.foot { max-width: 1140px; margin: 0 auto; padding: 0 24px 32px; color: var(--muted); font-size: 14px; }
@media (max-width: 860px) {
  .layout { grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 12px; }
  .side { position: static; max-height: none; padding: 10px 12px; }
  .side summary { display: list-item; padding: 4px 0; }
  .side details[open] summary { margin-bottom: 6px; }
  .doc { padding: 20px 16px; }
  .bar { padding: 10px 12px; }
  .pager { flex-direction: column; }
  .pager a { max-width: none; }
  .pager .next { margin-left: 0; }
}
`;

/**
 * Manual pages whose heading changed, old file name → new: the old address still leads to the page
 * (search engines and bookmarks). Section 29 said “note pages” before they were called sketchpads
 * (owner, sideworld-menu second task).
 */
export const MOVED_PAGES: Readonly<Record<string, string>> = {
  'procrastinote-note-pages.html': 'procrastinote-sketchpads.html',
};

/** A page that sends the reader on to `to` (same folder) at once, with a link for when it does not. */
export function renderMoved(to: string): string {
  const href = escapeHtml(to);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${href}">
<title>This page has moved</title>
<link rel="canonical" href="https://inkcomplete.github.io/write/manual/${href}">
</head>
<body>
<p>This page has moved: <a href="${href}">${href}</a>.</p>
</body>
</html>
`;
}
