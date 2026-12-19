import { describe, expect, it } from 'vitest';
import { clipQuote, describeTarget, onText, placeOf } from './place';
import type { BookShape } from './place';
import type { NoteTarget, TextAnchor } from './types';
import type { BinderNode } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import { cellKey } from '../project/manifest';
import { buildPlot } from '../plot/model';
import { carriedHappeningId, carryOverFiles, storylineIdFor } from '../plot/carryOver';

const row = (id: string, title: string, page: 'text' | 'note' = 'text'): SceneIndexEntry => ({
  id,
  title,
  synopsis: '',
  status: 'to-write',
  pov: '',
  words: 0,
  labels: [],
  done: false,
  page,
  ext: 'md',
});

const binder: BinderNode[] = [
  { id: 'prologue', type: 'scene' },
  { id: 'ch1', type: 'folder', title: 'Arrival', level: 'chapter', children: [{ id: 'landing', type: 'scene' }] },
  {
    id: 'ch2',
    type: 'folder',
    title: 'The Storm',
    level: 'chapter',
    children: [
      { id: 'squall', type: 'scene' },
      { id: 'ferry', type: 'scene' },
      { id: 'ideas', type: 'scene' },
      { id: 'blank', type: 'scene' },
    ],
  },
  { id: 'ch3', type: 'folder', title: '', level: 'chapter', children: [] },
  { id: 'loosefolder', type: 'folder', title: '', children: [] },
];

const book: BookShape = {
  binder,
  index: [
    row('prologue', 'Prologue'),
    row('landing', 'Landing'),
    row('squall', 'Squall'),
    row('ferry', 'Night ferry'),
    row('ideas', 'Ideas', 'note'),
    row('blank', ''),
    row('stray', 'Stray'),
    row('untitledpage', '', 'note'),
  ],
  bible: [{ id: 'mara', title: 'Mara', type: 'character', aliases: [], updated: '' }, { id: 'nameless', title: '', type: 'place', aliases: [], updated: '' }],
  plotLines: [{ id: 'debt', title: 'Debt' }],
  trashed: new Set(['oldscene', 'oldentry', 'ferry']),
};

const anchor = (quote: string): TextAnchor => ({ quote, prefix: '', suffix: '', start: 0 });
const scene = (id: string, quote?: string): NoteTarget => ({ kind: 'scene', id, ...(quote ? { anchor: anchor(quote) } : {}) });
const entry = (id: string, quote?: string): NoteTarget => ({ kind: 'entry', id, ...(quote ? { anchor: anchor(quote) } : {}) });
const place = (target: NoteTarget | null, b: BookShape = book) => placeOf({ target }, b);

describe('describeTarget (the list lines, preflight F12, F13, F34)', () => {
  it('scenes and their words', () => {
    expect(describeTarget(scene('ferry'), book)).toBe('On scene 2.2 Night ferry');
    expect(describeTarget(scene('ferry', 'the lighthouse was dark'), book)).toBe('On “the lighthouse was dark” in 2.2 Night ferry');
    expect(describeTarget(scene('prologue'), book)).toBe('On scene 1 Prologue');
    expect(describeTarget(scene('blank'), book)).toBe('On scene 2.3 Untitled scene');
  });

  it('a quote is one line and cut at 60 characters', () => {
    const long = 'a'.repeat(58) + ' b\n\ncde';
    expect(describeTarget(scene('ferry', long), book)).toBe(`On “${'a'.repeat(58)} b…” in 2.2 Night ferry`);
    expect(describeTarget(scene('ferry', 'one\n\n  two'), book)).toBe('On “one two” in 2.2 Night ferry');
    expect(clipQuote('x'.repeat(60), 60)).toBe('x'.repeat(60));
    expect(clipQuote('x'.repeat(61), 60)).toBe(`${'x'.repeat(60)}…`);
    expect(clipQuote('a b'.repeat(20), 30)).toBe(`${'a b'.repeat(10)}…`);
    expect(clipQuote(`${'x'.repeat(29)}😀😀`, 30)).toBe(`${'x'.repeat(29)}😀…`); // never half a character
  });

  it('note pages', () => {
    expect(describeTarget(scene('ideas'), book)).toBe('On the sketchpad “Ideas”');
    expect(describeTarget(scene('ideas', 'a thought'), book)).toBe('On “a thought” in the sketchpad “Ideas”');
    expect(describeTarget(scene('untitledpage'), book)).toBe('On the sketchpad “Untitled sketchpad”');
  });

  it('a scene with no number (a file not in the binder)', () => {
    expect(describeTarget(scene('stray'), book)).toBe('On “Stray”');
    expect(describeTarget(scene('stray', 'words'), book)).toBe('On “words” in “Stray”');
  });

  it('folders: by title, or by level and number when untitled', () => {
    expect(describeTarget({ kind: 'folder', id: 'ch2' }, book)).toBe('On The Storm');
    expect(describeTarget({ kind: 'folder', id: 'ch3' }, book)).toBe('On Chapter 3');
    expect(describeTarget({ kind: 'folder', id: 'loosefolder' }, book)).toBe('On Untitled folder');
  });

  it('story bible entries and their words', () => {
    expect(describeTarget(entry('mara'), book)).toBe('On the story bible entry “Mara”');
    expect(describeTarget(entry('mara', 'grey eyes'), book)).toBe('On “grey eyes” in the story bible entry “Mara”');
    expect(describeTarget(entry('nameless'), book)).toBe('On the story bible entry “Untitled entry”');
  });

  it('plot grid cells and plot lines', () => {
    expect(describeTarget({ kind: 'cell', scene: 'ferry', line: 'debt' }, book)).toBe('On the plot grid: Debt, scene 2.2 Night ferry');
    expect(describeTarget({ kind: 'plotline', id: 'debt' }, book)).toBe('On the plot line “Debt”');
  });

  it('a loose note', () => {
    expect(describeTarget(null, book)).toBe('Loose note');
  });
});

