// What a manuscript export of a novel holds, and in what order (step 6, Task 6). The Word export
// (docx.ts) and the Markdown export (Task 8) render these blocks; neither reads the book itself.
//
// What goes in (rulings F8, F26, F27, D6, D8, G4, G5):
// - the title block (the book's title, and the author remembered on this device) unless one
//   folder is exported or the caller asks for none;
// - the binder's folders and scenes in binder order. A folder's heading is its title exactly as
//   the binder shows it; only an empty or untouched title ("Untitled chapter") becomes the level
//   word and number ("Chapter 3", "Section 2.1") from formatFolderNumber, never from position. A
//   folder with no level and no title prints no heading. A folder holding nothing but note pages
//   prints nothing; an empty folder prints its heading. Depth 1 → heading 1, depth 2 → 2, deeper → 3;
// - each scene's text, read with the editor's own reader (mdToBlocks), so bold, italic, strike-
//   through and underline are what the writer sees and a literal `*` stays text. Paragraphs that are
//   blank in the editor are left out. A list item is a paragraph block with its place in its list
//   (`list`: level, kind, number, which list), never `first`; an empty item stays, so the list keeps
//   its shape; the list's marker lines give nothing (plan 2026-12-12-text-formatting, Task 5). A picture line alone in its paragraph is a picture block (step 7, F8): a scene holding only
//   a picture is printed; a typed line of that shape (stored with `\!`) stays text. A break goes
//   between two scenes with text or pictures, never after a heading or before the next one; an
//   empty scene gives nothing (no doubled break). With scene titles on, a scene's title (one level
//   below its folder; heading 2 at the top of the binder) stands in for the break; an empty title
//   falls back to the break;
// - never: note pages, trashed scenes, the story bible, synopses, labels, status, facts or plot
//   notes. Only the scenes given (the binder's) are read. Notes (post-its, Claude's notes) only
//   when the caller gives them (`notes`, step 11 D11, F25), which only the Word file does when the
//   writer ticks `Include open notes`: then each open note on a printed scene's words or on a whole
//   printed scene is a comment range in the runs, numbered in book order. Without `notes` the
//   blocks are exactly as before, so Markdown, the e-book and print never change.
//
// Novels only: a screenplay has its own exports, and buildManuscript refuses one (F8).
import { mdToBlocks, type ItemInfo } from '../editor/markdown';
import { formatFolderNumber, notePageIds } from '../project/binder';
import type { BinderNode, FolderLevel, Manifest, SceneMeta } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import type { PictureExt } from '../project/paths';
import type { PictureAttrs } from '../editor/markdown';
import { findAnchor, plainTextOfMarkdown } from '../notes/anchor';
import type { Note } from '../notes/fold';
import { formatNoteDate } from '../app/format';

/**
 * A run of text; bold, italic, strike-through and underline as the editor shows them. `startComments` / `endComments`: the
 * comment ranges (by number) that start just before / end just after this run; only with `notes`
 * (the Word file reads them; Markdown, the e-book and print ignore them).
 */
export type Inline = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; underline?: boolean; startComments?: number[]; endComments?: number[] };

/** A note as a Word comment (D11): its number in the document, who wrote it, when, and its paragraphs. */
export interface ExportComment {
  n: number;
  author: string;
  at: string;
  paragraphs: string[];
}

/** A comment range that starts in a paragraph: its number, its note, and whether its words were not found. */
export interface PlacedNote {
  n: number;
  note: string;
  changed?: true;
}

