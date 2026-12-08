// The sync scheduler's guard on the open scene, with a screenplay (preflight F3): a pass that pulls,
// trashes or settles manuscript/<id>.fountain treats it as it treats a novel's manuscript/<id>.md,
// and a leftover journal record under the screenplay prefix is honoured, never thrown away.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeUnkept } from '../testing/keepGuard';
import { act, renderHook } from '@testing-library/react';
import { addScene, freshStore } from '../app/testing';
import { flushPendingSave, scheduleSave, useSceneDraft } from '../app/autosave';
import { useProject } from '../app/useProject';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import type { ProjectRef } from '../storage/types';
import { JOURNAL_PREFIX, SCRIPT_JOURNAL_PREFIX, journalEntry } from '../app/unsavedJournal';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { parseSceneFile, serializeSceneFile } from '../project/sceneFile';
import { requestSync, startSync, whenSyncIdle } from './syncScheduler';

let store: ProjectStore;
let backing: MemoryBacking;
let provider: MemoryProvider;
let pid: string;
let sceneId: string;
let stop: (() => void) | null = null;
let n = 0;
let releaseHeld = () => {};
const later = 'notes/later.md';

beforeEach(async () => {
  store = await freshStore();
  backing = new Map();
  provider = new MemoryProvider(backing, 'gdrive');
  pid = (await store.createProject('Harbour Lights', 'screenplay')).id;
  sceneId = await addScene(store, pid, null, 'Dock', 'INT. DOCK - NIGHT\n');
  localStorage.clear();
});

afterEach(async () => {
  releaseHeld();
  releaseHeld = () => {};
  stop?.();
  stop = null;
  await whenSyncIdle();
  vi.restoreAllMocks();
  localStorage.clear();
});

const ref = async () => (await store.getBinding(pid))!.ref as ProjectRef;
const remote = async (path: string) => (await provider.read(await ref(), path)).text;
const scriptPath = (id: string) => `manuscript/${id}.fountain`;

async function openBook() {
  await linkProject(store, provider, pid);
  await useProject.getState().load(pid);
  await useProject.getState().openScene(sceneId);
  stop = startSync(pid, provider);
  await whenSyncIdle();
}

async function pass() {
  requestSync('now');
  await whenSyncIdle();
}

/** Writes in the scene as its editor would (a screenplay scene's save has kind 'script'). */
async function edit(id: string, body: string) {
  const { meta, ext } = await store.readScene(pid, id);
  scheduleSave(ext === 'fountain' ? { kind: 'script', projectId: pid, meta, body } : { projectId: pid, meta, body });
}

async function otherDevice() {
  const other = new ProjectStore(`other-${Date.now()}-${n++}`);
  await other.open();
  const otherProvider = new MemoryProvider(backing, 'gdrive');
  await openRemoteProject(other, otherProvider, await ref());
  return {
    async write(id: string, body: string) {
      const { meta } = await other.readScene(pid, id);
      await other.writeScene(pid, meta, body);
      await syncOnce(other, otherProvider, pid);
    },
    async label(id: string, labelId: string) {
      await other.setLabel(pid, id, labelId, true);
      await syncOnce(other, otherProvider, pid);
    },
    /** Writes a file as it is (another app, a hand copy) and pushes it. */
    async writeRaw(path: string, text: string) {
      await other.writeRawFile(pid, path, text);
      await syncOnce(other, otherProvider, pid);
    },
    async trash(id: string) {
      await other.trash(pid, id);
      await syncOnce(other, otherProvider, pid);
    },
  };
}

/** Holds the pass when it reads a remote file that sorts after the scene; resolves once it is held. */
function holdAtLaterFile(afterRead: (path: string) => Promise<void> = async () => {}) {
  let release!: () => void;
  let held!: () => void;
  const gate = new Promise<void>((r) => (release = releaseHeld = r));
  const reached = new Promise<void>((r) => (held = r));
  const read = provider.read.bind(provider);
  vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
    if (path === later) {
      held();
      await gate;
    }
    const got = await read(r, path);
    await afterRead(path);
    return got;
  });
  return { reached, release };
}

