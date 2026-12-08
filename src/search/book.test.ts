// Find and replace across a book (step 8, T5; preflight F15, F43–F46, section H): what is looked
// in, the counts, keep before replace, the revision check, the batch, and undoing it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { useHistoryNotice } from '../history/notice';
import { makeAnchor, plainTextOfMarkdown } from '../notes/anchor';
import type { NoteTarget } from '../notes/types';
import { newId } from '../project/ids';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { parseBibleFile } from '../project/bibleFile';
import { scenePath } from '../project/paths';
import { writePictureLine } from '../project/pictures';
import {
  MATCH_LIST_LIMIT,
  REPLACES_KEPT,
  ScreenplayNotSearchedError,
  findInBook,
  listReplaces,
  replaceAllOf,
  replaceInBook,
  textDigest,
  undoReplace,
  type FindScope,
} from './book';
import type { Query } from './text';

const q = (text: string, options: Partial<Query> = {}): Query => ({ text, matchCase: false, wholeWords: false, ...options });
const ALL: FindScope = { notePages: true, bible: true };
const SCENES: FindScope = { notePages: false, bible: false };
const PIC = writePictureLine({ description: 'Mara at the quay', id: 'abcdefghij12', ext: 'jpg', caption: 'Mara' });

let n = 0;
async function book() {
  const store = new ProjectStore(`search-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const id = m.id;
  const chapter = await store.createFolder(id, null, 'One', 'chapter');
  const s1 = await store.createScene(id, chapter, 'Low water', 'text', `Mara ran to the *sea*.\n\n${PIC}\n\nThe sea took Mara's hat.`);
  const s2 = await store.createScene(id, chapter, 'High tide', 'text', 'The tide rose.');
  const notes = await store.createScene(id, null, 'Ideas', 'note', 'Mara needs a boat.');
  const titled = await store.createScene(id, null, 'Mara', 'text', 'Nobody here.');
  await store.writeScene(id, { ...(await store.readScene(id, titled.id)).meta, synopsis: 'Mara alone.' }, 'Nobody here.');
  const s3 = await store.createScene(id, null, 'Last', 'text', 'And Mara slept.');
  const gone = await store.createScene(id, null, 'Gone', 'text', 'Mara left.');
  await store.trash(id, gone.id);
  const entry = await store.createBibleEntry(id, 'character', 'Mara');
  await store.writeBibleEntry(id, entry, 'Mara is a pilot.');
  const other = await store.createProject('Another', 'novel');
  const elsewhere = await store.createScene(other.id, null, 'Elsewhere', 'text', 'Mara, elsewhere.');
  const body = async (itemId: string) => (await store.readItem(id, itemId)) && parseSceneFile((await store.readItem(id, itemId))!.text).body;
  const text = async (itemId: string) => (await store.readItem(id, itemId))!.text;
  const versions = async (itemId: string) =>
    Promise.all((await store.history.listVersions(id, itemId)).reverse().map(async (v) => [v.reason, parseSceneFile((await store.history.readVersion(v.id))!.text).body]));
  /** A note on the words `from`–`to` of the item's text as it is now. */
  const note = async (target: 'scene' | 'entry', itemId: string, words: string, options: { trashed?: boolean } = {}) => {
    const plain = plainTextOfMarkdown(parseSceneFile(await text(itemId)).body);
    const from = plain.indexOf(words);
    const noteId = newId();
    const t: NoteTarget = { kind: target, id: itemId, anchor: makeAnchor(plain, from, from + words.length) };
    await store.addNoteEvent(id, { id: noteId, kind: 'note', note: noteId, target: t, on: '', source: 'writer', at: new Date().toISOString(), text: 'A note.' });
    if (options.trashed) {
      const ev = newId();
      await store.addNoteEvent(id, { id: ev, kind: 'trash', note: noteId, source: 'writer', at: new Date(Date.now() + 1000).toISOString(), text: '' });
    }
  };
  return { store, id, chapter, s1, s2, s3, notes, titled, gone, entry, other: other.id, elsewhere, body, text, versions, note };
}

beforeEach(() => useHistoryNotice.setState({ notice: null, dismissed: false }));
afterEach(() => vi.restoreAllMocks());

describe('findInBook: what is looked in (F46)', () => {
  it('scene text in book order, with title, number and revision; never titles, cards, pictures, the trash or another book', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('mara'), SCENES);
    expect(found.scenes.map((s) => [s.itemId, s.kind, s.title, s.number, s.count])).toEqual([
      [b.s1.id, 'scene', 'Low water', '1.1', 2],
      [b.s3.id, 'scene', 'Last', '2', 1],
    ]);
    expect(found.scenes[0]!.localRev).toBe((await b.store.readItem(b.id, b.s1.id))!.localRev);
    expect(found.scenes[0]!.matches.map((m) => [m.paragraph, m.text, m.before, m.after])).toEqual([
      [0, 'Mara', '', ' ran to the sea.'],
      [1, 'Mara', 'The sea took ', "'s hat."],
    ]);
    expect(found).toMatchObject({ matches: 3, listed: 3, notesAffected: 0 });
  });

  it('note pages and Sideworld entries only when asked; This scene looks in that one item only', async () => {
    const b = await book();
    const all = await findInBook(b.store, b.id, q('mara'), ALL);
    expect(all.scenes.map((s) => [s.itemId, s.kind])).toEqual([
      [b.s1.id, 'scene'],
      [b.notes.id, 'note-page'],
      [b.s3.id, 'scene'],
      [b.entry.id, 'entry'],
    ]);
    expect(all.scenes.find((s) => s.kind === 'note-page')!.number).toBeNull();
    expect((await findInBook(b.store, b.id, q('mara'), { notePages: true, bible: false })).scenes).toHaveLength(3);
    expect((await findInBook(b.store, b.id, q('mara'), { notePages: false, bible: true })).scenes).toHaveLength(3);
    const one = await findInBook(b.store, b.id, q('mara'), { ...SCENES, scene: b.s3.id });
    expect(one.scenes.map((s) => s.itemId)).toEqual([b.s3.id]);
    expect((await findInBook(b.store, b.id, q('mara'), { ...SCENES, scene: b.gone.id })).scenes).toEqual([]);
  });

  it('options: Match case and Whole words only', async () => {
    const b = await book();
    expect((await findInBook(b.store, b.id, q('MARA', { matchCase: true }), ALL)).matches).toBe(0);
    expect((await findInBook(b.store, b.id, q('sea', { wholeWords: true }), ALL)).matches).toBe(2);
    expect((await findInBook(b.store, b.id, q('se'), ALL)).matches).toBe(3); // sea, sea, rose
    expect((await findInBook(b.store, b.id, q('se', { wholeWords: true }), ALL)).matches).toBe(0);
    expect((await findInBook(b.store, b.id, q(''), ALL)).matches).toBe(0);
  });

  it('is refused in a screenplay (F9, F36)', async () => {
    const store = new ProjectStore(`search-sp-${n++}`);
    await store.open();
    const m = await store.createProject('Script', 'screenplay');
    await store.createScene(m.id, null, 'INT. HOUSE', 'text', 'INT. HOUSE - DAY\n\nMara enters.');
    await expect(findInBook(store, m.id, q('Mara'), ALL)).rejects.toBeInstanceOf(ScreenplayNotSearchedError);
    await expect(replaceInBook(store, m.id, q('Mara'), 'Nell', [])).rejects.toBeInstanceOf(ScreenplayNotSearchedError);
  });

  it('marks a scene with an unsettled conflict', async () => {
    const b = await book();
    await b.store.recordConflict(b.id, scenePath('novel', b.s3.id), serializeSceneFile(parseSceneFile(await b.text(b.s3.id)).meta, 'Theirs.'), 'r9');
    const found = await findInBook(b.store, b.id, q('mara'), SCENES);
    expect(found.scenes.map((s) => s.conflict)).toEqual([false, true]);
  });

  it(`lists at most ${MATCH_LIST_LIMIT} matches, and counts every one`, async () => {
    const b = await book();
    await b.store.writeScene(b.id, (await b.store.readScene(b.id, b.s2.id)).meta, Array.from({ length: 30 }, () => 'a '.repeat(200)).join('\n\n'));
    const found = await findInBook(b.store, b.id, q('a', { wholeWords: true }), SCENES);
    expect(found.matches).toBe(6000);
    expect(found.listed).toBe(MATCH_LIST_LIMIT);
    expect(found.scenes[0]!.count).toBe(6000);
    expect(found.scenes[0]!.matches).toHaveLength(MATCH_LIST_LIMIT);
  });
});