describe('onText (the `on` snapshot, D3)', () => {
  it('names each target as it is now', () => {
    expect(onText(scene('ferry', 'words'), book)).toBe('2.2 Night ferry');
    expect(onText(scene('ideas'), book)).toBe('Ideas');
    expect(onText(scene('stray'), book)).toBe('Stray');
    expect(onText({ kind: 'folder', id: 'ch2' }, book)).toBe('Chapter 2: The Storm');
    expect(onText({ kind: 'folder', id: 'ch3' }, book)).toBe('Chapter 3');
    expect(onText(entry('mara'), book)).toBe('Mara');
    expect(onText({ kind: 'cell', scene: 'ferry', line: 'debt' }, book)).toBe('Debt, 2.2 Night ferry');
    expect(onText({ kind: 'plotline', id: 'debt' }, book)).toBe('Debt');
    expect(onText(null, book)).toBe('');
  });
});

describe('placeOf', () => {
  it('a loose note', () => {
    expect(place(null)).toEqual({ state: 'loose' });
  });

  it('a reply whose note is missing', () => {
    expect(placeOf({ target: null, missingNote: true }, book)).toEqual({ state: 'gone', sentence: 'The note this reply belonged to is missing.' });
  });

  it('scenes: live, trashed, gone', () => {
    expect(place(scene('squall'))).toEqual({ state: 'live' });
    expect(place(scene('squall', 'words'))).toEqual({ state: 'live' });
    expect(place(scene('oldscene'))).toEqual({ state: 'trashed', sentence: 'The scene this note was on is in the trash.' });
    expect(place(scene('nowhere'))).toEqual({ state: 'gone', sentence: 'The scene this note was on is no longer in the book.' });
  });

  it('a scene with a live file and a trash file of the same id is live (preflight F20)', () => {
    expect(book.trashed.has('ferry')).toBe(true);
    expect(place(scene('ferry'))).toEqual({ state: 'live' });
  });

  it('a scene file that the binder does not name is not live', () => {
    expect(place(scene('stray'))).toEqual({ state: 'gone', sentence: 'The scene this note was on is no longer in the book.' });
  });

  it('a scene in the binder with no file is in the trash when its trash file is there', () => {
    const b = { ...book, binder: [...binder, { id: 'oldscene', type: 'scene' as const }] };
    expect(place(scene('oldscene'), b)).toEqual({ state: 'trashed', sentence: 'The scene this note was on is in the trash.' });
  });

  it('a scene turned into a note page stays live; so does a scene moved into another chapter', () => {
    expect(place(scene('ideas'))).toEqual({ state: 'live' });
    const moved: BinderNode[] = [
      { id: 'prologue', type: 'scene' },
      { id: 'ch1', type: 'folder', title: 'Arrival', level: 'chapter', children: [{ id: 'landing', type: 'scene' }, { id: 'squall', type: 'scene' }] },
    ];
    expect(place(scene('squall'), { ...book, binder: moved })).toEqual({ state: 'live' });
  });

  it('folders: live, removed', () => {
    expect(place({ kind: 'folder', id: 'ch3' })).toEqual({ state: 'live' });
    expect(place({ kind: 'folder', id: 'gone' })).toEqual({ state: 'gone', sentence: 'The chapter or section this note was on is no longer in the book.' });
    // A scene id is not a folder.
    expect(place({ kind: 'folder', id: 'squall' })).toEqual({ state: 'gone', sentence: 'The chapter or section this note was on is no longer in the book.' });
  });

  it('story bible entries: live, trashed, gone', () => {
    expect(place(entry('mara'))).toEqual({ state: 'live' });
    expect(place(entry('mara', 'grey eyes'))).toEqual({ state: 'live' });
    expect(place(entry('oldentry'))).toEqual({ state: 'trashed', sentence: 'The story bible entry this note was on is in the trash.' });
    expect(place(entry('nobody'))).toEqual({ state: 'gone', sentence: 'The story bible entry this note was on is no longer in the book.' });
  });

  it('plot lines: live, removed', () => {
    expect(place({ kind: 'plotline', id: 'debt' })).toEqual({ state: 'live' });
    expect(place({ kind: 'plotline', id: 'gone' })).toEqual({ state: 'gone', sentence: 'The plot line this note was on was removed.' });
  });

  it('plot grid cells: live; scene gone; line gone; scene trashed; scene a note page (preflight F21)', () => {
    const removed = { state: 'gone', sentence: 'The plot grid cell this note was on is gone: its scene or plot line was removed.' };
    expect(place({ kind: 'cell', scene: 'ferry', line: 'debt' })).toEqual({ state: 'live' });
    expect(place({ kind: 'cell', scene: 'nowhere', line: 'debt' })).toEqual(removed);
    expect(place({ kind: 'cell', scene: 'oldscene', line: 'debt' })).toEqual(removed);
    expect(place({ kind: 'cell', scene: 'ferry', line: 'gone' })).toEqual(removed);
    expect(place({ kind: 'cell', scene: 'ideas', line: 'debt' })).toEqual({
      state: 'gone',
      sentence: 'The plot grid cell this note was on is hidden while its scene is a sketchpad.',
    });
    expect(place({ kind: 'cell', scene: 'ideas', line: 'gone' })).toEqual(removed);
  });
});

