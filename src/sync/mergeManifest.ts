import type { BinderNode, Manifest, PlotLine } from '../project/types';
import { findNode, insertNode, removeNode, sceneIds } from '../project/binder';
import { beatsOf, dropGoneScenes, splitCellKey } from '../project/manifest';

/** Said when a plot grid note typed on one device belongs to a scene that went to the trash. */
export const TRASHED_NOTE = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';

export interface MergeOptions {
  /**
   * Where a scene's file is on either device: in the manuscript, only in the trash, or nowhere.
   * When given, the cells and beats of scenes in neither the merged binder nor any file are
   * dropped, and a scene left only in the trash counts as trashed even if the binder still has it.
   */
  sceneFile?: (sceneId: string) => 'manuscript' | 'trash' | null;
}

/**
 * Three-way merge of a book's manifest (project.json). Pure: inputs are never mutated.
 * `base` is the last version both devices agreed on (null when unknown).
 * Local wins every real disagreement, except that a plot grid note changed on both devices keeps
 * both texts; each one is reported to the writer in `clashes`. Keys this version does not know
 * (written by a newer version) are kept.
 */
export function mergeManifest(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
  options: MergeOptions = {},
): { merged: Manifest; clashes: string[] } {
  const clashes: string[] = [];
  const hasBase = base !== null;

  if (local.formatVersion !== remote.formatVersion)
    clashes.push('The other device saved this book in a different format. This device’s copy is kept.');
  if (local.id !== remote.id)
    clashes.push('The other device’s copy does not look like the same book. This device’s copy is kept.');
  if (local.kind !== remote.kind)
    clashes.push(`This device has the book as a ${local.kind}, the other device as a ${remote.kind}. It stays a ${local.kind}.`);

  const title = merge3(hasBase, base?.title, local.title, remote.title);
  if (title.clash) clashes.push(`The book’s title was changed on both devices. It keeps this device’s title, “${local.title}”.`);
  const beat = merge3(hasBase, base?.beatTemplate, local.beatTemplate, remote.beatTemplate);
  if (beat.clash) clashes.push('The beat template was changed on both devices. It keeps this device’s choice.');

  const binder = mergeBinder(base?.binder ?? null, local.binder, remote.binder, clashes);
  const { plotLines, revived } = mergePlotLines(base, local, remote, clashes);
  const cells = mergeCells(base, local, remote, revived, clashes);
  const beats = mergeBeats(base, local, remote, clashes);

  const known: Record<string, unknown> = {
    formatVersion: local.formatVersion,
    id: local.id,
    title: title.value ?? local.title,
    kind: local.kind,
    binder,
    plotLines,
    cells,
    beatTemplate: beat.value ?? null,
  };
  // An optional key is written only once a book uses it (absent means empty).
  if ('beats' in local || 'beats' in remote || Object.keys(beats).length) known.beats = beats;

  let merged = assemble(base, local, remote, known);
  const { sceneFile } = options;
  if (sceneFile) merged = dropGoneScenes(merged, (id) => sceneFile(id) !== null);
  if (base) noteNotesOfTrashedScenes(base, local, remote, merged, (id) => sceneFile?.(id) === 'trash', clashes);
  // Several nodes taken out of one removed folder produce the same sentence; say it once.
  return { merged, clashes: [...new Set(clashes)] };
}

/**
 * A note added or changed on a device that still had its scene, for a scene the merge took out of
 * the binder (moved to the trash on the other device), or one left only in the trash, is kept but
 * no longer shown: say so.
 */
function noteNotesOfTrashedScenes(
  base: Manifest,
  local: Manifest,
  remote: Manifest,
  merged: Manifest,
  onlyInTrash: (sceneId: string) => boolean,
  clashes: string[],
): void {
  const [inBase, inMerged, inLocal, inRemote] = [base, merged, local, remote].map((m) => new Set(sceneIds(m.binder)));
  const changedWithScene = (side: Manifest, has: Set<string>, key: string, sceneId: string) =>
    has.has(sceneId) && own(side.cells, key) !== undefined && own(side.cells, key) !== own(base.cells, key);
  for (const key of Object.keys(merged.cells)) {
    const sceneId = splitCellKey(key)?.sceneId;
    if (sceneId === undefined || !inBase!.has(sceneId) || (inMerged!.has(sceneId) && !onlyInTrash(sceneId))) continue;
    if (changedWithScene(local, inLocal!, key, sceneId) || changedWithScene(remote, inRemote!, key, sceneId)) {
      clashes.push(TRASHED_NOTE);
      return;
    }
  }
}

