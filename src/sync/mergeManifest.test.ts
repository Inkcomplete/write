import { describe, expect, it } from 'vitest';
import type { BinderNode, Manifest } from '../project/types';
import { findNode, insertNode, moveNode, removeNode, sceneIds } from '../project/binder';
import { mergeManifest } from './mergeManifest';

const s = (id: string): BinderNode => ({ id, type: 'scene' });
const f = (id: string, children: BinderNode[], title = id): BinderNode => ({ id, type: 'folder', title, children });

const manifest = (binder: BinderNode[], extra: Partial<Manifest> = {}): Manifest => ({
  formatVersion: 1,
  id: 'book00000001',
  title: 'My Book',
  kind: 'novel',
  binder,
  plotLines: [],
  cells: {},
  beatTemplate: null,
  ...extra,
});

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

function allIds(nodes: BinderNode[]): string[] {
  return nodes.flatMap((n) => (n.type === 'scene' ? [n.id] : [n.id, ...allIds(n.children)]));
}

function rename(tree: BinderNode[], id: string, title: string): BinderNode[] {
  return tree.map((n) => {
    if (n.type !== 'folder') return n;
    if (n.id === id) return { ...n, title };
    return { ...n, children: rename(n.children, id, title) };
  });
}

const base = deepFreeze(
  manifest([f('ch1', [s('s1'), s('s2')], 'Chapter 1'), f('ch2', [s('s3')], 'Chapter 2'), s('s4')]),
);

