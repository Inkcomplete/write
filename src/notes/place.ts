// Where a note belongs in the book as it is now (plan D6), and how its target is named (D3,
// preflight F12, F13, F21, F34). Pure: nothing is ever written because a target moved or went;
// this is worked out again each time from the binder, the scene index, the story bible and the
// plot lines. Once the book has a storyline board (Plotris storylines), a note on a plot line or a
// plot grid cell is read as a note on the board (src/plot/notes.ts): the storyline with the plot
// line's id, the happening carried over from the cell; no note file is rewritten for it.
import { findNode, formatSceneNumber, notePageIds, UNTITLED_NOTE } from '../project/binder';
import { folderLevelLabel, UNTITLED_SCENE } from '../project/corkboard';
import type { BibleMeta, BinderNode, PlotLine } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import type { Note } from './fold';
import type { NoteTarget } from './types';
import type { Plot } from '../plot/model';
import { plotNoteHome, type PlotNoteHome } from '../plot/notes';

export interface BookShape {
  binder: BinderNode[];
  index: SceneIndexEntry[];
  bible: BibleMeta[];
  plotLines: PlotLine[];
  /** Ids with a file under trash/ (scenes and entries). */
  trashed: ReadonlySet<string>;
  /** The storyline board, once read (src/plot/model.ts); absent or null while it is not, or for a book without one the old grid's rules apply. */
  plot?: Plot | null;
}

export type Place =
  | { state: 'live' }
  | { state: 'loose' }
  | { state: 'trashed'; sentence: string }
  | { state: 'gone'; sentence: string };

const UNTITLED_ENTRY = 'Untitled entry';
const UNTITLED_FOLDER = 'Untitled folder';

const gone = (sentence: string): Place => ({ state: 'gone', sentence });
const SCENE_TRASHED: Place = { state: 'trashed', sentence: 'The scene this note was on is in the trash.' };
const SCENE_GONE = gone('The scene this note was on is no longer in the book.');
const FOLDER_GONE = gone('The chapter or section this note was on is no longer in the book.');
const ENTRY_TRASHED: Place = { state: 'trashed', sentence: 'The story bible entry this note was on is in the trash.' };
const ENTRY_GONE = gone('The story bible entry this note was on is no longer in the book.');
const LINE_GONE = gone('The plot line this note was on was removed.');
const CELL_GONE = gone('The plot grid cell this note was on is gone: its scene or plot line was removed.');
const CELL_HIDDEN = gone('The plot grid cell this note was on is hidden while its scene is a sketchpad.');
const NOTE_MISSING = gone('The note this reply belonged to is missing.');
const STORYLINE_OFF = gone('The storyline this note was on is not on the storyline board.');
const HAPPENING_OFF = gone('The happening this note was on is not on the storyline board.');

/** Where on the storyline board a note's target is, when the book has a board; null otherwise. */
const boardHome = (t: NoteTarget, book: BookShape): PlotNoteHome | null => (book.plot ? plotNoteHome(t, book.plot) : null);

/** A storyline's name, shown or removed, or the plot line's title; '' when none is known. */
function storylineName(id: string, book: BookShape): string {
  const p = book.plot;
  return p?.storylines.find((s) => s.id === id)?.name ?? p?.removedStorylines.get(id) ?? book.plotLines.find((l) => l.id === id)?.title ?? '';
}

/** A happening's title, shown or removed; '' when it is not here. */
const happeningTitle = (id: string, book: BookShape): string => book.plot?.happenings.get(id)?.title ?? book.plot?.removedTitles.get(id) ?? '';

/** A scene (or note page) is live when the scene index has it and the binder names it (preflight F20). */
const sceneLive = (id: string, book: BookShape): boolean =>
  book.index.some((e) => e.id === id) && findNode(book.binder, id)?.node.type === 'scene';

/**
 * Where the note belongs: live (its target is in the book), loose (no target), trashed (its scene
 * or entry has a trash file and is not live) or gone, with the sentence that says why.
 */
export function placeOf(note: Pick<Note, 'target' | 'missingNote'>, book: BookShape): Place {
  if (note.missingNote) return NOTE_MISSING;
  const t = note.target;
  if (t === null) return { state: 'loose' };
  const home = boardHome(t, book);
  if (home?.kind === 'storyline') return book.plot!.storylines.some((s) => s.id === home.id) ? { state: 'live' } : STORYLINE_OFF;
  if (home?.kind === 'happening') return book.plot!.happenings.has(home.id) ? { state: 'live' } : HAPPENING_OFF;
  switch (t.kind) {
    case 'scene':
      return sceneLive(t.id, book) ? { state: 'live' } : book.trashed.has(t.id) ? SCENE_TRASHED : SCENE_GONE;
    case 'entry':
      return book.bible.some((e) => e.id === t.id) ? { state: 'live' } : book.trashed.has(t.id) ? ENTRY_TRASHED : ENTRY_GONE;
    case 'folder':
      return findNode(book.binder, t.id)?.node.type === 'folder' ? { state: 'live' } : FOLDER_GONE;
    case 'plotline':
      return book.plotLines.some((l) => l.id === t.id) ? { state: 'live' } : LINE_GONE;
    case 'cell': {
      if (!book.plotLines.some((l) => l.id === t.line) || !sceneLive(t.scene, book)) return CELL_GONE;
      return book.index.find((e) => e.id === t.scene)?.page === 'note' ? CELL_HIDDEN : { state: 'live' };
    }
  }
}

