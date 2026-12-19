import { useSyncExternalStore } from 'react';
import type { Note } from '../notes/fold';
import type { NoteTarget } from '../notes/types';

export type BookView = 'write' | 'corkboard' | 'plot' | 'notes' | 'world';

export type Route =
  | { name: 'list' }
  | {
      name: 'book';
      projectId: string;
      view: BookView;
      sceneId: string | null;
      bibleId: string | null;
      /** What follows `?` in the hash (`?note=…`, the Procrastinote filters); empty when there is none. */
      query: URLSearchParams;
    }
  | { name: 'conflicts'; projectId: string }
  | { name: 'storage'; projectId: string }
  /** The book's Pictures page, in the Write view's main pane (step 7, preflight F10). */
  | { name: 'pictures'; projectId: string }
  /** The book's Trash, in the Write view's main pane (step 8, preflight F10). */
  | { name: 'trash'; projectId: string }
  /** Find and replace (step 8, T7; preflight F9, section H), in the Write view's main pane; `scene` is the item open when it was opened (`?scene=<id>`), for `Look in: This scene`. */
  | { name: 'find'; projectId: string; scene: string | null }
  /** Book details (step 9, preflight F2), in the Write view's main pane; novels only. */
  | { name: 'details'; projectId: string }
  /** The print view (step 9, preflight F26), in the Write view's main pane; novels only. */
  | { name: 'print'; projectId: string }
  /** Wordict, the book's progress page (step 10, preflight F1), in the Write view's main pane. */
  | { name: 'progress'; projectId: string }
  /** The book's Sharing page, everything shared from it (step 11, plan Task 12; preflight F2), in the Write view's main pane; novels only. */
  | { name: 'sharing'; projectId: string }
  | { name: 'settings'; projectId: string | null }
  | { name: 'open' };

