const WORD = /[\p{L}\p{N}]/u;

/** A word is a whitespace-separated token containing at least one letter or digit. */
export function countWords(markdown: string): number {
  return markdown.split(/\s+/).filter((t) => WORD.test(t)).length;
}
