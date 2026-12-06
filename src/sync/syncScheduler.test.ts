import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { addScene, freshStore } from '../app/testing';
import { flushPendingSave, scheduleSave } from '../app/autosave';
import { useProject } from '../app/useProject';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AuthRequiredError, type ProjectRef } from '../storage/types';
import { GraphError } from '../storage/onedriveProvider';
import { JOURNAL_PREFIX, journalEntry } from '../app/unsavedJournal';
import * as engine from './syncEngine';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { PULL_EVERY_MS, PUSH_IDLE_MS, PUSH_MAX_MS, requestSync, signIn, startSync, useSyncStatus, whenSyncIdle } from './syncScheduler';

vi.mock('./syncEngine', async (importOriginal) => {
  const real = await importOriginal<typeof import('./syncEngine')>();
  return { ...real, syncOnce: vi.fn(real.syncOnce) };
});

let store: ProjectStore;
let backing: MemoryBacking;
let provider: MemoryProvider;
let pid: string;
let sceneId: string;
let stop: (() => void) | null = null;
let n = 0;
/** Lets a pass held by a test go on, also after a failed assertion. */
let releaseHeld = () => {};

beforeEach(async () => {
  store = await freshStore();
  backing = new Map();
  provider = new MemoryProvider(backing, 'gdrive');
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
});

afterEach(async () => {
  releaseHeld();
  releaseHeld = () => {};
  stop?.();
  stop = null;
  await whenSyncIdle();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** IndexedDB (fake-indexeddb) schedules with setImmediate, so only timeouts and intervals are faked. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await whenSyncIdle();
};
const ref = async () => (await store.getBinding(pid))!.ref as ProjectRef;
const remote = async (path: string) => (await provider.read(await ref(), path)).text;
const scenePath = (id: string) => `manuscript/${id}.md`;

async function link() {
  await linkProject(store, provider, pid);
}

async function begin() {
  stop = startSync(pid, provider);
  await whenSyncIdle();
}

/** Writes in the scene as the editor would: a pending autosave, then a sync request. */
async function edit(id: string, body: string) {
  const { meta } = await store.readScene(pid, id);
  scheduleSave({ projectId: pid, meta, body });
}

/** A second device with its own store, holding the linked book. */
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
    async addScene(title: string) {
      const id = await addScene(other, pid, null, title);
      await syncOnce(other, otherProvider, pid);
      return id;
    },
  };
}

