import type { SceneIndexEntry } from '../store/projectStore';
import { withoutPictureLines } from './pictures';
import { LIST_START } from '../editor/markdown';
import { plainTextOfMarkdown } from '../notes/anchor';

const WORD = /[\p{L}\p{N}]/u;

const wordsIn = (text: string) => text.split(/\s+/).filter((t) => WORD.test(t)).length;

/**
 * A word is a whitespace-separated token containing at least one letter or digit. A picture line
 * (its description and caption too) holds no words (step 7, preflight F28). A body that may hold a
 * list (it includes the marker line) is counted on its plain text: the words of its paragraphs and
 * items, not a list's numbers or marker lines. Any other is counted exactly as before lists.
 */
export function countWords(markdown: string): number {
  if (markdown.includes(LIST_START)) return wordsIn(plainTextOfMarkdown(markdown));
  return wordsIn(withoutPictureLines(markdown));
}

/** The book's words, as the binder's foot shows them: every scene's count, note pages left out. */
export function bookWordCount(index: readonly Pick<SceneIndexEntry, 'words' | 'page'>[]): number {
  return index.reduce((sum, e) => sum + (e.page === 'note' ? 0 : e.words), 0);
}
