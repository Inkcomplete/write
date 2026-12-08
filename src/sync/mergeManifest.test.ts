import { describe, expect, it } from 'vitest';
import type { BinderNode, Label, Manifest } from '../project/types';
import { findNode, insertNode, moveNode, removeNode, sceneIds } from '../project/binder';
import { mergeManifest } from './mergeManifest';
import { beatsOf, cellKey } from '../project/manifest';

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

  it('a scene moved on one device and moved to the trash on the other is said to be in the trash, whichever side merges', () => {
    const moved = manifest(moveNode(base.binder, 's1', 'ch2', 1));
    const trashed = manifest(removeNode(base.binder, 's1').tree);
    const inTrash = { sceneFile: (id: string) => (id === 's1' ? ('trash' as const) : ('manuscript' as const)) };
    expect(mergeManifest(base, moved, trashed, inTrash).clashes).toEqual([
      'A scene in “Chapter 1” was moved on this device but moved to the trash on the other device. It is now in the book’s trash.',
    ]);
    expect(mergeManifest(base, trashed, moved, inTrash).clashes).toEqual([
      'A scene in “Chapter 1” was moved on the other device but moved to the trash on this device. It is now in the book’s trash.',
    ]);
    // Its file is still in the manuscript (typed in here, so pushed back): it was kept.
    const live = { sceneFile: () => 'manuscript' as const };
    expect(mergeManifest(base, moved, trashed, live).clashes).toEqual([
      'A scene in “Chapter 1” was removed on the other device but changed on this one, so it was kept.',
    ]);
    expect(mergeManifest(base, trashed, moved, live).clashes).toEqual([
      'A scene in “Chapter 1” was removed on this device but changed on the other, so it was kept.',
    ]);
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
    // Local reordered, so its order stands; the remote addition goes after the line it follows there.
    expect(merged.plotLines).toEqual([
      { id: 'p2', title: 'Battle' },
      { id: 'pr', title: 'Theirs' },
      { id: 'p1', title: 'Romance' },
      { id: 'pl', title: 'Mine' },
    ]);
    // A note changed on both devices holds both texts, this device's first.
    expect(merged.cells).toEqual({ a: 'local', b: 'remote', d: 'local d\n\nremote d', e: 'new' });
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

  describe('plot grid and beats', () => {
    const lines = (...ids: string[]) => ids.map((id) => ({ id, title: id.toUpperCase() }));

    it('keeps top-level keys only one side knows: remote’s, then local’s over them, in local’s key order', () => {
      const local = { ...manifest([]), mood: 'grim', shared: 'local' } as Manifest;
      const remote = { ...manifest([]), timeline: { start: 1890 }, shared: 'remote', title: 'Retitled' } as Manifest;
      const { merged, clashes } = mergeManifest(base, local, remote);
      expect(merged).toMatchObject({ mood: 'grim', shared: 'local', timeline: { start: 1890 }, title: 'Retitled' });
      expect(Object.keys(merged)).toEqual([...Object.keys(local), 'timeline']);
      expect(clashes.some((c) => /mood|timeline|shared/.test(c))).toBe(false);
    });

    it('a key only a newer version knows merges three-way: a change on either side lands, a change on both keeps this device’s', () => {
      const withKey = (v: unknown) => ({ ...manifest([]), timeline: v }) as Manifest;
      const without = manifest([]);
      const b = deepFreeze(withKey({ start: 1890 }));
      const theirs = withKey({ start: 1901 });
      const mine = withKey({ start: 1920 });
      const value = (m: Manifest) => (m as unknown as { timeline?: unknown }).timeline;
      expect(value(mergeManifest(b, { ...b, title: 'Mine' }, theirs).merged)).toEqual({ start: 1901 });
      expect(value(mergeManifest(b, mine, { ...b, title: 'Theirs' }).merged)).toEqual({ start: 1920 });
      expect(value(mergeManifest(b, mine, theirs).merged)).toEqual({ start: 1920 });
      // Removed on one side and left alone on the other: removed. Removed on one, changed on the other: the change.
      expect('timeline' in mergeManifest(b, { ...b, title: 'Mine' }, without).merged).toBe(false);
      expect('timeline' in mergeManifest(b, without, { ...b, title: 'Theirs' }).merged).toBe(false);
      expect(value(mergeManifest(b, without, theirs).merged)).toEqual({ start: 1901 });
      expect(value(mergeManifest(b, mine, without).merged)).toEqual({ start: 1920 });
      // No base: this device's value, else the other's.
      expect(value(mergeManifest(null, without, theirs).merged)).toEqual({ start: 1901 });
      expect(value(mergeManifest(null, mine, theirs).merged)).toEqual({ start: 1920 });
    });

    it('a note changed for a scene the other device moved to the trash is kept with the scene, and the writer is told', () => {
      const sentence = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';
      const b = deepFreeze(manifest([s('s1'), s('s2')], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes' } }));
      const trashed = manifest([s('s2')], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes' } });
      const typed = manifest([s('s1'), s('s2')], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes Kell' } });
      for (const [l, r] of [[trashed, typed], [typed, trashed]] as const) {
        const { merged, clashes } = mergeManifest(b, l, r);
        expect(sceneIds(merged.binder)).toEqual(['s2']);
        expect(merged.cells).toEqual({ 's1:p1': 'Owes Kell' });
        expect(clashes).toEqual([sentence]);
      }
      // A note left alone, or one changed on the device that trashed the scene: nothing to say.
      expect(mergeManifest(b, trashed, { ...b, title: 'X' }).clashes).toEqual([]);
      const trashedAfterTyping = manifest([s('s2')], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes Kell' } });
      expect(mergeManifest(b, trashedAfterTyping, { ...b, title: 'X' }).clashes).toEqual([]);
      // The binder kept the scene (moved here, say) but its file is only in the trash now: the same.
      const moved = manifest([s('s2'), s('s1')], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes Kell' } });
      const onlyTrash = { sceneFile: (id: string) => (id === 's1' ? ('trash' as const) : ('manuscript' as const)) };
      expect(mergeManifest(b, moved, trashed, onlyTrash).clashes).toContain(sentence);
      expect(mergeManifest(b, moved, trashed).clashes).not.toContain(sentence);
    });

    it('cells and beats of scenes in no binder and with no file anywhere are kept as they are (never dropped)', () => {
      const b = deepFreeze(
        manifest([s('s1')], {
          plotLines: lines('p1'),
          cells: { 's1:p1': 'Here', 'trashed:p1': 'In the trash', 'gone:p1': 'Gone', odd: 'Odd' },
          beats: { s1: 'setup', trashed: 'crisis', gone: 'climax' },
        }),
      );
      const sceneFile = (id: string) => (id === 'trashed' ? 'trash' : id === 's1' ? 'manuscript' : null);
      const local = manifest([s('s1')], { ...b, title: 'L', cells: { ...b.cells, 's1:p1': 'Here, changed' } });
      const { merged, clashes } = mergeManifest(b, local, { ...b, title: 'R' }, { sceneFile });
      expect(merged.cells).toEqual({ ...b.cells, 's1:p1': 'Here, changed' });
      expect(beatsOf(merged)).toEqual(b.beats);
      // Readers that walk the binder see only s1; the others never get in the way.
      expect(sceneIds(merged.binder).map((id) => [merged.cells[cellKey(id, 'p1')], beatsOf(merged)[id]])).toEqual([['Here, changed', 'setup']]);
      expect(clashes).toEqual(['The book’s title was changed on both devices. It keeps this device’s title, “L”.']);
    });

    it('plot lines added in the same place on both devices come out in the same order whichever side merges', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1', 'p2') }));
      const local = manifest([], { plotLines: lines('p1', 'xb', 'xa', 'p2') });
      const remote = manifest([], { plotLines: lines('p1', 'xc', 'p2') });
      const one = mergeManifest(b, local, remote).merged.plotLines.map((p) => p.id);
      expect(mergeManifest(b, remote, local).merged.plotLines.map((p) => p.id)).toEqual(one);
      expect(one).toEqual(['p1', 'xb', 'xa', 'xc', 'p2']);
    });

    it('writes no beats key when neither side has one', () => {
      expect('beats' in mergeManifest(base, manifest([]), manifest([], { title: 'X' })).merged).toBe(false);
      expect(mergeManifest(base, manifest([]), manifest([], { beats: { s1: 'setup' } })).merged.beats).toEqual({ s1: 'setup' });
    });

    it('a side without the beats key that the base had (an older version dropped it) changes no beat, whichever side merges', () => {
      const b = deepFreeze(manifest([f('ch1', [s('s1')], 'Chapter 1')], { beats: { s1: 'setup' } }));
      const mine = deepFreeze(manifest([f('ch1', [s('s1')], 'Chapter 1')], { beats: { s1: 'crisis', s2: 'climax' } }));
      const older = deepFreeze(manifest([f('ch1', [s('s1')], 'Renamed by the old app')]));
      for (const [l, r] of [
        [mine, older],
        [older, mine],
      ] as const) {
        const { merged, clashes } = mergeManifest(b, l, r);
        expect(merged.beats).toEqual({ s1: 'crisis', s2: 'climax' });
        expect((merged.binder[0] as { title: string }).title).toBe('Renamed by the old app');
        expect(clashes).toEqual([]);
      }
      // With no base, the side without the key has no say.
      expect(mergeManifest(null, mine, older).merged.beats).toEqual(mine.beats);
      expect(mergeManifest(null, older, mine).merged.beats).toEqual(mine.beats);
    });

    it('every beat cleared on a device of this version (an empty beats map) still clears them', () => {
      const b = deepFreeze(manifest([], { beats: { s1: 'setup', s2: 'crisis' } }));
      const cleared = deepFreeze(manifest([], { beats: {} }));
      for (const [l, r] of [
        [b, cleared],
        [cleared, b],
      ] as const) {
        const { merged, clashes } = mergeManifest(b, l, r);
        expect(merged.beats).toEqual({});
        expect(clashes).toEqual([]);
      }
    });

    it('beats merge per scene id: changes, additions and removals on either side all land', () => {
      const b = deepFreeze(manifest([], { beats: { s1: 'setup', s2: 'crisis', s3: 'climax' } }));
      const local = manifest([], { beats: { s1: 'midpoint', s2: 'crisis', s3: 'climax', s4: 'resolution' } });
      const remote = manifest([], { beats: { s1: 'setup', s2: 'threshold', s5: 'setup' } });
      const { merged, clashes } = mergeManifest(b, local, remote);
      expect(merged.beats).toEqual({ s1: 'midpoint', s2: 'threshold', s4: 'resolution', s5: 'setup' });
      expect(clashes).toEqual([]);
    });

    it('a beat changed differently on both devices keeps this device’s and says so without naming the scene', () => {
      const b = deepFreeze(manifest([], { beats: { s1: 'setup' } }));
      const { merged, clashes } = mergeManifest(b, manifest([], { beats: { s1: 'climax' } }), manifest([], { beats: { s1: 'crisis' } }));
      expect(merged.beats).toEqual({ s1: 'climax' });
      expect(clashes).toEqual(['A scene’s beat was changed on both devices. This device’s choice is kept.']);
      expect(mergeManifest(null, manifest([], { beats: { s1: 'climax' } }), manifest([], { beats: { s1: 'crisis' } })).clashes).toEqual([
        'A scene’s beat was changed on both devices. This device’s choice is kept.',
      ]);
    });

    it('a beat cleared on one device and changed on the other keeps the change and says so', () => {
      const b = deepFreeze(manifest([], { beats: { s1: 'setup' } }));
      const changed = manifest([], { beats: { s1: 'crisis' } });
      const cleared = manifest([], { beats: {} });
      expect(mergeManifest(b, cleared, changed)).toEqual({
        merged: expect.objectContaining({ beats: { s1: 'crisis' } }),
        clashes: ['A scene’s beat was cleared on this device but changed on the other, so it was kept.'],
      });
      expect(mergeManifest(b, changed, cleared)).toEqual({
        merged: expect.objectContaining({ beats: { s1: 'crisis' } }),
        clashes: ['A scene’s beat was cleared on the other device but changed on this one, so it was kept.'],
      });
    });

    it('a note changed on both devices keeps both texts, this device’s first, or the one that holds the other', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes' } }));
      const both = mergeManifest(b, manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes Kell.' } }), manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Pays.' } }));
      expect(both.merged.cells).toEqual({ 's1:p1': 'Owes Kell.\n\nPays.' });
      expect(both.clashes).toEqual(['A note on the plot grid was changed on both devices. It now holds both versions.']);
      const longer = mergeManifest(b, manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes Kell.' } }), manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes Kell. Pays half.' } }));
      expect(longer.merged.cells).toEqual({ 's1:p1': 'Owes Kell. Pays half.' });
      expect(longer.clashes).toEqual(['A note on the plot grid was changed on both devices. The longer version is kept.']);
      const noBase = mergeManifest(null, manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'A' } }), manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'B' } }));
      expect(noBase.merged.cells).toEqual({ 's1:p1': 'A\n\nB' });
    });

    it('a plot line removed here while the other device changed one of its notes is kept, with all its notes', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1', 'p2'), cells: { 's1:p1': 'Owes', 's2:p1': 'Pays', 's1:p2': 'Meets' } }));
      const removed = manifest([], { plotLines: lines('p2'), cells: { 's1:p2': 'Meets' } });
      const edited = manifest([], { plotLines: lines('p1', 'p2'), cells: { 's1:p1': 'Owes Kell', 's2:p1': 'Pays', 's1:p2': 'Meets' } });
      const here = mergeManifest(b, removed, edited);
      expect(here.merged.plotLines).toEqual(lines('p1', 'p2'));
      expect(here.merged.cells).toEqual({ 's1:p1': 'Owes Kell', 's2:p1': 'Pays', 's1:p2': 'Meets' });
      expect(here.clashes).toEqual(['Plot line “P1” was removed on this device but a note in it was changed on the other, so it was kept.']);
      const there = mergeManifest(b, edited, removed);
      expect(there.merged.plotLines).toEqual(lines('p1', 'p2'));
      expect(there.merged.cells).toEqual(here.merged.cells);
      expect(there.clashes).toEqual(['Plot line “P1” was removed on the other device but a note in it was changed on this one, so it was kept.']);
    });

    it('a plot line removed here but renamed on the other device comes back with all its notes', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes', 's2:p1': 'Pays' } }));
      const { merged, clashes } = mergeManifest(b, manifest([], { plotLines: [] }), manifest([], { ...b, plotLines: [{ id: 'p1', title: 'Debt' }] }));
      expect(merged.plotLines).toEqual([{ id: 'p1', title: 'Debt' }]);
      expect(merged.cells).toEqual({ 's1:p1': 'Owes', 's2:p1': 'Pays' });
      expect(clashes).toEqual(['Plot line “P1” was removed on this device but renamed on the other, so it was kept.']);
    });

    it('a note added on the other device to a plot line removed here keeps the line', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1') }));
      const { merged, clashes } = mergeManifest(b, manifest([], { plotLines: [] }), manifest([], { plotLines: lines('p1'), cells: { 's3:p1': 'New' } }));
      expect(merged.plotLines).toEqual(lines('p1'));
      expect(merged.cells).toEqual({ 's3:p1': 'New' });
      expect(clashes).toHaveLength(1);
    });

    it('a plot line removed here while the other device only cleared one of its notes stays removed', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1'), cells: { 's1:p1': 'Owes', 's2:p1': 'Pays' } }));
      const { merged, clashes } = mergeManifest(b, manifest([], { plotLines: [] }), manifest([], { plotLines: lines('p1'), cells: { 's2:p1': 'Pays' } }));
      expect(merged.plotLines).toEqual([]);
      expect(merged.cells).toEqual({});
      expect(clashes).toEqual([]);
    });

    it('plot lines reordered only on the other device take its order; a line added here stays after the one it followed', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1', 'p2', 'p3') }));
      const local = manifest([], { plotLines: [...lines('p1'), { id: 'pn', title: 'New' }, ...lines('p2', 'p3')] });
      const remote = manifest([], { plotLines: lines('p3', 'p1', 'p2') });
      expect(mergeManifest(b, local, remote).merged.plotLines.map((p) => p.id)).toEqual(['p3', 'p1', 'pn', 'p2']);
      expect(mergeManifest(b, remote, local).merged.plotLines.map((p) => p.id)).toEqual(['p3', 'p1', 'pn', 'p2']);
    });

    it('cells and beats of scenes not in either binder (trashed) are kept as they are', () => {
      const b = deepFreeze(manifest([s('s1')], { plotLines: lines('p1'), cells: { 'gone:p1': 'Old' }, beats: { gone: 'setup' } }));
      const { merged } = mergeManifest(b, manifest([s('s1')], { ...b, title: 'L' }), manifest([], { ...b, binder: [], title: 'R' }));
      expect(merged.cells).toEqual({ 'gone:p1': 'Old' });
      expect(merged.beats).toEqual({ gone: 'setup' });
    });

    it('a cell key that is not sceneId:plotLineId merges like any other key and breaks nothing', () => {
      const b = deepFreeze(manifest([], { plotLines: lines('p1'), cells: { odd: 'x', 'a:b:c': 'y' } }));
      const { merged } = mergeManifest(b, manifest([], { plotLines: [], cells: {} }), manifest([], { plotLines: lines('p1'), cells: { odd: 'x2', 'a:b:c': 'y' } }));
      expect(merged.cells).toEqual({ odd: 'x2' });
    });

    // F31: the merge keeps this device's side on a real clash, so it is not commutative by design.
    // What sync needs is convergence: one device merges and pushes, the other pulls those bytes
    // (syncEngine.converge.test.ts "converges"). Here: changes to different keys give the same result
    // whichever device merges, with no clash.
    it('changes to different plot lines, notes and beats give the same result whichever side merges', () => {
      for (let seed = 1; seed <= 300; seed++) {
        const rand = rng(seed);
        const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
        const scenes = ['s1', 's2', 's3', 's4', 's5', 's6'];
        const cells: Record<string, string> = {};
        const beats: Record<string, string> = {};
        for (const sc of scenes) {
          for (const p of ['p1', 'p2', 'p3', 'p4']) if (rand() < 0.5) cells[`${sc}:${p}`] = `${sc}${p}`;
          if (rand() < 0.5) beats[sc] = pick(['setup', 'crisis', 'climax']);
        }
        const b = deepFreeze(manifest([], { plotLines: lines('p1', 'p2', 'p3', 'p4'), cells, beats }));
        // Local owns plot lines p1 and p3 and scenes s1–s3; remote owns p2 and p4 and s4–s6.
        // Both sides add lines; one side (chosen per seed) may also move lines.
        const mover = rand() < 0.5 ? 'l' : 'r';
        const change = (own: string[], ownScenes: string[], tag: string, mayReorder: boolean): Manifest => {
          let m: Manifest = { ...b, plotLines: [...b.plotLines], cells: { ...b.cells }, beats: { ...b.beats } };
          for (let i = 0; i < 6; i++) {
            const r = rand();
            const line = pick(own);
            if (r < 0.15 && m.plotLines.some((p) => p.id === line))
              m = { ...m, plotLines: m.plotLines.map((p) => (p.id === line ? { ...p, title: `${tag}${i}` } : p)) };
            else if (r < 0.25 && line === own[0]) {
              m = { ...m, plotLines: m.plotLines.filter((p) => p.id !== line) };
              for (const k of Object.keys(m.cells)) if (k.endsWith(`:${line}`)) delete m.cells[k];
            } else if (r < 0.55 && m.plotLines.some((p) => p.id === line)) {
              const k = `${pick(scenes)}:${line}`;
              if (rand() < 0.3) delete m.cells[k];
              else m.cells[k] = `${tag}${seed}_${i}`;
            } else if (r < 0.8) {
              const sc = pick(ownScenes);
              if (rand() < 0.3) delete m.beats![sc];
              else m.beats![sc] = pick(['midpoint', 'resolution', `${tag}${i}`]);
            } else if (r < 0.9 && mayReorder && m.plotLines.length > 1) {
              const from = Math.floor(rand() * m.plotLines.length);
              const moved = m.plotLines[from]!;
              const rest = m.plotLines.filter((_, j) => j !== from);
              const to = Math.floor(rand() * (rest.length + 1));
              m = { ...m, plotLines: [...rest.slice(0, to), moved, ...rest.slice(to)] };
            } else {
              const added = { id: `${tag}n${i}`, title: 'New' };
              const at = Math.floor(rand() * (m.plotLines.length + 1));
              m = { ...m, plotLines: [...m.plotLines.slice(0, at), added, ...m.plotLines.slice(at)] };
            }
          }
          return deepFreeze(m);
        };
        const local = change(['p1', 'p3'], ['s1', 's2', 's3'], 'l', mover === 'l');
        const remote = change(['p2', 'p4'], ['s4', 's5', 's6'], 'r', mover === 'r');
        const one = mergeManifest(b, local, remote);
        const other = mergeManifest(b, remote, local);
        expect(one.clashes, `seed ${seed}`).toEqual([]);
        expect(other.clashes, `seed ${seed}`).toEqual([]);
        expect(other.merged, `seed ${seed}`).toEqual(one.merged);
        // And the side that pulls the merged copy and merges it again changes nothing.
        expect(mergeManifest(local, one.merged, one.merged).merged, `seed ${seed}`).toEqual(one.merged);
      }
    });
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

  describe('labels and complete marks', () => {
    const STARTERS: Label[] = [
      { id: 'needs-review', title: 'Needs review', colour: 'amber' },
      { id: 'rework', title: 'Rework', colour: 'red' },
      { id: 'sent-for-proofreading', title: 'Sent for proofreading', colour: 'blue' },
    ];
    type Folder = Extract<BinderNode, { type: 'folder' }>;
    const ch = (marks: Partial<Folder> = {}, title = 'Chapter 1'): BinderNode => ({ ...(f('ch1', [s('s1')], title) as Folder), level: 'chapter', ...marks });
    const book = (marks: Partial<Folder> = {}, extra: Partial<Manifest> = { labels: STARTERS }, title?: string) =>
      deepFreeze(manifest([ch(marks, title), s('s4')], extra));
    const folderOf = (m: Manifest) => findNode(m.binder, 'ch1')?.node as Folder | undefined;
    const withLabel = (id: string, change: Partial<Label>) => STARTERS.map((l) => (l.id === id ? { ...l, ...change } : l));

    it('a chapter moved on one device and marked on the other lands moved and marked', () => {
      const b = book();
      const moved = deepFreeze(manifest([s('s4'), ch()], { labels: STARTERS }));
      const marked = book({ labels: ['rework'], done: true, labelNotes: { rework: 'why' } });
      for (const [l, r] of [
        [moved, marked],
        [marked, moved],
      ] as const) {
        const { merged, clashes } = mergeManifest(b, l, r);
        expect(merged.binder.map((n) => n.id)).toEqual(['s4', 'ch1']);
        expect(folderOf(merged)).toMatchObject({ labels: ['rework'], done: true, labelNotes: { rework: 'why' } });
        expect(clashes).toEqual([]);
      }
    });

    it('a label renamed on one device and recoloured on the other keeps both changes', () => {
      const b = book();
      const { merged, clashes } = mergeManifest(b, book({}, { labels: withLabel('rework', { title: 'Redo' }) }), book({}, { labels: withLabel('rework', { colour: 'violet' }) }));
      expect(merged.labels).toEqual(withLabel('rework', { title: 'Redo', colour: 'violet' }));
      expect(clashes).toEqual([]);
    });

    it('labels added on each device are both kept, this device’s first', () => {
      const mine = { id: 'mine00000001', title: 'Mine', colour: 'teal' as const };
      const theirs = { id: 'their0000001', title: 'Theirs', colour: 'grey' as const };
      const { merged, clashes } = mergeManifest(book(), book({}, { labels: [...STARTERS, mine] }), book({}, { labels: [...STARTERS, theirs] }));
      expect(merged.labels).toEqual([...STARTERS, mine, theirs]);
      expect(clashes).toEqual([]);
    });

    it('a label renamed or recoloured differently on both keeps this device’s, and says so', () => {
      const a = mergeManifest(book(), book({}, { labels: withLabel('rework', { title: 'Redo' }) }), book({}, { labels: withLabel('rework', { title: 'Again' }) }));
      expect(a.merged.labels).toEqual(withLabel('rework', { title: 'Redo' }));
      expect(a.clashes).toEqual(['The label “Rework” was renamed on both devices. It keeps this device’s name, “Redo”.']);
      const c = mergeManifest(book(), book({}, { labels: withLabel('rework', { colour: 'teal' }) }), book({}, { labels: withLabel('rework', { colour: 'violet' }) }));
      expect(c.merged.labels).toEqual(withLabel('rework', { colour: 'teal' }));
      expect(c.clashes).toEqual(['The label “Rework” was given a different colour on each device. It keeps this device’s colour.']);
    });

    it('a label deleted on one device and left alone on the other is deleted', () => {
      const fewer = STARTERS.filter((l) => l.id !== 'rework');
      expect(mergeManifest(book(), book({}, { labels: fewer }), book()).merged.labels).toEqual(fewer);
      expect(mergeManifest(book(), book(), book({}, { labels: fewer })).merged.labels).toEqual(fewer);
    });

    it('a label deleted here but put on a chapter there is kept, and comes back on every chapter it was on', () => {
      const ch2 = (labels?: string[]): BinderNode => ({ ...(f('ch2', [s('s3')], 'Chapter 2') as Folder), level: 'chapter', ...(labels ? { labels } : {}) });
      const b = deepFreeze(manifest([ch(), ch2(['rework'])], { labels: STARTERS }));
      const fewer = STARTERS.filter((l) => l.id !== 'rework');
      const local = deepFreeze(manifest([ch(), ch2()], { labels: fewer })); // deleting took it off chapter 2
      const remote = deepFreeze(manifest([ch({ labels: ['rework'] }), ch2(['rework'])], { labels: STARTERS }));
      const { merged, clashes } = mergeManifest(b, local, remote);
      expect(merged.labels).toEqual(STARTERS);
      expect(folderOf(merged)!.labels).toEqual(['rework']);
      expect((findNode(merged.binder, 'ch2')!.node as Folder).labels).toEqual(['rework']);
      expect(clashes).toEqual(['The label “Rework” was deleted on this device but changed or used on the other, so it was kept.']);
      // And the other way round.
      const back = mergeManifest(b, remote, local);
      expect(back.merged.labels).toEqual(STARTERS);
      expect(back.clashes).toEqual(['The label “Rework” was deleted on the other device but changed or used on this one, so it was kept.']);
    });

    it('a label deleted on one device but renamed, or given a note, on the other is kept', () => {
      const fewer = STARTERS.filter((l) => l.id !== 'rework');
      expect(mergeManifest(book(), book({}, { labels: fewer }), book({}, { labels: withLabel('rework', { title: 'Redo' }) })).merged.labels).toEqual(withLabel('rework', { title: 'Redo' }));
      const b = book({ labels: ['rework'] });
      const noted = mergeManifest(b, book({}, { labels: fewer }), book({ labels: ['rework'], labelNotes: { rework: 'why' } }));
      expect(noted.merged.labels).toEqual(STARTERS);
      expect(folderOf(noted.merged)).toMatchObject({ labels: ['rework'], labelNotes: { rework: 'why' } });
    });

    it('a book with no labels key on either side gets none; one side’s change to the starters lands', () => {
      const old = deepFreeze(manifest([ch(), s('s4')]));
      expect('labels' in mergeManifest(old, old, old).merged).toBe(false);
      const changed = book({}, { labels: withLabel('rework', { title: 'Redo' }) });
      expect(mergeManifest(old, old, changed).merged.labels).toEqual(withLabel('rework', { title: 'Redo' }));
      expect(mergeManifest(old, changed, old).merged.labels).toEqual(withLabel('rework', { title: 'Redo' }));
    });

    it('a side without the labels key that the base had (an older version dropped it) changes nothing', () => {
      const mine = [...STARTERS, { id: 'mine00000001', title: 'Mine', colour: 'teal' as const }];
      const b = book({}, { labels: mine });
      const older = deepFreeze(manifest([ch({}, 'Renamed by the old app'), s('s4')]));
      const { merged, clashes } = mergeManifest(b, b, older);
      expect(merged.labels).toEqual(mine);
      expect(folderOf(merged)!.title).toBe('Renamed by the old app');
      expect(clashes).toEqual([]);
      expect(mergeManifest(b, older, b).merged.labels).toEqual(mine);
    });

    it('with no base, a side without the labels key does not bring back starters the other side deleted', () => {
      const kept = [{ id: 'rework', title: 'Rework', colour: 'red' as const }];
      const older = deepFreeze(manifest([ch(), s('s4')]));
      for (const [l, r] of [
        [book({}, { labels: kept }), older],
        [older, book({}, { labels: kept })],
      ] as const) {
        const { merged, clashes } = mergeManifest(null, l, r);
        expect(merged.labels).toEqual(kept);
        expect(clashes).toEqual([]);
      }
      // An empty list is a list: every label was deleted.
      expect(mergeManifest(null, book({}, { labels: [] }), older).merged.labels).toEqual([]);
      expect(mergeManifest(null, older, book({}, { labels: [] })).merged.labels).toEqual([]);
    });

    it('a label put on a chapter here and the chapter marked complete there both land', () => {
      const { merged, clashes } = mergeManifest(book(), book({ labels: ['rework'] }), book({ done: true }));
      expect(folderOf(merged)).toMatchObject({ labels: ['rework'], done: true });
      expect(clashes).toEqual([]);
    });

    it('labels put on and taken off a chapter merge one by one; a rename there lands too', () => {
      const b = book({ labels: ['rework', 'needs-review'] });
      const local = book({ labels: ['needs-review', 'sent-for-proofreading'] }); // took off rework, put on proofreading
      const remote = book({ labels: ['rework', 'needs-review', 'x-unknown'] }, { labels: STARTERS }, 'Renamed');
      const { merged, clashes } = mergeManifest(b, local, remote);
      expect(folderOf(merged)).toMatchObject({ title: 'Renamed', labels: ['needs-review', 'sent-for-proofreading', 'x-unknown'] });
      expect(clashes).toEqual([]);
    });

    it('marks taken off on one side are omitted, not written empty', () => {
      const b = book({ labels: ['rework'], done: true, labelNotes: { rework: 'x' } });
      const { merged } = mergeManifest(b, book(), b);
      expect(Object.keys(folderOf(merged)!).sort()).toEqual(['children', 'id', 'level', 'title', 'type']);
    });

    it('a label note changed on one side lands; changed on both keeps both versions and says so', () => {
      const b = book({ labels: ['rework'], labelNotes: { rework: 'sent' } });
      expect(folderOf(mergeManifest(b, b, book({ labels: ['rework'], labelNotes: { rework: 'sent to Anna' } })).merged)!.labelNotes).toEqual({ rework: 'sent to Anna' });
      const both = mergeManifest(b, book({ labels: ['rework'], labelNotes: { rework: 'to Anna' } }), book({ labels: ['rework'], labelNotes: { rework: 'to Sam' } }));
      expect(folderOf(both.merged)!.labelNotes).toEqual({ rework: 'to Anna / to Sam' });
      expect(both.clashes).toEqual(['The note for the label “Rework” on “Chapter 1” was changed on both devices. It now holds both versions.']);
      const longer = mergeManifest(b, book({ labels: ['rework'], labelNotes: { rework: 'sent 3 March' } }), book({ labels: ['rework'], labelNotes: { rework: 'sent 3 March, again 9 March' } }));
      expect(folderOf(longer.merged)!.labelNotes).toEqual({ rework: 'sent 3 March, again 9 March' });
      expect(longer.clashes).toEqual(['The note for the label “Rework” on “Chapter 1” was changed on both devices. The longer version is kept.']);
    });

    it('a label note removed on one side and changed on the other is kept', () => {
      const b = book({ labels: ['rework'], labelNotes: { rework: 'sent' } });
      const { merged, clashes } = mergeManifest(b, book({ labels: ['rework'] }), book({ labels: ['rework'], labelNotes: { rework: 'sent twice' } }));
      expect(folderOf(merged)!.labelNotes).toEqual({ rework: 'sent twice' });
      expect(clashes).toEqual(['The note for the label “Rework” on “Chapter 1” was removed on one device but changed on the other, so it was kept.']);
    });

    it('a chapter removed on one device but labelled, marked or noted on the other is kept', () => {
      const b = book();
      for (const marks of [{ labels: ['rework'] }, { done: true }, { labelNotes: { rework: 'n' } }]) {
        const removed = deepFreeze(manifest([s('s1'), s('s4')], { labels: STARTERS }));
        const { merged, clashes } = mergeManifest(b, removed, book(marks));
        expect(folderOf(merged), JSON.stringify(marks)).toMatchObject(marks);
        expect(clashes).toEqual(['“Chapter 1” was removed on this device but changed on the other, so it was kept.']);
      }
    });

    it('with no base, labels on a chapter are joined; a different complete mark keeps this device’s and says so', () => {
      const { merged, clashes } = mergeManifest(null, book({ labels: ['rework'], done: true }), book({ labels: ['needs-review'] }));
      expect(folderOf(merged)).toMatchObject({ labels: ['rework', 'needs-review'], done: true });
      expect(clashes).toContain('“Chapter 1” was marked complete on one device and not on the other. It stays complete, as on this device.');
      expect(clashes.join(' ')).not.toContain('labels are kept');
      const other = mergeManifest(null, book({ labels: ['rework'] }), book({ labels: ['rework'], done: true }));
      expect(folderOf(other.merged)?.done).toBeUndefined();
      expect(other.clashes).toContain('“Chapter 1” was marked complete on one device and not on the other. It stays not complete, as on this device.');
    });

    it('the labels list is merged per label, not taken whole from this device', () => {
      const remoteOnly = book({}, { labels: withLabel('needs-review', { title: 'Check' }) });
      expect(mergeManifest(book(), book(), remoteOnly).merged.labels).toEqual(withLabel('needs-review', { title: 'Check' }));
    });

    describe('a side rebuilt by an older version (no labels key, folders without marks)', () => {
      const marks = { labels: ['rework'], done: true, labelNotes: { rework: 'why' } };
      // The older version keeps its own copy of each folder: the marks set here since it last synced are not on it.
      const older = deepFreeze(manifest([ch({}, 'Renamed by the old app'), s('s4')]));

      it('keeps the marks on chapters, takes its rename, and says nothing, whichever side merges', () => {
        const b = book(marks);
        for (const [l, r] of [
          [b, older],
          [older, b],
        ] as const) {
          const { merged, clashes } = mergeManifest(b, l, r);
          expect(folderOf(merged)).toMatchObject({ title: 'Renamed by the old app', ...marks });
          expect(merged.labels).toEqual(STARTERS);
          expect(clashes).toEqual([]);
        }
      });

      it('keeps the marks changed on this device since the base', () => {
        const b = book({ labels: ['needs-review'] });
        const { merged, clashes } = mergeManifest(b, book(marks), older);
        expect(folderOf(merged)).toMatchObject({ title: 'Renamed by the old app', ...marks });
        expect(folderOf(merged)!.labels).toEqual(['rework']);
        expect(clashes).toEqual([]);
      });

      it('with no base, keeps the marks of the side that has them', () => {
        const bare = deepFreeze(manifest([ch(), s('s4')]));
        const { merged, clashes } = mergeManifest(null, book(marks), bare);
        expect(folderOf(merged)).toMatchObject(marks);
        expect(clashes).toEqual([]);
        expect(folderOf(mergeManifest(null, bare, book(marks)).merged)).toMatchObject(marks);
      });

      it('does not keep a chapter this device removed because the older side lost its marks', () => {
        const b = book(marks);
        const removed = deepFreeze(manifest([s('s1'), s('s4')], { labels: STARTERS }));
        const bare = deepFreeze(manifest([ch(), s('s4')]));
        const { merged, clashes } = mergeManifest(b, removed, bare);
        expect(folderOf(merged)).toBeUndefined();
        expect(clashes).toEqual([]);
      });

      it('a stale label on its copy of a chapter does not keep a label deleted on this device', () => {
        const b = book({});
        const fewer = STARTERS.filter((l) => l.id !== 'rework');
        const stale = deepFreeze(manifest([ch({ labels: ['rework'] }), s('s4')])); // from long before the base
        const { merged, clashes } = mergeManifest(b, book({}, { labels: fewer }), stale);
        expect(merged.labels).toEqual(fewer);
        expect('labels' in folderOf(merged)!).toBe(false);
        expect(clashes).toEqual([]);
      });

      it('marks taken off on a device of this version still come off', () => {
        const b = book(marks);
        const unmarked = book({});
        for (const [l, r] of [
          [unmarked, b],
          [b, unmarked],
        ] as const) {
          const { merged, clashes } = mergeManifest(b, l, r);
          expect(Object.keys(folderOf(merged)!).sort()).toEqual(['children', 'id', 'level', 'title', 'type']);
          expect(clashes).toEqual([]);
        }
      });
    });
  });
});


