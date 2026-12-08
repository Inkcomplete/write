// Step 8, Task 2: what a sync pass replaces or removes on this device is kept as a version first
// (constraint 1), history stays on the device (constraint 5), and a history that cannot be written
// never stops a pass (constraint 3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef } from '../storage/types';
import type { KeepReason } from '../history/historyDb';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { exportZip } from '../io/zip';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { takeUnkept } from '../testing/keepGuard';

const MANIFEST = 'project.json';
const scenePath = (id: string) => `manuscript/${id}.md`;

/** A MemoryProvider that remembers every text it was asked to write. */
class Recording extends MemoryProvider {
  written: string[] = [];
  override async write(project: ProjectRef, path: string, text: string, ifRevision: string | null) {
    this.written.push(`${path}\n${text}`);
    return super.write(project, path, text, ifRevision);
  }
}

interface Device {
  store: ProjectStore;
  provider: Recording;
}

let n = 0;
async function device(backing: MemoryBacking): Promise<Device> {
  const store = new ProjectStore(`history-sync-${Date.now()}-${n++}`);
  await store.open();
  return { store, provider: new Recording(backing) };
}

/** Device A with a linked novel of two scenes; B, and C when asked, have opened it. */
async function devices(count: 2 | 3 = 2) {
  const backing: MemoryBacking = new Map();
  const A = await device(backing);
  const m = await A.store.createProject('The Salt Road', 'novel');
  const metas = [
    await A.store.createScene(m.id, null, 'One', 'text', 'Opening words of scene 1.'),
    await A.store.createScene(m.id, null, 'Two', 'text', 'Opening words of scene 2.'),
  ];
  const { ref } = await linkProject(A.store, A.provider, m.id);
  const B = await device(backing);
  await openRemoteProject(B.store, B.provider, ref);
  const C = await device(backing);
  if (count === 3) await openRemoteProject(C.store, C.provider, ref);
  const sync = (d: Device) => syncOnce(d.store, d.provider, m.id);
  const remote = () => backing.get(ref.id)!.files;
  return { A, B, C, id: m.id, ref, metas, sync, remote, backing };
}

/** The versions of an item on a device, oldest first: reason and body. */
async function kept(d: Device, id: string, itemId: string): Promise<[KeepReason, string][]> {
  const list = (await d.store.history.listVersions(id, itemId)).reverse();
  return Promise.all(list.map(async (v) => [v.reason, parseSceneFile((await d.store.history.readVersion(v.id))!.text).body] as [KeepReason, string]));
}
const body = async (d: Device, id: string, sceneId: string) => (await d.store.readScene(id, sceneId)).body;

afterEach(() => vi.restoreAllMocks());