describe('findInBook: notes on words a replace changes (F15)', () => {
  it('counts the notes whose words overlap a match, per scene and in all; not a note elsewhere, nor one in the trash', async () => {
    const b = await book();
    await b.note('scene', b.s1.id, 'Mara ran'); // on a match
    await b.note('scene', b.s1.id, 'took'); // not on one
    await b.note('scene', b.s3.id, 'Mara', { trashed: true });
    await b.note('entry', b.entry.id, 'a pilot'); // no match in its words
    await b.note('entry', b.entry.id, 'Mara is');
    const found = await findInBook(b.store, b.id, q('mara'), ALL);
    expect(found.scenes.map((s) => s.notesAffected)).toEqual([1, 0, 0, 1]);
    expect(found.notesAffected).toBe(2);
  });
});

describe('replaceInBook (F43, F44, F45)', () => {
  it('keeps each scene first, writes only scenes with a match, and records them all in one batch', async () => {
    const b = await book();
    const before = { s1: await b.text(b.s1.id), s2: await b.text(b.s2.id), notes: await b.text(b.notes.id) };
    const found = await findInBook(b.store, b.id, q('mara'), SCENES);
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(found));
    expect(done).toMatchObject({ scenes: 2, matches: 3, skippedChanged: 0, skippedConflict: 0, unchanged: 0, stopped: false, stopReason: null, stoppedAt: null });
    expect(done.written).toEqual([b.s1.id, b.s3.id]);
    expect(await b.body(b.s1.id)).toBe(`Nell ran to the *sea*.\n\n${PIC}\n\nThe sea took Nell's hat.`);
    expect(await b.body(b.s3.id)).toBe('And Nell slept.');
    // Not written: no match, or not looked in.
    expect(await b.text(b.s2.id)).toBe(before.s2);
    expect(await b.text(b.notes.id)).toBe(before.notes);
    expect(parseBibleFile((await b.store.readItem(b.id, b.entry.id))!.text).body).toBe('Mara is a pilot.');
    expect(parseSceneFile((await b.store.readItem(b.other, b.elsewhere.id))?.text ?? (await b.store.readScene(b.other, b.elsewhere.id)).body).body).toContain('Mara');
    // Kept first, as `replace`, holding the old text.
    expect((await b.versions(b.s1.id)).at(-1)).toEqual(['replace', parseSceneFile(before.s1).body]);
    expect((await b.versions(b.s3.id)).at(-1)).toEqual(['replace', 'And Mara slept.']);
    expect(await b.versions(b.s2.id)).toEqual([]);
    // One batch naming every scene written, with the version kept and the digest of what was written.
    const batch = (await b.store.history.db.batches.get(done.batchId!))!;
    expect(batch).toMatchObject({ projectId: b.id, find: 'mara', replace: 'Nell', matchCase: false, wholeWords: false });
    expect(batch.items.map((i) => i.itemId)).toEqual([b.s1.id, b.s3.id]);
    for (const item of batch.items) {
      expect((await b.store.history.readVersion(item.versionId))!.version.itemId).toBe(item.itemId);
      expect(item.afterDigest).toBe(await textDigest((await b.body(item.itemId))!));
    }
  });

  it('the cards stay as they are; the scene keeps its title, synopsis and labels', async () => {
    const b = await book();
    const meta = parseSceneFile(await b.text(b.s3.id)).meta;
    await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(await findInBook(b.store, b.id, q('mara'), SCENES)));
    const after = parseSceneFile(await b.text(b.s3.id)).meta;
    expect({ ...after, updated: '' }).toEqual({ ...meta, updated: '' });
  });

  it('replaces only the matches chosen, and a scene not chosen is not touched', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('mara'), SCENES);
    const s1 = found.scenes[0]!;
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', [{ itemId: s1.itemId, localRev: s1.localRev, which: [1] }]);
    expect(done).toMatchObject({ scenes: 1, matches: 1 });
    expect(await b.body(b.s1.id)).toBe(`Mara ran to the *sea*.\n\n${PIC}\n\nThe sea took Nell's hat.`);
    expect(await b.body(b.s3.id)).toBe('And Mara slept.');
  });

  it('leaves a scene changed since the find alone, and one with an unsettled conflict, and counts them', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('mara'), ALL);
    await b.store.writeScene(b.id, (await b.store.readScene(b.id, b.s3.id)).meta, 'And Mara slept well.');
    const notesMeta = parseSceneFile(await b.text(b.notes.id)).meta;
    await b.store.recordConflict(b.id, scenePath('novel', b.notes.id), serializeSceneFile(notesMeta, 'Theirs.'), 'r9');
    await b.store.trash(b.id, b.s1.id);
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(found));
    expect(done).toMatchObject({ scenes: 1, matches: 1, skippedChanged: 2, skippedConflict: 1 });
    expect(done.written).toEqual([b.entry.id]);
    expect(await b.body(b.s3.id)).toBe('And Mara slept well.');
    expect(await b.body(b.notes.id)).toBe('Mara needs a boat.');
    expect(parseBibleFile((await b.store.readItem(b.id, b.entry.id))!.text).body).toBe('Nell is a pilot.');
  });

  it('a text replaced by itself is not written, kept or put in the batch; nothing written makes no batch', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('Mara', { matchCase: true }), SCENES);
    const before = await b.text(b.s3.id);
    const done = await replaceInBook(b.store, b.id, q('Mara', { matchCase: true }), 'Mara', replaceAllOf(found));
    expect(done).toMatchObject({ batchId: null, scenes: 0, matches: 0, unchanged: 2 });
    expect(await b.text(b.s3.id)).toBe(before);
    expect(await b.versions(b.s3.id)).toEqual([]);
    expect(await listReplaces(b.store, b.id)).toEqual([]);
  });

  it('the count done equals the count found', async () => {
    const b = await book();
    for (const [text, options, scope] of [
      ['a', {}, ALL],
      ['the', { wholeWords: true }, ALL],
      ['sea', { matchCase: true }, SCENES],
      ['.', {}, ALL],
    ] as const) {
      const query = q(text, options);
      const found = await findInBook(b.store, b.id, query, scope);
      const done = await replaceInBook(b.store, b.id, query, '#', replaceAllOf(found));
      expect([done.matches, done.scenes], text).toEqual([found.matches, found.scenes.length]);
    }
  });

  it('a store failure part-way stops: what was written stays, each with its version, and the batch names it', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('mara'), ALL);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keep = b.store.history.keep.bind(b.store.history);
    let calls = 0;
    vi.spyOn(b.store.history, 'keep').mockImplementation(async (...args) => (++calls === 3 ? null : keep(...args)));
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(found));
    expect(done).toMatchObject({ stopped: true, stopReason: 'not-kept', scenes: 2 });
    expect(done.written).toEqual([b.s1.id, b.notes.id]);
    expect(done.stoppedAt).toBe(b.s3.id);
    expect(await b.body(b.s3.id)).toBe('And Mara slept.');
    const batch = (await b.store.history.db.batches.get(done.batchId!))!;
    expect(batch.items.map((i) => i.itemId)).toEqual([b.s1.id, b.notes.id]);
  });

  it('a batch that cannot be stored after a scene was written: the scene is named as written, the batch is stored again with it, and the reason is a failure (T5 M2, M4)', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('mara'), ALL);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const batches = b.store.history.db.batches;
    const put = batches.put.bind(batches);
    let calls = 0;
    // Put 1 opens the batch, put 2 follows the first scene, put 3 the second: that one fails, once.
    vi.spyOn(batches, 'put').mockImplementation(((...args: Parameters<typeof put>) => (++calls === 3 ? Promise.reject(new Error('refused')) : put(...args))) as typeof put);
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(found));
    expect(done).toMatchObject({ stopped: true, stopReason: 'failed', scenes: 2 });
    expect(done.written).toEqual([b.s1.id, b.notes.id]);
    expect(done.stoppedAt).toBe(b.s3.id);
    expect(await b.body(b.s3.id)).toBe('And Mara slept.');
    expect((await batches.get(done.batchId!))!.items.map((i) => i.itemId)).toEqual([b.s1.id, b.notes.id]);
  });

  it('a replacement holding a line break, or an empty find, is refused before anything is written', async () => {
    const b = await book();
    const found = await findInBook(b.store, b.id, q('mara'), ALL);
    await expect(replaceInBook(b.store, b.id, q('mara'), 'a\nb', replaceAllOf(found))).rejects.toThrow();
    expect(await b.body(b.s3.id)).toBe('And Mara slept.');
    expect(await replaceInBook(b.store, b.id, q(''), 'x', replaceAllOf(found))).toMatchObject({ batchId: null, scenes: 0 });
  });
});

