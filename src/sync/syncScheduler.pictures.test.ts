// Step 7, Task 3b (preflight F4): the scheduler and pictures. The picture phase of a pass runs
// outside the pass chain, so the writer's next save never waits behind a picture; the save status
// counts waiting pictures; a picture's trouble is its own and never makes the book offline.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addScene, freshStore } from '../app/testing';
import { ProjectStore } from '../store/projectStore';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { OfflineError, type ProjectRef } from '../storage/types';
import { isPicturePath, picturePath } from '../project/paths';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { PICTURE_KEPT_BOTH } from './syncPictures';
import { PULL_EVERY_MS, PUSH_IDLE_MS, requestSync, startSync, syncNow, useSyncStatus, whenPicturesIdle, whenSyncIdle } from './syncScheduler';

let store: ProjectStore;
let backing: MemoryBacking;
let provider: MemoryProvider;
let pid: string;
let sceneId: string;
let stop: (() => void) | null = null;
let n = 0;
let release = () => {};

beforeEach(async () => {
  store = await freshStore();
  backing = new Map();
  provider = new MemoryProvider(backing, 'gdrive');
  pid = (await store.createProject('The Salt Road', 'novel')).id;
  sceneId = await addScene(store, pid, null, 'Low water', 'The river dropped.');
  await linkProject(store, provider, pid);
});