export function parseHash(whole: string): Route {
  // The query is split off first, so `#/p/x/s/abc?note=y` is scene `abc` (F11).
  const at = whole.indexOf('?');
  const hash = at < 0 ? whole : whole.slice(0, at);
  const query = new URLSearchParams(at < 0 ? '' : whole.slice(at + 1));
  if (/^#\/storage\/?$/.test(hash)) return { name: 'open' };
  if (/^#\/settings\/?$/.test(hash)) return { name: 'settings', projectId: null };
  const st = /^#\/p\/([^/]+)\/settings\/?$/.exec(hash);
  if (st) return { name: 'settings', projectId: st[1]! };
  const f = /^#\/p\/([^/]+)\/find\/?$/.exec(hash);
  if (f) return { name: 'find', projectId: f[1]!, scene: query.get('scene') || null };
  const c = /^#\/p\/([^/]+)\/(conflicts|storage|pictures|trash|details|print|progress|sharing)\/?$/.exec(hash);
  if (c) return { name: c[2] as 'conflicts' | 'storage' | 'pictures' | 'trash' | 'details' | 'print' | 'progress' | 'sharing', projectId: c[1]! };
  const v = /^#\/p\/([^/]+)\/(corkboard|plot|notes|world)\/?$/.exec(hash);
  if (v) return { name: 'book', projectId: v[1]!, view: v[2] as BookView, sceneId: null, bibleId: null, query };
  const m = /^#\/p\/([^/]+)(?:\/([sb])\/([^/]+))?\/?$/.exec(hash);
  if (m) {
    const id = m[3] ?? null;
    return {
      name: 'book',
      projectId: m[1]!,
      view: 'write',
      sceneId: m[2] === 's' ? id : null,
      bibleId: m[2] === 'b' ? id : null,
      query,
    };
  }
  return { name: 'list' };
}

export type BookTarget = { sceneId?: string | null; bibleId?: string | null; view?: BookView };

/** `bookHref(id)`, `bookHref(id, sceneId)` or `bookHref(id, { sceneId | bibleId | view })`. */
export function bookHref(projectId: string, target?: string | null | BookTarget): string {
  const t: BookTarget = typeof target === 'string' || target == null ? { sceneId: target } : target;
  if (t.view === 'corkboard' || t.view === 'plot' || t.view === 'notes' || t.view === 'world') return `#/p/${projectId}/${t.view}`;
  if (t.sceneId) return `#/p/${projectId}/s/${t.sceneId}`;
  if (t.bibleId) return `#/p/${projectId}/b/${t.bibleId}`;
  return `#/p/${projectId}`;
}

/** The Procrastinote page's filters, kept in the URL so they survive a reload and Back (D13). */
export interface NotesFilters {
  show: 'open' | 'resolved' | 'trash' | 'all';
  on: 'any' | 'scenes' | 'folders' | 'bible' | 'plot' | 'loose' | 'pages' | 'detached';
  label: string | null;
  q: string;
  /** `<kind>:<id>` (a cell: `cell:<sceneId>:<plotLineId>`; a happening of the storyline board: `happening:<id>`), from a target's `See its notes`. */
  target: string | null;
}

const SHOWS: readonly NotesFilters['show'][] = ['open', 'resolved', 'trash', 'all'];
const ONS: readonly NotesFilters['on'][] = ['any', 'scenes', 'folders', 'bible', 'plot', 'loose', 'pages', 'detached'];
/** What the `target` filter can name: a note target's kind, or a happening of the storyline board. */
export type TargetParamKind = NoteTarget['kind'] | 'happening';
const TARGET_KINDS: readonly TargetParamKind[] = ['scene', 'folder', 'entry', 'cell', 'plotline', 'happening'];

export const NO_NOTES_FILTERS: NotesFilters = { show: 'open', on: 'any', label: null, q: '', target: null };

/** `#/p/<id>/notes?show=…&on=…&label=…&q=…&target=<kind>:<id>`; filters left at their default are left out. */
export function notesHref(projectId: string, f: Partial<NotesFilters> = {}): string {
  const q = new URLSearchParams();
  if (f.show && f.show !== 'open') q.set('show', f.show);
  if (f.on && f.on !== 'any') q.set('on', f.on);
  if (f.label) q.set('label', f.label);
  if (f.q) q.set('q', f.q);
  if (f.target) q.set('target', f.target);
  const query = q.toString();
  return `#/p/${projectId}/notes${query ? `?${query}` : ''}`;
}

/** Rule the World: `#/p/<id>/world`, with `?board=…&card=…` when a board or a card is to be shown. */
export function worldHref(projectId: string, target?: { board?: string; card?: string }): string {
  const q = new URLSearchParams();
  if (target?.board) q.set('board', target.board);
  if (target?.card) q.set('card', target.card);
  const query = q.toString();
  return `#/p/${projectId}/world${query ? `?${query}` : ''}`;
}

/** The filters in a notes route's query; anything unknown reads as its default. */
export function notesFilters(query: URLSearchParams): NotesFilters {
  const show = query.get('show') as NotesFilters['show'];
  const on = query.get('on') as NotesFilters['on'];
  const target = query.get('target');
  return {
    show: SHOWS.includes(show) ? show : 'open',
    on: ONS.includes(on) ? on : 'any',
    label: query.get('label') || null,
    q: query.get('q') ?? '',
    target: target && parseTargetParam(target) ? target : null,
  };
}

/**
 * A note target as the `target` filter writes it. A note on a happening (a plot line target that
 * names the happening) is keyed by the happening, so it is never counted as its storyline's.
 */
export function targetParam(t: NoteTarget): string {
  if (t.kind === 'plotline' && t.happening !== undefined) return `happening:${t.happening}`;
  return t.kind === 'cell' ? `cell:${t.scene}:${t.line}` : `${t.kind}:${t.id}`;
}

/** Reads `<kind>:<id>`, split on the first colon only, so a cell's id is `<sceneId>:<plotLineId>` (F41). */
export function parseTargetParam(s: string): { kind: TargetParamKind; id: string } | null {
  const at = s.indexOf(':');
  if (at < 0) return null;
  const kind = s.slice(0, at) as TargetParamKind;
  const id = s.slice(at + 1);
  return TARGET_KINDS.includes(kind) && id ? { kind, id } : null;
}

/** The Write view with a binder row focused: `#/p/<id>?row=<rowId>` (a chapter or section, Task 8). */
export function rowHref(projectId: string, rowId: string): string {
  return `${bookHref(projectId)}?${new URLSearchParams({ row: rowId }).toString()}`;
}

/**
 * Where a note's `Go to` leads: its scene or entry, with `?note=<id>` so the editor opens on it; a
 * chapter or section's row in the binder (`?row=`); on the storyline board, an old plot grid cell
 * (`?cell=<scene>:<line>`, the happening carried over from it), a storyline (`?line=<id>`) or a
 * happening (`?happening=<id>`). A loose note has none.
 */
export function noteTargetHref(projectId: string, note: Pick<Note, 'id' | 'target'>): string | null {
  const t = note.target;
  const q = `?${new URLSearchParams({ note: note.id }).toString()}`;
  if (t?.kind === 'scene') return `${bookHref(projectId, { sceneId: t.id })}${q}`;
  if (t?.kind === 'entry') return `${bookHref(projectId, { bibleId: t.id })}${q}`;
  if (t?.kind === 'folder') return rowHref(projectId, t.id);
  if (t?.kind === 'cell') return `${bookHref(projectId, { view: 'plot' })}?${new URLSearchParams({ cell: `${t.scene}:${t.line}` }).toString()}`;
  if (t?.kind === 'plotline' && t.happening !== undefined) return `${bookHref(projectId, { view: 'plot' })}?${new URLSearchParams({ happening: t.happening }).toString()}`;
  if (t?.kind === 'plotline') return `${bookHref(projectId, { view: 'plot' })}?${new URLSearchParams({ line: t.id }).toString()}`;
  return null;
}

// The scene or bible entry last open in each book this session, so the Write tab can return to it.
const lastOpen = new Map<string, BookTarget>();

export function rememberBookTarget(projectId: string, target: { sceneId: string | null; bibleId: string | null }): void {
  if (target.sceneId || target.bibleId) lastOpen.set(projectId, { sceneId: target.sceneId, bibleId: target.bibleId });
  else lastOpen.delete(projectId);
}

export function writeHref(projectId: string): string {
  return bookHref(projectId, lastOpen.get(projectId));
}

export function conflictsHref(projectId: string): string {
  return `#/p/${projectId}/conflicts`;
}

export function storageHref(projectId: string): string {
  return `#/p/${projectId}/storage`;
}

export function picturesHref(projectId: string): string {
  return `#/p/${projectId}/pictures`;
}

export function trashHref(projectId: string): string {
  return `#/p/${projectId}/trash`;
}

/** Book details: the title, author, language and the rest of what goes on the title page and into the e-book (step 9). */
export function detailsHref(projectId: string): string {
  return `#/p/${projectId}/details`;
}

/** The print view: a typeset interior printed through the browser's own dialog (step 9). */
export function printHref(projectId: string): string {
  return `#/p/${projectId}/print`;
}

/** Wordict: the book's goals, words written each day, the un-progress numbers and the promise log (step 10). */
export function progressHref(projectId: string): string {
  return `#/p/${projectId}/progress`;
}

/** The Sharing page: everything the writer has shared from this book, with what can be done to each (step 11). */
export function sharingHref(projectId: string): string {
  return `#/p/${projectId}/sharing`;
}

/** The Find and replace page; `itemId` is the scene, note page or entry open when it was opened. */
export function findHref(projectId: string, itemId?: string | null): string {
  return `#/p/${projectId}/find${itemId ? `?${new URLSearchParams({ scene: itemId }).toString()}` : ''}`;
}

/** A match's `Open`: its scene, note page or entry, with `?find=<paragraph>:<from>:<to>` so the editor selects it. */
export function findAtHref(
  projectId: string,
  item: { itemId: string; kind: 'scene' | 'note-page' | 'entry' },
  match: { paragraph: number; from: number; to: number },
): string {
  const at = item.kind === 'entry' ? bookHref(projectId, { bibleId: item.itemId }) : bookHref(projectId, item.itemId);
  return `${at}?${new URLSearchParams({ find: `${match.paragraph}:${match.from}:${match.to}` }).toString()}`;
}

/** The plain-text range in a book route's `?find=`; null when there is none or it cannot be read. */
export function findParam(query: URLSearchParams): { from: number; to: number } | null {
  const m = /^(\d+):(\d+):(\d+)$/.exec(query.get('find') ?? '');
  if (!m) return null;
  const from = Number(m[2]);
  const to = Number(m[3]);
  return to >= from ? { from, to } : null;
}

export function settingsHref(projectId?: string | null): string {
  return projectId ? `#/p/${projectId}/settings` : '#/settings';
}

/** The home screen's "Open a book from storage". */
export const OPEN_FROM_STORAGE_HREF = '#/storage';

export function navigate(hash: string): void {
  location.hash = hash;
}

let headingWanted = false;

/**
 * Call when a menu or a dialog sends the writer to another page of the main pane: its controls
 * are gone or far away, so the page's heading takes the focus when it shows (final review m6).
 * `href` is where they are sent. When that page is already showing, no page arrives to take the
 * focus, so nothing is asked: it would wait for whichever page opened next (re-review N6).
 */
export function focusHeadingOnArrival(href: string): void {
  headingWanted = location.hash !== href;
}

/** Whether the page now showing was asked to focus its heading; true once per asking. */
export function arrivedForHeading(): boolean {
  const wanted = headingWanted;
  headingWanted = false;
  return wanted;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

const getHash = () => location.hash;

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getHash);
  return parseHash(hash);
}
