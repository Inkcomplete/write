import { describe, expect, it, vi } from 'vitest';
import {
  LocalProvider,
  isFolderStorageSupported,
  type DirectoryHandleLike,
  type HandleStore,
} from './localProvider';
import { providerContract } from './providerContract';
import { createFakeDirectory } from './testing/fakeDirectory';
import { AuthRequiredError, ConflictError, FileMissingError, RemoteGoneError } from './types';

function memoryHandles(initial: DirectoryHandleLike | null = null): HandleStore & {
  saved: DirectoryHandleLike | null;
} {
  const store = {
    saved: initial,
    load: async () => store.saved,
    save: async (handle: DirectoryHandleLike) => void (store.saved = handle),
  };
  return store;
}

function setup() {
  const { root, fs } = createFakeDirectory();
  const pick = vi.fn(async () => root);
  const provider = new LocalProvider({ pick, handles: memoryHandles() });
  return { root, fs, pick, provider };
}

async function connected() {
  const s = setup();
  await s.provider.connect();
  const project = await s.provider.createProject('My Book');
  return { ...s, project };
}

providerContract('local', async () => {
  const { root } = createFakeDirectory();
  const make = () => new LocalProvider({ pick: async () => root, handles: memoryHandles() });
  return {
    a: make(),
    b: make(),
    deleteProject: async (ref) => root.removeEntry(ref.id, { recursive: true }),
    putRaw: async (ref, path, bytes) => (await root.getDirectoryHandle(ref.id)).put(path, bytes),
  };
});

