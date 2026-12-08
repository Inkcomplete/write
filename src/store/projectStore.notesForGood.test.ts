// Step 11, preflight section E: a note in the trash deleted for good. The one act in the app that
// removes note files: it writes a marker (a trash event with `forGood` and `gone`) and removes
// exactly the files the marker names, in one transaction, and only for a note that is in the trash.
import { describe, expect, it } from 'vitest';
import { NotFoundError, NotInTrashError, ProjectStore } from './projectStore';
import { foldNotes, goneOf, isForGood, sumsOf, wordsSum } from '../notes/fold';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import type { NoteEvent } from '../notes/types';
import { noteIdOf, notePath } from '../project/paths';

const T = (n: number) => new Date(Date.UTC(2026, 11, 6, 9, 0, n)).toISOString();
const N1 = 'n1aaaaaaaaaa';
const N2 = 'n2bbbbbbbbbb';
const R1 = 'r1cccccccccc';
const R2 = 'r2dddddddddd';
const X1 = 'x1eeeeeeeeee';
const X2 = 'x2ffffffffff';

const head = (id: string, text: string, at: string): NoteEvent => ({ id, kind: 'note', note: id, target: null, on: '', source: 'writer', at, text });
const ev = (id: string, e: Partial<NoteEvent> & Pick<NoteEvent, 'kind' | 'note'>, at: string): NoteEvent => ({ id, source: 'writer', at, text: '', ...e });