describe('a pass keeps what it replaces', () => {
  it('a pull over a clean scene keeps the text that was there, as “pull”', async () => {
    const { A, B, id, metas, sync } = await devices();
    const X = metas[0]!;
    await A.store.writeScene(id, X, 'A wrote this.');
    await sync(A);
    await sync(B);
    expect(await body(B, id, X.id)).toBe('A wrote this.');
    expect(await kept(B, id, X.id)).toEqual([['pull', 'Opening words of scene 1.']]);
    // The scene that did not change kept nothing; nor did opening the book from the storage.
    expect(await kept(B, id, metas[1]!.id)).toEqual([]);
  });

  it('the known limit of step 2: a file removed by hand, a stale device pushing first, a clean device pulling over newer text', async () => {
    const { A, B, C, id, metas, sync, remote } = await devices(3);
    const X = metas[0]!;
    const path = scenePath(X.id);
    // B writes newer text; A takes it. C never syncs meanwhile: it still holds the first text.
    await B.store.writeScene(id, X, 'The newer text, written on B.');
    await sync(B);
    await sync(A);
    expect(await body(A, id, X.id)).toBe('The newer text, written on B.');
    // The file is removed by hand in the storage; the stale device pushes first.
    remote().delete(path);
    await sync(C);
    expect(remote().get(path)!.text).toContain('Opening words of scene 1.');
    // A, clean, pulls the older text over the newer one…
    await sync(A);
    expect(await body(A, id, X.id)).toBe('Opening words of scene 1.');
    // …and now the newer text is in A's history, as changes that arrived from another device.
    expect((await kept(A, id, X.id)).at(-1)).toEqual(['pull', 'The newer text, written on B.']);
    // B wrote it within ten minutes of a version: its own copy goes the same way at its next pass.
    await sync(B);
    expect((await kept(B, id, X.id)).at(-1)).toEqual(['pull', 'The newer text, written on B.']);
    // From History, A brings it back, and it syncs like any edit.
    const version = (await A.store.history.listVersions(id, X.id))[0]!;
    expect(await A.store.restoreVersion(id, version.id)).toMatchObject({ changed: true });
    await sync(A);
    await sync(B);
    await sync(C);
    for (const d of [A, B, C]) expect(await body(d, id, X.id)).toBe('The newer text, written on B.');
  });

  it('a scene trashed on another device is kept, as “remote-delete”, before its file is removed here', async () => {
    const { A, B, id, metas, sync } = await devices();
    const X = metas[0]!;
    await A.store.trash(id, X.id);
    await sync(A);
    await sync(B);
    expect((await B.store.filePaths(id)).sort()).toEqual([scenePath(metas[1]!.id), MANIFEST, `trash/${X.id}.md`].sort());
    expect(await kept(B, id, X.id)).toEqual([['remote-delete', 'Opening words of scene 1.']]);
    // The file is in this device's trash, so it is not listed as removed from the trash elsewhere.
    expect(await B.store.history.listRemoved(id, new Set([X.id]))).toEqual([]);
  });

  it('“Keep other device” in a conflict keeps this device’s text, as “conflict”; “Keep this device” keeps nothing', async () => {
    const { A, B, id, metas, sync } = await devices();
    const [X, Y] = metas as [(typeof metas)[0], (typeof metas)[0]];
    await A.store.writeScene(id, X, 'A on X.');
    await A.store.writeScene(id, Y, 'A on Y.');
    await B.store.writeScene(id, X, 'B on X.');
    await B.store.writeScene(id, Y, 'B on Y.');
    await sync(A);
    expect(await sync(B)).toMatchObject({ conflicts: 2 });
    const before = { x: await kept(B, id, X.id), y: await kept(B, id, Y.id) };
    for (const [scene, choice] of [[X, 'remote'], [Y, 'local']] as const) {
      const c = (await B.store.listConflicts(id)).find((x) => x.path === scenePath(scene.id))!;
      await B.store.resolveConflict(id, c.path, choice, { localText: c.localText, remoteRev: c.remoteRev });
    }
    expect(await body(B, id, X.id)).toBe('A on X.');
    expect(await kept(B, id, X.id)).toEqual([...before.x, ['conflict', 'B on X.']]);
    expect(await kept(B, id, Y.id)).toEqual(before.y);
  });

  it('project.json is kept before a pulled list replaces it and before a merge, at most once an hour', async () => {
    const { A, B, id, sync } = await devices();
    const before = (await B.store.db.files.get([id, MANIFEST]))!.text;
    await A.store.createScene(id, null, 'Three');
    await sync(A);
    await sync(B); // B is clean: the pulled list replaces its own
    let versions = await B.store.history.listVersions(id, MANIFEST);
    expect(versions.map((v) => v.reason)).toEqual(['pull']);
    expect((await B.store.history.readVersion(versions[0]!.id))!.text).toBe(before);

    // Both change the list: a merge. A kept none yet, so it keeps one; B kept one this hour.
    await A.store.createScene(id, null, 'Four');
    await B.store.createScene(id, null, 'Five');
    await sync(B);
    const mine = (await A.store.db.files.get([id, MANIFEST]))!.text;
    await sync(A);
    versions = await A.store.history.listVersions(id, MANIFEST);
    expect(versions.map((v) => v.reason)).toEqual(['pull']);
    expect((await A.store.history.readVersion(versions[0]!.id))!.text).toBe(mine);
    await sync(B);
    expect(await B.store.history.listVersions(id, MANIFEST)).toHaveLength(1);
  });
});

