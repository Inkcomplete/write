import type { BinderNode, SceneStatus } from './types';
import type { SceneIndexEntry } from '../store/projectStore';
import { findNode, formatFolderNumber, formatSceneNumber, notePageIds } from './binder';
import { formatScenePages, formatWords } from '../app/format';

export interface CorkScene {
  id: string;
  /** "2.1", from the binder's one number formatter. */
  number: string;
  title: string;
  synopsis: string;
  pov: string;
  status: SceneStatus;
  words: number;
  /** A screenplay scene's laid-out rows (null until laid out); absent in a novel. */
  rows?: number | null;
  /** The scene's label ids (unknown ids included; the view skips them) and complete mark. */
  labels: string[];
  done: boolean;
  /** “Section 2.1 · Storm”: the section the scene sits in, or null. Its number already says so too (2.1.3). */
  section: string | null;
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
  /** A screenplay group's laid-out rows (null until all its scenes are laid out); absent in a novel. */
  rows?: number | null;
  /** The folder's own marks; none for “No chapter”. */
  labels: string[];
  done: boolean;
  labelNotes?: Record<string, string>;
}

export const NO_CHAPTER = 'No chapter';
export const UNTITLED_SCENE = 'Untitled scene';

/** The id dnd-kit gives a group's drop area. */
export const groupKey = (g: CorkGroup) => `group:${g.folderId ?? 'root'}`;

/** “Chapter 2 · The storm”: tells chapters with the same title apart. “No chapter” stays as it is. */
export const groupLabel = (g: CorkGroup) => [g.label, g.title].filter(Boolean).join(' · ');

type Folder = Extract<BinderNode, { type: 'folder' }>;

/** “Chapter 2”, “Section 2.1” for a folder of the binder; '' for one with no level or number. The one rule for folder labels (Task 2 M3). */
export function folderLevelLabel(binder: BinderNode[], folder: Folder, notes: ReadonlySet<string>): string {
  const num = formatFolderNumber(binder, folder.id, notes);
  return folder.level && num !== null ? `${folder.level[0]!.toUpperCase()}${folder.level.slice(1)} ${num}` : '';
}

/** Scenes of a folder in manuscript order, with where each sits. Note pages (`notes`) are not scenes of the book. */
function flatten(
  nodes: BinderNode[],
  parentId: string | null,
  out: { id: string; parentId: string | null; index: number }[],
  notes?: ReadonlySet<string>,
) {
  nodes.forEach((n, index) => {
    if (n.type === 'scene') {
      if (!notes?.has(n.id)) out.push({ id: n.id, parentId, index });
    } else flatten(n.children, n.id, out, notes);
  });
  return out;
}

export { notePageIds };

/**
 * Groups are the top-level folders; scenes loose at the top level form a first group, “No chapter”.
 * `rowsOf` (a screenplay) gives each scene's laid-out rows, or null while it is not laid out.
 */
