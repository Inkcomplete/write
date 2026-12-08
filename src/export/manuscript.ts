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
// - each scene's text, parsed with the editor's own parser (mdToDoc), so bold and italic are what
//   the writer sees and a literal `*` stays text. Paragraphs that are blank in the editor are left
//   out. A picture line alone in its paragraph is a picture block (step 7, F8): a scene holding only
//   a picture is printed; a typed line of that shape (stored with `\!`) stays text. A break goes
//   between two scenes with text or pictures, never after a heading or before the next one; an
//   empty scene gives nothing (no doubled break). With scene titles on, a scene's title (one level
//   below its folder; heading 2 at the top of the binder) stands in for the break; an empty title
//   falls back to the break;
// - never: note pages, trashed scenes, post-it notes, Claude's notes, the story bible, synopses,
//   labels, status, facts or plot notes. Only the scenes given (the binder's) are read.
//
// Novels only: a screenplay has its own exports, and buildManuscript refuses one (F8).
import { mdToDoc } from '../editor/markdown';
import { formatFolderNumber, notePageIds } from '../project/binder';
import type { BinderNode, FolderLevel, Manifest, SceneMeta } from '../project/types';
import type { SceneIndexEntry } from '../store/projectStore';
import type { PictureExt } from '../project/paths';
import type { PictureAttrs } from '../editor/markdown';

/** A run of text; bold and italic as the editor shows them. Later steps may add marks. */
export type Inline = { text: string; bold?: boolean; italic?: boolean };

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
   */
  | { kind: 'para'; runs: Inline[]; first: boolean; scene?: string }
  /**
   * A picture line alone in its paragraph (F8, F27). Description and caption are the line's own
   * (F18), never the book's picture list; `scene` as for a paragraph.
   */
  | { kind: 'picture'; id: string; ext: PictureExt; description: string; caption?: string; scene: string };

/** What a scene shows, in order: paragraphs' runs, and pictures. */
type SceneItem = { kind: 'para'; runs: Inline[] } | { kind: 'picture'; id: string; ext: PictureExt; description: string; caption?: string };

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

/** The paragraphs and pictures of a scene body as the editor shows them; blank paragraphs left out. */
function itemsOf(body: string): SceneItem[] {
  const out: SceneItem[] = [];
  for (const p of mdToDoc(body).content ?? []) {
    if (p.type === 'picture') {
      const a = p.attrs as PictureAttrs;
      out.push({ kind: 'picture', id: a.id, ext: a.ext, description: a.description, ...(a.caption ? { caption: a.caption } : {}) });
      continue;
    }
    const runs: Inline[] = [];
    for (const node of p.content ?? []) {
      if (node.type !== 'text' || !node.text) continue;
      const marks = (node.marks ?? []).map((m) => m.type);
      const run: Inline = { text: node.text };
      if (marks.includes('bold')) run.bold = true;
      if (marks.includes('italic')) run.italic = true;
      runs.push(run);
    }
    // Control characters count as blank: a Word file cannot carry them (xmlSafe drops them), so a
    // paragraph of only those would print empty (review M15).
    if (runs.every((r) => /^[ \t\u0000-\u0008\u000B-\u001F]*$/.test(r.text))) continue;
    out.push({ kind: 'para', runs });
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

export function buildManuscript(input: ManuscriptInput, opts: ManuscriptOptions): Block[] {
  const { manifest } = input;
  if (manifest.kind !== 'novel') throw new NotANovelError();
  const notes = notePageIds(input.index as SceneIndexEntry[]);
  const bodies = new Map(input.scenes.map((s) => [s.meta.id, s]));
  const tree = manifest.binder;
  const blocks: Block[] = [];
  /** Whether the last block is a scene's paragraph (a break may follow). */
  let afterText = false;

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
    if (title) push(opts.withIds ? { kind: 'sceneTitle', depth: titleDepth, text: s.meta.title, scene: id } : { kind: 'sceneTitle', depth: titleDepth, text: s.meta.title });
    else if (afterText) push({ kind: 'break' });
    for (const item of items) {
      // A paragraph after anything but a paragraph (a heading, a break, a picture) has no indent.
      if (item.kind === 'para') push({ kind: 'para', runs: item.runs, first: blocks[blocks.length - 1]?.kind !== 'para', scene: id });
      else push({ ...item, scene: id });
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