describe('when a pass runs', () => {
  it('an edit is pushed 5 s after typing stops', async () => {
    await link();
    fakeTimers();
    await begin();
    await edit(sceneId, 'Typed.');
    await advance(PUSH_IDLE_MS - 1);
    expect(await remote(scenePath(sceneId))).not.toContain('Typed.');
    await advance(1);
    expect(await remote(scenePath(sceneId))).toContain('Typed.');
  });

  it('continuous typing still pushes within 30 s', async () => {
    await link();
    fakeTimers();
    await begin();
    const write = vi.spyOn(provider, 'write');
    // One edit a second, from t = 0 s to t = 29 s: the writer never pauses for 5 s.
    for (let s = 1; s <= 29; s++) {
      await edit(sceneId, `Typed ${s}.`);
      await advance(1_000);
    }
    await edit(sceneId, 'Typed 30.');
    await advance(999);
    expect(write).not.toHaveBeenCalled();
    expect(await remote(scenePath(sceneId))).not.toContain('Typed');
    await advance(1);
    expect(PUSH_MAX_MS).toBe(30_000);
    expect(await remote(scenePath(sceneId))).toContain('Typed 30.');
  });

  it('binder changes made in the book view ask for a push', async () => {
    await link();
    await useProject.getState().load(pid);
    fakeTimers();
    await begin();
    const actions = useProject.getState();
    const steps: [string, () => Promise<unknown>][] = [
      ['add scene', () => actions.addScene(null)],
      ['add folder', () => actions.addFolder(null, 'chapter')],
      ['rename folder', async () => actions.renameFolder(useProject.getState().manifest!.binder.at(-1)!.id, 'One')],
      ['move', () => actions.move(sceneId, null, 1)],
      ['trash', () => actions.trash(sceneId)],
    ];
    for (const [name, step] of steps) {
      await step();
      expect([name, useSyncStatus.getState().state]).toEqual([name, 'saving']);
      await advance(PUSH_IDLE_MS);
      expect([name, useSyncStatus.getState().state]).toEqual([name, 'saved']);
    }
  });

  it('pulls on start, on window focus, on the online event and every 2 minutes', async () => {
    await link();
    fakeTimers();
    const list = vi.spyOn(provider, 'list');
    await begin();
    expect(list).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    await whenSyncIdle();
    expect(list).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('online'));
    await whenSyncIdle();
    expect(list).toHaveBeenCalledTimes(3);
    expect(PULL_EVERY_MS).toBe(120_000);
    await advance(PULL_EVERY_MS);
    expect(list).toHaveBeenCalledTimes(4);
  });

  it('never runs two passes at once; a request during a pass runs one more pass after it', async () => {
    await link();
    await begin();
    let running = 0;
    let most = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = releaseHeld = r));
    const real = provider.list.bind(provider);
    const list = vi.spyOn(provider, 'list').mockImplementation(async (r) => {
      running++;
      most = Math.max(most, running);
      if (list.mock.calls.length === 1) await gate;
      running--;
      return real(r);
    });
    requestSync('now');
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    requestSync('now');
    requestSync('now');
    window.dispatchEvent(new Event('focus'));
    release();
    await whenSyncIdle();
    expect(list).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it('every pass starts by flushing pending autosaves', async () => {
    await link();
    fakeTimers();
    await begin();
    await edit(sceneId, 'Not yet saved here.');
    requestSync('now');
    await whenSyncIdle();
    expect((await store.readScene(pid, sceneId)).body).toBe('Not yet saved here.');
    expect(await remote(scenePath(sceneId))).toContain('Not yet saved here.');
  });

  it('a pull that changes project.json refreshes the binder', async () => {
    await link();
    await useProject.getState().load(pid);
    await begin();
    const added = await (await otherDevice()).addScene('From the other device');
    requestSync('now');
    await whenSyncIdle();
    expect(useProject.getState().manifest!.binder.map((n) => n.id)).toContain(added);
    expect(useProject.getState().index.find((e) => e.id === added)?.title).toBe('From the other device');
  });
});

