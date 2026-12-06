import { plural } from './format';
import type { ScriptPages } from './scriptPages';

/** “Page 3 of 12 · about 12 minutes”: a page is about a minute on screen (D9). */
export const pageStatusText = (page: number, pages: number): string =>
  `Page ${page.toLocaleString('en-US')} of ${pages.toLocaleString('en-US')} · about ${plural(pages, 'minute')}`;

/**
 * Where the open scene starts in the laid-out script, and how long the script is. Shown in a
 * screenplay's scene header in place of the word count (F24). Nothing for a novel (no pages) or a
 * scene that is not laid out (a note page, F7), or before the first layout is done.
 */
export default function PageStatus({ pages, sceneId }: { pages: ScriptPages | null; sceneId: string }) {
  const page = pages?.pageOf.get(sceneId);
  if (!pages || page === undefined) return null;
  return <span data-page-status>{pageStatusText(page, pages.pages)}</span>;
}