describe('history stays on the device (constraint 5)', () => {
  it('opening a book from the storage clears earlier versions left under its id, as it clears pictures', async () => {
    const { id, ref, metas, backing } = await devices();
    const fresh = await device(backing);
    // Left behind by a delete that could not reach the history database.
    await fresh.store.history.keep(id, scenePath(metas[0]!.id), serializeSceneFile(metas[0]!, 'A leftover.'), 'writing', 'One');
    await fresh.store.history.db.trashed.put({ projectId: id, path: 'trash/abcdefabcdef.md', at: new Date().toISOString(), parentId: null, afterId: null });
    await openRemoteProject(fresh.store, fresh.provider, ref);
    expect((await fresh.store.history.historySize(id)).versions).toBe(0);
    expect(await fresh.store.history.db.trashed.count()).toBe(0);
    expect(await fresh.store.history.db.texts.count()).toBe(0);
    expect(await body(fresh, id, metas[0]!.id)).toBe('Opening words of scene 1.');
  });

  it('opening a book from the storage goes ahead when the history database is out of reach', async () => {
    const { ref, id, metas, backing } = await devices();
    const fresh = await device(backing);
    const broken = new Proxy(
      {},
      {
        get() {
          throw new Error('The history database cannot be opened');
        },
      },
    );
    Object.defineProperty(fresh.store.history, 'db', { value: broken });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await openRemoteProject(fresh.store, fresh.provider, ref)).toBe(id);
    expect(await body(fresh, id, metas[0]!.id)).toBe('Opening words of scene 1.');
    expect(error).toHaveBeenCalled();
  });

  it('a text only history holds is in no storage write, no file in the storage, and no zip, after full passes on both devices', async () => {
    const { A, B, id, metas, sync, remote, backing } = await devices();
    const X = metas[0]!;
    const secret = 'A sentence only history holds.';
    // The sentence was in the scene on both devices, before the book was linked again from scratch
    // on neither: here it is written and replaced while A is not syncing, so it never left A.
    await A.store.writeScene(id, X, secret);
    await A.store.writeScene(id, X, 'What the scene says now.', { keep: 'restore' });
    expect(await kept(A, id, X.id)).toContainEqual(['restore', secret]);
    await A.store.history.markVersion((await A.store.history.listVersions(id, X.id))[0]!.id, true);
    A.provider.written = [];
    for (let i = 0; i < 3; i++) {
      await sync(A);
      await sync(B);
    }
    expect(A.provider.written.length).toBeGreaterThan(0);
    expect(A.provider.written.join('\n')).not.toContain(secret);
    for (const project of backing.values()) for (const [, file] of project.files) expect(file.text ?? '').not.toContain(secret);
    expect([...remote().keys()].some((path) => /history/i.test(path))).toBe(false);
    // B never saw it: not in its files, not in its history.
    expect(JSON.stringify(await B.store.listFiles(id))).not.toContain(secret);
    expect(await kept(B, id, X.id)).not.toContainEqual(expect.arrayContaining([secret]));
    // The zip of the book holds its files only.
    const zip = unzipSync(await exportZip(A.store, id));
    for (const [name, bytes] of Object.entries(zip)) {
      expect(name).not.toMatch(/history/i);
      expect(strFromU8(bytes)).not.toContain(secret);
    }
    // And the main database of the device holds it nowhere.
    for (const table of A.store.db.tables) expect(JSON.stringify(await table.toArray())).not.toContain(secret);
  });
});

describe('a history that cannot be written never stops a pass (constraint 3)', () => {
  it('pulls, removals and merges go ahead with the history database out of reach', async () => {
    const { A, B, id, metas, sync } = await devices();
    const [X, Y] = metas as [(typeof metas)[0], (typeof metas)[0]];
    const broken = new Proxy(
      {},
      {
        get() {
          throw new Error('The history database cannot be opened');
        },
      },
    );
    Object.defineProperty(B.store.history, 'db', { value: broken });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await A.store.writeScene(id, X, 'A wrote this.');
    await A.store.trash(id, Y.id);
    await A.store.createScene(id, null, 'Three');
    await B.store.createScene(id, null, 'Four');
    await sync(A);
    expect(await sync(B)).toMatchObject({ outcome: 'ok' });
    await sync(A);
    await sync(B);
    expect(await body(B, id, X.id)).toBe('A wrote this.');
    expect(await B.store.filePaths(id)).not.toContain(scenePath(Y.id));
    expect((await B.store.loadManifest(id)).binder).toHaveLength(3);
    expect(error).toHaveBeenCalled();
    takeUnkept(); // nothing could be kept: that is what this test is about
  });
});
