import { describe, expect, it } from 'vitest';
import { bookHref, parseHash, rememberBookTarget, writeHref } from './router';

const book = (view: string, sceneId: string | null = null, bibleId: string | null = null) => ({
  name: 'book',
  projectId: 'x',
  view,
  sceneId,
  bibleId,
});

describe('parseHash', () => {
  it('reads the five book shapes', () => {
    expect(parseHash('#/p/x')).toEqual(book('write'));
    expect(parseHash('#/p/x/s/a1')).toEqual(book('write', 'a1'));
    expect(parseHash('#/p/x/b/e1')).toEqual(book('write', null, 'e1'));
    expect(parseHash('#/p/x/corkboard')).toEqual(book('corkboard'));
    expect(parseHash('#/p/x/plot/')).toEqual(book('plot'));
  });
  it('sends junk to the list', () => {
    expect(parseHash('#/p/x/unknown')).toEqual({ name: 'list' });
    expect(parseHash('#/p/x/corkboard/extra')).toEqual({ name: 'list' });
  });
  it('keeps the other screens', () => {
    expect(parseHash('#/p/x/conflicts')).toEqual({ name: 'conflicts', projectId: 'x' });
    expect(parseHash('#/p/x/storage')).toEqual({ name: 'storage', projectId: 'x' });
    expect(parseHash('#/p/x/settings')).toEqual({ name: 'settings', projectId: 'x' });
    expect(parseHash('#/storage')).toEqual({ name: 'open' });
  });
});

describe('bookHref', () => {
  it('round trips every shape, in both call forms', () => {
    for (const [href, args] of [
      ['#/p/x', [undefined]],
      ['#/p/x', [null]],
      ['#/p/x/s/a1', ['a1']],
      ['#/p/x/s/a1', [{ sceneId: 'a1' }]],
      ['#/p/x/b/e1', [{ bibleId: 'e1' }]],
      ['#/p/x/corkboard', [{ view: 'corkboard' }]],
      ['#/p/x/plot', [{ view: 'plot' }]],
    ] as const) {
      expect(bookHref('x', ...(args as [never]))).toBe(href);
      const r = parseHash(href);
      expect(r.name === 'book' && bookHref(r.projectId, r)).toBe(href);
    }
  });
});

describe('writeHref', () => {
  it('returns to the last scene or entry open in that book', () => {
    expect(writeHref('w')).toBe('#/p/w');
    rememberBookTarget('w', { sceneId: 's9', bibleId: null });
    expect(writeHref('w')).toBe('#/p/w/s/s9');
    rememberBookTarget('w', { sceneId: null, bibleId: 'e2' });
    expect(writeHref('w')).toBe('#/p/w/b/e2');
    rememberBookTarget('w', { sceneId: null, bibleId: null });
    expect(writeHref('w')).toBe('#/p/w');
  });
});