describe('status', () => {
  it('a linked book is "saved" to its provider after a pass, and "saving" while an edit waits', async () => {
    await link();
    fakeTimers();
    await begin();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', provider: 'gdrive', waiting: 0 });
    await edit(sceneId, 'More.');
    expect(useSyncStatus.getState().state).toBe('saving');
    await advance(PUSH_IDLE_MS);
    expect(useSyncStatus.getState().state).toBe('saved');
  });

  it('offline counts the changes waiting', async () => {
    await link();
    const second = await addScene(store, pid, null, 'Second');
    await begin();
    provider.setOffline(true);
    await edit(sceneId, 'Offline words.');
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'offline', waiting: 1 });
    await edit(second, 'More offline words.');
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'offline', waiting: 2 });
    provider.setOffline(false);
    window.dispatchEvent(new Event('online'));
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
  });

  it('an expired sign-in shows "auth" and nothing is lost', async () => {
    await link();
    await begin();
    await edit(sceneId, 'Kept.');
    provider.failNext(new AuthRequiredError('expired'));
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().state).toBe('auth');
    expect((await store.readScene(pid, sceneId)).body).toBe('Kept.');
  });

  it('an unreadable remote project.json needs attention', async () => {
    await link();
    await begin();
    const r = await ref();
    const { revision } = await provider.read(r, 'project.json');
    await provider.write(r, 'project.json', '{ not json', revision);
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().state).toBe('attention');
  });

  it('any other failure of a pass needs attention', async () => {
    await link();
    await begin();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(syncOnce).mockRejectedValueOnce(new Error('disk on fire'));
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().state).toBe('attention');
    expect(error).toHaveBeenCalled();
  });

  it('says which storage problem needs attention, and clears it once a pass is good again', async () => {
    await link();
    await begin();
    const r = await ref();
    const { revision } = await provider.read(r, 'project.json');
    await provider.write(r, 'project.json', '{ not json', revision);
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'attention', problem: 'remote-corrupt' });
    const result = { pushed: 0, pulled: 0, conflicts: 0, clashes: [], outcome: 'ok' as const };
    vi.mocked(engine.syncOnce).mockResolvedValueOnce({ ...result, problem: 'remote-format' });
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().problem).toBe('remote-format');
    vi.mocked(engine.syncOnce).mockResolvedValueOnce({ ...result, outcome: 'gone' });
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().problem).toBe('remote-gone');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(engine.syncOnce).mockRejectedValueOnce(new Error('disk on fire'));
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState().problem).toBe('failed');
    expect(error).toHaveBeenCalled();
    vi.mocked(engine.syncOnce).mockResolvedValueOnce(result);
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', problem: null });
  });

  it('signIn answers why connecting failed, and null once connected', async () => {
    await link();
    provider.failNext(new AuthRequiredError('expired'));
    await begin();
    const refused = new AuthRequiredError('closed');
    provider.failNext(refused);
    expect(await signIn()).toBe(refused);
    expect(await signIn()).toBeNull();
  });

  it('a pass refused by OneDrive (403) needs attention with a plain reason, never a sign-in', async () => {
    await link();
    await begin();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    provider.failNext(new GraphError(403, 'accessDenied'));
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({
      state: 'attention',
      problem: 'failed',
      detail: expect.stringContaining('OneDrive did not let Inkcomplete use its folder there.'),
    });
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', problem: null, detail: null });
  });

  it('an open conflict record needs attention even when the pass reports none', async () => {
    await link();
    await store.recordConflict(pid, scenePath(sceneId), 'The other device kept these words.', 'rev-x');
    await begin();
    expect(useSyncStatus.getState().state).toBe('attention');
  });

  it('clash sentences are kept across passes without repeats', async () => {
    await link();
    await begin();
    const result = { pushed: 0, pulled: 0, conflicts: 0, outcome: 'ok' as const };
    vi.mocked(engine.syncOnce)
      .mockResolvedValueOnce({ ...result, clashes: ['Both devices renamed "One".'] })
      .mockResolvedValueOnce({ ...result, clashes: ['Both devices renamed "One".', 'Both devices moved "Two".'] });
    requestSync('now');
    await whenSyncIdle();
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({
      state: 'attention',
      clashes: ['Both devices renamed "One".', 'Both devices moved "Two".'],
    });
  });

  it('an unlinked book shows "Saved on this device" and never calls a provider', async () => {
    fakeTimers();
    const calls = (['connect', 'listProjects', 'createProject', 'list', 'read', 'write', 'remove'] as const).map((m) =>
      vi.spyOn(provider, m),
    );
    await begin();
    await edit(sceneId, 'Only here.');
    requestSync('edit');
    requestSync('now');
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    await advance(PULL_EVERY_MS * 2);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'device', provider: null });
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    await flushPendingSave();
  });

  it('stopping (leaving the book) cancels timers and listeners', async () => {
    await link();
    fakeTimers();
    const list = vi.spyOn(provider, 'list');
    await begin();
    await edit(sceneId, 'Left behind.');
    await act(() => flushPendingSave());
    requestSync('edit');
    stop!();
    stop = null;
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    requestSync('now');
    await advance(PULL_EVERY_MS * 2);
    expect(list).toHaveBeenCalledTimes(1);
    expect(useSyncStatus.getState().state).toBe('device');
  });
});

