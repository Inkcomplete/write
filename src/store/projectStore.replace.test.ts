// The store's part of find and replace (step 8, T5; preflight F43, F44): reading the texts with
// their revisions, and writing a replaced text only over the row the find read, after its text was
// kept as a version, under the card as it is now.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from './projectStore';
import { useHistoryNotice } from '../history/notice';
import { biblePath, scenePath } from '../project/paths';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile } from '../project/bibleFile';
import { newId } from '../project/ids';

let n = 0;
async function book() {
  const store = new ProjectStore(`replace-store-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const s = await store.createScene(m.id, null, 'Low water', 'text', 'Mara waited.');
  await store.writeScene(m.id, { ...s, synopsis: 'She waits.' }, 'Mara waited.');
  const path = scenePath('novel', s.id);
  const row = (p: string = path) => store.db.files.get([m.id, p]);
  const versions = async (itemId: string = s.id) =>
    Promise.all(
      (await store.history.listVersions(m.id, itemId)).reverse().map(async (v) => [v.reason, parseSceneFile((await store.history.readVersion(v.id))!.text).body]),
    );
  return { store, id: m.id, s, path, row, versions };
}

afterEach(() => {
  vi.restoreAllMocks();
  useHistoryNotice.setState({ notice: null, dismissed: false });
});

describe('searchFiles and readItem', () => {
  it('give the text files of scenes, note pages and entries with their revisions; never the trash, notes or project.json', async () => {
    const { store, id, s, path, row } = await book();
    const gone = await store.createScene(id, null, 'Gone', 'text', 'Mara left.');
    await store.trash(id, gone.id);
    const entry = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, entry, 'A pilot.');
    const nid = newId();
    await store.addNoteEvent(id, { id: nid, kind: 'note', note: nid, target: null, on: '', source: 'writer', at: new Date().toISOString(), text: 'Mara?' });
    await store.recordConflict(id, path, serializeSceneFile(s, 'Theirs.'), 'r9');
    const files = await store.searchFiles(id);
    expect(files.map((f) => f.path).sort()).toEqual([biblePath(entry.id), path].sort());
    const scene = files.find((f) => f.path === path)!;
    expect(scene).toMatchObject({ localRev: (await row())!.localRev, conflict: true, text: (await row())!.text });
    expect(files.find((f) => f.path !== path)!.conflict).toBe(false);
    expect(await store.readItem(id, s.id)).toMatchObject({ path, localRev: (await row())!.localRev });
    expect(await store.readItem(id, entry.id)).toMatchObject({ path: biblePath(entry.id) });
    expect(await store.readItem(id, gone.id)).toBeNull();
  });
});

describe('replaceBody', () => {
  it('keeps the stored text first, then writes the body under the card as it is now', async () => {
    const { store, id, s, path, row, versions } = await book();
    const before = (await row())!;
    const done = await store.replaceBody(id, path, before.localRev, 'Nell waited.', 'replace');
    expect(done.status).toBe('written');
    if (done.status !== 'written') return;
    const after = (await row())!;
    expect(after.text).toBe(done.text);
    expect(after.localRev).toBe(before.localRev + 1);
    expect(after.dirty).toBe(true);
    const { meta, body } = parseSceneFile(after.text);
    expect(body).toBe('Nell waited.');
    expect(meta).toMatchObject({ title: 'Low water', synopsis: 'She waits.', id: s.id });
    expect((await versions()).at(-1)).toEqual(['replace', 'Mara waited.']);
    const version = await store.history.readVersion(done.versionId!);
    expect(version!.text).toBe(before.text);
  });

  it('an entry: the same, under its card', async () => {
    const { store, id } = await book();
    const entry = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, { ...entry, aliases: ['M'] }, 'Mara is a pilot.');
    const r = (await store.db.files.get([id, biblePath(entry.id)]))!;
    const done = await store.replaceBody(id, r.path, r.localRev, 'Nell is a pilot.', 'replace');
    expect(done.status).toBe('written');
    const { meta, body } = parseBibleFile((await store.db.files.get([id, biblePath(entry.id)]))!.text);
    expect(body).toBe('Nell is a pilot.');
    expect(meta).toMatchObject({ title: 'Mara', aliases: ['M'] });
  });

  it('writes nothing and keeps nothing when the row is not the one the find read', async () => {
    const { store, id, s, path, row, versions } = await book();
    const seen = (await row())!;
    await store.writeScene(id, s, 'Mara waited. Typed.');
    const kept = (await versions()).length;
    expect(await store.replaceBody(id, path, seen.localRev, 'Nell waited.', 'replace')).toEqual({ status: 'changed' });
    expect(parseSceneFile((await row())!.text).body).toBe('Mara waited. Typed.');
    expect((await versions()).length).toBe(kept);
  });

  it('writes nothing when the row moves on between the keep and the write (F1): the other write stands', async () => {
    const { store, id, s, path, row } = await book();
    const seen = (await row())!;
    const keep = store.history.keep.bind(store.history);
    vi.spyOn(store.history, 'keep').mockImplementationOnce(async (...args) => {
      const v = await keep(...args);
      await store.writeScene(id, s, 'Mara waited. Typed meanwhile.');
      return v;
    });
    expect(await store.replaceBody(id, path, seen.localRev, 'Nell waited.', 'replace')).toEqual({ status: 'changed' });
    expect(parseSceneFile((await row())!.text).body).toBe('Mara waited. Typed meanwhile.');
  });

  it('leaves a text with an unsettled conflict alone', async () => {
    const { store, id, s, path, row } = await book();
    await store.recordConflict(id, path, serializeSceneFile(s, 'Theirs.'), 'r9');
    const seen = (await row())!;
    expect(await store.replaceBody(id, path, seen.localRev, 'Nell waited.', 'replace')).toEqual({ status: 'conflict' });
    expect(parseSceneFile((await row())!.text).body).toBe('Mara waited.');
  });

  it('a text that is gone (trashed) is not written back', async () => {
    const { store, id, s, path, row } = await book();
    const seen = (await row())!;
    await store.trash(id, s.id);
    expect(await store.replaceBody(id, path, seen.localRev, 'Nell waited.', 'replace')).toEqual({ status: 'gone' });
    expect(await row()).toBeUndefined();
    expect(await store.replaceBody(id, 'trash/x.md', 1, 'Nell.', 'replace')).toEqual({ status: 'gone' });
  });

  it('writes nothing when the old text cannot be kept: a replace is always one that can be undone', async () => {
    const { store, id, path, row } = await book();
    const seen = (await row())!;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.history, 'keep').mockResolvedValue(null);
    expect(await store.replaceBody(id, path, seen.localRev, 'Nell waited.', 'replace')).toEqual({ status: 'not-kept' });
    expect((await row())!.text).toBe(seen.text);
  });

  it('`restore` keeps under its own reason', async () => {
    const { store, id, path, row, versions } = await book();
    const seen = (await row())!;
    await store.replaceBody(id, path, seen.localRev, 'Nell waited.', 'restore');
    expect((await versions()).at(-1)).toEqual(['restore', 'Mara waited.']);
  });
});

describe('an undo over a blank text (T5 review I1)', () => {
  it('writes without a version: a blank text is nothing to keep, not a refused keep', async () => {
    const { store, id } = await book();
    const s = await store.createScene(id, null, 'Empty', 'text', 'TK');
    const before = (await store.readItem(id, s.id))!;
    const emptied = await store.replaceBody(id, before.path, before.localRev, '', 'replace');
    expect(emptied).toMatchObject({ status: 'written' });
    const blank = (await store.readItem(id, s.id))!;
    const back = await store.replaceBody(id, blank.path, blank.localRev, 'TK', 'restore');
    expect(back).toMatchObject({ status: 'written', versionId: null });
    expect(parseSceneFile((await store.readItem(id, s.id))!.text).body).toBe('TK');
  });
});