/** The quote on one line (runs of white space as one space), cut after `max` characters with “…”. */
export function clipQuote(quote: string, max: number): string {
  const chars = Array.from(quote.replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max).join('').trimEnd()}…`;
}

interface SceneName {
  /** “2.3”, or null for a note page or a scene the binder does not number. */
  number: string | null;
  title: string;
  notePage: boolean;
}

function sceneName(id: string, book: BookShape): SceneName {
  const row = book.index.find((e) => e.id === id);
  const notePage = row?.page === 'note';
  const number = notePage ? null : formatSceneNumber(book.binder, id, notePageIds(book.index));
  return { number, title: row?.title || (notePage ? UNTITLED_NOTE : UNTITLED_SCENE), notePage };
}

/** “Chapter 2”, “Section 2.1”; '' for a folder with no level or number. */
function folderLabel(id: string, book: BookShape): string {
  const node = findNode(book.binder, id)?.node;
  return node?.type === 'folder' ? folderLevelLabel(book.binder, node, notePageIds(book.index)) : '';
}

const folderTitle = (id: string, book: BookShape): string => {
  const node = findNode(book.binder, id)?.node;
  return node?.type === 'folder' ? node.title : '';
};

const entryTitle = (id: string, book: BookShape): string => book.bible.find((e) => e.id === id)?.title || UNTITLED_ENTRY;
const lineTitle = (id: string, book: BookShape): string => book.plotLines.find((l) => l.id === id)?.title ?? '';
/** “2.3 Night ferry”, or the title alone when the scene has no number. */
const numbered = (s: SceneName): string => (s.number === null ? s.title : `${s.number} ${s.title}`);

/**
 * The line that says what a note is on, as the lists show it: `On scene 2.3 Night ferry`,
 * `On “the words” in 2.3 Night ferry`, `On the note page “Ideas”`, `On The Storm`, `On the story
 * bible entry “Mara”`, `On the plot grid: Debt, scene 2.3 Night ferry`, `On the plot line “Debt”`,
 * `Loose note`. Named from the book as it is now: for a target that has gone, show `on` instead.
 */
export function describeTarget(target: NoteTarget | null, book: BookShape): string {
  if (target === null) return 'Loose note';
  const home = boardHome(target, book);
  if (home?.kind === 'storyline') return `On the storyline “${storylineName(home.id, book)}”`;
  if (home?.kind === 'happening') {
    const title = happeningTitle(home.id, book);
    return title ? `On the happening “${title}”` : 'On a happening of the storyline board';
  }
  switch (target.kind) {
    case 'scene': {
      const s = sceneName(target.id, book);
      const quote = target.anchor ? `“${clipQuote(target.anchor.quote, 60)}”` : null;
      if (s.notePage) return quote ? `On ${quote} in the sketchpad “${s.title}”` : `On the sketchpad “${s.title}”`;
      if (s.number === null) return quote ? `On ${quote} in “${s.title}”` : `On “${s.title}”`;
      return quote ? `On ${quote} in ${s.number} ${s.title}` : `On scene ${s.number} ${s.title}`;
    }
    case 'folder':
      return `On ${folderTitle(target.id, book) || folderLabel(target.id, book) || UNTITLED_FOLDER}`;
    case 'entry': {
      const title = entryTitle(target.id, book);
      return target.anchor ? `On “${clipQuote(target.anchor.quote, 60)}” in the story bible entry “${title}”` : `On the story bible entry “${title}”`;
    }
    case 'cell': {
      const s = sceneName(target.scene, book);
      const scene = s.number === null ? `“${s.title}”` : `scene ${s.number} ${s.title}`;
      return `On the plot grid: ${lineTitle(target.line, book)}, ${scene}`;
    }
    case 'plotline':
      return `On the plot line “${lineTitle(target.id, book)}”`;
  }
}

/**
 * The target's name as it is now, kept in a note's `on` (D3) so a note whose target has gone can
 * still say what it was on: `2.3 Night ferry`, `Chapter 2: The Storm`, `Mara`, `Debt, 2.3 Night
 * ferry`, `Debt`; '' for a loose note.
 */
export function onText(target: NoteTarget | null, book: BookShape): string {
  if (target === null) return '';
  const home = boardHome(target, book);
  if (home?.kind === 'storyline') return storylineName(home.id, book);
  if (home?.kind === 'happening') return happeningTitle(home.id, book);
  switch (target.kind) {
    case 'scene':
      return numbered(sceneName(target.id, book));
    case 'folder': {
      const label = folderLabel(target.id, book);
      const title = folderTitle(target.id, book);
      return (label && title ? `${label}: ${title}` : label || title) || UNTITLED_FOLDER;
    }
    case 'entry':
      return entryTitle(target.id, book);
    case 'cell':
      return `${lineTitle(target.line, book)}, ${numbered(sceneName(target.scene, book))}`;
    case 'plotline':
      return lineTitle(target.id, book);
  }
}