describe('the open scene', () => {
  it('is not deleted by a remote trash while the writer types in it during the pass', async () => {
    await link();
    await useProject.getState().load(pid);
    await useProject.getState().openScene(sceneId);
    await begin();
    const other = new ProjectStore(`other-${Date.now()}-${n++}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, await ref());
    await other.trash(pid, sceneId);
    await syncOnce(other, otherProvider, pid);
    // The writer types once the pass has started, after its flush.
    const read = provider.read.bind(provider);
    vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
      const got = await read(r, path);
      if (path === `trash/${sceneId}.md`) await edit(sceneId, 'Still writing this.');
      return got;
    });
    requestSync('now');
    await whenSyncIdle();
    await flushPendingSave();
    expect((await store.readScene(pid, sceneId)).body).toBe('Still writing this.');
    requestSync('now');
    await whenSyncIdle();
    expect(await remote(scenePath(sceneId))).toContain('Still writing this.');
  });
});

describe('a pull into the open scene', () => {
  const later = 'notes/later.md';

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

  async function openBook() {
    await link();
    await useProject.getState().load(pid);
    await useProject.getState().openScene(sceneId);
    await begin();
  }

  async function addLaterFile() {
    const r = await ref();
    await provider.write(r, later, 'Notes.', null);
  }

  it('reaches the editor before the pass ends', async () => {
    await openBook();
    await (await otherDevice()).write(sceneId, 'The river rose.');
    await addLaterFile();
    const { reached, release } = holdAtLaterFile();
    requestSync('now');
    await reached;
    expect(useProject.getState().scene?.body).toBe('The river rose.');
    release();
    await whenSyncIdle();
  });

  it('typed in during the pass: the base revision is kept before the pass ends, and the next pass records a conflict', async () => {
    await openBook();
    const base = (await store.db.files.get([pid, scenePath(sceneId)]))!.remoteRev;
    await (await otherDevice()).write(sceneId, 'The river rose.');
    await addLaterFile();
    const { reached, release } = holdAtLaterFile(async (path) => {
      if (path === scenePath(sceneId)) await edit(sceneId, 'Mine, typed during the pass.');
    });
    requestSync('now');
    await reached;
    expect((await store.db.files.get([pid, scenePath(sceneId)]))!.remoteRev).toBe(base);
    release();
    await whenSyncIdle();
    await flushPendingSave();
    vi.mocked(provider.read).mockRestore();
    requestSync('now');
    await whenSyncIdle();
    const conflicts = await store.listConflicts(pid);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.remoteText).toContain('The river rose.');
    expect((await store.readScene(pid, sceneId)).body).toBe('Mine, typed during the pass.');
  });

  it('pulled by a pass of a session that was stopped meanwhile: the reopened editor shows the pulled text', async () => {
    await openBook();
    await (await otherDevice()).write(sceneId, 'The river rose.');
    let release!: () => void;
    let held!: () => void;
    const gate = new Promise<void>((r) => (release = releaseHeld = r));
    const reached = new Promise<void>((r) => (held = r));
    const list = provider.list.bind(provider);
    const spy = vi.spyOn(provider, 'list').mockImplementation(async (r) => {
      spy.mockRestore();
      held();
      await gate;
      return list(r);
    });
    requestSync('now');
    await reached;
    // The writer leaves the book and comes back while the pass waits.
    stop!();
    await useProject.getState().load(pid);
    await useProject.getState().openScene(sceneId);
    expect(useProject.getState().scene?.body).toBe('The river dropped.');
    stop = startSync(pid, provider);
    release();
    await whenSyncIdle();
    expect(useProject.getState().scene?.body).toBe('The river rose.');
  });

  it('typed in while a leftover journal entry is being stored: the typing is kept and the editor is not reloaded', async () => {
    await openBook();
    const { meta } = await store.readScene(pid, sceneId);
    localStorage.setItem(
      `${JOURNAL_PREFIX}${pid}/${sceneId}`,
      JSON.stringify({ meta, body: 'Left by another tab.', at: meta.updated, token: 'gone:1' }),
    );
    await (await otherDevice()).write(sceneId, 'The river rose.');
    const writeScene = store.writeScene.bind(store);
    const spy = vi.spyOn(store, 'writeScene').mockImplementation(async (...a) => {
      spy.mockRestore();
      // The writer types while the leftover is being written.
      scheduleSave({ projectId: pid, meta, body: 'Typed during the write.' });
      return writeScene(...a);
    });
    requestSync('now');
    await whenSyncIdle();
    expect(journalEntry(pid, sceneId)?.body).toBe('Typed during the write.');
    expect(useProject.getState().scene?.body).toBe('The river dropped.');
    await flushPendingSave();
    expect((await store.readScene(pid, sceneId)).body).toBe('Typed during the write.');
    localStorage.clear();
  });
});
