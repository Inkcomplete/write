import { describe, expect, it } from 'vitest';
import { excerptOf, filterTarget, groupNotes, matchesSearch, notesSummary, type NoteItem, type NotesGroup, type PageItem } from './procrastinote';
import { NO_NOTES_FILTERS, type NotesFilters } from './router';
import type { Note } from '../notes/fold';
import type { BookShape } from '../notes/place';
import type { NoteTarget } from '../notes/types';
import type { BinderNode } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import { buildPlot } from '../plot/model';
import { carriedHappeningId } from '../plot/carryOver';
import { newColumn, newHappening, newStoryline, serializePlotRecord } from '../plot/records';
import type { PlotRecord } from '../plot/types';
import { columnPath, happeningPath, storylinePath } from '../project/paths';

const row = (id: string, title: string, page: 'text' | 'note' = 'text', labels: string[] = []): SceneIndexEntry => ({
  id,
  title,
  synopsis: '',
  status: 'to-write',
  pov: '',
  words: 0,
  labels,
  done: false,
  page,
  ext: 'md',
});

// A novel: a loose top-level scene, two chapters (the second with a section), note pages, a
// trashed scene and a removed plot line.
const binder: BinderNode[] = [
  { id: 'prologue', type: 'scene' },
  {
    id: 'ch1',
    type: 'folder',
    title: 'Arrival',
    level: 'chapter',
    labels: ['lab'],
    children: [
      { id: 'landing', type: 'scene' },
      { id: 'idea1', type: 'scene' },
    ],
  },
  {
    id: 'ch2',
    type: 'folder',
    title: 'The Storm',
    level: 'chapter',
    children: [
      { id: 'squall', type: 'scene' },
      { id: 'sec', type: 'folder', title: 'Rain', level: 'section', children: [{ id: 'ferry', type: 'scene' }] },
    ],
  },
  { id: 'idea2', type: 'scene' },
];

const book: BookShape = {
  binder,
  index: [
    row('prologue', 'Prologue'),
    row('landing', 'Landing'),
    row('idea1', 'Ideas', 'note'),
    row('squall', 'Squall'),
    row('ferry', 'Night ferry'),
    row('idea2', '', 'note'),
  ],
  bible: [
    { id: 'mara', title: 'Mara', type: 'character', aliases: [], updated: '' },
    { id: 'quay', title: 'Quay', type: 'place', aliases: [], updated: '' },
  ],
  plotLines: [{ id: 'debt', title: 'Debt' }],
  trashed: new Set(['oldscene']),
};

let clock = 0;
function note(id: string, target: NoteTarget | null, more: Partial<Note> = {}): Note {
  const at = `2026-12-0${1 + Math.floor(clock / 10)}T10:${String(clock++ % 10).padStart(2, '0')}:00Z`;
  return {
    id,
    text: `text of ${id}`,
    source: 'writer',
    at,
    leaves: [id],
    others: [],
    trashed: false,
    target,
    on: '',
    colour: 'yellow',
    status: 'open',
    replies: [],
    updated: at,
    ...more,
  };
}
const words = (quote: string, start: number) => ({ quote, prefix: '', suffix: '', start });
const scene = (id: string, quote?: string, start = 0): NoteTarget => ({ kind: 'scene', id, ...(quote ? { anchor: words(quote, start) } : {}) });