describe('the open screenplay scene', () => {
  it('an edit is pushed to manuscript/<id>.fountain, and no .md file appears anywhere', async () => {
    await openBook();
    await edit(sceneId, 'INT. DOCK - DAWN\n');
    await pass();
    expect(await remote(scriptPath(sceneId))).toContain('INT. DOCK - DAWN');
    expect((await provider.list(await ref())).map((f) => f.path).filter((p) => p.endsWith('.md'))).toEqual([]);
    expect((await store.filePaths(pid)).filter((p) => p.startsWith('manuscript/'))).toEqual([scriptPath(sceneId)]);
  });

  it('is not deleted by a remote trash while the writer types in it during the pass', async () => {
    await openBook();
    await (await otherDevice()).trash(sceneId);
    const read = provider.read.bind(provider);
    vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
      const got = await read(r, path);
      if (path === `trash/${sceneId}.fountain`) await edit(sceneId, 'Still writing this.\n');
      return got;
    });
    await pass();
    await flushPendingSave();
    expect((await store.readScene(pid, sceneId)).body).toBe('Still writing this.\n');
    vi.mocked(provider.read).mockRestore();
    await pass();
    expect(await remote(scriptPath(sceneId))).toContain('Still writing this.');
  });

  it('pulled text reaches the open scene before the pass ends, with the scene still a screenplay scene', async () => {
    await openBook();
    await (await otherDevice()).write(sceneId, 'EXT. PIER - DAY\n');
    await provider.write(await ref(), later, 'Notes.', null);
    const { reached, release } = holdAtLaterFile();
    requestSync('now');
    await reached;
    expect(useProject.getState().scene).toMatchObject({ body: 'EXT. PIER - DAY\n', ext: 'fountain' });
    release();
    await whenSyncIdle();
  });

  it('typed in during the pass: the base revision is kept, and the next pass records a conflict', async () => {
    await openBook();
    const base = (await store.db.files.get([pid, scriptPath(sceneId)]))!.remoteRev;
    await (await otherDevice()).write(sceneId, 'EXT. PIER - DAY\n');
    await provider.write(await ref(), later, 'Notes.', null);
    const { reached, release } = holdAtLaterFile(async (path) => {
      if (path === scriptPath(sceneId)) await edit(sceneId, 'Mine, typed during the pass.\n');
    });
    requestSync('now');
    await reached;
    expect((await store.db.files.get([pid, scriptPath(sceneId)]))!.remoteRev).toBe(base);
    release();
    await whenSyncIdle();
    await flushPendingSave();
    vi.mocked(provider.read).mockRestore();
    await pass();
    const conflicts = await store.listConflicts(pid);
    expect(conflicts.map((c) => c.path)).toEqual([scriptPath(sceneId)]);
    expect(conflicts[0]!.remoteText).toContain('EXT. PIER - DAY');
    expect((await store.readScene(pid, sceneId)).body).toBe('Mine, typed during the pass.\n');
  });

  it('marked differently here and on the other device: no conflict, both labels in the editor and the remote file', async () => {
    await openBook();
    await (await otherDevice()).label(sceneId, 'needs-review');
    await store.setLabel(pid, sceneId, 'rework', true);
    await pass();
    expect(await store.listConflicts(pid)).toEqual([]);
    expect(useProject.getState().scene?.meta.labels).toEqual(['rework', 'needs-review']);
    expect(useProject.getState().scene?.ext).toBe('fountain');
    expect(await remote(scriptPath(sceneId))).toContain('needs-review');
    expect(await remote(scriptPath(sceneId))).toContain('rework');
  });

  it('a leftover screenplay journal record from another tab is stored and shown, not overwritten by the pull', async () => {
    await openBook();
    const { meta } = await store.readScene(pid, sceneId);
    localStorage.setItem(
      `${SCRIPT_JOURNAL_PREFIX}${pid}/${sceneId}`,
      JSON.stringify({ meta, body: 'Left by another tab.\n', at: meta.updated, token: 'gone:1' }),
    );
    await (await otherDevice()).write(sceneId, 'EXT. PIER - DAY\n');
    await pass();
    expect(useProject.getState().scene).toMatchObject({ body: 'Left by another tab.\n', ext: 'fountain' });
    expect(journalEntry(pid, sceneId, 'script')).toBeNull();
    expect(localStorage.getItem(`${JOURNAL_PREFIX}${pid}/${sceneId}`)).toBeNull();
    await pass();
    const conflicts = await store.listConflicts(pid);
    expect(conflicts.map((c) => c.path)).toEqual([scriptPath(sceneId)]);
    expect((await store.readScene(pid, sceneId)).body).toBe('Left by another tab.\n');
  });

  it('typed in while a leftover screenplay record is being stored: the typing is kept and the editor is not reloaded', async () => {
    await openBook();
    const { meta } = await store.readScene(pid, sceneId);
    localStorage.setItem(
      `${SCRIPT_JOURNAL_PREFIX}${pid}/${sceneId}`,
      JSON.stringify({ meta, body: 'Left by another tab.\n', at: meta.updated, token: 'gone:1' }),
    );
    await (await otherDevice()).write(sceneId, 'EXT. PIER - DAY\n');
    const writeScene = store.writeScene.bind(store);
    const spy = vi.spyOn(store, 'writeScene').mockImplementation(async (...a) => {
      spy.mockRestore();
      scheduleSave({ kind: 'script', projectId: pid, meta, body: 'Typed during the write.\n' });
      return writeScene(...a);
    });
    await pass();
    expect(journalEntry(pid, sceneId, 'script')?.body).toBe('Typed during the write.\n');
    expect(useProject.getState().scene?.body).toBe('INT. DOCK - NIGHT\n');
    await flushPendingSave();
    expect((await store.readScene(pid, sceneId)).body).toBe('Typed during the write.\n');
  });
});

