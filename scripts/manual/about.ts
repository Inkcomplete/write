// Turns README.md into the About page (about/index.html): one plain page for people who would rather
// not read GitHub. The README stays the only text. Parts only developers need are marked in it with
// invisible comments, `<!-- about:skip -->` … `<!-- about:end -->`, and left out here.
// Pure functions only (no file access), like manual.ts, whose look and helpers this reuses.
import { Marked } from 'marked';
import { escapeHtml, MANUAL_CSS, REPO_BLOB, slugify, type ManualAsset } from './manual.ts';

export const SKIP = '<!-- about:skip -->';
export const SKIP_END = '<!-- about:end -->';
/** Where the app is published; a link to it in the README becomes a link within the site. */
export const SITE = 'https://inkcomplete.github.io/write/';
export const REPO = 'https://github.com/Inkcomplete/write';

export interface About {
  /** `<title>` text. */
  title: string;
  /** Plain text for `<meta name="description">`. */
  description: string;
  /** Rendered body HTML, starting with the README's h1. */
  html: string;
  /** Images to copy, `to` inside about/. */
  assets: ManualAsset[];
}

/** Drops every `<!-- about:skip -->` … `<!-- about:end -->` stretch (outside code fences). */
export function stripSkipped(markdown: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let skipping = false;
  let skipLine = 0;
  markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((line, i) => {
      const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        const marker = fenceMatch[1]!;
        if (fence === null) fence = marker;
        else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      }
      const trimmed = line.trim();
      if (fence === null && trimmed === SKIP) {
        if (skipping) throw new Error(`README.md line ${i + 1}: ${SKIP} inside another one (line ${skipLine}).`);
        skipping = true;
        skipLine = i + 1;
        return;
      }
      if (fence === null && trimmed === SKIP_END) {
        if (!skipping) throw new Error(`README.md line ${i + 1}: ${SKIP_END} without ${SKIP} before it.`);
        skipping = false;
        return;
      }
      if (!skipping) out.push(line);
    });
  // An unclosed marker would quietly drop the rest of the README.
  if (skipping) throw new Error(`README.md line ${skipLine}: ${SKIP} has no ${SKIP_END} after it.`);
  return out.join('\n');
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

/** Where a README link goes from about/index.html. */
export function aboutHref(href: string): string {
  if (href === '' || href.startsWith('#')) return href;
  // The app's own site: stay on it (and so work the same in dev, preview and production).
  if (href.startsWith(SITE)) return `../${href.slice(SITE.length)}`;
  if (ABSOLUTE.test(href)) return href;
  const hashAt = href.indexOf('#');
  const path = normalizePath(hashAt < 0 ? href : href.slice(0, hashAt));
  const hash = hashAt < 0 ? '' : href.slice(hashAt);
  if (path === 'README.md') return hash || '#';
  // The manual's anchors live on its many pages; its contents is the way in.
  if (path === 'docs/MANUAL.md') return '../manual/';
  if (path === 'public/privacy.html') return `../privacy.html${hash}`;
  return `${REPO_BLOB}/${path}${hash}`;
}

/** Plain text of a line of inline Markdown. */
function plain(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildAbout(readme: string): About {
  const markdown = stripSkipped(readme);
  const marked = new Marked({ gfm: true });
  const tokens = marked.lexer(markdown);
  const h1 = tokens.find((t) => t.type === 'heading' && t.depth === 1);
  const name = h1 && 'text' in h1 ? plain(h1.text) : 'Inkcomplete';
  const first = tokens.find((t) => t.type === 'paragraph' && plain(t.text) !== '');
  const description = first && 'text' in first ? plain(first.text) : '';

  const assets = new Map<string, ManualAsset>();
  const used = new Set<string>();
  const unique = (text: string): string => {
    const base = slugify(text) || 'section';
    let id = base;
    for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  marked.use({
    renderer: {
      heading({ tokens: inline, depth, text }) {
        return `<h${depth} id="${unique(plain(text))}">${this.parser.parseInline(inline)}</h${depth}>\n`;
      },
      link({ href, title, tokens: inline }) {
        const t = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${escapeHtml(aboutHref(href))}"${t}>${this.parser.parseInline(inline)}</a>`;
      },
      image({ href, title, text }) {
        let src = href;
        if (!ABSOLUTE.test(href)) {
          const from = normalizePath(href);
          const to = from.startsWith('docs/') ? from.slice('docs/'.length) : `assets/${from.split('/').pop()}`;
          assets.set(from, { from, to });
          src = to;
        }
        const t = title ? ` title="${escapeHtml(title)}"` : '';
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}"${t} loading="lazy">`;
      },
      // A comment left in the README (a marker, a note to editors) is not page content.
      html({ text }) {
        return text.replace(/<!--[\s\S]*?-->\s*/g, '');
      },
    },
  });
  const html = marked.parse(markdown, { async: false });
  return { title: `About ${name}`, description, html, assets: [...assets.values()] };
}

/** The whole About document, in the manual's look, with the brand and a way back to the app. */
export function renderAbout(about: About): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(about.title)}</title>
<meta name="description" content="${escapeHtml(about.description)}">
<link rel="canonical" href="https://inkcomplete.github.io/write/about/">
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="about.css">
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
<header class="bar">
<a class="brand" href="../"><img src="../icon.svg" alt="" width="24" height="24"> Inkcomplete</a>
<span class="bar-title">About</span>
<a class="to-app" href="../">Back to the app</a>
</header>
<div class="layout single">
<main id="main" tabindex="-1">
<article class="doc">
${about.html}
</article>
</main>
</div>
<footer class="foot">
<p>The source is on <a href="${REPO}">GitHub</a>, for those who want it; this page is its README. It loads nothing from other sites.</p>
</footer>
</body>
</html>
`;
}

/** The manual's stylesheet, with one column in place of the page list. */
export const ABOUT_CSS = `${MANUAL_CSS}.layout.single { grid-template-columns: minmax(0, 1fr); max-width: 860px; }
.single + .foot { max-width: 860px; }
.doc h1 + p em { color: var(--fg-soft); font-size: 18px; }
.doc img { display: block; margin: 0 0 14px; }
`;