export type Block =
  | { kind: 'title'; title: string; author?: string }
  /** `id` and `level` (the folder's) only with `withIds`: the book model reads them; Word and Markdown do not (step 9, F3). */
  | { kind: 'heading'; depth: 1 | 2 | 3; text: string; id?: string; level?: FolderLevel }
  /** `scene` (the scene's id) only with `withIds`, as for a heading. */
  | { kind: 'sceneTitle'; depth: 2 | 3; text: string; scene?: string }
  | { kind: 'break' }
  /**
   * `first`: the paragraph follows the title, a heading, a scene title or a break (or starts the export).
   * `scene`: the id of the scene it comes from (the Markdown export prints that scene as stored).
   * `comments`: only with `notes`, the notes whose comment ranges start in this paragraph.
   * `list`: a list item's place in its list (`list` numbers the lists of its scene); an item is never `first`.
   */
  | { kind: 'para'; runs: Inline[]; first: boolean; scene?: string; comments?: PlacedNote[]; list?: ItemInfo }
  /**
   * A picture line alone in its paragraph (F8, F27). Description and caption are the line's own
   * (F18), never the book's picture list; `scene` as for a paragraph.
   */
  | { kind: 'picture'; id: string; ext: PictureExt; description: string; caption?: string; scene: string };

/**
 * What a scene shows, in order: paragraphs' runs, and pictures. `at`: where a paragraph starts in
 * the scene's plain text (plainTextOfMarkdown, the text a note's anchor is on).
 */
type SceneItem = { kind: 'para'; runs: Inline[]; at: number; list?: ItemInfo } | { kind: 'picture'; id: string; ext: PictureExt; description: string; caption?: string };

export interface ManuscriptInput {
  manifest: Manifest;
  /** The scene index: says which pages are note pages. */
  index: readonly Pick<SceneIndexEntry, 'id' | 'page'>[];
  /** The scenes to read, by id; a binder scene not given is left out. */
  scenes: readonly { meta: SceneMeta; body: string }[];
}

export interface ManuscriptOptions {
  /** One folder only (its heading as depth 1, no title block). */
  chapterId?: string;
  sceneTitles: boolean;
  /** Printed under the title (G5: remembered on this device, never in the book). */
  author?: string;
  /** Leave the title block out of a whole-book export (default: included). */
  titleBlock?: boolean;
  /**
   * Mark each heading with its folder's id and level, and each scene title with its scene (for
   * buildBook, step 9). Off by default, so the blocks of the Word and Markdown exports are as before.
   */
  withIds?: boolean;
  /**
   * The book's notes (foldNotes), for a Word file with `Include open notes` only. Open notes on a
   * printed scene's words or on a whole printed scene become comment ranges; every other note
   * (resolved, in the trash, loose, on a chapter, entry, cell or plot line) is left out.
   */
  notes?: readonly Note[];
}

export class NotANovelError extends Error {
  constructor() {
    super('Manuscript exports are for novels; a screenplay has its own exports.');
    this.name = 'NotANovelError';
  }
}

/** The word a folder's level prints as (`Chapter 3`); also the e-book's and the printed book's. */
export const LEVEL_WORD: Record<FolderLevel, string> = { act: 'Act', part: 'Part', chapter: 'Chapter', section: 'Section' };
const UNTITLED = /^Untitled (act|part|chapter|section)$/;

type Folder = Extract<BinderNode, { type: 'folder' }>;

/** A folder's heading text per G4, or null when it prints none. */
function headingOf(tree: BinderNode[], folder: Folder, notes: ReadonlySet<string>): string | null {
  const title = folder.title.trim();
  if (title && !UNTITLED.test(title)) return folder.title;
  if (!folder.level) return title ? folder.title : null;
  const number = formatFolderNumber(tree, folder.id, notes);
  return number ? `${LEVEL_WORD[folder.level]} ${number}` : LEVEL_WORD[folder.level];
}

/**
 * The paragraphs, list items and pictures of a scene body as the editor shows them (mdToBlocks);
 * blank paragraphs left out, empty items kept (a list keeps its shape), marker lines give nothing.
 */
