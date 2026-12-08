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
