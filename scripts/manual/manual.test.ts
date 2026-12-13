import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildManual, MOVED_PAGES, pageStem, renderDocument, renderMoved, slugify, splitSections } from './manual.ts';

const options = { repoBlob: 'https://github.com/Inkcomplete/write/blob/main', sourceDir: 'docs' };

const SAMPLE = `# Sample manual

Intro, see [features](FEATURES.md) and [the licence](../LICENSE).

## Contents

1. [Start](#1-start)

## 1. Start

Go to [Notes](#2-notes-and-facts), or to [Drive](#google-drive), or stay on [Start](#1-start).

\`\`\`
## not a heading
\`\`\`

### Google Drive

![The books list](screenshots/books.png)

## 2. Notes and facts

See [the manual](MANUAL.md#1-start), [privacy](../public/privacy.html), [elsewhere](https://example.org/x) and [gone](#nowhere).

### Google Drive

Again.
`;

describe('slugify and pageStem', () => {
  it('makes GitHub-style anchors', () => {
    expect(slugify('1. Start a book')).toBe('1-start-a-book');
    expect(slugify('The assistant: switches and the Assistant tab')).toBe('the-assistant-switches-and-the-assistant-tab');
  });
  it('drops the section number from file names so renumbering does not rename pages', () => {
    expect(pageStem('12. When two devices changed the same scene')).toBe('when-two-devices-changed-the-same-scene');
    expect(pageStem('!!!')).toBe('section');
  });
});

describe('splitSections', () => {
  it('splits on ## outside code fences and keeps the preface', () => {
    const { preface, sections } = splitSections(SAMPLE);
    expect(preface).toContain('# Sample manual');
    expect(sections.map((s) => s.heading)).toEqual(['Contents', '1. Start', '2. Notes and facts']);
    expect(sections[1]!.body).toContain('## not a heading');
  });
});

