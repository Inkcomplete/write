// A link that takes the writer away from the app (the manual, the privacy page, GitHub, a setup
// guide): it opens in a new tab, so the book stays open, and says so to screen readers. Links
// inside the app (`#/…`) stay plain <a> elements and open in the same tab.
import type { ReactNode } from 'react';

export const NEW_TAB_TEXT = ' (opens in a new tab)';

export default function ExternalLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="sr-only">{NEW_TAB_TEXT}</span>
    </a>
  );
}
