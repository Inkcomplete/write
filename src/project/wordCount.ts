import type { SceneIndexEntry } from '../store/projectStore';
import { withoutPictureLines } from './pictures';

const WORD = /[\p{L}\p{N}]/u;

/**
 * A word is a whitespace-separated token containing at least one letter or digit. A picture line
 * (its description and caption too) holds no words (step 7, preflight F28).
 */
export function countWords(markdown: string): number {
  return withoutPictureLines(markdown).split(/\s+/).filter((t) => WORD.test(t)).length;
}

/** The book's words, as the binder's foot shows them: every scene's count, note pages left out. */
export function bookWordCount(index: readonly Pick<SceneIndexEntry, 'words' | 'page'>[]): number {
  return index.reduce((sum, e) => sum + (e.page === 'note' ? 0 : e.words), 0);
}
