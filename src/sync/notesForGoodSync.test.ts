// Step 11, T2 (preflight section E): a note in the trash deleted for good, across devices. The
// marker (a trash event with `forGood` and `gone`) removes exactly the files it names, on every
// device and in the storage; no device on this build pushes one back; and words the deleting
// device had not seen (a reply or an edit made elsewhere) survive as a loose note.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { OfflineError, type StorageProvider } from '../storage/types';
import { isNotePath, noteIdOf, notePath } from '../project/paths';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import { foldNotes, goneOf, isForGood, type Note } from '../notes/fold';
import type { NoteEvent } from '../notes/types';
import * as today from './syncEngine';
import * as before from './testing/engineBeforeNoteDelete';

// NOTES_ENGINE=before runs these cases over the engine frozen before this task: they must fail there.
const { linkProject, openRemoteProject, syncOnce } = process.env.NOTES_ENGINE === 'before' ? before : today;

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`notes-for-good-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

let tickAt = Date.parse('2026-12-08T09:00:00.000Z');
const tick = () => new Date((tickAt += 1000)).toISOString();
let seq = 0;
const nid = () => `fg${String(seq++).padStart(10, '0')}`;
type EventInput = Omit<NoteEvent, 'id' | 'source' | 'at' | 'text'> & Partial<Pick<NoteEvent, 'id' | 'source' | 'at' | 'text'>>;
const ev = (e: EventInput): NoteEvent => ({ id: nid(), source: 'writer', at: tick(), text: '', ...e });
function newNote(text: string): NoteEvent {
  const id = nid();
  return ev({ id, kind: 'note', note: id, target: null, on: '', text });
}

interface Dev {
  store: ProjectStore;
  provider: StorageProvider;
}
const eventsOf = async (store: ProjectStore, id: string) => (await store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
const notesOf = async (store: ProjectStore, id: string): Promise<Note[]> => foldNotes(await eventsOf(store, id));
const noteIds = async (store: ProjectStore, id: string) => (await store.filePaths(id)).flatMap((p) => noteIdOf(p) ?? []).sort();
const shown = async (store: ProjectStore, id: string) => (await notesOf(store, id)).map((x) => [x.text, x.trashed, x.missingNote === true]);

/** Three devices over one memory storage: A has linked a novel with one scene, B and C have opened it. */
async function devices() {
  const backing: MemoryBacking = new Map();
  const make = async (): Promise<Dev> => ({ store: await newStore(), provider: new MemoryProvider(backing) });
  const [A, B, C] = [await make(), await make(), await make()];
  const m = await A.store.createProject('Three', 'novel');
  const s1 = await A.store.createScene(m.id, null, 'One');
  await A.store.writeScene(m.id, s1, 'The lighthouse was dark.');
  const { ref } = await linkProject(A.store, A.provider, m.id);
  await openRemoteProject(B.store, B.provider, ref);
  await openRemoteProject(C.store, C.provider, ref);
  const remote = () => backing.get(ref.id)!.files;
  const remoteNotes = () => [...remote().keys()].flatMap((p) => noteIdOf(p) ?? []).sort();
  const sync = async (...devs: Dev[]) => {
    for (const d of devs) expect(await syncOnce(d.store, d.provider, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
  };
  /** Every device, until a round moves nothing; fails if that takes more than six rounds. */
  const settle = async (...devs: Dev[]) => {
    for (let round = 0; round < 6; round++) {
      let moved = 0;
      for (const d of devs) {
        const r = await syncOnce(d.store, d.provider, m.id);
        expect(r).toMatchObject({ outcome: 'ok', conflicts: 0 });
        moved += r.pushed + r.pulled;
      }
      if (moved === 0) return;
    }
    throw new Error('the devices did not settle in six rounds');
  };
  /** A note with a reply, written on A and synced to all; then moved to the trash on A (not yet synced). */
  const trashedNote = async () => {
    const head = newNote('Check the tide times.');
    const reply = ev({ kind: 'reply', note: head.id, text: 'Thursday, 06:12.' });
    await A.store.addNoteEvent(m.id, head);
    await A.store.addNoteEvent(m.id, reply);
    await settle(A, B, C);
    const trash = ev({ kind: 'trash', note: head.id });
    await A.store.addNoteEvent(m.id, trash);
    return { head, reply, trash };
  };
  const markerOf = async (d: Dev) => (await eventsOf(d.store, m.id)).filter(isForGood);
  return { A, B, C, id: m.id, ref, s1, remote, remoteNotes, sync, settle, trashedNote, markerOf, backing };
}

describe('a note deleted for good, on two devices', () => {
  it('delete on A, B clean: the named files leave A, the storage and B; the marker stays on all; nothing else moves', async () => {
    const { A, B, id, s1, remoteNotes, settle, trashedNote, markerOf } = await devices();
    const other = newNote('Another note, untouched.');
    await A.store.addNoteEvent(id, other);
    const { head, reply, trash } = await trashedNote();
    await settle(A, B);
    expect((await shown(B.store, id)).sort()).toEqual([['Another note, untouched.', false, false], ['Check the tide times.', true, false]]);

    await A.store.deleteNoteForGood(id, head.id);
    const [marker] = await markerOf(A);
    expect(goneOf(marker!).sort()).toEqual([head.id, reply.id, trash.id].sort());
    // A's pass pushes the marker and removes the three files from the storage.
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ outcome: 'ok', pushed: 4, pulled: 0, conflicts: 0 });
    expect(remoteNotes()).toEqual([other.id, marker!.id].sort());
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    // B's pass pulls the marker and removes its own copies; it pushes nothing back.
    expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 4, conflicts: 0 });
    for (const d of [A, B]) {
      expect(await noteIds(d.store, id)).toEqual([other.id, marker!.id].sort());
      expect(await shown(d.store, id)).toEqual([['Another note, untouched.', false, false]]);
      expect((await d.store.syncSnapshot(id)).tombstones).toEqual([]);
      expect((await d.store.readScene(id, s1.id)).body).toBe('The lighthouse was dark.');
      expect(await d.store.listConflicts(id)).toEqual([]);
    }
    expect(remoteNotes()).toEqual([other.id, marker!.id].sort());
    // And it stays so: nothing moves on any later pass.
    for (let i = 0; i < 2; i++) for (const d of [A, B]) expect(await syncOnce(d.store, d.provider, id)).toMatchObject({ pushed: 0, pulled: 0 });
    // Nothing of a note went into History on the way.
    for (const d of [A, B]) expect(JSON.stringify(await d.store.history.db.texts.toArray())).not.toContain('tide times');
  });

  it('B syncs before A has removed the files from the storage (A went offline after pushing the marker): B removes them there', async () => {
    const { A, B, id, remoteNotes, settle, trashedNote, markerOf, backing } = await devices();
    const { head } = await trashedNote();
    await settle(A, B);
    await A.store.deleteNoteForGood(id, head.id);
    const [marker] = await markerOf(A);
    // A's storage answers the write of the marker and then drops out: no removal reaches it.
    class Cut extends MemoryProvider {
      override async remove(): Promise<void> {
        throw new OfflineError();
      }
    }
    expect(await syncOnce(A.store, new Cut(backing), id)).toMatchObject({ outcome: 'offline' });
    expect(remoteNotes()).toHaveLength(4);
    expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ outcome: 'ok', pushed: 3, pulled: 4 });
    expect(remoteNotes()).toEqual([marker!.id]);
    expect(await noteIds(B.store, id)).toEqual([marker!.id]);
    // A, back, finds them gone and drops what it had noted.
    await settle(A, B);
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(remoteNotes()).toEqual([marker!.id]);
  });

  it('a new device opening the book while the storage still holds the named files does not show the note, and clears them', async () => {
    const { A, B, id, ref, remote, remoteNotes, sync, settle, trashedNote, markerOf, backing } = await devices();
    const { head, reply } = await trashedNote();
    await settle(A, B);
    const kept = new Map([...remote()].filter(([p]) => isNotePath(p)).map(([p, f]) => [p, f.text]));
    await A.store.deleteNoteForGood(id, head.id);
    await sync(A);
    const [marker] = await markerOf(A);
    // Two of the files are put back in the storage (an older build did, or a restore of the folder).
    const raw = new MemoryProvider(backing);
    await raw.write(ref, notePath(head.id), kept.get(notePath(head.id))!, null);
    await raw.write(ref, notePath(reply.id), kept.get(notePath(reply.id))!, null);
    const D: Dev = { store: await newStore(), provider: new MemoryProvider(backing) };
    await openRemoteProject(D.store, D.provider, ref);
    // Even before its first pass the note is in no list: the marker is final.
    expect(await shown(D.store, id)).toEqual([]);
    await sync(D);
    expect(await noteIds(D.store, id)).toEqual([marker!.id]);
    expect(remoteNotes()).toEqual([marker!.id]);
    // A, which never saw them come back, pulls nothing: the note stays deleted there too.
    await settle(A, B, D);
    for (const d of [A, B, D]) expect(await noteIds(d.store, id)).toEqual([marker!.id]);
    expect(await shown(A.store, id)).toEqual([]);
  });

  it('the files put back while A still waits to remove them (a tombstone, another revision, the same words): removed, and no loose note is made of them', async () => {
    const { A, id, ref, remote, remoteNotes, sync, settle, trashedNote, markerOf, backing } = await devices();
    const { head } = await trashedNote();
    await sync(A);
    const text = remote().get(notePath(head.id))!.text;
    await A.store.deleteNoteForGood(id, head.id);
    // Rewritten in the storage before A's pass: another revision than A's tombstone names.
    await new MemoryProvider(backing).write(ref, notePath(head.id), text, remote().get(notePath(head.id))!.revision);
    await settle(A);
    const [marker] = await markerOf(A);
    expect(remoteNotes()).toEqual([marker!.id]);
    expect(await noteIds(A.store, id)).toEqual([marker!.id]);
    expect(await shown(A.store, id)).toEqual([]);
  });

  it('other words at a named path (a hand edit, a duplicate) are kept as a loose note before the file goes', async () => {
    const { A, B, id, ref, remote, remoteNotes, settle, trashedNote, markerOf, backing } = await devices();
    const { head, reply } = await trashedNote();
    await settle(A, B);
    await A.store.deleteNoteForGood(id, head.id);
    const raw = new MemoryProvider(backing);
    // The note's file is replaced by hand with other words; the reply's by a note event of another note.
    await raw.write(ref, notePath(head.id), 'Words typed over the note by hand.', remote().get(notePath(head.id))!.revision);
    const stray = serializeNoteFile({ id: reply.id, kind: 'reply', note: 'someothernote', source: 'writer', at: tick(), text: 'A reply of another note.' });
    await raw.write(ref, notePath(reply.id), stray, remote().get(notePath(reply.id))!.revision);
    await settle(A, B);
    const [marker] = await markerOf(A);
    for (const d of [A, B]) {
      expect((await shown(d.store, id)).sort()).toEqual([
        ['A reply of another note.', false, false],
        ['Words typed over the note by hand.', false, false],
      ]);
      expect((await noteIds(d.store, id)).includes(head.id) || (await noteIds(d.store, id)).includes(reply.id)).toBe(false);
    }
    expect(remoteNotes()).toHaveLength(3);
    expect(remoteNotes()).toContain(marker!.id);
  });

  it('a marker that names a file of another note (not one the app writes) loses no words: they are kept as a loose note', async () => {
    const { A, B, id, ref, sync, settle, backing } = await devices();
    const mine = newNote('A note of its own.');
    const victim = newNote('Words another marker tries to take.');
    await A.store.addNoteEvent(id, mine);
    await A.store.addNoteEvent(id, victim);
    await settle(A, B);
    const crafted = ev({ kind: 'trash', note: mine.id, extra: { forGood: true, gone: [mine.id, victim.id] } });
    await new MemoryProvider(backing).write(ref, notePath(crafted.id), serializeNoteFile(crafted), null);
    await settle(A, B);
    // Each device that held the words keeps them itself (it cannot know another did): one loose note per device, the same on both.
    for (const d of [A, B]) {
      const notes = await shown(d.store, id);
      expect(notes.length).toBeGreaterThanOrEqual(1);
      expect(notes.length).toBeLessThanOrEqual(2);
      expect(new Set(notes.map((x) => JSON.stringify(x)))).toEqual(new Set([JSON.stringify(['Words another marker tries to take.', false, false])]));
    }
    expect(await noteIds(A.store, id)).toEqual(await noteIds(B.store, id));
    await sync(A, B);
  });

  it('a note file no marker names is still pushed again when the storage loses it, marker or no marker', async () => {
    const { A, B, id, ref, remote, sync, settle, trashedNote } = await devices();
    const other = newNote('Keep me.');
    await A.store.addNoteEvent(id, other);
    const { head } = await trashedNote();
    await settle(A, B);
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A, B);
    await A.provider.remove(ref, notePath(other.id), remote().get(notePath(other.id))!.revision);
    await sync(B);
    expect(remote().has(notePath(other.id))).toBe(true);
    for (const d of [A, B]) expect(await shown(d.store, id)).toEqual([['Keep me.', false, false]]);
  });

  it('the storage’s project.json refused (a newer format): nothing is pulled, and a named file here is still not pushed back', async () => {
    const { A, B, id, ref, remote, remoteNotes, settle, trashedNote, markerOf, backing } = await devices();
    const { head } = await trashedNote();
    await settle(A, B);
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A);
    const [marker] = await markerOf(A);
    // B holds the marker and the note's files again (as a pass cut off after the marker was pulled would leave it).
    await B.store.writeRawFile(id, notePath(marker!.id), serializeNoteFile(marker!));
    const manifest = JSON.parse(remote().get('project.json')!.text) as Record<string, unknown>;
    await new MemoryProvider(backing).write(ref, 'project.json', JSON.stringify({ ...manifest, formatVersion: 99 }), remote().get('project.json')!.revision);
    const r = await syncOnce(B.store, B.provider, id);
    expect(r.problem).toBe('remote-format');
    expect(remoteNotes()).toEqual([marker!.id]);
    expect(await noteIds(B.store, id)).toEqual([marker!.id]);
  });

  it('named files written to a device again, never pushed (a restored copy of the database, a hand-made import): removed on its next pass, not pushed', async () => {
    const { A, B, id, remote, remoteNotes, settle, trashedNote, markerOf } = await devices();
    const { head, reply } = await trashedNote();
    await settle(A, B);
    const texts = [head, reply].map((e) => [notePath(e.id), remote().get(notePath(e.id))!.text] as const);
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A, B);
    const [marker] = await markerOf(A);
    for (const [path, text] of texts) await B.store.writeRawFile(id, path, text);
    expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 2 });
    expect(await noteIds(B.store, id)).toEqual([marker!.id]);
    expect(remoteNotes()).toEqual([marker!.id]);
    expect((await B.store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a book with no marker is synced as before, also when a note holds the marker’s key as a word', async () => {
    const { A, B, id, settle } = await devices();
    await A.store.addNoteEvent(id, newNote('The word forGood in a note is not a marker.'));
    await B.store.addNoteEvent(id, newNote('From B.'));
    await settle(A, B);
    for (const d of [A, B]) expect((await shown(d.store, id)).map((x) => x[0]).sort()).toEqual(['From B.', 'The word forGood in a note is not a marker.']);
  });
});

describe('a note deleted for good, on three devices', () => {
  it('C offline with a reply A never saw: the note goes everywhere, the reply survives everywhere as a loose note', async () => {
    const { A, B, C, id, remoteNotes, settle, trashedNote, markerOf } = await devices();
    const { head } = await trashedNote();
    await settle(A, B, C);
    // C, offline: a reply, and an edit of the note's own words.
    const unseen = ev({ kind: 'reply', note: head.id, text: 'Written on the train.' });
    const edit = ev({ kind: 'edit', note: head.id, base: [head.id], text: 'Check the tide times for Thursday.' });
    await C.store.addNoteEvent(id, unseen);
    await C.store.addNoteEvent(id, edit);
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A, B);
    await settle(C, A, B);
    const [marker] = await markerOf(A);
    const want = [marker!.id, unseen.id, edit.id].sort();
    for (const d of [A, B, C]) {
      expect(await noteIds(d.store, id)).toEqual(want);
      expect((await shown(d.store, id)).sort()).toEqual([
        ['Check the tide times for Thursday.', false, true],
        ['Written on the train.', false, true],
      ]);
      expect((await notesOf(d.store, id)).every((x) => x.noteDeleted && x.target === null)).toBe(true);
    }
    expect(remoteNotes()).toEqual(want);
  });

  it('C offline, never having seen the note in the trash, with nothing new of its own: nothing comes back', async () => {
    const { A, B, C, id, remoteNotes, settle, markerOf } = await devices();
    const head = newNote('Check the tide times.');
    const reply = ev({ kind: 'reply', note: head.id, text: 'Thursday, 06:12.' });
    await A.store.addNoteEvent(id, head);
    await A.store.addNoteEvent(id, reply);
    await settle(A, B, C);
    // C goes offline here: it holds the note, open. A trashes it and deletes it for good.
    await A.store.addNoteEvent(id, ev({ kind: 'trash', note: head.id }));
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A, B);
    const [marker] = await markerOf(A);
    expect(remoteNotes()).toEqual([marker!.id]);
    expect(await shown(C.store, id)).toEqual([['Check the tide times.', false, false]]);
    // C comes back: one pass, nothing pushed.
    expect(await syncOnce(C.store, C.provider, id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 3 });
    expect(remoteNotes()).toEqual([marker!.id]);
    await settle(A, B, C);
    for (const d of [A, B, C]) {
      expect(await noteIds(d.store, id)).toEqual([marker!.id]);
      expect(await shown(d.store, id)).toEqual([]);
    }
  });

  it('C offline with events that hold no words (resolve, colour, a restore): they are leftovers, removed everywhere, and the note does not come back', async () => {
    const { A, B, C, id, remoteNotes, settle, trashedNote, markerOf } = await devices();
    const { head } = await trashedNote();
    await settle(A, B, C);
    const pushed = ev({ kind: 'colour', note: head.id, colour: 'pink' });
    await C.store.addNoteEvent(id, pushed);
    await A.store.deleteNoteForGood(id, head.id);
    // C pushes one of them before it hears of the deletion; the others are still on C alone.
    await C.store.addNoteEvent(id, ev({ kind: 'restore', note: head.id }));
    await C.store.addNoteEvent(id, ev({ kind: 'resolve', note: head.id }));
    await settle(A, B);
    await settle(C, A, B);
    const [marker] = await markerOf(A);
    for (const d of [A, B, C]) {
      expect(await noteIds(d.store, id)).toEqual([marker!.id]);
      expect(await shown(d.store, id)).toEqual([]);
      expect((await d.store.syncSnapshot(id)).tombstones).toEqual([]);
    }
    expect(remoteNotes()).toEqual([marker!.id]);
  });

  it('C pushed a reply to the storage that A had not pulled when it deleted: the reply is never removed', async () => {
    const { A, B, C, id, settle, sync, trashedNote } = await devices();
    const { head } = await trashedNote();
    await settle(A, B, C);
    const unseen = ev({ kind: 'reply', note: head.id, text: 'Pushed before A looked.' });
    await C.store.addNoteEvent(id, unseen);
    await sync(C);
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A, B, C);
    for (const d of [A, B, C]) expect(await shown(d.store, id)).toEqual([['Pushed before A looked.', false, true]]);
  });

  it('the loose note left of a deleted note can be trashed and deleted for good from any device; then nothing is left but markers', async () => {
    const { A, B, C, id, remoteNotes, settle, trashedNote, markerOf } = await devices();
    const { head } = await trashedNote();
    await settle(A, B, C);
    const unseen = ev({ kind: 'reply', note: head.id, text: 'Written on the train.' });
    await C.store.addNoteEvent(id, unseen);
    await A.store.deleteNoteForGood(id, head.id);
    await settle(A, B, C);
    await B.store.addNoteEvent(id, ev({ kind: 'trash', note: head.id, about: unseen.id }));
    await B.store.deleteNoteForGood(id, unseen.id);
    await settle(B, A, C);
    const markers = (await markerOf(B)).map((m) => m.id).sort();
    expect(markers).toHaveLength(2);
    for (const d of [A, B, C]) {
      expect(await noteIds(d.store, id)).toEqual(markers);
      expect(await shown(d.store, id)).toEqual([]);
    }
    expect(remoteNotes()).toEqual(markers);
  });

  it('two devices delete the same note for good at once: both markers stay, and all three agree', async () => {
    const { A, B, C, id, remoteNotes, settle, trashedNote, markerOf } = await devices();
    const { head } = await trashedNote();
    await settle(A, B, C);
    const late = ev({ kind: 'reply', note: head.id, text: 'B alone had this reply.' });
    await B.store.addNoteEvent(id, late);
    await A.store.deleteNoteForGood(id, head.id);
    await B.store.deleteNoteForGood(id, head.id);
    await settle(A, B, C);
    const markers = (await markerOf(C)).map((m) => m.id).sort();
    expect(markers).toHaveLength(2);
    for (const d of [A, B, C]) {
      expect(await noteIds(d.store, id)).toEqual(markers);
      expect(await shown(d.store, id)).toEqual([]);
    }
    expect(remoteNotes()).toEqual(markers);
  });
});