/**
 * The merged manifest in local's key order, then remote's, then any other known key. A key this
 * version does not know (written by a newer version) merges three-way as a whole value: a change
 * on one side lands (a removal too); a change on both keeps local's, unless local removed it.
 */
function assemble(base: Manifest | null, local: Manifest, remote: Manifest, known: Record<string, unknown>): Manifest {
  const out: Record<string, unknown> = {};
  const record = (m: Manifest | null) => (m ?? {}) as unknown as Record<string, unknown>;
  const [b, l, r] = [record(base), record(local), record(remote)];
  /** The value as JSON text (the three-way rule compares by identity), or undefined when absent. */
  const json = (m: Record<string, unknown>, key: string) => (Object.hasOwn(m, key) ? JSON.stringify(m[key]) : undefined);
  for (const key of new Set([...Object.keys(l), ...Object.keys(r), ...Object.keys(known)])) {
    if (Object.hasOwn(known, key)) out[key] = known[key];
    else if (!KNOWN_KEYS.has(key)) {
      const res = merge3(base !== null, json(b, key), json(l, key), json(r, key));
      if (res.value !== undefined) out[key] = res.value === json(l, key) ? l[key] : r[key];
    }
  }
  return out as unknown as Manifest;
}

const KNOWN_KEYS = new Set(['formatVersion', 'id', 'title', 'kind', 'binder', 'plotLines', 'cells', 'beatTemplate', 'beats']);

/** `undefined` means absent. On a real disagreement local wins, unless local removed what remote changed. */
function merge3<T>(hasBase: boolean, b: T | undefined, l: T | undefined, r: T | undefined): { value: T | undefined; clash: boolean } {
  if (l === r) return { value: l, clash: false };
  if (!hasBase) {
    if (l === undefined) return { value: r, clash: false };
    if (r === undefined) return { value: l, clash: false };
    return { value: l, clash: true };
  }
  if (l === b) return { value: r, clash: false };
  if (r === b) return { value: l, clash: false };
  return { value: l === undefined ? r : l, clash: true };
}

/** Plot line ids with a cell that `side` added or changed since `base` (a cleared cell does not count). */
function linesWithChangedCells(base: Manifest | null, side: Manifest): Set<string> {
  const out = new Set<string>();
  for (const [key, text] of Object.entries(side.cells)) {
    const line = splitCellKey(key)?.plotLineId ?? null;
    if (line !== null && (base === null || own(base.cells, key) !== text)) out.add(line);
  }
  return out;
}

/**
 * Two orders of plot line ids as one: `primary` as it is, then each id only `secondary` has,
 * placed after the id it follows there (or first, if it leads). Lines added in the same place on
 * both sides are ordered by id, so the result does not depend on which side is primary.
 */
function mergeOrder(primary: string[], secondary: string[], base: Set<string>): string[] {
  const out = [...primary];
  const inSecondary = new Set(secondary);
  secondary.forEach((id, i) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const before = out.indexOf(secondary[j]!);
      if (before >= 0) {
        at = before + 1;
        break;
      }
    }
    while (at < out.length && !inSecondary.has(out[at]!) && !base.has(out[at]!) && out[at]! < id) at++;
    out.splice(at, 0, id);
  });
  return out;
}

/**
 * Plot lines merge per id (titles with the three-way rule). The order is local's, unless only
 * remote reordered the lines both kept. A line removed on one side while the other side renamed it,
 * or added or changed one of its notes, is kept (`revived`), so no note is left without its line.
 */