const notes: Note[] = [
  note('loose1', null),
  note('ferryLate', scene('ferry', 'the far quay', 200)),
  note('ferryWhole', scene('ferry')),
  note('ferryEarly', scene('ferry', 'night came', 10)),
  note('prologue', scene('prologue')),
  note('chapter2', { kind: 'folder', id: 'ch2' }),
  note('section', { kind: 'folder', id: 'sec' }),
  note('landing', scene('landing', 'the boat')),
  note('squall', scene('squall')),
  note('cell', { kind: 'cell', scene: 'ferry', line: 'debt' }),
  note('line', { kind: 'plotline', id: 'debt' }),
  note('quay', { kind: 'entry', id: 'quay' }),
  note('mara', { kind: 'entry', id: 'mara', anchor: words('grey eyes', 4) }),
  note('onPage', scene('idea1', 'a thought', 3)),
  note('trashedScene', scene('oldscene'), { on: '4 Old scene' }),
  note('removedLine', { kind: 'plotline', id: 'gone' }, { on: 'Revenge' }),
  note('resolved', scene('squall'), { status: 'resolved' }),
  note('binned', scene('squall'), { trashed: true }),
  note('orphan', null, { missingNote: true, on: '2.1 Landing' }),
  note('loose2', null),
];
const pages = [
  { id: 'idea1', title: 'Ideas', body: 'First line.\n\nA second   paragraph. ' + 'x'.repeat(300) },
  { id: 'idea2', title: '', body: 'Short.' },
];

const f = (more: Partial<NotesFilters> = {}): NotesFilters => ({ ...NO_NOTES_FILTERS, ...more });
const ids = (g: NotesGroup) => g.items.map((i) => (i.type === 'note' ? i.note.id : `page:${i.id}`));
const outline = (gs: NotesGroup[]) => gs.map((g) => `${g.level}:${g.heading}=${ids(g).join(',')}`);
const allIds = (gs: NotesGroup[]) =>
  gs.flatMap((g) => g.items.flatMap((i) => (i.type === 'note' ? [i.note.id] : [`page:${i.id}`, ...i.notes.map((n) => n.note.id)])));

describe('groupNotes: book order (D13, F13)', () => {
  it('loose notes, No chapter, each chapter with its sections, the plot grid, the story bible, note pages, then what has gone', () => {
    expect(outline(groupNotes(notes, pages, book, f()))).toEqual([
      '2:Loose notes=loose2,orphan,loose1',
      '2:No chapter=prologue',
      '2:Chapter 1 · Arrival=landing',
      '2:Chapter 2 · The Storm=chapter2,squall',
      '3:Section 2.2 · Rain=section,ferryWhole,ferryEarly,ferryLate',
      '2:Plotris · storylines=line,cell',
      '2:Sideworld · story bible=mara,quay',
      '2:Sketchpads=page:idea1,page:idea2',
      '2:No longer in the book=trashedScene,removedLine',
    ]);
  });

  it('notes on a note page are listed under its card, not in its chapter', () => {
    const page = groupNotes(notes, pages, book, f()).find((g) => g.id === 'pages')!.items[0] as PageItem;
    expect(page).toMatchObject({ type: 'page', id: 'idea1', title: 'Ideas' });
    expect(page.notes.map((n) => n.note.id)).toEqual(['onPage']);
    expect(page.notes[0]!.line).toBe('On “a thought” in the sketchpad “Ideas”');
  });

  it('a note page card: its title or Untitled note, and its first 140 characters on one line', () => {
    const items = groupNotes(notes, pages, book, f()).find((g) => g.id === 'pages')!.items as PageItem[];
    expect(items[0]!.excerpt.startsWith('First line. A second paragraph. xxx')).toBe(true);
    expect(Array.from(items[0]!.excerpt)).toHaveLength(141);
    expect(items[0]!.excerpt.endsWith('…')).toBe(true);
    expect(items[1]).toMatchObject({ title: 'Untitled sketchpad', excerpt: 'Short.' });
  });

  it('each note’s line and place', () => {
    const items = new Map(
      groupNotes(notes, pages, book, f())
        .flatMap((g) => g.items)
        .filter((i): i is NoteItem => i.type === 'note')
        .map((i) => [i.note.id, i]),
    );
    expect(items.get('ferryEarly')!.line).toBe('On “night came” in 2.2.1 Night ferry');
    expect(items.get('prologue')!.line).toBe('On scene 1 Prologue');
    expect(items.get('chapter2')!.line).toBe('On The Storm');
    expect(items.get('cell')!.line).toBe('On the storyline “Debt” at scene 2.2.1 Night ferry');
    expect(items.get('line')!.line).toBe('On the storyline “Debt”');
    expect(items.get('mara')!.line).toBe('On “grey eyes” in the story bible entry “Mara”');
    expect(items.get('loose1')).toMatchObject({ line: 'Loose note', place: { state: 'loose' } });
    expect(items.get('orphan')).toMatchObject({ line: 'Loose note', place: { state: 'gone', sentence: 'The note this reply belonged to is missing.' } });
    expect(items.get('trashedScene')).toMatchObject({ line: 'On 4 Old scene', place: { state: 'trashed', sentence: 'The scene this note was on is in the trash.' } });
    expect(items.get('removedLine')).toMatchObject({ line: 'On Revenge', place: { state: 'gone', sentence: 'The storyline this note was on was removed.' } });
  });

  it('a book with no notes and no note pages has no groups', () => {
    expect(groupNotes([], [], { ...book, index: book.index.filter((e) => e.page !== 'note') }, f())).toEqual([]);
  });
});

