// The Procrastinote page's list (plan D13, preflight F13, F33): every note in the book, loose notes
// and note pages, grouped in book order and filtered as the route's query says. Pure: the view reads
// the book, the notes and the note pages' text, and draws what this returns.
import { findNode, notePageIds, UNTITLED_NOTE } from '../project/binder';
import { NO_CHAPTER, folderLevelLabel } from '../project/corkboard';
import type { BinderNode } from '../project/types';
import { compareByTime, type Note } from '../notes/fold';
import { clipQuote, describeTarget, placeOf, type BookShape, type Place } from '../notes/place';
import type { NoteTarget } from '../notes/types';
import { parseTargetParam, type NotesFilters } from './router';
import { noteKey } from './noteCounts';
import { storylineRun } from '../plot/model';

export interface NoteItem {
  type: 'note';
  note: Note;
  /** What the note is on (`describeTarget`), or what it was on when its target has gone. */
  line: string;
  place: Place;
}

export interface PageItem {
  type: 'page';
  id: string;
  title: string;
  /** The page's first 140 characters, on one line. */
  excerpt: string;
  /** The listed notes on this page, under its card (F13). */
  notes: NoteItem[];
}

export interface NotesGroup {
  /** `loose`, `root` (No chapter), a folder id, `plot`, `bible`, `pages`, `detached`. */
  id: string;
  heading: string;
  level: 2 | 3;
  items: (NoteItem | PageItem)[];
}

export interface NotePage {
  id: string;
  title: string;
  body: string;
}

const UNTITLED_FOLDER = 'Untitled folder';
export const EXCERPT_LENGTH = 140;

/** Lower case, accents taken off (`é` reads as `e`), white space as one space. */
const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');

/** Whether `q` is in the note's text, its replies, its other wordings, its quote or its line; case and accents aside. */
export function matchesSearch(note: Note, line: string, q: string): boolean {
  const want = fold(q).trim();
  if (!want) return true;
  const t = note.target;
  const quote = t && (t.kind === 'scene' || t.kind === 'entry') ? (t.anchor?.quote ?? '') : '';
  const texts = [
    note.text,
    ...note.others.map((o) => o.text),
    ...note.replies.filter((r) => !r.trashed).flatMap((r) => [r.text, ...r.others.map((o) => o.text)]),
    quote,
    line,
  ];
  return texts.some((s) => fold(s).includes(want));
}

/** The first `n` characters of a page, on one line. */
export function excerptOf(body: string, n = EXCERPT_LENGTH): string {
  const chars = Array.from(body.replace(/\s+/g, ' ').trim());
  return chars.length <= n ? chars.join('') : `${chars.slice(0, n).join('').trimEnd()}…`;
}

type Category = Exclude<NotesFilters['on'], 'any'>;

/** The folder label as the corkboard writes it: `Chapter 2 · The storm`, `Section 2.1 · Rain`. */
function folderHeading(binder: BinderNode[], folder: Extract<BinderNode, { type: 'folder' }>, notes: ReadonlySet<string>): string {
  return [folderLevelLabel(binder, folder, notes), folder.title].filter(Boolean).join(' · ') || UNTITLED_FOLDER;
}

/** The ids a label filter reaches from a binder node: the node's own labels and every folder above it. */
function labelsUp(book: BookShape, id: string): Set<string> {
  const out = new Set<string>();
  const row = book.index.find((e) => e.id === id);
  for (const l of row?.labels ?? []) out.add(l);
  let at: string | null = id;
  while (at !== null) {
    const found = findNode(book.binder, at);
    if (!found) break;
    if (found.node.type === 'folder') for (const l of found.node.labels ?? []) out.add(l);
    at = found.parentId;
  }
  return out;
}

function labelsOfTarget(t: NoteTarget | null, book: BookShape): Set<string> {
  if (!t) return new Set();
  if (t.kind === 'scene' || t.kind === 'folder') return labelsUp(book, t.id);
  if (t.kind === 'cell') return labelsUp(book, t.scene);
  return new Set();
}

/** Whole notes first, then by where their words start, then oldest first. */
const byPlace = (a: NoteItem, b: NoteItem): number => {
  const start = (i: NoteItem) => {
    const t = i.note.target;
    return t && (t.kind === 'scene' || t.kind === 'entry') && t.anchor ? t.anchor.start : -1;
  };
  return start(a) - start(b) || compareByTime(a.note, b.note);
};

