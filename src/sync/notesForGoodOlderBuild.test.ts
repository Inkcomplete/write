// Step 11, T2 (preflight section E, point 4): a note deleted for good, and a device still on the
// build before it. That device runs the sync engine frozen in ./testing/engineBeforeNoteDelete.ts,
// over providers with the folder list of that build. It reads the marker as an ordinary trash
// event; it has no rule for it, so while it still holds the note's files it pushes them back, and
// a device on this build removes them again on its next pass. Nothing is lost on either side, the
// note never comes back on a device on this build, and it all stops when the older tab reloads
// into this build. That back-and-forth is the known limit, measured here over every storage.
// What is not the previous build's here: the store and the fold.
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { S3Provider } from '../storage/s3/s3Provider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef, StorageProvider } from '../storage/types';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { isSharePath, noteIdOf } from '../project/paths';
import { parseNoteFile } from '../notes/noteFile';
import { foldNotes, isForGood } from '../notes/fold';
import type { NoteEvent } from '../notes/types';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import * as before from './testing/engineBeforeNoteDelete';

/** The folder list of the build before this step (SYNCED_FOLDERS before step 11). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash', 'notes', 'images', 'stats'] as const;
const S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
/** Each storage. */
const storages: [string, () => Connect][] = [
  [
    'the in-memory storage',
    () => {
      const backing: MemoryBacking = new Map();
      /** The in-memory provider has no folder list of its own: an older build's is laid over its listing. */
      class OlderMemory extends MemoryProvider {
        override async list(project: ProjectRef) {
          return (await super.list(project)).filter((f) => !isSharePath(f.path));
        }
      }
      return async (folders) => (folders ? new OlderMemory(backing) : new MemoryProvider(backing));
    },
  ],
  [
    'a local folder',
    () => {
      const { root } = createFakeDirectory();
      return async (folders) => {
        let saved: DirectoryHandleLike | null = null;
        const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) }, folders });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'S3-compatible storage',
    () => {
      const s3 = createFakeS3();
      return async (folders) => {
        const p = new S3Provider({ connection: async () => S3_CONNECTION, keys: async () => FAKE_S3_KEYS, fetch: s3.fetch, sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'Google Drive',
    () => {
      const drive = fakeDrive();
      return async (folders) => {
        const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'OneDrive',
    () => {
      const graph = fakeGraph();
      return async (folders) => {
        const p = new OneDriveProvider(graph.auth(), (input, init) => graph.fetch(input, init), { sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
  ],
];

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`notes-for-good-older-${Date.now()}-${n++}`);
  await store.open();
  return store;
}


let tickAt = Date.parse('2026-12-08T12:00:00.000Z');
const tick = () => new Date((tickAt += 1000)).toISOString();
let seq = 0;
const nid = () => `ob${String(seq++).padStart(10, '0')}`;
type EventInput = Omit<NoteEvent, 'id' | 'source' | 'at' | 'text'> & Partial<Pick<NoteEvent, 'id' | 'source' | 'at' | 'text'>>;
const ev = (e: EventInput): NoteEvent => ({ id: nid(), source: 'writer', at: tick(), text: '', ...e });

const eventsOf = async (store: ProjectStore, id: string) => (await store.listNoteFiles(id)).flatMap((f) => parseNoteFile(f.path, f.text) ?? []);
const shown = async (store: ProjectStore, id: string) => foldNotes(await eventsOf(store, id)).map((x) => [x.text, x.trashed]);
const noteIds = async (store: ProjectStore, id: string) => (await store.filePaths(id)).flatMap((p) => noteIdOf(p) ?? []).sort();

/** A (this build) and B (the build before) share a book with a note and a reply; A has it in the trash and deletes it for good. */
async function deletedOnA(connect: Connect) {
  const A = await newStore();
  const m = await A.createProject('Older Book', 'novel');
  const s1 = await A.createScene(m.id, null, 'One');
  await A.writeScene(m.id, s1, 'The lighthouse was dark.');
  const headId = nid();
  const head = ev({ id: headId, kind: 'note', note: headId, target: null, on: '', text: 'Check the tide times.' });
  const reply = ev({ kind: 'reply', note: headId, text: 'Thursday, 06:12.' });
  const other = nid();
  await A.addNoteEvent(m.id, head);
  await A.addNoteEvent(m.id, reply);
  await A.addNoteEvent(m.id, ev({ id: other, kind: 'note', note: other, target: null, on: '', text: 'Another note.' }));
  const today = await connect();
  const { ref } = await linkProject(A, today, m.id);
  const B = await newStore();
  const old = await connect(OLD_FOLDERS);
  await before.openRemoteProject(B, old, ref);
  const trash = ev({ kind: 'trash', note: headId });
  await A.addNoteEvent(m.id, trash);
  expect(await syncOnce(A, today, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
  expect(await before.syncOnce(B, old, m.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
  await A.deleteNoteForGood(m.id, headId);
  const marker = (await eventsOf(A, m.id)).find(isForGood)!;
  const named = [headId, reply.id, trash.id].sort();
  const stored = async () => (await today.list(ref)).flatMap((f) => noteIdOf(f.path) ?? []).sort();
  return { A, B, today, old, connect, ref, id: m.id, s1, head, reply, trash, other, marker, named, stored };
}

describe('a note deleted for good and a device on the build before it', () => {
  it('the frozen engine is the one from before: it knows no rule for a note deleted for good', async () => {
    const source = (await import('./testing/engineBeforeNoteDelete?raw')).default as string;
    expect(source).not.toMatch(/removeNamed|syncNotes|applyNoteGone|deletedForGood|noteDeletions|isForGood|notes\/fold/);
    expect(source).toContain('handleShare');
  });

  for (const [name, storage] of storages) {
    it(`over ${name}: the older device reads the marker as a trash event, pushes the files back while it holds them; this build removes them again; nothing is lost and the note never comes back here`, async () => {
      const { A, B, today, old, connect, ref, id, s1, other, marker, named, stored } = await deletedOnA(storage());
      const all = [...named, other, marker.id].sort();
      expect(await syncOnce(A, today, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await stored()).toEqual([other, marker.id].sort());

      // To a build before this one the marker is a plain trash event of the note: two more keys, nothing unreadable.
      expect(marker).toMatchObject({ kind: 'trash', note: named.includes(marker.note) ? marker.note : '', text: '' });
      expect(marker.about).toBeUndefined();

      for (let round = 0; round < 3; round++) {
        // The older device: pulls the marker (first round), and puts back the files the storage lacks.
        expect(await before.syncOnce(B, old, id)).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 3 });
        expect(await stored()).toEqual(all);
        expect(await noteIds(B, id)).toEqual(all);
        // This build: removes them again, pulls none of them, and never shows the note.
        expect(await syncOnce(A, today, id)).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 3, pulled: 0 });
        expect(await stored()).toEqual([other, marker.id].sort());
        expect(await noteIds(A, id)).toEqual([other, marker.id].sort());
        expect(await shown(A, id)).toEqual([['Another note.', false]]);
      }
      // A third device on this build, opening the book while the older one has just pushed them back, never shows it either.
      await before.syncOnce(B, old, id);
      const C = await newStore();
      const third = await connect();
      await openRemoteProject(C, third, ref);
      expect(await shown(C, id)).toEqual([['Another note.', false]]);
      expect(await syncOnce(C, third, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await noteIds(C, id)).toEqual([other, marker.id].sort());

      // The older tab reloads into this build: its copies go, and everything is still.
      expect(await syncOnce(B, today, id)).toMatchObject({ outcome: 'ok', conflicts: 0, pushed: 0, pulled: 3 });
      for (const store of [A, B, C]) {
        expect(await syncOnce(store, today, id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
        expect(await noteIds(store, id)).toEqual([other, marker.id].sort());
        expect(await shown(store, id)).toEqual([['Another note.', false]]);
        expect((await store.readScene(id, s1.id)).body).toBe('The lighthouse was dark.');
        expect(await store.listConflicts(id)).toEqual([]);
      }
      expect(await stored()).toEqual([other, marker.id].sort());
    });

    it(`over ${name}: a restore and a reply written on the older device after the deletion: the note stays deleted, the reply survives as a loose note, the text is untouched; once on this build that device keeps the restored note’s words as loose notes`, async () => {
      const { A, B, today, old, id, s1, head, other, marker, stored } = await deletedOnA(storage());
      expect(await syncOnce(A, today, id)).toMatchObject({ outcome: 'ok' });
      expect(await before.syncOnce(B, old, id)).toMatchObject({ outcome: 'ok' });
      // On the older device the note is "in the trash": the writer restores it there and replies, and edits a scene.
      const restore = ev({ kind: 'restore', note: head.id });
      const late = ev({ kind: 'reply', note: head.id, text: 'Written on the older device.' });
      await B.addNoteEvent(id, restore);
      await B.addNoteEvent(id, late);
      await B.writeScene(id, s1, 'The lighthouse was lit.');
      expect(await before.syncOnce(B, old, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      for (let i = 0; i < 2; i++) expect(await syncOnce(A, today, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect((await shown(A, id)).sort()).toEqual([['Another note.', false], ['Written on the older device.', false]]);
      expect(await noteIds(A, id)).toEqual([other, marker.id, late.id].sort());
      expect((await A.readScene(id, s1.id)).body).toBe('The lighthouse was lit.');
      // The older device, once on this build: it holds the note's files and a restore the marker did
      // not name (the writer restored the note there), so it keeps the note's words as loose notes
      // before the files go (fix round 1, I2). The note itself stays deleted, and both devices agree.
      for (let i = 0; i < 3; i++) for (const store of [B, A]) expect(await syncOnce(store, today, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      for (const store of [A, B]) {
        expect((await shown(store, id)).sort()).toEqual([['Another note.', false], ['Check the tide times.', false], ['Thursday, 06:12.', false], ['Written on the older device.', false]]);
        const ids = await noteIds(store, id);
        expect(ids).toHaveLength(5);
        for (const kept of [other, marker.id, late.id]) expect(ids).toContain(kept);
        for (const gone of [head.id, restore.id]) expect(ids).not.toContain(gone);
        expect(ids).toEqual(await noteIds(A, id));
      }
      expect(await stored()).toEqual(await noteIds(A, id));
    });

    it(`over ${name}: an older version open in another tab of the deleting device (the same database) finishes the deletion itself and loses nothing`, async () => {
      const { A, old, today, id, other, marker, stored } = await deletedOnA(storage());
      // The older tab's pass runs first on the database this build's tab has just changed.
      expect(await before.syncOnce(A, old, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
      expect(await stored()).toEqual([other, marker.id].sort());
      expect(await noteIds(A, id)).toEqual([other, marker.id].sort());
      expect(await syncOnce(A, today, id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0, conflicts: 0 });
      expect(await shown(A, id)).toEqual([['Another note.', false]]);
    });
  }
});
