import { describe, expect, it } from 'vitest';
import type { SceneIndexEntry } from '../store/projectStore';
import { bookWordCount, countWords } from './wordCount';

const entry = (id: string, words: number, extra: Partial<SceneIndexEntry> = {}): SceneIndexEntry => ({
  id,
  title: id,
  synopsis: '',
  status: 'first-draft',
  pov: '',
  words,
  ...extra,
});

describe('countWords', () => {
  const LIST = '<!-- list -->\n\n- alpha **beta**\n\n    1. gamma\n\n<!-- end list -->\n\n- delta ~~eps~~';
  it('counts a list’s words, not its numbers or marker lines', () => expect(countWords(LIST)).toBe(5));
  it('counts a body without a list marker exactly as before', () => expect(countWords('1. one\n\n- two <u>three</u>')).toBe(4));
  it('a body with a list: pictures and a lone marker line as before', () => {
    const picture = '![A door](images/abcdefghij12.jpg "The door")';
    expect(countWords(`${LIST}\n\n${picture}\n\n<!-- list -->\n\none 2`)).toBe(5 + 3);
  });
  it('counts tokens with a letter or digit', () => {
    expect(countWords('The river — dropped, 3 times.')).toBe(5);
    expect(countWords('')).toBe(0);
  });
});

describe('bookWordCount', () => {
  it('is the sum of the scenes’ words, note pages left out: the figure the binder shows', () => {
    expect(bookWordCount([entry('a', 1200), entry('b', 3), entry('n', 500, { page: 'note' }), entry('c', 0, { page: 'text' })])).toBe(1203);
    expect(bookWordCount([])).toBe(0);
  });
});