describe('LocalProvider', () => {
  it('has the local id', () => {
    expect(new LocalProvider({}).id).toBe('local');
  });

  it('revision is "<lastModified>-<size>"', async () => {
    const { provider, project, root } = await connected();
    const { revision } = await provider.write(project, 'manuscript/abc.md', 'héllo', null);
    const book = await root.getDirectoryHandle('My Book');
    const dir = await book.getDirectoryHandle('manuscript');
    const file = await (await dir.getFileHandle('abc.md')).getFile();
    expect(revision).toBe(`${file.lastModified}-${file.size}`);
    expect(file.size).toBe(6);
  });

  it('keeps a leading byte order mark', async () => {
    const { provider, project } = await connected();
    await provider.write(project, 'manuscript/bom.md', '\uFEFFtext', null);
    expect((await provider.read(project, 'manuscript/bom.md')).text).toBe('\uFEFFtext');
  });

  describe('connecting', () => {
    it('picks a folder and remembers its handle', async () => {
      const { provider, pick, root } = setup();
      const handles = memoryHandles();
      const p = new LocalProvider({ pick, handles });
      await p.connect();
      expect(pick).toHaveBeenCalledOnce();
      expect(handles.saved).toBe(root);
      expect(p.isConnected()).toBe(true);
      expect(provider.isConnected()).toBe(false);
    });

    it('reuses a stored handle when permission is still granted', async () => {
      const { root, fs, pick } = setup();
      const p = new LocalProvider({ pick, handles: memoryHandles(root) });
      await p.connect();
      expect(pick).not.toHaveBeenCalled();
      expect(fs.requestCalls).toBe(0);
      expect(p.isConnected()).toBe(true);
    });

    it('asks again (requestPermission) when permission was dropped', async () => {
      const { root, fs, pick } = setup();
      fs.permission = 'prompt';
      const p = new LocalProvider({ pick, handles: memoryHandles(root) });
      await p.connect();
      expect(fs.requestCalls).toBe(1);
      expect(pick).not.toHaveBeenCalled();
      await expect(p.listProjects()).resolves.toEqual([]);
    });

    it('denial throws AuthRequiredError and leaves it disconnected', async () => {
      const { root, fs, pick } = setup();
      fs.permission = 'prompt';
      fs.requestAnswer = 'denied';
      const p = new LocalProvider({ pick, handles: memoryHandles(root) });
      await expect(p.connect()).rejects.toBeInstanceOf(AuthRequiredError);
      expect(p.isConnected()).toBe(false);
    });

    it('an AbortError is not taken for a missing permission', async () => {
      const p = new LocalProvider({
        pick: async () => {
          throw new DOMException('cancelled', 'AbortError');
        },
        handles: memoryHandles(),
      });
      const error = await p.connect().catch((e: unknown) => e);
      expect(error).not.toBeInstanceOf(AuthRequiredError);
      expect((error as DOMException).name).toBe('AbortError');
    });

    it('a permission that lapses later makes operations throw AuthRequiredError', async () => {
      const { provider, project, fs } = await connected();
      fs.permission = 'prompt';
      await expect(provider.list(project)).rejects.toBeInstanceOf(AuthRequiredError);
      await expect(provider.write(project, 'project.json', '{}', null)).rejects.toBeInstanceOf(
        AuthRequiredError,
      );
      expect(fs.requestCalls).toBe(0);
    });

    it('operations before connect pick up a stored handle', async () => {
      const { root } = setup();
      await root.getDirectoryHandle('Old Book', { create: true });
      const p = new LocalProvider({ handles: memoryHandles(root) });
      expect(await p.listProjects()).toEqual([{ id: 'Old Book', title: 'Old Book' }]);
    });

    it('operations with no folder chosen throw AuthRequiredError', async () => {
      const p = new LocalProvider({ handles: memoryHandles() });
      await expect(p.listProjects()).rejects.toBeInstanceOf(AuthRequiredError);
    });
  });

  describe('books', () => {
    it('a missing book folder throws RemoteGoneError', async () => {
      const { provider, project, root } = await connected();
      await root.removeEntry(project.id, { recursive: true });
      await expect(provider.read(project, 'project.json')).rejects.toBeInstanceOf(RemoteGoneError);
    });

    it('a book folder removed while open throws RemoteGoneError', async () => {
      const { provider, project, root } = await connected();
      root.detach();
      await expect(provider.list(project)).rejects.toBeInstanceOf(RemoteGoneError);
      await expect(provider.listProjects()).rejects.toBeInstanceOf(RemoteGoneError);
    });

    it('makes the title file-system safe and numbers collisions', async () => {
      const { provider } = await connected();
      const a = await provider.createProject('Who: me? <1>/2');
      expect(a.id).toBe('Who me 12');
      const b = await provider.createProject('My Book');
      const c = await provider.createProject('my book');
      expect([b.id, c.id]).toEqual(['My Book (2)', 'my book (3)']);
      expect(b.title).toBe(b.id);
    });

    it('never makes an empty, hidden or reserved folder name', async () => {
      const { provider } = await connected();
      expect((await provider.createProject('???')).id).toBe('Untitled');
      expect((await provider.createProject('..hidden. ')).id).toBe('hidden');
      expect((await provider.createProject('CON')).id).toBe('CON_');
    });

    it('a long title is cut at 100 characters with no trailing dot or space or half an emoji', async () => {
      const { provider } = await connected();
      expect((await provider.createProject(`${'a'.repeat(98)} .tail`)).id).toBe('a'.repeat(98));
      const { id } = await provider.createProject(`${'b'.repeat(99)}😀😀`);
      expect(id).toBe(`${'b'.repeat(99)}😀`);
    });

    it('lists only folders, not loose files or hidden folders', async () => {
      const { provider, root } = await connected();
      await root.put('notes.txt', 'x');
      await root.getDirectoryHandle('.git', { create: true });
      expect((await provider.listProjects()).map((p) => p.id)).toEqual(['My Book']);
    });
  });

  describe('files', () => {
    it('ignores files it does not recognise', async () => {
      const { provider, project, root } = await connected();
      await provider.write(project, 'project.json', '{}', null);
      await provider.write(project, 'manuscript/one.md', 'one', null);
      for (const junk of [
        '.DS_Store',
        'Thumbs.db',
        'notes.txt',
        'manuscript/.DS_Store',
        'manuscript/.one.md.swp',
        'manuscript/.#one.md',
        'manuscript/one.md~',
        'manuscript/~$one.md',
        'manuscript/#one.md#',
        'drafts/two.md',
        'bible/Thumbs.db',
      ]) {
        await (await root.getDirectoryHandle(project.id)).put(junk, 'junk');
      }
      expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([
        'manuscript/one.md',
        'project.json',
      ]);
    });

    it('a missing file, or a missing folder inside the book, is FileMissingError', async () => {
      const { provider, project } = await connected();
      await expect(provider.read(project, 'bible/x.md')).rejects.toBeInstanceOf(FileMissingError);
    });

    it('conflicts when the file changed outside the app after the last read', async () => {
      const { provider, project, root } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'mine', null);
      await (await root.getDirectoryHandle(project.id)).put('manuscript/a.md', 'edited elsewhere');
      await expect(
        provider.write(project, 'manuscript/a.md', 'newer', revision),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/a.md')).text).toBe('edited elsewhere');
    });

    it('re-checks the revision before closing and leaves an outside edit alone', async () => {
      const { provider, project, root, fs } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'mine', null);
      const book = await root.getDirectoryHandle(project.id);
      fs.duringWrite = () => book.put('manuscript/a.md', 'edited during the write');
      await expect(
        provider.write(project, 'manuscript/a.md', 'newer', revision),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/a.md')).text).toBe(
        'edited during the write',
      );
    });

    it('a failure mid-write keeps the previous content', async () => {
      const { provider, project, fs } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'previous', null);
      fs.failMidWrite = true;
      await expect(
        provider.write(project, 'manuscript/a.md', 'a much longer replacement', revision),
      ).rejects.toThrow('disk full');
      expect(await provider.read(project, 'manuscript/a.md')).toEqual({
        text: 'previous',
        revision,
      });
    });

    it('a failure on close keeps the previous content', async () => {
      const { provider, project, fs } = await connected();
      const { revision } = await provider.write(project, 'manuscript/a.md', 'previous', null);
      fs.failOnClose = true;
      await expect(provider.write(project, 'manuscript/a.md', 'new', revision)).rejects.toThrow(
        'close failed',
      );
      expect((await provider.read(project, 'manuscript/a.md')).text).toBe('previous');
    });

    it('a failed create leaves no empty file behind', async () => {
      const { provider, project, root, fs } = await connected();
      fs.failMidWrite = true;
      await expect(provider.write(project, 'manuscript/new.md', 'text', null)).rejects.toThrow(
        'disk full',
      );
      const book = await root.getDirectoryHandle(project.id);
      expect(book.paths()).toEqual([]);
      await expect(
        provider.write(project, 'manuscript/new.md', 'text', null),
      ).resolves.toBeDefined();
    });

    it('a failed create over a file made by someone else keeps their file', async () => {
      const { provider, project, root, fs } = await connected();
      const book = await root.getDirectoryHandle(project.id);
      fs.duringWrite = () => book.put('manuscript/new.md', 'theirs');
      await expect(
        provider.write(project, 'manuscript/new.md', 'mine', null),
      ).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/new.md')).text).toBe('theirs');
    });

    it('a create over a leftover empty file takes it over; over a file with text it still conflicts', async () => {
      const { provider, project, root } = await connected();
      const book = await root.getDirectoryHandle(project.id);
      await book.put('manuscript/left.md', '');
      const { revision } = await provider.write(project, 'manuscript/left.md', 'text', null);
      expect(await provider.read(project, 'manuscript/left.md')).toEqual({ text: 'text', revision });
      await book.put('manuscript/full.md', 'theirs');
      await expect(provider.write(project, 'manuscript/full.md', 'mine', null)).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.read(project, 'manuscript/full.md')).text).toBe('theirs');
    });

    describe('a file deleted outside the app mid-operation is never "the book is gone"', () => {
      /** Deletes manuscript/a.md the nth time its handle's getFile runs. */
      async function deleteOnGetFile(nth: number, create = false) {
        const s = await connected();
        const book = await s.root.getDirectoryHandle(s.project.id);
        const revision = create ? null : (await s.provider.write(s.project, 'manuscript/a.md', 'mine', null)).revision;
        const dir = await book.getDirectoryHandle('manuscript', { create: true });
        const getFileHandle = dir.getFileHandle.bind(dir);
        let calls = 0;
        vi.spyOn(dir, 'getFileHandle').mockImplementation(async (name, options) => {
          const handle = await getFileHandle(name, options);
          const getFile = handle.getFile.bind(handle);
          handle.getFile = async () => {
            if (name === 'a.md' && ++calls === nth) dir.entries.delete('a.md');
            return getFile();
          };
          return handle;
        });
        return { ...s, revision, dir };
      }

      it('list skips it', async () => {
        const { provider, project, dir } = await deleteOnGetFile(1);
        await provider.write(project, 'manuscript/b.md', 'b', null);
        const values = dir.values.bind(dir);
        vi.spyOn(dir, 'values').mockImplementation(async function* () {
          for await (const entry of values()) {
            if (entry.kind === 'file' && entry.name === 'a.md') dir.entries.delete('a.md');
            yield entry;
          }
        });
        expect((await provider.list(project)).map((f) => f.path)).toEqual(['manuscript/b.md']);
      });

      it('write: gone before the first check, a create goes ahead', async () => {
        const { provider, project } = await deleteOnGetFile(1);
        await expect(provider.write(project, 'manuscript/a.md', 'new', null)).resolves.toBeDefined();
        expect((await provider.read(project, 'manuscript/a.md')).text).toBe('new');
      });

      it('write: gone before the first check, an update conflicts', async () => {
        const { provider, project, revision } = await deleteOnGetFile(1);
        await expect(provider.write(project, 'manuscript/a.md', 'new', revision)).rejects.toBeInstanceOf(ConflictError);
      });

      it('write: gone at the baseline or at the re-check is a conflict', async () => {
        for (const nth of [2, 3]) {
          const { provider, project, revision } = await deleteOnGetFile(nth);
          await expect(provider.write(project, 'manuscript/a.md', 'new', revision)).rejects.toBeInstanceOf(ConflictError);
        }
      });

      it('write: gone right after it was written answers a revision that matches nothing', async () => {
        const { provider, project, revision } = await deleteOnGetFile(4);
        const written = await provider.write(project, 'manuscript/a.md', 'new', revision);
        expect(written.revision).toMatch(/^gone-/);
        expect(await provider.list(project)).toEqual([]);
      });

      it('remove: gone at the re-check is done', async () => {
        const { provider, project, revision } = await deleteOnGetFile(2);
        await expect(provider.remove(project, 'manuscript/a.md', revision!)).resolves.toBeUndefined();
      });
    });

    it('refuses to remove after an outside edit, keeping it', async () => {
      const { provider, project, root } = await connected();
      const { revision } = await provider.write(project, 'trash/x.md', 'x', null);
      const book = await root.getDirectoryHandle(project.id);
      await book.put('trash/x.md', 'edited');
      await expect(provider.remove(project, 'trash/x.md', revision)).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await provider.read(project, 'trash/x.md')).text).toBe('edited');
    });

    it('removing inside a folder that does not exist is a no-op', async () => {
      const { provider, project } = await connected();
      await expect(provider.remove(project, 'bible/none.md', 'r')).resolves.toBeUndefined();
    });
  });

  describe('picture files', () => {
    const JPG = 'images/k3v9q2m8x1ab.jpg';
    const bytes = () => Uint8Array.from({ length: 300 }, (_, i) => (i * 7) & 0xff);

    it('are written to the folder byte for byte, never through a text encoding', async () => {
      const { provider, project, root } = await connected();
      const { revision } = await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      const book = await root.getDirectoryHandle(project.id);
      const file = await (await (await book.getDirectoryHandle('images')).getFileHandle('k3v9q2m8x1ab.jpg')).getFile();
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes());
      expect(revision).toBe(`${file.lastModified}-300`);
    });

    it('a failure mid-write or on close keeps the previous bytes; a failed create leaves nothing', async () => {
      const { provider, project, root, fs } = await connected();
      const { revision } = await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      fs.failMidWrite = true;
      await expect(provider.writeBytes(project, JPG, new Uint8Array(1000), 'image/jpeg', revision)).rejects.toThrow('disk full');
      fs.failOnClose = true;
      await expect(provider.writeBytes(project, JPG, new Uint8Array(1000), 'image/jpeg', revision)).rejects.toThrow('close failed');
      expect(await provider.readBytes(project, JPG)).toEqual({ bytes: bytes(), revision });
      fs.failMidWrite = true;
      await expect(provider.writeBytes(project, 'images/new0new0new0.png', bytes(), 'image/png', null)).rejects.toThrow('disk full');
      expect((await root.getDirectoryHandle(project.id)).paths()).toEqual([JPG]);
    });

    it('a picture changed outside the app after the last read is a conflict, and kept', async () => {
      const { provider, project, root } = await connected();
      const { revision } = await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      await (await root.getDirectoryHandle(project.id)).put(JPG, new Uint8Array([1, 2, 3]));
      await expect(provider.writeBytes(project, JPG, bytes(), 'image/jpeg', revision)).rejects.toBeInstanceOf(ConflictError);
      await expect(provider.remove(project, JPG, revision)).rejects.toBeInstanceOf(ConflictError);
      expect((await provider.readBytes(project, JPG)).bytes).toEqual(new Uint8Array([1, 2, 3]));
    });

    it('a picture file over 4,000,000 bytes is refused by its size, without reading it, and left there (I-2)', async () => {
      const { provider, project, root } = await connected();
      const book = await root.getDirectoryHandle(project.id);
      await book.put(JPG, new Uint8Array(4_000_001));
      const handle = await (await book.getDirectoryHandle('images')).getFileHandle(JPG.split('/')[1]!);
      const file = await handle.getFile();
      const read = vi.spyOn(Object.getPrototypeOf(file) as { arrayBuffer: () => Promise<ArrayBuffer> }, 'arrayBuffer');
      await expect(provider.readBytes(project, JPG)).rejects.toMatchObject({ name: 'PictureTooLargeError', path: JPG, size: 4_000_001 });
      expect(read).not.toHaveBeenCalled();
      expect(book.paths()).toEqual([JPG]);
    });

    it('lists only picture files in images/ and the trash: nothing else there, and no picture elsewhere', async () => {
      const { provider, project, root } = await connected();
      await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      const book = await root.getDirectoryHandle(project.id);
      for (const junk of ['images/a.md', 'images/a.webp', 'images/a.jpeg', 'images/.DS_Store', 'images/.a.jpg', 'images/~a.png', 'images/Thumbs.db', 'images/sub/a.jpg', 'manuscript/a.jpg', 'notes/a.png', 'bible/a.jpg', 'a.jpg']) {
        await book.put(junk, 'junk');
      }
      await book.put('trash/p4w8r2n6y0cd.png', new Uint8Array([9]));
      expect((await provider.list(project)).map((f) => f.path).sort()).toEqual([JPG, 'trash/p4w8r2n6y0cd.png']);
    });

    it('an older build (no images/ in its folder list) neither lists nor touches picture files, and its text keeps working', async () => {
      const { root, project, provider } = await connected();
      await provider.write(project, 'manuscript/a.md', 'a', null);
      const p1 = await provider.writeBytes(project, JPG, bytes(), 'image/jpeg', null);
      const p2 = await provider.writeBytes(project, 'trash/p4w8r2n6y0cd.png', bytes(), 'image/png', null);
      const old = new LocalProvider({ pick: async () => root, handles: memoryHandles(root), folders: ['manuscript', 'bible', 'trash', 'notes'] });
      await old.connect();
      expect((await old.list(project)).map((f) => f.path)).toEqual(['manuscript/a.md']);
      await expect(old.readBytes(project, JPG)).rejects.toThrow('Invalid path');
      await expect(old.writeBytes(project, 'images/new0new0new0.jpg', bytes(), 'image/jpeg', null)).rejects.toThrow('Invalid path');
      const { revision } = await old.read(project, 'manuscript/a.md');
      await old.write(project, 'manuscript/a.md', 'a2', revision);
      await old.write(project, 'trash/b.md', 'b', null);
      const listed = Object.fromEntries((await provider.list(project)).map((f) => [f.path, f.revision]));
      expect(listed[JPG]).toBe(p1.revision);
      expect(listed['trash/p4w8r2n6y0cd.png']).toBe(p2.revision);
      expect((await provider.readBytes(project, JPG)).bytes).toEqual(bytes());
    });
  });

  describe('path validation', () => {
    it.each([
      ['an absolute path', '/manuscript/a.md'],
      ['a drive path', 'C:/manuscript/a.md'],
      ['a parent segment', '../outside.md'],
      ['an inner parent segment', 'manuscript/../../outside.md'],
      ['a dot segment', './project.json'],
      ['an empty segment', 'manuscript//a.md'],
      ['a trailing slash', 'manuscript/'],
      ['a backslash', 'manuscript\\a.md'],
      ['an empty path', ''],
    ])('refuses %s', async (_label, path) => {
      const { provider, project, root } = await connected();
      await expect(provider.read(project, path)).rejects.toThrow(/Invalid path/);
      await expect(provider.write(project, path, 'x', null)).rejects.toThrow(/Invalid path/);
      await expect(provider.remove(project, path, 'r')).rejects.toThrow(/Invalid path/);
      expect(root.paths()).toEqual([]);
    });

    it('refuses a project id that could leave the folder', async () => {
      const { provider } = await connected();
      for (const id of ['..', '.', 'a/b', '', 'a\\b']) {
        await expect(provider.list({ id, title: 'x' })).rejects.toThrow(/Invalid project/);
      }
    });
  });

  describe('support', () => {
    it('isSupported is false without showDirectoryPicker', () => {
      expect('showDirectoryPicker' in window).toBe(false);
      expect(isFolderStorageSupported()).toBe(false);
    });

    it('isSupported is true when the browser has showDirectoryPicker', () => {
      Object.defineProperty(window, 'showDirectoryPicker', {
        value: () => undefined,
        configurable: true,
      });
      try {
        expect(isFolderStorageSupported()).toBe(true);
      } finally {
        Reflect.deleteProperty(window, 'showDirectoryPicker');
      }
    });
  });
});
