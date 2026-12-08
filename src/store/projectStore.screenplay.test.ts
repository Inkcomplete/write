import { describe, it, expect } from 'vitest';
import { takeUnkept } from '../testing/keepGuard';
import { ProjectStore, NotFoundError } from './projectStore';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { sceneIds } from '../project/binder';
import type { SceneMeta } from '../project/types';
import { DETAIL_KEYS } from '../project/details';

/** Settles a conflict as the writer would, after being shown its current versions. */
async function resolve(store: ProjectStore, projectId: string, path: string, choice: 'local' | 'remote' | 'both') {
  const c = (await store.listConflicts(projectId)).find((x) => x.path === path)!;
  return store.resolveConflict(projectId, path, choice, { localText: c.localText, remoteRev: c.remoteRev });
}

let n = 0;
async function fresh() {
  const store = new ProjectStore(`screenplay-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('Harbour Lights', 'screenplay');
  return { store, id: m.id };
}

const SCRIPT = 'INT. HARBOUR OFFICE - NIGHT\n\nMARA\n(quietly)\nThe boats are late.\n\n> CUT TO:\n';
const paths = async (store: ProjectStore, id: string) => (await store.filePaths(id)).sort();
const fountain = (id: string) => `manuscript/${id}.fountain`;

describe('ProjectStore with a screenplay', () => {
  it('createProject writes format 2; createScene writes manuscript/<id>.fountain', async () => {
    const { store, id } = await fresh();
    expect((await store.loadManifest(id)).formatVersion).toBe(2);
    const s = await store.createScene(id, null, '');
    expect(await paths(store, id)).toEqual([fountain(s.id), 'project.json']);
    const note = await store.createScene(id, null, 'Untitled note', 'note');
    expect(await paths(store, id)).toContain(fountain(note.id));
  });

  it('readScene, writeScene and sceneIndex work on a .fountain scene, and the body is kept byte for byte', async () => {
    const { store, id } = await fresh();
    const s = await store.createScene(id, null, '');
    await store.writeScene(id, { ...s, synopsis: 'The boats' }, SCRIPT);
    const read = await store.readScene(id, s.id);
    expect(read.body).toBe(SCRIPT);
    expect(read.ext).toBe('fountain');
    expect(read.meta.synopsis).toBe('The boats');
    expect((await store.db.files.get([id, fountain(s.id)]))!.text).toBe(serializeSceneFile(read.meta, SCRIPT));
    expect(await paths(store, id)).toEqual([fountain(s.id), 'project.json']);
    expect(await store.sceneIndex(id)).toEqual([expect.objectContaining({ id: s.id, synopsis: 'The boats', ext: 'fountain' })]);
  });

  it('a novel scene reads as .md and its index row says so', async () => {
    const store = new ProjectStore(`novel-${Date.now()}-${n++}`);
    await store.open();
    const m = await store.createProject('Book', 'novel');
    const s = await store.createScene(m.id, null, 'One');
    expect((await store.readScene(m.id, s.id)).ext).toBe('md');
    expect((await store.sceneIndex(m.id))[0]!.ext).toBe('md');
  });

  it('labels, complete marks, note page kind and sync state work on a .fountain scene', async () => {
    const { store, id } = await fresh();
    const s = await store.createScene(id, null, '');
    await store.writeScene(id, s, SCRIPT);
    expect(await store.setLabel(id, s.id, 'rework', true)).toBe(true);
    expect(await store.setDone(id, s.id, true)).toBe(true);
    expect(await store.setPageKind(id, s.id, 'note')).toBe(true);
    const { meta, body } = await store.readScene(id, s.id);
    expect(meta).toMatchObject({ labels: ['rework'], done: true, page: 'note' });
    expect(body).toBe(SCRIPT);
    expect(await paths(store, id)).toEqual([fountain(s.id), 'project.json']);
    await store.markPushed(id, fountain(s.id), (await store.db.files.get([id, fountain(s.id)]))!.localRev, 'r9', 'x');
    expect(await store.sceneSyncState(id, s.id)).toBe('r9\u0000');
  });

  it('trash moves the scene to trash/<id>.fountain and leaves a tombstone for the .fountain path', async () => {
    const { store, id } = await fresh();
    const s = await store.createScene(id, null, '');
    await store.writeScene(id, s, SCRIPT);
    await store.markPushed(id, fountain(s.id), (await store.db.files.get([id, fountain(s.id)]))!.localRev, 'r1', 'x');
    await store.trash(id, s.id);
    expect(await paths(store, id)).toEqual(['project.json', `trash/${s.id}.fountain`]);
    expect(parseSceneFile((await store.db.files.get([id, `trash/${s.id}.fountain`]))!.text).body).toBe(SCRIPT);
    expect((await store.syncSnapshot(id)).tombstones).toEqual([{ path: fountain(s.id), remoteRev: 'r1' }]);
    expect(await store.sceneIndex(id)).toEqual([]);
    await expect(store.readScene(id, s.id)).rejects.toBeInstanceOf(NotFoundError);
    // A late save cannot bring it back.
    await expect(store.writeScene(id, s, 'late')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('trashing again keeps the earlier trash copy as another .fountain entry', async () => {
    const { store, id } = await fresh();
    const s = await store.createScene(id, null, '');
    await store.writeScene(id, s, 'First words.\n');
    await store.trash(id, s.id);
    await store.writeRawFile(id, fountain(s.id), serializeSceneFile(s, 'Second words.\n'));
    await store.updateBinder(id, (b) => [...b, { id: s.id, type: 'scene' }]);
    await store.trash(id, s.id);
    const trash = (await store.listFiles(id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.every((f) => f.path.endsWith('.fountain'))).toBe(true);
    expect(trash.map((f) => parseSceneFile(f.text).body).sort()).toEqual(['First words.\n', 'Second words.\n']);
  });

  it('keepTrashCopy keeps the extension it is given', async () => {
    const { store, id } = await fresh();
    const meta: SceneMeta = { id: 'abc', title: 'Kept', synopsis: '', status: 'to-write', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
    await store.keepTrashCopy(id, serializeSceneFile(meta, SCRIPT), 'this device', 'fountain');
    const [copy] = (await store.listFiles(id)).filter((f) => f.path.startsWith('trash/'));
    expect(copy!.path).toMatch(/^trash\/[a-z0-9]+\.fountain$/);
    expect(parseSceneFile(copy!.text).body).toBe(SCRIPT);
  });

  it('a pulled .fountain scene is indexed; a remote delete takes it out', async () => {
    const { store, id } = await fresh();
    const meta: SceneMeta = { id: 'pulledpulled', title: 'Pulled', synopsis: '', status: 'outline', pov: '', place: '', wordTarget: null, updated: '', facts: [], factsEdited: [] };
    expect(await store.applyPull(id, fountain(meta.id), serializeSceneFile(meta, SCRIPT), 'r1', null)).toBe(true);
    expect(await store.sceneIndex(id)).toEqual([expect.objectContaining({ id: meta.id, status: 'outline', ext: 'fountain' })]);
    expect(await store.reconcileBinder(id, { add: () => true, prune: () => true })).toBe(true);
    expect(sceneIds((await store.loadManifest(id)).binder)).toEqual([meta.id]);
    const row = (await store.db.files.get([id, fountain(meta.id)]))!;
    expect(await store.applyRemoteDelete(id, fountain(meta.id), row.localRev)).toBe(true);
    expect(await store.sceneIndex(id)).toEqual([]);
    // With the file gone, the binder entry is pruned (when sync says so).
    expect(await store.reconcileBinder(id, { add: () => true, prune: () => true })).toBe(true);
    expect((await store.loadManifest(id)).binder).toEqual([]);
  });

  it('a conflict on a .fountain scene: Keep both adds a second .fountain scene; the replaced side goes to the trash as .fountain', async () => {
    const { store, id } = await fresh();
    const s = await store.createScene(id, null, 'One');
    await store.writeScene(id, s, 'Local.\n');
    await store.recordConflict(id, fountain(s.id), serializeSceneFile({ ...s, title: 'One' }, 'Remote.\n'), 'r2');
    expect(await resolve(store, id, fountain(s.id), 'both')).toBe('resolved');
    const files = await paths(store, id);
    const scenes = files.filter((p) => p.startsWith('manuscript/'));
    expect(scenes).toHaveLength(2);
    expect(scenes.every((p) => p.endsWith('.fountain'))).toBe(true);
    const copy = scenes.find((p) => p !== fountain(s.id))!;
    expect(parseSceneFile((await store.db.files.get([id, copy]))!.text)).toMatchObject({ body: 'Remote.\n', meta: { title: 'One (other device)' } });

    await store.recordConflict(id, fountain(s.id), serializeSceneFile(s, 'Remote again.\n'), 'r3');
    expect(await resolve(store, id, fountain(s.id), 'remote')).toBe('resolved');
    expect((await store.readScene(id, s.id)).body).toBe('Remote again.\n');
    const trash = (await store.listFiles(id)).filter((f) => f.path.startsWith('trash/'));
    expect(trash.map((f) => [f.path.endsWith('.fountain'), parseSceneFile(f.text).body])).toEqual([[true, 'Local.\n']]);
  });

  it('a .fountain scene trashed here and edited elsewhere is restored at its .fountain path', async () => {
    const { store, id } = await fresh();
    const s = await store.createScene(id, null, 'One');
    await store.trash(id, s.id);
    expect(await store.restoreScene(id, fountain(s.id), serializeSceneFile(s, 'Edited elsewhere.\n'), 'r5')).toBe(true);
    expect((await store.readScene(id, s.id)).body).toBe('Edited elsewhere.\n');
    expect(sceneIds((await store.loadManifest(id)).binder)).toEqual([s.id]);
  });

  describe('a book holding both x.md and x.fountain (preflight F22: corrupt, nothing deleted)', () => {
    async function twins(kind: 'novel' | 'screenplay') {
      const store = new ProjectStore(`twins-${Date.now()}-${n++}`);
      await store.open();
      const m = await store.createProject('Twins', kind);
      const s = await store.createScene(m.id, null, 'Kind’s own');
      const own = kind === 'screenplay' ? fountain(s.id) : `manuscript/${s.id}.md`;
      const other = kind === 'screenplay' ? `manuscript/${s.id}.md` : fountain(s.id);
      await store.writeRawFile(m.id, other, serializeSceneFile({ ...s, title: 'Other' }, 'Other text.\n'));
      await store.writeScene(m.id, s, 'Own text.\n');
      return { store, id: m.id, s, own, other };
    }

    for (const kind of ['novel', 'screenplay'] as const) {
      it(`in a ${kind}, isSceneFile names the scene's own file, and the other extension only when the own file is missing`, async () => {
        const { store, id, own, other } = await twins(kind);
        expect(await store.isSceneFile(id, own)).toBe(true);
        expect(await store.isSceneFile(id, other)).toBe(false);
        expect(await store.isSceneFile(id, 'project.json')).toBe(true);
        await store.db.files.delete([id, own]);
        takeUnkept(); // the test takes the file away itself, as no code path does
        expect(await store.isSceneFile(id, other)).toBe(true);
        expect(await store.isSceneFile(id, own)).toBe(true);
      });

      it(`in a ${kind}, the file of the book’s kind is the one opened, written, indexed and trashed; the other is never touched`, async () => {
        const { store, id, s, own, other } = await twins(kind);
        const otherText = (await store.db.files.get([id, other]))!.text;
        const read = await store.readScene(id, s.id);
        expect(read.body).toBe('Own text.\n');
        expect((await store.sceneIndex(id))[0]).toMatchObject({ title: 'Kind’s own' });
        await store.writeScene(id, read.meta, 'Own text, again.\n');
        expect(parseSceneFile((await store.db.files.get([id, own]))!.text).body).toBe('Own text, again.\n');
        await store.trash(id, s.id);
        expect((await store.db.files.get([id, other]))!.text).toBe(otherText);
        expect(await store.db.files.get([id, own])).toBeUndefined();
      });
    }
  });
});