describe('a twin file of the other extension arriving by sync (review I1, preflight F22)', () => {
  const OWN = 'The scene’s own words.\n';
  const TWIN = 'Words of a copy with the other extension.\n';

  /** A book of `kind` with its scene open (the scene's own file only); returns the two paths. */
  async function openOwn(kind: 'novel' | 'screenplay') {
    pid = (await store.createProject('Twins', kind)).id;
    sceneId = await addScene(store, pid, null, 'Own', OWN);
    await openBook();
    const own = kind === 'screenplay' ? scriptPath(sceneId) : `manuscript/${sceneId}.md`;
    const twin = kind === 'screenplay' ? `manuscript/${sceneId}.md` : scriptPath(sceneId);
    const { meta } = await store.readScene(pid, sceneId);
    return { own, twin, twinText: serializeSceneFile({ ...meta, title: 'Twin', synopsis: 'Not mine' }, TWIN) };
  }

  for (const kind of ['novel', 'screenplay'] as const) {
    it(`${kind}: the twin is stored as it is; the open scene and its file keep their own text, and a card edit saves the own text`, async () => {
      const { own, twin, twinText } = await openOwn(kind);
      const ext = useProject.getState().scene?.ext;
      const draft = renderHook(() => useSceneDraft(pid));
      await act(async () => {});
      await (await otherDevice()).writeRaw(twin, twinText);
      await pass();
      expect((await store.db.files.get([pid, twin]))!.text).toBe(twinText);
      expect(useProject.getState().scene).toMatchObject({ body: OWN, meta: { title: 'Own' } });
      expect(useProject.getState().scene?.ext).toBe(ext);
      expect(draft.result.current.draft).toMatchObject({ body: OWN, meta: { title: 'Own' } });
      // A card edit (a label, from the open scene's card) saves the scene's own text into its own file.
      act(() => draft.result.current.editMeta(sceneId, (m) => ({ labels: [...(m.labels ?? []), 'rework'] })));
      await flushPendingSave();
      expect(parseSceneFile((await store.db.files.get([pid, own]))!.text)).toMatchObject({ body: OWN, meta: { title: 'Own', labels: ['rework'] } });
      expect((await store.db.files.get([pid, twin]))!.text).toBe(twinText);
      await pass();
      expect(await remote(own)).toContain(OWN);
      expect(await remote(twin)).toBe(twinText);
      expect(await store.listConflicts(pid)).toEqual([]);
      draft.unmount();
    });

    it(`${kind}: the twin arrives while the writer types: the typing goes to the own file, the twin is untouched, no conflict`, async () => {
      const { own, twin, twinText } = await openOwn(kind);
      await (await otherDevice()).writeRaw(twin, twinText);
      const read = provider.read.bind(provider);
      vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
        const got = await read(r, path);
        if (path === twin) await edit(sceneId, 'Typed while the copy arrived.\n');
        return got;
      });
      await pass();
      await flushPendingSave();
      vi.mocked(provider.read).mockRestore();
      await pass();
      expect(parseSceneFile((await store.db.files.get([pid, own]))!.text).body).toBe('Typed while the copy arrived.\n');
      expect((await store.db.files.get([pid, twin]))!.text).toBe(twinText);
      expect(await remote(twin)).toBe(twinText);
      expect(await store.listConflicts(pid)).toEqual([]);
      expect(useProject.getState().scene?.body).not.toBe(TWIN);
    });
  }
});

describe('the own file arriving while the writer types in a scene that had only its twin (1A re-review 2)', () => {
  it('the other device’s text of the own file is kept in the trash, not overwritten without a copy', async () => {
    pid = (await store.createProject('Twins', 'novel')).id;
    sceneId = await addScene(store, pid, null, 'Only twin', 'Old words.\n');
    const own = `manuscript/${sceneId}.md`;
    const twin = scriptPath(sceneId);
    // a legacy binder entry whose only file has the other extension
    await store.writeRawFile(pid, twin, (await store.db.files.get([pid, own]))!.text);
    await store.db.files.delete([pid, own]);
    takeUnkept(); // the test takes the file away itself, as no code path does
    await openBook();
    const { meta } = await store.readScene(pid, sceneId);
    const theirs = serializeSceneFile({ ...meta, title: 'Theirs' }, 'Words only the other device has.\n');
    await (await otherDevice()).writeRaw(own, theirs);
    const read = provider.read.bind(provider);
    vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
      const got = await read(r, path);
      if (path === own) await edit(sceneId, 'Typed here meanwhile.\n');
      return got;
    });
    await pass();
    await flushPendingSave();
    vi.mocked(provider.read).mockRestore();
    await pass();
    const files = await store.db.files.where('projectId').equals(pid).toArray();
    const kept = files.some((f) => f.text.includes('Words only the other device has.')) || (await store.listConflicts(pid)).length > 0;
    expect(kept).toBe(true);
  });
});