let n = 0;
async function fresh() {
  const store = new ProjectStore(`notes-for-good-${Date.now()}-${n++}`);
  await store.open();
  const m = await store.createProject('The Salt Road', 'novel');
  const scene = await store.createScene(m.id, null, 'One');
  await store.writeScene(m.id, scene, 'The lighthouse was dark.');
  const id = m.id;
  const events = async () => (await store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
  const notePaths = async () => (await store.filePaths(id)).filter((p) => noteIdOf(p) !== null).sort();
  const tombstones = async () => (await store.syncSnapshot(id)).tombstones.sort((a, b) => (a.path < b.path ? -1 : 1));
  /** Marks a note file as pushed, at a revision named after it. */
  const pushed = async (eventId: string) => {
    const row = (await store.db.files.get([id, notePath(eventId)]))!;
    await store.markPushed(id, row.path, row.localRev, `rev-${eventId}`, row.text);
  };
  /** A note with a reply, in the trash; and a second, open note. */
  const book = async () => {
    await store.addNoteEvent(id, head(N1, 'Check the tide times.', T(1)));
    await store.addNoteEvent(id, ev(R1, { kind: 'reply', note: N1, text: 'Thursday, 06:12.' }, T(2)));
    await store.addNoteEvent(id, ev(X1, { kind: 'trash', note: N1 }, T(3)));
    await store.addNoteEvent(id, head(N2, 'Another note.', T(4)));
    await store.addNoteEvent(id, ev(R2, { kind: 'reply', note: N2, text: 'Its reply.' }, T(5)));
  };
  return { store, id, events, notePaths, tombstones, pushed, book };
}

describe('deleteNoteForGood', () => {
  it('writes the marker and removes exactly the files it names, leaving a tombstone for each that was ever pushed', async () => {
    const { store, id, events, notePaths, tombstones, pushed, book } = await fresh();
    await book();
    await pushed(N1);
    await pushed(R1);
    // X1 (the trash event) was never pushed: no tombstone for it.
    const others = (await store.db.files.where('projectId').equals(id).toArray()).filter((r) => ![N1, R1, X1].includes(noteIdOf(r.path) ?? ''));
    await store.deleteNoteForGood(id, N1);

    const left = await events();
    const marker = left.find(isForGood)!;
    expect(marker).toMatchObject({ kind: 'trash', note: N1, text: '', source: 'writer' });
    expect(marker.about).toBeUndefined();
    expect(goneOf(marker).sort()).toEqual([N1, R1, X1].sort());
    expect(await notePaths()).toEqual([notePath(N2), notePath(R2), notePath(marker.id)].sort());
    expect(await tombstones()).toEqual([
      { path: notePath(N1), remoteRev: `rev-${N1}` },
      { path: notePath(R1), remoteRev: `rev-${R1}` },
    ]);
    // The marker is a change to be pushed; it reads back as a plain trash event with two more keys.
    const row = (await store.db.files.get([id, notePath(marker.id)]))!;
    expect([row.dirty, row.remoteRev]).toEqual([true, null]);
    expect(row.text).toBe(serializeNoteFile(marker));
    expect(row.text).toContain('forGood: true');
    // Later than every event of the note, so an older build shows the note in its trash.
    expect(Date.parse(marker.at)).toBeGreaterThan(Date.parse(T(3)));
    // Nothing else is touched: the scene, project.json, the other note, byte for byte and row for row.
    const after = (await store.db.files.where('projectId').equals(id).toArray()).filter((r) => r.path !== row.path);
    expect(after).toEqual(others);
    // The note is in no list; the other is as it was.
    expect(foldNotes(left).map((x) => [x.id, x.replies.length])).toEqual([[N2, 1]]);
    // Nothing of a note is kept in History.
    expect(JSON.stringify([await store.history.db.versions.toArray(), await store.history.db.texts.toArray()])).not.toContain('tide times');
  });

  it('is refused unless the note is in the trash: an open note, a resolved one, a restored one, a reply, an unknown id; nothing is written', async () => {
    const { store, id, pushed, book } = await fresh();
    await book();
    await pushed(N2);
    const rows = () => store.db.files.where('projectId').equals(id).toArray();
    const was = await rows();
    await expect(store.deleteNoteForGood(id, N2)).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.deleteNoteForGood(id, R1)).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.deleteNoteForGood(id, 'nosuchnote00')).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.deleteNoteForGood(id, '../project')).rejects.toBeInstanceOf(NotInTrashError);
    expect(await rows()).toEqual(was);
    // Resolved is not trashed.
    await store.addNoteEvent(id, ev('s1gggggggggg', { kind: 'resolve', note: N2 }, T(6)));
    await expect(store.deleteNoteForGood(id, N2)).rejects.toBeInstanceOf(NotInTrashError);
    // Restored: the newest of trash and restore decides.
    await store.addNoteEvent(id, ev(X2, { kind: 'restore', note: N1 }, T(7)));
    const restored = await rows();
    await expect(store.deleteNoteForGood(id, N1)).rejects.toBeInstanceOf(NotInTrashError);
    expect(await rows()).toEqual(restored);
    expect((await store.syncSnapshot(id)).tombstones).toEqual([]);
    await expect(store.deleteNoteForGood('nosuchbook00', N1)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a second call for the same note is refused, and writes no second marker', async () => {
    const { store, id, events, book } = await fresh();
    await book();
    await store.deleteNoteForGood(id, N1);
    await expect(store.deleteNoteForGood(id, N1)).rejects.toBeInstanceOf(NotInTrashError);
    expect((await events()).filter(isForGood)).toHaveLength(1);
  });

  it('a trashed reply of an open note has no deletion of its own: the note is not in the trash', async () => {
    const { store, id, book, notePaths } = await fresh();
    await book();
    await store.addNoteEvent(id, ev(X2, { kind: 'trash', note: N2, about: R2 }, T(6)));
    const was = await notePaths();
    await expect(store.deleteNoteForGood(id, R2)).rejects.toBeInstanceOf(NotInTrashError);
    await expect(store.deleteNoteForGood(id, N2)).rejects.toBeInstanceOf(NotInTrashError);
    expect(await notePaths()).toEqual(was);
  });

  it('a file under notes/ that is not a readable event is never removed', async () => {
    const { store, id, book, notePaths } = await fresh();
    await book();
    await store.writeRawFile(id, notePath('zz9zz9zz9zz9'), `Plain words about ${N1}, no front matter.`);
    await store.deleteNoteForGood(id, N1);
    expect(await notePaths()).toContain(notePath('zz9zz9zz9zz9'));
  });

  it('words of a deleted note that arrive later (an unseen reply) can be moved to the trash and deleted for good in their turn', async () => {
    const { store, id, events, book, notePaths } = await fresh();
    await book();
    await store.deleteNoteForGood(id, N1);
    // Another device's reply, which this device had not seen, arrives by sync.
    await store.addNoteEvent(id, ev('u1hhhhhhhhhh', { kind: 'reply', note: N1, text: 'Written offline.' }, T(8)));
    const loose = foldNotes(await events()).find((x) => x.id === 'u1hhhhhhhhhh')!;
    expect(loose).toMatchObject({ text: 'Written offline.', missingNote: true, noteDeleted: true, trashed: false });
    await expect(store.deleteNoteForGood(id, loose.id)).rejects.toBeInstanceOf(NotInTrashError);
    await store.addNoteEvent(id, ev('u2iiiiiiiiii', { kind: 'trash', note: N1, about: loose.id }, T(9)));
    await store.deleteNoteForGood(id, loose.id);
    const left = await events();
    const markers = left.filter(isForGood);
    expect(markers).toHaveLength(2);
    expect(markers.every((m) => m.note === N1)).toBe(true);
    expect(markers.flatMap(goneOf).sort()).toEqual([N1, R1, X1, 'u1hhhhhhhhhh', 'u2iiiiiiiiii'].sort());
    expect(foldNotes(left).map((x) => x.id)).toEqual([N2]);
    expect(await notePaths()).toEqual([notePath(N2), notePath(R2), ...markers.map((m) => notePath(m.id))].sort());
  });

  it('a reply whose note has only not arrived is not deleted for good, in the trash or not', async () => {
    const { store, id, events } = await fresh();
    await store.addNoteEvent(id, ev(R1, { kind: 'reply', note: N1, text: 'Its note is on its way.' }, T(2)));
    await store.addNoteEvent(id, ev(X1, { kind: 'trash', note: N1, about: R1 }, T(3)));
    expect(foldNotes(await events())[0]).toMatchObject({ id: R1, trashed: true, missingNote: true });
    await expect(store.deleteNoteForGood(id, R1)).rejects.toBeInstanceOf(NotInTrashError);
    expect((await events()).length).toBe(2);
  });
});