describe('mergeManifest with sections', () => {
  const sec = (id: string, children: BinderNode[], title = id): BinderNode => ({ id, type: 'folder', title, level: 'section', children });
  const ch = (id: string, children: BinderNode[]): BinderNode => ({ id, type: 'folder', title: id, level: 'chapter', children });
  const base = () => manifest([ch('c1', [s('a'), s('b'), s('c')])]);

  it('a section made on each device, each holding a scene it moved in, are both kept with their scenes', () => {
    const l = manifest([ch('c1', [sec('sl', [s('a')]), s('b'), s('c')])]);
    const r = manifest([ch('c1', [s('a'), sec('sr', [s('b')]), s('c')])]);
    const { merged } = mergeManifest(base(), l, r);
    expect(sceneIds(merged.binder).sort()).toEqual(['a', 'b', 'c']);
    const folders = allIds(merged.binder).filter((id) => id.startsWith('s') && id.length === 2);
    expect(folders.sort()).toEqual(['sl', 'sr']);
    expect(findNode(merged.binder, 'sl')!.node).toMatchObject({ level: 'section' });
    expect(findNode(merged.binder, 'a')!.parentId).toBe('sl');
    expect(findNode(merged.binder, 'b')!.parentId).toBe('sr');
  });

  it('a scene moved into a section on one device and the section renamed on the other both land', () => {
    const b = manifest([ch('c1', [sec('sx', []), s('a'), s('b')])]);
    const l = manifest([ch('c1', [sec('sx', [s('a')]), s('b')])]);
    const r = manifest([ch('c1', [sec('sx', [], 'Storm'), s('a'), s('b')])]);
    const { merged } = mergeManifest(b, l, r);
    expect(findNode(merged.binder, 'sx')!.node).toMatchObject({ title: 'Storm', level: 'section' });
    expect(findNode(merged.binder, 'a')!.parentId).toBe('sx');
    expect(sceneIds(merged.binder).sort()).toEqual(['a', 'b']);
  });

  it('a section removed on one device while the other moves a scene into it: the section goes, the scene takes its place, and the writer is told', () => {
    const b = manifest([ch('c1', [sec('sx', []), s('a')])]);
    const l = manifest([ch('c1', [s('a')])]);
    const r = manifest([ch('c1', [sec('sx', [s('a')])])]);
    const { merged, clashes } = mergeManifest(b, l, r);
    expect(allIds(merged.binder)).not.toContain('sx');
    expect(findNode(merged.binder, 'a')!.parentId).toBe('c1');
    expect(clashes).toEqual([expect.stringContaining('was removed on this device. What was put in it on the other device has been kept in its place.')]);
  });

  it('a section removed on one device and renamed on the other is kept, empty, with a sentence', () => {
    const b = manifest([ch('c1', [sec('sx', [s('a')])])]);
    const l = manifest([ch('c1', [])]);
    const r = manifest([ch('c1', [sec('sx', [s('a')], 'Storm')])]);
    const { merged, clashes } = mergeManifest(b, l, r);
    expect(findNode(merged.binder, 'sx')!.node).toMatchObject({ title: 'Storm', level: 'section' });
    expect(clashes.join(' ')).toContain('was removed on this device but changed on the other, so it was kept.');
    expect(allIds(merged.binder).filter((id) => id === 'a')).toHaveLength(0); // removed with its section on this device, untouched on the other
  });

  it('a section moved to two different chapters stays where this device put it, with a sentence', () => {
    const b = manifest([ch('c1', [sec('sx', [s('a')])]), ch('c2', []), ch('c3', [])]);
    const l = manifest([ch('c1', []), ch('c2', [sec('sx', [s('a')])]), ch('c3', [])]);
    const r = manifest([ch('c1', []), ch('c2', []), ch('c3', [sec('sx', [s('a')])])]);
    const { merged, clashes } = mergeManifest(b, l, r);
    expect(findNode(merged.binder, 'sx')!.parentId).toBe('c2');
    expect(findNode(merged.binder, 'a')!.parentId).toBe('sx');
    expect(clashes.join(' ')).toContain('was moved on both devices. It stays where this device put it.');
  });

  it('a section put into a chapter on one device while that chapter is put into the section on the other makes no cycle, and nothing is lost or doubled', () => {
    const b = manifest([ch('c1', [sec('sx', [s('a')])]), ch('c2', [s('b')])]);
    const l = manifest([ch('c1', []), ch('c2', [s('b'), sec('sx', [s('a')])])]); // sx into c2
    const r = manifest([ch('c1', [sec('sx', [s('a'), ch('c2', [s('b')])])])]); // c2 into sx
    const { merged, clashes } = mergeManifest(b, l, r);
    const ids = allIds(merged.binder);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(['a', 'b', 'c1', 'c2', 'sx']);
    expect(clashes.join(' ')).toContain('could not go where the other device moved it');
  });
});