describe('undoReplace (F43, G14)', () => {
  it('puts back every scene byte for byte, keeping the replaced text first (`restore`)', async () => {
    const b = await book();
    const before = { s1: await b.body(b.s1.id), s3: await b.body(b.s3.id), entry: parseBibleFile((await b.store.readItem(b.id, b.entry.id))!.text).body };
    const done = await replaceInBook(b.store, b.id, q('mara'), '*Nell* \\', replaceAllOf(await findInBook(b.store, b.id, q('mara'), ALL)));
    const undone = await undoReplace(b.store, done.batchId!);
    expect(undone).toMatchObject({ restored: 4, skipped: 0, stopped: false });
    expect(await b.body(b.s1.id)).toBe(before.s1);
    expect(await b.body(b.s3.id)).toBe(before.s3);
    expect(parseBibleFile((await b.store.readItem(b.id, b.entry.id))!.text).body).toBe(before.entry);
    expect((await b.versions(b.s3.id)).at(-1)).toEqual(['restore', 'And \\*Nell\\* \\\\ slept.']);
    // Done once: undoing again puts back nothing and says nothing was changed since.
    expect(await undoReplace(b.store, done.batchId!)).toMatchObject({ restored: 0, skipped: 0 });
    expect((await listReplaces(b.store, b.id))[0]).toMatchObject({ scenes: 4, undoable: 0 });
  });

  it('leaves a scene changed since alone, and one whose version is gone, and counts them', async () => {
    const b = await book();
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(await findInBook(b.store, b.id, q('mara'), ALL)));
    await b.store.writeScene(b.id, (await b.store.readScene(b.id, b.s3.id)).meta, 'And Nell slept well.');
    await b.store.history.clearHistory(b.id, b.notes.id);
    await b.store.trash(b.id, b.s1.id);
    const undone = await undoReplace(b.store, done.batchId!);
    expect(undone).toMatchObject({ restored: 1, skipped: 3, skippedChanged: 2, skippedNoVersion: 1 });
    expect(await b.body(b.s3.id)).toBe('And Nell slept well.');
    expect(await b.body(b.notes.id)).toBe('Nell needs a boat.');
    expect(parseBibleFile((await b.store.readItem(b.id, b.entry.id))!.text).body).toBe('Mara is a pilot.');
  });

  it('a card change since the replace does not stop the undo: the text is put back under the card as it is now', async () => {
    const b = await book();
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(await findInBook(b.store, b.id, q('mara'), SCENES)));
    const { meta, body } = await b.store.readScene(b.id, b.s3.id);
    await b.store.writeScene(b.id, { ...meta, title: 'The very last' }, body);
    expect(await undoReplace(b.store, done.batchId!)).toMatchObject({ restored: 2 });
    expect(await b.store.readScene(b.id, b.s3.id)).toMatchObject({ body: 'And Mara slept.', meta: { title: 'The very last' } });
  });

  it('per scene: one scene of the batch, the others left for later', async () => {
    const b = await book();
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(await findInBook(b.store, b.id, q('mara'), SCENES)));
    expect(await undoReplace(b.store, done.batchId!, b.s3.id)).toMatchObject({ restored: 1, skipped: 0 });
    expect(await b.body(b.s3.id)).toBe('And Mara slept.');
    expect(await b.body(b.s1.id)).toContain('Nell ran');
    expect((await listReplaces(b.store, b.id))[0]).toMatchObject({ scenes: 2, undoable: 1 });
    expect(await undoReplace(b.store, done.batchId!)).toMatchObject({ restored: 1 });
    expect(await b.body(b.s1.id)).toContain('Mara ran');
  });

  it('an undo that cannot keep the current text first stops there: what it put back stays, the rest can still be undone (T5 M4)', async () => {
    const b = await book();
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(await findInBook(b.store, b.id, q('mara'), SCENES)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const keep = b.store.history.keep.bind(b.store.history);
    let calls = 0;
    const spy = vi.spyOn(b.store.history, 'keep').mockImplementation(async (...args) => (args[3] === 'restore' && ++calls === 2 ? null : keep(...args)));
    const undone = await undoReplace(b.store, done.batchId!);
    expect(undone).toMatchObject({ restored: 1, stopped: true, restoredIds: [b.s1.id] });
    expect(await b.body(b.s1.id)).toContain('Mara ran');
    expect(await b.body(b.s3.id)).toBe('And Nell slept.');
    expect((await listReplaces(b.store, b.id))[0]).toMatchObject({ scenes: 2, undoable: 1 });
    spy.mockRestore();
    expect(await undoReplace(b.store, done.batchId!)).toMatchObject({ restored: 1, stopped: false, restoredIds: [b.s3.id] });
    expect(await b.body(b.s3.id)).toBe('And Mara slept.');
  });

  it('an undo of a batch that is gone (older than the last five, or history cleared) does nothing', async () => {
    const b = await book();
    const done = await replaceInBook(b.store, b.id, q('mara'), 'Nell', replaceAllOf(await findInBook(b.store, b.id, q('mara'), SCENES)));
    await b.store.history.clearHistory(b.id);
    expect(await undoReplace(b.store, done.batchId!)).toEqual({ restored: 0, skipped: 0, skippedChanged: 0, skippedNoVersion: 0, skippedConflict: 0, stopped: false, gone: true, restoredIds: [] });
    expect(await b.body(b.s3.id)).toBe('And Nell slept.');
  });
});