afterEach(async () => {
  release();
  release = () => {};
  await whenPicturesIdle();
  stop?.();
  stop = null;
  await whenSyncIdle();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
const ref = async () => (await store.getBinding(pid))!.ref as ProjectRef;
const files = async () => backing.get((await ref()).id)!.files;
const remotePictures = async () => [...(await files()).keys()].filter(isPicturePath);
function jpeg(seed = 1): Uint8Array {
  const b = Uint8Array.from({ length: 128 }, (_, i) => (i * 31 + seed) & 0xff);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}
const add = (seed = 1) => store.addPicture(pid, { bytes: jpeg(seed), ext: 'jpg', width: 4, height: 3 }, 'A lighthouse');
async function begin() {
  stop = startSync(pid, provider);
  await whenSyncIdle();
  await whenPicturesIdle();
}
async function pass() {
  requestSync('now');
  await whenSyncIdle();
}
/** Holds every picture upload until released. */
function holdUploads() {
  const real = provider.writeBytes.bind(provider);
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  release = open;
  const spy = vi.spyOn(provider, 'writeBytes').mockImplementation(async (...args) => {
    await gate;
    return real(...args);
  });
  return { spy, release: open };
}

describe('the scheduler and pictures', () => {
  it('a picture waiting to be saved keeps the status at "saving" and is counted; "saved" comes when it is in the storage', async () => {
    await begin();
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0, pictureProblems: [] });
    const held = holdUploads();
    const p = await add();
    await pass();
    // The text pass is over (project.json is pushed); the picture is still on its way.
    expect((await files()).get('project.json')!.text).toContain(p.id);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saving', waiting: 1 });
    expect(await remotePictures()).toEqual([]);
    held.release();
    await whenPicturesIdle();
    expect(await remotePictures()).toEqual([picturePath(p.id, 'jpg')]);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0, pictureProblems: [] });
  });

  it('a slow picture never holds up the writer’s text: an edit made while it uploads is saved by the next pass', async () => {
    await begin();
    const held = holdUploads();
    await add();
    await pass();
    await vi.waitFor(() => expect(held.spy).toHaveBeenCalledTimes(1)); // the upload is in flight and stays there
    const { meta } = await store.readScene(pid, sceneId);
    await store.writeScene(pid, meta, 'Typed while the picture uploads.');
    await pass();
    expect((await files()).get(`manuscript/${sceneId}.md`)!.text).toContain('Typed while the picture uploads.');
    expect(await remotePictures()).toEqual([]);
    // One picture phase at a time: the second pass's phase waits its turn instead of uploading twice.
    expect(held.spy).toHaveBeenCalledTimes(1);
    held.release();
    await whenPicturesIdle();
    expect((await remotePictures()).length).toBe(1);
    expect(held.spy.mock.calls.filter(([, , , , ifRevision]) => ifRevision === null).length).toBeLessThanOrEqual(2);
    expect(useSyncStatus.getState()).toMatchObject({ state: 'saved', waiting: 0 });
  });

  it('a picture that cannot reach the storage does not make the book offline: the text is saved, the picture waits and is named', async () => {
    await begin();
    const p = await add();
    vi.spyOn(provider, 'writeBytes').mockRejectedValue(new OfflineError('timed out'));
    const { meta } = await store.readScene(pid, sceneId);
    await store.writeScene(pid, meta, 'Typed.');
    await pass();
    await whenPicturesIdle();
    expect((await files()).get(`manuscript/${sceneId}.md`)!.text).toContain('Typed.');
    const status = useSyncStatus.getState();
    expect(status.state).toBe('saving');
    expect(status.waiting).toBe(1);
    expect(status.pictureProblems).toEqual([{ path: picturePath(p.id, 'jpg'), reason: 'offline' }]);
    expect(status.problem).toBeNull();
  });

  it('a picture that keeps failing is tried again by the next ordinary pass, not in a loop', async () => {
    fakeTimers();
    await begin();
    await add();
    const spy = vi.spyOn(provider, 'writeBytes').mockRejectedValue(new OfflineError('x'));
    const lists = vi.spyOn(provider, 'list');
    await pass();
    await whenPicturesIdle();
    expect(spy).toHaveBeenCalledTimes(1);
    const after = lists.mock.calls.length;
    await vi.advanceTimersByTimeAsync(PUSH_IDLE_MS * 6); // no pass asks for itself meanwhile
    await whenSyncIdle();
    await whenPicturesIdle();
    expect(lists.mock.calls.length).toBe(after);
    expect(spy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PULL_EVERY_MS);
    await whenSyncIdle();
    await whenPicturesIdle();
    expect(spy.mock.calls.length).toBeGreaterThan(1);
  });

  it('a picture that arrives is announced to the views: pictureChanges goes up', async () => {
    const other = new ProjectStore(`other-pictures-${Date.now()}-${n++}`);
    await other.open();
    const otherProvider = new MemoryProvider(backing, 'gdrive');
    await openRemoteProject(other, otherProvider, await ref());
    await begin();
    const before = useSyncStatus.getState().pictureChanges;
    const p = await other.addPicture(pid, { bytes: jpeg(3), ext: 'jpg', width: 4, height: 3 }, 'From the other device');
    await syncOnce(other, otherProvider, pid);
    await pass();
    await whenPicturesIdle();
    expect(useSyncStatus.getState().pictureChanges).toBe(before + 1);
    expect((await store.readPicture(pid, p.id)).picture.description).toBe('From the other device');
    expect(useSyncStatus.getState().state).toBe('saved');
  });

  it('passes that change nothing about pictures publish no new picture problems and no picture change (review I1)', async () => {
    await add();
    await begin();
    const before = useSyncStatus.getState();
    let published = 0;
    const off = useSyncStatus.subscribe((now, was) => {
      if (now.pictureProblems !== was.pictureProblems || now.pictureChanges !== was.pictureChanges) published++;
    });
    for (let i = 0; i < 3; i++) {
      await pass();
      await whenPicturesIdle();
    }
    off();
    expect(published).toBe(0);
    expect(useSyncStatus.getState().pictureProblems).toBe(before.pictureProblems);
  });

  it('a picture changed in two places: the sentence reaches the writer, and both pictures the storage', async () => {
    await begin();
    const p = await add(1);
    (await files()).set(picturePath(p.id, 'jpg'), { text: '', bytes: jpeg(9), revision: 'by-hand', modified: '' });
    await pass();
    await whenPicturesIdle();
    await whenSyncIdle();
    await whenPicturesIdle();
    expect(useSyncStatus.getState().clashes).toEqual([PICTURE_KEPT_BOTH]);
    expect(useSyncStatus.getState().state).toBe('attention');
    expect((await remotePictures()).length).toBe(2);
    expect(await store.listConflicts(pid)).toEqual([]);
  });

  it('leaving the book ends the picture phase before its next picture', async () => {
    await begin();
    const held = holdUploads();
    await add(1);
    await add(2);
    await pass();
    await vi.waitFor(() => expect(held.spy).toHaveBeenCalledTimes(1));
    stop!();
    held.release();
    await new Promise((r) => setTimeout(r, 20));
    expect(held.spy).toHaveBeenCalledTimes(1);
    expect((await remotePictures()).length).toBe(1);
  });

  describe('a picture that failed waits before it is tried again (3b review I2)', () => {
    /** The storage refuses this book's picture uploads (a full Drive); Date.now is moved by hand. */
    async function refused() {
      let now = 5_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      vi.spyOn(console, 'error').mockImplementation(() => {}); // the refusal is logged
      await begin();
      const p = await add();
      const spy = vi.spyOn(provider, 'writeBytes').mockRejectedValue(new Error('The storage is full'));
      return { p, spy, advance: (minutes: number) => void (now += minutes * 60_000) };
    }
    async function passes(n: number) {
      for (let i = 0; i < n; i++) {
        const { meta } = await store.readScene(pid, sceneId);
        await store.writeScene(pid, meta, `Edit ${i}.`);
        await pass();
        await whenPicturesIdle();
        expect((await files()).get(`manuscript/${sceneId}.md`)!.text).toContain(`Edit ${i}.`); // text passes as ever
      }
    }

    it('five passes, one upload, the failure still shown; once the wait is over it is tried again', async () => {
      const { p, spy, advance } = await refused();
      await passes(5);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(useSyncStatus.getState().pictureProblems).toEqual([{ path: picturePath(p.id, 'jpg'), reason: 'failed' }]);
      advance(1);
      await passes(1);
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('"Sync now" tries it again at once', async () => {
      const { spy } = await refused();
      await passes(2);
      expect(spy).toHaveBeenCalledTimes(1);
      syncNow();
      await whenSyncIdle();
      await whenPicturesIdle();
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('coming back online tries it again at once', async () => {
      const { spy } = await refused();
      await passes(2);
      expect(spy).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('online'));
      await whenSyncIdle();
      await whenPicturesIdle();
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('a pass that reaches the storage after one that found it offline tries it again at once', async () => {
      const { spy } = await refused();
      await passes(1);
      const list = vi.spyOn(provider, 'list').mockRejectedValueOnce(new OfflineError('x'));
      await pass();
      expect(useSyncStatus.getState().state).toBe('offline');
      await pass();
      await whenPicturesIdle();
      expect(list).toHaveBeenCalledTimes(2);
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('another session (the book opened again, or another storage) starts with nothing remembered', async () => {
      const { spy } = await refused();
      await passes(2);
      stop!();
      await whenSyncIdle();
      await begin();
      expect(spy).toHaveBeenCalledTimes(2);
    });
  });
});
