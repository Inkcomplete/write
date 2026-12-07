import { withoutPictureLines } from './pictures';

const WORD = /[\p{L}\p{N}]/u;

/**
 * A word is a whitespace-separated token containing at least one letter or digit. A picture line
 * (its description and caption too) holds no words (step 7, preflight F28).
 */
export function countWords(markdown: string): number {
  return withoutPictureLines(markdown).split(/\s+/).filter((t) => WORD.test(t)).length;
}