describe('deleteTrashedNotesForGood', () => {
  it('deletes every note in the trash, one marker each, and nothing that is not in the trash', async () => {
    const { store, id, events, book, pushed, tombstones } = await fresh();
    await book();
    const N3 = 'n3jjjjjjjjjj';
    await store.addNoteEvent(id, head(N3, 'Third.', T(6)));
    await store.addNoteEvent(id, ev(X2, { kind: 'trash', note: N3 }, T(7)));
    await pushed(N3);
    expect(await store.deleteTrashedNotesForGood(id)).toEqual({ removed: 2 });
    const left = await events();
    const markers = left.filter(isForGood);
    expect(markers.map((m) => m.note).sort()).toEqual([N1, N3]);
    expect(goneOf(markers.find((m) => m.note === N3)!).sort()).toEqual([N3, X2].sort());
    expect(foldNotes(left).map((x) => x.id)).toEqual([N2]);
    expect(await tombstones()).toEqual([{ path: notePath(N3), remoteRev: `rev-${N3}` }]);
    // Nothing in the trash: nothing to do, nothing written.
    const was = await store.db.files.where('projectId').equals(id).toArray();
    expect(await store.deleteTrashedNotesForGood(id)).toEqual({ removed: 0 });
    expect(await store.db.files.where('projectId').equals(id).toArray()).toEqual(was);
  });
});