describe('mergeManifest keeps a folder’s keys in local’s order', () => {
  it('an unchanged folder with marks serialises to the same bytes', () => {
    const folder = { id: 'ch1', type: 'folder', title: 'C', children: [], done: true, labels: ['rework'] } as unknown as BinderNode;
    const m: Manifest = { formatVersion: 1, id: 'book00000001', title: 'B', kind: 'novel', binder: [folder], plotLines: [], cells: {}, beatTemplate: null };
    const changed = { ...m, title: 'B2' };
    expect(JSON.stringify(mergeManifest(m, m, changed).merged.binder)).toBe(JSON.stringify(m.binder));
  });
});

describe('author (screenplays)', () => {
  const sp = (author?: string): Manifest => ({ ...manifest([]), kind: 'screenplay', formatVersion: 2, ...(author === undefined ? {} : { author }) });
  const CLASH = 'The author’s name differs on the other device. This device’s is kept.';
  const REMOVED_HERE = 'The author’s name was removed on this device and changed on the other. The other device’s is kept.';

  it('a change on one side lands, without a clash', () => {
    expect(mergeManifest(sp('A'), sp('A'), sp('B'))).toMatchObject({ merged: { author: 'B' }, clashes: [] });
    expect(mergeManifest(sp('A'), sp('B'), sp('A'))).toMatchObject({ merged: { author: 'B' }, clashes: [] });
    expect(mergeManifest(sp(), sp(), sp('B'))).toMatchObject({ merged: { author: 'B' }, clashes: [] });
  });

  it('a change on both sides keeps this device’s and says so', () => {
    const r = mergeManifest(sp('A'), sp('B'), sp('C'));
    expect(r.merged.author).toBe('B');
    expect(r.clashes).toEqual([CLASH]);
  });

  it('removed here and changed there keeps the other device’s and says so truthfully', () => {
    const r = mergeManifest(sp('A'), sp(), sp('C'));
    expect(r.merged.author).toBe('C');
    expect(r.clashes).toEqual([REMOVED_HERE]);
  });

  it('changed here and removed there keeps this device’s and says so', () => {
    const r = mergeManifest(sp('A'), sp('B'), sp());
    expect(r.merged.author).toBe('B');
    expect(r.clashes).toEqual([CLASH]);
  });

  it('every base, local and remote combination: the sentence is only said when this device’s name is kept', () => {
    const vals = [undefined, 'A', 'B', 'C'];
    // the base is missing (null), or there without an author (sp()), or has one (7A review M7)
    const bases = [null, ...vals];
    for (const b of bases) for (const l of vals) for (const r of vals) {
      const res = mergeManifest(b === null ? null : sp(b), sp(l), sp(r));
      const kept = res.merged.author;
      if (res.clashes.includes(CLASH)) expect(kept, `${b}/${l}/${r}`).toBe(l);
      if (res.clashes.includes(REMOVED_HERE)) {
        expect(l, `${b}/${l}/${r}`).toBeUndefined();
        expect(kept, `${b}/${l}/${r}`).toBe(r);
      }
      expect(res.clashes.length, `${b}/${l}/${r}`).toBeLessThanOrEqual(1);
    }
  });

  it('a base without an author, and two different names: this device’s is kept and the sentence said', () => {
    const r = mergeManifest(sp(), sp('A'), sp('B'));
    expect(r.merged.author).toBe('A');
    expect(r.clashes).toEqual([CLASH]);
  });

  it('no author anywhere writes no key; a novel gains none', () => {
    expect(Object.hasOwn(mergeManifest(sp(), sp(), sp()).merged, 'author')).toBe(false);
    expect(Object.hasOwn(mergeManifest(manifest([]), manifest([]), manifest([])).merged, 'author')).toBe(false);
  });
});

