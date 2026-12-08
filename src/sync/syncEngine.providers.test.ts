import { describe, it, expect } from 'vitest';
import { ProjectStore } from '../store/projectStore';
import { GDriveProvider } from '../storage/gdriveProvider';
import { LocalProvider, type DirectoryHandleLike } from '../storage/localProvider';
import { OneDriveProvider } from '../storage/onedriveProvider';
import { AuthRequiredError, OfflineError, type StorageProvider } from '../storage/types';
import { createFakeDirectory } from '../storage/testing/fakeDirectory';
import { fakeDrive } from '../storage/testing/fakeDrive';
import { fakeGraph } from '../storage/testing/fakeGraph';
import { linkProject, openRemoteProject, syncOnce } from './syncEngine';
import { S3Provider } from '../storage/s3/s3Provider';
import { createFakeS3, FAKE_S3_BUCKET, FAKE_S3_ENDPOINT, FAKE_S3_KEYS, FAKE_S3_REGION } from '../storage/testing/fakeS3';
import { sorted, nextStoreNumber, TestProvider } from './testing/syncHarness';
import type { MemoryBacking } from '../storage/memoryProvider';

describe('over Google Drive while one device’s search lags', () => {
  /** A on one GDriveProvider, B on another, one fake Drive; B's listings leave out `hidden` ids. */
  async function driveDevices() {
    const drive = fakeDrive();
    const hidden = new Set<string>();
    const lagging: typeof fetch = async (input, init) => {
      const response = await drive.fetch(input, init);
      const url = new URL(new Request(input, init).url);
      if ((init?.method ?? 'GET') !== 'GET' || url.pathname !== '/drive/v3/files' || !response.ok) return response;
      const page = (await response.json()) as { files?: Array<{ id: string }> };
      page.files = page.files?.filter((f) => !hidden.has(f.id));
      return new Response(JSON.stringify(page), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const make = async (fetchImpl: typeof fetch) => {
      const store = new ProjectStore(`drive-lag-${Date.now()}-${nextStoreNumber()}`);
      await store.open();
      const provider = new GDriveProvider(drive.auth(), fetchImpl, { sleep: async () => {} });
      await provider.connect();
      return { store, provider };
    };
    const A = await make(drive.fetch);
    const B = await make(lagging);
    const m = await A.store.createProject('Lagging', 'novel');
    const scene = await A.store.createScene(m.id, null, 'One');
    await A.store.writeScene(m.id, scene, 'Older words.');
    const ref = (await linkProject(A.store, A.provider, m.id)).ref;
    await openRemoteProject(B.store, B.provider, ref);
    const path = `manuscript/${scene.id}.md`;
    const copies = () => [...drive.files.values()].filter((f) => f.name === `${scene.id}.md` && !drive.isTrashed(f));
    return { drive, hidden, A, B, id: m.id, scene, path, copies };
  }

  it('B, with no edit of its own, does not upload its older text over A’s newer edit', async () => {
    const { hidden, A, B, id, scene, copies } = await driveDevices();
    await A.store.writeScene(id, scene, 'Newer words from A.');
    await syncOnce(A.store, A.provider, id);
    for (const f of copies()) hidden.add(f.id);

    await syncOnce(B.store, B.provider, id);
    hidden.clear();
    await syncOnce(B.store, B.provider, id);
    await syncOnce(A.store, A.provider, id);
    expect(copies()).toHaveLength(1);
    expect((await A.store.readScene(id, scene.id)).body).toBe('Newer words from A.');
    expect((await B.store.readScene(id, scene.id)).body).toBe('Newer words from A.');
  });

  it('B, with its own edit, gets a conflict instead of a second file that wins as newest', async () => {
    const { drive, hidden, A, B, id, scene, path, copies } = await driveDevices();
    await A.store.writeScene(id, scene, 'Newer words from A.');
    await syncOnce(A.store, A.provider, id);
    await B.store.writeScene(id, scene, 'B edited the older words.');
    for (const f of copies()) hidden.add(f.id);

    await syncOnce(B.store, B.provider, id);
    hidden.clear();
    await syncOnce(B.store, B.provider, id);
    await syncOnce(A.store, A.provider, id);
    expect(copies()).toHaveLength(1);
    expect(drive.textOf(copies()[0]!.id)).toContain('Newer words from A.');
    expect((await A.store.readScene(id, scene.id)).body).toBe('Newer words from A.');
    const conflict = (await B.store.listConflicts(id)).find((c) => c.path === path);
    expect(conflict?.localText).toContain('B edited the older words.');
    expect(conflict?.remoteText).toContain('Newer words from A.');
  });
});

describe('a Drive duplicate with this device’s text', () => {
  it('keeps this device’s newer text in the trash when an older copy wins as newest, once', async () => {
    const drive = fakeDrive();
    const store = new ProjectStore(`drive-dup-${Date.now()}-${nextStoreNumber()}`);
    await store.open();
    const m = await store.createProject('Duplicated', 'novel');
    const provider = new GDriveProvider(drive.auth(), drive.fetch, {
      sleep: async () => {},
      onDuplicate: async (report) => {
        for (const text of report.differingTexts) await store.keepTrashCopy(m.id, text, 'duplicate in Google Drive');
      },
    });
    await provider.connect();
    const scene = await store.createScene(m.id, null, 'One');
    await store.writeScene(m.id, scene, 'Older words on B.');
    await linkProject(store, provider, m.id);
    await store.writeScene(m.id, scene, 'Newer words on A.');
    await syncOnce(store, provider, m.id);

    // Another device (an older build, or one reloaded while its search lagged) adds a newer-dated copy with older text.
    const mine = [...drive.files.values()].find((f) => f.name === `${scene.id}.md`)!;
    drive.addFile({ name: mine.name, parents: [...mine.parents] }, drive.textOf(mine.id).replace('Newer words on A.', 'Older words on B.'));

    const trash = async () => (await store.listFiles(m.id)).filter((f) => f.path.startsWith('trash/'));
    await syncOnce(store, provider, m.id);
    expect(await trash()).toHaveLength(1);
    expect((await trash())[0]!.text).toContain('Newer words on A.');
    expect((await trash())[0]!.text).toContain('title: One (duplicate in Google Drive)');

    await syncOnce(store, provider, m.id);
    expect(await trash()).toHaveLength(1);
  });
});

describe('over Google Drive when an answer is cut off on the way', () => {
  it('the pass ends offline, not failed', async () => {
    const drive = fakeDrive();
    let armed = false;
    const cut: typeof fetch = async (input, init) => {
      const response = await drive.fetch(input, init);
      if (!armed) return response;
      const body = new ReadableStream<Uint8Array>({ start: (c) => c.error(new TypeError('network error')) });
      return new Response(body, { status: response.status, headers: response.headers });
    };
    const store = new ProjectStore(`drive-cut-${Date.now()}-${nextStoreNumber()}`);
    await store.open();
    const provider = new GDriveProvider(drive.auth(), cut, { sleep: async () => {} });
    await provider.connect();
    const m = await store.createProject('Cut', 'novel');
    const scene = await store.createScene(m.id, null, 'One');
    await linkProject(store, provider, m.id);
    await store.writeScene(m.id, scene, 'Typed while the line was bad.');
    armed = true;
    expect(await syncOnce(store, provider, m.id)).toMatchObject({ outcome: 'offline' });
    expect((await store.syncSnapshot(m.id)).files.find((f) => f.path === `manuscript/${scene.id}.md`)?.dirty).toBe(true);
  });
});

/** Per storage: a factory of connected providers that all reach the same fake storage. */
const storages: [string, () => () => Promise<StorageProvider>][] = [
  [
    'a local folder',
    () => {
      const { root } = createFakeDirectory();
      return async () => {
        let saved: DirectoryHandleLike | null = null;
        const p = new LocalProvider({ pick: async () => root, handles: { load: async () => saved, save: async (h) => void (saved = h) } });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'Google Drive',
    () => {
      const drive = fakeDrive();
      return async () => {
        const p = new GDriveProvider(drive.auth(), drive.fetch, { sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'OneDrive',
    () => {
      const graph = fakeGraph();
      return async () => {
        const p = new OneDriveProvider(graph.auth(), (i, init) => graph.fetch(i, init), { sleep: async () => {} });
        await p.connect();
        return p;
      };
    },
  ],
  [
    'S3-compatible storage',
    () => {
      const s3 = createFakeS3();
      return async () => {
        const p = new S3Provider({
          connection: async () => ({ endpoint: FAKE_S3_ENDPOINT, region: FAKE_S3_REGION, bucket: FAKE_S3_BUCKET, prefix: 'inkcomplete', pathStyle: true, conditionalDelete: true }),
          keys: async () => FAKE_S3_KEYS,
          fetch: s3.fetch,
          sleep: async () => {},
        });
        await p.connect();
        return p;
      };
    },
  ],
];

describe('a book with story bible entries over each storage', () => {
  for (const [name, storage] of storages) {
    it(`over ${name}: the bible folder is made, listed, pulled and trashed`, async () => {
      const connect = storage();
      const make = async () => {
        const store = new ProjectStore(`bible-${Date.now()}-${nextStoreNumber()}`);
        await store.open();
        return { store, provider: await connect() };
      };
      const A = await make();
      const B = await make();
      const m = await A.store.createProject('Bible Book', 'novel');
      const scene = await A.store.createScene(m.id, null, 'One');
      const mara = await A.store.createBibleEntry(m.id, 'character', 'Mara');
      await A.store.writeBibleEntry(m.id, { ...mara, aliases: ['Mar'] }, 'Keeps the lighthouse.');
      const quay = await A.store.createBibleEntry(m.id, 'place', 'The Quay');
      const ref = (await linkProject(A.store, A.provider, m.id)).ref;
      const listed = async () => (await A.provider.list(ref)).map((f) => f.path).sort();
      expect(await listed()).toEqual(
        [`bible/${mara.id}.md`, `bible/${quay.id}.md`, `manuscript/${scene.id}.md`, 'project.json'].sort(),
      );

      await openRemoteProject(B.store, B.provider, ref);
      expect(await B.store.readBibleEntry(m.id, mara.id)).toMatchObject({
        meta: { title: 'Mara', type: 'character', aliases: ['Mar'] },
        body: 'Keeps the lighthouse.',
      });
      await B.store.writeBibleEntry(m.id, (await B.store.readBibleEntry(m.id, quay.id)).meta, 'Wet stones.');
      await syncOnce(B.store, B.provider, m.id);
      await syncOnce(A.store, A.provider, m.id);
      expect((await A.store.readBibleEntry(m.id, quay.id)).body).toBe('Wet stones.');

      await A.store.trashBibleEntry(m.id, mara.id);
      await syncOnce(A.store, A.provider, m.id);
      expect(await listed()).toEqual([`bible/${quay.id}.md`, `manuscript/${scene.id}.md`, 'project.json', `trash/${mara.id}.md`].sort());
      await syncOnce(B.store, B.provider, m.id);
      expect((await B.store.bibleIndex(m.id)).map((e) => e.id)).toEqual([quay.id]);
      expect((await B.store.listFiles(m.id)).find((f) => f.path === `trash/${mara.id}.md`)!.text).toContain('Keeps the lighthouse.');
      expect(await syncOnce(B.store, B.provider, m.id)).toMatchObject({ pushed: 0, pulled: 0 });
      expect(await listed()).not.toContain(`bible/${mara.id}.md`);
      expect(sorted(await A.store.listFiles(m.id))).toEqual(sorted(await B.store.listFiles(m.id)));
    });
  }
});

describe('a renamed book that is linked again (step 9 fix wave, I1)', () => {
  const memory: [string, () => () => Promise<StorageProvider>] = [
    'storage in memory',
    () => {
      const backing: MemoryBacking = new Map();
      return async () => {
        const p = new TestProvider(backing);
        await p.connect();
        return p;
      };
    },
  ];

  for (const [name, storage] of [memory, ...storages]) {
    it(`over ${name}: the book keeps its one folder, and the other device still receives`, async () => {
      const connect = storage();
      const make = async () => {
        const store = new ProjectStore(`relink-${Date.now()}-${nextStoreNumber()}`);
        await store.open();
        return { store, provider: await connect() };
      };
      const A = await make();
      const B = await make();
      const m = await A.store.createProject('Draft', 'novel');
      const scene = await A.store.createScene(m.id, null, 'One');
      await A.store.writeScene(m.id, scene, 'First words.');
      const ref = (await linkProject(A.store, A.provider, m.id)).ref;
      await openRemoteProject(B.store, B.provider, ref);

      expect(await A.store.setTitle(m.id, 'The Salt Road')).toBe(true);
      await syncOnce(A.store, A.provider, m.id);
      await A.store.clearBinding(m.id); // Stop syncing
      const again = (await linkProject(A.store, A.provider, m.id)).ref;

      expect(again.id).toBe(ref.id);
      expect(await A.provider.listProjects()).toHaveLength(1);
      await A.store.writeScene(m.id, scene, 'Words typed after linking again.');
      await syncOnce(A.store, A.provider, m.id);
      await syncOnce(B.store, B.provider, m.id);
      expect((await B.store.readScene(m.id, scene.id)).body).toBe('Words typed after linking again.');
      expect((await B.store.loadManifest(m.id)).title).toBe('The Salt Road');
    });
  }

  it('another book with the new title is never taken for this one, and a folder with the right title is read first', async () => {
    const backing: MemoryBacking = new Map();
    const provider = new TestProvider(backing);
    await provider.connect();
    const store = new ProjectStore(`relink-${Date.now()}-${nextStoreNumber()}`);
    await store.open();
    // The same-titled book's folder is not the first in the storage's listing, so an unordered
    // search would read `Something else` before it.
    const more = await store.createProject('Something else', 'novel');
    await linkProject(store, provider, more.id);
    const other = await store.createProject('The Salt Road', 'novel');
    const otherRef = (await linkProject(store, provider, other.id)).ref;
    expect((await provider.listProjects())[0].title).toBe('Something else');
    const m = await store.createProject('Draft', 'novel');
    const ref = (await linkProject(store, provider, m.id)).ref;
    await store.setTitle(m.id, 'The Salt Road');
    await syncOnce(store, provider, m.id);
    await store.clearBinding(m.id);

    const again = (await linkProject(store, provider, m.id)).ref;
    expect(again.id).toBe(ref.id);
    expect(again.id).not.toBe(otherRef.id);
    expect(await provider.listProjects()).toHaveLength(3);

    // A book whose folder has its title: only that folder's project.json is read to find it.
    await store.clearBinding(other.id);
    const before: string[] = [];
    let chosen = false;
    provider.hook = (op, path) => {
      if (op === 'list') chosen = true; // the first pass has begun: the folder is chosen
      if (!chosen) before.push(path ? `${op} ${path}` : op);
    };
    expect((await linkProject(store, provider, other.id)).ref.id).toBe(otherRef.id);
    expect(before).toEqual(['listProjects', 'read project.json']);
  });

  /** Three linked books (A, B, C) in one storage; reading B's project.json fails with `error`. */
  async function threeBooksOneBroken(error: () => Error) {
    const backing: MemoryBacking = new Map();
    let broken: string | null = null;
    class Flaky extends TestProvider {
      override async read(project: Parameters<TestProvider['read']>[0], path: string) {
        if (project.id === broken && path === 'project.json') throw error();
        return super.read(project, path);
      }
    }
    const provider = new Flaky(backing);
    await provider.connect();
    const store = new ProjectStore(`relink-${Date.now()}-${nextStoreNumber()}`);
    await store.open();
    const refs: string[] = [];
    for (const title of ['A', 'B', 'C']) refs.push((await linkProject(store, provider, (await store.createProject(title, 'novel')).id)).ref.id);
    broken = refs[1];
    return { store, provider };
  }

  it('a folder of another book that cannot be read does not stop a new book from being linked (re-review N1)', async () => {
    const notReadable = () => Object.assign(new Error('The file could not be read.'), { name: 'NotReadableError' });
    const { store, provider } = await threeBooksOneBroken(notReadable);
    const fresh = await store.createProject('A new book', 'novel');
    const { ref } = await linkProject(store, provider, fresh.id);
    expect(ref.title).toBe('A new book');
    expect(await provider.listProjects()).toHaveLength(4);
    expect(await store.getBinding(fresh.id)).not.toBeNull();
  });

  it('but not signed in, or offline, while looking through the other folders still stops the link', async () => {
    for (const error of [() => new AuthRequiredError(), () => new OfflineError()]) {
      const { store, provider } = await threeBooksOneBroken(error);
      const fresh = await store.createProject('A new book', 'novel');
      await expect(linkProject(store, provider, fresh.id)).rejects.toBeInstanceOf(error().constructor);
      expect(await provider.listProjects()).toHaveLength(3);
      expect(await store.getBinding(fresh.id)).toBeNull();
    }
  });
});