// Fix round 2 (re-review N1): only the notes that were asked about, and of those only what is still in the trash.
describe('deleteTrashedNotesForGood, given the notes that were asked about', () => {
  it('deletes those of them still in the trash; a note in the trash that was not asked about stays, as does one restored or unknown', async () => {
    const { store, id, events, book } = await fresh();
    await book();
    const N3 = 'n3jjjjjjjjjj';
    await store.addNoteEvent(id, head(N3, 'Trashed on another device.', T(6)));
    await store.addNoteEvent(id, ev(X2, { kind: 'trash', note: N3 }, T(7)));
    // Asked about N1 (in the trash), N2 (never in it) and a note that is not here at all; N3 was not asked about.
    expect(await store.deleteTrashedNotesForGood(id, [N1, N2, 'nothere00000'])).toEqual({ removed: 1 });
    const left = await events();
    expect(left.filter(isForGood).map((m) => m.note)).toEqual([N1]);
    expect(foldNotes(left).map((x) => [x.id, x.trashed]).sort()).toEqual([[N2, false], [N3, true]]);
    // None of them in the trash any more: nothing written.
    const was = await store.db.files.where('projectId').equals(id).toArray();
    expect(await store.deleteTrashedNotesForGood(id, [N1, N2])).toEqual({ removed: 0 });
    expect(await store.deleteTrashedNotesForGood(id, [])).toEqual({ removed: 0 });
    expect(await store.db.files.where('projectId').equals(id).toArray()).toEqual(was);
  });
});

describe('applyNoteGone (the sync engine: a file a marker names, on a device that still holds it)', () => {
  it('removes the row only as it was seen, with a tombstone at the revision given, and keeps nothing', async () => {
    const { store, id, book, pushed, tombstones } = await fresh();
    await book();
    await pushed(R1);
    const row = (await store.db.files.get([id, notePath(R1)]))!;
    expect(await store.applyNoteGone(id, notePath(R1), row.localRev + 1, 'rev-x')).toBe(false);
    expect(await store.db.files.get([id, notePath(R1)])).toEqual(row);
    expect(await store.applyNoteGone(id, notePath(R1), row.localRev, 'rev-listed')).toBe(true);
    expect(await store.db.files.get([id, notePath(R1)])).toBeUndefined();
    expect(await tombstones()).toEqual([{ path: notePath(R1), remoteRev: 'rev-listed' }]);
    // Absent from the storage: no tombstone, and one left by an earlier pass is dropped.
    const x = (await store.db.files.get([id, notePath(X1)]))!;
    expect(await store.applyNoteGone(id, notePath(X1), x.localRev, null)).toBe(true);
    expect(await store.applyNoteGone(id, notePath(R1), 0, null)).toBe(true);
    expect(await tombstones()).toEqual([]);
  });

  it('never a path outside notes/', async () => {
    const { store, id } = await fresh();
    const scene = (await store.filePaths(id)).find((p) => p.startsWith('manuscript/'))!;
    const row = (await store.db.files.get([id, scene]))!;
    await expect(store.applyNoteGone(id, scene, row.localRev, null)).rejects.toThrow();
    await expect(store.applyNoteGone(id, 'project.json', 1, null)).rejects.toThrow();
    expect(await store.db.files.get([id, scene])).toEqual(row);
  });
});

// Fix round 1 (review I1): the marker says what words each named file held.
describe('the marker of deleteNoteForGood', () => {
  it('gives a sum of the words of every file it names, in step with gone', async () => {
    const { store, id, events, book } = await fresh();
    await book();
    await store.deleteNoteForGood(id, N1);
    const marker = (await events()).find(isForGood)!;
    const sums = sumsOf(marker);
    expect([...sums.keys()].sort()).toEqual(goneOf(marker).sort());
    expect(sums.get(N1)).toBe(wordsSum('Check the tide times.'));
    expect(sums.get(R1)).toBe(wordsSum('Thursday, 06:12.'));
    expect(sums.get(X1)).toBe(wordsSum(''));
    // It survives the file: read back from its text.
    const row = (await store.listNoteFiles(id)).find((f) => f.path === notePath(marker.id))!;
    expect([...sumsOf(parseNoteFile(row.path, row.text)!)]).toEqual([...sums]);
  });
});
