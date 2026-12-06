import type { BinderNode } from './types';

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

/** Scene ids in depth-first reading order. */
export function sceneIds(nodes: BinderNode[]): string[] {
  return nodes.flatMap((n) => (n.type === 'scene' ? [n.id] : sceneIds(n.children)));
}

/** chapter: 1-based order of the enclosing chapter folder across the tree; scene: 1-based among scene siblings. */
export function sceneNumber(tree: BinderNode[], sceneId: string): { chapter: number | null; scene: number } | null {
  let chapters = 0;
  const walk = (nodes: BinderNode[], chapter: number | null): { chapter: number | null; scene: number } | null => {
    let scenes = 0;
    for (const n of nodes) {
      if (n.type === 'scene') {
        scenes++;
        if (n.id === sceneId) return { chapter, scene: scenes };
      } else {
        const isChapter = n.level === 'chapter';
        if (isChapter) chapters++;
        const hit = walk(n.children, isChapter ? chapters : chapter);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(tree, null);
}

/** "<chapter>.<scene>", or "<scene>" outside a chapter. The one place numbers are written (corkboard, plot grid). */
export function formatSceneNumber(tree: BinderNode[], sceneId: string): string | null {
  const n = sceneNumber(tree, sceneId);
  if (!n) return null;
  return n.chapter === null ? String(n.scene) : `${n.chapter}.${n.scene}`;
}

/** 1-based order of a folder among folders of its level across the tree; null when it has no level. */
export function folderNumber(tree: BinderNode[], folderId: string): number | null {
  let count = 0;
  let level: string | undefined;
  const walk = (nodes: BinderNode[]): number | null => {
    for (const n of nodes) {
      if (n.type !== 'folder') continue;
      if (n.level && n.level === level) count++;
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

/** "Chapter 1 · Scene 2", or "Scene 2" outside a chapter: the open scene's place, over its text. */
export function scenePositionLabel(tree: BinderNode[], sceneId: string): string | null {
  const n = sceneNumber(tree, sceneId);
  if (!n) return null;
  return n.chapter === null ? `Scene ${n.scene}` : `Chapter ${n.chapter} · Scene ${n.scene}`;
}
