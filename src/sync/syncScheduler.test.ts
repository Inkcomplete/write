import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { addScene, freshStore } from '../app/testing';
import { flushPendingSave, scheduleSave, useSceneDraft } from '../app/autosave';
import { useProject } from '../app/useProject';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { AuthRequiredError, type ProjectRef } from '../storage/types';
import { GraphError } from '../storage/onedriveProvider';
import { S3Error } from '../storage/s3/s3Client';
import { OtherBucketError } from '../storage/s3/s3Provider';
import { BIBLE_JOURNAL_PREFIX, JOURNAL_PREFIX, bibleJournalEntry, journalEntry } from '../app/unsavedJournal';
import { isBibleText, parseBibleFile } from '../project/bibleFile';
import type { BibleMeta } from '../project/types';
import { FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { forgetStorageKeysHere, resetStorageKeysForTests, saveStorageKeys, unlockStorageKeys } from '../vault/storageKeys';
import * as engine from './syncEngine';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { useProgress } from '../goals/useProgress';
import { countsSettled } from '../goals/counter';
import { deviceId } from '../goals/device';
import { localDay } from '../goals/days';
import { statsPath } from '../goals/stats';
import { sharePath } from '../project/paths';
import type { ShareRecord } from '../share/types';
import { countWords as countWordsInto } from './testing/countWords';
import { PULL_EVERY_MS, PUSH_IDLE_MS, PUSH_MAX_MS, SYNC_FIRST_MS, requestSync, signIn, startSync, syncFirst, useSyncStatus, whenSyncIdle } from './syncScheduler';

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
    store: other,
    provider: otherProvider,
    device: 'bbbbbbbbbbbb',
    async write(id: string, body: string) {
      const { meta } = await other.readScene(pid, id);
      await other.writeScene(pid, meta, body);
      await syncOnce(other, otherProvider, pid);
    },
    async label(id: string, labelId: string) {
      await other.setLabel(pid, id, labelId, true);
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

  it('is not "saved" after a pass that ended while an edit made during it still waits to be pushed', async () => {
    await link();
    fakeTimers();
    await begin();
    // The window gets the focus: a pass that only looks. The writer types once it has begun.
    const list = provider.list.bind(provider);
    vi.spyOn(provider, 'list').mockImplementationOnce(async (r) => {
      await edit(sceneId, 'Typed while the pass looked.');
      return list(r);
    });
    window.dispatchEvent(new Event('focus'));
    await whenSyncIdle();
    expect(await remote(scenePath(sceneId))).not.toContain('Typed while the pass looked.');
    expect(useSyncStatus.getState().state).toBe('saving');
    await advance(PUSH_IDLE_MS);
    expect(await remote(scenePath(sceneId))).toContain('Typed while the pass looked.');
    expect(useSyncStatus.getState().state).toBe('saved');
  });

  it('is not "saved" between a pass and the push that was asked for while it ran', async () => {
    await link();
    await begin();
    // A pass that only looks (the window got the focus) is held; a push is asked for meanwhile.
    const list = provider.list.bind(provider);
    let release!: () => void;
    let held!: () => void;
    const gate = new Promise<void>((r) => (release = releaseHeld = r));
    const reached = new Promise<void>((r) => (held = r));
    vi.spyOn(provider, 'list').mockImplementationOnce(async (r) => {
      held();
      await gate;
      return list(r);
    });
    window.dispatchEvent(new Event('focus'));
    await reached;
    // Each change of the status from here on (it says "saved" now).
    const seen: string[] = [];
    const stopWatching = useSyncStatus.subscribe((now, before) => {
      if (now.state !== before.state) seen.push(now.state);
    });
    requestSync('now');
    release();
    await whenSyncIdle();
    stopWatching();
    expect(seen).toEqual(['saving', 'saved']);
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
      detail: expect.stringContaining('OneDrive refused the request (accessDenied). Your copy on this device is safe. A work or school account'),
    });
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', problem: null, detail: null });
  });

  it('a pass refused by S3 storage needs attention in its own words, never Google\'s or Microsoft\'s (F6)', async () => {
    await link();
    await begin();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const [refusal, text] of [
      [new S3Error(403, 'AccessDenied'), new S3Error(403, 'AccessDenied').message],
      [new S3Error(403, 'SignatureDoesNotMatch'), 'The storage refused these keys. Enter them again. Your copy on this device is safe.'],
      [
        new OtherBucketError('my-old-bucket'),
        'This book is kept in another bucket (my-old-bucket). To keep saving there, remove the storage keys in Settings and enter that storage’s keys, or stop syncing. Your copy on this device is safe.',
      ],
    ] as const) {
      provider.failNext(refusal);
      requestSync('now');
      await whenSyncIdle();
      expect(useSyncStatus.getState()).toMatchObject({ state: 'attention', problem: 'failed', detail: text });
      expect(useSyncStatus.getState().detail).not.toMatch(/Google|Microsoft|OneDrive|sign-in/);
    }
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

  it('clash sentences carried by a pass that failed are still shown', async () => {
    await link();
    await begin();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(syncOnce).mockRejectedValueOnce(Object.assign(new Error('quota'), { syncClashes: ['Both devices renamed "One".'] }));
    requestSync('now');
    await whenSyncIdle();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'attention', clashes: ['Both devices renamed "One".'] });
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

describe('a scene opened while a remote trash is being applied', () => {
  /** The scene is trashed on another device; here the book is open on another screen. */
  async function trashedElsewhere() {
    await link();
    await useProject.getState().load(pid);
    await begin();
    const other = new ProjectStore(`other-${Date.now()}-${n++}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, await ref());
    await other.trash(pid, sceneId);
    await syncOnce(other, otherProvider, pid);
  }

  /** The writer opens the scene once the pass has decided to remove it, and its read lands before the removal. */
  function openWhileRemoved(then: () => Promise<void> = async () => {}) {
    const applyRemoteDelete = store.applyRemoteDelete.bind(store);
    vi.spyOn(store, 'applyRemoteDelete').mockImplementation(async (...a) => {
      await useProject.getState().openScene(sceneId);
      await then();
      return applyRemoteDelete(...a);
    });
  }
  const trashTexts = async () => (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/')).map((f) => f.text);

  it('only read: the scene closes, as it would have had it been open before', async () => {
    await trashedElsewhere();
    openWhileRemoved();
    requestSync('now');
    await whenSyncIdle();
    expect(useProject.getState().scene?.body).toBe(undefined);
    expect(useProject.getState()).toMatchObject({ openSceneId: null, scene: null });
    await expect(store.readScene(pid, sceneId)).rejects.toThrow();
  });

  it('typed in meanwhile: the words are kept in the trash, not nowhere', async () => {
    await trashedElsewhere();
    openWhileRemoved(() => edit(sceneId, 'The river dropped. Typed in the gap.'));
    requestSync('now');
    await whenSyncIdle();
    await flushPendingSave();
    expect((await trashTexts()).some((t) => t.includes('Typed in the gap.'))).toBe(true);
    expect(useProject.getState()).toMatchObject({ openSceneId: null, scene: null });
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

  /**
   * The writer opens the scene while the pass is writing its pulled text: the scene was not open
   * when the pass looked, and the editor's read lands before the write does.
   */
  function openWhilePullIsWritten(then: () => Promise<void> = async () => {}) {
    const applyPull = store.applyPull.bind(store);
    vi.spyOn(store, 'applyPull').mockImplementation(async (p, path, ...rest) => {
      if (path === scenePath(sceneId)) {
        await useProject.getState().openScene(sceneId);
        await then();
      }
      return applyPull(p, path, ...rest);
    });
  }

  async function openBookOnAnotherScene() {
    await link();
    await useProject.getState().load(pid);
    await begin();
    await (await otherDevice()).write(sceneId, 'The river rose.');
  }

  it('opened while the pull is being written: the editor shows the pulled text, never the older one', async () => {
    await openBookOnAnotherScene();
    openWhilePullIsWritten();
    requestSync('now');
    await whenSyncIdle();
    expect((await store.readScene(pid, sceneId)).body).toBe('The river rose.');
    expect(useProject.getState().scene?.body).toBe('The river rose.');
  });

  it('opened and typed in while the pull is being written: both texts survive as a conflict', async () => {
    await openBookOnAnotherScene();
    openWhilePullIsWritten(() => edit(sceneId, 'The river dropped. Mine, typed over the older text.'));
    requestSync('now');
    await whenSyncIdle();
    await flushPendingSave();
    vi.mocked(store.applyPull).mockRestore();
    requestSync('now');
    await whenSyncIdle();
    const conflicts = await store.listConflicts(pid);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.remoteText).toContain('The river rose.');
    expect((await store.readScene(pid, sceneId)).body).toBe('The river dropped. Mine, typed over the older text.');
    expect(await remote(scenePath(sceneId))).toContain('The river rose.');
  });

  it('marked differently here and on the other device: no conflict, and the editor shows both devices’ labels', async () => {
    await openBook();
    await (await otherDevice()).label(sceneId, 'needs-review');
    await store.setLabel(pid, sceneId, 'rework', true);
    requestSync('now');
    await whenSyncIdle();
    expect(await store.listConflicts(pid)).toEqual([]);
    expect(useProject.getState().scene?.meta.labels).toEqual(['rework', 'needs-review']);
    expect(await remote(scenePath(sceneId))).toContain('needs-review');
    expect(await remote(scenePath(sceneId))).toContain('rework');
  });

  it('a mark changed in the open scene’s card during the pass survives the merge: the labels are joined, never replaced', async () => {
    await openBook();
    const draft = renderHook(() => useSceneDraft(pid));
    await act(async () => {});
    expect(draft.result.current.draft?.meta.id).toBe(sceneId);
    await (await otherDevice()).label(sceneId, 'needs-review');
    await useProject.getState().setLabel(sceneId, 'rework', true);
    await flushPendingSave();
    await addLaterFile();
    const { reached, release } = holdAtLaterFile(async (path) => {
      // a mark changed in the open card; its save is still pending when the merge is written
      if (path === scenePath(sceneId)) act(() => draft.result.current.editMeta(sceneId, (m) => ({ labels: [...(m.labels ?? []), 'sent-for-proofreading'] })));
    });
    requestSync('now');
    await reached;
    release();
    await whenSyncIdle();
    await flushPendingSave();
    const marks = new Set((await store.readScene(pid, sceneId)).meta.labels);
    expect(marks).toEqual(new Set(['rework', 'needs-review', 'sent-for-proofreading']));
    draft.unmount();
  });

  /** Marked differently on both devices, the scene not open here; the writer opens it while the merge is being saved. */
  async function openWhileMergeIsSaved(then: () => Promise<void> = async () => {}) {
    await link();
    await useProject.getState().load(pid);
    await begin();
    await (await otherDevice()).label(sceneId, 'needs-review');
    await store.setLabel(pid, sceneId, 'rework', true);
    const saveMergedScene = store.saveMergedScene.bind(store);
    vi.spyOn(store, 'saveMergedScene').mockImplementation(async (...a) => {
      await useProject.getState().openScene(sceneId);
      await then();
      return saveMergedScene(...a);
    });
  }

  it('opened while the merge is being saved: the card shows both devices’ labels, not the ones from before the merge', async () => {
    await openWhileMergeIsSaved();
    requestSync('now');
    await whenSyncIdle();
    expect(useProject.getState().scene?.meta.labels).toEqual(['rework', 'needs-review']);
  });

  it('opened and typed in while the merge is being saved: the words and both devices’ labels are kept, with no conflict', async () => {
    const draft = renderHook(() => useSceneDraft(pid));
    await openWhileMergeIsSaved(async () => {
      await act(async () => {});
      act(() => draft.result.current.edit(sceneId, { body: 'The river dropped. Typed in the gap.' }));
    });
    requestSync('now');
    await whenSyncIdle();
    await flushPendingSave();
    requestSync('now');
    await whenSyncIdle();
    const stored = await store.readScene(pid, sceneId);
    expect(stored.body).toBe('The river dropped. Typed in the gap.');
    expect(new Set(stored.meta.labels)).toEqual(new Set(['rework', 'needs-review']));
    expect(await remote(scenePath(sceneId))).toContain('needs-review');
    expect(await remote(scenePath(sceneId))).toContain('Typed in the gap.');
    expect(await store.listConflicts(pid)).toEqual([]);
    draft.unmount();
  });

  it('a scene typed in and then left (not open) is not merged under its pending save: the other device’s labels are not overwritten', async () => {
    await link();
    await useProject.getState().load(pid);
    await begin();
    await (await otherDevice()).label(sceneId, 'needs-review');
    await store.setLabel(pid, sceneId, 'rework', true);
    const { meta } = await store.readScene(pid, sceneId);
    const failing = vi.spyOn(store, 'writeScene').mockRejectedValue(new Error('disk')); // the save stays pending
    vi.spyOn(console, 'error').mockImplementation(() => {});
    scheduleSave({ projectId: pid, meta, body: 'Typed, then left for another scene.' });
    await flushPendingSave();
    requestSync('now');
    await whenSyncIdle();
    failing.mockRestore();
    await flushPendingSave();
    expect(await remote(scenePath(sceneId))).toContain('needs-review');
    requestSync('now');
    await whenSyncIdle();
    expect(await remote(scenePath(sceneId))).toContain('needs-review');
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

  it('a leftover journal entry of Claude’s change is stored with its reason to keep (T2 M1)', async () => {
    await openBook();
    const { meta } = await store.readScene(pid, sceneId);
    localStorage.setItem(
      `${JOURNAL_PREFIX}${pid}/${sceneId}`,
      JSON.stringify({ meta, body: 'Claude’s words, left by another tab.', at: meta.updated, token: 'gone:1', keep: 'assistant' }),
    );
    await (await otherDevice()).write(sceneId, 'The river rose.');
    const spy = vi.spyOn(store, 'writeScene');
    requestSync('now');
    await whenSyncIdle();
    expect(spy).toHaveBeenCalledWith(pid, expect.anything(), 'Claude’s words, left by another tab.', { keep: 'assistant' });
    localStorage.clear();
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

describe('the open story bible entry', () => {
  let entryId: string;
  const later = 'notes/later.md';
  const biblePath = (id: string) => `bible/${id}.md`;

  beforeEach(async () => {
    const created = await store.createBibleEntry(pid, 'character', 'Mara');
    await store.writeBibleEntry(pid, created, 'Keeps the lighthouse.');
    entryId = created.id;
    localStorage.clear();
  });

  afterEach(() => localStorage.clear());

  /** Writes in the entry as its editor would: a pending autosave, then a sync request. */
  async function editEntry(body: string, meta: Partial<BibleMeta> = {}) {
    const stored = await store.readBibleEntry(pid, entryId);
    scheduleSave({ kind: 'bible', projectId: pid, meta: { ...stored.meta, ...meta }, body });
  }

  /** A second device that changes the entry and pushes it. */
  async function elsewhere(change: (other: ProjectStore) => Promise<void>) {
    const other = new ProjectStore(`other-${Date.now()}-${n++}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, await ref());
    await change(other);
    await syncOnce(other, otherProvider, pid);
  }
  const rewriteElsewhere = (body: string, meta: Partial<BibleMeta> = {}) =>
    elsewhere(async (o) => o.writeBibleEntry(pid, { ...(await o.readBibleEntry(pid, entryId)).meta, ...meta }, body));
  const trashElsewhere = () => elsewhere((o) => o.trashBibleEntry(pid, entryId));

  async function openEntry() {
    await link();
    await useProject.getState().load(pid);
    await useProject.getState().openBibleEntry(entryId);
    await begin();
  }

  async function pass() {
    requestSync('now');
    await whenSyncIdle();
  }

  /** Holds the pass when it reads a remote file that sorts after the entry; resolves once it is held. */
  async function holdAtLaterFile(afterRead: (path: string) => Promise<void> = async () => {}) {
    await provider.write(await ref(), later, 'Notes.', null);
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

  const trashTexts = async () => (await store.listFiles(pid)).filter((f) => f.path.startsWith('trash/')).map((f) => f.text);

  it('an edit is pushed 5 s after typing stops', async () => {
    await link();
    fakeTimers();
    await begin();
    await editEntry('Tall.');
    await advance(PUSH_IDLE_MS - 1);
    expect(await remote(biblePath(entryId))).not.toContain('Tall.');
    await advance(1);
    expect(await remote(biblePath(entryId))).toContain('Tall.');
  });

  it('every pass starts by writing the entry\'s pending save', async () => {
    await link();
    await begin();
    await editEntry('Not yet saved here.');
    await pass();
    expect((await store.readBibleEntry(pid, entryId)).body).toBe('Not yet saved here.');
    expect(await remote(biblePath(entryId))).toContain('Not yet saved here.');
  });

  it('pulled text reaches the open entry before the pass ends, when the writer has no edit waiting', async () => {
    await openEntry();
    await rewriteElsewhere('Keeps the ferry.', { aliases: ['The Ferrywoman'] });
    const { reached, release } = await holdAtLaterFile();
    requestSync('now');
    await reached;
    expect(useProject.getState().bibleEntry).toMatchObject({
      body: 'Keeps the ferry.',
      meta: { id: entryId, aliases: ['The Ferrywoman'] },
    });
    release();
    await whenSyncIdle();
  });

  it('pulled while the writer has an edit waiting: the editor is untouched and both texts survive as a conflict', async () => {
    await openEntry();
    const shown = useProject.getState().bibleEntry;
    await rewriteElsewhere('Keeps the ferry.');
    await editEntry('Keeps the lighthouse. Mine.');
    await pass();
    expect(useProject.getState().bibleEntry).toBe(shown);
    const [conflict] = await store.listConflicts(pid);
    expect(conflict!.path).toBe(biblePath(entryId));
    expect(conflict!.remoteText).toContain('Keeps the ferry.');
    expect((await store.readBibleEntry(pid, entryId)).body).toBe('Keeps the lighthouse. Mine.');
    expect(useSyncStatus.getState().state).toBe('attention');
  });

  it('typed in during the pass: the base revision is kept before the pass ends, and the next pass records a conflict', async () => {
    await openEntry();
    const base = (await store.db.files.get([pid, biblePath(entryId)]))!.remoteRev;
    await rewriteElsewhere('Keeps the ferry.');
    const shown = useProject.getState().bibleEntry;
    const { reached, release } = await holdAtLaterFile(async (path) => {
      if (path === biblePath(entryId)) await editEntry('Mine, typed during the pass.');
    });
    requestSync('now');
    await reached;
    expect((await store.db.files.get([pid, biblePath(entryId)]))!.remoteRev).toBe(base);
    expect(useProject.getState().bibleEntry).toBe(shown);
    release();
    await whenSyncIdle();
    await flushPendingSave();
    vi.mocked(provider.read).mockRestore();
    await pass();
    const conflicts = await store.listConflicts(pid);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.remoteText).toContain('Keeps the ferry.');
    expect((await store.readBibleEntry(pid, entryId)).body).toBe('Mine, typed during the pass.');
    expect(await remote(biblePath(entryId))).toContain('Keeps the ferry.');
  });

  it('pulled by a pass of a session that was stopped meanwhile: the reopened entry shows the pulled text', async () => {
    await openEntry();
    await rewriteElsewhere('Keeps the ferry.');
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
    stop!();
    await useProject.getState().load(pid);
    await useProject.getState().openBibleEntry(entryId);
    expect(useProject.getState().bibleEntry?.body).toBe('Keeps the lighthouse.');
    stop = startSync(pid, provider);
    release();
    await whenSyncIdle();
    expect(useProject.getState().bibleEntry?.body).toBe('Keeps the ferry.');
  });

  it('trashed elsewhere while the writer only reads it: the entry closes', async () => {
    await openEntry();
    await trashElsewhere();
    await pass();
    expect(useProject.getState()).toMatchObject({ openBibleId: null, bibleEntry: null });
    await expect(store.readBibleEntry(pid, entryId)).rejects.toThrow();
  });

  it('trashed elsewhere while the writer types in it during the pass: the typing is kept and pushed back', async () => {
    await openEntry();
    await trashElsewhere();
    const read = provider.read.bind(provider);
    vi.spyOn(provider, 'read').mockImplementation(async (r, path) => {
      const got = await read(r, path);
      if (path === `trash/${entryId}.md`) await editEntry('Still writing this.');
      return got;
    });
    await pass();
    await flushPendingSave();
    expect(useProject.getState().openBibleId).toBe(entryId);
    expect((await store.readBibleEntry(pid, entryId)).body).toBe('Still writing this.');
    await pass();
    expect(await remote(biblePath(entryId))).toContain('Still writing this.');
  });

  it('a keystroke while the remote trash is being applied lands in the trash as an entry, not nowhere', async () => {
    await openEntry();
    await trashElsewhere();
    const applyRemoteDelete = store.applyRemoteDelete.bind(store);
    vi.spyOn(store, 'applyRemoteDelete').mockImplementation(async (...a) => {
      const done = applyRemoteDelete(...a);
      await editEntry('Keeps the lighthouse. Typed in the gap.');
      return done;
    });
    await pass();
    await flushPendingSave();
    const kept = (await trashTexts()).find((t) => t.includes('Typed in the gap.'));
    expect(kept && isBibleText(kept)).toBe(true);
    expect(parseBibleFile(kept!).meta).toMatchObject({ type: 'character' });
  });

  it('a late save that reaches an entry sync has just removed is kept in the trash as an entry', async () => {
    await openEntry();
    await trashElsewhere();
    const { meta } = await store.readBibleEntry(pid, entryId);
    await pass();
    scheduleSave({ kind: 'bible', projectId: pid, meta: { ...meta, aliases: ['Mar'] }, body: 'A late save.' });
    await flushPendingSave();
    const kept = (await trashTexts()).find((t) => t.includes('A late save.'));
    expect(kept && parseBibleFile(kept).meta).toMatchObject({ type: 'character', aliases: ['Mar'] });
    expect(localStorage.getItem(`${BIBLE_JOURNAL_PREFIX}${pid}/${entryId}`)).toBeNull();
  });

  it('a late save that changed only the aliases is still kept in the trash', async () => {
    await openEntry();
    await trashElsewhere();
    const { meta, body } = await store.readBibleEntry(pid, entryId);
    await pass();
    scheduleSave({ kind: 'bible', projectId: pid, meta: { ...meta, aliases: ['The Ferrywoman'] }, body });
    await flushPendingSave();
    const kept = (await trashTexts()).map((t) => parseBibleFile(t).meta.aliases);
    expect(kept).toContainEqual(['The Ferrywoman']);
  });

  it('two tabs: a leftover journal record from another tab turns a pull into one conflict, not a pull every pass', async () => {
    await openEntry();
    const { meta } = await store.readBibleEntry(pid, entryId);
    localStorage.setItem(
      `${BIBLE_JOURNAL_PREFIX}${pid}/${entryId}`,
      JSON.stringify({ meta, body: 'Left by another tab.', at: meta.updated, token: 'gone:1' }),
    );
    await rewriteElsewhere('Keeps the ferry.');
    await pass();
    expect(useProject.getState().bibleEntry?.body).toBe('Left by another tab.');
    await pass();
    expect(await store.listConflicts(pid)).toHaveLength(1);
    const read = vi.spyOn(provider, 'read');
    await pass();
    await pass();
    expect(read).not.toHaveBeenCalled();
    expect(localStorage.getItem(`${BIBLE_JOURNAL_PREFIX}${pid}/${entryId}`)).toBeNull();
  });

  it('typed in while a leftover journal record is being stored: the typing is kept and the editor is not reloaded', async () => {
    await openEntry();
    const { meta } = await store.readBibleEntry(pid, entryId);
    localStorage.setItem(
      `${BIBLE_JOURNAL_PREFIX}${pid}/${entryId}`,
      JSON.stringify({ meta, body: 'Left by another tab.', at: meta.updated, token: 'gone:1' }),
    );
    await rewriteElsewhere('Keeps the ferry.');
    const writeBibleEntry = store.writeBibleEntry.bind(store);
    const spy = vi.spyOn(store, 'writeBibleEntry').mockImplementation(async (...a) => {
      spy.mockRestore();
      scheduleSave({ kind: 'bible', projectId: pid, meta, body: 'Typed during the write.' });
      return writeBibleEntry(...a);
    });
    await pass();
    expect(bibleJournalEntry(pid, entryId)?.body).toBe('Typed during the write.');
    expect(useProject.getState().bibleEntry?.body).toBe('Keeps the lighthouse.');
    await flushPendingSave();
    expect((await store.readBibleEntry(pid, entryId)).body).toBe('Typed during the write.');
  });

  it('a scene with the open entry is still guarded as before', async () => {
    await openEntry();
    await useProject.getState().openScene(sceneId);
    await (await otherDevice()).write(sceneId, 'The river rose.');
    await pass();
    expect(useProject.getState().scene?.body).toBe('The river rose.');
  });
});

describe('with S3 storage', () => {
  const connection = { endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true };
  const passphrase = 'correct horse battery staple';
  afterEach(() => resetStorageKeysForTests());

  it('the keys unlocked (here or in another tab) run a pass at once: the book does not wait for the next edit', async () => {
    provider = new MemoryProvider(backing, 's3');
    await link();
    await saveStorageKeys(connection, FAKE_S3_KEYS, passphrase);
    await forgetStorageKeysHere();
    fakeTimers();
    await begin();
    vi.mocked(syncOnce).mockClear();
    await unlockStorageKeys(passphrase);
    await whenSyncIdle();
    expect(syncOnce).toHaveBeenCalledTimes(1);
  });

  it('another storage does not run a pass when S3 keys are unlocked', async () => {
    await link();
    await saveStorageKeys(connection, FAKE_S3_KEYS, passphrase);
    await forgetStorageKeysHere();
    fakeTimers();
    await begin();
    vi.mocked(syncOnce).mockClear();
    await unlockStorageKeys(passphrase);
    await whenSyncIdle();
    expect(syncOnce).not.toHaveBeenCalled();
  });
});

describe('Wordict: words through sync (step 10, F4, F16)', () => {
  async function openScene() {
    await link();
    await useProject.getState().load(pid);
    await useProject.getState().openScene(sceneId);
    await useProgress.getState().load(pid);
    await begin();
  }
  afterEach(() => useProgress.getState().close(pid));

  it('a pull that changes the open scene counts nothing', async () => {
    await openScene();
    const draft = renderHook(() => useSceneDraft(pid));
    await act(async () => {});
    await (await otherDevice()).write(sceneId, 'The river dropped. Twenty words arrive from the other device, and none of them were typed here today by anyone at all.');
    requestSync('now');
    await whenSyncIdle();
    await act(async () => {});
    expect(draft.result.current.draft?.body).toContain('Twenty words arrive');
    await flushPendingSave();
    await countsSettled();
    expect(await store.readStats(pid)).toEqual({ files: [], unreadable: [] });
    expect(useProgress.getState().sessionWords).toBe(0);
    draft.unmount();
  });

  it('two devices typing 100 and 50 words in different scenes both show 150 for the day, and neither file holds the other’s words', async () => {
    await openScene();
    const draft = renderHook(() => useSceneDraft(pid));
    await act(async () => {});
    act(() => draft.result.current.edit(sceneId, { body: `The river dropped. ${'word '.repeat(100)}` }));
    const other = await otherDevice();
    const elsewhere = await other.addScene('Elsewhere');
    const day = localDay(new Date());
    await countWordsInto(other.store, pid, other.device, day, 50); // device B typed 50 words and synced
    await syncOnce(other.store, other.provider, pid);
    await flushPendingSave();
    requestSync('now');
    await whenSyncIdle();
    await countsSettled();
    requestSync('now'); // A's record, written after the save, goes out
    await whenSyncIdle();
    await syncOnce(other.store, other.provider, pid);
    expect(useProgress.getState().totals.get(day)).toBe(150);
    expect(useProgress.getState().sessionWords).toBe(100);
    const sums = async (s: ProjectStore) => (await s.readStats(pid)).files.map((f) => [f.device, f.days[day]]);
    const a = await deviceId(store);
    expect(await sums(store)).toEqual(expect.arrayContaining([[a, { added: 100, removed: 0 }], [other.device, { added: 50, removed: 0 }]]));
    expect(await sums(other.store)).toEqual(expect.arrayContaining([[a, { added: 100, removed: 0 }], [other.device, { added: 50, removed: 0 }]]));
    expect(elsewhere).toBeTruthy();
    draft.unmount();
  });
});

describe('a Wordict database that never answers (step 10, T3 review I2)', () => {
  it('sync goes on pass after pass, and the text reaches the storage', async () => {
    await link();
    vi.spyOn(store.wordict, 'transaction').mockReturnValue(new Promise(() => {}) as never);
    void useProgress.getState().load(pid); // its device id never comes
    try {
      await begin();
      const idle = () => Promise.race([whenSyncIdle().then(() => 'idle'), new Promise((r) => setTimeout(() => r('still in a pass'), 2000))]);
      for (const body of ['The river dropped. More to push.', 'The river dropped. More to push. And more.']) {
        const { meta } = await store.readScene(pid, sceneId);
        await store.writeScene(pid, meta, body);
        requestSync('now');
        expect(await idle()).toBe('idle');
        expect(await remote(scenePath(sceneId))).toContain(body);
        expect((await store.syncSnapshot(pid)).files.filter((f) => f.dirty).map((f) => f.path)).toEqual([]);
      }
    } finally {
      useProgress.getState().close(pid);
    }
  });
});

describe('a word record that cannot be pushed (step 10, T2 review I1)', () => {
  const DEV = 'k3j4h5g6f7d8';
  for (const scenario of ['the storage refuses it', 'the storage holds a newer format'] as const) {
    it(`${scenario}: the status reaches saved, no fast retry is asked, and the record is tried again by the next ordinary pass`, async () => {
      await link();
      await countWordsInto(store, pid, DEV, '2026-12-07', 400);
      await syncOnce(store, provider, pid);
      const r = await ref();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const write = provider.write.bind(provider);
      const tried: string[] = [];
      if (scenario === 'the storage refuses it') {
        provider.write = async (to, path, text, rev) => {
          if (path.startsWith('stats/')) {
            tried.push(path);
            throw new Error('403 on this key');
          }
          return write(to, path, text, rev);
        };
      } else {
        const got = await provider.read(r, statsPath(DEV));
        await provider.write(r, statsPath(DEV), JSON.stringify({ formatVersion: 2, device: DEV, days: {} }), got.revision);
      }
      await countWordsInto(store, pid, DEV, '2026-12-08', 5);
      vi.mocked(engine.syncOnce).mockClear();
      fakeTimers();
      await begin();
      for (let i = 0; i < 60; i++) await advance(1000);
      expect(vi.mocked(engine.syncOnce).mock.calls).toHaveLength(1);
      expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
      const before = tried.length;
      await advance(PULL_EVERY_MS);
      expect(vi.mocked(engine.syncOnce).mock.calls).toHaveLength(2);
      if (scenario === 'the storage refuses it') expect(tried.length).toBeGreaterThan(before);
      expect((await store.syncSnapshot(pid)).files.find((f) => f.path === statsPath(DEV))?.dirty).toBe(true);
    });
  }
});

describe('a share record that cannot be pushed (step 11, T1 review I1)', () => {
  const SHARE = 'k3j4h5g6f7d8';
  const t = (m: number) => `2026-12-05T10:${String(m).padStart(2, '0')}:00.000Z`;
  const shareRecord = (over: Partial<ShareRecord> = {}): ShareRecord => ({
    id: SHARE,
    what: { kind: 'book' },
    title: 'The Salt Road',
    where: 'gdocs',
    access: 'view',
    link: 'https://docs.google.com/document/d/fake-doc-1/edit',
    remoteId: 'fake-doc-1',
    permissionId: 'fake-perm-1',
    fileName: 'The Salt Road.docx',
    options: { sceneTitles: true, notes: false, paper: 'a4', cover: false },
    sharedAt: t(0),
    updatedAt: t(0),
    linkCreatedAt: t(0),
    accessChangedAt: t(0),
    stoppedAt: null,
    copyDeletedAt: null,
    removedAt: null,
    ...over,
  });

  it('the storage refuses it: the status reaches saved, no fast retry is asked, and the record is tried again by the next ordinary pass', async () => {
    await link();
    await store.saveShare(pid, shareRecord());
    await syncOnce(store, provider, pid);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = provider.write.bind(provider);
    const tried: string[] = [];
    provider.write = async (to, path, text, rev) => {
      if (path === sharePath(SHARE)) {
        tried.push(path);
        throw new Error('403 on this key');
      }
      return write(to, path, text, rev);
    };
    await store.saveShare(pid, shareRecord({ stoppedAt: t(5), updatedAt: t(5) }));
    vi.mocked(engine.syncOnce).mockClear();
    fakeTimers();
    await begin();
    for (let i = 0; i < 60; i++) await advance(1000);
    expect(vi.mocked(engine.syncOnce).mock.calls).toHaveLength(1);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
    const before = tried.length;
    await advance(PULL_EVERY_MS);
    expect(vi.mocked(engine.syncOnce).mock.calls).toHaveLength(2);
    expect(tried.length).toBeGreaterThan(before);
    expect((await store.syncSnapshot(pid)).files.find((f) => f.path === sharePath(SHARE))?.dirty).toBe(true);
  });
});

// Step 11, T2 fix round 1 (review I2): one pass before a note is deleted for good, so a restore
// already in the storage is seen. Best effort: bounded, and never waited for when it cannot run.
describe('syncFirst', () => {
  it('runs one pass and waits for it: what another device pushed is here when it resolves', async () => {
    await link();
    await begin();
    const other = await otherDevice();
    await other.write(sceneId, 'The river rose again.');
    const passes = vi.mocked(engine.syncOnce).mock.calls.length;
    await syncFirst(pid);
    expect(vi.mocked(engine.syncOnce).mock.calls.length).toBe(passes + 1);
    expect((await store.readScene(pid, sceneId)).body).toBe('The river rose again.');
  });

  it('gives up after a short while when the storage is slow, and the pass goes on by itself', async () => {
    await link();
    await begin();
    fakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = releaseHeld = r));
    const real = provider.list.bind(provider);
    vi.spyOn(provider, 'list').mockImplementation(async (r) => {
      await gate;
      return real(r);
    });
    let done = false;
    const waiting = syncFirst(pid).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(SYNC_FIRST_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(done).toBe(true);
    release();
    await whenSyncIdle();
  });

  it('does not wait at all for a book that is not linked, another book, a book offline or signed out', async () => {
    const passes = () => vi.mocked(engine.syncOnce).mock.calls.length;
    // Not linked, no session.
    let before = passes();
    await syncFirst(pid);
    expect(passes()).toBe(before);
    await link();
    await begin();
    before = passes();
    await syncFirst('someotherbook');
    expect(passes()).toBe(before);
    for (const state of ['offline', 'auth'] as const) {
      useSyncStatus.setState({ state });
      await syncFirst(pid);
      expect(passes()).toBe(before);
    }
    useSyncStatus.setState({ state: 'saved' });
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await syncFirst(pid);
    expect(passes()).toBe(before);
    online.mockRestore();
  });
});