function mergePlotLines(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
  clashes: string[],
): { plotLines: PlotLine[]; revived: Map<string, 'local' | 'remote'> } {
  const titles = (m: Manifest | null) => new Map((m?.plotLines ?? []).map((p) => [p.id, p.title]));
  const [b, l, r] = [titles(base), titles(local), titles(remote)];
  const ids = (m: Manifest) => m.plotLines.map((p) => p.id);
  const shared = (m: Manifest) => ids(m).filter((id) => b.has(id) && l.has(id) && r.has(id)).join();
  const reordered = (m: Manifest) => base !== null && shared(m) !== shared(base);
  const changedCells = { local: linesWithChangedCells(base, local), remote: linesWithChangedCells(base, remote) };
  /** Lines kept although one side removed them, with the side that removed them. */
  const revived = new Map<string, 'local' | 'remote'>();
  const kept = new Map<string, string>();
  for (const id of new Set([...ids(local), ...ids(remote)])) {
    const res = merge3(base !== null, b.get(id), l.get(id), r.get(id));
    const name = b.get(id) ?? l.get(id) ?? r.get(id);
    if (res.clash) {
      if (l.get(id) === undefined) clashes.push(`Plot line “${name}” was removed on this device but renamed on the other, so it was kept.`);
      else if (r.get(id) === undefined) clashes.push(`Plot line “${name}” was removed on the other device but renamed on this one, so it was kept.`);
      else clashes.push(`Plot line “${name}” was renamed on both devices. It keeps this device’s name, “${l.get(id)}”.`);
    }
    let title = res.value;
    if (title === undefined && !l.has(id) && changedCells.remote.has(id)) {
      title = r.get(id);
      clashes.push(`Plot line “${name}” was removed on this device but a note in it was changed on the other, so it was kept.`);
    } else if (title === undefined && !r.has(id) && changedCells.local.has(id)) {
      title = l.get(id);
      clashes.push(`Plot line “${name}” was removed on the other device but a note in it was changed on this one, so it was kept.`);
    }
    // A line kept although one side removed it is kept whole.
    if (title !== undefined && b.has(id) && !l.has(id)) revived.set(id, 'local');
    else if (title !== undefined && b.has(id) && !r.has(id)) revived.set(id, 'remote');
    if (title !== undefined) kept.set(id, title);
  }

  // Order only the lines kept: a line one side removed is no landmark for the other side's additions.
  const keptIds = (m: Manifest) => ids(m).filter((id) => kept.has(id));
  const baseIds = new Set(b.keys());
  const order =
    reordered(local) || !reordered(remote)
      ? mergeOrder(keptIds(local), keptIds(remote), baseIds)
      : mergeOrder(keptIds(remote), keptIds(local), baseIds);
  const out: PlotLine[] = order.map((id) => ({ id, title: kept.get(id)! }));
  return { plotLines: out, revived };
}

/**
 * Cells merge per key with the three-way rule. A note changed on both devices keeps both texts:
 * the one that holds the other, else this device's, a blank line, then the other's. The notes of
 * a revived plot line that its remover deleted come back as the other side has them.
 */
