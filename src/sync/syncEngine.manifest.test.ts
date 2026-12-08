import { describe, it, expect } from 'vitest';
import { type MemoryBacking } from '../storage/memoryProvider';
import { OfflineError } from '../storage/types';
import { moveNode, sceneIds } from '../project/binder';
import type { BinderNode } from '../project/types';
import { clashesOf, linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { type Device, device, biblePath, twoDevices, sorted, row, binderScenes } from './testing/syncHarness';

describe('syncEngine', () => {
  describe('story bible entries', () => {
    /** Two devices with one story bible entry, written on A and synced to B. */
    async function withEntry() {
      const t = await twoDevices();
      const entry = await t.A.store.createBibleEntry(t.id, 'character', 'Mara');
      await t.A.store.writeBibleEntry(t.id, entry, 'Mara keeps the lighthouse.');
      await t.sync(t.A);
      await t.sync(t.B);
      return { ...t, entry, path: biblePath(entry.id) };
    }

    it('an entry created on A reaches B, as a bible entry outside the binder', async () => {
      const { A, B, id, metas, entry, remoteFiles, path } = await withEntry();
      expect(remoteFiles().has(path)).toBe(true);
      expect(await B.store.readBibleEntry(id, entry.id)).toMatchObject({
        meta: { title: 'Mara', type: 'character' },
        body: 'Mara keeps the lighthouse.',
      });
      for (const d of [A, B]) expect(await binderScenes(d, id)).toEqual(metas.map((s) => s.id));
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('edits to different entries on A and B both survive', async () => {
      const { A, B, id, sync, entry } = await withEntry();
      const other = await A.store.createBibleEntry(id, 'place', 'The Point');
      await sync(A);
      await sync(B);
      await A.store.writeBibleEntry(id, (await A.store.readBibleEntry(id, entry.id)).meta, 'Edited on A.');
      await B.store.writeBibleEntry(id, (await B.store.readBibleEntry(id, other.id)).meta, 'Edited on B.');
      await sync(A);
      await sync(B);
      await sync(A);
      for (const d of [A, B]) {
        expect((await d.store.readBibleEntry(id, entry.id)).body).toBe('Edited on A.');
        expect((await d.store.readBibleEntry(id, other.id)).body).toBe('Edited on B.');
        expect(await d.store.listConflicts(id)).toEqual([]);
      }
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('edits to the same entry on A and B: B records a conflict for bible/<id>.md and neither text is lost', async () => {
      const { A, B, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.writeBibleEntry(id, entry, 'A says she is forty.');
      await B.store.writeBibleEntry(id, entry, 'B says she is fifty.');
      await sync(A);
      expect(await sync(B)).toMatchObject({ conflicts: 1 });
      const [conflict] = await B.store.listConflicts(id);
      expect(conflict).toMatchObject({ path });
      expect(conflict!.localText).toContain('B says she is fifty.');
      expect(conflict!.remoteText).toContain('A says she is forty.');
      expect(remoteFiles().get(path)!.text).toContain('A says she is forty.');
      expect((await B.store.readBibleEntry(id, entry.id)).body).toBe('B says she is fifty.');
    });

    it('an entry trashed on A leaves B’s story bible and lands in B’s trash, and is not pushed back', async () => {
      const { A, B, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.trashBibleEntry(id, entry.id);
      await sync(A);
      expect(remoteFiles().has(path)).toBe(false);
      expect(remoteFiles().has(`trash/${entry.id}.md`)).toBe(true);
      await sync(B);
      expect(await row(B, id, path)).toBeUndefined();
      expect(await B.store.bibleIndex(id)).toEqual([]);
      expect((await row(B, id, `trash/${entry.id}.md`))!.text).toContain('Mara keeps the lighthouse.');
      expect(remoteFiles().has(path)).toBe(false);
      await sync(A);
      expect(await row(A, id, path)).toBeUndefined();
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('a trashed entry is not removed remotely while its trash copy failed to arrive', async () => {
      const { A, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.trashBibleEntry(id, entry.id);
      // Another trash copy lands just before A writes its own, so A's write is refused.
      A.provider.onWrite = {
        at: A.provider.writes + 1,
        run: () => void remoteFiles().set(`trash/${entry.id}.md`, { text: 'other', revision: 'o1', modified: '' }),
      };
      await sync(A);
      expect(remoteFiles().get(path)!.text).toContain('Mara keeps the lighthouse.');
      expect((await A.store.syncSnapshot(id)).tombstones).toEqual([{ path, remoteRev: expect.any(String) }]);
    });

    it('an entry trashed on A while B edits it comes back on A with B’s text; A’s trash copy stays', async () => {
      const { A, B, id, sync, entry, path, remoteFiles } = await withEntry();
      await A.store.trashBibleEntry(id, entry.id);
      await sync(A);
      await B.store.writeBibleEntry(id, entry, 'B kept writing about Mara.');
      await sync(B);
      expect((await B.store.readBibleEntry(id, entry.id)).body).toBe('B kept writing about Mara.');
      expect(remoteFiles().get(path)!.text).toContain('B kept writing about Mara.');
      await sync(A);
      expect(await A.store.readBibleEntry(id, entry.id)).toMatchObject({
        meta: { title: 'Mara', type: 'character' },
        body: 'B kept writing about Mara.',
      });
      expect((await row(A, id, `trash/${entry.id}.md`))!.text).toContain('Mara keeps the lighthouse.');
      expect(await binderScenes(A, id)).not.toContain(entry.id);
      expect(await sync(B)).toMatchObject({ pushed: 0 });
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
    });

    it('the binder repair never adds a story bible entry to the binder', async () => {
      const { A, B, id, sync, metas } = await withEntry();
      await B.store.createBibleEntry(id, 'note', 'Weather');
      for (let i = 0; i < 2; i++) for (const d of [A, B]) await sync(d);
      for (const d of [A, B]) {
        expect(await binderScenes(d, id)).toEqual(metas.map((s) => s.id));
        expect((await d.store.loadManifest(id)).binder.every((node) => node.type === 'scene')).toBe(true);
        expect(await d.store.bibleIndex(id)).toHaveLength(2);
      }
    });
  });

  describe('the plot grid', () => {
    const trashedNote = 'A note on the plot grid belongs to a scene that is now in the trash. The note is kept with the scene.';
    /** Fails every write of project.json from `d` during its next sync. */
    const failManifestWrites = (d: Device) => {
      d.provider.hook = (op, path) => {
        if (op === 'write' && path === 'project.json') d.provider.failNext(new OfflineError('x'));
      };
    };

    it('a note typed on B for a scene A trashed is kept with the scene, and B is told', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      await sync(A);
      const result = await sync(B);
      expect(result.clashes).toEqual([trashedNote]);
      await sync(A);
      for (const d of [A, B]) {
        const m = await d.store.loadManifest(id);
        expect(sceneIds(m.binder)).toEqual([metas[1]!.id]);
        expect(m.cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'Owes Kell.' });
      }
    });

    it('the same when the scene leaves the binder without a manifest merge (A’s project.json never arrived)', async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      failManifestWrites(A);
      expect((await sync(A)).outcome).toBe('offline');
      A.provider.hook = null;
      expect(remoteFiles().has(`trash/${metas[0]!.id}.md`)).toBe(true);
      const result = await sync(B);
      expect(result.clashes).toEqual([trashedNote]);
      expect(await binderScenes(B, id)).toEqual([metas[1]!.id]);
      expect((await B.store.loadManifest(id)).cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'Owes Kell.' });
    });

    it('a scene the other device made, noted and trashed while this pass’s listing was older keeps its note on both devices', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.renamePlotLine(id, line.id, 'Debts'); // remote project.json changes before B lists: B merges
      await sync(A);
      await B.store.setCell(id, metas[0]!.id, line.id, 'Mine.');
      let sceneId = '';
      // B lists first; then A makes, notes and trashes a scene and pushes trash/S.md and project.json,
      // so B reads a project.json naming a scene its listing has no file for.
      B.provider.calls = 0;
      const ops: string[] = [];
      B.provider.hook = async (op) => {
        ops.push(op);
        if (B.provider.calls !== 2) return;
        const s = await A.store.createScene(id, null, 'Brief');
        sceneId = s.id;
        await A.store.setCell(id, s.id, line.id, 'Their note.');
        await A.store.setBeat(id, s.id, 'setup');
        await A.store.trash(id, s.id);
        await sync(A);
      };
      await sync(B);
      B.provider.hook = null;
      expect(ops[0]).toBe('list');
      expect(sceneId).not.toBe('');
      for (let i = 0; i < 2; i++) {
        await sync(A);
        await sync(B);
      }
      for (const d of [A, B]) {
        const m = await d.store.loadManifest(id);
        expect(m.cells[`${sceneId}:${line.id}`]).toBe('Their note.');
        expect(m.cells[`${metas[0]!.id}:${line.id}`]).toBe('Mine.');
        expect(m.beats).toEqual({ [sceneId]: 'setup' });
        expect(m.plotLines.map((p) => p.title)).toEqual(['Debts']);
      }
    });

    it('the sentences of a merge whose push then fails with an error that ends the pass still reach the writer', async () => {
      const { A, B, id, metas, sync } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.setCell(id, metas[0]!.id, line.id, 'From A.');
      await sync(A);
      await B.store.setCell(id, metas[0]!.id, line.id, 'From B.');
      B.provider.hook = (op, path) => {
        if (op === 'write' && path === 'project.json') B.provider.failNext(new Error('quota exceeded'));
      };
      const error = await sync(B).catch((e: unknown) => e);
      B.provider.hook = null;
      expect(error).toBeInstanceOf(Error);
      expect(clashesOf(error)).toEqual(['A note on the plot grid was changed on both devices. It now holds both versions.']);
      expect(clashesOf(new Error('plain'))).toEqual([]);
      expect(clashesOf('not an error')).toEqual([]);
    });

    it('says the trash sentence once when both the merge and the binder repair find it', async () => {
      const { A, B, id, metas, sync } = await twoDevices(3);
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, null, 2));
      await B.store.setCell(id, metas[0]!.id, line.id, 'Owes Kell.');
      await sync(A);
      const result = await sync(B);
      expect(result.clashes.filter((c) => c === trashedNote)).toHaveLength(1);
      expect(await binderScenes(B, id)).not.toContain(metas[0]!.id);
      expect((await B.store.loadManifest(id)).cells[`${metas[0]!.id}:${line.id}`]).toBe('Owes Kell.');
    });

    it('a scene moved here and trashed on the other device is said to be in the trash, and is', async () => {
      const { A, B, id, metas, sync } = await twoDevices(3);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await sync(A);
      await sync(B);
      await A.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, ch, 0));
      await B.store.trash(id, metas[0]!.id);
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toEqual(['A scene was moved on this device but moved to the trash on the other device. It is now in the book’s trash.']);
      expect(await binderScenes(A, id)).not.toContain(metas[0]!.id);
      const paths = (await A.store.listFiles(id)).map((f) => f.path);
      expect(paths).toContain(`trash/${metas[0]!.id}.md`);
      expect(paths).not.toContain(`manuscript/${metas[0]!.id}.md`);
    });

    it('a scene moved out of a section here while the section was removed on the other device is said to be in the trash', async () => {
      const { A, B, id, metas, sync } = await twoDevices(1);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      const sec = await A.store.createFolder(id, ch, 'Storm', 'section');
      await A.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, sec, 0));
      await sync(A);
      await sync(B);
      await A.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, ch, 0));
      await B.store.trash(id, sec);
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toContain('A scene in “Storm” was moved on this device but moved to the trash on the other device. It is now in the book’s trash.');
      expect(await binderScenes(A, id)).not.toContain(metas[0]!.id);
      expect((await A.store.listFiles(id)).map((f) => f.path)).toContain(`trash/${metas[0]!.id}.md`);
    });

    it('a scene trashed here and moved on the other device is said to be in the trash, and is', async () => {
      const { A, B, id, metas, sync } = await twoDevices(3);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await sync(A);
      await sync(B);
      await A.store.trash(id, metas[0]!.id);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[0]!.id, ch, 0));
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toEqual(['A scene was moved on the other device but moved to the trash on this device. It is now in the book’s trash.']);
      await sync(A);
      expect(await binderScenes(A, id)).not.toContain(metas[0]!.id);
      const paths = (await A.store.listFiles(id)).map((f) => f.path);
      expect(paths).toContain(`trash/${metas[0]!.id}.md`);
      expect(paths).not.toContain(`manuscript/${metas[0]!.id}.md`);
    });

    it('scenes reordered inside a chapter here while the other device trashed the chapter are said to be in the trash, once', async () => {
      const { A, B, id, metas, sync } = await twoDevices(2);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.updateBinder(id, (b) => moveNode(moveNode(b, metas[0]!.id, ch, 0), metas[1]!.id, ch, 1));
      await sync(A);
      await sync(B);
      await A.store.trash(id, ch);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[1]!.id, ch, 0));
      await sync(A);
      const result = await sync(B);
      expect(result.clashes).toEqual(['A scene in “One” was moved on this device but moved to the trash on the other device. It is now in the book’s trash.']);
      await sync(B);
      for (const m of metas) {
        expect(await binderScenes(B, id)).not.toContain(m.id);
        const paths = (await B.store.listFiles(id)).map((f) => f.path);
        expect(paths).toContain(`trash/${m.id}.md`);
        expect(paths).not.toContain(`manuscript/${m.id}.md`);
      }
    });

    it('a chapter trashed here while the other device reordered scenes inside it is said to have its scenes in the trash, once', async () => {
      const { A, B, id, metas, sync } = await twoDevices(2);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.updateBinder(id, (b) => moveNode(moveNode(b, metas[0]!.id, ch, 0), metas[1]!.id, ch, 1));
      await sync(A);
      await sync(B);
      await A.store.trash(id, ch);
      await B.store.updateBinder(id, (b) => moveNode(b, metas[1]!.id, ch, 0));
      await sync(B);
      const result = await sync(A);
      expect(result.clashes).toEqual(['A scene in “One” was moved on the other device but moved to the trash on this device. It is now in the book’s trash.']);
      await sync(A);
      for (const m of metas) {
        expect(await binderScenes(A, id)).not.toContain(m.id);
        const paths = (await A.store.listFiles(id)).map((f) => f.path);
        expect(paths).toContain(`trash/${m.id}.md`);
        expect(paths).not.toContain(`manuscript/${m.id}.md`);
      }
    });

    it('a merged project.json whose push failed is pushed on the next pass, not merged and reported again', async () => {
      const { A, B, id, metas, sync, remoteFiles } = await twoDevices();
      const line = await A.store.addPlotLine(id, 'Debt');
      await sync(A);
      await sync(B);
      await A.store.setCell(id, metas[0]!.id, line.id, 'From A.');
      await sync(A);
      await B.store.setCell(id, metas[0]!.id, line.id, 'From B.');
      failManifestWrites(B);
      const first = await sync(B);
      B.provider.hook = null;
      expect(first.clashes).toEqual(['A note on the plot grid was changed on both devices. It now holds both versions.']);
      const second = await sync(B);
      expect(second.clashes).toEqual([]);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).cells).toEqual({ [`${metas[0]!.id}:${line.id}`]: 'From B.\n\nFrom A.' });
    });
  });

  describe('labels', () => {
    it('a project.json from an older version that dropped the labels list does not take the labels away', async () => {
      const { A, B, id, sync, remoteFiles } = await twoDevices(1);
      const mine = await A.store.addLabel(id, 'Ask Sam', 'violet');
      await sync(A);
      await sync(B);
      expect((await B.store.loadManifest(id)).labels).toContainEqual(mine);
      // B runs an older version of the app: its manifest merge rebuilt project.json without `labels`.
      const m = await B.store.loadManifest(id);
      delete m.labels;
      await B.store.saveManifest(id, { ...m, title: 'Renamed on the old app' });
      await sync(B);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).labels).toBeUndefined();

      // A has no change of its own: it still keeps its labels and takes the rename.
      await sync(A);
      const a = await A.store.loadManifest(id);
      expect(a.title).toBe('Renamed on the old app');
      expect(a.labels).toContainEqual(mine);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).labels).toContainEqual(mine);
      await sync(B);
      expect((await B.store.loadManifest(id)).labels).toContainEqual(mine);
    });

    it('a project.json from an older version that dropped the beats and the chapter marks takes neither away', async () => {
      const { A, B, id, ref, sync, metas, remoteFiles } = await twoDevices(2);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.setBeat(id, metas[0]!.id, 'setup');
      await sync(A);
      await sync(B);
      // Set on A after B last synced: B's older version never sees them.
      await A.store.setBeat(id, metas[1]!.id, 'crisis');
      await A.store.setLabel(id, ch, 'rework', true);
      await A.store.setDone(id, ch, true);
      await A.store.setFolderLabelNote(id, ch, 'rework', 'why');
      await sync(A);
      // B runs an older version: it merges with its own copy of each folder and rebuilds project.json
      // from the keys it knows, so no labels, no beats and no marks on the chapter, and pushes a rename.
      const m = await B.store.loadManifest(id);
      const older: Record<string, unknown> = { ...m, title: 'Renamed on the old app' };
      delete older.labels;
      delete older.beats;
      older.binder = m.binder.map((n) => (n.id === ch && n.type === 'folder' ? { id: n.id, type: 'folder', title: n.title, level: n.level, children: n.children } : n));
      const remote = remoteFiles().get('project.json')!;
      await B.provider.write(ref, 'project.json', JSON.stringify(older, null, 2) + '\n', remote.revision);

      // A has no change of its own since: it keeps its beats and marks, and takes the rename.
      const result = await sync(A);
      expect(result.clashes).toEqual([]);
      for (const a of [await A.store.loadManifest(id), JSON.parse(remoteFiles().get('project.json')!.text)]) {
        expect(a.title).toBe('Renamed on the old app');
        expect(a.beats).toEqual({ [metas[0]!.id]: 'setup', [metas[1]!.id]: 'crisis' });
        expect(a.binder.find((n: BinderNode) => n.id === ch)).toMatchObject({ labels: ['rework'], done: true, labelNotes: { rework: 'why' } });
      }
    });

    it('in a book written before labels existed, a project.json from an older version that dropped the beats does not take them away', async () => {
      const backing: MemoryBacking = new Map();
      const [A, B] = [await device(backing), await device(backing)];
      const m0 = await A.store.createProject('The Salt Road', 'novel');
      const id = m0.id;
      delete m0.labels;
      await A.store.saveManifest(id, m0);
      const scene = await A.store.createScene(id, null, 'Scene 1');
      const ref = (await linkProject(A.store, A.provider, id)).ref;
      await openRemoteProject(B.store, B.provider, ref);
      const sync = (d: Device) => syncOnce(d.store, d.provider, id);
      const remoteFiles = () => backing.get(ref.id)!.files;
      const metas = [scene];
      await A.store.setBeat(id, metas[0]!.id, 'setup');
      await sync(A);
      await sync(B);
      const older: Record<string, unknown> = { ...(await B.store.loadManifest(id)), title: 'Renamed on the old app' };
      delete older.beats;
      await B.provider.write(ref, 'project.json', JSON.stringify(older, null, 2) + '\n', remoteFiles().get('project.json')!.revision);
      expect((await sync(A)).clashes).toEqual([]);
      const a = await A.store.loadManifest(id);
      expect(a.title).toBe('Renamed on the old app');
      expect(a.beats).toEqual({ [metas[0]!.id]: 'setup' });
      expect('labels' in a).toBe(false);
      expect(JSON.parse(remoteFiles().get('project.json')!.text).beats).toEqual({ [metas[0]!.id]: 'setup' });
    });

    it('every beat cleared and a chapter unmarked on a device of this version still reach the other device', async () => {
      const { A, B, id, sync, metas } = await twoDevices(1);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await A.store.setBeat(id, metas[0]!.id, 'setup');
      await A.store.setLabel(id, ch, 'rework', true);
      await A.store.setDone(id, ch, true);
      await sync(A);
      await sync(B);
      await B.store.setBeat(id, metas[0]!.id, null);
      await B.store.setLabel(id, ch, 'rework', false);
      await B.store.setDone(id, ch, false);
      await sync(B);
      await sync(A);
      const a = await A.store.loadManifest(id);
      expect(a.beats).toEqual({});
      expect(Object.keys(a.binder.find((n) => n.id === ch)!).sort()).toEqual(['children', 'id', 'level', 'title', 'type']);
    });

    it('a scene marked differently on each device, with the same text, merges its marks without a conflict', async () => {
      const { A, B, id, sync, metas, remoteFiles } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setLabel(id, scene, 'rework', true);
      await B.store.setLabel(id, scene, 'needs-review', true);
      await B.store.setDone(id, scene, true);
      await sync(A);
      const r = await sync(B);
      expect(r.conflicts).toBe(0);
      expect(r.clashes).toEqual(['A scene’s marks were changed on both devices. Labels from both are kept, and it is complete if either device marked it.']);
      await sync(A);
      for (const d of [A, B]) {
        expect(await d.store.listConflicts(id)).toEqual([]);
        const { meta, body: text } = await d.store.readScene(id, scene);
        expect(meta.labels).toEqual(['needs-review', 'rework']);
        expect(meta.done).toBe(true);
        expect(text).toBe('Opening words of scene 1.');
      }
      expect(sorted(await A.store.listFiles(id))).toEqual(sorted(await B.store.listFiles(id)));
      expect(remoteFiles().get(`manuscript/${scene}.md`)!.text).toBe((await A.store.listFiles(id)).find((f) => f.path === `manuscript/${scene}.md`)!.text);
    });

    it('a mark on one device and a text edit of the same scene on the other still go to the conflict screen', async () => {
      const { A, B, id, sync, metas } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setDone(id, scene, true);
      const { meta } = await B.store.readScene(id, scene);
      await B.store.writeScene(id, meta, 'Other words.');
      await sync(A);
      expect((await sync(B)).conflicts).toBe(1);
    });

    it('a scene made a note page on one device and marked on the other is a conflict, not a marks merge', async () => {
      const { A, B, id, sync, metas } = await twoDevices(1);
      const scene = metas[0]!.id;
      await A.store.setDone(id, scene, true);
      const { meta, body: text } = await B.store.readScene(id, scene);
      await B.store.writeScene(id, { ...meta, page: 'note' }, text);
      await sync(A);
      expect((await sync(B)).conflicts).toBe(1);
    });

    it('a label put on a chapter on one device and the chapter renamed on the other both land', async () => {
      const { A, B, id, sync } = await twoDevices(1);
      const ch = await A.store.createFolder(id, null, 'One', 'chapter');
      await sync(A);
      await sync(B);
      await A.store.setLabel(id, ch, 'rework', true);
      await A.store.setDone(id, ch, true);
      await B.store.updateBinder(id, (b) => b.map((n) => (n.id === ch && n.type === 'folder' ? { ...n, title: 'First' } : n)));
      await sync(A);
      await sync(B);
      await sync(A);
      for (const d of [A, B]) {
        expect((await d.store.loadManifest(id)).binder.find((n) => n.id === ch)).toMatchObject({ title: 'First', labels: ['rework'], done: true });
      }
    });
  });
});
