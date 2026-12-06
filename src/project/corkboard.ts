import type { BinderNode, SceneStatus } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { findNode, folderNumber, formatSceneNumber } from './binder';
import { formatWords } from '../app/format';

export interface CorkScene {
  id: string;
  /** "2.1", from the binder's one number formatter. */
  number: string;
  title: string;
  synopsis: string;
  pov: string;
  status: SceneStatus;
  words: number;
  /** The binder folder the scene sits in (null = top level) and its place there. */
  parentId: string | null;
  index: number;
}

export interface CorkGroup {
  /** The top-level folder; null for scenes loose at the top level. */
  folderId: string | null;
  title: string;
  /** "Chapter 2", "Act 1"; empty when the folder has no level or the group is “No chapter”. */
  label: string;
  scenes: CorkScene[];
  words: number;
}

export const NO_CHAPTER = 'No chapter';
const UNTITLED_SCENE = 'Untitled scene';

type Folder = Extract<BinderNode, { type: 'folder' }>;

/** Scenes of a folder in manuscript order, with where each sits. */
function flatten(nodes: BinderNode[], parentId: string | null, out: { id: string; parentId: string | null; index: number }[]) {
  nodes.forEach((n, index) => {
    if (n.type === 'scene') out.push({ id: n.id, parentId, index });
    else flatten(n.children, n.id, out);
  });
  return out;
}

/** Groups are the top-level folders; scenes loose at the top level form a first group, “No chapter”. */
export function corkGroups(binder: BinderNode[], index: SceneIndexEntry[]): CorkGroup[] {
  const rows = new Map(index.map((e) => [e.id, e]));
  const build = (placed: { id: string; parentId: string | null; index: number }[]): CorkScene[] =>
    placed.flatMap((p) => {
      const row = rows.get(p.id);
      if (!row) return [];
      return [
        {
          id: p.id,
          number: formatSceneNumber(binder, p.id) ?? '',
          title: row.title || UNTITLED_SCENE,
          synopsis: row.synopsis,
          pov: row.pov,
          status: row.status,
          words: row.words,
          parentId: p.parentId,
          index: p.index,
        },
      ];
    });
  const total = (scenes: CorkScene[]) => scenes.reduce((sum, sc) => sum + sc.words, 0);

  const groups: CorkGroup[] = [];
  const loose = build(
    binder.flatMap((n, i) => (n.type === 'scene' ? [{ id: n.id, parentId: null, index: i }] : [])),
  );
  if (loose.length) groups.push({ folderId: null, title: NO_CHAPTER, label: '', scenes: loose, words: total(loose) });
  for (const n of binder) {
    if (n.type !== 'folder') continue;
    const scenes = build(flatten(n.children, n.id, []));
    const num = folderNumber(binder, n.id);
    const label = n.level && num !== null ? `${n.level[0]!.toUpperCase()}${n.level.slice(1)} ${num}` : '';
    groups.push({ folderId: n.id, title: n.title, label, scenes, words: total(scenes) });
  }
  return groups;
}

/** “Chapter 2 · The storm · 3 scenes · 1,203 words”; “outline only” when nothing is written. */
export function groupHeading(g: CorkGroup): string {
  const k = g.scenes.length;
  return [
    g.label,
    g.title,
    `${k} ${k === 1 ? 'scene' : 'scenes'}`,
    g.words === 0 ? 'outline only' : formatWords(g.words),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Where a card dropped before `beforeSceneId` (or at the end of the group) lands, as the arguments
 * `moveNode` takes (the index counts the destination's children after the card is lifted out).
 * The end of a group is right after its last scene, wherever that sits; an empty group takes it at
 * the end of its folder. A drop on the card's own place returns that place.
 */
export function dropTarget(
  binder: BinderNode[],
  sceneId: string,
  groupFolderId: string | null,
  beforeSceneId: string | null,
): { parentId: string | null; index: number } {
  const here = findNode(binder, sceneId);
  const current = here ? { parentId: here.parentId, index: here.index } : { parentId: null, index: 0 };
  // Positions in the destination's children once the card is lifted out.
  const after = (parentId: string | null, indexBefore: number) => {
    const sameParent = here !== null && here.parentId === parentId;
    return { parentId, index: sameParent && here.index < indexBefore ? indexBefore - 1 : indexBefore };
  };
  const group =
    groupFolderId === null
      ? binder.flatMap((n, i) => (n.type === 'scene' ? [{ id: n.id, parentId: null, index: i }] : []))
      : flatten((findNode(binder, groupFolderId)?.node as Folder | undefined)?.children ?? [], groupFolderId, []);
  const rest = group.filter((p) => p.id !== sceneId);

  let target: { parentId: string | null; index: number };
  const before = beforeSceneId === null ? undefined : rest.find((p) => p.id === beforeSceneId);
  if (beforeSceneId === sceneId) return current;
  // Already where the drop would put it, as the group shows it (loose scenes can have folders between).
  const at = group.findIndex((p) => p.id === sceneId);
  if (at >= 0 && (beforeSceneId === null ? at === group.length - 1 : group[at + 1]?.id === beforeSceneId)) return current;
  if (before) target = after(before.parentId, before.index);
  else if (rest.length) {
    const last = rest[rest.length - 1]!;
    target = after(last.parentId, last.index + 1);
  } else if (group.length) return current; // the only scene of its group
  else {
    const size = groupFolderId === null ? binder.length : ((findNode(binder, groupFolderId)?.node as Folder | undefined)?.children.length ?? 0);
    target = { parentId: groupFolderId, index: size };
  }
  return target;
}

/** The group a scene shows in and its 1-based place there. */
export function positionInGroup(
  binder: BinderNode[],
  index: SceneIndexEntry[],
  sceneId: string,
): { position: number; group: string } | null {
  for (const g of corkGroups(binder, index)) {
    const at = g.scenes.findIndex((sc) => sc.id === sceneId);
    if (at >= 0) return { position: at + 1, group: g.title };
  }
  return null;
}
