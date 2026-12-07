// Note files (notes/<id>.md, step 5b) in the three storages and the sync engine: listed, synced
// both ways, never removed, never a scene, entry or trash file (constraint 4); and safe with a
// build from before this step, which lists only manuscript/, bible/ and trash/ (constraint 3,
// preflight F1 and F42).
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { GDriveProvider } from '../storage/gdriveProvider';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { OneDriveProvider } from '../storage/onedriveProvider';
import type { ProjectRef, StorageProvider } from '../storage/types';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { S3Provider } from '../storage/s3/s3Provider';
import { isNotePath, NOTE_FOLDER, noteIdOf, notePath, scenePath, splitBookPath, trashPath } from '../project/paths';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import { foldNotes, type Note } from '../notes/fold';
import { placeOf } from '../notes/place';
import type { NoteEvent, NoteTarget } from '../notes/types';
import type { DuplicateReport } from '../storage/gdriveProvider';
import { getProvider, setProviders, useStorageNotices } from '../storage/providers';
import { setStore } from '../app/store';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';

const FAKE_S3_CONNECTION = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };

/** The folder list of every build before step 5b (BOOK_FOLDERS before this step). */
const OLD_FOLDERS = ['manuscript', 'bible', 'trash'] as const;

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`notes-sync-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const AT = '2026-12-06T14:32:00.000Z';
/** A note file as the app writes it: a loose note, or a reply when `on` names a note. */
function noteText(id: string, text: string, on?: string): string {
  return on
    ? serializeNoteFile({ id, kind: 'reply', note: on, source: 'writer', at: AT, text })
    : serializeNoteFile({ id, kind: 'note', note: id, target: null, on: '', source: 'writer', at: AT, text });
}

type Connect = (folders?: readonly string[]) => Promise<StorageProvider>;
/** Per storage: a factory of connected providers that all reach the same fake storage. */
const storages: [string, () => Connect][] = [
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
        const p = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {}, folders });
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
        const p = new S3Provider({ connection: async () => FAKE_S3_CONNECTION, keys: async () => FAKE_S3_KEYS, fetch: s3.fetch, sleep: async () => {}, folders });
        await p.connect();
        return p;
      };
    },
  ],
];

/** Every remote file with its revision and text, as today's build sees the storage. */
async function remoteState(connect: Connect, ref: ProjectRef): Promise<Map<string, { revision: string; text: string }>> {
  const p = await connect();
  const out = new Map<string, { revision: string; text: string }>();
  for (const { path } of await p.list(ref)) out.set(path, await p.read(ref, path));
  return out;
}
const only = <T,>(m: Map<string, T>, keep: (path: string) => boolean) => new Map([...m].filter(([p]) => keep(p)));
const localFiles = async (store: ProjectStore, id: string) => new Map((await store.listFiles(id)).map((f) => [f.path, f.text]));

const N1 = 'n1aaaaaaaaaa';
const N2 = 'n2aaaaaaaaaa';
const N3 = 'n3aaaaaaaaaa';

/** Device A: a novel with two scenes, a story bible entry and two note files, linked to the storage. */
async function linkedBook(connect: Connect) {
  const store = await newStore();
  const m = await store.createProject('Notes Book', 'novel');
  const s1 = await store.createScene(m.id, null, 'One');
  const s2 = await store.createScene(m.id, null, 'Two');
  await store.writeScene(m.id, s1, 'The lighthouse was dark.');
  await store.writeScene(m.id, s2, 'The ferry left.');
  await store.createBibleEntry(m.id, 'character', 'Mara');
  await store.writeRawFile(m.id, notePath(N1), noteText(N1, 'Is this the same night?'));
  await store.writeRawFile(m.id, notePath(N2), noteText(N2, 'Yes.', N1));
  const provider = await connect();
  const { ref, result } = await linkProject(store, provider, m.id);
  expect(result.outcome).toBe('ok');
  return { store, provider, id: m.id, ref, s1, s2 };
}

describe('note files in each storage', () => {
  for (const [name, storage] of storages) {
    describe(`over ${name}`, () => {
      it('today’s build lists, pushes and pulls notes/; a book without notes puts no file under notes/', async () => {
        const connect = storage();
        const A = await linkedBook(connect);
        const remote = await remoteState(connect, A.ref);
        expect([...remote.keys()].filter(isNotePath).sort()).toEqual([notePath(N1), notePath(N2)]);
        expect(remote.get(notePath(N1))!.text).toBe(noteText(N1, 'Is this the same night?'));

        const B = await newStore();
        await openRemoteProject(B, await connect(), A.ref);
        expect(await localFiles(B, A.id)).toEqual(await localFiles(A.store, A.id));

        // A book with no notes: nothing under notes/ anywhere.
        const plain = await newStore();
        const m = await plain.createProject('Plain', 'novel');
        await plain.createScene(m.id, null, 'One');
        const { ref } = await linkProject(plain, await connect(), m.id);
        expect([...(await remoteState(connect, ref)).keys()].filter((p) => p.startsWith(notePath('x').split('/')[0]!))).toEqual([]);
      });

      it('constraint 3: the old folder list does not list notes/', async () => {
        const connect = storage();
        const A = await linkedBook(connect);
        const all = (await (await connect()).list(A.ref)).map((f) => f.path).sort();
        const old = (await (await connect(OLD_FOLDERS)).list(A.ref)).map((f) => f.path).sort();
        expect(old).toEqual(all.filter((p) => !isNotePath(p)));
        expect(all.filter(isNotePath)).toHaveLength(2);
      });

      it('constraint 3: an older device opens and syncs the book and loses nothing under notes/ or elsewhere', async () => {
        const connect = storage();
        const A = await linkedBook(connect);
        const before = await remoteState(connect, A.ref);

        // Open on the older device: a book without notes, nothing pushed.
        const B = await newStore();
        const old = await connect(OLD_FOLDERS);
        await openRemoteProject(B, old, A.ref);
        expect((await B.filePaths(A.id)).filter(isNotePath)).toEqual([]);
        expect([...(await localFiles(B, A.id)).keys()].sort()).toEqual([...before.keys()].filter((p) => !isNotePath(p)).sort());
        expect(await remoteState(connect, A.ref)).toEqual(before);

        // The older device edits a scene, trashes the other and syncs, twice.
        await B.writeScene(A.id, A.s1, 'The lighthouse was lit.');
        await B.trash(A.id, A.s2.id);
        expect(await syncOnce(B, old, A.id)).toMatchObject({ outcome: 'ok' });
        expect(await syncOnce(B, old, A.id)).toMatchObject({ outcome: 'ok', pushed: 0, pulled: 0 });
        const after = await remoteState(connect, A.ref);
        expect(only(after, isNotePath)).toEqual(only(before, isNotePath));
        expect(after.has(trashPath(A.s2.id, 'md'))).toBe(true);

        // Device A adds a note and gets the older device's changes; the older device never sees notes.
        await A.store.writeRawFile(A.id, notePath(N3), noteText(N3, 'Later.', N1));
        expect(await syncOnce(A.store, A.provider, A.id)).toMatchObject({ outcome: 'ok' });
        expect((await A.store.readScene(A.id, A.s1.id)).body).toBe('The lighthouse was lit.');
        expect(await syncOnce(B, old, A.id)).toMatchObject({ outcome: 'ok', pushed: 0 });
        expect((await B.filePaths(A.id)).filter(isNotePath)).toEqual([]);
        const last = await remoteState(connect, A.ref);
        expect(only(last, isNotePath)).toEqual(new Map([...only(before, isNotePath), [notePath(N3), last.get(notePath(N3))!]]));
        expect(last.get(notePath(N3))!.text).toBe(noteText(N3, 'Later.', N1));
        const aNotes = only(await localFiles(A.store, A.id), isNotePath);
        expect(aNotes).toEqual(new Map([...only(last, isNotePath)].map(([p, f]) => [p, f.text])));
      });

      /**
       * Preflight F1 (accepted as a known limit): a tab of an older build in the same browser reads
       * the same IndexedDB rows, notes included, but lists only the old folders. Nothing is lost;
       * the outcome of its pass is recorded here.
       */
      it('F1: an older tab in the same browser loses nothing; its outcome is recorded', async () => {
        const connect = storage();
        const A = await linkedBook(connect);
        // A note not yet pushed and a scene edit, as the older tab finds them.
        await A.store.writeRawFile(A.id, notePath(N3), noteText(N3, 'Unsent.', N1));
        await A.store.writeScene(A.id, A.s1, 'Edited in the newer tab.');
        const remoteBefore = await remoteState(connect, A.ref);
        const localBefore = await localFiles(A.store, A.id);

        const old = await connect(OLD_FOLDERS);
        const outcome = await syncOnce(A.store, old, A.id).then(
          (r) => `ok, pushed ${r.pushed}, conflicts ${r.conflicts}`,
          (e: Error) => `failed: ${e.message}`,
        );

        // Nothing under notes/ is removed or changed, here or in the storage; no other file is lost.
        const remoteAfter = await remoteState(connect, A.ref);
        for (const [path, f] of only(remoteBefore, isNotePath)) expect(remoteAfter.get(path), path).toEqual(f);
        const localAfter = await localFiles(A.store, A.id);
        expect(only(localAfter, isNotePath)).toEqual(only(localBefore, isNotePath));
        expect([...localAfter.keys()].sort()).toEqual([...localBefore.keys()].sort());
        for (const path of remoteBefore.keys()) expect(remoteAfter.has(path), path).toBe(true);
        const rows = new Map((await A.store.syncSnapshot(A.id)).files.map((f) => [f.path, f]));

        if (name === 'a local folder') {
          // The old folder provider writes any path: the unsent note is created, the pushed ones
          // are already there (a refused create, ignored). The pass ends well.
          expect(outcome).toBe('ok, pushed 2, conflicts 0');
          expect(remoteAfter.get(notePath(N3))?.text).toBe(noteText(N3, 'Unsent.', N1));
          expect(rows.get(notePath(N3))?.dirty).toBe(false);
          expect(rows.get(scenePath('novel', A.s1.id))?.dirty).toBe(false);
        } else {
          // The old Drive and OneDrive providers (and S3 with that folder list) refuse a notes/ path with a plain error: the pass
          // fails at the first note file (the scene, earlier in path order, went), every time.
          expect(outcome).toBe(`failed: Invalid path: ${JSON.stringify(notePath(N1))}`);
          expect(remoteAfter.has(notePath(N3))).toBe(false);
          expect(rows.get(notePath(N3))?.dirty).toBe(true);
          expect(rows.get(scenePath('novel', A.s1.id))?.dirty).toBe(false);
          expect(await syncOnce(A.store, old, A.id).catch((e: Error) => e.message)).toBe(`Invalid path: ${JSON.stringify(notePath(N1))}`);
        }

        // Today's build then syncs everything, notes included.
        expect(await syncOnce(A.store, A.provider, A.id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
        const final = await remoteState(connect, A.ref);
        expect(final.get(notePath(N3))?.text).toBe(noteText(N3, 'Unsent.', N1));
        expect(final.get(scenePath('novel', A.s1.id))?.text).toContain('Edited in the newer tab.');
        expect((await A.store.syncSnapshot(A.id)).files.filter((f) => f.dirty)).toEqual([]);
      });
    });
  }

  it('Google Drive uploads a note file as Markdown', async () => {
    const drive = fakeDrive();
    const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
    await p.connect();
    const ref = await p.createProject('Book');
    const first = await p.write(ref, notePath(N1), noteText(N1, 'x'), null);
    expect([...drive.files.values()].find((f) => f.name === `${N1}.md`)!.mimeType).toBe('text/markdown');
    await p.write(ref, notePath(N1), noteText(N1, 'y'), first.revision);
    const update = drive.requests.filter((r) => r.method === 'PATCH' && r.url.includes('/upload/')).at(-1)!;
    expect(update.contentType).toBe('text/markdown; charset=UTF-8');
  });
});

/** Two devices over one memory storage; A has linked a novel with one scene, B has opened it. */
async function twoDevices() {
  const backing: MemoryBacking = new Map();
  const A = { store: await newStore(), provider: new MemoryProvider(backing) };
  const B = { store: await newStore(), provider: new MemoryProvider(backing) };
  const m = await A.store.createProject('Two', 'novel');
  const s1 = await A.store.createScene(m.id, null, 'One');
  await A.store.writeScene(m.id, s1, 'Words.');
  const { ref } = await linkProject(A.store, A.provider, m.id);
  await openRemoteProject(B.store, B.provider, ref);
  const remote = () => backing.get(ref.id)!.files;
  return { A, B, id: m.id, ref, s1, remote };
}

describe('the sync engine and note files', () => {
  it('pushes a local note file the storage lacks, and pulls one this device lacks', async () => {
    const { A, B, id, remote } = await twoDevices();
    const manifest = (await A.store.syncSnapshot(id)).files.find((f) => f.path === 'project.json')!;
    await A.store.writeRawFile(id, notePath(N1), noteText(N1, 'Hello'));
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ pushed: 1, pulled: 0, conflicts: 0 });
    expect(remote().get(notePath(N1))?.text).toBe(noteText(N1, 'Hello'));
    expect(await syncOnce(B.store, B.provider, id)).toMatchObject({ pushed: 0, pulled: 1, conflicts: 0 });
    expect((await localFiles(B.store, id)).get(notePath(N1))).toBe(noteText(N1, 'Hello'));
    // A note is no scene: the index, binder and project.json are untouched on both devices.
    for (const d of [A, B]) {
      expect((await d.store.sceneIndex(id)).map((s) => s.id)).toHaveLength(1);
      expect((await d.store.syncSnapshot(id)).files.find((f) => f.path === 'project.json')!.text).toBe(manifest.text);
    }
  });

  it('a note file deleted in the storage while clean here is pushed again, never removed here', async () => {
    const { A, id, remote, ref } = await twoDevices();
    await A.store.writeRawFile(id, notePath(N1), noteText(N1, 'Keep me'));
    // Even with a same-id trash file in step: the trash rules never apply to a note (constraint 4).
    await A.store.writeRawFile(id, trashPath(N1, 'md'), noteText(N1, 'Keep me'));
    await syncOnce(A.store, A.provider, id);
    await A.provider.remove(ref, notePath(N1), remote().get(notePath(N1))!.revision);
    expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ pushed: 1, pulled: 0 });
    expect(remote().get(notePath(N1))?.text).toBe(noteText(N1, 'Keep me'));
    expect((await localFiles(A.store, id)).get(notePath(N1))).toBe(noteText(N1, 'Keep me'));
    expect((await A.store.syncSnapshot(id)).tombstones).toEqual([]);
  });

  it('a pulled note file never makes a trash copy, an "(other device)" copy or a binder entry', async () => {
    const { A, B, id, remote } = await twoDevices();
    await B.store.writeRawFile(id, notePath(N1), noteText(N1, 'From B'));
    await syncOnce(B.store, B.provider, id);
    const filesBefore = [...(await localFiles(A.store, id)).keys()];
    const binder = (await A.store.loadManifest(id)).binder;
    await syncOnce(A.store, A.provider, id);
    expect([...(await localFiles(A.store, id)).keys()].sort()).toEqual([...filesBefore, notePath(N1)].sort());
    expect((await A.store.loadManifest(id)).binder).toEqual(binder);
    expect([...remote().keys()].filter((p) => p.startsWith('trash/'))).toEqual([]);
  });

  describe('a note file changed or broken by hand in the storage', () => {
    async function handEdited(text: string) {
      const { A, B, id, ref, remote } = await twoDevices();
      await A.store.writeRawFile(id, notePath(N1), noteText(N1, 'Original'));
      await syncOnce(A.store, A.provider, id);
      await syncOnce(B.store, B.provider, id);
      await A.provider.write(ref, notePath(N1), text, remote().get(notePath(N1))!.revision);
      return { A, B, id, remote };
    }

    it('edited by hand (still a note): pulled as it is, never written back', async () => {
      const edited = noteText(N1, 'Changed in a text editor');
      const { A, B, id, remote } = await handEdited(edited);
      const rev = remote().get(notePath(N1))!.revision;
      for (const d of [A, B]) {
        expect(await syncOnce(d.store, d.provider, id)).toMatchObject({ pushed: 0, pulled: 1, conflicts: 0 });
        expect((await localFiles(d.store, id)).get(notePath(N1))).toBe(edited);
      }
      expect(remote().get(notePath(N1))).toMatchObject({ text: edited, revision: rev });
    });

    it('made unreadable but still with front matter: pulled as it is, never written back (parseNoteFile reads null)', async () => {
      const broken = '---\nid: someone-else\nkind: shrug\n---\nhand typed';
      const { A, id, remote } = await handEdited(broken);
      const rev = remote().get(notePath(N1))!.revision;
      expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ pushed: 0, pulled: 1, conflicts: 0 });
      expect((await localFiles(A.store, id)).get(notePath(N1))).toBe(broken);
      expect(parseNoteFile(notePath(N1), broken)).toBeNull();
      expect(remote().get(notePath(N1))).toMatchObject({ text: broken, revision: rev });
    });

    it('text without front matter over a note: a conflict is recorded, both texts kept, nothing written', async () => {
      const { A, id, remote } = await handEdited('Just words, no front matter');
      const rev = remote().get(notePath(N1))!.revision;
      expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ pushed: 0, pulled: 0, conflicts: 1 });
      expect((await localFiles(A.store, id)).get(notePath(N1))).toBe(noteText(N1, 'Original'));
      expect((await A.store.listConflicts(id)).map((c) => [c.path, c.remoteText])).toEqual([[notePath(N1), 'Just words, no front matter']]);
      expect(remote().get(notePath(N1))).toMatchObject({ text: 'Just words, no front matter', revision: rev });
    });

    it('emptied: taken as a cut-off write, so the text this device holds is put back', async () => {
      const { A, id, remote } = await handEdited('');
      expect(await syncOnce(A.store, A.provider, id)).toMatchObject({ pushed: 1, conflicts: 0 });
      expect(remote().get(notePath(N1))?.text).toBe(noteText(N1, 'Original'));
    });
  });

  /**
   * Convergence (plan D1): two devices each add note files offline, sync in any order, and end
   * with the same note files, every one added, here, there and in the storage.
   */
  it('two devices adding note files offline and syncing in any order converge (property, 40 seeds)', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      let state = seed * 7919;
      const rand = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
      const { A, B, id, remote, s1 } = await twoDevices();
      const added = new Map<string, string>();
      let next = 0;
      for (let step = 0; step < 14; step++) {
        const d = rand() < 0.5 ? A : B;
        const r = rand();
        if (r < 0.5) {
          const noteId = `s${String(seed).padStart(2, '0')}x${String(next++).padStart(9, '0')}`;
          const all = [...added.keys()];
          const text = all.length && rand() < 0.5 ? noteText(noteId, `reply ${step}`, noteIdOf(all[Math.floor(rand() * all.length)]!)!) : noteText(noteId, `note ${step}`);
          await d.store.writeRawFile(id, notePath(noteId), text);
          added.set(notePath(noteId), text);
        } else if (r < 0.6) {
          await d.store.writeScene(id, (await d.store.readScene(id, s1.id)).meta, `Words ${step}.`);
        } else {
          await syncOnce(d.store, d.provider, id);
        }
      }
      for (const d of [A, B, A, B]) await syncOnce(d.store, d.provider, id);
      const notesOf = async (store: ProjectStore) => only(await localFiles(store, id), isNotePath);
      const expected = new Map([...added].sort());
      expect(new Map([...(await notesOf(A.store))].sort()), `seed ${seed}`).toEqual(expected);
      expect(new Map([...(await notesOf(B.store))].sort()), `seed ${seed}`).toEqual(expected);
      expect(new Map([...remote()].filter(([p]) => isNotePath(p)).map(([p, f]) => [p, f.text] as const).sort()), `seed ${seed}`).toEqual(expected);
      for (const d of [A, B]) expect((await d.store.syncSnapshot(id)).files.filter((f) => isNotePath(f.path) && f.dirty), `seed ${seed}`).toEqual([]);
    }
  });
});

// ---- Task 3: notes across devices ----

let tickAt = Date.parse('2026-12-07T09:00:00.000Z');
/** A later time for each event written, so "the later wins" is not left to the clock. */
const tick = () => new Date((tickAt += 1000)).toISOString();
let seq = 0;
const nid = () => `t3${String(seq++).padStart(10, '0')}`;
type EventInput = Omit<NoteEvent, 'id' | 'source' | 'at' | 'text'> & Partial<Pick<NoteEvent, 'id' | 'source' | 'at' | 'text'>>;
const ev = (e: EventInput): NoteEvent => ({ id: nid(), source: 'writer', at: tick(), text: '', ...e });
/** A new note on a target (loose when null). */
function newNote(text: string, target: NoteTarget | null = null, at?: string): NoteEvent {
  const id = nid();
  return ev({ id, kind: 'note', note: id, target, on: '', text, ...(at ? { at } : {}) });
}
async function notesOf(store: ProjectStore, id: string): Promise<Note[]> {
  const files = await store.listNoteFiles(id);
  return foldNotes(files.flatMap((f) => parseNoteFile(f.path, f.text) ?? []));
}
const noteById = async (store: ProjectStore, id: string, noteId: string) => (await notesOf(store, id)).find((x) => x.id === noteId)!;
/** Where each note is, as Procrastinote works it out from the book as it is. */
async function placeOn(store: ProjectStore, id: string, note: Note) {
  const m = await store.loadManifest(id);
  const trashed = new Set((await store.filePaths(id)).flatMap((p) => (splitBookPath(p)?.area === 'trash' ? [splitBookPath(p)!.id] : [])));
  return placeOf(note, { binder: m.binder, index: await store.sceneIndex(id), bible: await store.bibleIndex(id), plotLines: m.plotLines, trashed });
}

interface Dev {
  store: ProjectStore;
  provider: StorageProvider;
}
async function syncAll(id: string, ...devices: Dev[]) {
  for (let i = 0; i < 2; i++) for (const d of devices) expect(await syncOnce(d.store, d.provider, id)).toMatchObject({ outcome: 'ok', conflicts: 0 });
}

describe('notes across devices', () => {
  it('notes added on A and B to one scene both arrive on both, with no conflict', async () => {
    const { A, B, id, s1 } = await twoDevices();
    const a = newNote('From A', { kind: 'scene', id: s1.id });
    const b = newNote('From B', { kind: 'scene', id: s1.id });
    await A.store.addNoteEvent(id, a);
    await B.store.addNoteEvent(id, b);
    await syncAll(id, A, B);
    for (const d of [A, B]) {
      expect((await notesOf(d.store, id)).map((x) => [x.id, x.text])).toEqual([
        [a.id, 'From A'],
        [b.id, 'From B'],
      ]);
      expect(await d.store.listConflicts(id)).toEqual([]);
    }
  });

  it('replies to one note on both devices both survive; A resolves while B replies → both', async () => {
    const { A, B, id } = await twoDevices();
    const n = newNote('Same night?');
    await A.store.addNoteEvent(id, n);
    await syncAll(id, A, B);
    await A.store.addNoteEvent(id, ev({ kind: 'reply', note: n.id, text: 'Yes, A' }));
    await A.store.addNoteEvent(id, ev({ kind: 'resolve', note: n.id }));
    await B.store.addNoteEvent(id, ev({ kind: 'reply', note: n.id, text: 'No, B' }));
    await syncAll(id, A, B);
    for (const d of [A, B]) {
      const note = await noteById(d.store, id, n.id);
      expect(note.replies.map((r) => r.text)).toEqual(['Yes, A', 'No, B']);
      expect(note.status).toBe('resolved');
    }
  });

  it('A resolves while B reopens: the later wins on both; at the same time, the higher id wins', async () => {
    const { A, B, id } = await twoDevices();
    const n = newNote('Check the tide tables.');
    await A.store.addNoteEvent(id, n);
    await B.store.addNoteEvent(id, ev({ kind: 'resolve', note: n.id }));
    await syncAll(id, A, B);
    // Different times: B's reopen is later.
    await A.store.addNoteEvent(id, ev({ kind: 'resolve', note: n.id }));
    await B.store.addNoteEvent(id, ev({ kind: 'reopen', note: n.id }));
    await syncAll(id, A, B);
    for (const d of [A, B]) expect((await noteById(d.store, id, n.id)).status).toBe('open');
    // The same time: the event with the higher id wins, on both devices.
    const at = tick();
    await A.store.addNoteEvent(id, ev({ id: 'zzzzzzzzzzz1', kind: 'resolve', note: n.id, at }));
    await B.store.addNoteEvent(id, ev({ id: 'aaaaaaaaaaa1', kind: 'reopen', note: n.id, at }));
    await syncAll(id, A, B);
    for (const d of [A, B]) expect((await noteById(d.store, id, n.id)).status).toBe('resolved');
  });

  it('the same note edited on both shows the same wording and the other in others; an edit naming both empties others', async () => {
    const { A, B, id } = await twoDevices();
    const n = newNote('First wording');
    await A.store.addNoteEvent(id, n);
    await syncAll(id, A, B);
    const ea = ev({ kind: 'edit', note: n.id, base: [n.id], text: 'A wording' });
    const eb = ev({ kind: 'edit', note: n.id, base: [n.id], text: 'B wording' });
    await A.store.addNoteEvent(id, ea);
    await B.store.addNoteEvent(id, eb);
    await syncAll(id, A, B);
    for (const d of [A, B]) {
      const note = await noteById(d.store, id, n.id);
      expect(note.text).toBe('B wording');
      expect(note.others.map((o) => o.text)).toEqual(['A wording']);
    }
    await A.store.addNoteEvent(id, ev({ kind: 'edit', note: n.id, base: [ea.id, eb.id], text: 'Settled wording' }));
    await syncAll(id, A, B);
    for (const d of [A, B]) {
      const note = await noteById(d.store, id, n.id);
      expect(note.text).toBe('Settled wording');
      expect(note.others).toEqual([]);
    }
  });

  it('A trashes the note while B edits it: trashed on both, B’s edit kept and shown after a restore', async () => {
    const { A, B, id } = await twoDevices();
    const n = newNote('Draft idea');
    await A.store.addNoteEvent(id, n);
    await syncAll(id, A, B);
    await A.store.addNoteEvent(id, ev({ kind: 'trash', note: n.id }));
    await B.store.addNoteEvent(id, ev({ kind: 'edit', note: n.id, base: [n.id], text: 'Better idea' }));
    await syncAll(id, A, B);
    for (const d of [A, B]) {
      const note = await noteById(d.store, id, n.id);
      expect(note.trashed).toBe(true);
      expect(note.text).toBe('Better idea');
    }
    await A.store.addNoteEvent(id, ev({ kind: 'restore', note: n.id }));
    await syncAll(id, A, B);
    for (const d of [A, B]) expect(await noteById(d.store, id, n.id)).toMatchObject({ trashed: false, text: 'Better idea' });
  });

  it('F14: A moves the note to another scene while B refreshes its anchor later: on A’s target on both', async () => {
    const { A, B, id, s1 } = await twoDevices();
    const s2 = await A.store.createScene(id, null, 'Two');
    const anchor = { quote: 'Words', prefix: '', suffix: '.', start: 0 };
    const n = newNote('About these words', { kind: 'scene', id: s1.id, anchor });
    await A.store.addNoteEvent(id, n);
    await syncAll(id, A, B);
    await A.store.addNoteEvent(id, ev({ kind: 'attach', note: n.id, target: { kind: 'scene', id: s2.id }, on: 'Two' }));
    await B.store.addNoteEvent(
      id,
      ev({ kind: 'attach', note: n.id, target: { kind: 'scene', id: s1.id, anchor: { ...anchor, start: 1 } }, on: 'One', extra: { refresh: true } }),
    );
    await syncAll(id, A, B);
    for (const d of [A, B]) expect((await noteById(d.store, id, n.id)).target).toEqual({ kind: 'scene', id: s2.id });
  });

  it('A trashes the note’s scene while B adds a note on it: no longer in the book on A until the scene comes back', async () => {
    const { A, B, id, s1 } = await twoDevices();
    const s2 = await A.store.createScene(id, null, 'Two');
    await A.store.writeScene(id, s2, 'Second.');
    await syncAll(id, A, B);
    await A.store.trash(id, s2.id);
    const n = newNote('Keep this scene?', { kind: 'scene', id: s2.id });
    await B.store.addNoteEvent(id, n);
    await syncOnce(B.store, B.provider, id);
    await syncOnce(A.store, A.provider, id);
    expect(await placeOn(A.store, id, await noteById(A.store, id, n.id))).toEqual({
      state: 'trashed',
      sentence: 'The scene this note was on is in the trash.',
    });
    // B edits the scene before it hears of the trashing: the edit wins and the scene comes back.
    await B.store.writeScene(id, (await B.store.readScene(id, s2.id)).meta, 'Second, rewritten.');
    await syncAll(id, B, A);
    for (const d of [A, B]) expect(await placeOn(d.store, id, await noteById(d.store, id, n.id))).toEqual({ state: 'live' });
    expect(s1.id).not.toBe(s2.id);
  });

  it('a note file edited by hand in the storage (still a note) is pulled and shown on both', async () => {
    const { A, B, id, ref, remote } = await twoDevices();
    const n = newNote('Typed in the app');
    await A.store.addNoteEvent(id, n);
    await syncAll(id, A, B);
    await A.provider.write(ref, notePath(n.id), serializeNoteFile({ ...n, text: 'Typed in a text editor' }), remote().get(notePath(n.id))!.revision);
    await syncAll(id, A, B);
    for (const d of [A, B]) expect((await noteById(d.store, id, n.id)).text).toBe('Typed in a text editor');
  });
});

/**
 * Preflight F4: a note file replaced by hand in the storage with text that has no front matter.
 * Every device that holds the note gets the conflict; each offers only "Keep this device" and
 * "Keep other device"; the version not kept becomes a new loose note; nothing reaches trash/.
 */
async function noteConflictCase(devices: () => Promise<{ A: Dev; B: Dev; id: string; replace: (text: string) => Promise<void>; remoteFiles: () => Promise<Map<string, string>> }>) {
  const choices = ['local', 'remote'] as const;
  for (const onA of choices) {
    for (const onB of choices) {
      const { A, B, id, replace, remoteFiles } = await devices();
      const n = newNote('The lighthouse keeper had a brother.');
      await A.store.addNoteEvent(id, n);
      await A.store.addNoteEvent(id, ev({ kind: 'reply', note: n.id, text: 'Since when?' }));
      await syncAll(id, A, B);
      const noteFile = (await localFiles(A.store, id)).get(notePath(n.id))!;
      const otherFiles = [...(await localFiles(A.store, id)).keys()].filter((p) => !isNotePath(p)).sort();
      const junk = 'The lighthouse keeper had a sister.\nEdited in a text editor.';
      await replace(junk);
      const label = `A ${onA}, B ${onB}`;
      for (const d of [A, B]) expect(await syncOnce(d.store, d.provider, id), label).toMatchObject({ conflicts: 1 });

      const [conflictA] = await A.store.listConflicts(id);
      expect(conflictA, label).toMatchObject({ path: notePath(n.id), localText: noteFile, remoteText: junk });
      expect(await A.store.resolveConflict(id, conflictA!.path, onA, conflictA!), label).toBe('resolved');
      await syncOnce(A.store, A.provider, id);
      await syncOnce(B.store, B.provider, id);
      for (const c of await B.store.listConflicts(id)) expect(await B.store.resolveConflict(id, c.path, onB, c), label).toBe('resolved');
      for (let i = 0; i < 3; i++) for (const d of [A, B]) await syncOnce(d.store, d.provider, id);

      const filesA = await localFiles(A.store, id);
      expect(await localFiles(B.store, id), label).toEqual(filesA);
      expect(await remoteFiles(), label).toEqual(filesA);
      for (const d of [A, B]) {
        expect(await d.store.listConflicts(id), label).toEqual([]);
        expect((await d.store.syncSnapshot(id)).tombstones, label).toEqual([]);
        expect((await d.store.syncSnapshot(id)).files.filter((f) => f.dirty), label).toEqual([]);
      }
      // Nothing outside notes/ came of it: no trash file, no scene.
      expect([...filesA.keys()].filter((p) => p.startsWith('trash/')), label).toEqual([]);
      expect([...filesA.keys()].filter((p) => !isNotePath(p)).sort(), label).toEqual(otherFiles);
      // Neither version is lost: each is a file's whole text or, kept as a loose note, a note's text
      // (a note file's version keeps the note's text, not its front matter: Task 3 M4), on both devices.
      for (const d of [A, B]) {
        const notes = await notesOf(d.store, id);
        const files = [...(await localFiles(d.store, id)).values()];
        for (const [whole, shown] of [[noteFile, n.text], [junk, junk]] as const) {
          expect(files.includes(whole) || notes.some((x) => x.id !== n.id && x.text === shown), `${label}: ${shown}`).toBe(true);
        }
        const loose = notes.filter((x) => x.target === null && x.id !== n.id && (x.text === n.text || x.text === junk));
        // Two devices making the same choice make one loose note (dedupe); different choices keep both versions.
        expect(loose.map((x) => x.text).sort(), label).toEqual(onA === onB ? [onA === 'local' ? junk : n.text] : [junk, n.text].sort());
        expect(loose.every((x) => x.source === 'writer' && x.author === undefined && x.on === '' && x.status === 'open'), label).toBe(true);
      }
    }
  }
}

describe('F4: a note file replaced by hand with text that has no front matter', () => {
  it('over the memory storage: either choice on either device keeps both versions, the unkept one as a loose note', async () => {
    await noteConflictCase(async () => {
      const { A, B, id, ref, remote } = await twoDevices();
      return {
        A,
        B,
        id,
        replace: async (text) => {
          const path = (await A.store.listNoteFiles(id)).find((f) => parseNoteFile(f.path, f.text)?.kind === 'note')!.path;
          await A.provider.write(ref, path, text, remote().get(path)!.revision);
        },
        remoteFiles: async () => new Map([...remote()].map(([p, f]) => [p, f.text])),
      };
    });
  });

  for (const [name, storage] of storages) {
    it(`over ${name}: either choice on either device keeps both versions, the unkept one as a loose note`, async () => {
      await noteConflictCase(async () => {
        const connect = storage();
        const A = { store: await newStore(), provider: await connect() };
        const m = await A.store.createProject('Notes Book', 'novel');
        const s1 = await A.store.createScene(m.id, null, 'One');
        await A.store.writeScene(m.id, s1, 'The lighthouse was dark.');
        const { ref } = await linkProject(A.store, A.provider, m.id);
        const B = { store: await newStore(), provider: await connect() };
        await openRemoteProject(B.store, B.provider, ref);
        return {
          A,
          B,
          id: m.id,
          replace: async (text) => {
            // The note itself, not its reply, as another app writes it.
            const p = await connect();
            const note = (await A.store.listNoteFiles(m.id)).find((f) => parseNoteFile(f.path, f.text)?.kind === 'note')!.path;
            await p.write(ref, note, text, (await p.read(ref, note)).revision);
          },
          remoteFiles: async () => new Map([...(await remoteState(connect, ref))].map(([p, f]) => [p, f.text])),
        };
      });
    }, 60_000);
  }
});

describe('F4: resolving a conflict on a notes/ path in the store', () => {
  async function bookWithNoteConflict(remoteText = 'Hand typed, no front matter') {
    const store = await newStore();
    const m = await store.createProject('Book', 'novel');
    const n = newNote('Original');
    await store.addNoteEvent(m.id, n);
    const path = notePath(n.id);
    const local = (await localFiles(store, m.id)).get(path)!;
    await store.recordConflict(m.id, path, remoteText, 'rev-9');
    return { store, id: m.id, path, local, n };
  }
  const expected = (localText: string) => ({ localText, remoteRev: 'rev-9' });

  it('“Keep both” is refused for a note and changes nothing', async () => {
    const { store, id, path, local } = await bookWithNoteConflict();
    const before = await localFiles(store, id);
    await expect(store.resolveConflict(id, path, 'both', expected(local))).rejects.toThrow();
    expect(await localFiles(store, id)).toEqual(before);
    expect(await store.listConflicts(id)).toHaveLength(1);
  });

  it('keep this device: the note file stays, the other text is a new loose note, no tombstone, no trash', async () => {
    const { store, id, path, local } = await bookWithNoteConflict();
    expect(await store.resolveConflict(id, path, 'local', expected(local))).toBe('resolved');
    const files = await localFiles(store, id);
    expect(files.get(path)).toBe(local);
    const added = [...files.keys()].filter((p) => isNotePath(p) && p !== path);
    expect(added).toHaveLength(1);
    expect(parseNoteFile(added[0]!, files.get(added[0]!)!)).toMatchObject({
      kind: 'note',
      target: null,
      on: '',
      source: 'writer',
      text: 'Hand typed, no front matter',
    });
    expect(parseNoteFile(added[0]!, files.get(added[0]!)!)!.author).toBeUndefined();
    expect([...files.keys()].filter((p) => !isNotePath(p))).toEqual(['project.json']);
    expect((await store.syncSnapshot(id)).tombstones).toEqual([]);
    expect(await store.listConflicts(id)).toEqual([]);
  });

  it('keep other device: the unreadable text is kept at the path and this device’s note text is a loose note (Task 3 M4)', async () => {
    const { store, id, path, local } = await bookWithNoteConflict();
    expect(await store.resolveConflict(id, path, 'remote', expected(local))).toBe('resolved');
    const files = await localFiles(store, id);
    expect(files.get(path)).toBe('Hand typed, no front matter');
    const notes = await notesOf(store, id);
    expect(notes.map((x) => [x.target, x.text])).toEqual([[null, 'Original']]);
  });

  it('dedupe: no second loose note when a note with exactly that text already exists elsewhere', async () => {
    const { store, id, path, local } = await bookWithNoteConflict();
    await store.addNoteEvent(id, newNote('Hand typed, no front matter'));
    const before = (await store.listNoteFiles(id)).length;
    await store.resolveConflict(id, path, 'local', expected(local));
    expect((await store.listNoteFiles(id)).length).toBe(before);
  });

  it('a conflict on any notes/ file (not an event file name) is kept the same way, never as a scene', async () => {
    const store = await newStore();
    const m = await store.createProject('Book', 'novel');
    const path = 'notes/by-hand.fountain';
    await store.writeRawFile(m.id, path, '---\ntitle: x\n---\nINT. HOUSE');
    await store.recordConflict(m.id, path, 'No front matter', 'rev-1');
    const local = (await localFiles(store, m.id)).get(path)!;
    expect(await store.resolveConflict(m.id, path, 'remote', { localText: local, remoteRev: 'rev-1' })).toBe('resolved');
    const files = await localFiles(store, m.id);
    expect([...files.keys()].filter((p) => p.startsWith('trash/') || p.startsWith('manuscript/'))).toEqual([]);
    expect((await notesOf(store, m.id)).map((x) => x.text)).toEqual([local]);
  });
});

describe('F5: a Google Drive duplicate of a note file', () => {
  it('keeps the other copy’s text as a loose note (once), never in trash/, and says so with the usual notice', async () => {
    const drive = fakeDrive();
    const store = await newStore();
    setStore(store);
    setProviders(null);
    useStorageNotices.setState({ duplicates: {}, seen: [] });
    type Handler = (r: DuplicateReport) => Promise<boolean | void> | boolean | void;
    const keepDuplicate = (getProvider('gdrive') as unknown as { options: { onDuplicate: Handler } }).options.onDuplicate;
    const connect = async () => {
      const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {}, onDuplicate: (r) => keepDuplicate(r) });
      await p.connect();
      return p;
    };
    try {
      const A = { store, provider: await connect() };
      const m = await store.createProject('Dup', 'novel');
      await store.createScene(m.id, null, 'One');
      const n = newNote('Only in the first copy.');
      await store.addNoteEvent(m.id, n);
      const { ref } = await linkProject(store, A.provider, m.id);
      const B = { store: await newStore(), provider: await connect() };
      await openRemoteProject(B.store, B.provider, ref);

      // A newer copy of the same note file appears beside it (another app, or a retried upload).
      const mine = [...drive.files.values()].find((f) => f.name === `${n.id}.md`)!;
      const other = serializeNoteFile({ ...n, text: 'Only in the second copy.' });
      drive.addFile({ name: mine.name, parents: [...mine.parents] }, other);

      await syncOnce(A.store, A.provider, m.id);
      await syncOnce(A.store, A.provider, m.id);
      await syncAll(m.id, B, A);
      for (const d of [A, B]) {
        const files = await localFiles(d.store, m.id);
        expect([...files.keys()].filter((p) => p.startsWith('trash/'))).toEqual([]);
        expect(files.get(notePath(n.id))).toBe(other);
        const notes = await notesOf(d.store, m.id);
        // The first copy's note text, not its front matter (Task 3 M4).
        expect(notes.filter((x) => x.id !== n.id && x.text === 'Only in the first copy.').map((x) => [x.target, x.on, x.source])).toEqual([[null, '', 'writer']]);
        expect(notes.find((x) => x.id === n.id)!.text).toBe('Only in the second copy.');
      }
      expect(useStorageNotices.getState().duplicates[ref.id]).toBe(`Google Drive holds two copies of ${notePath(n.id)}. Inkcomplete uses the newer one.`);
    } finally {
      setProviders(null);
      setStore(null);
      useStorageNotices.setState({ duplicates: {}, seen: [] });
    }
  });

  it('the handler keeps the text as a loose note for a notes/ path, with the same dedupe', async () => {
    const store = await newStore();
    setStore(store);
    setProviders(null);
    type Handler = (r: DuplicateReport) => Promise<boolean | void> | boolean | void;
    const keepDuplicate = (getProvider('gdrive') as unknown as { options: { onDuplicate: Handler } }).options.onDuplicate;
    try {
      const m = await store.createProject('Dup', 'novel');
      await store.setBinding(m.id, 'gdrive', { id: 'ref-n', title: 'Dup' });
      const report = { project: { id: 'ref-n', title: 'Dup' }, path: notePath('abcdefabcdef'), keptId: 'a', ignoredIds: ['b'], differingTexts: ['Words a hand typed.'] };
      expect(await keepDuplicate(report)).toBe(true);
      expect(await keepDuplicate(report)).toBe(true);
      const files = await localFiles(store, m.id);
      expect([...files.keys()].filter((p) => !isNotePath(p))).toEqual(['project.json']);
      expect((await notesOf(store, m.id)).map((x) => [x.target, x.text])).toEqual([[null, 'Words a hand typed.']]);
    } finally {
      setProviders(null);
      setStore(null);
      useStorageNotices.setState({ duplicates: {}, seen: [] });
    }
  });
});

describe('older devices and many notes over Google Drive', () => {
  it('an older device syncing the same book while A adds notes: A’s notes survive every pass', async () => {
    const drive = fakeDrive();
    const connect = async (folders?: readonly string[]) => {
      const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {}, folders });
      await p.connect();
      return p;
    };
    const A = { store: await newStore(), provider: await connect() };
    const m = await A.store.createProject('Old and new', 'novel');
    const s1 = await A.store.createScene(m.id, null, 'One');
    await A.store.writeScene(m.id, s1, 'Words.');
    const { ref } = await linkProject(A.store, A.provider, m.id);
    const Old = { store: await newStore(), provider: await connect(OLD_FOLDERS) };
    await openRemoteProject(Old.store, Old.provider, ref);
    const written: NoteEvent[] = [];
    for (let pass = 0; pass < 5; pass++) {
      const n = newNote(`Note ${pass}`, { kind: 'scene', id: s1.id });
      written.push(n);
      await A.store.addNoteEvent(m.id, n);
      if (pass % 2) await A.store.addNoteEvent(m.id, ev({ kind: 'reply', note: written[0]!.id, text: `Reply ${pass}` }));
      await Old.store.writeScene(m.id, (await Old.store.readScene(m.id, s1.id)).meta, `Words from the older device ${pass}.`);
      expect(await syncOnce(A.store, A.provider, m.id)).toMatchObject({ outcome: 'ok' });
      expect(await syncOnce(Old.store, Old.provider, m.id)).toMatchObject({ outcome: 'ok' });
      expect(await syncOnce(A.store, A.provider, m.id)).toMatchObject({ outcome: 'ok' });
      const remote = await remoteState(connect, ref);
      const aNotes = only(await localFiles(A.store, m.id), isNotePath);
      expect(new Map([...only(remote, isNotePath)].map(([p, f]) => [p, f.text]))).toEqual(aNotes);
      expect((await notesOf(A.store, m.id)).map((x) => x.text)).toEqual(written.map((x) => x.text));
      expect((await Old.store.filePaths(m.id)).filter(isNotePath)).toEqual([]);
    }
  });

  it('F43: a first pass of a book with 2,000 note files completes and pulls them all', async () => {
    const drive = fakeDrive();
    const connect = async () => {
      const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
      await p.connect();
      return p;
    };
    const A = { store: await newStore(), provider: await connect() };
    const m = await A.store.createProject('Many notes', 'novel');
    await A.store.createScene(m.id, null, 'One');
    const { ref } = await linkProject(A.store, A.provider, m.id);
    const folder = [...drive.files.values()].find((f) => f.name === NOTE_FOLDER && f.mimeType === 'application/vnd.google-apps.folder');
    const notesFolder = folder ?? (await (async () => {
      await A.store.addNoteEvent(m.id, newNote('first'));
      await syncOnce(A.store, A.provider, m.id);
      return [...drive.files.values()].find((f) => f.name === NOTE_FOLDER)!;
    })());
    const before = (await A.store.listNoteFiles(m.id)).length;
    for (let i = 0; i < 2000 - before; i++) {
      const n = newNote(`Note ${i}`);
      drive.addFile({ name: `${n.id}.md`, parents: [notesFolder.id] }, serializeNoteFile(n));
    }
    const B = await newStore();
    await openRemoteProject(B, await connect(), ref);
    expect((await B.listNoteFiles(m.id)).length).toBe(2000);
    expect((await notesOf(B, m.id)).length).toBe(2000);
  }, 120_000);
});