describe('listReplaces: earlier replaces on this device', () => {
  it(`lists the newest ${REPLACES_KEPT}, newest first; older ones are let go`, async () => {
    const b = await book();
    const ids: string[] = [];
    for (let i = 0; i < REPLACES_KEPT + 2; i++) {
      const from = i % 2 ? 'Nell' : 'Mara';
      const to = i % 2 ? 'Mara' : 'Nell';
      const found = await findInBook(b.store, b.id, q(from, { matchCase: true }), SCENES);
      ids.push((await replaceInBook(b.store, b.id, q(from, { matchCase: true }), to, replaceAllOf(found))).batchId!);
    }
    const list = await listReplaces(b.store, b.id);
    expect(list.map((r) => r.id)).toEqual(ids.slice(-REPLACES_KEPT).reverse());
    expect(list[0]).toMatchObject({ find: 'Mara', replace: 'Nell', matchCase: true, wholeWords: false, scenes: 2, undoable: 2 });
    expect(await b.store.history.db.batches.get(ids[0]!)).toBeUndefined();
    expect(await listReplaces(b.store, b.other)).toEqual([]);
  });
});

describe('a replace that leaves a text blank, or starts from one (T5 review I1)', () => {
  const S = { notePages: false, bible: false };
  async function blankBook(first: string) {
    const store = new ProjectStore(`search-blank-${Date.now()}-${n++}`);
    await store.open();
    const id = (await store.createProject('B', 'novel')).id;
    const a = await store.createScene(id, null, 'A', 'text', first);
    const b = await store.createScene(id, null, 'B', 'text', 'Mara TK ran.');
    const body = async (x: string) => parseSceneFile((await store.readItem(id, x))!.text).body;
    return { store, id, a, b, body };
  }

  it('a replace that empties a scene can be undone as a whole: both scenes come back', async () => {
    const { store, id, a, b, body } = await blankBook('TK');
    const found = await findInBook(store, id, q('TK'), S);
    const r = await replaceInBook(store, id, q('TK'), '', replaceAllOf(found));
    expect(r).toMatchObject({ scenes: 2, stopped: false });
    expect(await body(a.id)).toBe('');
    const u = await undoReplace(store, r.batchId!);
    expect(u).toMatchObject({ restored: 2, stopped: false, skipped: 0 });
    expect(await body(a.id)).toBe('TK');
    expect(await body(b.id)).toBe('Mara TK ran.');
  });

  it('a replace in a text the editor reads as words but trim() calls blank (no-break spaces) does not stop the run, and is undone', async () => {
    const { store, id, a, b, body } = await blankBook('  ');
    const found = await findInBook(store, id, q(' '), S);
    expect(found.scenes.map((s) => s.itemId)).toEqual([a.id]);
    const r = await replaceInBook(store, id, q(' '), 'x', replaceAllOf(found));
    expect(r).toMatchObject({ scenes: 1, stopped: false });
    const kept = await store.history.listVersions(id, a.id);
    expect(kept[0]).toMatchObject({ reason: 'replace' });
    expect(await body(a.id)).toBe('xx');
    expect(await undoReplace(store, r.batchId!)).toMatchObject({ restored: 1, stopped: false });
    expect(await body(a.id)).toBe('  ');
    expect(await body(b.id)).toBe('Mara TK ran.');
  });
});