describe('pictures and cover (step 7, preflight F17)', () => {
  const A = 'aaaaaaaaaaa1';
  const B = 'bbbbbbbbbbb2';
  const C = 'ccccccccccc3';
  const p = (id: string, description = id, more: Record<string, unknown> = {}) => ({ id, ext: 'jpg', description, width: 10, height: 20, bytes: 30, ...more });
  const withPics = (pictures?: unknown[], cover?: string): Manifest =>
    ({ ...manifest([]), ...(pictures === undefined ? {} : { pictures }), ...(cover === undefined ? {} : { cover }) }) as Manifest;
  const COVER_CLASH = 'The cover differs on the other device. This device’s cover is kept.';

  it('an entry both sides added with no start in common: an entry made from the file alone (no description, no size) gives way to the real one', () => {
    // The sync engine lists a picture file that arrived without its entry; the device that added the picture has the real entry.
    const real = { id: A, ext: 'jpg', description: 'A lighthouse', width: 40, height: 30, bytes: 99 };
    const mended = { id: A, ext: 'jpg', description: '', width: 0, height: 0, bytes: 99 };
    for (const b of [null, withPics([])]) {
      expect(mergeManifest(b, withPics([mended]), withPics([real])).merged.pictures).toEqual([real]);
      expect(mergeManifest(b, withPics([real]), withPics([mended])).merged.pictures).toEqual([real]);
    }
    // With a start in common an emptied description is a change like any other.
    expect(mergeManifest(withPics([real]), withPics([mended]), withPics([real])).merged.pictures).toEqual([mended]);
    // Two real entries with no start in common: this device's values, as before.
    const other = { ...real, description: 'A beacon' };
    expect(mergeManifest(null, withPics([other]), withPics([real])).merged.pictures).toEqual([other]);
  });

  it('a book without pictures merges without either key', () => {
    const r = mergeManifest(withPics(), withPics(), withPics());
    expect('pictures' in r.merged).toBe(false);
    expect('cover' in r.merged).toBe(false);
  });

  it('an entry added on either side lands, in order', () => {
    const base = withPics([p(A)]);
    const r = mergeManifest(base, withPics([p(A), p(B)]), withPics([p(A), p(C)]));
    expect(r.merged.pictures).toEqual([p(A), p(B), p(C)]);
    expect(r.clashes).toEqual([]);
    // A side without the key (no picture yet, or an older version) has the base's list.
    expect(mergeManifest(withPics(), withPics(), withPics([p(A)])).merged.pictures).toEqual([p(A)]);
    expect(mergeManifest(null, withPics(), withPics([p(A)])).merged.pictures).toEqual([p(A)]);
    expect(mergeManifest(null, withPics([p(B)]), withPics([p(A)])).merged.pictures).toEqual([p(A), p(B)]); // by id, whichever side
  });

  it('the key is never removed once written: an empty list stays', () => {
    expect(mergeManifest(withPics([p(A)]), withPics([]), withPics([p(A)])).merged.pictures).toEqual([]);
    expect(mergeManifest(withPics([]), withPics([]), withPics()).merged.pictures).toEqual([]);
  });

  it('an entry removed on one side goes, unless its file is still in images/ on either side', () => {
    const base = withPics([p(A), p(B)]);
    expect(mergeManifest(base, withPics([p(A)]), base).merged.pictures).toEqual([p(A)]);
    expect(mergeManifest(base, base, withPics([p(B)])).merged.pictures).toEqual([p(B)]);
    const kept = mergeManifest(base, withPics([p(A)]), base, { pictureFile: (id) => id === B });
    expect(kept.merged.pictures).toEqual([p(A), p(B)]);
    expect(kept.clashes).toEqual([]);
  });

  it('a description changed on one side lands; on both, this device’s is kept without a sentence', () => {
    const base = withPics([p(A, 'old')]);
    expect(mergeManifest(base, base, withPics([p(A, 'theirs')])).merged.pictures).toEqual([p(A, 'theirs')]);
    const r = mergeManifest(base, withPics([p(A, 'mine')]), withPics([p(A, 'theirs')]));
    expect(r.merged.pictures).toEqual([p(A, 'mine')]);
    expect(r.clashes).toEqual([]);
  });

  it('unknown fields of an entry are kept', () => {
    const base = withPics([p(A, 'old', { later: 1 })]);
    expect(mergeManifest(base, base, withPics([p(A, 'new', { later: 1 })])).merged.pictures).toEqual([p(A, 'new', { later: 1 })]);
  });

  it('a malformed list on one side never loses the other side’s pictures', () => {
    const bad = { ...manifest([]), pictures: 'x' } as unknown as Manifest;
    expect(mergeManifest(null, bad, withPics([p(A)])).merged.pictures).toEqual([p(A)]);
    // Nothing to merge on either side: this device’s value stays as it is.
    expect((mergeManifest(null, bad, withPics()).merged as unknown as { pictures: unknown }).pictures).toBe('x');
  });

  it('the cover merges three-way; a clash keeps this device’s with a sentence', () => {
    const base = withPics([p(A), p(B), p(C)], A);
    expect(mergeManifest(base, base, withPics([p(A), p(B), p(C)], B)).merged.cover).toBe(B);
    expect(mergeManifest(base, withPics([p(A), p(B), p(C)], B), base).merged.cover).toBe(B);
    const cleared = mergeManifest(base, base, withPics([p(A), p(B), p(C)]));
    expect('cover' in cleared.merged).toBe(false);
    const r = mergeManifest(base, withPics([p(A), p(B), p(C)], B), withPics([p(A), p(B), p(C)], C));
    expect(r.merged.cover).toBe(B);
    expect(r.clashes).toEqual([COVER_CLASH]);
    const none = mergeManifest(base, withPics([p(A), p(B), p(C)]), withPics([p(A), p(B), p(C)], C));
    expect('cover' in none.merged).toBe(false);
    expect(none.clashes).toEqual([COVER_CLASH]);
    expect(mergeManifest(null, withPics([p(A)], A), withPics([p(A)], B)).clashes).toEqual([COVER_CLASH]);
    expect(mergeManifest(null, withPics([p(A)]), withPics([p(A)], B)).merged.cover).toBe(B);
  });

  it('inputs are not mutated', () => {
    const base = deepFreeze(withPics([p(A)], A));
    expect(() => mergeManifest(base, deepFreeze(withPics([p(A, 'x'), p(B)], B)), deepFreeze(withPics([p(C)], C)))).not.toThrow();
  });
});