function mergeCells(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
  revived: Map<string, 'local' | 'remote'>,
  clashes: string[],
): Record<string, string> {
  const keys = [...new Set([...Object.keys(local.cells), ...Object.keys(remote.cells)])];
  const out: Record<string, string> = {};
  for (const key of keys) {
    const b = base ? own(base.cells, key) : undefined;
    const line = splitCellKey(key)?.plotLineId;
    const remover = line === undefined ? undefined : revived.get(line);
    let l = own(local.cells, key);
    let r = own(remote.cells, key);
    if (remover === 'local' && l === undefined) l = b;
    if (remover === 'remote' && r === undefined) r = b;
    const res = merge3(base !== null, b, l, r);
    let value = res.value;
    if (res.clash) {
      if (l === undefined) clashes.push('A note on the plot grid was removed on this device but changed on the other, so it was kept.');
      else if (r === undefined) clashes.push('A note on the plot grid was removed on the other device but changed on this one, so it was kept.');
      else {
        const longer = l.includes(r) ? l : r.includes(l) ? r : null;
        value = longer ?? `${l}\n\n${r}`;
        clashes.push(
          longer === null
            ? 'A note on the plot grid was changed on both devices. It now holds both versions.'
            : 'A note on the plot grid was changed on both devices. The longer version is kept.',
        );
      }
    }
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Beats merge per scene id with the three-way rule; on a real clash this device's choice is kept. */
function mergeBeats(base: Manifest | null, local: Manifest, remote: Manifest, clashes: string[]): Record<string, string> {
  const [b, l, r] = [base ? beatsOf(base) : {}, beatsOf(local), beatsOf(remote)];
  const out: Record<string, string> = {};
  for (const sceneId of new Set([...Object.keys(l), ...Object.keys(r)])) {
    const lv = own(l, sceneId);
    const rv = own(r, sceneId);
    const res = merge3(base !== null, own(b, sceneId), lv, rv);
    if (res.clash) {
      if (lv === undefined) clashes.push('A scene’s beat was cleared on this device but changed on the other, so it was kept.');
      else if (rv === undefined) clashes.push('A scene’s beat was cleared on the other device but changed on this one, so it was kept.');
      else clashes.push('A scene’s beat was changed on both devices. This device’s choice is kept.');
    }
    if (res.value !== undefined) out[sceneId] = res.value;
  }
  return out;
}

function own(record: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

// ---- binder ----

interface Entry {
  node: BinderNode;
  parent: string | null;
  /** Ids of the node and its siblings, in order. */
  siblings: string[];
}

function index(tree: BinderNode[]): Map<string, Entry> {
  const map = new Map<string, Entry>();
  const walk = (nodes: BinderNode[], parent: string | null) => {
    const siblings = nodes.map((n) => n.id);
    for (const node of nodes) {
      if (!map.has(node.id)) map.set(node.id, { node, parent, siblings });
      if (node.type === 'folder') walk(node.children, node.id);
    }
  };
  walk(tree, null);
  return map;
}

/** The shape of a binder: ids and nesting only, without names. */
function layout(tree: BinderNode[]): unknown[] {
  return tree.map((n) => (n.type === 'folder' ? [n.id, layout(n.children)] : n.id));
}

function preOrder(tree: BinderNode[]): BinderNode[] {
  return tree.flatMap((n) => (n.type === 'folder' ? [n, ...preOrder(n.children)] : [n]));
}

function mergeBinder(
  baseTree: BinderNode[] | null,
  localTree: BinderNode[],
  remoteTree: BinderNode[],
  clashes: string[],
): BinderNode[] {
  const B = index(baseTree ?? []);
  const L = index(localTree);
  const R = index(remoteTree);
  const hasBase = baseTree !== null;
  // A position is a parent plus which landmark siblings come before the node. Landmarks are nodes
  // under the same parent in every tree compared, so additions, removals and moves elsewhere do
  // not count as moving this node; changing its order against any landmark does.
  const sameParent = (maps: Map<string, Entry>[]) =>
    new Set([...B.keys()].filter((id) => maps.every((m) => m.has(id) && m.get(id)!.parent === B.get(id)!.parent)));
  const landmarks = new Map([
    [L, sameParent([L])],
    [R, sameParent([R])],
  ]);
  const stable = sameParent([L, R]);

  const position = (map: Map<string, Entry>, id: string, marks: Set<string>): string => {
    const e = map.get(id)!;
    const before = e.siblings.slice(0, e.siblings.indexOf(id)).filter((s) => marks.has(s));
    return JSON.stringify([e.parent, before.sort()]);
  };
  const moved = (side: Map<string, Entry>, id: string) =>
    B.has(id) && position(side, id, landmarks.get(side)!) !== position(B, id, landmarks.get(side)!);
  const samePlace = (id: string) => position(L, id, stable) === position(R, id, stable);
  const renamed = (side: Map<string, Entry>, id: string) => {
    const s = side.get(id)?.node;
    const b = B.get(id)?.node;
    return !!s && !!b && s.type === 'folder' && (b.type !== 'folder' || s.title !== b.title || s.level !== b.level);
  };
  const touched = (side: Map<string, Entry>, id: string) => moved(side, id) || renamed(side, id);

  const keep = (id: string): boolean => {
    const inL = L.has(id);
    const inR = R.has(id);
    if (inL && inR) return true;
    if (!inL && !inR) return false;
    if (!hasBase || !B.has(id)) return true;
    return inL ? touched(L, id) : touched(R, id);
  };

  // Prefer how things were before either change: that is what both devices last showed.
  const entry = (id: string) => (B.get(id) ?? L.get(id) ?? R.get(id))!;
  /** ` in “Folder”` for a scene's folder, or nothing at the top level. */
  const where = (sceneId: string): string => {
    const { parent } = entry(sceneId);
    const folder = parent === null ? null : entry(parent).node;
    return folder?.type === 'folder' ? ` in “${folder.title}”` : '';
  };
  /** How the writer knows the node: a folder by its title, a scene by its folder. */
  const describe = (id: string): string => {
    const { node } = entry(id);
    return node.type === 'folder' ? `“${node.title}”` : `A scene${where(id)}`;
  };
  /** Scenes moved on both devices, counted per folder phrase, so several become one plural sentence. */
  const scenesMovedOnBoth = new Map<string, number>();

  // 1. Start from local: drop what remote removed and local left alone. A dropped
  //    folder's surviving contents take the folder's place.
  const fromLocal = (nodes: BinderNode[]): BinderNode[] =>
    nodes.flatMap((n): BinderNode[] => {
      if (keep(n.id)) {
        if (hasBase && B.has(n.id) && !R.has(n.id))
          clashes.push(`${describe(n.id)} was removed on the other device but changed on this one, so it was kept.`);
        if (n.type !== 'folder') return [n];
        return [{ ...folderAttributes(n.id), children: fromLocal(n.children) }];
      }
      if (n.type !== 'folder') return [];
      const kids = fromLocal(n.children);
      if (kids.some((k) => !R.has(k.id) || L.get(k.id)!.parent !== B.get(k.id)?.parent))
        clashes.push(`${describe(n.id)} was removed on the other device. What was put in it on this device has been kept in its place.`);
      return kids;
    });

  const folderAttributes = (id: string): Extract<BinderNode, { type: 'folder' }> => {
    const l = L.get(id)!.node as Extract<BinderNode, { type: 'folder' }>;
    const r = R.get(id)?.node;
    if (r?.type !== 'folder') return l;
    const b = B.get(id)?.node;
    const bf = b?.type === 'folder' ? b : undefined;
    const nodeHasBase = hasBase && bf !== undefined;
    const title = merge3(nodeHasBase, bf?.title, l.title, r.title);
    const level = merge3(nodeHasBase, bf?.level, l.level, r.level);
    if (title.clash) clashes.push(`${describe(id)} was renamed on both devices. It keeps this device’s name, “${l.title}”.`);
    else if (level.clash) clashes.push(`${describe(id)} was changed on both devices. It stays as this device has it.`);
    const out = { ...l, title: title.value ?? l.title };
    if (level.value === undefined) delete out.level;
    else out.level = level.value;
    return out;
  };

  let tree = fromLocal(localTree);

  // 2. Walk remote in reading order: bring in what only remote has, apply moves made only on remote.
  const isFolderInTree = (id: string) => findNode(tree, id)?.node.type === 'folder';
  const children = (parent: string | null): BinderNode[] => {
    if (parent === null) return tree;
    const n = findNode(tree, parent)!.node;
    return n.type === 'folder' ? n.children : [];
  };

  /**
   * The parent remote gives `id`, in the merged tree. If that folder is gone here, climb to the
   * nearest one that is not; `via` is then the topmost missing folder, whose place `id` takes.
   */
  const spot = (id: string): { parent: string | null; via: string | null } => {
    let parent = R.get(id)!.parent;
    let via: string | null = null;
    while (parent !== null && !isFolderInTree(parent)) {
      via = parent;
      parent = R.get(parent)!.parent;
    }
    return { parent, via };
  };
  const indexFor = (id: string, parent: string | null, child: string): number => {
    const list = children(parent);
    const remoteSiblings = R.get(child)!.siblings;
    let pos = 0;
    for (let i = remoteSiblings.indexOf(child) - 1; i >= 0; i--) {
      const at = list.findIndex((n) => n.id === remoteSiblings[i]);
      if (at >= 0) {
        pos = at + 1;
        break;
      }
    }
    // Local order first: step past siblings that are not beside this one on the remote side.
    while (pos < list.length && list[pos]!.id !== id && R.get(list[pos]!.id)?.parent !== R.get(child)!.parent) pos++;
    return pos;
  };

  for (const remoteNode of preOrder(remoteTree)) {
    const id = remoteNode.id;
    if (!keep(id)) continue;
    const existing = findNode(tree, id);

    if (!existing) {
      const { parent, via } = spot(id);
      if (via !== null)
        clashes.push(`${describe(via)} was removed on this device. What was put in it on the other device has been kept in its place.`);
      else if (hasBase && B.has(id))
        clashes.push(`${describe(id)} was removed on this device but changed on the other, so it was kept.`);
      const fresh: BinderNode = remoteNode.type === 'folder' ? { ...remoteNode, children: [] } : remoteNode;
      tree = insertNode(tree, parent, indexFor(id, parent, via ?? id), fresh);
      continue;
    }

    if (!L.has(id) || !hasBase || !B.has(id) || !moved(R, id)) continue;
    if (moved(L, id)) {
      if (!samePlace(id))
        if (existing.node.type === 'scene') scenesMovedOnBoth.set(where(id), (scenesMovedOnBoth.get(where(id)) ?? 0) + 1);
        else clashes.push(`${describe(id)} was moved on both devices. It stays where this device put it.`);
      continue;
    }
    const { parent, via } = spot(id);
    if (parent !== null && existing.node.type === 'folder' && (parent === id || findNode(existing.node.children, parent))) {
      clashes.push(`${describe(id)} could not go where the other device moved it, because of a change on this device. It stays where this device put it.`);
      continue;
    }
    if (via !== null)
      clashes.push(`${describe(via)} was removed on this device. What was put in it on the other device has been kept in its place.`);
    const { tree: without, removed } = removeNode(tree, id);
    tree = without;
    tree = insertNode(tree, parent, indexFor(id, parent, via ?? id), removed!);
  }

  for (const [folder, count] of scenesMovedOnBoth)
    clashes.push(
      count === 1
        ? `A scene${folder} was moved on both devices. It stays where this device put it.`
        : `Some scenes${folder} were moved on both devices. They stay where this device put them.`,
    );
  if (!hasBase && JSON.stringify(layout(localTree)) !== JSON.stringify(layout(remoteTree)))
    clashes.push("This device’s layout of the book was kept.");

  return tree;
}