describe('groupNotes: filters', () => {
  it('Show: resolved only under Resolved and Everything; trashed only under In the trash', () => {
    expect(allIds(groupNotes(notes, pages, book, f({ show: 'resolved' })))).toEqual(['resolved']);
    expect(allIds(groupNotes(notes, pages, book, f({ show: 'trash' })))).toEqual(['binned']);
    const all = allIds(groupNotes(notes, pages, book, f({ show: 'all' })));
    expect(all).toContain('resolved');
    expect(all).toContain('ferryWhole');
    expect(all).not.toContain('binned');
    expect(allIds(groupNotes(notes, pages, book, f()))).not.toContain('resolved');
  });

  it('note pages under Open and Everything, not under Resolved or In the trash', () => {
    const cards = (show: NotesFilters['show']) => allIds(groupNotes(notes, pages, book, f({ show }))).filter((i) => i.startsWith('page:'));
    expect(cards('open')).toEqual(['page:idea1', 'page:idea2']);
    expect(cards('all')).toEqual(['page:idea1', 'page:idea2']);
    expect(cards('resolved')).toEqual([]);
    expect(cards('trash')).toEqual([]);
    // A resolved note on a note page is still listed in Note pages, without the card.
    const resolvedOnPage = note('rp', scene('idea1'), { status: 'resolved' });
    expect(outline(groupNotes([resolvedOnPage], pages, book, f({ show: 'resolved' })))).toEqual(['2:Sketchpads=rp']);
  });

  it('On: each kind of place alone', () => {
    const on = (o: NotesFilters['on']) => allIds(groupNotes(notes, pages, book, f({ on: o })));
    expect(on('scenes')).toEqual(['prologue', 'landing', 'squall', 'ferryWhole', 'ferryEarly', 'ferryLate']);
    expect(on('folders')).toEqual(['chapter2', 'section']);
    expect(on('bible')).toEqual(['mara', 'quay']);
    expect(on('plot')).toEqual(['line', 'cell']);
    expect(on('loose')).toEqual(['loose2', 'orphan', 'loose1']);
    expect(on('pages')).toEqual(['page:idea1', 'onPage', 'page:idea2']);
    expect(on('detached')).toEqual(['trashedScene', 'removedLine']);
  });

  it('Label on a chapter includes its scenes’ notes; on a scene, that scene’s', () => {
    expect(allIds(groupNotes(notes, pages, book, f({ label: 'lab' })))).toEqual(['landing', 'page:idea1', 'onPage']);
    const tagged: BookShape = { ...book, index: book.index.map((e) => (e.id === 'ferry' ? { ...e, labels: ['x'] } : e)) };
    expect(allIds(groupNotes(notes, pages, tagged, f({ label: 'x' })))).toEqual(['ferryWhole', 'ferryEarly', 'ferryLate', 'cell']);
    const sectionTagged: BookShape = {
      ...book,
      binder: book.binder.map((n) =>
        n.type === 'folder' && n.id === 'ch2' ? { ...n, children: n.children.map((c) => (c.type === 'folder' ? { ...c, labels: ['s'] } : c)) } : n,
      ),
    };
    expect(allIds(groupNotes(notes, pages, sectionTagged, f({ label: 's' })))).toEqual(['section', 'ferryWhole', 'ferryEarly', 'ferryLate', 'cell']);
  });

  it('a target: only the notes on it', () => {
    expect(allIds(groupNotes(notes, pages, book, f({ target: 'scene:ferry' })))).toEqual(['ferryWhole', 'ferryEarly', 'ferryLate']);
    expect(allIds(groupNotes(notes, pages, book, f({ target: 'cell:ferry:debt' })))).toEqual(['cell']);
    expect(allIds(groupNotes(notes, pages, book, f({ target: 'scene:idea1' })))).toEqual(['page:idea1', 'onPage']);
  });

  it('filters combine', () => {
    expect(allIds(groupNotes(notes, pages, book, f({ show: 'all', on: 'scenes', q: 'squall' })))).toEqual(['squall', 'resolved']);
    expect(allIds(groupNotes(notes, pages, book, f({ on: 'bible', q: 'grey' })))).toEqual(['mara']);
    expect(allIds(groupNotes(notes, pages, book, f({ on: 'plot', label: 'lab' })))).toEqual([]);
  });

  it('search: a page card by its title or text', () => {
    expect(allIds(groupNotes(notes, pages, book, f({ q: 'short' })))).toEqual(['page:idea2']);
  });
});