describe('setAuthor', () => {
  it('writes the trimmed author for a screenplay and removes the key when it is empty', async () => {
    const { store, id } = await fresh();
    expect(await store.setAuthor(id, '  Mara Quill ')).toBe(true);
    expect((await store.loadManifest(id)).author).toBe('Mara Quill');
    expect(await store.setAuthor(id, 'Mara Quill')).toBe(false);
    expect(await store.setAuthor(id, '   ')).toBe(true);
    expect(Object.hasOwn(await store.loadManifest(id), 'author')).toBe(false);
  });

  it('never writes an author into a novel', async () => {
    const store = new ProjectStore(`novel-author-${Date.now()}-${n++}`);
    await store.open();
    const m = await store.createProject('Book', 'novel');
    expect(await store.setAuthor(m.id, 'Someone')).toBe(false);
    expect(Object.hasOwn(await store.loadManifest(m.id), 'author')).toBe(false);
  });
});

// Step 9 (preflight F1, constraint 8): book details are a novel's. A screenplay's file, and its author, are as before.
describe('book details leave a screenplay alone', () => {
  const file = async (store: ProjectStore, id: string) => (await store.db.files.get([id, 'project.json']))!;

  it('project.json of a screenplay with an author is, byte for byte, what it was before step 9', async () => {
    const { store, id } = await fresh();
    await store.setAuthor(id, 'Mara Quill');
    expect((await file(store, id)).text).toBe(
      [
        '{',
        '  "formatVersion": 2,',
        `  "id": "${id}",`,
        '  "title": "Harbour Lights",',
        '  "kind": "screenplay",',
        '  "binder": [],',
        '  "plotLines": [],',
        '  "cells": {},',
        '  "beatTemplate": null,',
        '  "labels": [',
        '    {',
        '      "id": "needs-review",',
        '      "title": "Needs review",',
        '      "colour": "amber"',
        '    },',
        '    {',
        '      "id": "rework",',
        '      "title": "Rework",',
        '      "colour": "red"',
        '    },',
        '    {',
        '      "id": "sent-for-proofreading",',
        '      "title": "Sent for proofreading",',
        '      "colour": "blue"',
        '    }',
        '  ],',
        '  "author": "Mara Quill"',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('setDetail and setTitle write nothing into a screenplay', async () => {
    const { store, id } = await fresh();
    await store.setAuthor(id, 'Mara Quill');
    const before = await file(store, id);
    for (const key of DETAIL_KEYS) expect(await store.setDetail(id, key, key === 'language' ? 'sv' : 'Someone')).toBe(false);
    expect(await store.setTitle(id, 'Another Title')).toBe(false);
    expect(await file(store, id)).toEqual(before);
    expect((await store.loadManifest(id)).author).toBe('Mara Quill');
    expect((await store.listProjects())[0]!.title).toBe('Harbour Lights');
  });

  it('setAuthor keeps a hand-written `details` as it is, and never reads it', async () => {
    const { store, id } = await fresh();
    const m = await store.loadManifest(id);
    await store.saveManifest(id, { ...m, details: { author: 'Someone Else' } });
    expect(await store.setAuthor(id, 'Mara Quill')).toBe(true);
    expect(await store.loadManifest(id)).toMatchObject({ author: 'Mara Quill', details: { author: 'Someone Else' } });
  });
});
