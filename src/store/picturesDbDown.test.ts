// Text never depends on the picture database (final review I5, parked 3b M6, 3a M7). When that
// database cannot be opened or read, the book zip still carries the text, a book still opens from
// the storage, and a book is still deleted, each saying only what is true.
import { describe, expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { ProjectStore } from './projectStore';
import { exportZip, exportZipWithReport } from '../io/zip';
import { MemoryProvider, type MemoryBacking } from '../storage/memoryProvider';
import { linkProject, openRemoteProject } from '../sync/syncEngine';
import { scenePath } from '../project/paths';

let n = 0;
async function newStore(): Promise<ProjectStore> {
  const store = new ProjectStore(`pictures-down-${Date.now()}-${n++}`);
  await store.open();
  return store;
}

const JPEG = () => {
  const b = new Uint8Array(64).fill(1);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};

/** The picture database out of reach: every use of it fails, as when it cannot be opened. */
function breakPictures(store: ProjectStore) {
  const broken = new Proxy(
    {},
    {
      get() {
        throw new Error('The picture database cannot be opened');
      },
    },
  );
  Object.defineProperty(store, 'pictureDb', { value: broken });
}

async function bookWithScene(store: ProjectStore) {
  const m = await store.createProject('The Salt Road', 'novel');
  const s = await store.createScene(m.id, null, 'Low water');
  await store.writeScene(m.id, s, 'The river dropped.');
  return { id: m.id, sceneId: s.id };
}

describe('the book zip when the picture database cannot be read', () => {
  it('a book that never held a picture: the zip carries the text, as before, and nothing is said', async () => {
    const store = await newStore();
    const { id, sceneId } = await bookWithScene(store);
    const before = await exportZip(store, id);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    breakPictures(store);
    const made = await exportZipWithReport(store, id);
    expect(made.picturesLeftOut).toBe(false);
    expect([...made.bytes]).toEqual([...before]);
    expect(strFromU8(unzipSync(made.bytes)[scenePath('novel', sceneId)]!)).toContain('The river dropped.');
    expect([...(await exportZip(store, id))]).toEqual([...before]);
    vi.restoreAllMocks();
  });

  it('a book with pictures: the zip carries the text, and says the pictures could not be included', async () => {
    const store = await newStore();
    const { id, sceneId } = await bookWithScene(store);
    await store.addPicture(id, { bytes: JPEG(), ext: 'jpg', width: 4, height: 4 }, 'A heron');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    breakPictures(store);
    const made = await exportZipWithReport(store, id);
    expect(made.picturesLeftOut).toBe(true);
    const files = unzipSync(made.bytes);
    expect(strFromU8(files[scenePath('novel', sceneId)]!)).toContain('The river dropped.');
    expect(strFromU8(files['project.json']!)).toContain('A heron');
    expect(Object.keys(files).some((p) => p.startsWith('images/'))).toBe(false);
    vi.restoreAllMocks();
  });
});

describe('opening a book from the storage when the picture database cannot be used', () => {
  it('the text opens; the pictures are left to a later pass', async () => {
    const backing: MemoryBacking = new Map();
    const A = await newStore();
    const { id, sceneId } = await bookWithScene(A);
    const { ref } = await linkProject(A, new MemoryProvider(backing), id);
    const B = await newStore();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    breakPictures(B);
    expect(await openRemoteProject(B, new MemoryProvider(backing), ref)).toBe(id);
    expect((await B.readScene(id, sceneId)).body).toBe('The river dropped.');
    expect(await B.getBinding(id)).not.toBeNull();
    vi.restoreAllMocks();
  });
});

describe('deleting a book when the picture database cannot be used', () => {
  it('the book is deleted and the delete does not fail: its pictures are left for a later download of it', async () => {
    const store = await newStore();
    const { id } = await bookWithScene(store);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    breakPictures(store);
    await expect(store.deleteProject(id)).resolves.toBeUndefined();
    expect((await store.listProjects()).some((p) => p.id === id)).toBe(false);
    vi.restoreAllMocks();
  });
});
