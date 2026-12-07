import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ExternalLink from './ExternalLink';

describe('ExternalLink', () => {
  it('opens in a new tab, without opener or referrer, and says so to screen readers', () => {
    render(<ExternalLink href="https://example.org/">Manual</ExternalLink>);
    const link = screen.getByRole('link', { name: /^Manual ?\(opens in a new tab\)$/ });
    expect(link).toHaveAttribute('href', 'https://example.org/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link.querySelector('.sr-only')).toHaveTextContent('(opens in a new tab)');
  });
});

describe('links in the app', () => {
  // Every <a> written in a component either stays inside the app (a `#/` route, built by the
  // router's *Href helpers) or is an ExternalLink. A plain <a> to another page would leave the
  // app in the same tab, so a new one must not slip in.
  const dir = resolve(process.cwd(), 'src');
  const files = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.tsx') && !e.name.includes('.test.') ? [join(d, e.name)] : [],
    );

  it('use ExternalLink for every address outside the app', () => {
    const offenders: string[] = [];
    for (const file of files(dir)) {
      if (file.endsWith('ExternalLink.tsx')) continue;
      const text = readFileSync(file, 'utf8');
      // The href of every <a>, as written: a "string" or the {expression} up to its first `}`.
      for (const m of text.matchAll(/<a\b[^>]*?\bhref=("[^"]*"|\{[^}]*\}?)/g)) {
        const target = m[1]!.replace(/\s+/g, ' ');
        const leaves = /https?:|BASE_URL|mailto:/.test(target);
        const internal = /^"#\//.test(target) || /'#\/'/.test(target) || /Href\(|_HREF\b/.test(target);
        if (leaves || !internal) offenders.push(`${file.slice(dir.length + 1)}: ${target}`);
      }
      if (/target="_blank"/.test(text)) offenders.push(`${file.slice(dir.length + 1)}: target="_blank" outside ExternalLink`);
    }
    expect(offenders).toEqual([]);
  });
});