describe('matchesSearch', () => {
  const n = note('s', scene('ferry', 'Le café du port', 3), {
    text: 'Check the tide tables',
    replies: [{ ...note('r', null), text: 'Spring tides, not neap' }],
    others: [{ id: 'o', text: 'Another wording here', at: '' }],
  });
  it('over the text, replies, other wordings, the quote and the line; case and accents aside', () => {
    expect(matchesSearch(n, 'On scene 2', 'TIDE')).toBe(true);
    expect(matchesSearch(n, 'On scene 2', 'neap')).toBe(true);
    expect(matchesSearch(n, 'On scene 2', 'wording')).toBe(true);
    expect(matchesSearch(n, 'On scene 2', 'cafe')).toBe(true);
    expect(matchesSearch(n, 'On scene 2', 'CAFÉ')).toBe(true);
    expect(matchesSearch(n, 'On scene 2', 'scene 2')).toBe(true);
    expect(matchesSearch(n, 'On scene 2', 'storm')).toBe(false);
    expect(matchesSearch(n, 'x', '   ')).toBe(true);
  });
  it('a reply in the trash is not searched', () => {
    const t = { ...n, replies: [{ ...n.replies[0]!, trashed: true }] };
    expect(matchesSearch(t, '', 'neap')).toBe(false);
  });
});

describe('the rest', () => {
  it('summary over the whole book, trashed notes aside', () => {
    expect(notesSummary(notes, book)).toEqual({ open: 18, resolved: 1, pages: 2 });
  });
  it('excerptOf', () => {
    expect(excerptOf('  a\n\nb  ')).toBe('a b');
    expect(excerptOf('ab😀cd', 3)).toBe('ab😀…');
  });
  it('filterTarget', () => {
    expect(filterTarget('scene:a')).toEqual({ kind: 'scene', id: 'a' });
    expect(filterTarget('cell:s1:l1')).toEqual({ kind: 'cell', scene: 's1', line: 'l1' });
    expect(filterTarget('cell:s1')).toBeNull();
    expect(filterTarget('nope:a')).toBeNull();
  });
  it('1,000 notes are grouped quickly', () => {
    const many = Array.from({ length: 1000 }, (_, i) => note(`m${i}`, i % 3 ? scene(['ferry', 'squall', 'landing'][i % 3]!, `w${i}`, i) : null));
    const t0 = performance.now();
    groupNotes(many, pages, book, f({ q: 'text' }));
    expect(performance.now() - t0).toBeLessThan(150);
  });
});