function itemsOf(body: string): SceneItem[] {
  const out: SceneItem[] = [];
  /** Where the next paragraph or item starts in the plain text: joined by "\n", pictures and marker lines giving nothing (plainTextOfMarkdown). */
  let at = 0;
  for (const b of mdToBlocks(body)) {
    if (b.kind === 'listStart' || b.kind === 'listEnd') continue;
    if (b.kind === 'picture') {
      const a = b.node.attrs as PictureAttrs;
      out.push({ kind: 'picture', id: a.id, ext: a.ext, description: a.description, ...(a.caption ? { caption: a.caption } : {}) });
      continue;
    }
    const runs: Inline[] = [];
    for (const node of b.node.content ?? []) {
      if (node.type !== 'text' || !node.text) continue;
      const marks = (node.marks ?? []).map((m) => m.type);
      const run: Inline = { text: node.text };
      if (marks.includes('bold')) run.bold = true;
      if (marks.includes('italic')) run.italic = true;
      if (marks.includes('strike')) run.strike = true;
      if (marks.includes('underline')) run.underline = true;
      runs.push(run);
    }
    const start = at;
    at += (b.node.content ?? []).reduce((n, c) => n + (c.type === 'text' ? (c.text ?? '').length : 0), 0) + 1;
    if (b.kind === 'item') {
      out.push({ kind: 'para', runs, at: start, list: { ...b.item } });
      continue;
    }
    // Control characters count as blank: a Word file cannot carry them (xmlSafe drops them), so a
    // paragraph of only those would print empty (review M15).
    if (runs.every((r) => /^[ \t\u0000-\u0008\u000B-\u001F]*$/.test(r.text))) continue;
    out.push({ kind: 'para', runs, at: start });
  }
  return out;
}

/** Whether a node holds at least one page, all of them note pages. */
function noteOnly(node: Folder, notes: ReadonlySet<string>): boolean {
  const ids: string[] = [];
  const walk = (nodes: BinderNode[]) => nodes.forEach((n) => (n.type === 'scene' ? ids.push(n.id) : walk(n.children)));
  walk(node.children);
  return ids.length > 0 && ids.every((id) => notes.has(id));
}

export function findFolder(nodes: readonly BinderNode[], id: string): Folder | null {
  for (const n of nodes) {
    if (n.type !== 'folder') continue;
    if (n.id === id) return n;
    const hit = findFolder(n.children, id);
    if (hit) return hit;
  }
  return null;
}

/** Whether a note goes in a Word file (D11): open, not in the trash, whole, on a scene's words or a whole scene. */
function exportable(n: Note, scene: string): boolean {
  return n.status === 'open' && !n.trashed && !n.missingNote && n.target?.kind === 'scene' && n.target.id === scene;
}

/** A note's comment range in a scene's plain text, before it is numbered. */
interface Range {
  note: string;
  from: number;
  to: number;
  changed: boolean;
}

/**
 * Where the open notes on a scene go (F25 2): on their words, found with findAnchor in the same
 * plain text the editor uses, cut to the printed paragraphs; a whole-scene note on the scene's first
 * paragraph; a note whose words were not found, or found only as changed words, on the first
 * paragraph too, marked `changed` (D11). In order of where they start, then the notes' own order.
 */
function rangesOf(body: string, paras: readonly { at: number; len: number }[], notes: readonly Note[]): Range[] {
  // The first paragraph with words (an empty list item has none to hold a range).
  const first = paras.find((p) => p.len > 0) ?? paras[0]!;
  const whole = (note: string, changed: boolean): Range => ({ note, from: first.at, to: first.at + first.len, changed });
  let plain: string | null = null;
  const ranges = notes.map((n) => {
    const anchor = n.target?.kind === 'scene' ? n.target.anchor : undefined;
    if (!anchor) return whole(n.id, false);
    plain ??= plainTextOfMarkdown(body);
    const placed = findAnchor(plain, anchor);
    if (!placed || placed.match === 'changed') return whole(n.id, true);
    // Only what is printed: a blank paragraph the range crosses is not in the file.
    const hit = paras.filter((p) => Math.max(placed.from, p.at) < Math.min(placed.to, p.at + p.len));
    if (hit.length === 0) return whole(n.id, false);
    const a = hit[0]!;
    const b = hit[hit.length - 1]!;
    return { note: n.id, from: Math.max(placed.from, a.at), to: Math.min(placed.to, b.at + b.len), changed: false };
  });
  return ranges.map((r, i) => ({ r, i })).sort((x, y) => x.r.from - y.r.from || x.i - y.i).map((x) => x.r);
}

