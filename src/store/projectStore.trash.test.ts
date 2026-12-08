// The trash for text (step 8, T3; constraints 2, 4, 7; preflight F3, F17, F18, F20, F37–F39):
// where and when a file went to the trash is kept on the device only and the trashed file is byte
// for byte the live one; restoring never writes over a file of the book; deleting for good reaches
// only trash/ and the item's history.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, NotInTrashError, ProjectStore } from './projectStore';
import { takeUnkept } from '../testing/keepGuard';
import { strFromU8, unzipSync } from 'fflate';
import { exportZip } from '../io/zip';
import { findNode, sceneIds } from '../project/binder';
import { biblePath, notePath, scenePath, trashPath } from '../project/paths';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile } from '../project/bibleFile';
import type { BinderNode, SceneMeta } from '../project/types';

let n = 0;
/** A novel: chapter `ch` holding scenes a, b, c, then scene d at the top. */
async function book(kind: 'novel' | 'screenplay' = 'novel') {
  const store = new ProjectStore(`trash-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', kind);
  const ch = await store.createFolder(m.id, null, 'Low water', 'chapter');
  const scene = (parent: string | null, title: string) => store.createScene(m.id, parent, title, 'text', `Words of ${title}.`);
  const [a, b, c] = [await scene(ch, 'A'), await scene(ch, 'B'), await scene(ch, 'C')];
  const d = await scene(null, 'D');
  const id = m.id;
  const row = (path: string) => store.db.files.get([id, path]);
  const text = async (path: string) => (await row(path))?.text;
  const binder = async () => (await store.loadManifest(id)).binder;
  const children = async (folder: string) => sceneIds((findNode(await binder(), folder)!.node as Extract<BinderNode, { type: 'folder' }>).children);
  /** Marks a file as pushed, as a sync pass would. */
  const pushed = async (path: string, rev = 'r1') => {
    const r = (await row(path))!;
    await store.markPushed(id, path, r.localRev, rev, r.text);
  };
  const tombstones = async () => (await store.syncSnapshot(id)).tombstones;
  const trashed = (path: string) => store.history.db.trashed.get([id, path]);
  const sp = (s: SceneMeta | string) => scenePath(kind, typeof s === 'string' ? s : s.id);
  const tp = (s: SceneMeta | string) => trashPath(typeof s === 'string' ? s : s.id, kind === 'screenplay' ? 'fountain' : 'md');
  return { store, id, ch, a, b, c, d, row, text, binder, children, pushed, tombstones, trashed, sp, tp };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('moving to the trash leaves the file as it was; where and when is kept on this device (F3, F17)', () => {
  it('the trashed file is byte for byte the live file, and project.json gains no key', async () => {
    const { store, id, b, text, sp, tp } = await book();
    const before = (await text(sp(b)))!;
    await store.trash(id, b.id);
    expect(await text(tp(b))).toBe(before);
    expect(before).not.toContain('trashed');
    expect(Object.keys(JSON.parse((await text('project.json'))!)).sort()).toEqual(Object.keys(JSON.parse(JSON.stringify(await store.loadManifest(id)))).sort());
    expect((await text('project.json'))!).not.toContain('trashed');
  });

  it('records the former folder and the scene before it, and the time, in the history database only', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-10T12:00:00.000Z'));
    const { store, id, ch, a, b, d, trashed, tp } = await book();
    await store.trash(id, b.id);
    expect(await trashed(tp(b))).toEqual({ projectId: id, path: tp(b), at: '2027-03-10T12:00:00.000Z', parentId: ch, afterId: a.id, placed: true });
    await store.trash(id, a.id);
    expect(await trashed(tp(a))).toMatchObject({ parentId: ch, afterId: null, placed: true });
    await store.trash(id, d.id);
    expect(await trashed(tp(d))).toMatchObject({ parentId: null, afterId: ch, placed: true });
    // Nowhere in the book's own files, its sync snapshot or its zip.
    const files = await store.listFiles(id);
    expect(files.some((f) => f.text.includes('placed') || f.text.includes('afterId'))).toBe(false);
    const zipped = Object.values(unzipSync(await exportZip(store, id))).map((bytes) => strFromU8(bytes));
    expect(zipped.length).toBeGreaterThan(3);
    expect(zipped.some((t) => t.includes('placed') || t.includes('afterId'))).toBe(false);
  });

  it('a trashed chapter records each of its scenes; an entry records the time', async () => {
    const { store, id, ch, a, b, c, trashed, tp } = await book();
    await store.trash(id, ch);
    expect((await Promise.all([a, b, c].map((s) => trashed(tp(s))))).map((r) => [r!.parentId, r!.afterId])).toEqual([
      [ch, null],
      [ch, a.id],
      [ch, b.id],
    ]);
    const e = await store.createBibleEntry(id, 'character', 'Mara');
    await store.trashBibleEntry(id, e.id);
    expect(await trashed(trashPath(e.id, 'md'))).toMatchObject({ parentId: null, afterId: null });
    expect((await trashed(trashPath(e.id, 'md')))!.placed).toBeUndefined();
  });

  it('a trash file that arrives by sync, and an extra copy kept here, get the time they arrived and no place', async () => {
    const { store, id, a, trashed } = await book();
    const other = serializeSceneFile({ ...a, id: 'zzzzzzzzzzzz', title: 'From B' }, 'Trashed on the other device.');
    expect(await store.applyPull(id, 'trash/zzzzzzzzzzzz.md', other, 'r1', null)).toBe(true);
    const arrived = (await trashed('trash/zzzzzzzzzzzz.md'))!;
    expect(arrived).toMatchObject({ parentId: null, afterId: null });
    expect(arrived.placed).toBeUndefined();
    expect(Date.parse(arrived.at)).toBeGreaterThan(Date.now() - 5000);
    // A later pull of the same file does not move its date.
    const r = (await store.db.files.get([id, 'trash/zzzzzzzzzzzz.md']))!;
    await store.applyPull(id, 'trash/zzzzzzzzzzzz.md', other.replace('From B', 'From B again'), 'r2', r.localRev);
    expect((await trashed('trash/zzzzzzzzzzzz.md'))!.at).toBe(arrived.at);
    await store.keepTrashCopy(id, serializeSceneFile(a, 'This device’s newer words.'));
    const copy = (await store.trashIndex(id)).find((t) => t.kind === 'copy')!;
    expect(copy.trashedAt).not.toBeNull();
  });

  it('a zip’s trash file written into a new book has no date; trashing goes ahead with the history database out of reach', async () => {
    const { store, id, a, b, tp } = await book();
    await store.writeRawFile(id, 'trash/yyyyyyyyyyyy.md', serializeSceneFile({ ...a, id: 'yyyyyyyyyyyy', title: 'Old' }, 'From a zip.'));
    expect((await store.trashIndex(id)).find((t) => t.id === 'yyyyyyyyyyyy')!.trashedAt).toBeNull();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.history.db.trashed, 'bulkPut').mockRejectedValue(new Error('history is out of reach'));
    vi.spyOn(store.history.db.trashed, 'where').mockImplementation(() => {
      throw new Error('history is out of reach');
    });
    await store.trash(id, b.id);
    const list = await store.trashIndex(id);
    expect(list.map((t) => [t.path, t.trashedAt])).toEqual(expect.arrayContaining([[tp(b), null]]));
  });
});

describe('trashIndex (F18)', () => {
  it('lists scenes, note pages, entries and extra copies with title, words, bytes and date; newest first, unknown dates last', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-10T12:00:00.000Z'));
    const { store, id, a, b, text, tp } = await book();
    const page = await store.createScene(id, null, 'Ideas', 'note', 'Loose thoughts here.');
    const e = await store.createBibleEntry(id, 'place', 'The ferry');
    await store.writeBibleEntry(id, e, 'It is old and it leaks.');
    await store.trash(id, a.id);
    vi.setSystemTime(new Date('2027-03-10T12:01:00.000Z'));
    await store.trash(id, page.id);
    vi.setSystemTime(new Date('2027-03-10T12:02:00.000Z'));
    await store.trashBibleEntry(id, e.id);
    vi.setSystemTime(new Date('2027-03-10T12:03:00.000Z'));
    await store.keepTrashCopy(id, serializeSceneFile(b, 'B as this device had it.'));
    await store.writeRawFile(id, 'trash/yyyyyyyyyyyy.md', serializeSceneFile({ ...a, id: 'yyyyyyyyyyyy', title: 'Old' }, 'From before.'));
    const list = await store.trashIndex(id);
    expect(list.map((t) => [t.kind, t.title, t.trashedAt])).toEqual([
      ['copy', 'B (this device)', '2027-03-10T12:03:00.000Z'],
      ['entry', 'The ferry', '2027-03-10T12:02:00.000Z'],
      ['note-page', 'Ideas', '2027-03-10T12:01:00.000Z'],
      ['scene', 'A', '2027-03-10T12:00:00.000Z'],
      ['scene', 'Old', null],
    ]);
    const first = list.find((t) => t.title === 'A')!;
    expect(first).toMatchObject({ path: tp(a), id: a.id, words: 3, bytes: new TextEncoder().encode((await text(tp(a)))!).length });
    expect(list.find((t) => t.kind === 'entry')!.words).toBe(6);
  });

  it('knows every title ending the app gives an extra copy, and a screenplay scene by its heading', async () => {
    const { store, id, a } = await book('screenplay');
    for (const [i, side] of ['this device', 'other device', 'earlier copy', 'duplicate in Google Drive'].entries()) {
      await store.writeRawFile(id, `trash/copy0000000${i}.fountain`, serializeSceneFile({ ...a, id: `copy0000000${i}`, title: `Dawn (${side})` }, 'INT. X - DAY\n'));
    }
    await store.writeRawFile(id, 'trash/plain0000000.fountain', serializeSceneFile({ ...a, id: 'plain0000000', title: 'Mara (young)' }, 'INT. FERRY - DAY\n\nMara steers.\n'));
    const list = await store.trashIndex(id);
    expect(list.filter((t) => t.kind === 'copy')).toHaveLength(4);
    expect(list.find((t) => t.id === 'plain0000000')).toMatchObject({ kind: 'scene', title: 'INT. FERRY - DAY' });
  });

  it('leaves out notes and everything outside trash/', async () => {
    const { store, id } = await book();
    await store.addNoteEvent(id, { id: 'note00000001', kind: 'trash', note: 'note00000001', source: 'writer', at: new Date().toISOString(), text: '' });
    expect(await store.trashIndex(id)).toEqual([]);
  });
});

describe('restoreFromTrash (D5, F20, F37)', () => {
  it('puts a scene back after its former neighbour, byte for byte, and takes it out of the trash', async () => {
    const { store, id, ch, a, b, c, text, children, trashed, sp, tp } = await book();
    const before = (await text(sp(b)))!;
    await store.trash(id, b.id);
    const r = await store.restoreFromTrash(id, tp(b));
    expect(r).toEqual({ kind: 'scene', id: b.id, restoredTo: sp(b), title: 'B', where: 'place', folderId: ch, folderTitle: 'Low water', asNew: false });
    expect(await text(sp(b))).toBe(before);
    expect(await text(tp(b))).toBeUndefined();
    expect(await children(ch)).toEqual([a.id, b.id, c.id]);
    expect(await trashed(tp(b))).toBeUndefined();
    expect((await store.sceneIndex(id)).map((s) => s.id)).toContain(b.id);
  });

  it('follows the neighbour where it has moved; a scene that was first goes first again', async () => {
    const { store, id, ch, a, b, c, d, binder, children, tp } = await book();
    await store.trash(id, b.id);
    const sec = await store.createFolder(id, null, 'Elsewhere', 'chapter');
    await store.updateBinder(id, (tree) => {
      const without = tree.map((n) => (n.type === 'folder' && n.id === ch ? { ...n, children: n.children.filter((x) => x.id !== a.id) } : n));
      return without.map((n) => (n.type === 'folder' && n.id === sec ? { ...n, children: [{ id: a.id, type: 'scene' as const }] } : n));
    });
    expect(await store.restoreFromTrash(id, tp(b))).toMatchObject({ where: 'place', folderId: sec, folderTitle: 'Elsewhere' });
    expect(await children(sec)).toEqual([a.id, b.id]);
    await store.trash(id, c.id); // now the only, so the first, scene of its chapter
    expect(await store.restoreFromTrash(id, tp(c))).toMatchObject({ where: 'place', folderId: ch });
    expect(await children(ch)).toEqual([c.id]);
    // First at the top of the book.
    await store.updateBinder(id, (tree) => [tree.find((n) => n.id === d.id)!, ...tree.filter((n) => n.id !== d.id)]);
    await store.trash(id, d.id);
    expect(await store.restoreFromTrash(id, tp(d))).toMatchObject({ where: 'place', folderId: null, folderTitle: null });
    expect((await binder())[0]!.id).toBe(d.id);
  });

  it('with the neighbour gone it goes to the end of its former folder; with the folder gone, to the end of the book', async () => {
    const { store, id, ch, a, b, c, d, binder, children, tp } = await book();
    await store.trash(id, b.id);
    await store.trash(id, a.id);
    expect(await store.restoreFromTrash(id, tp(b))).toMatchObject({ where: 'end-of-folder', folderId: ch, folderTitle: 'Low water' });
    expect(await children(ch)).toEqual([c.id, b.id]);
    // A trashed chapter: its scenes come back one by one, to the end of the book (F20).
    await store.trash(id, ch);
    expect(await store.restoreFromTrash(id, tp(c))).toMatchObject({ where: 'end-of-book', folderId: null, folderTitle: null });
    expect(await store.restoreFromTrash(id, tp(b))).toMatchObject({ where: 'place', folderId: null }); // after c, its neighbour then
    expect((await binder()).map((x) => x.id)).toEqual([d.id, c.id, b.id]);
  });

  it('a scene this device has no record of (trashed on another device) goes to the end of the book', async () => {
    const { store, id, a, d, binder } = await book();
    const path = 'trash/zzzzzzzzzzzz.md';
    await store.applyPull(id, path, serializeSceneFile({ ...a, id: 'zzzzzzzzzzzz', title: 'From B' }, 'Trashed on the other device.'), 'r1', null);
    const r = await store.restoreFromTrash(id, path);
    expect(r).toMatchObject({ kind: 'scene', id: 'zzzzzzzzzzzz', restoredTo: 'manuscript/zzzzzzzzzzzz.md', where: 'end-of-book', asNew: false });
    expect((await binder()).map((x) => x.id).slice(-2)).toEqual([d.id, 'zzzzzzzzzzzz']);
    // The same with the history database out of reach.
    const { store: s2, id: id2, b: b2, tp: tp2, binder: binder2 } = await book();
    await s2.trash(id2, b2.id);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(s2.history.db.trashed, 'get').mockRejectedValue(new Error('out of reach'));
    vi.spyOn(s2.history.db.trashed, 'bulkDelete').mockRejectedValue(new Error('out of reach'));
    expect(await s2.restoreFromTrash(id2, tp2(b2))).toMatchObject({ where: 'end-of-book' });
    expect((await binder2()).at(-1)!.id).toBe(b2.id);
  });

  it('an extra copy comes back as a scene of its own at the end of the book, title as it is; a note page stays a note page', async () => {
    const { store, id, b, binder } = await book();
    await store.keepTrashCopy(id, serializeSceneFile(b, 'B as this device had it.'));
    const copy = (await store.trashIndex(id))[0]!;
    const r = await store.restoreFromTrash(id, copy.path);
    expect(r).toMatchObject({ kind: 'scene', id: copy.id, title: 'B (this device)', where: 'end-of-book', asNew: false });
    expect((await binder()).at(-1)!.id).toBe(copy.id);
    expect((await store.readScene(id, copy.id)).body).toBe('B as this device had it.');
    const page = await store.createScene(id, null, 'Ideas', 'note', 'Loose thoughts.');
    await store.trash(id, page.id);
    await store.restoreFromTrash(id, trashPath(page.id, 'md'));
    expect((await store.readScene(id, page.id)).meta.page).toBe('note');
    expect((await store.sceneIndex(id)).find((s) => s.id === page.id)!.page).toBe('note');
  });

  it('an entry goes back to the story bible, byte for byte; a screenplay scene keeps .fountain', async () => {
    const { store, id, text } = await book();
    const e = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, { ...e, aliases: ['M'] }, 'A ferry pilot.');
    const before = (await text(biblePath(e.id)))!;
    await store.trashBibleEntry(id, e.id);
    expect(await store.restoreFromTrash(id, trashPath(e.id, 'md'))).toEqual({
      kind: 'bible', id: e.id, restoredTo: biblePath(e.id), title: 'Mara', where: 'bible', folderId: null, folderTitle: null, asNew: false,
    });
    expect(await text(biblePath(e.id))).toBe(before);
    expect((await store.bibleIndex(id)).map((x) => x.id)).toEqual([e.id]);
    expect((await store.loadManifest(id)).binder.some((x) => x.id === e.id)).toBe(false);

    const script = await book('screenplay');
    await script.store.trash(script.id, script.b.id);
    const r = await script.store.restoreFromTrash(script.id, `trash/${script.b.id}.fountain`);
    expect(r.restoredTo).toBe(`manuscript/${script.b.id}.fountain`);
    expect((await script.store.readScene(script.id, script.b.id)).ext).toBe('fountain');
  });

  it('never writes over a live file: other text under the id comes back as a new scene, and both stay (F37)', async () => {
    const { store, id, b, text, binder, sp, tp } = await book();
    const trashedText = (await text(sp(b)))!;
    await store.trash(id, b.id);
    // The scene is live again with other words (the engine brought back an edit from another device).
    const liveText = serializeSceneFile(b, 'Edited on the other device.');
    await store.restoreScene(id, sp(b), liveText, 'r9');
    const r = await store.restoreFromTrash(id, tp(b));
    expect(r).toMatchObject({ kind: 'scene', where: 'end-of-book', asNew: true, title: 'B' });
    expect(r.id).not.toBe(b.id);
    expect(await text(sp(b))).toBe(liveText);
    const made = parseSceneFile((await text(r.restoredTo))!);
    expect(made.body).toBe(parseSceneFile(trashedText).body);
    expect(made.meta.id).toBe(r.id);
    expect(await text(tp(b))).toBeUndefined();
    expect((await binder()).at(-1)!.id).toBe(r.id);
    expect(takeUnkept()).toEqual([]);
  });

  it('the same text live under the id: only the trash copy goes, and the result says so', async () => {
    const { store, id, ch, b, text, children, sp, tp } = await book();
    const same = (await text(sp(b)))!;
    await store.trash(id, b.id);
    await store.restoreScene(id, sp(b), same.replace('title: B', 'title: B, renamed'), 'r9');
    const before = await children(ch);
    const r = await store.restoreFromTrash(id, tp(b));
    expect(r).toMatchObject({ kind: 'scene', id: b.id, restoredTo: sp(b), where: 'already-there', asNew: false, title: 'B, renamed' });
    expect(await text(tp(b))).toBeUndefined();
    expect(await children(ch)).toEqual(before);
    expect((await store.listFiles(id)).filter((f) => f.path.startsWith('manuscript/'))).toHaveLength(4);
  });

  it('an entry live again: the same entry removes only the copy, another comes back as a new entry', async () => {
    const { store, id, text } = await book();
    const e = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeBibleEntry(id, e, 'A ferry pilot.');
    const was = (await text(biblePath(e.id)))!;
    await store.trashBibleEntry(id, e.id);
    await store.restoreScene(id, biblePath(e.id), was, 'r9');
    expect(await store.restoreFromTrash(id, trashPath(e.id, 'md'))).toMatchObject({ where: 'already-there', id: e.id });
    await store.trashBibleEntry(id, e.id);
    await store.restoreScene(id, biblePath(e.id), was.replace('A ferry pilot.', 'A lighthouse keeper.'), 'r10');
    const r = await store.restoreFromTrash(id, trashPath(e.id, 'md'));
    expect(r).toMatchObject({ kind: 'bible', where: 'bible', asNew: true });
    expect((await store.bibleIndex(id)).map((x) => x.id).sort()).toEqual([e.id, r.id].sort());
    expect(parseBibleFile((await text(biblePath(r.id)))!).body).toBe('A ferry pilot.');
    expect(parseBibleFile((await text(biblePath(e.id)))!).body).toBe('A lighthouse keeper.');
  });

  it('leaves a tombstone for the trash copy when it was ever pushed, none when it never was', async () => {
    const { store, id, a, b, pushed, tombstones, tp } = await book();
    await store.trash(id, a.id);
    await store.trash(id, b.id);
    await pushed(tp(a), 'r7');
    await store.restoreFromTrash(id, tp(a));
    await store.restoreFromTrash(id, tp(b));
    expect(await tombstones()).toEqual([{ path: tp(a), remoteRev: 'r7' }]);
  });

  it('refuses a path outside trash/, a live picture or a note, and a file that is not there, changing nothing', async () => {
    const { store, id, a, sp } = await book();
    const before = await store.listFiles(id);
    // A picture in trash/ is the picture trash's since T4 (projectStore.pictureTrash.test.ts).
    for (const path of [sp(a), 'project.json', 'images/abcdefghijkl.jpg', 'trash/abcdefghijkl.gif', notePath('note00000001'), 'bible/x.md', 'trash/../manuscript/x.md']) {
      await expect(store.restoreFromTrash(id, path), path).rejects.toBeInstanceOf(NotInTrashError);
    }
    await expect(store.restoreFromTrash(id, 'trash/nothere00000.md')).rejects.toBeInstanceOf(NotFoundError);
    expect(await store.listFiles(id)).toEqual(before);
  });
});

describe('deleteForGood and emptyTrash (constraint 4, F38, F39)', () => {
  it('removes the trash file, leaves a tombstone when it was pushed, and deletes the item’s history and record', async () => {
    const { store, id, a, b, text, pushed, tombstones, trashed, tp } = await book();
    await store.writeScene(id, a, 'A, rewritten.');
    expect((await store.history.listVersions(id, a.id)).length).toBe(1);
    await store.history.keep(id, 'project.json', (await text('project.json'))!, 'pull', 'The Salt Road');
    await store.trash(id, a.id);
    await store.trash(id, b.id);
    await pushed(tp(a), 'r7');
    await store.deleteForGood(id, tp(a));
    expect(await text(tp(a))).toBeUndefined();
    expect(await tombstones()).toEqual([{ path: tp(a), remoteRev: 'r7' }]);
    expect(await store.history.listVersions(id, a.id)).toEqual([]);
    expect(await store.history.db.texts.where('[projectId+itemId]').equals([id, a.id]).count()).toBe(0);
    expect(await trashed(tp(a))).toBeUndefined();
    // Nothing else: the other trash file, its record, the book's own history.
    expect(await text(tp(b))).toBeDefined();
    expect(await trashed(tp(b))).toBeDefined();
    expect((await store.history.listVersions(id, 'project.json')).length).toBe(1);
    await store.deleteForGood(id, tp(b));
    expect(await tombstones()).toHaveLength(1); // never pushed: nothing to remove in the storage
    await store.deleteForGood(id, tp(b)); // gone already: not an error
    expect(takeUnkept()).toEqual([]); // no version is asked of a deletion for good
  });

  it('keeps nothing in history (the only irreversible act)', async () => {
    const { store, id, a, tp } = await book();
    await store.trash(id, a.id);
    await store.deleteForGood(id, tp(a));
    expect(await store.history.db.versions.count()).toBe(0);
    expect(await store.history.db.texts.count()).toBe(0);
  });

  it('throws for any path that is not a file in trash/ and changes nothing', async () => {
    const { store, id, a, sp } = await book();
    const e = await store.createBibleEntry(id, 'character', 'Mara');
    await store.addNoteEvent(id, { id: 'note00000001', kind: 'note', note: 'note00000001', target: null, on: '', source: 'writer', at: new Date().toISOString(), text: 'A thought.' });
    await store.writeScene(id, a, 'A, rewritten.');
    const files = await store.listFiles(id);
    const versions = await store.history.db.versions.count();
    for (const path of [sp(a), biblePath(e.id), notePath('note00000001'), 'project.json', 'trash/abcdefghijkl.gif', 'trash/short.png', `trash/../${sp(a)}`, 'images/abcdefghijkl.jpg', '']) {
      await expect(store.deleteForGood(id, path), path).rejects.toBeInstanceOf(NotInTrashError);
    }
    expect(await store.listFiles(id)).toEqual(files);
    expect(await store.history.db.versions.count()).toBe(versions);
    expect((await store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a trash copy of a scene that is live again: the copy goes, the live scene and its history stay', async () => {
    const { store, id, b, text, sp, tp } = await book();
    await store.writeScene(id, b, 'B, rewritten.');
    await store.trash(id, b.id);
    await store.restoreScene(id, sp(b), serializeSceneFile(b, 'Edited on the other device.'), 'r9');
    await store.deleteForGood(id, tp(b));
    expect(await text(tp(b))).toBeUndefined();
    expect((await store.readScene(id, b.id)).body).toBe('Edited on the other device.');
    expect((await store.history.listVersions(id, b.id)).length).toBe(1);
  });

  it('emptyTrash removes every text file of the trash in one transaction, and only those; another book is not touched', async () => {
    const { store, id, a, b, c, pushed, tombstones, tp } = await book();
    const other = await store.createProject('Another', 'novel');
    const s = await store.createScene(other.id, null, 'Theirs', 'text', 'Their words.');
    await store.trash(other.id, s.id);
    const e = await store.createBibleEntry(id, 'character', 'Mara');
    await store.writeScene(id, a, 'A, rewritten.');
    await store.trash(id, a.id);
    await store.trash(id, b.id);
    await store.trashBibleEntry(id, e.id);
    await store.keepTrashCopy(id, serializeSceneFile(c, 'C as this device had it.'));
    await store.addNoteEvent(id, { id: 'note00000001', kind: 'note', note: 'note00000001', target: null, on: '', source: 'writer', at: new Date().toISOString(), text: 'A thought.' });
    await pushed(tp(a), 'r7');
    const live = (await store.listFiles(id)).filter((f) => !f.path.startsWith('trash/'));
    expect(await store.emptyTrash(id)).toEqual({ removed: 4 });
    expect(await store.listFiles(id)).toEqual(live);
    expect(await store.trashIndex(id)).toEqual([]);
    expect(await tombstones()).toEqual([{ path: tp(a), remoteRev: 'r7' }]);
    expect(await store.history.listVersions(id, a.id)).toEqual([]);
    expect(await store.history.db.trashed.where('projectId').equals(id).count()).toBe(0);
    expect(await store.trashIndex(other.id)).toHaveLength(1);
    expect(await store.history.db.trashed.where('projectId').equals(other.id).count()).toBe(1);
    expect(await store.emptyTrash(id)).toEqual({ removed: 0 });
  });

  it('emptyTrash that fails part-way leaves the whole trash as it was', async () => {
    const { store, id, a, b, pushed, tp } = await book();
    await store.trash(id, a.id);
    await store.trash(id, b.id);
    await pushed(tp(a));
    await pushed(tp(b));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const remove = store.db.files.delete.bind(store.db.files);
    let calls = 0;
    const spy = vi.spyOn(store.db.files, 'delete').mockImplementation((key) => (++calls === 2 ? (Promise.reject(new Error('no room')) as never) : remove(key)));
    await expect(store.emptyTrash(id)).rejects.toThrow();
    spy.mockRestore();
    expect((await store.trashIndex(id)).map((t) => t.id).sort()).toEqual([a.id, b.id].sort());
    expect((await store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('rejects when the item’s history cannot be deleted; the trash file is gone', async () => {
    const { store, id, a, text, tp } = await book();
    await store.trash(id, a.id);
    vi.spyOn(store.history, 'clearHistory').mockRejectedValue(new Error('history is out of reach'));
    await expect(store.deleteForGood(id, tp(a))).rejects.toThrow('history is out of reach');
    expect(await text(tp(a))).toBeUndefined();
  });
});

describe('applyTrashRemoved: D6’s removal, only on the strength of a kept version (T2 review I2)', () => {
  it('keeps the text as “remote-delete”, then removes the clean trash copy and its record', async () => {
    const { store, id, a, text, pushed, row, trashed, tombstones, tp } = await book();
    await store.trash(id, a.id);
    await pushed(tp(a));
    const r = (await row(tp(a)))!;
    expect(await store.applyTrashRemoved(id, tp(a), r.localRev)).toBe(true);
    expect(await text(tp(a))).toBeUndefined();
    const [v] = await store.history.listVersions(id, a.id);
    expect(v).toMatchObject({ reason: 'remote-delete', path: tp(a), title: 'A' });
    expect((await store.history.readVersion(v!.id))!.text).toBe(r.text);
    expect(await trashed(tp(a))).toBeUndefined();
    expect(await tombstones()).toEqual([]); // nothing to remove in the storage: it is gone there
  });

  it('refuses a dirty file, one never synced, one changed since the snapshot; keeps nothing then', async () => {
    const { store, id, a, b, text, pushed, row, tp } = await book();
    await store.trash(id, a.id);
    await store.trash(id, b.id);
    const never = (await row(tp(a)))!;
    expect(await store.applyTrashRemoved(id, tp(a), never.localRev)).toBe(false);
    await pushed(tp(b));
    const clean = (await row(tp(b)))!;
    expect(await store.applyTrashRemoved(id, tp(b), clean.localRev - 1)).toBe(false);
    await store.db.files.put({ ...clean, dirty: true });
    expect(await store.applyTrashRemoved(id, tp(b), clean.localRev)).toBe(false);
    expect(await text(tp(a))).toBeDefined();
    expect(await text(tp(b))).toBeDefined();
    expect(await store.history.db.versions.count()).toBe(0);
    await expect(store.applyTrashRemoved(id, `manuscript/${a.id}.md`, 1)).rejects.toBeInstanceOf(NotInTrashError);
  });

  it('refuses, and leaves the file, when its text could not be kept; a blank file has nothing to keep and goes', async () => {
    const { store, id, a, text, pushed, row, tp } = await book();
    const blank = await store.createScene(id, null, 'Blank');
    await store.trash(id, a.id);
    await store.trash(id, blank.id);
    await pushed(tp(a));
    await pushed(tp(blank));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store.history, 'keep').mockResolvedValue(null);
    expect(await store.applyTrashRemoved(id, tp(a), (await row(tp(a)))!.localRev)).toBe(false);
    expect(await text(tp(a))).toBeDefined();
    expect(await store.applyTrashRemoved(id, tp(blank), (await row(tp(blank)))!.localRev)).toBe(true);
    expect(await text(tp(blank))).toBeUndefined();
  });
});

describe('items removed from the trash on another device (F6)', () => {
  async function removed() {
    const b = await book();
    const { store, id, a, pushed, row, tp } = b;
    await store.writeScene(id, a, 'A, rewritten.');
    await store.trash(id, a.id);
    await pushed(tp(a));
    await store.applyTrashRemoved(id, tp(a), (await row(tp(a)))!.localRev);
    return b;
  }

  it('lists an item with a “remote-delete” version and no file under its id; not one that is live or in the trash', async () => {
    const { store, id, a, b, pushed, row, sp, tp } = await removed();
    // An ordinary trashing on another device leaves such a version too: the item is in the trash, so not listed.
    await pushed(sp(b));
    await store.applyPull(id, tp(b), (await row(sp(b)))!.text, 'r2', null);
    await store.applyRemoteDelete(id, sp(b), (await row(sp(b)))!.localRev);
    const list = await store.removedFromTrash(id);
    expect(list).toEqual([{ itemId: a.id, versionId: expect.any(String), title: 'A', kind: 'scene', removedAt: expect.any(String), words: 2, bytes: expect.any(Number) }]);
    expect((await store.history.readVersion(list[0]!.versionId))!.text).toContain('A, rewritten.');
  });

  it('“Restore as new” makes a new scene at the end of the book with the text; its versions go with it and it is no longer listed', async () => {
    const { store, id, a, binder } = await removed();
    const [item] = await store.removedFromTrash(id);
    const r = (await store.restoreRemoved(id, item!.versionId))!;
    expect(r).toMatchObject({ kind: 'scene', where: 'end-of-book', asNew: true, title: 'A', folderId: null });
    expect(r.id).not.toBe(a.id);
    expect((await binder()).at(-1)!.id).toBe(r.id);
    const scene = await store.readScene(id, r.id);
    expect(scene.body).toBe('A, rewritten.');
    expect(scene.meta.id).toBe(r.id);
    expect(await store.removedFromTrash(id)).toEqual([]);
    expect((await store.history.listVersions(id, r.id)).map((v) => v.reason)).toEqual(['remote-delete', 'writing']);
    expect(await store.history.listVersions(id, a.id)).toEqual([]);
    // The new scene is written like any other: the guard knows its versions.
    await store.writeScene(id, scene.meta, 'A, rewritten again.');
    expect(takeUnkept()).toEqual([]);
    expect(await store.restoreRemoved(id, item!.versionId)).toBeNull(); // the version is the new scene's now
  });

  it('an entry comes back as a new entry; null for a version of another book, of project.json, or of an item that is in the book or the trash', async () => {
    const { store, id, b, text, pushed, row, sp } = await book();
    const e = await store.createBibleEntry(id, 'place', 'The ferry');
    await store.writeBibleEntry(id, e, 'It leaks.');
    await store.trashBibleEntry(id, e.id);
    const path = trashPath(e.id, 'md');
    await pushed(path);
    await store.applyTrashRemoved(id, path, (await row(path))!.localRev);
    const [item] = await store.removedFromTrash(id);
    expect(item).toMatchObject({ kind: 'entry', title: 'The ferry' });
    const r = (await store.restoreRemoved(id, item!.versionId))!;
    expect(r).toMatchObject({ kind: 'bible', where: 'bible', asNew: true, restoredTo: biblePath(r.id) });
    expect((await store.readBibleEntry(id, r.id)).body).toBe('It leaks.');

    const live = (await store.history.keep(id, sp(b), (await text(sp(b)))!, 'remote-delete', 'B'))!;
    expect(await store.restoreRemoved(id, live.id)).toBeNull();
    const list = (await store.history.keep(id, 'project.json', (await text('project.json'))!, 'pull', 'Book'))!;
    expect(await store.restoreRemoved(id, list.id)).toBeNull();
    expect(await store.restoreRemoved('otherbook000', item!.versionId)).toBeNull();
    expect(await store.restoreRemoved(id, 'nosuchversion')).toBeNull();
  });

  it('“Delete for good” there deletes the item’s versions; it refuses an item that is in the book or the trash', async () => {
    const { store, id, a, b } = await removed();
    await store.deleteRemoved(id, a.id);
    expect(await store.removedFromTrash(id)).toEqual([]);
    expect(await store.history.db.versions.count()).toBe(0);
    await store.writeScene(id, b, 'B, rewritten.');
    await expect(store.deleteRemoved(id, b.id)).rejects.toThrow();
    await expect(store.deleteRemoved(id, 'project.json')).rejects.toThrow();
    expect((await store.history.listVersions(id, b.id)).length).toBe(1);
  });

  it('“Delete for good” there refuses an item not listed as removed (no “remote-delete” version), deleting nothing (T3 review M5)', async () => {
    const { store, id, a } = await book();
    await store.history.keep(id, 'manuscript/ghost0000001.md', serializeSceneFile({ ...a, id: 'ghost0000001', title: 'Ghost' }, 'Gone.'), 'writing', 'Ghost');
    await expect(store.deleteRemoved(id, 'ghost0000001')).rejects.toThrow();
    expect((await store.history.listVersions(id, 'ghost0000001')).length).toBe(1);
  });

  it('`Clear history` of the book spares the version that lists each removed item, and says how many it spared (I1)', async () => {
    const { store, id, a, b } = await removed();
    await store.writeScene(id, b, 'B, rewritten.');
    await store.history.db.batches.put({ id: 'batch0000001', projectId: id, at: new Date().toISOString() } as never);
    const before = await store.removedFromTrash(id);
    expect(before).toHaveLength(1);
    expect(await store.clearBookHistory(id)).toEqual({ spared: 1 });
    expect(await store.removedFromTrash(id)).toEqual(before);
    expect(await store.history.listVersions(id, b.id)).toEqual([]);
    expect((await store.history.listVersions(id, a.id)).map((v) => v.id)).toEqual([before[0]!.versionId]);
    expect(await store.history.db.batches.where('projectId').equals(id).count()).toBe(0);
    // Then the Trash page's own delete for good takes it.
    await store.deleteRemoved(id, a.id);
    expect(await store.clearBookHistory(id)).toEqual({ spared: 0 });
    expect(await store.history.historySize(id)).toEqual({ versions: 0, bytes: 0 });
  });
});

describe('the guard and the trash', () => {
  it('reports a synced trash file removed with no version and no tombstone (a removal sync applied without keeping)', async () => {
    const { store, id, a, pushed, tp } = await book();
    await store.trash(id, a.id);
    await pushed(tp(a));
    await store.db.files.delete([id, tp(a)]);
    expect(takeUnkept()).toEqual([{ projectId: id, path: tp(a), what: 'deleted', body: 'Words of A.' }]);
  });
});

describe('reading a text file of the trash for the Trash screen’s View (T6)', () => {
  it('gives the trash file’s text, and nothing for a path outside the trash', async () => {
    const { store, id, b, text, sp, tp } = await book();
    const before = (await text(sp(b)))!;
    await store.trash(id, b.id);
    expect(await store.readTrashText(id, tp(b))).toBe(before);
    expect(await store.readTrashText(id, tp('nothing-here'))).toBeNull();
    await expect(store.readTrashText(id, sp(b))).rejects.toThrow(NotInTrashError);
    await expect(store.readTrashText(id, 'project.json')).rejects.toThrow(NotInTrashError);
  });
});