describe('groupNotes: time order as the fold has it (final review M6)', () => {
  it('a time with a zone and two notes in the same millisecond sort by real time, then id', () => {
    const at = (id: string, when: string) => note(id, null, { at: when, updated: when });
    const list = [
      at('bbbb', '2026-12-06T10:00:00Z'),
      at('zone', '2026-12-06T11:30:00+02:00'), // 09:30Z: the oldest
      at('aaaa', '2026-12-06T10:00:00Z'),
    ];
    const loose = groupNotes(list, [], book, f()).find((g) => g.id === 'loose')!;
    // Newest first: of the two at 10:00, the higher id is the newer, as in the fold.
    expect(ids(loose)).toEqual(['bbbb', 'aaaa', 'zone']);
  });
});

describe('a note whose target has gone keeps its quote in its line (final review M10)', () => {
  it('a whole-scene note and a note on words of the same trashed scene are told apart', () => {
    const list = [note('wholeGone', scene('oldscene'), { on: '4 Old scene' }), note('wordsGone', scene('oldscene', 'the old lamp'), { on: '4 Old scene' })];
    const lines = new Map(
      groupNotes(list, [], book, f())
        .flatMap((g) => g.items)
        .filter((i): i is NoteItem => i.type === 'note')
        .map((i) => [i.note.id, i.line]),
    );
    expect(lines.get('wholeGone')).toBe('On 4 Old scene');
    expect(lines.get('wordsGone')).toBe('On “the old lamp” in 4 Old scene');
  });
});

describe('groupNotes with a storyline board', () => {
  const at = new Date(Date.UTC(2026, 11, 19, 10));
  const S = 'debtline0001';
  const T = 'tovline00001';
  const C = 'c00000000001';
  const H = 'happ00000001';
  const carried = carriedHappeningId('ferry', S);
  const rec = (r: PlotRecord) => ({
    path: r.kind === 'column' ? columnPath(r.value.id) : r.kind === 'storyline' ? storylinePath(r.value.id) : happeningPath(r.value.id),
    text: serializePlotRecord(r),
  });
  const plot = buildPlot([
    rec({ kind: 'column', value: newColumn(C, 'One', 1, at) }),
    rec({ kind: 'storyline', value: newStoryline(S, 'Debt', 'teal', 1, at) }),
    rec({ kind: 'storyline', value: newStoryline(T, 'Tov', 'amber', 2, at) }),
    rec({ kind: 'happening', value: newHappening(H, { title: 'Signs', text: '', column: C, rank: 1, storylines: [S, T] }, at) }),
    rec({ kind: 'happening', value: newHappening(carried, { title: 'Ferry', text: '', column: C, rank: 2, storylines: [S] }, at) }),
  ]);
  const boardBook: BookShape = { ...book, plotLines: [], plot };
  const board = [
    note('onLine', { kind: 'plotline', id: S }),
    note('onHappening', { kind: 'plotline', id: S, happening: H }),
    note('onOldCell', { kind: 'cell', scene: 'ferry', line: S }),
    note('onTov', { kind: 'plotline', id: T }),
    note('onGone', { kind: 'plotline', id: S, happening: 'gone00000001' }, { on: 'Old happening' }),
  ];

  it('each storyline’s notes, then its row’s happenings; a happening gone is no longer in the book', () => {
    expect(outline(groupNotes(board, [], boardBook, f())).filter((g) => !g.includes('Sketchpads'))).toEqual(['2:Plotris · storylines=onLine,onHappening,onOldCell,onTov', '2:No longer in the book=onGone']);
  });

  it('a happening’s notes are its own: the storyline’s filter does not take them, the happening’s takes the old cell’s too', () => {
    expect(allIds(groupNotes(board, [], boardBook, f({ target: `plotline:${S}` })))).toEqual(['onLine']);
    expect(allIds(groupNotes(board, [], boardBook, f({ target: `happening:${H}` })))).toEqual(['onHappening']);
    expect(allIds(groupNotes(board, [], boardBook, f({ target: `happening:${carried}` })))).toEqual(['onOldCell']);
    expect(allIds(groupNotes(board, [], boardBook, f({ target: `cell:ferry:${S}` })))).toEqual(['onOldCell']);
    expect(filterTarget(`happening:${H}`)).toEqual({ kind: 'plotline', id: '', happening: H });
  });
});