/** A paragraph's runs (starting at `at` in the plain text) split where ranges start and end, with their numbers. */
function markRuns(runs: readonly Inline[], at: number, ranges: readonly (Range & { n: number })[]): Inline[] {
  const len = runs.reduce((n, r) => n + r.text.length, 0);
  const inside = (o: number) => o >= at && o <= at + len;
  const starts = ranges.filter((r) => inside(r.from) && r.from < at + len);
  const ends = ranges.filter((r) => inside(r.to) && r.to > at);
  if (starts.length === 0 && ends.length === 0) return runs as Inline[];
  const cuts = new Set([...starts.map((r) => r.from - at), ...ends.map((r) => r.to - at)].filter((c) => c > 0 && c < len));
  const out: { run: Inline; from: number; to: number }[] = [];
  let pos = 0;
  for (const run of runs) {
    let from = 0;
    for (let k = 1; k < run.text.length; k++) {
      if (!cuts.has(pos + k)) continue;
      out.push({ run: { ...run, text: run.text.slice(from, k) }, from: pos + from, to: pos + k });
      from = k;
    }
    out.push({ run: from === 0 ? { ...run } : { ...run, text: run.text.slice(from) }, from: pos + from, to: pos + run.text.length });
    pos += run.text.length;
  }
  for (const piece of out) {
    const s = starts.filter((r) => r.from - at === piece.from).map((r) => r.n);
    const e = ends.filter((r) => r.to - at === piece.to).map((r) => r.n);
    if (s.length) piece.run.startComments = s;
    if (e.length) piece.run.endComments = e;
  }
  return out.map((p) => p.run);
}

/** The changed-words line a comment starts with when its note's words were not found (D11). */
export const WORDS_CHANGED = '(The words this note was on have changed.)';

/**
 * The comments for the notes placed in `blocks` (buildManuscript with `notes`), in book order: the
 * note's text, then each reply not in the trash as `<name>, <date>: <text>` (or `<date>: <text>`),
 * each line its own paragraph (D11). Author (F25 5): the note's name; with none `Claude` for a note
 * of Claude's, else `author` (the Word file's), else `Note`. Notes not placed are not here.
 */
export function exportNotes(notes: readonly Note[], blocks: readonly Block[], author?: string): ExportComment[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const lines = (text: string) => text.split('\n');
  const out: ExportComment[] = [];
  for (const b of blocks) {
    if (b.kind !== 'para' || !b.comments) continue;
    for (const c of b.comments) {
      const note = byId.get(c.note);
      if (!note) continue;
      const [head = '', ...rest] = lines(note.text);
      const paragraphs = [c.changed ? `${WORDS_CHANGED} ${head}` : head, ...rest];
      for (const r of note.replies) {
        if (r.trashed) continue;
        const who = [r.author?.trim(), formatNoteDate(r.at)].filter(Boolean).join(', ');
        const [first = '', ...more] = lines(r.text);
        paragraphs.push(who ? `${who}: ${first}` : first, ...more);
      }
      const name = note.author?.trim() || (note.source === 'claude' ? 'Claude' : author?.trim() || 'Note');
      out.push({ n: c.n, author: name, at: note.at, paragraphs });
    }
  }
  return out;
}

