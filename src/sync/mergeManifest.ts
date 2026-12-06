import type { BinderNode, Manifest, PlotLine } from '../project/types';
import { findNode, insertNode, removeNode } from '../project/binder';

/**
 * Three-way merge of a book's manifest (project.json). Pure: inputs are never mutated.
 * `base` is the last version both devices agreed on (null when unknown).
 * Local wins every real disagreement; each one is reported to the writer in `clashes`.
 */
export function mergeManifest(
  base: Manifest | null,
  local: Manifest,
  remote: Manifest,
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
  const plotLines = mergePlotLines(base, local, remote, clashes);
  const cells = mergeCells(base, local, remote, clashes);
  // Several nodes taken out of one removed folder produce the same sentence; say it once.
  const uniqueClashes = [...new Set(clashes)];

  return {
    merged: {
      formatVersion: local.formatVersion,
      id: local.id,
      title: title.value ?? local.title,
      kind: local.kind,
      binder,
      plotLines,
      cells,
      beatTemplate: beat.value ?? null,
    },
    clashes: uniqueClashes,
  };
}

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

function mergePlotLines(base: Manifest | null, local: Manifest, remote: Manifest, clashes: string[]): PlotLine[] {
  const titles = (m: Manifest | null) => new Map((m?.plotLines ?? []).map((p) => [p.id, p.title]));
  const [b, l, r] = [titles(base), titles(local), titles(remote)];
  const order = [...local.plotLines.map((p) => p.id), ...remote.plotLines.map((p) => p.id).filter((id) => !l.has(id))];
  const out: PlotLine[] = [];
  for (const id of order) {
    const res = merge3(base !== null, b.get(id), l.get(id), r.get(id));
    if (res.clash) {
      const name = b.get(id) ?? l.get(id) ?? r.get(id);
      if (l.get(id) === undefined) clashes.push(`Plot line “${name}” was removed on this device but renamed on the other, so it was kept.`);
      else if (r.get(id) === undefined) clashes.push(`Plot line “${name}” was removed on the other device but renamed on this one, so it was kept.`);
      else clashes.push(`Plot line “${name}” was renamed on both devices. It keeps this device’s name, “${l.get(id)}”.`);
    }
    if (res.value !== undefined) out.push({ id, title: res.value });
  }
  return out;
}

function mergeCells(base: Manifest | null, local: Manifest, remote: Manifest, clashes: string[]): Record<string, string> {
  const keys = [...new Set([...Object.keys(local.cells), ...Object.keys(remote.cells)])];
  const out: Record<string, string> = {};
  for (const key of keys) {
    const l = own(local.cells, key);
    const r = own(remote.cells, key);
    const res = merge3(base !== null, base ? own(base.cells, key) : undefined, l, r);
    if (res.clash) {
      if (l === undefined) clashes.push('A note on the plot grid was removed on this device but changed on the other, so it was kept.');
      else if (r === undefined) clashes.push('A note on the plot grid was removed on the other device but changed on this one, so it was kept.');
      else clashes.push('A note on the plot grid was changed on both devices. This device’s version is kept.');
    }
    if (res.value !== undefined) out[key] = res.value;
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