describe('notes and the storyline board (Plotris storylines)', () => {
  // The fixture's plot line "Debt" (id `debt`, not an app id) and its cell on `ferry`, carried over to a board.
  const files = carryOverFiles({ binder, plotLines: [{ id: 'debt', title: 'Debt' }], cells: { [cellKey('ferry', 'debt')]: 'Owes the ferryman.' } }, book.index);
  const plot = buildPlot(files);
  const withBoard: BookShape = { ...book, plot };
  const S = storylineIdFor('debt');
  const H = carriedHappeningId('ferry', 'debt');

  it('without a board, every target reads as before', () => {
    expect(placeOf({ target: { kind: 'plotline', id: 'debt' } }, { ...book, plot: buildPlot([]) })).toEqual({ state: 'live' });
    expect(describeTarget({ kind: 'cell', scene: 'ferry', line: 'debt' }, { ...book, plot: null })).toBe('On the plot grid: Debt, scene 2.2 Night ferry');
  });

  it('a note on the old plot line shows on the storyline; one on the old cell on the happening made from it', () => {
    expect(placeOf({ target: { kind: 'plotline', id: 'debt' } }, withBoard)).toEqual({ state: 'live' });
    expect(describeTarget({ kind: 'plotline', id: 'debt' }, withBoard)).toBe('On the storyline “Debt”');
    expect(onText({ kind: 'plotline', id: 'debt' }, withBoard)).toBe('Debt');
    expect(placeOf({ target: { kind: 'cell', scene: 'ferry', line: 'debt' } }, withBoard)).toEqual({ state: 'live' });
    expect(describeTarget({ kind: 'cell', scene: 'ferry', line: 'debt' }, withBoard)).toBe('On the happening “Owes the ferryman.”');
    expect(onText({ kind: 'cell', scene: 'ferry', line: 'debt' }, withBoard)).toBe('Owes the ferryman.');
  });

  it('a new note on a happening', () => {
    const t = { kind: 'plotline' as const, id: S, happening: H };
    expect(placeOf({ target: t }, withBoard)).toEqual({ state: 'live' });
    expect(describeTarget(t, withBoard)).toBe('On the happening “Owes the ferryman.”');
  });

  it('a storyline or happening not on the board', () => {
    expect(placeOf({ target: { kind: 'plotline', id: 'gone' } }, withBoard)).toEqual({ state: 'gone', sentence: 'The storyline this note was on is not on the storyline board.' });
    expect(placeOf({ target: { kind: 'cell', scene: 'squall', line: 'debt' } }, withBoard)).toEqual({ state: 'gone', sentence: 'The happening this note was on is not on the storyline board.' });
    expect(describeTarget({ kind: 'cell', scene: 'squall', line: 'debt' }, withBoard)).toBe('On a happening of the storyline board');
  });
});