/**
 * The page's groups, in book order (D13, F13): `Loose notes`; `No chapter` and each top-level folder
 * as the corkboard has them (sections at level 3); `Plotris · storylines` (or the old `Plotris · plot
 * grid` for a book without a board); `Sideworld · story bible`;
 * `Note pages`; `No longer in the book`. Empty groups are left out.
 */
export function groupNotes(notes: Note[], pages: NotePage[], book: BookShape, f: NotesFilters): NotesGroup[] {
  const pageIds = notePageIds(book.index);
  const plot = book.plot ?? null;
  // The target filter as a key (an old cell's names the happening carried over from it, once there is a board).
  const wantTarget = f.target === null ? null : ((t) => (t ? noteKey(t, plot) : f.target))(filterTarget(f.target));
  const want = (n: Note) => {
    if (f.show === 'trash') return n.trashed;
    if (n.trashed) return false;
    return f.show === 'all' || n.status === f.show;
  };

  // Each listed note with its line, place and category.
  const listed: (NoteItem & { category: Category })[] = [];
  for (const note of notes) {
    if (!want(note)) continue;
    const place = placeOf(note, book);
    const t = note.target;
    let category: Category;
    let line: string;
    if (note.missingNote || place.state === 'loose') {
      category = 'loose';
      line = 'Loose note';
    } else if (place.state !== 'live') {
      category = 'detached';
      // The quote stays in the line, so a note on words and a whole-scene note are told apart (final review M10).
      const quote = (t?.kind === 'scene' || t?.kind === 'entry') && t.anchor ? `“${clipQuote(t.anchor.quote, 60)}” in ` : '';
      line = note.on ? `On ${quote}${note.on}` : describeTarget(t, book);
    } else {
      line = describeTarget(t, book);
      category =
        t!.kind === 'scene' ? (pageIds.has(t!.id) ? 'pages' : 'scenes') : t!.kind === 'folder' ? 'folders' : t!.kind === 'entry' ? 'bible' : 'plot';
    }
    if (f.on !== 'any' && f.on !== category) continue;
    if (f.label !== null && !labelsOfTarget(t, book).has(f.label)) continue;
    if (wantTarget !== null && (t === null || noteKey(t, plot) !== wantTarget)) continue;
    if (!matchesSearch(note, line, f.q)) continue;
    listed.push({ type: 'note', note, line, place, category });
  }
  const strip = ({ category: _c, ...item }: NoteItem & { category: Category }): NoteItem => item;
  const onTarget = new Map<string, NoteItem[]>();
  for (const item of listed) {
    if (item.category === 'loose' || item.category === 'detached') continue;
    const key = noteKey(item.note.target!, plot);
    onTarget.set(key, [...(onTarget.get(key) ?? []), strip(item)]);
  }
  const notesOn = (key: string) => (onTarget.get(key) ?? []).sort(byPlace);

  const groups: NotesGroup[] = [];
  const push = (g: NotesGroup) => {
    if (g.items.length) groups.push(g);
  };

  // Loose notes, newest first.
  push({
    id: 'loose',
    heading: 'Loose notes',
    level: 2,
    items: listed
      .filter((i) => i.category === 'loose')
      .map(strip)
      .sort((a, b) => compareByTime(b.note, a.note)),
  });

  // The manuscript: scenes loose at the top level as `No chapter`, then each top-level folder.
  const sceneNotes = (id: string) => (pageIds.has(id) ? [] : notesOn(`scene:${id}`));
  const scenesIn = (nodes: BinderNode[]): NoteItem[] =>
    nodes.flatMap((n) => (n.type === 'scene' ? sceneNotes(n.id) : [...notesOn(`folder:${n.id}`), ...scenesIn(n.children)]));
  push({ id: 'root', heading: NO_CHAPTER, level: 2, items: book.binder.flatMap((n) => (n.type === 'scene' ? sceneNotes(n.id) : [])) });
  for (const top of book.binder) {
    if (top.type !== 'folder') continue;
    const own: NoteItem[] = [...notesOn(`folder:${top.id}`)];
    const sections: NotesGroup[] = [];
    for (const child of top.children) {
      if (child.type === 'scene') own.push(...sceneNotes(child.id));
      else {
        const items = [...notesOn(`folder:${child.id}`), ...scenesIn(child.children)];
        if (items.length) sections.push({ id: child.id, heading: folderHeading(book.binder, child, pageIds), level: 3, items });
      }
    }
    if (own.length || sections.length) groups.push({ id: top.id, heading: folderHeading(book.binder, top, pageIds), level: 2, items: own }, ...sections);
  }

  // The plot grid: each plot line's own notes, then its cells in manuscript order.
  const order = new Map<string, number>();
  const walk = (nodes: BinderNode[]) => nodes.forEach((n) => (n.type === 'scene' ? order.set(n.id, order.size) : walk(n.children)));
  walk(book.binder);
  // The storyline board: each storyline's own notes, then those of the happenings in its row, left to right.
  if (plot?.exists) push({
    id: 'plot',
    heading: 'Plotris · storylines',
    level: 2,
    items: plot.storylines.flatMap((s) => [
      ...notesOn(`plotline:${s.id}`),
      ...storylineRun(plot, s.id)
        .filter((h) => h.home === s.id)
        .flatMap((h) => notesOn(`happening:${h.id}`)),
    ]),
  });
  else push({
    id: 'plot',
    heading: 'Plotris · storylines',
    level: 2,
    items: book.plotLines.flatMap((l) => {
      const cells = listed
        .filter((i) => i.category === 'plot' && i.note.target?.kind === 'cell' && i.note.target.line === l.id)
        .map(strip)
        .sort((a, b) => {
          const sa = a.note.target!.kind === 'cell' ? a.note.target!.scene : '';
          const sb = b.note.target!.kind === 'cell' ? b.note.target!.scene : '';
          return (order.get(sa) ?? 0) - (order.get(sb) ?? 0) || compareByTime(a.note, b.note);
        });
      return [...notesOn(`plotline:${l.id}`), ...cells];
    }),
  });

  push({ id: 'bible', heading: 'Sideworld · story bible', level: 2, items: book.bible.flatMap((e) => notesOn(`entry:${e.id}`)) });

  // Note pages in binder order: a card for each (under Open and Everything), its notes under it.
  const pageOrder = [...order.keys()].filter((id) => pageIds.has(id));
  const cards = f.show === 'open' || f.show === 'all';
  const pageItems: (NoteItem | PageItem)[] = [];
  for (const id of pageOrder) {
    const on = notesOn(`scene:${id}`);
    if (!cards) {
      pageItems.push(...on);
      continue;
    }
    if (f.on !== 'any' && f.on !== 'pages') continue;
    if (f.label !== null && !labelsUp(book, id).has(f.label)) continue;
    if (f.target !== null && f.target !== `scene:${id}`) continue;
    const page = pages.find((p) => p.id === id);
    const title = book.index.find((e) => e.id === id)?.title || UNTITLED_NOTE;
    const excerpt = excerptOf(page?.body ?? '');
    const q = fold(f.q).trim();
    if (q && !on.length && !fold(`${title} ${excerpt}`).includes(q)) continue;
    pageItems.push({ type: 'page', id, title, excerpt, notes: on });
  }
  push({ id: 'pages', heading: 'Sketchpads', level: 2, items: pageItems });

  push({
    id: 'detached',
    heading: 'No longer in the book',
    level: 2,
    items: listed
      .filter((i) => i.category === 'detached')
      .map(strip)
      .sort((a, b) => compareByTime(a.note, b.note)),
  });
  return groups;
}

/** `<n> open · <m> resolved · <k> note pages`, over the whole book (trashed notes aside). */
export function notesSummary(notes: Note[], book: BookShape): { open: number; resolved: number; pages: number } {
  const live = notes.filter((n) => !n.trashed);
  return {
    open: live.filter((n) => n.status === 'open').length,
    resolved: live.filter((n) => n.status === 'resolved').length,
    pages: notePageIds(book.index).size,
  };
}

/** The note target a `target` filter names, for its line; null when it names nothing. A happening's is a plot line target that names it. */
export function filterTarget(param: string): NoteTarget | null {
  const t = parseTargetParam(param);
  if (!t) return null;
  if (t.kind === 'happening') return { kind: 'plotline', id: '', happening: t.id };
  if (t.kind !== 'cell') return { kind: t.kind, id: t.id } as NoteTarget;
  const cut = t.id.indexOf(':');
  return cut < 0 ? null : { kind: 'cell', scene: t.id.slice(0, cut), line: t.id.slice(cut + 1) };
}
