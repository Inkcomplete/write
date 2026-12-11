import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aboutHref, buildAbout, renderAbout, stripSkipped } from './about.ts';

const SAMPLE = `# Sample app

*Every book starts unfinished.*

![The home screen](docs/screenshots/home.png)

## What it is

Read [the manual](docs/MANUAL.md), [privacy](public/privacy.html), [the backstory](docs/backstory.md),
[the licence](LICENSE), [the app](https://inkcomplete.github.io/write/), [the manual site](https://inkcomplete.github.io/write/manual/),
[elsewhere](https://example.org/x) and [this](#what-it-is).

<!-- about:skip -->

## Develop

\`\`\`sh
npm test
\`\`\`

<!-- about:end -->

## Licence

\`\`\`md
<!-- about:skip -->
\`\`\`
`;

describe('stripSkipped', () => {
  it('drops what the markers enclose, and keeps markers inside code', () => {
    const out = stripSkipped(SAMPLE);
    expect(out).not.toContain('## Develop');
    expect(out).not.toContain('npm test');
    expect(out).toContain('## Licence');
    expect(out).toContain('```md\n<!-- about:skip -->\n```');
  });
  it('refuses a marker that is not closed, or closed without being opened', () => {
    expect(() => stripSkipped('a\n<!-- about:skip -->\nb')).toThrow(/no <!-- about:end -->/);
    expect(() => stripSkipped('a\n<!-- about:end -->\nb')).toThrow(/without/);
  });
});

describe('aboutHref', () => {
  it('sends the manual and privacy page to the site, the site to itself, other files to GitHub', () => {
    expect(aboutHref('docs/MANUAL.md')).toBe('../manual/');
    expect(aboutHref('docs/MANUAL.md#7-export')).toBe('../manual/');
    expect(aboutHref('public/privacy.html')).toBe('../privacy.html');
    expect(aboutHref('docs/backstory.md')).toBe('https://github.com/Inkcomplete/write/blob/main/docs/backstory.md');
    expect(aboutHref('./LICENSE')).toBe('https://github.com/Inkcomplete/write/blob/main/LICENSE');
    expect(aboutHref('https://inkcomplete.github.io/write/')).toBe('../');
    expect(aboutHref('https://inkcomplete.github.io/write/manual/')).toBe('../manual/');
    expect(aboutHref('https://example.org/x')).toBe('https://example.org/x');
    expect(aboutHref('#licence')).toBe('#licence');
    expect(aboutHref('README.md#licence')).toBe('#licence');
  });
});

describe('buildAbout', () => {
  const about = buildAbout(SAMPLE);

  it('takes the title and description from the first heading and paragraph', () => {
    expect(about.title).toBe('About Sample app');
    expect(about.description).toBe('Every book starts unfinished.');
  });

  it('renders headings with anchors and leaves out the skipped part and the markers', () => {
    expect(about.html).toContain('<h1 id="sample-app">Sample app</h1>');
    expect(about.html).toContain('<h2 id="what-it-is">What it is</h2>');
    expect(about.html).not.toContain('Develop');
    expect(about.html).not.toContain('<!--');
  });

  it('rewrites links', () => {
    expect(about.html).toContain('<a href="../manual/">the manual</a>');
    expect(about.html).toContain('<a href="../privacy.html">privacy</a>');
    expect(about.html).toContain('<a href="https://github.com/Inkcomplete/write/blob/main/docs/backstory.md">the backstory</a>');
    expect(about.html).toContain('<a href="https://github.com/Inkcomplete/write/blob/main/LICENSE">the licence</a>');
    expect(about.html).toContain('<a href="../">the app</a>');
    expect(about.html).toContain('<a href="https://example.org/x">elsewhere</a>');
    expect(about.html).toContain('<a href="#what-it-is">this</a>');
  });

  it('copies images beside the page and keeps their alt text', () => {
    expect(about.assets).toEqual([{ from: 'docs/screenshots/home.png', to: 'screenshots/home.png' }]);
    expect(about.html).toContain('<img src="screenshots/home.png" alt="The home screen" loading="lazy">');
  });
});

describe('renderAbout', () => {
  const doc = renderAbout(buildAbout(SAMPLE));

  it('is a plain page with a language, a title, a description, one h1 and a way back to the app', () => {
    expect(doc).toContain('<html lang="en">');
    expect(doc).toContain('<title>About Sample app</title>');
    expect(doc).toContain('<meta name="description" content="Every book starts unfinished.">');
    expect(doc.match(/<h1[ >]/g)).toHaveLength(1);
    expect(doc).toContain('<a class="to-app" href="../">Back to the app</a>');
    expect(doc).toContain('The source is on <a href="https://github.com/Inkcomplete/write">GitHub</a>');
  });

  it('loads nothing from other sites', () => {
    // The canonical link names this page's own address for search engines; nothing is loaded from it.
    expect(doc).toContain('<link rel="canonical" href="https://inkcomplete.github.io/write/about/">');
    const rest = doc.replace(/<link rel="canonical"[^>]*>/, '');
    expect(rest).not.toMatch(/<(script|link|img|iframe)[^>]+(?:src|href)="(https?:)?\/\//);
  });
});

describe('the real README', () => {
  const readme = readFileSync('README.md', 'utf8');
  const about = buildAbout(readme);

  it('leaves out the developer parts and keeps the rest', () => {
    expect(about.title).toBe('About Inkcomplete');
    expect(about.description).toBe('Every book starts unfinished.');
    for (const gone of ['Develop', 'Run your own copy', 'Developer and want to contribute?']) {
      expect(about.html).not.toContain(`>${gone}</h`);
    }
    for (const kept of ['May I ask a favor?', 'Your books are yours', 'Support', 'Typefaces', 'Licence']) {
      expect(about.html).toContain(`>${kept}</h`);
    }
    expect(about.html).toContain('href="../manual/"');
    expect(about.html).toContain('href="../privacy.html"');
    expect(about.html).toContain('href="https://github.com/Inkcomplete/write/blob/main/docs/backstory.md"');
  });

  it('has every image the README shows', () => {
    const shown = [...readme.matchAll(/!\[[^\]]*\]\((docs\/screenshots\/[^)]+)\)/g)].map((m) => m[1]!);
    expect(about.assets.map((a) => a.from).sort()).toEqual([...new Set(shown)].sort());
    for (const asset of about.assets) expect(() => readFileSync(asset.from)).not.toThrow();
  });
});
