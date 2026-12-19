import { describe, expect, it } from 'vitest';
import {
  arrivedForHeading,
  focusHeadingOnArrival,
  detailsHref,
  printHref,
  progressHref,
  sharingHref,
  picturesHref,
  trashHref,
  findHref,
  findAtHref,
  findParam,
  bookHref,
  notesFilters,
  notesHref,
  noteTargetHref,
  parseHash,
  parseTargetParam,
  rememberBookTarget,
  targetParam,
  writeHref,
  worldHref,
  type NotesFilters,
} from './router';
import type { Note } from '../notes/fold';

const book = (view: string, sceneId: string | null = null, bibleId: string | null = null) => ({
  name: 'book',
  projectId: 'x',
  view,
  sceneId,
  bibleId,
  query: expect.any(URLSearchParams),
});
const queryOf = (hash: string) => {
  const r = parseHash(hash);
  return r.name === 'book' ? r.query.toString() : null;
};

describe('parseHash', () => {
  it('reads the five book shapes', () => {
    expect(parseHash('#/p/x')).toEqual(book('write'));
    expect(parseHash('#/p/x/s/a1')).toEqual(book('write', 'a1'));
    expect(parseHash('#/p/x/b/e1')).toEqual(book('write', null, 'e1'));
    expect(parseHash('#/p/x/corkboard')).toEqual(book('corkboard'));
    expect(parseHash('#/p/x/plot/')).toEqual(book('plot'));
    expect(parseHash('#/p/x/notes')).toEqual(book('notes'));
    expect(parseHash('#/p/x/notes/')).toEqual(book('notes'));
    // With no query, the query is empty.
    for (const h of ['#/p/x', '#/p/x/s/a1', '#/p/x/b/e1', '#/p/x/corkboard', '#/p/x/plot', '#/p/x/notes']) expect(queryOf(h)).toBe('');
  });
  it('splits the query off before reading the path (F11)', () => {
    expect(parseHash('#/p/x/s/abc?note=y')).toEqual(book('write', 'abc'));
    expect(queryOf('#/p/x/s/abc?note=y')).toBe('note=y');
    expect(parseHash('#/p/x/b/e1?note=n1')).toEqual(book('write', null, 'e1'));
    expect(parseHash('#/p/x/notes?show=trash')).toEqual(book('notes'));
    expect(parseHash('#/p/x?a=1')).toEqual(book('write'));
    expect(parseHash('#/p/x/corkboard?')).toEqual(book('corkboard'));
    // Other screens ignore a query.
    expect(parseHash('#/p/x/conflicts?x=1')).toEqual({ name: 'conflicts', projectId: 'x' });
    expect(parseHash('#/settings?x=1')).toEqual({ name: 'settings', projectId: null });
    expect(parseHash('#/?x=1')).toEqual({ name: 'list' });
  });
  it('sends junk to the list', () => {
    expect(parseHash('#/p/x/unknown')).toEqual({ name: 'list' });
    expect(parseHash('#/p/x/corkboard/extra')).toEqual({ name: 'list' });
    expect(parseHash('#/p/x/notes/extra')).toEqual({ name: 'list' });
    expect(parseHash('')).toEqual({ name: 'list' });
  });
  it('keeps the other screens', () => {
    expect(parseHash('#/p/x/conflicts')).toEqual({ name: 'conflicts', projectId: 'x' });
    expect(parseHash('#/p/x/storage')).toEqual({ name: 'storage', projectId: 'x' });
    expect(parseHash('#/p/x/settings')).toEqual({ name: 'settings', projectId: 'x' });
    expect(parseHash('#/storage')).toEqual({ name: 'open' });
  });
  it('reads the Pictures page (step 7, preflight F10)', () => {
    expect(parseHash('#/p/x/pictures')).toEqual({ name: 'pictures', projectId: 'x' });
    expect(parseHash(picturesHref('x'))).toEqual({ name: 'pictures', projectId: 'x' });
    expect(parseHash('#/p/x/trash')).toEqual({ name: 'trash', projectId: 'x' });
    expect(parseHash(trashHref('x'))).toEqual({ name: 'trash', projectId: 'x' });
  });
  it('reads the Wordict page (step 10, preflight F1)', () => {
    expect(parseHash('#/p/x/progress')).toEqual({ name: 'progress', projectId: 'x' });
    expect(parseHash('#/p/x/progress/')).toEqual({ name: 'progress', projectId: 'x' });
    expect(progressHref('x')).toBe('#/p/x/progress');
    expect(parseHash(progressHref('x'))).toEqual({ name: 'progress', projectId: 'x' });
  });

  it('reads the Sharing page (step 11, plan Task 12; preflight F2)', () => {
    expect(parseHash('#/p/x/sharing')).toEqual({ name: 'sharing', projectId: 'x' });
    expect(parseHash('#/p/x/sharing/')).toEqual({ name: 'sharing', projectId: 'x' });
    expect(sharingHref('x')).toBe('#/p/x/sharing');
    expect(parseHash(sharingHref('x'))).toEqual({ name: 'sharing', projectId: 'x' });
  });

  it('reads Book details and the print view (step 9, preflight F2, F26)', () => {
    expect(parseHash('#/p/x/details')).toEqual({ name: 'details', projectId: 'x' });
    expect(parseHash(detailsHref('x'))).toEqual({ name: 'details', projectId: 'x' });
    expect(detailsHref('x')).toBe('#/p/x/details');
    expect(parseHash('#/p/x/print')).toEqual({ name: 'print', projectId: 'x' });
    expect(parseHash(printHref('x'))).toEqual({ name: 'print', projectId: 'x' });
    expect(printHref('x')).toBe('#/p/x/print');
  });
  it('reads the Find and replace page, with the item open when it was opened (step 8, T7)', () => {
    expect(parseHash('#/p/x/find')).toEqual({ name: 'find', projectId: 'x', scene: null });
    expect(findHref('x')).toBe('#/p/x/find');
    expect(findHref('x', 's1')).toBe('#/p/x/find?scene=s1');
    expect(parseHash(findHref('x', 's1'))).toEqual({ name: 'find', projectId: 'x', scene: 's1' });
  });
  it('opens a scene or an entry at a match, and reads the match back', () => {
    expect(findAtHref('x', { itemId: 's1', kind: 'scene' }, { paragraph: 2, from: 10, to: 14 })).toBe('#/p/x/s/s1?find=2%3A10%3A14');
    expect(findAtHref('x', { itemId: 'e1', kind: 'entry' }, { paragraph: 0, from: 0, to: 3 })).toBe('#/p/x/b/e1?find=0%3A0%3A3');
    const r = parseHash(findAtHref('x', { itemId: 's1', kind: 'note-page' }, { paragraph: 2, from: 10, to: 14 }));
    expect(r.name === 'book' && r.sceneId).toBe('s1');
    expect(r.name === 'book' && findParam(r.query)).toEqual({ from: 10, to: 14 });
    expect(findParam(new URLSearchParams('find=2:14:10'))).toBeNull();
    expect(findParam(new URLSearchParams('find=x'))).toBeNull();
    expect(findParam(new URLSearchParams(''))).toBeNull();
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
      ['#/p/x/notes', [{ view: 'notes' }]],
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

const ALL: NotesFilters = { show: 'open', on: 'any', label: null, q: '', target: null };

describe('notesHref and notesFilters', () => {
  it('with no filters is the plain notes route', () => {
    expect(notesHref('x')).toBe('#/p/x/notes');
    expect(notesHref('x', ALL)).toBe('#/p/x/notes');
    expect(notesFilters(new URLSearchParams())).toEqual(ALL);
  });

  it('round trips every filter', () => {
    const shows = ['open', 'resolved', 'trash', 'all'] as const;
    const ons = ['any', 'scenes', 'folders', 'bible', 'plot', 'loose', 'pages', 'detached'] as const;
    for (const show of shows)
      for (const on of ons) {
        const f: NotesFilters = { show, on, label: 'l1', q: 'lighthouse', target: 'scene:a1' };
        const href = notesHref('x', f);
        const r = parseHash(href);
        expect(r).toMatchObject({ name: 'book', projectId: 'x', view: 'notes' });
        expect(r.name === 'book' && notesFilters(r.query)).toEqual(f);
      }
  });

  it('writes the filters in a fixed order and leaves defaults out', () => {
    expect(notesHref('x', { show: 'trash', on: 'pages', label: 'l1', q: 'a b', target: 'entry:e1' })).toBe(
      '#/p/x/notes?show=trash&on=pages&label=l1&q=a+b&target=entry%3Ae1',
    );
    expect(notesHref('x', { on: 'pages' })).toBe('#/p/x/notes?on=pages');
  });

  it('keeps odd characters in the search', () => {
    for (const q of ['a&b=c', '?#/%', 'café “quoted” ’', '  spaces  ', '+plus+', 'emoji 🙂', 'line\nbreak', 'é e']) {
      const r = parseHash(notesHref('x', { q }));
      expect(r.name === 'book' && r.view).toBe('notes');
      expect(r.name === 'book' && notesFilters(r.query).q).toBe(q);
    }
  });

  it('reads unknown values as the defaults', () => {
    expect(notesFilters(new URLSearchParams('show=nope&on=nope&label=&target='))).toEqual(ALL);
    expect(notesFilters(new URLSearchParams('target=nocolon'))).toEqual(ALL);
  });
});

describe('the target filter', () => {
  it('splits on the first colon only (F41)', () => {
    expect(parseTargetParam('scene:a1')).toEqual({ kind: 'scene', id: 'a1' });
    expect(parseTargetParam('cell:s1:p1')).toEqual({ kind: 'cell', id: 's1:p1' });
    expect(parseTargetParam('nope:a1')).toBeNull();
    expect(parseTargetParam('scene:')).toBeNull();
    expect(parseTargetParam('scene')).toBeNull();
  });
  it('is made from a note target', () => {
    expect(targetParam({ kind: 'scene', id: 'a1', anchor: { quote: 'q', prefix: '', suffix: '', start: 0 } })).toBe('scene:a1');
    expect(targetParam({ kind: 'folder', id: 'f1' })).toBe('folder:f1');
    expect(targetParam({ kind: 'entry', id: 'e1' })).toBe('entry:e1');
    expect(targetParam({ kind: 'plotline', id: 'p1' })).toBe('plotline:p1');
    expect(targetParam({ kind: 'cell', scene: 's1', line: 'p1' })).toBe('cell:s1:p1');
    // A happening's note is keyed by the happening, never by its storyline's key (storyline board).
    expect(targetParam({ kind: 'plotline', id: 'p1', happening: 'h1' })).toBe('happening:h1');
    expect(parseTargetParam('happening:h1')).toEqual({ kind: 'happening', id: 'h1' });
    const r = parseHash(notesHref('x', { target: targetParam({ kind: 'cell', scene: 's1', line: 'p1' }) }));
    expect(r.name === 'book' && notesFilters(r.query).target).toBe('cell:s1:p1');
  });
});

describe('noteTargetHref', () => {
  const note = (target: Note['target']) => ({ id: 'n1', target }) as Note;
  it('goes to the words of a scene or entry note', () => {
    expect(noteTargetHref('x', note({ kind: 'scene', id: 'a1' }))).toBe('#/p/x/s/a1?note=n1');
    expect(noteTargetHref('x', note({ kind: 'entry', id: 'e1' }))).toBe('#/p/x/b/e1?note=n1');
    const r = parseHash('#/p/x/s/a1?note=n1');
    expect(r).toEqual(book('write', 'a1'));
    expect(r.name === 'book' && r.query.get('note')).toBe('n1');
  });
  it('goes to a chapter or section’s row in the binder (Task 8)', () => {
    expect(noteTargetHref('x', note({ kind: 'folder', id: 'f1' }))).toBe('#/p/x?row=f1');
    const r = parseHash('#/p/x?row=f1');
    expect(r).toEqual(book('write'));
    expect(r.name === 'book' && r.query.get('row')).toBe('f1');
  });
  it('goes to a plot grid cell or a plot line (Task 9)', () => {
    expect(noteTargetHref('x', note({ kind: 'cell', scene: 's1', line: 'p1' }))).toBe('#/p/x/plot?cell=s1%3Ap1');
    expect(noteTargetHref('x', note({ kind: 'plotline', id: 'p1' }))).toBe('#/p/x/plot?line=p1');
    expect(noteTargetHref('x', note({ kind: 'plotline', id: 'p1', happening: 'h1' }))).toBe('#/p/x/plot?happening=h1');
    const r = parseHash('#/p/x/plot?cell=s1%3Ap1');
    expect(r).toEqual(book('plot'));
    expect(r.name === 'book' && r.query.get('cell')).toBe('s1:p1');
  });
  it('has no place for a loose note', () => {
    expect(noteTargetHref('x', note(null))).toBeNull();
  });
});

describe('focusHeadingOnArrival (final review m6, re-review N6)', () => {
  it('asks once for the page it is going to', () => {
    location.hash = bookHref('x');
    focusHeadingOnArrival(printHref('x'));
    expect(arrivedForHeading()).toBe(true);
    expect(arrivedForHeading()).toBe(false);
  });
  it('asks for nothing when that page is already showing: no page will arrive to take it', () => {
    location.hash = printHref('x');
    focusHeadingOnArrival(printHref('x'));
    expect(arrivedForHeading()).toBe(false);
  });
});

describe('the world view (Rule the World)', () => {
  it('parses #/p/<id>/world, with or without a query, to the book route with view world', () => {
    const r = parseHash('#/p/b1/world?card=c1');
    expect(r).toEqual({ name: 'book', projectId: 'b1', view: 'world', sceneId: null, bibleId: null, query: expect.any(URLSearchParams) });
    expect(r.name === 'book' && r.query.get('card')).toBe('c1');
    expect(parseHash('#/p/b1/world')).toMatchObject({ name: 'book', view: 'world' });
  });

  it('worldHref round-trips a board and a card', () => {
    const href = worldHref('b1', { board: 'x', card: 'y' });
    expect(href).toBe('#/p/b1/world?board=x&card=y');
    const r = parseHash(href);
    expect(r.name === 'book' && r.view).toBe('world');
    expect(r.name === 'book' && r.query.get('board')).toBe('x');
    expect(r.name === 'book' && r.query.get('card')).toBe('y');
    expect(worldHref('b1')).toBe('#/p/b1/world');
    expect(worldHref('b1', { card: 'y' })).toBe('#/p/b1/world?card=y');
  });

  it('bookHref with view world gives the same without a query', () => {
    expect(bookHref('b1', { view: 'world' })).toBe('#/p/b1/world');
  });
});