export function buildManuscript(input: ManuscriptInput, opts: ManuscriptOptions): Block[] {
  const { manifest } = input;
  if (manifest.kind !== 'novel') throw new NotANovelError();
  const notes = notePageIds(input.index as SceneIndexEntry[]);
  const bodies = new Map(input.scenes.map((s) => [s.meta.id, s]));
  const tree = manifest.binder;
  const blocks: Block[] = [];
  /** Whether the last block is a scene's paragraph (a break may follow). */
  let afterText = false;
  /** The next comment's number: notes are numbered in book order. */
  let nextComment = 0;

  const push = (block: Block) => {
    blocks.push(block);
    afterText = block.kind === 'para' || block.kind === 'picture';
  };

  const scene = (id: string, titleDepth: 2 | 3) => {
    if (notes.has(id)) return;
    const s = bodies.get(id);
    if (!s) return;
    const items = itemsOf(s.body);
    if (items.length === 0) return;
    const title = opts.sceneTitles ? s.meta.title.trim() : '';
    const paras = items.flatMap((it) => (it.kind === 'para' ? [{ at: it.at, len: it.runs.reduce((n, r) => n + r.text.length, 0) }] : []));
    const onScene = paras.length ? (opts.notes ?? []).filter((n) => exportable(n, id)) : [];
    const ranges = onScene.length ? rangesOf(s.body, paras, onScene).map((r) => ({ ...r, n: nextComment++ })) : [];
    if (title) push(opts.withIds ? { kind: 'sceneTitle', depth: titleDepth, text: s.meta.title, scene: id } : { kind: 'sceneTitle', depth: titleDepth, text: s.meta.title });
    else if (afterText) push({ kind: 'break' });
    for (const item of items) {
      // A paragraph after anything but a paragraph (a heading, a break, a picture) has no indent;
      // a list item is never first.
      if (item.kind === 'para') {
        const first = !item.list && blocks[blocks.length - 1]?.kind !== 'para';
        const list = item.list ? { list: item.list } : {};
        if (ranges.length === 0) push({ kind: 'para', runs: item.runs, first, scene: id, ...list });
        else {
          const len = item.runs.reduce((n, r) => n + r.text.length, 0);
          // An empty item holds a range only when the scene has no words at all (rangesOf): the
          // range is empty, on a run of no text, so the comment is still in the file.
          const here = ranges.filter((r) => r.from >= item.at && (r.from < item.at + len || (len === 0 && r.from === item.at)));
          const comments = here.map((r): PlacedNote => (r.changed ? { n: r.n, note: r.note, changed: true } : { n: r.n, note: r.note }));
          const runs = len === 0 && here.length ? [{ text: '', startComments: here.map((r) => r.n), endComments: here.map((r) => r.n) }] : markRuns(item.runs, item.at, ranges);
          push(comments.length ? { kind: 'para', runs, first, scene: id, comments, ...list } : { kind: 'para', runs, first, scene: id, ...list });
        }
      } else push({ ...item, scene: id });
    }
  };

  const walk = (nodes: BinderNode[], depth: number) => {
    for (const n of nodes) {
      if (n.type === 'scene') {
        scene(n.id, depth <= 2 ? 2 : 3); // top of the binder or in a depth-1 folder: 2
        continue;
      }
      if (noteOnly(n, notes)) continue;
      const text = headingOf(tree, n, notes);
      const d = Math.min(depth, 3) as 1 | 2 | 3;
      if (text !== null) {
        if (!opts.withIds) push({ kind: 'heading', depth: d, text });
        else push(n.level ? { kind: 'heading', depth: d, text, id: n.id, level: n.level } : { kind: 'heading', depth: d, text, id: n.id });
      }
      walk(n.children, depth + 1);
    }
  };

  if (opts.chapterId !== undefined) {
    const folder = findFolder(tree, opts.chapterId);
    if (!folder) throw new Error('That folder is not in the book.');
    walk([folder], 1);
  } else {
    if (opts.titleBlock !== false) {
      const author = opts.author?.trim();
      push(author ? { kind: 'title', title: manifest.title, author } : { kind: 'title', title: manifest.title });
    }
    walk(tree, 1);
  }
  return blocks;
}

/** The scene texts a manuscript holds, as plain text (for word counts and tests). */
export function plainText(blocks: readonly Block[]): string[] {
  return blocks.flatMap((b) => (b.kind === 'para' ? [b.runs.map((r) => r.text).join('')] : []));
}

/**
 * The parts of the book that can be exported on their own: the top-level folders (chapters, or acts
 * and parts), by the heading the export gives them; folders of note pages only are left out.
 */
export function chapterChoices(input: Pick<ManuscriptInput, 'manifest' | 'index'>): { id: string; title: string }[] {
  const notes = notePageIds(input.index as SceneIndexEntry[]);
  const tree = input.manifest.binder;
  return tree.flatMap((n) =>
    n.type === 'folder' && !noteOnly(n, notes) ? [{ id: n.id, title: headingOf(tree, n, notes) ?? 'Untitled' }] : [],
  );
}
