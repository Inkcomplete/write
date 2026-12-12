import type { BinderNode } from './types';
import type { SceneIndexEntry } from '../store/projectStore';

export interface FoundNode {
  node: BinderNode;
  parentId: string | null;
  index: number;
}

export function findNode(tree: BinderNode[], id: string, parentId: string | null = null): FoundNode | null {
  for (let index = 0; index < tree.length; index++) {
    const node = tree[index]!;
    if (node.id === id) return { node, parentId, index };
    if (node.type === 'folder') {
      const found = findNode(node.children, id, node.id);
      if (found) return found;
    }
  }
  return null;
}

function splice(list: BinderNode[], index: number, node: BinderNode): BinderNode[] {
  const at = Math.max(0, Math.min(index, list.length));
  return [...list.slice(0, at), node, ...list.slice(at)];
}

/** Inserts under parentId (null = root). Unknown or scene parent returns the same tree. */
export function insertNode(tree: BinderNode[], parentId: string | null, index: number, node: BinderNode): BinderNode[] {
  if (parentId === null) return splice(tree, index, node);
  const parent = findNode(tree, parentId)?.node;
  if (!parent || parent.type !== 'folder') return tree;
  const walk = (nodes: BinderNode[]): BinderNode[] =>
    nodes.map((n) => {
      if (n.type !== 'folder') return n;
      if (n.id === parentId) return { ...n, children: splice(n.children, index, node) };
      return { ...n, children: walk(n.children) };
    });
  return walk(tree);
}

export function removeNode(tree: BinderNode[], id: string): { tree: BinderNode[]; removed: BinderNode | null } {
  const found = findNode(tree, id);
  if (!found) return { tree, removed: null };
  const walk = (nodes: BinderNode[]): BinderNode[] =>
    nodes
      .filter((n) => n.id !== id)
      .map((n) => (n.type === 'folder' ? { ...n, children: walk(n.children) } : n));
  return { tree: walk(tree), removed: found.node };
}

/**
 * Moves a node. The index applies to the destination's children after the node
 * is removed from its old position. Invalid moves return the same tree.
 */
export function moveNode(tree: BinderNode[], id: string, parentId: string | null, index: number): BinderNode[] {
  const found = findNode(tree, id);
  if (!found) return tree;
  if (parentId !== null) {
    const target = findNode(tree, parentId)?.node;
    if (!target || target.type !== 'folder') return tree;
    if (parentId === id || (found.node.type === 'folder' && findNode(found.node.children, parentId))) return tree;
  }
  const { tree: without, removed } = removeNode(tree, id);
  return insertNode(without, parentId, index, removed!);
}

/** Scene ids in depth-first reading order. `without` (note-page ids) leaves those out: the book's scenes. */
export function sceneIds(nodes: BinderNode[], without?: ReadonlySet<string>): string[] {
  return nodes.flatMap((n) => (n.type === 'scene' ? (without?.has(n.id) ? [] : [n.id]) : sceneIds(n.children, without)));
}

export interface SceneNumber {
  /** 1-based order of the enclosing chapter folder across the tree. */
  chapter: number | null;
  /** The number of each enclosing section within its parent (see `locate`); omitted when in none. */
  sections?: number[];
  /** 1-based among the scene siblings (note pages do not count). */
  scene: number;
}

/** A folder none of whose scenes is part of the book: it holds at least one page, and every page is a note page. */
function noteOnly(node: BinderNode, notes: ReadonlySet<string> | undefined): boolean {
  if (!notes || node.type !== 'folder') return false;
  const ids = sceneIds(node.children);
  return ids.length > 0 && ids.every((id) => notes.has(id));
}

/**
 * The one numbering walk. In a folder that holds sections, its loose scenes and its sections are
 * counted in a single sequence (scene, section, scene: 2.1, 2.2, 2.3); otherwise scenes are counted
 * alone, as before. A note page, and a folder holding nothing but note pages, take no number and
 * shift none. Returns where `id` (a scene or a folder) stands, or null.
 */
function locate(
  tree: BinderNode[],
  id: string,
  notes: ReadonlySet<string> | undefined,
): { chapter: number | null; sections: number[]; scene?: number } | null {
  let chapters = 0;
  type At = { chapter: number | null; sections: number[]; scene?: number };
  const walk = (nodes: BinderNode[], chapter: number | null, sections: number[]): At | null => {
    const mixed = nodes.some((n) => n.type === 'folder' && n.level === 'section' && !noteOnly(n, notes));
    let scenes = 0;
    let sectionCount = 0;
    for (const n of nodes) {
      if (n.type === 'scene') {
        if (notes?.has(n.id)) continue;
        scenes++;
        if (n.id === id) return { chapter, sections, scene: scenes };
        continue;
      }
      if (noteOnly(n, notes)) continue;
      const isChapter = n.level === 'chapter';
      if (isChapter) chapters++;
      const isSection = n.level === 'section';
      if (isSection) {
        sectionCount++;
        if (mixed) scenes++;
      }
      const here = isChapter ? chapters : chapter;
      const path = isSection ? [...sections, mixed ? scenes : sectionCount] : sections;
      if (n.id === id) return { chapter: here, sections: path };
      const hit = walk(n.children, here, path);
      if (hit) return hit;
    }
    return null;
  };
  return walk(tree, null, []);
}