export function corkGroups(binder: BinderNode[], index: SceneIndexEntry[], rowsOf?: (id: string) => number | null): CorkGroup[] {
  const rows = new Map(index.map((e) => [e.id, e]));
  const notes = notePageIds(index);
  const sectionOf = (parentId: string | null): string | null => {
    const parent = parentId === null ? undefined : findNode(binder, parentId)?.node;
    if (!parent || parent.type !== 'folder') return null;
    if (parent.level === 'section') return `Section ${formatFolderNumber(binder, parent.id, notes)} · ${parent.title}`;
    return sectionOf(findNode(binder, parent.id)?.parentId ?? null);
  };
  const build = (placed: { id: string; parentId: string | null; index: number }[]): CorkScene[] =>
    placed.flatMap((p) => {
      const row = rows.get(p.id);
      if (!row) return [];
      return [
        {
          id: p.id,
          number: formatSceneNumber(binder, p.id, notes) ?? '',
          title: row.title || UNTITLED_SCENE,
          synopsis: row.synopsis,
          pov: row.pov,
          status: row.status,
          words: row.words,
          ...(rowsOf ? { rows: rowsOf(p.id) } : {}),
          labels: row.labels ?? [],
          done: row.done === true,
          section: sectionOf(p.parentId),
          parentId: p.parentId,
          index: p.index,
        },
      ];
    });
  const total = (scenes: CorkScene[]) => scenes.reduce((sum, sc) => sum + sc.words, 0);
  const laidOut = (scenes: CorkScene[]) =>
    rowsOf ? { rows: scenes.some((sc) => sc.rows === null) ? null : scenes.reduce((sum, sc) => sum + (sc.rows ?? 0), 0) } : {};

  const groups: CorkGroup[] = [];
  const loose = build(
    binder.flatMap((n, i) => (n.type === 'scene' && !notes.has(n.id) ? [{ id: n.id, parentId: null, index: i }] : [])),
  );
  if (loose.length) groups.push({ folderId: null, title: NO_CHAPTER, label: '', scenes: loose, words: total(loose), ...laidOut(loose), labels: [], done: false });
  for (const n of binder) {
    if (n.type !== 'folder') continue;
    const scenes = build(flatten(n.children, n.id, [], notes));
    const label = folderLevelLabel(binder, n, notes);
    groups.push({
      folderId: n.id,
      title: n.title,
      label,
      scenes,
      words: total(scenes),
      ...laidOut(scenes),
      labels: n.labels ?? [],
      done: n.done === true,
      ...(n.labelNotes ? { labelNotes: n.labelNotes } : {}),
    });
  }
  return groups;
}

/**
 * “Chapter 2 · The storm · 3 scenes · 1,203 words”; “outline only” when nothing is written; and
 * “· 1 of 3 complete” once any of its scenes is marked complete. In a screenplay pages take the
 * place of words (“under 1 page”, “3 pages”; F36), left out until the script is laid out.
 */
export function groupHeading(g: CorkGroup): string {
  const k = g.scenes.length;
  const done = g.scenes.filter((sc) => sc.done).length;
  return [
    g.label,
    g.title,
    `${k} ${k === 1 ? 'scene' : 'scenes'}`,
    g.words === 0 ? 'outline only' : g.rows === undefined ? formatWords(g.words) : g.rows === null ? '' : formatScenePages(g.rows),
    done > 0 ? `${done} of ${k} complete` : '',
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
  notes?: ReadonlySet<string>,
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
      ? binder.flatMap((n, i) => (n.type === 'scene' && !notes?.has(n.id) ? [{ id: n.id, parentId: null, index: i }] : []))
      : flatten((findNode(binder, groupFolderId)?.node as Folder | undefined)?.children ?? [], groupFolderId, [], notes);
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
    if (at >= 0) return { position: at + 1, group: groupLabel(g) };
  }
  return null;
}

/**
 * Where a drag that ends over `overId` (a card, or a group's drop area) puts card `activeId`.
 * Over a card in the same group below it, the card lands after it; over any other card, before it;
 * over a group's blank area, at the end. Null when nothing is to move.
 */
export function dropFromOver(
  groups: CorkGroup[],
  activeId: string,
  overId: string,
): { groupFolderId: string | null; before: string | null } | null {
  if (overId === activeId) return null;
  const from = groups.find((g) => g.scenes.some((s) => s.id === activeId));
  const to = overId.startsWith('group:')
    ? groups.find((g) => groupKey(g) === overId)
    : groups.find((g) => g.scenes.some((s) => s.id === overId));
  if (!to) return null;
  if (overId.startsWith('group:')) return { groupFolderId: to.folderId, before: null };
  const overAt = to.scenes.findIndex((s) => s.id === overId);
  const below = from === to && to.scenes.findIndex((s) => s.id === activeId) < overAt;
  return { groupFolderId: to.folderId, before: below ? (to.scenes[overAt + 1]?.id ?? null) : overId };
}
