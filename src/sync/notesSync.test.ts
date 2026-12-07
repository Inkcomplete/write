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
import { isNotePath, noteIdOf, notePath, scenePath, trashPath } from '../project/paths';
import { parseNoteFile, serializeNoteFile } from '../notes/noteFile';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';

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
      it('today’s build lists, pushes and pulls notes/; a book without notes makes no notes folder or file', async () => {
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
          // The old Drive and OneDrive providers refuse a notes/ path with a plain error: the pass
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