/** Where a scene stands in the book. Null for a note page (ids in `notes`) or an id that is not a scene. */
export function sceneNumber(tree: BinderNode[], sceneId: string, notes?: ReadonlySet<string>): SceneNumber | null {
  const at = locate(tree, sceneId, notes);
  if (!at || at.scene === undefined) return null;
  return { chapter: at.chapter, ...(at.sections.length ? { sections: at.sections } : {}), scene: at.scene };
}

/** "<chapter>.<section>.<scene>", "<chapter>.<scene>", or "<scene>" outside a chapter. The one place numbers are written. */
export function formatSceneNumber(tree: BinderNode[], sceneId: string, notes?: ReadonlySet<string>): string | null {
  const n = sceneNumber(tree, sceneId, notes);
  if (!n) return null;
  return [...(n.chapter === null ? [] : [n.chapter]), ...(n.sections ?? []), n.scene].join('.');
}

/**
 * A folder's number as written: "2" for a chapter or act, "2.1" for a section of chapter 2. Null with
 * no level, and for a folder holding nothing but note pages.
 */
export function formatFolderNumber(tree: BinderNode[], folderId: string, notes?: ReadonlySet<string>): string | null {
  const found = findNode(tree, folderId)?.node;
  if (!found || found.type !== 'folder' || !found.level || noteOnly(found, notes)) return null;
  if (found.level !== 'section') {
    const n = folderNumber(tree, folderId, notes);
    return n === null ? null : String(n);
  }
  const at = locate(tree, folderId, notes);
  return at ? [...(at.chapter === null ? [] : [at.chapter]), ...at.sections].join('.') : null;
}

/** 1-based order of a folder among folders of its level across the tree; null when it has no level. */
export function folderNumber(tree: BinderNode[], folderId: string, notes?: ReadonlySet<string>): number | null {
  let count = 0;
  let level: string | undefined;
  const walk = (nodes: BinderNode[]): number | null => {
    for (const n of nodes) {
      if (n.type !== 'folder') continue;
      if (n.level && n.level === level && !noteOnly(n, notes)) count++;
      if (n.id === folderId) return n.level ? count : null;
      const hit = walk(n.children);
      if (hit !== null) return hit;
    }
    return null;
  };
  const found = findNode(tree, folderId)?.node;
  if (!found || found.type !== 'folder' || !found.level) return null;
  level = found.level;
  return walk(tree);
}

type Folder = Extract<BinderNode, { type: 'folder' }>;

/**
 * The tree with folder `folderId` replaced by `change(folder)`. Returns the same tree when the
 * folder is not there or `change` returns it unchanged, so callers can tell nothing changed.
 */
export function updateFolder(tree: BinderNode[], folderId: string, change: (folder: Folder) => Folder): BinderNode[] {
  let changed = false;
  const walk = (nodes: BinderNode[]): BinderNode[] => {
    let touched = false;
    const out = nodes.map((n) => {
      if (n.type !== 'folder') return n;
      let next: Folder = n;
      if (n.id === folderId) next = change(n);
      const children = walk(next.children);
      if (children !== next.children) next = { ...next, children };
      if (next !== n) touched = true;
      return next;
    });
    if (touched) changed = true;
    return touched ? out : nodes;
  };
  const out = walk(tree);
  return changed ? out : tree;
}

/** "Chapter 2 · Section 1 · Scene 3", "Chapter 1 · Scene 2", or "Scene 2" outside a chapter: the open scene's place, over its text. */
export function scenePositionLabel(tree: BinderNode[], sceneId: string, notes?: ReadonlySet<string>): string | null {
  const n = sceneNumber(tree, sceneId, notes);
  if (!n) return null;
  return [
    ...(n.chapter === null ? [] : [`Chapter ${n.chapter}`]),
    ...(n.sections?.length ? [`Section ${[...(n.chapter === null ? [] : [n.chapter]), ...n.sections].join('.')}`] : []),
    `Scene ${n.scene}`,
  ].join(' · ');
}

/** The title a new note page starts with. */
// A note page is called a “sketchpad” on screen (owner, sideworld-menu second task); code and files keep “note page”.
export const UNTITLED_NOTE = 'Untitled sketchpad';

/** The ids of the note pages in a scene index. */
export const notePageIds = (index: readonly SceneIndexEntry[]): Set<string> =>
  new Set(index.filter((e) => e.page === 'note').map((e) => e.id));

/**
 * The scenes of the book in reading order: note pages left out (preflight F7). The one list that
 * feeds the screenplay layout, its page counts and (Task 6 on) the exports.
 */
export const bookScenes = (manifest: { binder: BinderNode[] }, index: readonly SceneIndexEntry[]): string[] =>
  sceneIds(manifest.binder, notePageIds(index));