describe('mergeManifest', () => {
  it('identical sides merge to themselves with no clashes', () => {
    const result = mergeManifest(base, base, base);
    expect(result.merged).toEqual(base);
    expect(result.clashes).toEqual([]);
  });

  it('a scene added on each side appears once each, local order first where both append to the same folder', () => {
    const local = manifest(insertNode(base.binder, 'ch1', 2, s('lnew')));
    const remote = manifest(insertNode(base.binder, 'ch1', 2, s('rnew')));
    const { merged, clashes } = mergeManifest(base, local, remote);
    expect(findNode(merged.binder, 'ch1')!.node).toEqual(f('ch1', [s('s1'), s('s2'), s('lnew'), s('rnew')], 'Chapter 1'));
    expect(clashes).toEqual([]);
  });

  it('a scene added remotely at the start of a folder goes to the start', () => {
    const remote = manifest(insertNode(base.binder, 'ch1', 0, s('rnew')));
    const { merged } = mergeManifest(base, base, remote);
    expect(sceneIds(merged.binder)).toEqual(['rnew', 's1', 's2', 's3', 's4']);
  });

  it('a remote folder with new scenes inside arrives whole', () => {
    const remote = manifest([...base.binder, f('ch3', [s('n1'), s('n2')], 'Chapter 3')]);
    const { merged } = mergeManifest(base, base, remote);
    expect(merged.binder[3]).toEqual(f('ch3', [s('n1'), s('n2')], 'Chapter 3'));
  });

  it('a new empty folder added remotely is kept', () => {
    const empty = deepFreeze(manifest([]));
    const remote = manifest([f('fresh', [], 'Notes')]);
    const { merged, clashes } = mergeManifest(empty, manifest([]), remote);
    expect(merged.binder).toEqual([f('fresh', [], 'Notes')]);
    expect(clashes).toEqual([]);
  });

  it('several scenes in one folder moved on both devices are reported once, in the plural', () => {
    const b = deepFreeze(manifest([f('ch', [s('a'), s('b'), s('c')], 'Ch'), f('x', [], 'X'), f('y', [], 'Y')]));
    const local = manifest(moveNode(moveNode(b.binder, 'a', 'x', 0), 'b', 'x', 1));
    const remote = manifest(moveNode(moveNode(b.binder, 'a', 'y', 0), 'b', 'y', 1));
    const { clashes } = mergeManifest(b, local, remote);
    expect(clashes).toEqual(['Some scenes in “Ch” were moved on both devices. They stay where this device put them.']);
  });

  it('a node removed remotely and untouched locally is removed', () => {
    const remote = manifest(removeNode(base.binder, 's2').tree);
    const { merged, clashes } = mergeManifest(base, base, remote);
    expect(sceneIds(merged.binder)).toEqual(['s1', 's3', 's4']);
    expect(clashes).toEqual([]);
  });

  it('a node removed locally and untouched remotely stays removed', () => {
    const local = manifest(removeNode(base.binder, 'ch2').tree);
    const { merged } = mergeManifest(base, local, base);
    expect(allIds(merged.binder)).toEqual(['ch1', 's1', 's2', 's4']);
  });

  it('a node removed remotely but changed or moved locally is kept', () => {
    const local = manifest(rename(moveNode(base.binder, 's2', 'ch2', 0), 'ch1', 'Opening'));
    const remote = manifest(removeNode(removeNode(base.binder, 's2').tree, 'ch1').tree);
    const { merged } = mergeManifest(base, local, remote);
    expect(findNode(merged.binder, 's2')?.parentId).toBe('ch2');
    expect(findNode(merged.binder, 'ch1')?.node).toMatchObject({ title: 'Opening' });
  });

  it('a node removed locally but moved remotely comes back where the other device put it', () => {
    const local = manifest(removeNode(base.binder, 's1').tree);
    const remote = manifest(moveNode(base.binder, 's1', 'ch2', 1));
    const { merged } = mergeManifest(base, local, remote);
    expect(findNode(merged.binder, 'ch2')!.node).toEqual(f('ch2', [s('s3'), s('s1')], 'Chapter 2'));
  });

  it('a folder removed on one side keeps what the other side added inside it, in the folder’s place', () => {
    const local = manifest(insertNode(base.binder, 'ch2', 1, s('lnew')));
    const remote = manifest(removeNode(base.binder, 'ch2').tree);
    const { merged } = mergeManifest(base, local, remote);
    expect(allIds(merged.binder)).toEqual(['ch1', 's1', 's2', 'lnew', 's4']);
  });

  it('a folder removed here keeps what the other device added inside it, in the folder’s place, and says so once', () => {
    const local = manifest(removeNode(base.binder, 'ch1').tree);
    const remote = manifest(insertNode(insertNode(base.binder, 'ch1', 2, s('r1')), 'ch1', 3, s('r2')));
    const { merged, clashes } = mergeManifest(base, local, remote);
    expect(allIds(merged.binder)).toEqual(['r1', 'r2', 'ch2', 's3', 's4']);
    expect(clashes).toEqual([
      '“Chapter 1” was removed on this device. What was put in it on the other device has been kept in its place.',
    ]);
  });

  it('a move on one side only is applied', () => {
    const remote = manifest(moveNode(base.binder, 's4', 'ch1', 0));
    const local = manifest(rename(base.binder, 'ch2', 'Middle'));
    const { merged, clashes } = mergeManifest(base, local, remote);
    expect(findNode(merged.binder, 'ch1')!.node).toEqual(f('ch1', [s('s4'), s('s1'), s('s2')], 'Chapter 1'));
    expect(findNode(merged.binder, 'ch2')!.node).toMatchObject({ title: 'Middle' });
    expect(clashes).toEqual([]);
  });

  it('the same node moved to different places keeps the local place and reports one clash naming it', () => {
    const local = manifest(moveNode(base.binder, 'ch2', null, 3));
    const remote = manifest(moveNode(base.binder, 'ch2', 'ch1', 0));
    const { merged, clashes } = mergeManifest(base, local, remote);
    expect(merged.binder.map((n) => n.id)).toEqual(['ch1', 's4', 'ch2']);
    expect(clashes).toHaveLength(1);
    expect(clashes[0]).toContain('“Chapter 2”');
    expect(clashes[0]).not.toMatch(/ch2/);
  });

  it('a folder moved into its own descendant on the other side keeps the local structure and reports a clash', () => {
    const b = deepFreeze(manifest([f('a', [s('s1')], 'Part A'), f('b', [s('s2')], 'Part B')]));
    const local = manifest(moveNode(b.binder, 'b', 'a', 1));
    const remote = manifest(moveNode(b.binder, 'a', 'b', 1));
    const { merged, clashes } = mergeManifest(b, local, remote);
    expect(merged.binder).toEqual(local.binder);
    expect(clashes).toHaveLength(1);
    expect(clashes[0]).toContain('“Part A”');
  });

  it('a folder renamed on one side takes that name; renamed on both keeps local and reports a clash', () => {
    const one = mergeManifest(base, base, manifest(rename(base.binder, 'ch1', 'Dawn')));
    expect(findNode(one.merged.binder, 'ch1')!.node).toMatchObject({ title: 'Dawn' });
    expect(one.clashes).toEqual([]);

    const both = mergeManifest(base, manifest(rename(base.binder, 'ch1', 'Dawn')), manifest(rename(base.binder, 'ch1', 'Dusk')));
    expect(findNode(both.merged.binder, 'ch1')!.node).toMatchObject({ title: 'Dawn' });
    expect(both.clashes).toHaveLength(1);
    expect(both.clashes[0]).toContain('“Chapter 1”');
  });

  it('title, plotLines and cells merge per key with the same rule', () => {
    const b = deepFreeze(
      manifest([], {
        title: 'Old',
        plotLines: [{ id: 'p1', title: 'Love' }, { id: 'p2', title: 'War' }, { id: 'p3', title: 'Peace' }],
        cells: { a: '1', b: '2', c: '3', d: '4' },
        beatTemplate: null,
      }),
    );
    const local = manifest([], {
      title: 'Local title',
      plotLines: [{ id: 'p2', title: 'War' }, { id: 'p1', title: 'Romance' }, { id: 'pl', title: 'Mine' }],
      cells: { a: 'local', b: '2', c: '3', d: 'local d' },
      beatTemplate: 'save-the-cat',
    });
    const remote = manifest([], {
      title: 'Remote title',
      plotLines: [{ id: 'p1', title: 'Passion' }, { id: 'p2', title: 'Battle' }, { id: 'pr', title: 'Theirs' }],
      cells: { a: '1', b: 'remote', d: 'remote d', e: 'new' },
      beatTemplate: null,
    });
    const { merged, clashes } = mergeManifest(b, local, remote);
    expect(merged.title).toBe('Local title');
    expect(merged.beatTemplate).toBe('save-the-cat');
    expect(merged.plotLines).toEqual([
      { id: 'p2', title: 'Battle' },
      { id: 'p1', title: 'Romance' },
      { id: 'pl', title: 'Mine' },
      { id: 'pr', title: 'Theirs' },
    ]);
    expect(merged.cells).toEqual({ a: 'local', b: 'remote', d: 'local d', e: 'new' });
    // book title, plot line "Love", one cell
    expect(clashes).toHaveLength(3);
    expect(clashes.some((c) => c.includes('“Love”'))).toBe(true);
  });

  it('a plot line or cell removed on one side but changed on the other is kept', () => {
    const b = deepFreeze(manifest([], { plotLines: [{ id: 'p1', title: 'Love' }], cells: { a: '1' } }));
    const local = manifest([], { plotLines: [], cells: {} });
    const remote = manifest([], { plotLines: [{ id: 'p1', title: 'Romance' }], cells: { a: 'changed' } });
    const { merged, clashes } = mergeManifest(b, local, remote);
    expect(merged.plotLines).toEqual([{ id: 'p1', title: 'Romance' }]);
    expect(merged.cells).toEqual({ a: 'changed' });
    expect(clashes).toHaveLength(2);
  });

  it('kind, id and formatVersion never merge: local is kept and a clash reported', () => {
    const remote = manifest(base.binder, { kind: 'screenplay', id: 'otherbook001' });
    const { merged, clashes } = mergeManifest(base, base, remote);
    expect(merged.kind).toBe('novel');
    expect(merged.id).toBe('book00000001');
    expect(clashes).toHaveLength(2);
  });

  it('with no base, the result is local plus any remote nodes local does not have', () => {
    const local = manifest([f('ch1', [s('s1')], 'Chapter 1'), s('s4')]);
    const remote = manifest([f('ch1', [s('s1'), s('s2')], 'Chapter 1'), f('ch2', [s('s3'), s('s4')], 'Chapter 2')]);
    const { merged, clashes } = mergeManifest(null, local, remote);
    expect(merged.binder).toEqual([f('ch1', [s('s1'), s('s2')], 'Chapter 1'), s('s4'), f('ch2', [s('s3')], 'Chapter 2')]);
    expect(clashes).toEqual(["This device’s layout of the book was kept."]);
    expect(mergeManifest(null, local, manifest(rename(local.binder, 'ch1', 'Other'))).clashes).not.toContain(
      "This device’s layout of the book was kept.",
    );
  });

  it('does not mutate its inputs', () => {
    const local = deepFreeze(manifest(insertNode(removeNode(base.binder, 's4').tree, 'ch1', 0, s('lnew'))));
    const remote = deepFreeze(manifest(moveNode(rename(base.binder, 'ch2', 'X'), 's1', null, 0)));
    const snapshot = JSON.stringify([base, local, remote]);
    expect(() => mergeManifest(base, local, remote)).not.toThrow();
    expect(JSON.stringify([base, local, remote])).toBe(snapshot);
  });

  it('clash sentences are plain English with no ids', () => {
    const local = manifest(moveNode(rename(base.binder, 'ch1', 'A'), 's1', 'ch2', 0));
    const remote = manifest(moveNode(rename(base.binder, 'ch1', 'B'), 's1', null, 0));
    const { clashes } = mergeManifest(base, local, remote);
    expect(clashes.length).toBe(2);
    for (const c of clashes) {
      expect(c).toMatch(/^[A-Z“].*\.$/);
      expect(c).not.toMatch(/\b(ch1|ch2|s1)\b/);
    }
  });

  // ---- property-style ----

  /** mulberry32 */
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  interface Side {
    tree: BinderNode[];
    /** Nodes of base this side moved (new parent, or new order against a sibling it kept beside it) or renamed. */
    touched: Set<string>;
  }

  function siblingsOf(tree: BinderNode[], id: string): BinderNode[] {
    const parent = findNode(tree, id)!.parentId;
    if (parent === null) return tree;
    const n = findNode(tree, parent)!.node;
    return n.type === 'folder' ? n.children : [];
  }

  function touchedSince(start: BinderNode[], tree: BinderNode[]): Set<string> {
    const out = new Set<string>();
    for (const id of allIds(tree)) {
      const was = findNode(start, id);
      if (!was) continue;
      const now = findNode(tree, id)!;
      if (was.parentId !== now.parentId) {
        out.add(id);
        continue;
      }
      if (was.node.type === 'folder' && now.node.type === 'folder' && was.node.title !== now.node.title) {
        out.add(id);
        continue;
      }
      const before = siblingsOf(start, id).map((n) => n.id);
      const after = siblingsOf(tree, id).map((n) => n.id);
      for (const other of before) {
        if (other === id || !after.includes(other)) continue;
        if (before.indexOf(other) < before.indexOf(id) !== after.indexOf(other) < after.indexOf(id)) out.add(id);
      }
    }
    return out;
  }

  function folders(tree: BinderNode[]): string[] {
    return tree.flatMap((n) => (n.type === 'folder' ? [n.id, ...folders(n.children)] : []));
  }

  function childCount(tree: BinderNode[], parent: string | null): number {
    if (parent === null) return tree.length;
    const n = findNode(tree, parent)!.node;
    return n.type === 'folder' ? n.children.length : 0;
  }

  function edit(start: BinderNode[], rand: () => number, prefix: string): Side {
    let tree = start;
    let counter = 0;
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
    const parentChoice = (): string | null => {
      const fs = folders(tree);
      return fs.length === 0 || rand() < 0.3 ? null : pick(fs);
    };
    // Weighted toward moving folders into folders so both sides often nest the same folders
    // in opposite directions (the cycle case).
    const weights = [2, 2, 1, 2, 6, 1]; // add scene, add folder, remove, move any, folder into folder, rename
    const total = weights.reduce((a, b) => a + b, 0);
    const ops = 3 + Math.floor(rand() * 6);
    for (let i = 0; i < ops; i++) {
      let roll = rand() * total;
      let op = 0;
      while (roll >= weights[op]!) roll -= weights[op++]!;
      const ids = allIds(tree);
      const fs = folders(tree);
      if (op === 0 || op === 1) {
        const id = `${prefix}${counter++}`;
        const parent = parentChoice();
        const node = op === 0 ? s(id) : f(id, [], `Folder ${id}`);
        tree = insertNode(tree, parent, Math.floor(rand() * (childCount(tree, parent) + 1)), node);
      } else if (op === 2 && ids.length > 0) {
        tree = removeNode(tree, pick(ids)).tree;
      } else if (op === 3 && ids.length > 0) {
        const id = pick(ids);
        const parent = parentChoice();
        tree = moveNode(tree, id, parent, Math.floor(rand() * (childCount(tree, parent) + 1)));
      } else if (op === 4 && fs.length > 1) {
        const id = pick(fs);
        const parent = pick(fs);
        tree = moveNode(tree, id, parent, Math.floor(rand() * (childCount(tree, parent) + 1)));
      } else if (op === 5 && fs.length > 0) {
        tree = rename(tree, pick(fs), `Renamed ${prefix}${counter++}`);
      }
    }
    return { tree, touched: touchedSince(start, tree) };
  }

  function randomBase(rand: () => number, seed: number): BinderNode[] {
    let n = 0;
    const build = (depth: number): BinderNode[] => {
      const count = 1 + Math.floor(rand() * 3);
      const out: BinderNode[] = [];
      for (let i = 0; i < count; i++) {
        const id = `b${seed}x${n++}`;
        out.push(depth < 3 && rand() < 0.6 ? f(id, build(depth + 1), `Folder ${id}`) : s(id));
      }
      return out;
    };
    return build(0);
  }

  function idsOf(tree: BinderNode[]): Set<string> {
    return new Set(allIds(tree));
  }

  function isValidTree(nodes: BinderNode[]): boolean {
    return nodes.every(
      (n) =>
        typeof n.id === 'string' &&
        (n.type === 'scene'
          ? Object.keys(n).sort().join() === 'id,type'
          : typeof n.title === 'string' && Array.isArray(n.children) && isValidTree(n.children)),
    );
  }

  it('the result never contains a duplicate id and every node of either side that was not deleted is present', () => {
    let cycles = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const rand = rng(seed);
      const b = deepFreeze(manifest(randomBase(rand, seed)));
      const L = edit(b.binder, rand, 'l');
      const R = edit(b.binder, rand, 'r');
      const local = deepFreeze(manifest(L.tree));
      const remote = deepFreeze(manifest(R.tree));
      const ctx = `seed ${seed}`;

      const { merged, clashes } = mergeManifest(b, local, remote);
      if (clashes.some((c) => c.includes('could not go where the other device moved it'))) cycles++;
      const ids = allIds(merged.binder);
      expect(new Set(ids).size, ctx).toBe(ids.length);
      expect(isValidTree(merged.binder), ctx).toBe(true);

      // Every node, folders included: gone only if deleted on one side and untouched on the other.
      const baseIds = idsOf(b.binder);
      const localIds = idsOf(L.tree);
      const remoteIds = idsOf(R.tree);
      const result = new Set(ids);
      for (const id of new Set([...localIds, ...remoteIds])) {
        const deletedRemotely = baseIds.has(id) && !remoteIds.has(id);
        const deletedLocally = baseIds.has(id) && !localIds.has(id);
        const mayGo =
          (deletedRemotely && !L.touched.has(id)) || (deletedLocally && !R.touched.has(id));
        if (!mayGo) expect(result.has(id), `${ctx}: ${id} lost ${JSON.stringify([b.binder, L, R, merged.binder])}`).toBe(true);
      }
      for (const id of baseIds) {
        if (!localIds.has(id) && !remoteIds.has(id)) expect(result.has(id), ctx).toBe(false);
      }

      expect(mergeManifest(b, local, local), ctx).toEqual({ merged: local, clashes: [] });
      expect(mergeManifest(b, remote, remote).merged, ctx).toEqual(remote);
      expect(mergeManifest(b, local, remote), ctx).toEqual(mergeManifest(b, local, remote));

      const noBase = mergeManifest(null, local, remote).merged;
      const noBaseIds = allIds(noBase.binder);
      expect(new Set(noBaseIds).size, ctx).toBe(noBaseIds.length);
      for (const id of new Set([...localIds, ...remoteIds])) expect(noBaseIds, ctx).toContain(id);
    }
    // The generator must actually exercise the cycle guard.
    expect(cycles).toBeGreaterThanOrEqual(20);
  });
});