describe('buildManual', () => {
  const manual = buildManual(SAMPLE, options);
  const page = (file: string) => manual.pages.find((p) => p.file === file)!;

  it('makes an index and one page per section, without the hand-written contents', () => {
    expect(manual.pages.map((p) => p.file)).toEqual(['index.html', 'start.html', 'notes-and-facts.html']);
    expect(page('index.html').html).toContain('<h1 id="sample-manual">Sample manual</h1>');
    expect(page('index.html').html).toContain('<a href="start.html">Start</a>');
    expect(page('start.html').title).toBe('1. Start · Inkcomplete manual');
  });

  it('keeps anchors working across the split', () => {
    const html = page('start.html').html;
    expect(html).toContain('href="notes-and-facts.html"');
    expect(html).toContain('href="#google-drive"');
    expect(html).toContain('href="#1-start"');
    expect(html).toContain('<h1 id="1-start">1. Start</h1>');
    expect(html).toContain('<h2 id="google-drive">Google Drive</h2>');
    expect(page('notes-and-facts.html').html).toContain('href="start.html"');
    // A repeated heading gets its own anchor, and an anchor that exists nowhere is reported.
    expect(page('notes-and-facts.html').html).toContain('<h2 id="google-drive-1">Google Drive</h2>');
    expect(manual.unresolved).toEqual(['#nowhere']);
  });

  it('sends links to other repository files to GitHub and the privacy page to the site', () => {
    expect(page('index.html').html).toContain('href="https://github.com/Inkcomplete/write/blob/main/docs/FEATURES.md"');
    expect(page('index.html').html).toContain('href="https://github.com/Inkcomplete/write/blob/main/LICENSE"');
    const html = page('notes-and-facts.html').html;
    expect(html).toContain('href="../privacy.html"');
    expect(html).toContain('href="https://example.org/x"');
  });

  it('opens links that leave the manual in a new tab, and keeps links inside it in the same tab', () => {
    const outward = [
      'https://github.com/Inkcomplete/write/blob/main/docs/FEATURES.md',
      '../privacy.html',
      'https://example.org/x',
    ];
    const all = manual.pages.map((p) => p.html).join('\n');
    for (const href of outward) {
      expect(all).toContain(`href="${href}" target="_blank" rel="noopener noreferrer">`);
    }
    const external = [...all.matchAll(/<a href="([^"]+)" target="_blank" rel="noopener noreferrer">[\s\S]*?<\/a>/g)];
    for (const [a] of external) expect(a).toContain('<span class="sr-only"> (opens in a new tab)</span></a>');
    // Page to page, the contents and anchors: no target, no note.
    for (const [a, href] of all.matchAll(/<a href="([^"]+)"[^>]*>/g)) {
      if (/^(#|[a-z0-9-]+\.html)/.test(href!)) expect(a).not.toContain('target=');
    }
    expect(page('index.html').html).toContain('<a href="start.html">Start</a>');
    expect(page('start.html').html).toMatch(/<a href="#google-drive">/);
    expect(page('start.html').html).toMatch(/<a href="notes-and-facts.html">/);
  });

  it('lists the images to copy and points the page at the copy', () => {
    expect(manual.assets).toEqual([{ from: 'docs/screenshots/books.png', to: 'screenshots/books.png' }]);
    expect(page('start.html').html).toContain('<img src="screenshots/books.png" alt="The books list"');
  });

  it('a picture opens its own file full size when pressed, in the same tab', () => {
    expect(page('start.html').html).toContain(
      '<a class="zoom" href="screenshots/books.png" aria-label="Open the picture full size: The books list"><img src="screenshots/books.png" alt="The books list" loading="lazy"></a>',
    );
    expect(page('start.html').html).not.toMatch(/<a class="zoom"[^>]*target=/);
  });
});

describe('renderDocument', () => {
  const manual = buildManual(SAMPLE, options);
  const doc = renderDocument(manual, 1);

  it('has landmarks, one h1, a skip link, the current page marked and previous and next links', () => {
    expect(doc).toContain('<html lang="en">');
    expect(doc).toContain('<title>1. Start · Inkcomplete manual</title>');
    expect(doc).toContain('<a class="skip" href="#main">');
    expect(doc).toMatch(/<nav class="side"[^>]*aria-label/);
    expect(doc).toContain('<main id="main"');
    expect(doc.match(/<h1[ >]/g)).toHaveLength(1);
    expect(doc).toContain('<a href="start.html" aria-current="page">1. Start</a>');
    expect(doc).toContain('rel="prev"');
    expect(doc).toContain('href="notes-and-facts.html" rel="next"');
    expect(doc).toContain('href="../"');
  });

  it('opens GitHub in a new tab, and the app, the brand, the pages and pager in the same tab (they are not outside links)', () => {
    const NT = ' target="_blank" rel="noopener noreferrer"';
    expect(doc).toContain('<a class="to-app" href="../">Back to the app</a>');
    expect(doc).toContain('<a class="brand" href="../"><img src="../icon.svg" alt="" width="24" height="24"> Inkcomplete</a>');
    expect(doc).toContain(`href="https://github.com/Inkcomplete/write/blob/main/docs/MANUAL.md"${NT}>`);
    expect(doc).toContain('<a class="skip" href="#main">');
    expect(doc).toContain('<a href="start.html" aria-current="page">1. Start</a>');
    expect(doc).toContain('<a class="next" href="notes-and-facts.html" rel="next">');
    expect(doc).not.toContain('rel="noopener"');
  });

  it('loads nothing from other sites', () => {
    // The canonical link names this page's own address for search engines; nothing is loaded from it.
    expect(doc).toMatch(/<link rel="canonical" href="https:\/\/inkcomplete\.github\.io\/write\/manual\/[^"]*">/);
    const rest = doc.replace(/<link rel="canonical"[^>]*>/, '');
    const sources = [...rest.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
    for (const src of sources.filter((s) => /^(https?:)?\/\//.test(s))) {
      expect(src).toMatch(/^https:\/\/github\.com\/Inkcomplete\/write\//); // plain links, not loaded
    }
    expect(rest).not.toMatch(/<(script|link|img|iframe)[^>]+(?:src|href)="https?:/);
  });
});

describe('the real manual', () => {
  const manual = buildManual(readFileSync('docs/MANUAL.md', 'utf8'), options);

  it('has no broken anchors, unique file names and pages that link only to pages that exist', () => {
    expect(manual.unresolved).toEqual([]);
    const files = manual.pages.map((p) => p.file);
    expect(new Set(files).size).toBe(files.length);
    expect(files[0]).toBe('index.html');
    expect(files.length).toBeGreaterThan(20);
    for (const p of manual.pages) {
      for (const [, href] of p.html.matchAll(/<a href="([^"#:]+\.html)(?:#[^"]*)?"/g)) {
        if (!href!.startsWith('../')) expect(files).toContain(href);
      }
    }
  });
});

describe('moved pages', () => {
  const manual = buildManual(readFileSync('docs/MANUAL.md', 'utf8'), options);
  const files = manual.pages.map((p) => p.file);

  it('each old address leads to a page that exists, and is not a page itself', () => {
    expect(Object.keys(MOVED_PAGES)).toContain('procrastinote-note-pages.html');
    for (const [from, to] of Object.entries(MOVED_PAGES)) {
      expect(files).toContain(to);
      expect(files).not.toContain(from);
      const html = renderMoved(to);
      expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${to}">`);
      expect(html).toContain(`<a href="${to}">`);
      expect(html).toContain('<meta name="robots" content="noindex">');
    }
  });
});

describe('sitemap', () => {
  it('lists the app, About, privacy and each manual page once, and no stylesheet or script', async () => {
    const { sitemap, SITE } = await import('./plugin');
    const xml = sitemap(['index.html', 'manual.css', 'manual.js', 'b.html', 'a.html']);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([SITE, `${SITE}about/`, `${SITE}privacy.html`, `${SITE}manual/`, `${SITE}manual/a.html`, `${SITE}manual/b.html`]);
  });
});
